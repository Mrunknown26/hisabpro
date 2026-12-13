import { useState } from 'react';
import { DatabaseBackup, Download, HardDrive, ShieldCheck } from 'lucide-react';
import { Badge, Button, col, Editor, Loading, Notice, Table } from '../components.jsx';
import { api, queued, sync } from '../db.js';
import { download } from '../exports.js';
import { useLoad } from '../hooks.js';
import { PageHeading } from './common.jsx';

export default function Backup() {
  const [revision,setRevision] = useState(0);
  const list = useLoad(() => api('/backups'),[revision],[]);
  const [busy,setBusy] = useState(false);
  const [selected,setSelected] = useState(null);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  async function create() {
    setBusy(true); setError('');
    try {
      const result = await api('/backups/create',{});
      setMessage(result.retentionWarning || 'Backup created and verified.');
      setRevision(value => value+1);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  async function restore(data) {
    setBusy(true);
    try {
      const result = await api('/backups/restore',{ id:selected.id, confirmation:data.confirmation });
      setMessage('Backup restored. Pre-restore backup ' + result.preRestore + ' is available in history.');
      setRevision(value => value+1);
      await sync(true);
    } finally { setBusy(false); }
  }
  async function exportPending() {
    try { download('hisabpro-pending.json', JSON.stringify(await queued(),null,2), 'application/json'); }
    catch (error) { setError(error.message); }
  }
  const columns = [
    col('createdAt','Created',row => row.createdAt ? new Date(row.createdAt).toLocaleString('en-IN') : '—'),
    col('reason','Type'),col('size','Size',row => row.size ? (row.size/1024).toFixed(1) + ' KB' : '—'),
    col('status','Status',row => <><Badge value={row.status}/>{row.error && <p>{row.error}</p>}</>),
    col('sha256','Checksum',row => row.sha256 && <code title={row.sha256}>{row.sha256.slice(0,16)}…</code>),
    col('actions','Actions',row => row.status === 'VERIFIED' && <div className="actions">
      <a className="button" href={'/api/backups/' + row.id + '/download'}><Download size={16}/> Download</a>
      <Button disabled={busy} onClick={() => setSelected(row)}>Restore</Button>
    </div>),
  ];
  return <div className="page">
    <PageHeading title="Backup & Restore" subtitle="Create and verify backups of the ERP database and receipts."
      action={<Button primary disabled={busy} onClick={create}><DatabaseBackup size={18}/>{busy ? 'Working…' : 'Create backup'}</Button>}>
      <Button onClick={exportPending}><Download size={16}/> Export pending</Button>
    </PageHeading>
    <Notice message={error || list.error}/><Notice message={message} tone="info"/>
    <div className="backup-cards">
      <article className="panel"><HardDrive size={23}/><h2>Desktop storage</h2>
        <p>Backups stay in the server’s configured backup directory. Copy a verified backup and the verification key to protected external storage.</p></article>
      <article className="panel"><ShieldCheck size={23}/><h2>Validated recovery</h2>
        <p>Restore replaces ERP data with the selected snapshot. HisabPro first creates a recovery backup and flags unsynchronized changes for review.</p></article>
    </div>
    <section className="panel"><h2>Backup history</h2>
      {list.loading ? <Loading/> : <Table columns={columns} rows={list.value} empty="No local backups yet."/>}
    </section>
    {selected && <Editor title="Restore this backup" action="Restore database" close={() => setSelected(null)} initial={{ confirmation:'' }}
      fields={[[ 'confirmation','Type RESTORE to confirm replacement of current ERP data','text',{ required:true } ]]}
      onSubmit={restore}/>}
  </div>;
}
