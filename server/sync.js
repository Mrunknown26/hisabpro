import { assert, kinds, list, snapshot } from './ledger.js';
import { json, transaction } from './database.js';

const pageSize = 100;

export async function syncStatus(connection) {
  const [[row]] = await connection.query('SELECT epoch,sequence AS change_cursor FROM hp_state WHERE singleton=1');
  return { epoch: row.epoch, cursor: row.change_cursor };
}

export async function bootstrap(pool, kind, after) {
  assert(kinds.includes(kind), 'Unknown synchronization entity');
  return transaction(pool, async connection => {
    const state = await syncStatus(connection);
    const records = await list(connection, kind, { after, limit: pageSize + 1 });
    const rows = [];
    for (const record of records.slice(0, pageSize)) rows.push(await snapshot(connection, kind, record));
    return { ...state, rows, next: records.length > pageSize ? rows.at(-1).id : '' };
  });
}

export async function pull(pool, epoch, cursor) {
  return transaction(pool, async connection => {
    const state = await syncStatus(connection);
    assert(state.epoch === epoch && BigInt(cursor) <= BigInt(state.cursor), 'Authoritative database changed. Bootstrap again.', 409);
    const [rows] = await connection.execute(`SELECT sequence,entity_kind kind,entity_id id,body FROM sync_changes
      WHERE sequence > CAST(? AS UNSIGNED) ORDER BY sequence LIMIT 101`, [cursor]);
    const changes = rows.slice(0, pageSize).map(row => ({ ...row, body: json(row.body) }));
    return { epoch, changes, cursor: changes.at(-1)?.sequence ?? cursor, more: rows.length > pageSize };
  });
}

