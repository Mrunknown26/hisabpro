import Dexie from 'dexie';

export const db = new Dexie('hisabpro-v1');
db.version(1).stores({ parties: 'id,name', outbox: 'operationId' });
db.version(2).stores({
  parties: 'id,name', outbox: 'operationId', records: '[entity+id],entity,[entity+date]',
  pending: 'operationId,entity,id,status,createdAt', settings: 'key', responses: 'url',
}).upgrade(async tx => {
  const legacy = await tx.table('outbox').toArray();
  const parties = await tx.table('parties').toArray();
  await tx.table('records').bulkPut(parties.filter(row => !row.pending).map(row => ({ ...row, entity: 'parties', label: row.name, status: 'ACTIVE' })));
  await tx.table('pending').bulkPut(legacy.map(({ operationId, id, ...payload }) => ({
    operationId, id, payload, entity: 'parties', action: 'save', createdAt: new Date().toISOString(), status: 'PENDING', attempts: 0,
  })));
});
db.version(3).stores({
  records: '[entity+id],entity,[entity+date],[entity+label]',
});

const entities = ['parties','products','accounts','sales','purchases','payments','expenses','transfers','whatsapp',
  'preferences','categories','expense_categories','sales_returns','purchase_returns'];
export const preferenceId = '0c6854cd-a821-4326-a6c4-2ae58fad5b3e';

export async function api(url, body) {
  let response;
  try {
    response = await fetch('/api' + url, {
      signal: AbortSignal.timeout(url.includes('/backups') ? 120000 : 20000),
      ...(body === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }),
    });
  } catch {
    throw Error('Server unreachable. Check your connection and the desktop service.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) {
    const error = Error(result?.error || 'The desktop server could not complete the request.');
    error.status = response.status;
    throw error;
  }
  return result;
}

export async function cached(url) {
  try {
    const value = await api(url);
    await db.responses.put({ url, value });
    return { value, stale: false };
  } catch (error) {
    const previous = await db.responses.get(url);
    if (previous && (!error.status || error.status >= 500)) return { value: previous.value, stale: true };
    throw error;
  }
}

export const events = new EventTarget();
let connected = false;
let status = { connected, running: false, error: '' };
export const syncState = () => status;
function signal(patch) {
  status = { ...status, ...patch };
  events.dispatchEvent(new Event('update'));
}

async function baseline(state, previous) {
  await db.transaction('rw', db.settings, db.records, db.responses, db.pending, async () => {
    await db.records.clear();
    await db.responses.clear();
    await db.settings.delete('sync');
    if (previous && previous.epoch !== state.epoch) {
      await db.pending.toCollection().modify({ status: 'REVIEW', error: 'Database restored. Review against the current server records.' });
    }
  });
  for (const entity of entities) {
    let after = '';
    do {
      const query = new URLSearchParams({ kind: entity, after });
      const page = await api('/sync/bootstrap?' + query);
      if (page.epoch !== state.epoch) throw Error('Database changed during synchronization. Retry.');
      await db.records.bulkPut(page.rows.map(row => ({ ...row, entity })));
      after = page.next;
    } while (after);
  }
  await db.settings.put({ key: 'sync', ...state });
  return state;
}

async function download(state) {
  let more;
  do {
    const data = await api('/sync/pull?' + new URLSearchParams({ epoch: state.epoch, cursor: state.cursor }));
    state = { key: 'sync', epoch: data.epoch, cursor: data.cursor };
    await db.transaction('rw', db.settings, db.records, async () => {
      for (const change of data.changes) {
        if (change.body.deleted) await db.records.delete([change.kind, change.id]);
        else await db.records.put({ ...change.body, entity: change.kind });
      }
      await db.settings.put(state);
    });
    more = data.more;
  } while (more);
  return state;
}

function batches(items) {
  const result = [];
  let batch = [];
  let length = 0;
  for (const item of items) {
    const size = JSON.stringify(item).length;
    if (batch.length >= 25 || (batch.length && length + size > 2400000)) {
      result.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(item);
    length += size;
  }
  if (batch.length) result.push(batch);
  return result;
}

async function upload(epoch, manual) {
  const queue = (await db.pending.where('status').equals('PENDING').toArray())
    .filter(item => manual || !item.retryAfter || item.retryAfter <= Date.now())
    .sort((a,b) => a.createdAt.localeCompare(b.createdAt));
  for (const operations of batches(queue)) {
    try {
      const results = await api('/sync/push', { epoch, operations });
      await db.transaction('rw', db.pending, db.outbox, async () => {
        for (const result of results) {
          if (result.error) await db.pending.update(result.operationId, { status: result.status === 409 ? 'CONFLICT' : 'FAILED', error: result.error });
          else {
            await db.pending.delete(result.operationId);
            await db.outbox.delete(result.operationId);
          }
        }
      });
    } catch (error) {
      for (const operation of operations) {
        const attempts = operation.attempts + 1;
        await db.pending.update(operation.operationId, { attempts, retryAfter: Date.now() + Math.min(300000, 2000 * 2 ** Math.min(attempts, 8)), error: error.message });
      }
      throw error;
    }
  }
}

let running;
export function sync(manual = false) {
  if (running) return running;
  const work = async () => {
    signal({ running: true, error: '' });
    try {
      const remote = await api('/sync/status');
      let state = await db.settings.get('sync');
      if (!state || state.epoch !== remote.epoch) state = await baseline(remote, state);
      state = await download(state);
      await upload(state.epoch, manual);
      await download(state);
      signal({ connected: true, error: '' });
    } catch (error) {
      signal({ connected: false, error: error.message });
    } finally {
      signal({ running: false });
      events.dispatchEvent(new Event('settled'));
    }
  };
  running = (navigator.locks ? navigator.locks.request('hisabpro-sync', work) : work()).finally(() => { running = null; });
  return running;
}

export async function submit(entity, action, payload, row) {
  const operation = {
    operationId: crypto.randomUUID(), id: row?.id || crypto.randomUUID(), version: row?.version,
    entity, action, payload, status: 'PENDING', attempts: 0, createdAt: new Date().toISOString(),
  };
  if (running) await running;
  await db.transaction('rw', db.pending, async () => {
    const others = await db.pending.where('id').equals(operation.id).toArray();
    if (row?.localOperation) {
      const draft = others.find(item => item.operationId === row.localOperation);
      if (!draft || draft.attempts || !['FAILED','PENDING'].includes(draft.status) || draft.action !== 'save') {
        throw Error('Review the current pending operation before editing this draft.');
      }
      await db.pending.delete(draft.operationId);
    } else if (others.length) {
      throw Error('This record already has a queued change. Review it from Pending operations.');
    }
    await db.pending.add(operation);
  });
  signal({});
  await sync(true);
  const remaining = await db.pending.get(operation.operationId);
  if (remaining && remaining.status !== 'PENDING') throw Error(remaining.error);
  return { id: operation.id, pending: Boolean(remaining) };
}

export async function queued() {
  return (await db.pending.toArray()).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
}

export async function discard(operationId) {
  if (running) await running;
  await db.transaction('rw', db.pending, db.outbox, async () => {
    await db.pending.delete(operationId);
    await db.outbox.delete(operationId);
  });
  signal({});
}

export async function retry(operation, latestVersion) {
  if (running) await running;
  if (operation.status === 'PENDING') return sync(true);
  if (operation.status === 'REVIEW' || latestVersion !== operation.version) {
    const replacement = { ...operation, operationId: crypto.randomUUID(), version: latestVersion,
      status:'PENDING', retryAfter:0, attempts:0, error:'' };
    await db.transaction('rw', db.pending, db.outbox, async () => {
      if (!await db.pending.get(operation.operationId)) throw Error('This operation already changed in another tab.');
      await db.pending.add(replacement);
      await db.pending.delete(operation.operationId);
      await db.outbox.delete(operation.operationId);
    });
    return sync(true);
  }
  await db.pending.update(operation.operationId, { status: 'PENDING', retryAfter: 0, error: '' });
  return sync(true);
}

export async function lookup(entity, id) {
  return id && db.records.get([entity,id]);
}

export async function localRow(entity, id) {
  const saved = await lookup(entity,id);
  if (saved) return saved;
  const pending = (await db.pending.where('id').equals(id).toArray()).find(row => row.entity === entity);
  if (pending) return provisional(pending);
}

function provisional(row) {
  return { ...row.payload, id: row.id, entity: row.entity, label: row.payload.name || row.payload.title || 'Provisional transaction',
    status: row.status === 'PENDING' ? 'PROVISIONAL' : row.status, localOperation: row.operationId, localAction: row.action };
}

export async function localList(entity, { search = '', status = '', from = '', to = '', predicate = () => true, limit = 50, page = 0, includePending = false } = {}) {
  const match = row => {
    const searchable = [row.label,row.name,row.sku,row.reference,row.phone,row.gstin,row.partyName,row.supplierNumber,row.content].join(' ').toLowerCase();
    return searchable.includes(search.toLowerCase()) && (!status || status === row.status)
      && (!from || row.date >= from) && (!to || row.date <= to) && predicate(row);
  };
  const dated = ['sales','purchases','payments','expenses','transfers','sales_returns','purchase_returns'].includes(entity);
  const collection = dated
    ? db.records.where('[entity+date]').between([entity,from || Dexie.minKey],[entity,to || Dexie.maxKey],true,true).reverse()
    : db.records.where('[entity+label]').between([entity,Dexie.minKey],[entity,Dexie.maxKey],true,true);
  const records = await collection.filter(match).offset(page * limit).limit(limit + 1).toArray();
  const pending = includePending && page === 0 ? (await db.pending.where('entity').equals(entity).toArray())
    .filter(row => row.action === 'save' || row.action === 'post').map(provisional).filter(match) : [];
  const ids = new Set(records.map(row => row.id));
  return { rows: [...pending.filter(row => !ids.has(row.id)), ...records.slice(0, limit)], more: records.length > limit };
}
