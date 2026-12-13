import { randomUUID } from 'node:crypto';
import { BusinessError, json } from './database.js';
import { abs, divide, sum } from '../shared/calculations.js';

export const preferenceId = '0c6854cd-a821-4326-a6c4-2ae58fad5b3e';
export const kinds = ['parties','products','accounts','sales','purchases','payments','expenses','transfers',
  'whatsapp','preferences','categories','expense_categories','sales_returns','purchase_returns'];

export function assert(condition, message, status) {
  if (!condition) throw new BusinessError(message, status);
}

function decode(row) {
  return { ...json(row.body), id: row.id, kind: row.kind, version: row.version,
    label: row.label, status: row.status, date: row.business_date ?? '', partyId: row.party_id ?? '',
    createdAt: row.created_at, updatedAt: row.updated_at };
}

function decodeParty(row) {
  return { ...json(row.body || '{}'), id: row.id, kind: row.kind, name: row.name, label: row.name,
    phone: row.phone, gstin: row.gstin, version: row.version, status: json(row.body || '{}').status || 'ACTIVE', updatedAt: row.updated_at };
}

export async function get(connection, kind, id) {
  if (kind === 'parties') {
    const [[row]] = await connection.execute('SELECT p.*,d.body FROM parties p LEFT JOIN hp_party_details d ON p.id=d.id WHERE p.id=?', [id]);
    return row && decodeParty(row);
  }
  const [[row]] = await connection.execute('SELECT * FROM hp_records WHERE kind=? AND id=?', [kind, id]);
  return row && decode(row);
}

export async function list(connection, kind, { after = '', limit = 50, search = '', from = '', to = '', party = '', status = '' } = {}) {
  const take = Number(limit);
  if (kind === 'parties') {
    const [rows] = await connection.query(`SELECT p.*,d.body FROM parties p LEFT JOIN hp_party_details d ON p.id=d.id
      WHERE p.id > ? AND (?='' OR LOCATE(?,CONCAT_WS(' ',p.name,p.phone,p.gstin))>0)
      AND (?='' OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(d.body,'$.status')),'ACTIVE')=?)
      ORDER BY p.id LIMIT ?`, [after, search, search, status, status, take]);
    return rows.map(decodeParty);
  }
  const [rows] = await connection.query(`SELECT * FROM hp_records WHERE kind=? AND id>?
    AND (?='' OR LOCATE(?,CONCAT_WS(' ',label,JSON_UNQUOTE(JSON_EXTRACT(body,'$.reference')),JSON_UNQUOTE(JSON_EXTRACT(body,'$.sku'))))>0)
    AND (?='' OR business_date >= ?) AND (?='' OR business_date <= ?)
    AND (?='' OR party_id=?) AND (?='' OR status=?)
    ORDER BY id LIMIT ?`, [kind, after, search, search, from, from || null, to, to || null, party, party, status, status, take]);
  return rows.map(decode);
}

export async function record(connection, kind, id, data, { label, status, unique = null } = {}) {
  const values = [label, status, data.date || null, data.partyId || null, unique, JSON.stringify(data)];
  const previous = await get(connection, kind, id);
  if (previous) {
    await connection.execute('UPDATE hp_records SET label=?,status=?,business_date=?,party_id=?,unique_ref=?,body=?,version=version+1 WHERE id=? AND kind=?',
      [...values, id, kind]);
  } else {
    await connection.execute('INSERT INTO hp_records(label,status,business_date,party_id,unique_ref,body,id,kind,version) VALUES (?,?,?,?,?,?,?,?,1)',
      [...values, id, kind]);
  }
  return get(connection, kind, id);
}

export async function updateBody(connection, kind, row, changes, status = row.status) {
  await connection.execute('UPDATE hp_records SET version=version+1,status=?,body=? WHERE id=? AND kind=?',
    [status, JSON.stringify({ ...row, ...changes }), row.id, kind]);
  return get(connection, kind, row.id);
}

export async function nextNumber(connection, prefix, date) {
  const year = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? year : year - 1;
  const series = prefix + '-' + start;
  await connection.execute('INSERT IGNORE INTO hp_sequences(series,next_number) VALUES (?,1)', [series]);
  const [[row]] = await connection.execute('SELECT next_number FROM hp_sequences WHERE series=? FOR UPDATE', [series]);
  await connection.execute('UPDATE hp_sequences SET next_number=next_number+1 WHERE series=?', [series]);
  return series + '-' + String(row.next_number).padStart(6, '0');
}

export const line = (code, delta, party = null, account = null) => ({ code, delta, party, account });
export function assertBalanced(lines) {
  assert(sum(lines.map(value => value.delta)) === 0n, 'Unbalanced journal entry', 500);
  assert(lines.every(value => abs(value.delta) <= 9000000000000000n), 'Amount exceeds the supported accounting limit');
}
export async function journal(connection, kind, id, event, date, memo, lines) {
  assertBalanced(lines);
  const effective = lines.filter(value => value.delta);
  if (!effective.length) return;
  const entry = randomUUID();
  await connection.execute('INSERT INTO journal_entries(id,reference_type,reference_id,event,business_date,memo) VALUES (?,?,?,?,?,?)',
    [entry, kind, id, event, date, memo]);
  await connection.query('INSERT INTO journal_lines(entry_id,line_no,code,debit,credit,party_id,account_id) VALUES ?',
    [effective.map(({ code, delta, party, account }, index) =>
      [entry, index + 1, code, delta > 0n ? String(delta) : '0', delta < 0n ? String(-delta) : '0', party, account])]);
}

export async function reverseJournal(connection, kind, id, date, memo) {
  const [rows] = await connection.execute(`SELECT l.* FROM journal_entries e JOIN journal_lines l ON e.id=l.entry_id
    WHERE reference_type=? AND reference_id=? AND event='POST'`, [kind, id]);
  await journal(connection, kind, id, 'REVERSAL', date, memo,
    rows.map(row => line(row.code, BigInt(row.credit) - BigInt(row.debit), row.party_id, row.account_id)));
}

export function stockDelta(quantity, value, change, explicitValue) {
  assert(quantity + change >= 0n, 'Insufficient stock', 409);
  const delta = explicitValue ?? (change < 0n ? -divide(value * -change, quantity) : 0n);
  assert(value + delta >= 0n && (quantity + change !== 0n || value + delta === 0n), 'Stock value cannot be reversed at the recorded cost', 409);
  assert(quantity + change <= 9000000000000000n && value + delta <= 9000000000000000n, 'Stock quantity or value exceeds the supported limit');
  return delta;
}

export async function moveStock(connection, product, change, explicitValue, type, kind, id, date, reason) {
  if (product.productType === 'SERVICE') return 0n;
  if (!change) return 0n;
  await connection.execute('INSERT IGNORE INTO inventory_balances VALUES (?,0,0)', [product.id]);
  const [[row]] = await connection.execute('SELECT * FROM inventory_balances WHERE product_id=? FOR UPDATE', [product.id]);
  const delta = stockDelta(BigInt(row.quantity), BigInt(row.value_minor), change, explicitValue);
  await connection.execute('UPDATE inventory_balances SET quantity=quantity+CAST(? AS SIGNED),value_minor=value_minor+CAST(? AS SIGNED) WHERE product_id=?',
    [String(change), String(delta), product.id]);
  await connection.execute(`INSERT INTO stock_movements(id,product_id,movement_type,quantity,value_minor,reference_type,reference_id,business_date,reason)
    VALUES (?,?,?,?,?,?,?,?,?)`, [randomUUID(), product.id, type, String(change), String(delta), kind, id, date, reason]);
  return delta;
}

export async function stockSnapshot(connection, product) {
  const [[row]] = await connection.execute('SELECT quantity,value_minor FROM inventory_balances WHERE product_id=?', [product.id]);
  return { ...product, stock: row?.quantity || '0', inventoryValue: row?.value_minor || '0' };
}

export async function accountSnapshot(connection, account) {
  const [[row]] = await connection.execute(`SELECT COALESCE(SUM(CAST(debit AS SIGNED)-CAST(credit AS SIGNED)),0) balance
    FROM journal_lines WHERE account_id=?`, [account.id]);
  return { ...account, balance: row.balance };
}

export async function partySnapshot(connection, party) {
  const [[row]] = await connection.execute(`SELECT
    COALESCE(SUM(CASE WHEN code='AR' THEN CAST(debit AS SIGNED)-CAST(credit AS SIGNED) ELSE 0 END),0) receivable,
    COALESCE(SUM(CASE WHEN code='AP' THEN CAST(credit AS SIGNED)-CAST(debit AS SIGNED) ELSE 0 END),0) payable,
    COALESCE(SUM(CASE WHEN code='AR' AND e.reference_type IN ('sales','sales_returns')
      THEN CAST(debit AS SIGNED)-CAST(credit AS SIGNED) ELSE 0 END),0) partySales,
    COALESCE(SUM(CASE WHEN code='AP' AND e.reference_type IN ('purchases','purchase_returns')
      THEN CAST(credit AS SIGNED)-CAST(debit AS SIGNED) ELSE 0 END),0) partyPurchases,
    COALESCE(SUM(CASE WHEN code='AR' AND e.reference_type='payments'
      THEN CAST(credit AS SIGNED)-CAST(debit AS SIGNED) ELSE 0 END),0) partyReceived,
    COALESCE(SUM(CASE WHEN code='AP' AND e.reference_type='payments'
      THEN CAST(debit AS SIGNED)-CAST(credit AS SIGNED) ELSE 0 END),0) partyPaid
    FROM journal_lines l JOIN journal_entries e ON l.entry_id=e.id WHERE party_id=?`, [party.id]);
  return { ...party, ...row };
}

export async function snapshot(connection, kind, row) {
  if (kind === 'products') return stockSnapshot(connection, row);
  if (kind === 'accounts') return accountSnapshot(connection, row);
  if (kind === 'parties') return partySnapshot(connection, row);
  return row;
}

export async function statement(connection, field, id, from = '', to = '') {
  assert(['party_id','account_id'].includes(field), 'Invalid statement type');
  const [rows] = await connection.execute(`SELECT e.id,e.memo,e.event,e.business_date date,e.reference_type referenceType,
    e.reference_id referenceId,l.line_no,l.code,l.debit,l.credit,
    SUM(CAST(l.debit AS SIGNED)-CAST(l.credit AS SIGNED))
      OVER (ORDER BY e.business_date,e.created_at,e.id,l.line_no) balance
    FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
    WHERE l.` + field + `=? AND (?='' OR e.business_date<=?) ORDER BY e.business_date,e.created_at,e.id,l.line_no`,
  [id, to, to || null]);
  return rows.filter(row => !from || row.date >= from);
}

export const accountCode = account => ['CASH','BANK'].includes(account.accountType) ? account.accountType : 'FUNDS';
export const valueAt = (price, amount) => divide(price * abs(amount), 1000n);

