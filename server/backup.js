import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { schemaGeneration, transaction } from './database.js';
import { assert } from './ledger.js';

const tables = [
  'parties','operations','hp_party_details','hp_records','hp_sequences','chart_of_accounts',
  'journal_entries','journal_lines','inventory_balances','stock_movements','payment_allocations','hp_attachments','hp_audit_events',
];
const filename = id => 'hisabpro-' + id + '.json';
const filePattern = /^hisabpro-([0-9a-f-]{36})\.json$/;
const maxBytes = 250 * 1024 * 1024;
const checksum = bytes => createHash('sha256').update(bytes).digest('hex');

export function backupService(pool, options = {}) {
  const root = path.resolve(options.root || process.env.STORAGE_ROOT || (process.platform === 'win32'
    ? path.join(process.env.ProgramData || 'C:/ProgramData', 'HisabPro') : './data'));
  const directory = path.resolve(options.directory || process.env.BACKUP_DIRECTORY || path.join(root, 'backups'));
  const keyFile = path.join(root, 'config', 'backup.key');
  const retention = Number(options.retention ?? process.env.BACKUP_RETENTION ?? 14);
  let active = null;
  const withJob = callback => {
    assert(!active, 'Another backup or restore is running', 409);
    active = Promise.resolve().then(callback).finally(() => { active = null; });
    return active;
  };

  async function key(create = false) {
    if (create) {
      await mkdir(path.dirname(keyFile), { recursive: true, mode: 0o700 });
      await writeFile(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 }).catch(error => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
    try {
      const secret = await readFile(keyFile);
      assert(secret.length === 32, 'Backup verification key is invalid');
      return secret;
    } catch (error) {
      if (error.code === 'ENOENT') assert(false, 'Backup verification key was not found', 409);
      throw error;
    }
  }

  async function verify(id) {
    assert(/^[0-9a-f-]{36}$/.test(id), 'Invalid backup ID', 404);
    const location = path.join(directory, filename(id));
    let details;
    try { details = await stat(location); }
    catch (error) { if (error.code === 'ENOENT') assert(false, 'Backup not found', 404); throw error; }
    assert(details.isFile() && details.size <= maxBytes, 'Invalid backup file');
    let archive;
    try { archive = JSON.parse(await readFile(location, 'utf8')); }
    catch { assert(false, 'Invalid backup format'); }
    assert(archive?.manifest?.id === id && archive.manifest.schema === schemaGeneration
      && /^[0-9a-f]{64}$/.test(archive.sha256) && /^[0-9a-f]{64}$/.test(archive.signature)
      && typeof archive.payload === 'string', 'Invalid or incompatible backup');
    const digest = checksum(archive.payload);
    const signature = createHmac('sha256', await key()).update(JSON.stringify(archive.manifest)).update(digest).digest();
    assert(digest === archive.sha256 && timingSafeEqual(signature, Buffer.from(archive.signature, 'hex')), 'Backup checksum or signature failed');
    const data = JSON.parse(archive.payload);
    assert(tables.every(table => Array.isArray(data[table]) && data[table].length === archive.manifest.counts[table]), 'Backup row counts failed');
    return { id, ...archive.manifest, sha256: digest, size: details.size, location, data };
  }

  async function createSnapshot(connection, reason) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const secret = await key(true);
    const data = {};
    for (const table of tables) {
      const [rows] = await connection.query('SELECT * FROM ' + table);
      data[table] = rows.map(row => Object.fromEntries(Object.entries(row).map(([column, value]) =>
        [column, Buffer.isBuffer(value) ? { binary: value.toString('base64') } : value])));
    }
    const payload = JSON.stringify(data);
    const id = randomUUID();
    const manifest = { id, schema: schemaGeneration, createdAt: new Date().toISOString(), reason,
      counts: Object.fromEntries(tables.map(table => [table, data[table].length])) };
    const sha256 = checksum(payload);
    const signature = createHmac('sha256', secret).update(JSON.stringify(manifest)).update(sha256).digest('hex');
    const archive = JSON.stringify({ manifest, sha256, signature, payload });
    assert(Buffer.byteLength(archive) <= maxBytes, 'Application backup exceeds the local archive size limit', 413);
    const location = path.join(directory, filename(id));
    await writeFile(location + '.tmp', archive, { flag: 'wx', mode: 0o600 });
    await rename(location + '.tmp', location);
    const { data: ignored, location: file, ...result } = await verify(id);
    return result;
  }

  async function list() {
    const files = await readdir(directory).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const history = [];
    for (const file of files) {
      const id = file.match(filePattern)?.[1];
      if (!id) continue;
      try {
        const { data, location, ...metadata } = await verify(id);
        history.push({ ...metadata, status: 'VERIFIED' });
      } catch (error) {
        history.push({ id, status: 'INVALID', error: error.status ? error.message : 'Backup could not be read' });
      }
    }
    return history.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async function keepRecent() {
    if (!Number.isSafeInteger(retention) || retention < 1) return;
    const verified = (await list()).filter(file => file.status === 'VERIFIED');
    for (const file of verified.slice(retention)) await unlink(path.join(directory, filename(file.id)));
  }

  function create(reason = 'MANUAL') {
    return withJob(async () => {
      const result = await transaction(pool, connection => createSnapshot(connection, reason));
      let retentionWarning;
      try { await keepRecent(); }
      catch { retentionWarning = 'Backup verified. Could not apply retention.'; }
      return { ...result, retentionWarning };
    });
  }

  function restore(id, confirmation) {
    assert(confirmation === 'RESTORE', 'Explicit restore confirmation is required');
    return withJob(async () => {
      const source = await verify(id);
      return transaction(pool, async connection => {
        await connection.query('SELECT sequence FROM hp_state WHERE singleton=1 FOR UPDATE');
        const previous = await createSnapshot(connection, 'PRE_RESTORE');
        await connection.query('DELETE FROM sync_changes');
        for (const table of [...tables].reverse()) await connection.query('DELETE FROM ' + table);
        for (const table of tables) {
          const [definition] = await connection.query('SHOW COLUMNS FROM ' + table);
          const columns = definition.map(column => column.Field);
          const records = source.data[table];
          const batchSize = table === 'hp_attachments' ? 1 : 25;
          for (let index = 0; index < records.length; index += batchSize) {
            const values = records.slice(index, index + batchSize).map(row => columns.map(column => {
              assert(Object.hasOwn(row, column), 'Backup table no longer matches schema: ' + table, 409);
              const value = row[column];
              if (value?.binary !== undefined) return Buffer.from(value.binary, 'base64');
              return value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
            }));
            await connection.query('INSERT INTO ' + table + ' (' + columns.map(column => '\x60' + column + '\x60').join(',') + ') VALUES ?', [values]);
          }
          const [[{ count }]] = await connection.query('SELECT COUNT(*) count FROM ' + table);
          assert(BigInt(count) === BigInt(records.length), 'Restore row verification failed', 500);
        }
        const [[{ unbalanced }]] = await connection.query(`SELECT COUNT(*) unbalanced FROM (
          SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING SUM(debit) <> SUM(credit)
        ) errors`);
        assert(!BigInt(unbalanced), 'Restored journals do not balance', 500);
        const [[{ mismatches }]] = await connection.query(`SELECT COUNT(*) mismatches FROM inventory_balances b
          LEFT JOIN (SELECT product_id,SUM(quantity) quantity,SUM(value_minor) value_minor FROM stock_movements GROUP BY product_id) m
          USING(product_id) WHERE b.quantity<>COALESCE(m.quantity,0) OR b.value_minor<>COALESCE(m.value_minor,0)`);
        assert(!BigInt(mismatches), 'Restored inventory could not be reconciled', 500);
        const epoch = randomUUID();
        await connection.execute('UPDATE hp_state SET epoch=?,sequence=0 WHERE singleton=1', [epoch]);
        return { restored: id, preRestore: previous.id, epoch };
      });
    });
  }

  return { list, create, verify, restore, busy: () => Boolean(active) };
}
