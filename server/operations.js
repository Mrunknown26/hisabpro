import { createHash } from 'node:crypto';
import { z } from 'zod';
import * as validation from '../shared/validation.js';
import { minor, units, businessDate, phoneNumber } from '../shared/calculations.js';
import { transaction, json } from './database.js';
import { accountCode, assert, get, journal, line, moveStock, preferenceId, record, snapshot, updateBody, valueAt } from './ledger.js';
import { mutateFinance } from './finance.js';

const masterSchemas = {
  parties: validation.party, products: validation.product, accounts: validation.account, preferences: validation.preferences,
  categories: z.object({ name: z.string().trim().min(1).max(160) }),
  expense_categories: z.object({ name: z.string().trim().min(1).max(160) }),
};
const mutableFields = {
  parties: ['openingBalance','openingType','openingDate'],
  products: ['openingStock','openingDate','productType'],
  accounts: ['openingBalance','openingDate','accountType'],
};

export async function requireRow(connection, kind, id, active = false) {
  const row = await get(connection, kind, id);
  assert(row, 'Record not found', 404);
  assert(!active || row.status === 'ACTIVE', 'Select an active ' + ({ parties: 'party', products: 'product', accounts: 'account' }[kind] || 'record'), 409);
  return row;
}

export async function preferences(connection) {
  return await get(connection, 'preferences', preferenceId) || validation.preferences.parse({});
}

async function saveMaster(ctx, previous, input) {
  const { connection, entity, id, action } = ctx;
  const data = masterSchemas[entity].parse(input);
  const initial = entity === 'products' ? units(data.openingStock)
    : ['parties','accounts'].includes(entity) ? minor(data.openingBalance) : 0n;
  if (entity === 'products') assert(minor(data.rate) <= 10000n, 'GST rate must be between 0% and 100%');
  if (entity === 'preferences' && data.logo) {
    const [prefix, base64] = data.logo.split(',');
    const bytes = Buffer.from(base64, 'base64');
    const head = bytes.subarray(0,8).toString('hex');
    assert(bytes.length <= 65536 && (prefix.startsWith('data:image/png') ? head === '89504e470d0a1a0a' : head.startsWith('ffd8ff')),
      'Use a PNG or JPEG business logo under 64 KB');
  }
  if (initial) data.openingDate ||= businessDate();
  for (const key of mutableFields[entity] || []) {
    if (previous) {
      const fallback = key === 'openingType' ? 'RECEIVABLE' : key === 'openingDate' ? '' : '0';
      const old = previous[key] ?? fallback;
      const equal = ['openingStock','openingBalance'].includes(key) ? units(old) === units(data[key]) : old === data[key];
      assert(equal, 'Opening entries and account or product type are fixed after creation. Use a new transaction for adjustments.', 409);
    }
  }
  const status = action === 'archive' ? 'ARCHIVED' : previous?.status || 'ACTIVE';
  if (entity === 'parties') {
    if (previous) await connection.execute('UPDATE parties SET name=?,kind=?,phone=?,gstin=?,version=version+1 WHERE id=?',
      [data.name, data.kind, data.phone, data.gstin, id]);
    else await connection.execute('INSERT INTO parties(id,name,kind,phone,gstin) VALUES (?,?,?,?,?)',
      [id, data.name, data.kind, data.phone, data.gstin]);
    await connection.execute('INSERT INTO hp_party_details VALUES (?,?) ON DUPLICATE KEY UPDATE body=VALUES(body)',
      [id, JSON.stringify({ ...data, status })]);
  } else {
    await record(connection, entity, id, data, { label: data.name || 'Document preferences', status,
      unique: entity === 'products' ? data.sku : ['categories','expense_categories'].includes(entity) ? data.name : null });
  }
  if (!previous && initial) {
    const date = data.openingDate;
    if (entity === 'parties') {
      const sign = data.openingType === 'RECEIVABLE' ? initial : -initial;
      await journal(connection, entity, id, 'OPENING', date, data.name,
        [line(sign > 0n ? 'AR' : 'AP', sign, id), line('OPENING', -sign)]);
    }
    if (entity === 'products') {
      assert(data.productType === 'GOODS', 'Services cannot have opening stock');
      const cost = await moveStock(connection, { ...data, id }, initial, valueAt(minor(data.purchasePrice), initial),
        'OPENING', entity, id, date, 'Opening stock');
      await journal(connection, entity, id, 'OPENING', date, data.name, [line('INVENTORY', cost), line('OPENING', -cost)]);
    }
    if (entity === 'accounts') await journal(connection, entity, id, 'OPENING', date, data.name,
      [line(accountCode(data), initial, null, id), line('OPENING', -initial)]);
  }
}

const messageStates = { opened: 'OPENED_IN_WHATSAPP', failed: 'FAILED_TO_OPEN', sent: 'USER_CONFIRMED_SENT', cancel: 'CANCELLED' };
async function mutateMessage(ctx, previous, payload) {
  const { connection, entity, id, action } = ctx;
  if (action === 'save') {
    const data = validation.message.parse(payload);
    if (data.partyId) await requireRow(connection, 'parties', data.partyId);
    try { data.phone = phoneNumber(data.phone); }
    catch (error) { assert(false, error.message); }
    assert(!previous || ['PENDING','FAILED_TO_OPEN'].includes(previous.status), 'Only pending messages can be edited', 409);
    await record(connection, entity, id, data, { label: data.messageType + ' · ' + data.phone, status: 'PENDING' });
    return;
  }
  assert(previous && messageStates[action] && !['CANCELLED','USER_CONFIRMED_SENT'].includes(previous.status), 'Invalid message status change', 409);
  assert(action !== 'sent' || previous.status === 'OPENED_IN_WHATSAPP', 'Open the message before confirming it was sent');
  await updateBody(connection, entity, previous, action === 'opened' ? { lastOpened: new Date().toISOString() } : {}, messageStates[action]);
}

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function applyOperation(pool, raw, epoch) {
  const operation = validation.command.parse(raw);
  const { operationId, entity, id, action, version, payload } = operation;
  const payloadHash = hash(operation);
  return transaction(pool, async connection => {
    const [[state]] = await connection.query('SELECT sequence,epoch FROM hp_state WHERE singleton=1 FOR UPDATE');
    assert(!epoch || epoch === state.epoch, 'Database was restored. Review the pending operation before retrying.', 409);
    const [[prior]] = await connection.execute('SELECT payload_hash,result FROM operations WHERE id=?', [operationId]);
    if (prior) {
      const legacy = entity === 'parties' && action === 'save' && !version && hash({
        operationId, id, name: payload.name, kind: payload.kind, phone: payload.phone, gstin: payload.gstin,
      }) === prior.payload_hash;
      assert(prior.payload_hash === payloadHash || legacy, 'Operation ID already refers to a different command', 409);
      return { record: json(prior.result), replayed: true };
    }
    assert(entity !== 'preferences' || id === preferenceId, 'Invalid preferences identifier');
    const previous = await get(connection, entity, id);
    assert(previous ? previous.version === version : !version, 'Record changed on another device. Review its latest version.', 409);
    assert(previous || ['save','post'].includes(action), 'Record not found', 404);

    const affected = new Map();
    const touch = (kind, id) => affected.set(kind + ':' + id, { kind, id });
    const context = { connection, entity, id, action, touch, operationId };
    if (masterSchemas[entity] && ['save','archive'].includes(action)) {
      await saveMaster(context, previous, action === 'archive' ? previous : payload);
    } else if (entity === 'whatsapp') {
      await mutateMessage(context, previous, payload);
    } else {
      await mutateFinance(context, previous, payload);
    }
    touch(entity, id);
    let sequence = BigInt(state.sequence);
    let result;
    for (const change of affected.values()) {
      const row = await get(connection, change.kind, change.id);
      if (!row) continue;
      const body = await snapshot(connection, change.kind, row);
      if (change.kind === entity && change.id === id) result = body;
      sequence += 1n;
      await connection.execute('INSERT INTO sync_changes(sequence,entity_kind,entity_id,operation_id,body) VALUES (?,?,?,?,?)',
        [String(sequence), change.kind, change.id, operationId, JSON.stringify(body)]);
    }
    assert(result, 'Missing operation result', 500);
    await connection.execute('UPDATE hp_state SET sequence=? WHERE singleton=1', [String(sequence)]);
    await connection.execute('INSERT INTO operations(id,payload_hash,result) VALUES (?,?,?)', [operationId, payloadHash, JSON.stringify(result)]);
    await connection.execute(`INSERT INTO hp_audit_events(operation_id,entity_kind,entity_id,action,base_version,final_version)
      VALUES (?,?,?,?,?,?)`, [operationId, entity, id, action, version ?? null, result.version]);
    return { record: result, epoch: state.epoch, cursor: String(sequence) };
  }).catch(error => {
    if (error.code === 'ER_DUP_ENTRY') assert(false, 'Duplicate identifier, SKU, category or supplier invoice number', 409);
    throw error;
  });
}

