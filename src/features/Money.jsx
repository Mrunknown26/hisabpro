import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, MessageCircle, Paperclip, Plus, X } from 'lucide-react';
import { businessDate, decimal, minor } from '../../shared/calculations.js';
import { ActionLink, asOptions, Badge, Button, col, currencyCol, dateCol, dateLabel, Editor, ExportActions, Field, Loading, Notice, statusCol } from '../components.jsx';
import { lookup, submit } from '../db.js';
import { moneyLabel } from '../exports.js';
import { useRecord, useRows } from '../hooks.js';
import { AddButton, Listing, PageHeading } from './common.jsx';

const required = { required:true };
const active = row => row.status === 'ACTIVE';
const methods = ['Cash','UPI','Bank transfer','Cheque','Card','Other'].map(value => [value,value]);
export const methodField = ['method','Payment method','choice',{ options: methods }];
export const accountField = ['accountId','Payment account','lookup',{ entity:'accounts', filter:active, required:true }];
const date = ['date','Transaction date','date',required];
const details = [['reference','Reference'],['notes','Notes','area']];
export const correctionFields = [date, ['notes','Reason','area',required]];
const direction = [['IN','Payment in'],['OUT','Payment out']];
const lookupField = (key,label,entity,required = false,filter = active) => [key,label,'lookup',{ entity, required, filter }];
const categories = ['Rent','Electricity','Salaries','Transportation','Fuel','Office expenses','Internet','Maintenance','Packaging','Marketing','Miscellaneous'];
const transferFields = [
  date, lookupField('from','From account','accounts',true), lookupField('to','To account','accounts',true),
  ['amount','Amount','money',required], methodField, ...details,
];

function Allocations({ data, change }) {
  const values = data.allocations || [];
  const refund = data.purpose === 'REFUND';
  const kind = (data.direction === 'IN') !== refund ? 'sales' : 'purchases';
  const eligibility = row => row.partyId === data.partyId && BigInt((refund ? row.refundDue : row.outstanding) || 0) > 0n;
  function update(index, patch) {
    change('allocations', values.map((value, idx) => idx === index ? { ...value, ...patch } : value));
  }
  return <div className="subpanel">
    <div className="spread"><h3>Invoice or bill allocation</h3><Button disabled={!data.partyId} onClick={() => change('allocations', [...values, { documentId:'', amount:'' }])}><Plus size={16}/> Add allocation</Button></div>
    <p>{refund ? 'Allocate the full refund to one or more returned documents.' : 'Any unallocated amount is recorded as an advance in the party ledger.'}</p>
    {values.map((allocation,index) => <div className="allocation" key={index}>
      <Field field={lookupField('documentId','Document',kind,true,eligibility)}
        value={allocation.documentId} onChange={async id => {
          const row = await lookup(kind,id);
          const amount = refund ? row?.refundDue : row?.outstanding;
          update(index,{ documentId:id, amount:amount ? decimal(amount) : '' });
        }}/>
      <Field field={['amount','Allocated amount','money',required]} value={allocation.amount} onChange={amount => update(index,{ amount })}/>
      <Button aria-label="Remove allocation" onClick={() => change('allocations',values.filter((_,idx) => idx !== index))}><X size={16}/></Button>
    </div>)}
  </div>;
}

function PaymentEditor({ initial, close, save }) {
  const fields = [
    ['direction','Direction','choice',{ options:direction, disabled:Boolean(initial.allocations?.length) }],
    lookupField('partyId','Party','parties',true,row => active(row)),
    date, ['amount','Amount','money',required], accountField, methodField, ...details,
  ];
  return <Editor title={initial.purpose === 'REFUND' ? 'Record refund' : initial.direction === 'OUT' ? 'Make payment' : 'Receive payment'}
    fields={fields} initial={initial} close={close} action={initial.purpose === 'REFUND' ? 'Record refund' : 'Record payment'}
    onSubmit={save}>{(data,change) => <Allocations data={data} change={change}/>}</Editor>;
}

async function attachment(file) {
  if (file.size > 2097152) throw Error('Upload a receipt under 2 MB.');
  const data = await new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('Could not read this receipt.'));
    reader.readAsDataURL(file);
  });
  return { filename:file.name, data };
}

function ExpenseEditor({ close, save }) {
  const custom = useRows('expense_categories',{ limit:100 }).value.rows;
  const choices = Array.from(new Set([...categories,...custom.map(row => row.name)])).map(value => [value,value]);
  const fields = [
    ['title','Expense title','text',required], ['category','Category','choice',{ options:choices, required:true }],
    ['vendor','Paid to'], date, ['amount','Total amount','money',required], ['gst','GST included in amount','money'],
    ['eligible','Eligible for input GST credit','check'], lookupField('accountId','Pay from account','accounts'),
    lookupField('partyId','Supplier for an unpaid expense','parties',false,row => row.kind !== 'customer' && active(row)),
    methodField, ['receipt','Receipt attachment','file'], ...details,
  ];
  return <Editor title="Add expense" fields={fields} initial={{ date:businessDate(), method:'Other', category:'Miscellaneous', gst:'0' }}
    close={close} onSubmit={async ({ receipt,...data }) => save({ ...data, ...(receipt ? { attachment:await attachment(receipt) } : {}) })} action="Record expense"/>;
}

const transferCols = [dateCol(),col('fromName','Source'),col('toName','Destination'),currencyCol('amountMinor','Amount'),col('reference'),statusCol];

export function TransferPanel({ open, close, onSaved }) {
  const [reverse,setReverse] = useState(null);
  return <>
    <section className="section-stack"><h2>Fund transfers</h2>
      <Listing entity="transfers" columns={[...transferCols, col('action','Action',row => row.status === 'POSTED' && <Button onClick={() => setReverse(row)}>Reverse</Button>)]} preserve/>
    </section>
    {open && <Editor title="Transfer funds" initial={{ date:businessDate(), method:'Bank transfer' }} fields={transferFields} close={close} action="Record transfer"
      onSubmit={async data => { const result = await submit('transfers','post',data); onSaved(result.pending ? 'Transfer pending synchronization.' : 'Funds transferred.'); }}/>}
    {reverse && <Editor title="Reverse transfer" initial={{ date:businessDate() }} fields={correctionFields} close={() => setReverse(null)} action="Post reversal"
      onSubmit={async data => { const result = await submit('transfers','reverse',data,reverse); onSaved(result.pending ? 'Reversal pending synchronization.' : 'Transfer reversed.'); }}/>}
  </>;
}

const paymentCols = [col('direction','Direction',row => (row.purpose === 'REFUND' ? 'Refund ' : '') + (row.direction === 'IN' ? 'received' : 'paid')),
  col('partyName','Party'),col('method'),currencyCol('unallocated','Advance')];
const expenseCols = [col('category'),col('vendor','Vendor'),col('method')];

function Detail({ entity,id }) {
  const state = useRecord(entity,id);
  const row = state.value;
  const [message,setMessage] = useState('');
  const [reversing,setReversing] = useState(false);
  const party = useRecord('parties',row?.partyId);
  const isPayment = entity === 'payments';
  if (state.loading) return <Loading/>;
  if (!row) return <Notice message={state.error || 'Record unavailable.'}/>;
  const title = isPayment ? 'Payment receipt' : 'Expense';
  const columns = [dateCol(),...(isPayment ? paymentCols : expenseCols),currencyCol('amountMinor','Amount')];
  const content = isPayment ? 'Hello ' + row.partyName + ', payment ' + (row.direction === 'IN' ? 'received' : 'made')
    + ' for ' + moneyLabel(row.amountMinor) + ' by ' + row.method + ' on ' + row.date + '. Receipt ' + row.number
    + '. Current party receivable: ' + moneyLabel(party.value?.receivable) + '. Payable: ' + moneyLabel(party.value?.payable) + '.' : '';
  const whatsapp = '/whatsapp?' + new URLSearchParams({ compose:'1', party:row.partyId || '', type:'RECEIPT', content, document:row.id, source:entity });
  return <div className="page">
    <Link className="breadcrumb" to={'/' + entity}>{isPayment ? 'Payments' : 'Expenses'}</Link>
    <PageHeading title={row.number || row.label}>
      {row.status === 'POSTED' && <Button onClick={() => setReversing(true)}>Reverse {isPayment ? 'payment' : 'expense'}</Button>}
      {isPayment && row.status === 'POSTED' && <ActionLink to={whatsapp}><MessageCircle size={17}/> Prepare WhatsApp receipt</ActionLink>}
    </PageHeading>
    <Notice message={message} tone="info"/>
    <section className="panel print-region">
      <div className="spread"><h2>{title}</h2><Badge value={row.status}/></div>
      <dl className="facts">
        {columns.map(column => <div key={column.key}><dt>{column.label}</dt><dd>{column.render ? column.render(row) : row[column.key] || '—'}</dd></div>)}
        <div><dt>Reference</dt><dd>{row.reference || '—'}</dd></div><div><dt>Notes</dt><dd>{row.notes || '—'}</dd></div>
        {row.reversalDate && <div><dt>Reversed on</dt><dd>{dateLabel(row.reversalDate)} · {row.reversalReason}</dd></div>}
      </dl>
      {!!row.allocations?.length && <div className="category-list">{row.allocations.map(item => <Link className="button" key={item.documentId}
        to={((row.direction === 'IN') !== (row.purpose === 'REFUND') ? '/sales/' : '/purchases/') + item.documentId}>{moneyLabel(minor(item.amount))} allocated</Link>)}</div>}
      <div className="actions">
        <ExportActions name={row.number || title} columns={columns} rows={[row]}/>
        {row.attachmentId && <a className="button" href={'/api/attachments/' + row.attachmentId}><Paperclip size={16}/> Download receipt</a>}
      </div>
    </section>
    {reversing && <Editor title={'Reverse ' + title.toLowerCase()} fields={correctionFields} initial={{ date:businessDate() }} close={() => setReversing(false)} action="Post reversal"
      onSubmit={async data => { const result = await submit(entity,'reverse',data,row); setMessage(result.pending ? 'Reversal pending synchronization.' : 'Transaction reversed.'); }}/>}
  </div>;
}

export default function Money({ entity }) {
  const { '*': path } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [message,setMessage] = useState('');
  const [category,setCategory] = useState(false);
  const [filter,setFilter] = useState('');
  const [account,setAccount] = useState('');
  if (path && path !== 'new') return <Detail key={path} entity={entity} id={path}/>;
  const paid = entity === 'payments';
  const close = () => navigate('/' + entity);
  const save = async data => {
    const result = await submit(entity,'post',data);
    setMessage(result.pending ? 'Transaction pending synchronization.' : 'Transaction recorded.');
  };
  const newPayment = direction => navigate('/payments/new?direction=' + direction);
  const columns = [col('label',paid ? 'Receipt' : 'Expense',row => <Link className="record-link" to={'/' + entity + '/' + row.id}>{row.label}</Link>),
    dateCol(), ...(paid ? paymentCols : expenseCols), currencyCol('amountMinor','Amount'), statusCol];
  return <div className="page">
    <PageHeading title={paid ? 'Payments' : 'Expenses'} subtitle={paid ? 'Record receipts, supplier payments and advances.' : 'Track operating expenses and receipt attachments.'}
      action={paid ? <Button primary onClick={() => newPayment('IN')}><ArrowDownLeft size={17}/> Receive payment</Button>
        : <AddButton onClick={() => navigate('/expenses/new')}>Add expense</AddButton>}>
      {paid ? <Button onClick={() => newPayment('OUT')}><ArrowUpRight size={17}/> Make payment</Button>
        : <><ActionLink to="/reports?type=expenses">Expense report</ActionLink><Button onClick={() => setCategory(true)}>Categories</Button></>}
    </PageHeading>
    <Notice message={message} tone="info"/>
    <Listing entity={entity} columns={columns} statuses={asOptions(['POSTED','REVERSED','PROVISIONAL'])} preserve
      filters={row => (!account || row.accountId === account)
        && (!filter || (paid ? row.direction === filter : row.category?.toLowerCase().includes(filter.toLowerCase())))}>
      {paid ? <Field field={['direction','Direction','choice',{ options:direction, empty:'All directions' }]} value={filter} onChange={setFilter}/>
        : <Field field={['category','Category']} value={filter} onChange={setFilter}/>}
      {paid && <Field field={lookupField('account','Account','accounts',false,() => true)} value={account} onChange={setAccount}/>}
    </Listing>
    {path === 'new' && (paid ? <PaymentEditor key={params.toString()} close={close} save={save} initial={{
      date:businessDate(), direction:params.get('direction') === 'OUT' ? 'OUT' : 'IN', method:'Other',
      purpose:params.get('purpose') === 'REFUND' ? 'REFUND' : 'SETTLEMENT',
      partyId:params.get('party') || '', amount:params.get('amount') || '',
      allocations:params.get('document') ? [{ documentId:params.get('document'), amount:params.get('amount') || '' }] : [],
    }}/> : <ExpenseEditor close={close} save={save}/>)}
    {category && <Editor title="Add expense category" initial={{ name:'' }} fields={[[ 'name','Category name','text',required ]]}
      close={() => setCategory(false)} onSubmit={data => submit('expense_categories','save',data)}/>}
  </div>;
}

