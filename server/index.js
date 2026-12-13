import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { Server } from 'socket.io';
import { z, ZodError } from 'zod';
import { pool, schemaGeneration } from './database.js';
import { date, id } from '../shared/validation.js';
import { assert, get, kinds, preferenceId, snapshot, statement } from './ledger.js';
import { applyOperation, preferences } from './operations.js';
import { bootstrap, pull, syncStatus } from './sync.js';
import { dashboard, productHistory, publicList, report } from './reports.js';
import { backupService } from './backup.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const empty = schema => schema.or(z.literal('')).default('');
const filters = z.object({
  from: empty(date), to: empty(date), search: empty(z.string().max(160)), status: empty(z.string().max(40)),
  party: empty(id), product: empty(id), account: empty(id), category: empty(z.string().max(255)),
  group: z.string().default('date'), after: empty(id), limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function createApplication(database = pool, options = {}) {
  const port = options.port ?? Number(process.env.PORT || 3000);
  const app = express();
  const server = createServer(app);
  const originList = ['http://127.0.0.1:' + port, 'http://localhost:' + port, 'http://[::1]:' + port];
  if (process.env.NODE_ENV !== 'production') originList.push('http://localhost:5173', 'http://127.0.0.1:5173');
  for (const origin of (options.origins || process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean)) {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' || parsed.origin !== origin) throw Error('ALLOWED_ORIGINS must contain HTTPS origins without paths');
    originList.push(origin);
  }
  const origins = new Set(originList);
  const hosts = new Set(originList.map(origin => new URL(origin).host));
  const networkAccess = req => {
    const host = req.headers.host;
    const origin = req.headers.origin;
    const forwarded = req.headers['x-forwarded-host'];
    return hosts.has(host) && (!forwarded || hosts.has(forwarded)) && (!origin || origins.has(origin))
      && req.headers['sec-fetch-site'] !== 'cross-site';
  };
  const io = new Server(server, { allowRequest: (req, callback) => callback(null, networkAccess(req)) });
  const backup = backupService(database, options.backup);
  let restoring = false;

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (!hosts.has(req.headers.host)) return res.status(403).json({ error: 'Host is not allowed' });
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    next();
  });
  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!networkAccess(req)) return res.status(403).json({ error: 'Request origin is not allowed' });
    if (restoring && !['/health','/backups'].includes(req.path)) return res.status(503).json({ error: 'Restore in progress' });
    next();
  });
  api.use(express.json({ limit: '3mb' }));

  async function mutate(raw, epoch) {
    const value = await applyOperation(database, raw, epoch);
    if (!value.replayed) io.emit('changes', { epoch: value.epoch, cursor: value.cursor });
    return value;
  }

  api.get('/health', async (req, res) => {
    try {
      const [[ready]] = await database.execute('SELECT 1 FROM hp_state JOIN hp_migrations ON version=? WHERE singleton=1', [schemaGeneration]);
      if (!ready) throw Error('Migrations pending');
      res.json({ database:'connected', restoring });
    }
    catch { res.status(503).json({ database: 'unavailable', error: 'Database unavailable or migrations pending' }); }
  });
  api.get('/sync/status', async (req, res) => res.json(await syncStatus(database)));
  api.get('/sync/bootstrap', async (req, res) =>
    res.json(await bootstrap(database, z.string().parse(req.query.kind), empty(id).parse(req.query.after))));
  api.get('/sync/pull', async (req, res) => {
    const { epoch, cursor } = z.object({ epoch: id, cursor: z.string().regex(/^\d{1,20}$/) }).parse(req.query);
    res.json(await pull(database, epoch, cursor));
  });
  api.post('/sync/push', async (req, res) => {
    const { epoch, operations } = z.object({ epoch: id, operations: z.array(z.unknown()).min(1).max(25) }).parse(req.body);
    const results = [];
    for (const operation of operations) {
      try { results.push({ operationId: operation?.operationId, ...(await mutate(operation, epoch)) }); }
      catch (error) {
        const { status, message } = errorResponse(error);
        if (status >= 500) throw error;
        results.push({ operationId: operation?.operationId, status, error: message });
      }
    }
    res.json(results);
  });
  api.post('/operations', async (req, res) => {
    const epoch = id.parse(req.get('X-HisabPro-Epoch'));
    res.status(201).json(await mutate(req.body, epoch));
  });
  api.get('/dashboard', async (req, res) => res.json(await dashboard(database, filters.parse(req.query))));
  api.get('/reports/:type', async (req, res) => {
    const result = await report(database, req.params.type, filters.parse(req.query));
    res.json({ rows: result.slice(0, 5000), truncated: result.length > 5000 });
  });
  api.get('/preferences', async (req, res) => res.json(await preferences(database)));
  api.put('/preferences', async (req, res) => res.json(await mutate({
    ...req.body, entity: 'preferences', id: preferenceId, action: 'save',
  }, id.parse(req.get('X-HisabPro-Epoch')))));

  const publicKinds = kinds.filter(kind => kind !== 'preferences').map(kind => [
    { sales: '/invoices', whatsapp: '/whatsapp/outbox', expense_categories: '/expense-categories' }[kind] || '/' + kind, kind,
  ]);
  for (const [url, kind] of publicKinds) {
    api.get(url, async (req, res) => {
      if (kind === 'parties' && !Object.keys(req.query).length) {
        const [legacyRows] = await database.query('SELECT id,name,kind,phone,gstin,version FROM parties ORDER BY name,id');
        return res.json(legacyRows);
      }
      res.json(await publicList(database, kind, filters.parse(req.query)));
    });
    api.get(url + '/:id', async (req, res) => {
      const row = await get(database, kind, id.parse(req.params.id));
      assert(row, 'Record not found', 404);
      res.json(await snapshot(database, kind, row));
    });
    if (kind.endsWith('_returns')) continue;
    const run = (action, useRouteId = true) => async (req, res) => {
      const { operationId, id: bodyId, version, payload, ...direct } = req.body || {};
      const entityId = useRouteId ? req.params.id : bodyId;
      const selected = action === 'create' ? (['payments','expenses','transfers'].includes(kind) ? 'post' : 'save') : action;
      const legacy = kind === 'parties' && action === 'create' && !payload && !req.get('X-HisabPro-Epoch');
      const epoch = legacy ? undefined : id.parse(req.get('X-HisabPro-Epoch'));
      const result = await mutate({ operationId, id: entityId, version, entity: kind, action: selected, payload: payload ?? direct }, epoch);
      res.status(action === 'create' ? 201 : 200).json(result.record);
    };
    api.post(url, run('create', false));
    api.put(url + '/:id', run('save'));
    if (['parties','accounts','products'].includes(kind)) api.delete(url + '/:id', run('archive'));
    for (const route of {
      sales: [['post','post'],['cancel','reverse'],['returns','return']],
      purchases: [['post','post'],['cancel','reverse'],['returns','return']],
      payments: [['reverse','reverse']], expenses: [['reverse','reverse']], transfers: [['reverse','reverse']],
      products: [['adjust-stock','adjust']],
      whatsapp: [['mark-opened','opened'],['confirm-sent','sent'],['cancel','cancel']],
    }[kind] || []) api.post(url + '/:id/' + route[0], run(route[1]));
  }

  for (const [url, kind, field] of [['/parties/:id/ledger','parties','party_id'], ['/accounts/:id/transactions','accounts','account_id']]) {
    api.get(url, async (req, res) => {
      const key = id.parse(req.params.id);
      assert(await get(database, kind, key), 'Record not found', 404);
      const { from, to } = filters.parse(req.query);
      res.json(await statement(database, field, key, from, to));
    });
  }
  api.get('/products/:id/movements', async (req, res) => {
    const key = id.parse(req.params.id);
    const [rows] = await database.execute(`SELECT business_date date,movement_type type,quantity quantityMilli,
      value_minor inventoryValue,ROUND(ABS(value_minor)*1000/ABS(quantity),0) unitCost,
      reference_type referenceType,reference_id referenceId,reason
      FROM stock_movements WHERE product_id=? ORDER BY business_date DESC,created_at DESC,id LIMIT 5000`, [key]);
    res.json(rows);
  });
  api.get('/products/:id/history', async (req, res) => res.json(await productHistory(database,id.parse(req.params.id))));
  api.get('/inventory/summary', async (req, res) => res.json(await report(database, 'inventory', filters.parse(req.query))));
  api.get('/attachments/:id', async (req, res) => {
    const [[file]] = await database.execute('SELECT filename,mime,content FROM hp_attachments WHERE id=?', [id.parse(req.params.id)]);
    assert(file, 'Attachment not found', 404);
    res.attachment(file.filename).type(file.mime).send(file.content);
  });
  api.get('/backups', async (req, res) => res.json(await backup.list()));
  api.post('/backups/create', async (req, res) => res.status(201).json(await backup.create()));
  api.get('/backups/:id/download', async (req, res) => {
    const verified = await backup.verify(id.parse(req.params.id));
    res.download(verified.location, path.basename(verified.location));
  });
  api.post('/backups/restore', async (req, res) => {
    const request = z.object({ id, confirmation: z.literal('RESTORE') }).parse(req.body);
    assert(!restoring, 'Restore already running', 409);
    restoring = true;
    try {
      const result = await backup.restore(request.id, request.confirmation);
      io.emit('changes', { epoch: result.epoch });
      res.json(result);
    } finally {
      restoring = false;
    }
  });
  api.use((req, res) => res.status(404).json({ error: 'API endpoint not found' }));
  app.use(express.static(dist, { setHeaders(res, location) {
    if (path.basename(location) === 'sw.js' || path.basename(location) === 'index.html') res.set('Cache-Control', 'no-cache');
  } }));
  app.get(/.*/, (req, res, next) => {
    if (path.extname(req.path)) return res.sendStatus(404);
    res.sendFile(path.join(dist, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }, next);
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const { status, message } = errorResponse(error);
    if (status >= 500) console.error(JSON.stringify({ level: 'error', code: error.code || error.name, at: new Date().toISOString() }));
    res.status(status).json({ error: message });
  });
  server.requestTimeout = 30000;
  return { server, io, backup };
}

function errorResponse(error) {
  if (error instanceof ZodError) {
    return { status: 400, message: error.issues.slice(0, 4).map(issue => [issue.path.join('.'), issue.message].filter(Boolean).join(': ')).join('; ') };
  }
  if (['ECONNREFUSED','ETIMEDOUT','ER_ACCESS_DENIED_ERROR','ER_NO_SUCH_TABLE','ER_BAD_DB_ERROR','PROTOCOL_CONNECTION_LOST'].includes(error.code)) {
    return { status: 503, message: 'Database unavailable. Check the local MySQL service and migrations.' };
  }
  if (error.status >= 400 && error.status < 500) {
    return { status: error.status, message: error.type === 'entity.parse.failed' ? 'Invalid JSON request' : error.message };
  }
  return { status: 500, message: 'The server could not complete this operation' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  assert(['127.0.0.1','::1','localhost'].includes(host), 'HisabPro only listens on loopback');
  const { server, io, backup } = createApplication(pool, { port });
  server.listen(port, host, () => console.log('HisabPro listening on ' + host + ':' + port));
  let last = '';
  let checking = false;
  const scheduled = process.env.BACKUP_DAILY_AT;
  const timer = scheduled && setInterval(async () => {
    const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' }).format(new Date());
    const [day,time] = local.split(' ');
    if (checking || time < scheduled || day === last) return;
    checking = true;
    try {
      const history = await backup.list();
      if (!history.some(file => file.reason === 'DAILY' && new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Kolkata', dateStyle: 'short',
      }).format(new Date(file.createdAt)) === day)) await backup.create('DAILY');
      last = day;
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', code: error.code || 'BACKUP_FAILED', at: new Date().toISOString() }));
    } finally { checking = false; }
  }, 60000);
  function shutdown() {
    clearInterval(timer);
    io.close(() => pool.end());
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
