import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDownUp, Archive, Edit3, MessageCircle } from 'lucide-react';
import { businessDate, minor, units } from '../../shared/calculations.js';
import { ActionLink, asOptions, Badge, Button, col, currencyCol, dateCol, Editor, ExportActions, Field, Loading, Notice, statusCol, stockCol, Table } from '../components.jsx';
import { submit } from '../db.js';
import { moneyLabel } from '../exports.js';
import { useRecord, useRemote, useRows } from '../hooks.js';
import { AddButton, Listing, PageHeading } from './common.jsx';
import { TransferPanel } from './Money.jsx';

const required = { required: true };
const frozen = { disabled: data => Boolean(data.version) };
const text = (key,label) => [key,label,'text'];
const money = (key,label,settings) => [key,label,'money',settings];
const area = (key,label) => [key,label,'area'];
const choice = (key,label,values,settings) => [key,label,'choice',{ options: asOptions(values), ...settings }];
const unitsList = ['PCS','NOS','KG','GRAM','LTR','ML','MTR','BOX','PACK','DOZEN','BAG'];
const withCategories = (fields, rows) => fields.map(field => field[0] === 'category'
  ? [field[0],field[1],field[2],{ suggestions:rows.map(row => row.name) }] : field);

const config = {
  parties: {
    root: 'parties', title: 'Party Khata', singular: 'party', subtitle: 'Manage customer and supplier balances, credit and statements.',
    defaults: { kind: 'customer', openingBalance: '0', openingType: 'RECEIVABLE', creditLimit: '0', creditPeriod: '0' },
    fields: [
      ['name','Party name','text',required], choice('kind','Party type',['CUSTOMER','SUPPLIER','BOTH'].map(key => [key.toLowerCase(), key[0]+key.slice(1).toLowerCase()])),
      text('contact','Contact person'), ['phone','Mobile','tel'], ['whatsapp','WhatsApp','tel'], ['email','Email','email'], text('gstin','GSTIN'), text('pan','PAN'),
      text('city','City'), text('state','State'), ['stateCode','State code','text',{ maxLength: 2 }], text('pin','PIN code'),
      area('billingAddress','Billing address'), area('shippingAddress','Shipping address'),
      money('openingBalance','Opening balance',frozen), choice('openingType','Opening balance type',['RECEIVABLE','PAYABLE'],frozen),
      ['openingDate','Opening date','date',frozen], money('creditLimit','Credit limit'), ['creditPeriod','Credit period (days)','integer'], area('notes','Notes'),
    ],
    columns: [col('kind','Type'),col('phone','Mobile'),col('gstin','GSTIN'),currencyCol('receivable','Receivable'),currencyCol('payable','Payable')],
  },
  products: {
    root: 'inventory', title: 'Inventory', singular: 'product', subtitle: 'Track goods, services and stock movement.',
    defaults: { productType: 'GOODS', unit: 'PCS', purchasePrice: '0', sellingPrice: '0', rate: '0', openingStock: '0', lowStock: '0' },
    fields: [
      ['name','Product name','text',required], ['sku','SKU','text',required], text('barcode','Barcode'), text('hsn','HSN/SAC'), text('category','Category'),
      choice('productType','Product type',['GOODS','SERVICE'],frozen), ['unit','Unit','text',{ required:true, suggestions:unitsList }],
      money('purchasePrice','Default purchase price'), money('sellingPrice','Default selling price'), money('rate','GST rate (%)'),
      ['inclusive','Prices include GST','check'], ['openingStock','Opening stock','quantity',frozen], ['openingDate','Opening stock date','date',frozen],
      ['lowStock','Low-stock threshold','quantity'], area('description','Description'),
    ],
    columns: [col('sku','SKU'),col('category','Category'),col('productType','Type'),stockCol('stock','In stock'),currencyCol('inventoryValue','Stock value')],
  },
  accounts: {
    root: 'accounts', title: 'Bank & Cash', singular: 'account', subtitle: 'View balances, reconcile movements and transfer funds.',
    defaults: { accountType: 'BANK', openingBalance: '0' },
    fields: [
      ['name','Account name','text',required], choice('accountType','Account type',['BANK','CASH','UPI_CLEARING','WALLET','OTHER'],frozen),
      text('bank','Bank name'), text('holder','Account holder'), text('accountNumber','Account number'),
      text('ifsc','IFSC'), text('branch','Branch'), money('openingBalance','Opening balance',frozen), ['openingDate','Opening date','date',frozen], area('notes','Notes'),
    ],
    columns: [col('accountType','Type'),col('bank','Bank'),currencyCol('balance','Balance')],
  },
};

const movementCols = [dateCol(),col('type','Movement'),stockCol('quantityMilli','Quantity'),currencyCol('unitCost','Unit cost'),
  currencyCol('inventoryValue','Value movement'),col('reason','Reason')];
const ledgerCols = [dateCol(),col('memo','Description'),col('event','Event'),col('code','Ledger account'),currencyCol('debit'),currencyCol('credit'),currencyCol('balance','Running balance')];
const sources = { parties: '/parties/', accounts: '/accounts/', products: '/products/' };
const endpoints = { parties:'ledger', accounts:'transactions', products:'movements' };
const adjustmentFields = [
  ['date','Movement date','date',required], choice('direction','Direction',['IN','OUT']),
  ['quantity','Quantity','quantity',required], money('unitCost','Unit cost for stock in',{ show: data => data.direction === 'IN' }), ['notes','Reason','area',required],
];

function CategoryManager({ entity, title, close }) {
  const list = useRows(entity,{ limit: 100 });
  return <Editor title={title} fields={[[ 'name','New category','text',required ]]} initial={{ name:'' }} close={close}
    onSubmit={data => submit(entity,'save',data)}>{() =>
      <div className="category-list">{list.value.rows.map(row => <Badge key={row.id} value={row.name}/>)}</div>}
  </Editor>;
}
export { CategoryManager };

function Statement({ entity, row }) {
  const [from,setFrom] = useState('');
  const [to,setTo] = useState('');
  const state = useRemote(sources[entity] + row.id + '/' + endpoints[entity] + '?' + new URLSearchParams({ from,to }));
  const columns = entity === 'products' ? movementCols : ledgerCols;
  const rows = state.value?.value || [];
  const title = entity === 'products' ? 'Stock movements' : entity === 'parties' ? 'Khata statement' : 'Account statement';
  const statementMessage = () => {
    const summary = rows.slice(-10).map(entry => entry.date + ' ' + entry.memo.slice(0,65) + ' · debit '
      + moneyLabel(entry.debit) + ' · credit ' + moneyLabel(entry.credit)).join('\n');
    const content = 'Hello ' + row.name + ', here is your Khata statement for ' + (from || 'the earliest entry')
      + ' through ' + (to || businessDate()) + '.\nOpening balance: ' + (row.openingBalance || '0')
      + (summary ? '\n' + summary : '') + '\nCurrent receivable: ' + moneyLabel(row.receivable) + ' · payable: ' + moneyLabel(row.payable) + '.';
    return '/whatsapp?' + new URLSearchParams({ compose:'1', type:'KHATA', party:row.id, content });
  };
  return <section className="panel print-region">
    <div className="spread section-title"><h2>{title}</h2><div className="actions">
      <ExportActions name={row.name + ' - ' + title} columns={columns} rows={rows}/>
      {entity === 'parties' && !state.loading && !state.error && <ActionLink to={statementMessage()}>Share Khata</ActionLink>}
    </div></div>
    {entity !== 'products' && <div className="list-filters"><Field field={['from','From','date']} value={from} onChange={setFrom}/>
      <Field field={['to','To','date']} value={to} onChange={setTo}/></div>}
    <Notice message={state.error || (state.value?.stale ? 'Showing last synchronized statement.' : '')} tone={state.error ? 'error' : 'info'}/>
    {state.loading ? <Loading/> : <Table columns={columns} rows={rows}/>}
  </section>;
}

function PartyHistory({ row }) {
  const [selected,setSelected] = useState('sales');
  const [due,setDue] = useState('');
  return <section className="panel"><div className="spread section-title"><h2>Party history</h2>
    <Field field={choice('history','Transactions',[['sales','Invoices'],['purchases','Purchases'],['payments','Payments']])} value={selected} onChange={setSelected}/></div>
    <Listing entity={selected} filters={item => item.partyId === row.id && (selected === 'payments' || !due
      || (BigInt(item.outstanding || 0) > 0n && (due !== 'overdue' || (item.dueDate && item.dueDate < businessDate()))))} columns={[
      col('label','Document',item => <Link to={'/' + selected + '/' + item.id}>{item.label}</Link>),
      dateCol(), statusCol, selected === 'payments' ? currencyCol('amountMinor','Payment') : currencyCol('outstanding'), dateCol('dueDate'),
    ]}>{selected !== 'payments' && <Field field={choice('due','Due status',[['open','Outstanding'],['overdue','Overdue']],{ empty:'All documents' })}
      value={due} onChange={setDue}/>}</Listing></section>;
}

function ProductHistory({ row }) {
  const history = useRemote('/products/' + row.id + '/history');
  const columns = [dateCol(),col('document','Document',item => <Link to={'/' + item.kind.replace('_returns','/returns') + '/' + item.id}>
    {item.document}</Link>),col('quantity','Quantity'),currencyCol('total','Line total'),statusCol];
  return <section className="panel"><h2>Product transactions</h2>
    <Notice message={history.error || (history.value?.stale ? 'Showing the last synchronized product history.' : '')}
      tone={history.error ? 'error' : 'info'}/>
    {history.loading ? <Loading/> : <Table columns={columns} rows={history.value?.value || []}/>}
  </section>;
}

function Detail({ entity, id }) {
  const [modal,setModal] = useState('');
  const [message,setMessage] = useState('');
  const state = useRecord(entity,id);
  const categories = useRows('categories',{ limit:100 }).value.rows;
  const { root,title,singular,fields,defaults } = config[entity];
  const row = state.value;
  const close = () => setModal('');
  if (state.loading) return <Loading/>;
  if (!row) return <Notice message={state.error || 'Record unavailable. Synchronize to refresh records.'}/>;
  const active = row.status === 'ACTIVE';
  const summaryFields = fields.filter(([key,,type]) => row[key] && !['check','area'].includes(type) && !['name','accountNumber'].includes(key));
  async function archive() {
    if (!window.confirm('Archive this ' + singular + '? Its transaction history will remain available.')) return;
    try { const result = await submit(entity,'archive',{},row); setMessage(result.pending ? 'Archive pending synchronization.' : 'Record archived.'); }
    catch (error) { setMessage(error.message); }
  }
  const whatsapp = type => '/whatsapp?' + new URLSearchParams({
    compose:'1', party:row.id, type,
    content: 'Hello ' + row.name + ', ' + (type === 'KHATA' ? 'Khata summary as of ' + businessDate() + '. ' : 'A reminder about your outstanding balance. ')
      + 'Receivable: ' + moneyLabel(row.receivable) + '. Payable: ' + moneyLabel(row.payable) + '. Opening balance: ' + (row.openingBalance || '0') + '.',
  });
  return <div className="page">
    <Link className="breadcrumb" to={'/' + root}>{title}</Link>
    <PageHeading title={row.name ?? row.label}>
      {active && <><Button onClick={() => setModal('edit')}><Edit3 size={16}/> Edit</Button>
        <Button onClick={archive}><Archive size={16}/> Archive</Button></>}
      {entity === 'products' && active && row.productType === 'GOODS' && <Button primary onClick={() => setModal('adjust')}>Adjust stock</Button>}
      {entity === 'parties' && !row.localOperation && <ActionLink to={whatsapp('OUTSTANDING')}><MessageCircle size={16}/> Reminder</ActionLink>}
    </PageHeading>
    <Notice message={message} tone={/pending|archived/i.test(message) ? 'info' : 'error'}/>
    <section className="panel">
      <div className="spread"><h2>Details</h2><Badge value={row.status}/></div>
      <dl className="facts">{summaryFields.map(([key,label]) => <div key={key}><dt>{label}</dt><dd>{String(row[key])}</dd></div>)}
        {entity === 'parties' && [['receivable','Current receivable'],['payable','Current payable'],['partySales','Net sales'],
          ['partyPurchases','Net purchases'],['partyReceived','Net payments received'],['partyPaid','Net payments made']].map(([key,label]) =>
          <div key={key}><dt>{label}</dt><dd>{moneyLabel(row[key])}</dd></div>)}
        {entity === 'accounts' && <div><dt>Account balance</dt><dd>{moneyLabel(row.balance)}</dd></div>}
        {entity === 'products' && <div><dt>Stock value</dt><dd>{moneyLabel(row.inventoryValue)}</dd></div>}
        {row.notes && <div><dt>Notes</dt><dd>{row.notes}</dd></div>}
      </dl>
    </section>
    {!row.localOperation && (entity !== 'products' || row.productType === 'GOODS') && <Statement entity={entity} row={row}/>}
    {entity === 'products' && !row.localOperation && <ProductHistory row={row}/>}
    {entity === 'parties' && !row.localOperation && <PartyHistory row={row}/>}
    {modal === 'edit' && <Editor title={'Edit ' + singular} fields={withCategories(fields,categories)} initial={{ ...defaults, ...row }} close={close}
      onSubmit={async data => { const result = await submit(entity,'save',data,row); setMessage(result.pending ? 'Change pending synchronization.' : 'Record updated.'); }}/>}
    {modal === 'adjust' && <Editor title="Adjust stock" fields={adjustmentFields} initial={{ direction:'IN', unitCost:'0', date:businessDate() }} close={close}
      action="Record adjustment" onSubmit={async data => { const result = await submit(entity,'adjust',data,row); setMessage(result.pending ? 'Adjustment pending synchronization.' : 'Stock adjusted.'); }}/>}
  </div>;
}

export default function Masters({ entity }) {
  const { '*': path } = useParams();
  const [modal,setModal] = useState('');
  const [filter,setFilter] = useState('');
  const [message,setMessage] = useState('');
  const categories = useRows('categories',{ limit:100 }).value.rows;
  const navigate = useNavigate();
  const { root,title,singular,subtitle,defaults,fields,columns } = config[entity];
  if (path && path !== 'new') return <Detail key={path} entity={entity} id={path}/>;
  const close = () => { setModal(''); if (path === 'new') navigate('/'+root); };
  const name = col('name',entity === 'products' ? 'Product' : entity === 'accounts' ? 'Account' : 'Party',
    row => <Link className="record-link" to={'/' + root + '/' + row.id}>{row.name || row.label}</Link>);
  const options = entity === 'parties' ? [['customer','Customers'],['supplier','Suppliers'],['outstanding','Outstanding']]
    : entity === 'products' ? [['low','Low stock'],['out','Out of stock'],['service','Services']] : [];
  const filterRows = row => {
    if (!filter) return true;
    if (entity === 'parties') return filter === 'outstanding'
      ? BigInt(row.receivable || 0) !== 0n || BigInt(row.payable || 0) !== 0n : row.kind === filter || row.kind === 'both';
    if (filter === 'service') return row.productType === 'SERVICE';
    const quantity = BigInt(row.stock || 0);
    return row.productType === 'GOODS' && (filter === 'out' ? !quantity : quantity > 0n && quantity <= units(row.lowStock || '0'));
  };
  return <div className="page">
    <PageHeading title={title} subtitle={subtitle} action={<AddButton onClick={() => navigate('/'+root+'/new')}>Add {singular}</AddButton>}>
      {entity === 'products' && <><ActionLink to="/reports?type=inventory">Inventory report</ActionLink><Button onClick={() => setModal('categories')}>Categories</Button></>}
      {entity === 'accounts' && <Button onClick={() => setModal('transfer')}><ArrowDownUp size={17}/> Transfer funds</Button>}
    </PageHeading>
    <Notice message={message} tone="info"/>
    <Listing entity={entity} columns={[name,...columns,statusCol]} statuses={asOptions(['ACTIVE','ARCHIVED','PROVISIONAL'])}
      filters={filterRows} empty={'No ' + title.toLowerCase() + ' records to show.'}>
      {!!options.length && <Field field={choice('filter','Filter',options,{ empty:'All records' })} value={filter} onChange={setFilter}/>}
    </Listing>
    {entity === 'accounts' && <TransferPanel open={modal === 'transfer'} close={close} onSaved={setMessage}/>}
    {modal === 'categories' && <CategoryManager entity="categories" title="Product categories" close={close}/>}
    {path === 'new' && <Editor title={'Add ' + singular} fields={withCategories(fields,categories)} initial={defaults} close={close}
      onSubmit={async data => {
        if (entity === 'products' && minor(data.rate) > 10000n) throw Error('GST rate must be between 0% and 100%.');
        const result = await submit(entity,'save',data);
        setMessage(result.pending ? 'Record pending synchronization.' : 'Record saved.');
      }}/>}
  </div>;
}
