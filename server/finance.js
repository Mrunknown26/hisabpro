import { randomUUID } from 'node:crypto';
import * as validation from '../shared/validation.js';
import { abs, calculateDocument, divide, minor, sum, totalKeys, totals, units } from '../shared/calculations.js';
import { accountCode, assert, journal, line, moveStock, nextNumber, record, reverseJournal, updateBody, valueAt } from './ledger.js';
import { preferences, requireRow } from './operations.js';

const financeStatus = row => ['POSTED','PARTIAL','PAID','RETURNED'].includes(row.status);
const positive = amount => { assert(amount > 0n, 'Amount or quantity must be greater than zero'); return amount; };
const chronological = (date, row) => assert(date >= row.date, 'Transaction date cannot precede the original document');
const docKind = (direction, purpose) => (direction === 'IN') !== (purpose === 'REFUND') ? 'sales' : 'purchases';
const sales = kind => kind === 'sales';

function partyAllowed(party, kind) {
  assert(party.kind === 'both' || party.kind === (sales(kind) ? 'customer' : 'supplier'),
    sales(kind) ? 'Select a customer' : 'Select a supplier');
}

async function updateOutstanding(ctx, kind, document) {
  const { connection, touch } = ctx;
  const [[row]] = await connection.execute(`SELECT COALESCE(SUM(CASE
      WHEN JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.purpose'))='REFUND' THEN -CAST(a.amount AS SIGNED)
      ELSE CAST(a.amount AS SIGNED) END),0) received
    FROM payment_allocations a JOIN hp_records p ON a.payment_id=p.id
    WHERE a.document_id=? AND p.status='POSTED'`, [document.id]);
  const received = BigInt(row.received);
  const returned = BigInt(document.returned || 0);
  const effective = BigInt(document.totals.total) - returned;
  assert(received >= 0n, 'Reverse the linked refunds before reversing this payment', 409);
  const net = effective - received;
  const outstanding = net > 0n ? net : 0n;
  const refundDue = net < 0n ? -net : 0n;
  touch(kind, document.id);
  return updateBody(connection, kind, document, { returned: String(returned), paidMinor: String(received), outstanding: String(outstanding), refundDue: String(refundDue) },
    !effective && returned ? 'RETURNED' : !outstanding ? 'PAID' : received ? 'PARTIAL' : 'POSTED');
}

export function validateAllocations(allocations, amount) {
  assert(new Set(allocations.map(value => value.documentId)).size === allocations.length, 'Duplicate payment allocation');
  const used = sum(allocations.map(item => positive(minor(item.amount))));
  assert(used <= amount, 'Allocations exceed the payment amount');
  return used;
}

async function recordPayment(ctx, id, data) {
  const { connection, touch } = ctx;
  const refund = data.purpose === 'REFUND';
  const kind = docKind(data.direction, data.purpose);
  const amount = positive(minor(data.amount));
  const unallocated = amount - validateAllocations(data.allocations, amount);
  assert(!refund || !unallocated, 'Allocate the full refund to returned documents');
  const party = await requireRow(connection, 'parties', data.partyId, Boolean(unallocated));
  if (unallocated) partyAllowed(party, kind);
  const account = await requireRow(connection, 'accounts', data.accountId, true);
  const documents = [];
  for (const allocation of data.allocations) {
    const doc = await requireRow(connection, kind, allocation.documentId);
    chronological(data.date, doc);
    if (refund) assert(doc.latestReturnDate && data.date >= doc.latestReturnDate, 'Refund date cannot precede the return');
    assert(financeStatus(doc) && doc.partyId === party.id && BigInt((refund ? doc.refundDue : doc.outstanding) || 0) >= minor(allocation.amount),
      'Allocation exceeds the outstanding amount or belongs to another party', 409);
    documents.push(doc);
  }
  const number = await nextNumber(connection, data.direction === 'IN' ? 'REC' : 'PAY', data.date);
  const sign = data.direction === 'IN' ? 1n : -1n;
  await record(connection, 'payments', id, { ...data, number, amountMinor: String(amount),
    unallocated: String(unallocated), partyName: party.name, accountName: account.name }, { label: number, status: 'POSTED' });
  for (const allocation of data.allocations) {
    await connection.execute('INSERT INTO payment_allocations VALUES (?,?,?)', [id, allocation.documentId, String(minor(allocation.amount))]);
  }
  await journal(connection, 'payments', id, 'POST', data.date, number,
    [line(accountCode(account), sign * amount, null, account.id), line(sales(kind) ? 'AR' : 'AP', -sign * amount, party.id)]);
  for (const document of documents) await updateOutstanding(ctx, kind, document);
  touch('payments', id);
  touch('accounts', account.id);
  touch('parties', party.id);
}

function taxTreatment(data, kind, settings, party) {
  const seller = data.supplierState || (sales(kind) ? settings.stateCode || settings.gstin?.slice(0, 2) : party.stateCode || party.gstin?.slice(0, 2));
  const place = data.placeOfSupply;
  if (data.taxOverride !== 'AUTO') {
    assert(data.overrideReason, 'Enter a reason for the GST treatment override');
    return data.taxOverride === 'INTRA';
  }
  const taxes = data.items.some(item => item.taxClass === 'TAXABLE' && minor(item.rate) > 0n);
  assert(!taxes || (seller && place), 'Set the supplier state and place of supply or use a reviewed GST override');
  return Boolean(seller && place && seller === place);
}

async function saveDocument(ctx, previous, raw) {
  const { connection, entity, id, action, touch } = ctx;
  assert(!previous || previous.status === 'DRAFT', 'Only drafts can be edited or posted', 409);
  const data = validation.document.parse(raw);
  assert(!data.dueDate || data.dueDate >= data.date, 'Due date must be on or after the document date');
  const party = await requireRow(connection, 'parties', data.partyId, true);
  partyAllowed(party, entity);
  const settings = await preferences(connection);
  if (action === 'save') {
    await record(connection, entity, id, { ...data, partyName: party.name }, { label: 'Draft · ' + party.name, status: 'DRAFT' });
    return;
  }
  assert(sales(entity) || data.supplierNumber, 'Enter the supplier invoice number');
  const intra = taxTreatment(data, entity, settings, party);
  const products = new Map();
  for (const item of data.items) {
    const product = await requireRow(connection, 'products', item.productId, true);
    products.set(item.productId, product);
    item.productName = product.name;
    item.productType = product.productType;
    item.category = product.category;
    item.description ||= product.description;
    item.hsn ||= product.hsn;
    item.unit ||= product.unit;
  }
  let calculated;
  try { calculated = calculateDocument(data.items, data.discount, intra, data.round); }
  catch (error) { assert(false, error.message); }
  const grand = BigInt(calculated.totals.total);
  const paid = minor(data.paid);
  assert(paid <= grand && (!paid || data.accountId), 'Immediate payment must be allocated to an account and fit the total');
  const prefix = sales(entity) ? settings.invoicePrefix : settings.purchasePrefix;
  const number = await nextNumber(connection, prefix, data.date);
  const entries = [];
  const isSale = sales(entity);
  for (const item of calculated.items) {
    const qty = units(item.quantity);
    const tax = BigInt(item.tax);
    const taxable = BigInt(item.taxable);
    const stockItem = item.productType === 'GOODS';
    const purchaseCost = taxable + (item.eligible ? 0n : tax);
    let cost = 0n;
    if (stockItem) {
      cost = await moveStock(connection, products.get(item.productId), isSale ? -qty : qty, isSale ? undefined : purchaseCost,
        isSale ? 'SALE' : 'PURCHASE', entity, id, data.date, number);
      touch('products', item.productId);
    }
    item.cost = String(abs(cost));
    if (isSale) entries.push(line('COGS', -cost), line('INVENTORY', cost));
    else entries.push(line(stockItem ? 'INVENTORY' : 'EXPENSE', purchaseCost), line('GST_IN', item.eligible ? tax : 0n));
  }
  const round = BigInt(calculated.totals.roundOff);
  if (isSale) {
    entries.push(line('AR', grand, party.id), line('SALES', -BigInt(calculated.totals.taxable) - round),
      line('GST_OUT', -BigInt(calculated.totals.tax)));
  } else {
    entries.push(line('AP', -grand, party.id), line('EXPENSE', round));
  }
  await record(connection, entity, id, { ...data, ...calculated, number, intra, partyName: party.name,
    billingAddress: data.billingAddress || party.billingAddress || '', shippingAddress: data.shippingAddress || party.shippingAddress || '',
    gstin: data.gstin || party.gstin, business: settings, terms: data.terms || settings.terms,
    paidMinor: '0', returned: '0', outstanding: String(grand) },
  { label: number + ' · ' + party.name, status: grand ? 'POSTED' : 'PAID',
    unique: isSale ? number : party.id + ':' + data.supplierNumber });
  await journal(connection, entity, id, 'POST', data.date, number, entries);
  touch('parties', party.id);
  if (paid) await recordPayment(ctx, randomUUID(), {
    partyId: party.id, direction: isSale ? 'IN' : 'OUT', date: data.date, amount: data.paid, method: data.method,
    accountId: data.accountId, reference: data.reference, notes: 'Payment at posting',
    allocations: [{ documentId: id, amount: data.paid }],
  });
}

async function postExpense(ctx, raw) {
  const { connection, id, touch } = ctx;
  const data = validation.expense.parse(raw);
  const amount = positive(minor(data.amount));
  const gst = minor(data.gst);
  assert(gst <= amount && (data.accountId || data.partyId), 'Provide a payment account or supplier and check GST');
  const account = data.accountId && await requireRow(connection, 'accounts', data.accountId, true);
  const party = data.partyId && await requireRow(connection, 'parties', data.partyId, true);
  if (!account) partyAllowed(party, 'purchases');
  const number = await nextNumber(connection, 'EXP', data.date);
  const { attachment, ...info } = data;
  const attachmentId = attachment && randomUUID();
  await record(connection, 'expenses', id, { ...info, number, attachmentId, amountMinor: String(amount) }, { label: number + ' · ' + data.title, status: 'POSTED' });
  if (attachment) {
    assert(/^[A-Za-z0-9+/]+={0,2}$/.test(attachment.data), 'Invalid receipt encoding');
    const content = Buffer.from(attachment.data, 'base64');
    const head = content.subarray(0, 8).toString('hex');
    const mime = head.startsWith('255044462d') ? 'application/pdf' : head.startsWith('ffd8ff') ? 'image/jpeg'
      : head === '89504e470d0a1a0a' ? 'image/png' : '';
    assert(mime && content.length <= 2097152, 'Upload a PDF, PNG or JPEG receipt under 2 MB');
    const filename = attachment.filename.replace(/[\x00-\x1f\x7f\\/:*?"<>|]/g, '_');
    await connection.execute('INSERT INTO hp_attachments VALUES (?,?,?,?,?)', [attachmentId, id, filename, mime, content]);
  }
  const eligible = data.eligible ? gst : 0n;
  await journal(connection, 'expenses', id, 'POST', data.date, number, [
    line('EXPENSE', amount - eligible), line('GST_IN', eligible),
    account ? line(accountCode(account), -amount, null, account.id) : line('AP', -amount, party.id),
  ]);
  if (account) touch('accounts', account.id);
  if (party) touch('parties', party.id);
}

async function postTransfer(ctx, raw) {
  const { connection, id, touch } = ctx;
  const data = validation.transfer.parse(raw);
  const amount = positive(minor(data.amount));
  assert(data.from !== data.to, 'Choose two different accounts');
  const from = await requireRow(connection, 'accounts', data.from, true);
  const to = await requireRow(connection, 'accounts', data.to, true);
  const number = await nextNumber(connection, 'TRF', data.date);
  await record(connection, 'transfers', id, { ...data, number, fromName: from.name, toName: to.name, amountMinor: String(amount) },
    { label: number + ' · ' + from.name + ' to ' + to.name, status: 'POSTED' });
  await journal(connection, 'transfers', id, 'POST', data.date, number,
    [line(accountCode(from), -amount, null, from.id), line(accountCode(to), amount, null, to.id)]);
  touch('accounts', from.id);
  touch('accounts', to.id);
}

async function adjust(ctx, raw) {
  const { connection, entity, id, operationId } = ctx;
  const data = validation.adjustment.parse(raw);
  const product = await requireRow(connection, entity, id, true);
  assert(product.productType === 'GOODS' && data.notes, 'Stock adjustments require a goods product and a reason');
  const quantity = positive(units(data.quantity));
  const incoming = data.direction === 'IN';
  const amount = await moveStock(connection, product, incoming ? quantity : -quantity,
    incoming ? valueAt(minor(data.unitCost), quantity) : undefined, incoming ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
    'adjustment', operationId, data.date, data.notes);
  await journal(connection, 'adjustment', operationId, 'POST', data.date, data.notes.slice(0, 255),
    [line('INVENTORY', amount), line(amount < 0n ? 'EXPENSE' : 'OTHER_INCOME', -amount)]);
  await updateBody(connection, entity, product, {});
}

async function cancelDocument(ctx, old, data) {
  const { connection, entity, id, touch } = ctx;
  assert(financeStatus(old) && !BigInt(old.paidMinor) && !old.returnItems,
    'Reverse allocated payments first. Documents with returns require an additional note.', 409);
  const isSale = sales(entity);
  let costVariance = 0n;
  for (const item of old.items.filter(item => item.productType === 'GOODS')) {
    const product = await requireRow(connection, 'products', item.productId);
    const quantity = units(item.quantity);
    const cost = BigInt(item.cost);
    const change = await moveStock(connection, product, isSale ? quantity : -quantity, isSale ? cost : undefined,
      'REVERSAL', entity, id, data.date, data.notes);
    if (!isSale) costVariance += change + cost;
    touch('products', product.id);
  }
  await reverseJournal(connection, entity, id, data.date, data.notes);
  if (costVariance) await journal(connection, entity, id, 'VALUATION', data.date, data.notes,
    [line('INVENTORY', costVariance), line('COGS', -costVariance)]);
  await updateBody(connection, entity, old, { reversalDate: data.date, reversalReason: data.notes, outstanding: '0' }, 'CANCELLED');
}

async function returnDocument(ctx, old, raw) {
  const { connection, entity, id, touch, operationId } = ctx;
  const data = validation.returnInput.parse(raw);
  chronological(data.date, old);
  assert(financeStatus(old), 'Select a posted document', 409);
  const isSale = sales(entity);
  const kind = isSale ? 'sales_returns' : 'purchase_returns';
  const itemState = { ...old.returnItems };
  const previousRound = BigInt(old.returnedRound || 0);
  const seen = new Set();
  const lines = [];
  const entries = [];
  for (const request of data.items) {
    const item = old.items[request.index];
    assert(item && !seen.has(request.index), 'Invalid or repeated return line');
    seen.add(request.index);
    const amount = positive(units(request.quantity));
    const already = BigInt(itemState[request.index] || 0);
    const original = units(item.quantity);
    assert(already + amount <= original, 'Return quantity exceeds the remaining quantity', 409);
    itemState[request.index] = String(already + amount);
    const share = value => divide(BigInt(value) * (already + amount), original) - divide(BigInt(value) * already, original);
    const lineItem = { ...item, quantity: request.quantity };
    for (const key of [...totalKeys.filter(key => !['tax','total','roundOff'].includes(key)), 'cost']) lineItem[key] = String(share(item[key]));
    const tax = BigInt(lineItem.cgst) + BigInt(lineItem.sgst) + BigInt(lineItem.igst);
    lineItem.tax = String(tax);
    lineItem.total = String(BigInt(lineItem.taxable) + tax);
    lines.push(lineItem);
    if (item.productType === 'GOODS') {
      const product = await requireRow(connection, 'products', item.productId);
      const cost = BigInt(lineItem.cost);
      const value = await moveStock(connection, product, isSale ? amount : -amount, isSale ? cost : undefined,
        isSale ? 'SALES_RETURN' : 'PURCHASE_RETURN', kind, operationId, data.date, data.notes);
      entries.push(line('INVENTORY', value), line('COGS', isSale ? -value : -value - BigInt(lineItem.taxable) - (item.eligible ? 0n : tax)));
      touch('products', product.id);
    } else if (!isSale) entries.push(line('EXPENSE', -BigInt(lineItem.taxable) - (item.eligible ? 0n : tax)));
    if (!isSale && item.eligible) entries.push(line('GST_IN', -tax));
  }
  const result = totals(lines);
  const rawReturn = BigInt(result.total);
  const originalRound = BigInt(old.totals.roundOff);
  const originalRaw = BigInt(old.totals.total) - originalRound;
  const previousRaw = BigInt(old.returned || 0) - previousRound;
  const round = originalRaw ? divide(originalRound * (rawReturn + previousRaw), originalRaw) - previousRound : 0n;
  const amount = rawReturn + round;
  result.roundOff = String(round);
  result.total = String(amount);
  assert(amount >= 0n && amount <= BigInt(old.totals.total) - BigInt(old.returned || 0),
    'Return exceeds the remaining value of the document', 409);
  if (isSale) entries.push(line('AR', -amount, old.partyId), line('SALES', BigInt(result.taxable) + round), line('GST_OUT', BigInt(result.tax)));
  else entries.push(line('AP', amount, old.partyId), line('EXPENSE', -round));
  const number = await nextNumber(connection, isSale ? 'CN' : 'DN', data.date);
  await record(connection, kind, operationId, { ...data, number, documentId: id, documentNumber: old.number,
    partyId: old.partyId, partyName: old.partyName, business: old.business, gstin:old.gstin,
    billingAddress:old.billingAddress, shippingAddress:old.shippingAddress, placeOfSupply:old.placeOfSupply,
    totals: result, items: lines },
  { label: number + ' · ' + old.number, status: 'POSTED' });
  await journal(connection, kind, operationId, 'POST', data.date, number, entries);
  const latestReturnDate = data.date > (old.latestReturnDate || '') ? data.date : old.latestReturnDate;
  await updateOutstanding(ctx, entity, { ...old, returnItems: itemState, latestReturnDate,
    returned: String(BigInt(old.returned || 0) + amount), returnedRound: String(previousRound + round) });
  touch(kind, operationId);
  touch('parties', old.partyId);
}

async function reverse(ctx, old, raw) {
  const { connection, entity, id, touch } = ctx;
  const data = validation.correction.parse(raw);
  if (old.status === 'DRAFT') {
    assert(['sales','purchases'].includes(entity), 'Only document drafts can be cancelled', 409);
    await updateBody(connection, entity, old, { reversalReason: data.notes }, 'CANCELLED');
    return;
  }
  chronological(data.date, old);
  if (['sales','purchases'].includes(entity)) {
    await cancelDocument(ctx, old, data);
  } else {
    assert(['payments','expenses','transfers'].includes(entity) && old.status === 'POSTED',
      'Only posted transactions can be reversed', 409);
    await reverseJournal(connection, entity, id, data.date, data.notes);
    await updateBody(connection, entity, old, { reversalDate: data.date, reversalReason: data.notes }, 'REVERSED');
    if (entity === 'payments') {
      for (const allocation of old.allocations) {
        const kind = docKind(old.direction, old.purpose);
        const document = await requireRow(connection, kind, allocation.documentId);
        await updateOutstanding(ctx, kind, document);
      }
    }
  }
  if (old.partyId) touch('parties', old.partyId);
  for (const id of [old.accountId, old.from, old.to].filter(Boolean)) touch('accounts', id);
}

export async function mutateFinance(ctx, previous, raw) {
  const { entity, action, id } = ctx;
  if (action === 'reverse' || action === 'cancel') return reverse(ctx, previous, raw);
  if (['sales','purchases'].includes(entity)) {
    if (action === 'return') return returnDocument(ctx, previous, raw);
    if (['save','post'].includes(action)) return saveDocument(ctx, previous, raw);
  }
  if (action === 'adjust' && entity === 'products') return adjust(ctx, raw);
  assert(!previous && action === 'post', 'This action is unavailable for the current record', 409);
  if (entity === 'payments') return recordPayment(ctx, id, validation.payment.parse(raw));
  if (entity === 'expenses') return postExpense(ctx, raw);
  if (entity === 'transfers') return postTransfer(ctx, raw);
  assert(false, 'Unsupported action');
}
