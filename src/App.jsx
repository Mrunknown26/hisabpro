import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Activity, ArrowDownUp, Boxes, ChartNoAxesCombined, CircleDot, CloudOff, DatabaseBackup, FileText, House, Landmark, Menu, MessageCircle, PackageOpen, PanelLeftClose, Receipt, RefreshCw, Users, X } from 'lucide-react';
import { io } from 'socket.io-client';
import { Badge, Button, Loading, Modal, Notice } from './components.jsx';
import { discard, lookup, retry, sync } from './db.js';
import { download } from './exports.js';
import { useQueue } from './hooks.js';

const Dashboard = lazy(() => import('./features/Dashboard.jsx'));
const Masters = lazy(() => import('./features/Masters.jsx'));
const Documents = lazy(() => import('./features/Documents.jsx'));
const Money = lazy(() => import('./features/Money.jsx'));
const WhatsApp = lazy(() => import('./features/WhatsApp.jsx'));
const Reports = lazy(() => import('./features/Reports.jsx'));
const Backup = lazy(() => import('./features/Backup.jsx'));

const navigation = [
  ['dashboard','Dashboard',House], ['sales','Sales & Invoices',FileText], ['purchases','Purchases',PackageOpen],
  ['payments','Payments',ArrowDownUp], ['accounts','Bank & Cash',Landmark], ['parties','Party Khata',Users],
  ['inventory','Inventory',Boxes], ['expenses','Expenses',Receipt], ['whatsapp','WhatsApp Outbox',MessageCircle],
  ['reports','Reports & GST',ChartNoAxesCombined], ['backup','Backup & Restore',DatabaseBackup],
];

async function installWorker(updateReady) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    if (registration.waiting) updateReady(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) updateReady(worker);
      });
    });
  } catch (error) {
    console.error('Offline application shell could not be installed', error.name);
  }
}

function Pending({ close, queue }) {
  const [error,setError] = useState('');
  const [busy,setBusy] = useState('');
  async function resolve(item) {
    setBusy(item.operationId);
    setError('');
    try {
      const server = await lookup(item.entity,item.id);
      const text = (server ? 'Current server version ' + server.version + ' · ' + server.label : 'No current server record');
      if (item.status !== 'PENDING' && !window.confirm(text + '\nReview the payload before retrying this operation. Continue?')) return;
      await retry(item,server?.version);
    } catch (error) { setError(error.message); }
    finally { setBusy(''); }
  }
  return <Modal title="Pending operations" close={close}>
    <Notice message={error || queue.error}/>
    <p>Pending records are provisional. Clearing browser storage can delete unsynchronized changes.</p>
    {queue.value.length ? <div className="queue">
      {queue.value.map(item => <article key={item.operationId}>
        <div className="spread"><strong>{item.payload.name || item.payload.title || item.entity}</strong><Badge value={item.status}/></div>
        <p>{item.action} · {new Date(item.createdAt).toLocaleString('en-IN')}</p>
        <Notice message={item.error}/>
        <details><summary>Review queued data</summary><pre>{JSON.stringify({ ...item.payload, attachment: item.payload.attachment?.filename }, null, 2)}</pre></details>
        <div className="actions"><Button disabled={Boolean(busy)} onClick={() => resolve(item)}>Retry</Button>
          <Button disabled={Boolean(busy)} onClick={() => { if (window.confirm('Discard this unsynchronized operation from this device?')) discard(item.operationId); }}>Discard</Button></div>
      </article>)}
    </div> : <p>No operations waiting to synchronize.</p>}
    <div className="actions">
      <Button onClick={() => sync(true)} disabled={queue.running}><RefreshCw size={16}/> Synchronize</Button>
      <Button disabled={!queue.value.length} onClick={() => download('hisabpro-pending.json', JSON.stringify(queue.value,null,2), 'application/json')}>Export pending</Button>
    </div>
  </Modal>;
}

function Layout() {
  const location = useLocation();
  const [drawer,setDrawer] = useState(false);
  const [collapsed,setCollapsed] = useState(false);
  const [pending,setPending] = useState(false);
  const [worker,setWorker] = useState(null);
  const queue = useQueue();
  const [section] = location.pathname.split('/').filter(Boolean);
  const nav = navigation.find(([url]) => url === section);
  const title = nav?.[1] || 'HisabPro';

  useEffect(() => {
    const refresh = () => { if (!document.hidden) sync(); };
    const socket = io({ transports: ['websocket','polling'] });
    socket.on('changes',refresh);
    socket.on('connect',refresh);
    window.addEventListener('online',refresh);
    window.addEventListener('offline',refresh);
    document.addEventListener('visibilitychange',refresh);
    const poll = setInterval(refresh, 30000);
    refresh();
    installWorker(setWorker);
    return () => {
      socket.disconnect();
      clearInterval(poll);
      window.removeEventListener('online',refresh);
      window.removeEventListener('offline',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  }, []);
  useEffect(() => { document.title = title + ' | HisabPro'; }, [title]);

  return <div className={'layout' + (collapsed ? ' collapsed' : '')}>
    {drawer && <button type="button" className="backdrop" aria-label="Dismiss navigation" onClick={() => setDrawer(false)}/>}
    <aside className={drawer ? 'drawer open' : 'drawer'} aria-label="Main navigation">
      <div className="brand"><div className="brand-mark"><Activity size={23}/></div><div className="brand-name">Hisab<span>Pro</span></div>
        <button className="sidebar-toggle" type="button" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} onClick={() => setCollapsed(!collapsed)}><PanelLeftClose size={19}/></button>
        <button className="mobile-only sidebar-toggle" type="button" aria-label="Close navigation" onClick={() => setDrawer(false)}><X size={19}/></button></div>
      <nav>{navigation.map(([url,label,Icon]) => <NavLink key={url} to={'/' + url} onClick={() => setDrawer(false)} title={label}><Icon size={18}/><span>{label}</span></NavLink>)}</nav>
      <div className="sidebar-foot"><DatabaseBackup size={17}/><span>Local business workspace</span></div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="topbar-title"><Button className="mobile-only" aria-label="Open navigation" onClick={() => setDrawer(true)}><Menu size={21}/></Button>
          <span>{title}</span></div>
        <div className="actions">
          <button className="status-control" type="button" onClick={() => setPending(true)}>
            {queue.connected ? <CircleDot size={15} className="connected"/> : <CloudOff size={16}/>}
            <span>{queue.running ? 'Synchronizing' : queue.connected ? 'Connected' : 'Offline'}</span>
            {!!queue.value.length && <b>{queue.value.length} pending</b>}
          </button>
          <Button aria-label="Synchronize now" title="Synchronize now" disabled={queue.running} onClick={() => sync(true)}><RefreshCw size={16}/></Button>
        </div>
      </header>
      <main id="main">
        {worker && <div className="spread update"><span>A HisabPro update is ready.</span><Button onClick={() => {
          navigator.serviceWorker.addEventListener('controllerchange', () => locationReload(), { once: true });
          worker.postMessage({ type: 'ACTIVATE' });
        }}>Reload to update</Button></div>}
        <Suspense fallback={<Loading/>}><Outlet/></Suspense>
      </main>
    </div>
    {pending && <Pending close={() => setPending(false)} queue={queue}/>}
  </div>;
}
function locationReload() { window.location.reload(); }

export default function App() {
  return <BrowserRouter><Routes><Route element={<Layout/>}>
    <Route index element={<Navigate to="/dashboard" replace/>}/>
    <Route path="dashboard" element={<Dashboard/>}/>
    <Route path="sales/*" element={<Documents key="sales" entity="sales"/>}/>
    <Route path="purchases/*" element={<Documents key="purchases" entity="purchases"/>}/>
    <Route path="parties/*" element={<Masters key="parties" entity="parties"/>}/>
    <Route path="inventory/*" element={<Masters key="products" entity="products"/>}/>
    <Route path="accounts/*" element={<Masters key="accounts" entity="accounts"/>}/>
    <Route path="payments/*" element={<Money key="payments" entity="payments"/>}/>
    <Route path="expenses/*" element={<Money key="expenses" entity="expenses"/>}/>
    <Route path="whatsapp" element={<WhatsApp/>}/>
    <Route path="reports" element={<Reports/>}/>
    <Route path="backup" element={<Backup/>}/>
    <Route path="*" element={<div className="page"><h1>Page not found</h1><NavLink to="/dashboard">Back to Dashboard</NavLink></div>}/>
  </Route></Routes></BrowserRouter>;
}
