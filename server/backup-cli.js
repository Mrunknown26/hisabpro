import { backupService } from './backup.js';
import { pool } from './database.js';

try {
  const result = await backupService(pool).create('CLI');
  console.log('Verified backup ' + result.id + ' (' + result.size + ' bytes)');
  if (result.retentionWarning) console.log(result.retentionWarning);
} catch (error) {
  console.error(error.status ? error.message : 'Backup failed: ' + (error.code || error.name));
  process.exitCode = 1;
} finally {
  await pool.end();
}
