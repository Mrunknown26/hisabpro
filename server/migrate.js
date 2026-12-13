import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { pool } from './database.js';

export async function migrate(database = pool) {
  const connection = await database.getConnection();
  const lock = 'hisabpro-migrate:' + createHash('sha256')
    .update(connection.config.database).digest('hex').slice(0, 40);
  try {
    const [[{ acquired }]] = await connection.execute('SELECT GET_LOCK(?, 15) acquired', [lock]);
    if (!acquired) throw Error('Migration lock unavailable');
    await connection.query(`CREATE TABLE IF NOT EXISTS hp_migrations (
      version VARCHAR(100) PRIMARY KEY, checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    const directory = new URL('./migrations/', import.meta.url);
    for (const version of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
      const sql = await readFile(new URL(version, directory), 'utf8');
      const checksum = createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
      const [[existing]] = await connection.execute('SELECT checksum FROM hp_migrations WHERE version=?', [version]);
      if (existing) {
        if (existing.checksum !== checksum) throw Error('Applied migration changed: ' + version);
        continue;
      }
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) {
        await connection.query(statement);
      }
      await connection.execute('INSERT INTO hp_migrations(version,checksum) VALUES (?,?)', [version, checksum]);
      console.log('Applied', version);
    }
  } finally {
    await connection.execute('SELECT RELEASE_LOCK(?)', [lock]).finally(() => connection.release());
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await migrate(); }
  catch (error) { console.error(error.code || error.message); process.exitCode = 1; }
  finally { await pool.end(); }
}
