import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Copy, MessageCircle, Send } from 'lucide-react';
import { whatsappUrl } from '../../shared/calculations.js';
import { asOptions, Badge, Button, col, Editor, Field, Notice, statusCol } from '../components.jsx';
import { lookup, submit } from '../db.js';
import { AddButton, Listing, PageHeading } from './common.jsx';

const types = [['INVOICE','Sales invoice'],['PURCHASE','Purchase confirmation'],['RECEIPT','Payment receipt'],
  ['REMINDER','Payment reminder'],['OUTSTANDING','Outstanding balance reminder'],['KHATA','Party Khata statement'],['CUSTOM','Custom message']];
const states = ['PENDING','OPENED_IN_WHATSAPP','USER_CONFIRMED_SENT','FAILED_TO_OPEN','CANCELLED','PROVISIONAL'];
const required = { required:true };
const fields = [
  ['partyId','Party','lookup',{ entity:'parties' }],['phone','WhatsApp number','tel',required],
  ['messageType','Message type','choice',{ options:types }],['content','Message','area',required],['notes','Notes','area'],
];
function Compose({ initial, editing, close, saved }) {
  return <Editor title={editing ? 'Edit WhatsApp message' : 'Queue WhatsApp message'} fields={fields} initial={initial} close={close}
    action="Save to outbox" onSubmit={async data => {
      const party = data.partyId && await lookup('parties',data.partyId);
      const withPhone = { ...data, phone:data.phone || party?.whatsapp || party?.phone || '' };
      whatsappUrl(withPhone.phone,withPhone.content);
      const result = await submit('whatsapp','save',withPhone,editing);
      saved(result.pending ? 'Message pending synchronization.' : 'Message saved to outbox.');
    }}>
    {(data,change) => data.partyId && <Button onClick={async () => {
      const row = await lookup('parties',data.partyId);
      change('phone',row?.whatsapp || row?.phone || '');
    }}>Use party’s saved number</Button>}
  </Editor>;
}

export default function WhatsApp() {
  const [params,setParams] = useSearchParams();
  const [modal,setModal] = useState(null);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [type,setType] = useState('');
  const [party,setParty] = useState('');
  const [busy,setBusy] = useState('');
  const compose = params.get('compose') === '1';
  function close() { setModal(null); if (compose) setParams({}); }
  async function status(row,action) {
    setBusy(row.id); setError('');
    try {
      const result = await submit('whatsapp',action,{},row);
      setNotice(result.pending ? 'Outbox update pending synchronization.' : 'Outbox updated.');
    } catch (error) { setError(error.message); }
    finally { setBusy(''); }
  }
  function open(row) {
    try {
      const url = whatsappUrl(row.phone,row.content);
      const tab = window.open('about:blank','_blank');
      if (!tab) { setError('The browser blocked the WhatsApp window. Allow popups and retry.'); status(row,'failed'); return; }
      tab.opener = null;
      tab.location.replace(url);
      status(row,'opened');
    } catch (error) { setError(error.message); }
  }
  async function copy(row) {
    try { await navigator.clipboard.writeText(row.content); setNotice('Message copied.'); }
    catch { setError('Could not copy. Select and copy the message text manually.'); }
  }
  const columns = [
    col('messageType','Type',row => types.find(([value]) => value === row.messageType)?.[1] || row.messageType),
    col('phone','Phone'),col('content','Preview',row => <details className="message-preview"><summary>{row.content?.slice(0,60)}{row.content?.length > 60 ? '…' : ''}</summary><p>{row.content}</p></details>),
    statusCol,col('lastOpened','Last opened',row => row.lastOpened ? new Date(row.lastOpened).toLocaleString('en-IN') : '—'),
    col('actions','Actions',row => <div className="actions outbox-actions">
      <Button aria-label="Copy message" onClick={() => copy(row)}><Copy size={16}/></Button>
      {!row.localOperation && !['CANCELLED','USER_CONFIRMED_SENT'].includes(row.status) && <>
        <Button disabled={Boolean(busy)} onClick={() => open(row)}><MessageCircle size={16}/>{row.status === 'OPENED_IN_WHATSAPP' ? 'Open again' : 'Open WhatsApp'}</Button>
        {['PENDING','FAILED_TO_OPEN'].includes(row.status) && <Button onClick={() => setModal(row)}>Edit</Button>}
        {row.status === 'OPENED_IN_WHATSAPP' && <Button disabled={Boolean(busy)} onClick={() => status(row,'sent')}><Send size={16}/> Confirm sent</Button>}
        <Button disabled={Boolean(busy)} onClick={() => { if (window.confirm('Cancel this queued message?')) status(row,'cancel'); }}>Cancel</Button>
      </>}
    </div>),
  ];
  return <div className="page">
    <PageHeading title="WhatsApp Outbox" subtitle="Prepare messages and send them yourself in WhatsApp."
      action={<AddButton onClick={() => setModal({})}>Queue message</AddButton>}/>
    <Notice message="Opening WhatsApp shares the selected phone number and message outside the ERP. Confirm sending after you send it in WhatsApp." tone="info"/>
    <Notice message={error}/><Notice message={notice} tone="info"/>
    <Listing entity="whatsapp" columns={columns} statuses={asOptions(states)} filters={row => (!type || row.messageType === type) && (!party || row.partyId === party)}>
      <Field field={['type','Message type','choice',{ options:types, empty:'All message types' }]} value={type} onChange={setType}/>
      <Field field={['party','Party','lookup',{ entity:'parties' }]} value={party} onChange={setParty}/>
    </Listing>
    {(compose || modal) && <Compose editing={modal?.id ? modal : null} close={close} saved={setNotice} initial={modal?.id ? modal : {
      messageType:params.get('type') || 'CUSTOM', partyId:params.get('party') || '', phone:'', content:params.get('content') || '',
      documentId:params.get('document') || '', documentType:params.get('source') || '',
    }}/>}
  </div>;
}
