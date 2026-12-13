import { businessDate } from '../shared/calculations.js';
import { assert, snapshot, list } from './ledger.js';
import { json, transaction } from './database.js';

const window = (from, to) => [from || '1000-01-01', to || '9999-12-31'];
const transactionEvents = `SELECT kind,party_id,business_date date,body,1 sign FROM hp_records
  WHERE kind IN ('sales','purchases','sales_returns','purchase_returns') AND status NOT IN ('DRAFT','CANCELLED')
  UNION ALL SELECT kind,party_id,business_date,body,1 FROM hp_records
  WHERE kind IN ('sales','purchases') AND status='CANCELLED' AND JSON_EXTRACT(body,'$.totals') IS NOT NULL
  UNION ALL SELECT kind,party_id,JSON_UNQUOTE(JSON_EXTRACT(body,'$.reversalDate')),body,-1 FROM hp_records
  WHERE kind IN ('sales','purchases') AND status='CANCELLED' AND JSON_EXTRACT(body,'$.totals') IS NOT NULL`;
const stock = `SELECT r.id,r.label product,JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.sku')) sku,r.status,
  JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.category')) category, CAST(COALESCE(b.quantity,0) AS CHAR) stock,
  CAST(COALESCE(b.value_minor,0) AS CHAR) inventoryValue,
  CASE WHEN COALESCE(b.quantity,0)=0 THEN 'OUT'
    WHEN b.quantity <= COALESCE(JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.lowStock')),0)*1000 THEN 'LOW' ELSE 'OK' END stockStatus
  FROM hp_records r LEFT JOIN inventory_balances b ON r.id=b.product_id
  WHERE r.kind='products' AND JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.productType'))='GOODS'`;

async function rows(connection, sql, params = []) {
  const [result] = await connection.execute(sql, params);
  return result;
}

async function trialBalance(connection, range) {
  return rows(connection, `SELECT a.code,a.name,a.class,COALESCE(x.debit,0) debit,COALESCE(x.credit,0) credit,
    COALESCE(x.debit,0)-COALESCE(x.credit,0) balance
    FROM chart_of_accounts a LEFT JOIN (
      SELECT l.code,SUM(l.debit) debit,SUM(l.credit) credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
      WHERE e.business_date BETWEEN ? AND ? GROUP BY l.code
    ) x ON x.code=a.code ORDER BY a.class,a.code`, range);
}

function profit(totals) {
  const balance = code => BigInt(totals.find(row => row.code === code)?.balance || 0);
  const revenue = -balance('SALES');
  const cogs = balance('COGS');
  const expenses = balance('EXPENSE');
  const other = -balance('OTHER_INCOME');
  return { revenue: String(revenue), cogs: String(cogs), grossProfit: String(revenue - cogs),
    operatingExpenses: String(expenses), otherIncome: String(other), netProfit: String(revenue - cogs - expenses + other) };
}

async function debt(connection, kind, filters, limit = 5000) {
  const { from, to, party = '' } = filters;
  const today = businessDate();
  return rows(connection, `SELECT r.id,r.label document,p.name party,r.business_date date,
    JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.dueDate')) dueDate,
    JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.outstanding')) outstanding,
    GREATEST(0,COALESCE(DATEDIFF(?,NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.dueDate')),'')),0)) daysOverdue
    FROM hp_records r JOIN parties p ON r.party_id=p.id
    WHERE r.kind=? AND r.status IN ('POSTED','PARTIAL') AND r.business_date BETWEEN ? AND ? AND (?='' OR r.party_id=?)
    ORDER BY NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.dueDate')),'') IS NULL,
      JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.dueDate')),r.id LIMIT ?`, [today, kind, ...window(from,to), party, party, limit]);
}

async function cashFlow(connection, range, account = '') {
  return rows(connection, `SELECT e.business_date date,e.reference_type type,
    SUM(l.debit) inflow,SUM(l.credit) outflow,SUM(CAST(l.debit AS SIGNED)-CAST(l.credit AS SIGNED)) net
    FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id
    WHERE account_id IS NOT NULL AND e.business_date BETWEEN ? AND ? AND (?='' OR l.account_id=?)
    AND (?<>'' OR e.reference_type<>'transfers') GROUP BY e.business_date,e.reference_type ORDER BY e.business_date LIMIT 5001`,
  [...range, account, account, account]);
}

async function documents(connection, kinds, range, filters) {
  const { group = 'date', party = '', product = '', category = '' } = filters;
  const allowed = {
    date: 'd.date', month: "LEFT(d.date,7)", party: "JSON_UNQUOTE(JSON_EXTRACT(d.body,'$.partyName'))",
    product: 'j.productName', category: 'j.category', type: 'd.kind',
  };
  assert(Object.hasOwn(allowed,group), 'Unknown sales report grouping');
  const dimension = allowed[group];
  return rows(connection, `SELECT ` + dimension + ` period,
    SUM((CASE WHEN d.kind LIKE '%returns' THEN -d.sign ELSE d.sign END) * j.taxable) taxable,
    SUM((CASE WHEN d.kind LIKE '%returns' THEN -d.sign ELSE d.sign END) * j.tax) tax,
    SUM((CASE WHEN d.kind LIKE '%returns' THEN -d.sign ELSE d.sign END) * j.total) total
    FROM (` + transactionEvents + `) d JOIN JSON_TABLE(CAST(d.body AS JSON),'$.items[*]' COLUMNS(
      productId CHAR(36) PATH '$.productId',productName VARCHAR(160) PATH '$.productName',category VARCHAR(255) PATH '$.category',
      taxable DECIMAL(30,0) PATH '$.taxable',tax DECIMAL(30,0) PATH '$.tax',total DECIMAL(30,0) PATH '$.total')) j
    WHERE d.kind IN (?,?) AND d.date BETWEEN ? AND ? AND (?='' OR d.party_id=?) AND (?='' OR j.productId=?)
    AND (?='' OR j.category=?) GROUP BY period ORDER BY period LIMIT 5001`,
  [...kinds, ...range, party, party, product, product, category, category]);
}

async function gst(connection, range, filters) {
  const { party = '', product = '' } = filters;
  const direction = "CASE WHEN d.kind IN ('sales','sales_returns') THEN 'OUTWARD' ELSE 'INWARD' END";
  return rows(connection, `SELECT ` + direction + ` supply,j.hsn,j.rate,j.taxClass,
    SUM(s*j.taxable) taxable,SUM(s*j.cgst) cgst,SUM(s*j.sgst) sgst,SUM(s*j.igst) igst,
    SUM(CASE WHEN j.eligible IN ('true','1') AND d.kind IN ('purchases','purchase_returns') THEN s*j.tax ELSE 0 END) eligibleInput
    FROM (SELECT event.*,CASE WHEN kind LIKE '%returns' THEN -sign ELSE sign END s FROM (` + transactionEvents + `) event) d
    JOIN JSON_TABLE(CAST(d.body AS JSON),'$.items[*]' COLUMNS(
      productId CHAR(36) PATH '$.productId', hsn VARCHAR(16) PATH '$.hsn',rate DECIMAL(6,2) PATH '$.rate',
      taxClass VARCHAR(12) PATH '$.taxClass',eligible VARCHAR(5) PATH '$.eligible',
      taxable DECIMAL(30,0) PATH '$.taxable',cgst DECIMAL(30,0) PATH '$.cgst',sgst DECIMAL(30,0) PATH '$.sgst',
      igst DECIMAL(30,0) PATH '$.igst',tax DECIMAL(30,0) PATH '$.tax')) j
    WHERE d.date BETWEEN ? AND ? AND (?='' OR d.party_id=?) AND (?='' OR j.productId=?)
    GROUP BY supply,j.hsn,j.rate,j.taxClass ORDER BY supply,j.hsn,j.rate LIMIT 5001`, [...range, party, party, product, product]);
}

export async function report(connection, type, filters) {
  const { from, to, account = '', product = '', party = '', category = '', status = '' } = filters;
  const range = window(from, to);
  if (type === 'trial-balance') return trialBalance(connection, range);
  if (type === 'profit-loss') return [profit(await trialBalance(connection, range))];
  if (type === 'cash-flow') return cashFlow(connection, range, account);
  if (type === 'party-balances') return rows(connection, `SELECT p.name party,p.kind,
    GREATEST(COALESCE(b.ar,0),0) receivable,GREATEST(COALESCE(b.ap,0),0) payable,
    GREATEST(-COALESCE(b.ar,0),0) customerAdvances,GREATEST(-COALESCE(b.ap,0),0) supplierAdvances
    FROM parties p LEFT JOIN (
      SELECT l.party_id,SUM(CASE WHEN code='AR' THEN CAST(debit AS SIGNED)-CAST(credit AS SIGNED) ELSE 0 END) ar,
      SUM(CASE WHEN code='AP' THEN CAST(credit AS SIGNED)-CAST(debit AS SIGNED) ELSE 0 END) ap
      FROM journal_lines l JOIN journal_entries e ON l.entry_id=e.id
      WHERE l.party_id IS NOT NULL AND e.business_date<=? GROUP BY l.party_id
    ) b ON p.id=b.party_id WHERE (?='' OR p.id=?) ORDER BY p.name,p.id LIMIT 5001`,
  [range[1],party,party]);
  if (type === 'sales') return documents(connection, ['sales','sales_returns'], range, filters);
  if (type === 'purchases') return documents(connection, ['purchases','purchase_returns'], range, filters);
  if (type === 'receivables' || type === 'payables') return debt(connection, type === 'receivables' ? 'sales' : 'purchases', filters, 5001);
  if (type === 'inventory') return rows(connection, `SELECT * FROM (` + stock + `) s WHERE
    (?='' OR id=?) AND (?='' OR category=?) AND (?='' OR stockStatus=?) ORDER BY product LIMIT 5001`,
  [product, product, category, category, status, status]);
  if (type === 'stock-movements') return rows(connection, `SELECT m.business_date date,r.label product,m.movement_type type,
    m.quantity quantityMilli,m.value_minor inventoryValue,m.reason FROM stock_movements m JOIN hp_records r ON r.id=m.product_id
    WHERE m.business_date BETWEEN ? AND ? AND (?='' OR m.product_id=?) ORDER BY m.business_date,m.created_at LIMIT 5001`,
  [...range, product, product]);
  if (type === 'gst') return gst(connection, range, filters);
  if (type === 'audit') return rows(connection, `SELECT occurred_at timestampUtc,entity_kind entity,entity_id entityId,
    operation_id operationId,action,base_version baseVersion,final_version finalVersion FROM hp_audit_events
    WHERE DATE(CONVERT_TZ(occurred_at,'+00:00','+05:30')) BETWEEN ? AND ? ORDER BY occurred_at DESC,operation_id LIMIT 5001`, range);
  if (type === 'expenses') return rows(connection, `SELECT JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.category')) category,
    SUM(CAST(l.debit AS SIGNED)-CAST(l.credit AS SIGNED)) expense FROM journal_entries e JOIN journal_lines l ON e.id=l.entry_id
    JOIN hp_records r ON r.id=e.reference_id WHERE e.reference_type='expenses' AND l.code='EXPENSE' AND e.business_date BETWEEN ? AND ?
    AND (?='' OR JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.category'))=?) GROUP BY category ORDER BY category LIMIT 5001`,
  [...range, category, category]);
  if (type === 'general-ledger') return rows(connection, `SELECT e.business_date date,e.memo,e.event,l.code,l.debit,l.credit,
    l.party_id partyId,l.account_id accountId FROM journal_entries e JOIN journal_lines l ON e.id=l.entry_id
    WHERE e.business_date BETWEEN ? AND ? AND (?='' OR l.party_id=?) AND (?='' OR l.account_id=?)
    ORDER BY e.business_date,e.created_at,e.id,l.line_no LIMIT 5001`, [...range, party, party, account, account]);
  assert(false, 'Report not found', 404);
}

export async function productHistory(connection, productId) {
  return rows(connection, `SELECT r.id,r.kind,r.label document,r.business_date date,r.status,i.quantity,i.total
    FROM hp_records r JOIN JSON_TABLE(r.body,'$.items[*]' COLUMNS(
      productId CHAR(36) PATH '$.productId',quantity DECIMAL(18,3) PATH '$.quantity',total DECIMAL(30,0) PATH '$.total'
    )) i WHERE r.kind IN ('sales','purchases','sales_returns','purchase_returns')
    AND r.status<>'DRAFT' AND i.productId=? ORDER BY r.business_date DESC,r.id LIMIT 5000`, [productId]);
}

export async function dashboard(pool, filters) {
  return transaction(pool, async connection => {
    const range = window(filters.from, filters.to);
    const financials = profit(await trialBalance(connection, range));
    const monthly = await rows(connection, `SELECT LEFT(d.date,7) month,
      SUM(CASE WHEN d.kind IN ('sales','sales_returns') THEN s * CAST(JSON_UNQUOTE(JSON_EXTRACT(body,'$.totals.total')) AS DECIMAL(30,0)) ELSE 0 END) sales,
      SUM(CASE WHEN d.kind IN ('purchases','purchase_returns') THEN s * CAST(JSON_UNQUOTE(JSON_EXTRACT(body,'$.totals.total')) AS DECIMAL(30,0)) ELSE 0 END) purchases
      FROM (SELECT event.*,CASE WHEN kind LIKE '%returns' THEN -sign ELSE sign END s FROM (` + transactionEvents + `) event) d
      WHERE date BETWEEN ? AND ? GROUP BY month ORDER BY month`, range);
    const [payment] = await rows(connection, `SELECT
      COALESCE(SUM(CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.direction'))='IN' THEN CAST(l.debit AS SIGNED)-CAST(l.credit AS SIGNED) ELSE 0 END),0) received,
      COALESCE(SUM(CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.direction'))='OUT' THEN CAST(l.credit AS SIGNED)-CAST(l.debit AS SIGNED) ELSE 0 END),0) paid
      FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN hp_records r ON e.reference_id=r.id
      WHERE e.reference_type='payments' AND l.account_id IS NOT NULL AND e.business_date BETWEEN ? AND ?`, range);
    const all = await trialBalance(connection, window('', ''));
    const balance = code => BigInt(all.find(row => row.code === code)?.balance || 0);
    const [partyBalances] = await rows(connection, `SELECT
      COALESCE(SUM(GREATEST(ar,0)+GREATEST(-ap,0)),0) receivables,
      COALESCE(SUM(GREATEST(ap,0)+GREATEST(-ar,0)),0) payables FROM (
        SELECT party_id, SUM(CASE WHEN code='AR' THEN CAST(debit AS SIGNED)-CAST(credit AS SIGNED) ELSE 0 END) ar,
        SUM(CASE WHEN code='AP' THEN CAST(credit AS SIGNED)-CAST(debit AS SIGNED) ELSE 0 END) ap
        FROM journal_lines WHERE party_id IS NOT NULL GROUP BY party_id
      ) balances`);
    const [inventory] = await rows(connection, 'SELECT COALESCE(SUM(value_minor),0) inventoryValue FROM inventory_balances');
    const alerts = await rows(connection, 'SELECT * FROM (' + stock + ") s WHERE status='ACTIVE' AND stockStatus IN ('OUT','LOW') ORDER BY stockStatus DESC,product LIMIT 12");
    const recent = (await rows(connection, `SELECT id,kind,label,status,business_date date,body FROM hp_records
      WHERE kind IN ('sales','purchases','payments','expenses','transfers') AND status<>'DRAFT' ORDER BY created_at DESC,id LIMIT 18`))
      .map(row => { const body = json(row.body); return { ...row, body: undefined, amount: body.amountMinor || body.totals?.total || '0' }; });
    const [pending] = await rows(connection, "SELECT COUNT(*) whatsappPending FROM hp_records WHERE kind='whatsapp' AND status='PENDING'");
    return {
      ...financials, ...inventory, ...pending,
      totalSales: String(monthly.reduce((total, row) => total + BigInt(row.sales), 0n)),
      totalPurchases: String(monthly.reduce((total, row) => total + BigInt(row.purchases), 0n)),
      ...payment,
      bank: String(balance('BANK')), cash: String(balance('CASH')), ...partyBalances,
      trend: monthly.slice(-240), alerts, recent, due: await debt(connection, 'sales', {}, 12),
      spending: await report(connection, 'expenses', filters), cashFlow: await cashFlow(connection, range),
    };
  });
}

export async function publicList(connection, kind, params) {
  const result = await list(connection, kind, { ...params, limit: params.limit + 1 });
  const records = [];
  for (const row of result.slice(0, params.limit)) records.push(await snapshot(connection, kind, row));
  return { rows: records, next: result.length > params.limit ? records.at(-1).id : '' };
}

