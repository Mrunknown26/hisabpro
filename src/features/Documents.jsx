import { useId, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Copy, Download, FilePenLine, MessageCircle, Plus, Printer, Share2, X } from 'lucide-react';
import { amountInWords, businessDate, calculateDocument, decimal, units } from '../../shared/calculations.js';
import { ActionLink, asOptions, Badge, Button, col, currencyCol, dateCol, dateLabel, Editor, Field, Fields, Loading, Lookup, Notice, statusCol, Table, useUnsaved } from '../components.jsx';
import { lookup, preferenceId, submit } from '../db.js';
import { moneyLabel, tabularPdf } from '../exports.js';
import { useRecord, useRows } from '../hooks.js';
import { AddButton, Listing, PageHeading } from './common.jsx';
import { accountField, correctionFields, methodField } from './Money.jsx';

const required = { required: true };
const active = row => row.status === 'ACTIVE';
const blank = () => ({ productId:'', price:'0', quantity:'1', rate:'0', discount:'0', inclusive:false, taxClass:'TAXABLE', discountType:'FIXED', key:crypto.randomUUID() });
const newDoc = () => ({ date:businessDate(), discount:'0', taxOverride:'AUTO', method:'Other', paid:'0', items:[blank()] });
const seenStatuses = ['DRAFT','POSTED','PARTIAL','PAID','RETURNED','CANCELLED','PROVISIONAL'];
const preferenceFields = [
  ['name','Business name'],['address','Business address','area'],['gstin','Business GSTIN'],
  ['stateCode','Supplier state code','text',{ maxLength:2 }],['bankDetails','Bank details','area'],['terms','Default terms','area'],
  ['logoFile','Business logo (PNG or JPEG, up to 64 KB)','file',{ accept:'image/png,image/jpeg' }],
  ['removeLogo','Remove current logo','check',{ show:data => Boolean(data.logo) }],
  ['invoicePrefix','Invoice prefix','text',required],['purchasePrefix','Purchase prefix','text',required],
];
const itemFields = [
  ['description','Description'],['hsn','HSN/SAC'],['unit','Unit'],['quantity','Quantity','quantity',{ required:true, min:'.001' }],
  ['price','Unit price','money',required],['rate','GST rate (%)','money',required],['discount','Item discount','money',required],
  ['discountType','Discount basis','choice',{ options:[['FIXED','Amount'],['PERCENT','Percent']] }],
  ['taxClass','Tax class','choice',{ options:asOptions(['TAXABLE','ZERO','NIL','EXEMPT','NON_GST']) }],
  ['inclusive','Price includes GST','check'],
];

function Settings({ close }) {
  const record = useRecord('preferences',preferenceId);
  if (record.loading) return <Loading/>;
  return <Editor title="Document settings" fields={preferenceFields} initial={{ invoicePrefix:'INV', purchasePrefix:'PUR', ...record.value }}
    close={close} onSubmit={async ({ logoFile, removeLogo, ...data }) => {
      if (logoFile && !removeLogo) {
        if (logoFile.size > 65536 || !['image/jpeg','image/png'].includes(logoFile.type)) throw Error('Use a PNG or JPEG logo under 64 KB.');
        data.logo = await new Promise((resolve,reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(Error('Could not read the logo.'));
          reader.readAsDataURL(logoFile);
        });
      }
      if (removeLogo) data.logo = '';
      await submit('preferences','save',data,record.value || { id:preferenceId });
    }}/>;
}

function Items({ values, change, sale }) {
  const prefix = useId();
  const fields = sale ? itemFields : [...itemFields,['eligible','Eligible input GST credit','check']];
  function patch(index,data) { change(values.map((item,i) => i === index ? { ...item,...data } : item)); }
  return <div className="line-editor">
    <div className="spread"><h2>Line items</h2><Button onClick={() => change([...values,blank()])}><Plus size={17}/> Add item</Button></div>
    {values.map((item,index) => <div className="subpanel" key={item.key || index}>
      <div className="spread line-head"><label htmlFor={prefix + '-' + index}>Product or service
        <Lookup id={prefix + '-' + index} entity="products" filter={active} required value={item.productId}
          onChange={(id,product) => patch(index, product ? { productId:id, description:product.description || '', hsn:product.hsn || '',
            unit:product.unit, price:sale ? product.sellingPrice : product.purchasePrice, rate:product.rate, inclusive:product.inclusive } : { productId:id })}/>
      </label><Button disabled={values.length === 1} aria-label="Remove item" onClick={() => change(values.filter((_,i) => i !== index))}><X size={17}/></Button></div>
      <Fields fields={fields} data={item} change={(key,value) => patch(index,{ [key]:value })}/>
    </div>)}
  </div>;
}

function DocForm({ entity,row,duplicate = false }) {
  const [data,setData] = useState(() => row ? { ...newDoc(), ...row, ...(duplicate
    ? { date:businessDate(), dueDate:'', supplierNumber:'', paid:'0', accountId:'' } : {}) } : newDoc());
  const [dirty,setDirty] = useState(false);
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const [settings,setSettings] = useState(false);
  const navigate = useNavigate();
  const sale = entity === 'sales';
  const partyId = useId();
  const name = sale ? 'invoice' : 'purchase bill';
  const canPost = !row?.localOperation || row.localAction === 'save';
  const prefs = useRecord('preferences',preferenceId).value;
  useUnsaved(dirty);
  function change(key,value) { setData(previous => ({ ...previous, [key]:value })); setDirty(true); }
  async function selectParty(id, selected) {
    const party = selected || await lookup('parties',id);
    setData(previous => ({ ...previous, partyId:id, gstin:party?.gstin || '', billingAddress:party?.billingAddress || '',
      shippingAddress:party?.shippingAddress || '', ...(!sale ? { supplierState:party?.stateCode || party?.gstin?.slice(0,2) || '' } : {}) }));
    setDirty(true);
  }
  const general = [
    ['date',sale ? 'Invoice date' : 'Purchase date','date',required],['dueDate','Due date','date'],
    ...(!sale ? [['supplierNumber','Supplier invoice number']] : []),['gstin',sale ? 'Customer GSTIN' : 'Supplier GSTIN'],
    ['paymentTerms','Payment terms'],['reference','Reference'],['billingAddress','Billing address','area'],['shippingAddress','Shipping address','area'],
  ];
  const taxFields = [
    ['supplierState','Supplier state code','text',{ maxLength:2, placeholder:prefs?.stateCode }],
    ['placeOfSupply','Place of supply (state code)','text',{ maxLength:2 }],
    ['taxOverride','GST treatment','choice',{ options:[['AUTO','Use supplier and place of supply'],['INTRA','Override as intrastate'],['INTER','Override as interstate']] }],
    ['overrideReason','Reason for GST override','text',{ required:true, show:values => values.taxOverride !== 'AUTO' }],
    ['discount','Document discount','money',required],['round','Round total to nearest rupee','check'],
  ];
  let preview;
  try {
    const supplier = data.supplierState || (sale ? prefs?.stateCode || prefs?.gstin?.slice(0,2) : '');
    const intra = data.taxOverride === 'INTRA' || (data.taxOverride === 'AUTO' && Boolean(supplier && supplier === data.placeOfSupply));
    preview = calculateDocument(data.items,data.discount,intra,data.round).totals;
  } catch {}
  async function save(event) {
    event.preventDefault();
    const action = event.nativeEvent.submitter?.value || 'save';
    if (action === 'post' && !window.confirm('Post this ' + name + '? Corrections to posted documents must use a reversal or return.')) return;
    setBusy(action);
    setError('');
    try {
      const result = await submit(entity,action,data,duplicate ? undefined : row);
      setDirty(false);
      navigate('/' + entity + '/' + result.id, { replace:true, state:result.pending ? 'Saved on this device. Pending server validation.' : '' });
    } catch (error) { setError(error.message); }
    finally { setBusy(''); }
  }
  return <div className="page">
    <Link className="breadcrumb" to={'/' + entity}>{sale ? 'Sales & Invoices' : 'Purchases'}</Link>
    <PageHeading title={(duplicate ? 'Duplicate ' : row ? 'Edit ' : 'New ') + name}>
      <Button onClick={() => setSettings(true)}>Document settings</Button>
    </PageHeading>
    <form className="document-form" onSubmit={save}>
      <Notice message={error}/>
      <section className="panel"><h2>Document details</h2>
        <label className="party-picker" htmlFor={partyId}>{sale ? 'Customer' : 'Supplier'}
          <Lookup id={partyId} entity="parties" value={data.partyId} onChange={selectParty} required
            filter={item => active(item) && (item.kind === 'both' || item.kind === (sale ? 'customer' : 'supplier'))}/>
        </label>
        <Fields fields={general} data={data} change={change}/>
      </section>
      <section className="panel"><Items values={data.items} sale={sale} change={value => change('items',value)}/></section>
      <section className="panel"><h2>Tax and payment</h2>
        <Fields fields={[...taxFields,['paid',sale ? 'Received now' : 'Paid now','money',required],
          [accountField[0],accountField[1],accountField[2],{ ...accountField[3], required:Number(data.paid) > 0 }],
          methodField,['notes','Notes','area'],['terms','Terms and conditions','area']]} data={data} change={change}/>
        {preview && <div className="preview-summary"><span>Estimated taxable {moneyLabel(preview.taxable)}</span>
          <span>GST {moneyLabel(preview.tax)}</span><strong>Total {moneyLabel(preview.total)}</strong></div>}
      </section>
      <div className="form-footer"><ActionLink to={'/' + entity}>Cancel</ActionLink>
        <Button type="submit" value="save" disabled={Boolean(busy)}>{busy === 'save' ? 'Saving…' : 'Save draft'}</Button>
        <Button type="submit" primary value="post" disabled={Boolean(busy) || !canPost}>{busy === 'post' ? 'Posting…' : 'Post ' + name}</Button>
      </div>
    </form>
    {settings && <Settings close={() => setSettings(false)}/>}
  </div>;
}

const documentCols = [
  col('productName','Item'),col('description'),col('hsn','HSN/SAC'),col('quantity','Qty'),col('unit'),
  col('price','Rate',row => row.price),currencyCol('taxable'),currencyCol('cgst','CGST'),
  currencyCol('sgst','SGST'),currencyCol('igst','IGST'),currencyCol('total','Line total'),
];
const summaryCols = [
  ['subtotal','Subtotal'],['lineDiscount','Item discount'],['billDiscount','Document discount'],['taxable','Taxable amount'],
  ['cgst','CGST'],['sgst','SGST'],['igst','IGST'],['roundOff','Round-off'],['total','Grand total'],
];

function PrintDocument({ row, sale, returnNote }) {
  const title = returnNote ? (sale ? 'Credit note' : 'Debit note') : sale ? 'Sales invoice' : 'Purchase bill';
  const gst = row.totals?.tax && BigInt(row.totals.tax) > 0n;
  return <section className="panel invoice print-region">
    <div className="invoice-head">
      <div>{row.business?.logo && <img className="invoice-logo" alt="" src={row.business.logo}/>}
        <h2>{row.business?.name || 'HisabPro'}</h2><p className="preserve-lines">{row.business?.address}</p>
        {row.business?.gstin && <p>GSTIN {row.business.gstin}</p>}</div>
      <div><h2>{gst && sale && !returnNote ? 'Tax invoice' : title}</h2><strong>{row.number}</strong><p>{dateLabel(row.date)}</p><Badge value={row.status}/></div>
    </div>
    <div className="invoice-parties">
      <div><h3>{sale ? 'Bill to' : 'Supplier'}</h3><strong>{row.partyName}</strong><p className="preserve-lines">{row.billingAddress}</p>
        {row.gstin && <p>GSTIN {row.gstin}</p>}{row.shippingAddress && <><strong>Ship to</strong><p className="preserve-lines">{row.shippingAddress}</p></>}</div>
      <dl>{row.dueDate && <><dt>Due date</dt><dd>{dateLabel(row.dueDate)}</dd></>}
        {row.supplierNumber && <><dt>Supplier invoice</dt><dd>{row.supplierNumber}</dd></>}
        {row.placeOfSupply && <><dt>Place of supply</dt><dd>{row.placeOfSupply}</dd></>}
        {row.reference && <><dt>Reference</dt><dd>{row.reference}</dd></>}
        {row.documentNumber && <><dt>Original document</dt><dd>{row.documentNumber}</dd></>}
      </dl>
    </div>
    <Table columns={documentCols} rows={row.items} caption="Invoice line items"/>
    <div className="invoice-lower">
      <div><h3>Amount in words</h3><p>{amountInWords(row.totals.total)}</p>
        {row.paymentTerms && <p>{row.paymentTerms}</p>}{row.business?.bankDetails && <p className="preserve-lines">{row.business.bankDetails}</p>}
        {row.terms && <><h3>Terms and conditions</h3><p className="preserve-lines">{row.terms}</p></>}
        {row.notes && <p className="preserve-lines">{row.notes}</p>}
      </div>
      <dl className="totals">{summaryCols.filter(([key]) => key === 'total' || BigInt(row.totals[key] || 0)).map(([key,label]) =>
        <div key={key}><dt>{label}</dt><dd>{moneyLabel(row.totals[key])}</dd></div>)}
        {row.paidMinor !== undefined && <div><dt>{sale ? 'Received' : 'Paid'}</dt><dd>{moneyLabel(row.paidMinor)}</dd></div>}
        {BigInt(row.returned || 0) > 0n && <div><dt>Credited</dt><dd>{moneyLabel(row.returned)}</dd></div>}
        {row.outstanding !== undefined && <div><dt>Outstanding</dt><dd>{moneyLabel(row.outstanding)}</dd></div>}
        {BigInt(row.refundDue || 0) > 0n && <div><dt>Refund due</dt><dd>{moneyLabel(row.refundDue)}</dd></div>}
      </dl>
    </div>
    <div className="signature">Authorised signatory</div>
  </section>;
}

async function invoicePdf(row, sale, returnNote) {
  const doc = returnNote ? (sale ? 'Credit note' : 'Debit note') : (sale ? 'Sales invoice' : 'Purchase bill');
  return tabularPdf(doc + ' ' + row.number, documentCols, row.items, [
    row.business?.name, row.business?.address, row.business?.gstin && 'Business GSTIN ' + row.business.gstin,
    (sale ? 'Bill to ' : 'Supplier ') + row.partyName, row.billingAddress,
    row.gstin && 'Party GSTIN ' + row.gstin, 'Date ' + row.date, row.dueDate && 'Due ' + row.dueDate,
    row.supplierNumber && 'Supplier invoice ' + row.supplierNumber, row.documentNumber && 'Original document ' + row.documentNumber,
    ...summaryCols.filter(([key]) => key === 'total' || BigInt(row.totals[key] || 0)).map(([key,label]) => label + ' ' + moneyLabel(row.totals[key])),
    row.paidMinor !== undefined && 'Paid ' + moneyLabel(row.paidMinor), row.outstanding !== undefined && 'Outstanding ' + moneyLabel(row.outstanding),
    amountInWords(row.totals.total), row.business?.bankDetails, row.terms,
  ], row.business?.logo);
}

function Correction({ entity,row,action,close,done }) {
  const returning = action === 'return';
  return <Editor title={returning ? (entity === 'sales' ? 'Create credit note' : 'Create debit note') : 'Cancel document'}
    fields={correctionFields} initial={{ date:businessDate(), itemQuantities: row.items.map(() => '0') }} close={close}
    action={returning ? 'Post return' : 'Confirm cancellation'}
    onSubmit={async ({ itemQuantities,...data }) => {
      const payload = returning ? { ...data, items:itemQuantities.map((quantity,index) => ({ quantity,index })).filter(item => item.quantity && units(item.quantity) > 0n) } : data;
      if (returning && !payload.items.length) throw Error('Enter a return quantity.');
      const result = await submit(entity,action,payload,row);
      done(result.pending ? 'Change pending synchronization.' : returning ? 'Return posted.' : 'Document cancelled.');
    }}>
    {(data,change) => returning && <div className="fields">{row.items.map((item,index) => <Field key={index}
      field={['quantity',item.productName + ' · up to ' + decimal(units(item.quantity) - BigInt(row.returnItems?.[index] || 0),3),'quantity']}
      value={data.itemQuantities[index]} onChange={value => change('itemQuantities',data.itemQuantities.map((qty,i) => i === index ? value : qty))}/>)}</div>}
  </Editor>;
}

function Detail({ entity,id,mode,returnNote }) {
  const result = useRecord(returnNote ? entity + '_returns' : entity,id);
  const row = result.value;
  const [action,setAction] = useState('');
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const sale = entity === 'sales';
  const title = sale ? 'Sales & Invoices' : 'Purchases';
  const returns = useRows(entity + '_returns',{ predicate:item => item.documentId === id, limit:100 },[id]).value.rows;
  if (result.loading) return <Loading/>;
  if (!row) return <Notice message={result.error || 'Document unavailable. Synchronize to refresh records.'}/>;
  if (mode === 'edit' && (row.status === 'DRAFT' || row.localAction === 'save')) return <DocForm key={row.id} entity={entity} row={row}/>;
  if (mode === 'duplicate') return <DocForm key={row.id} entity={entity} row={row} duplicate/>;
  const draft = row.status === 'DRAFT' || Boolean(row.localOperation);
  const posted = !draft && Boolean(row.totals);
  const open = posted && !returnNote && ['POSTED','PARTIAL'].includes(row.status);
  const canReturn = posted && !returnNote && ['POSTED','PARTIAL','PAID'].includes(row.status)
    && row.items.some((item,index) => units(item.quantity) > BigInt(row.returnItems?.[index] || 0));
  const pay = '/payments/new?' + new URLSearchParams({ direction:sale ? 'IN' : 'OUT',
    party:row.partyId || '', document:row.id, amount:row.outstanding ? decimal(row.outstanding) : '' });
  const refund = BigInt(row.refundDue || 0) > 0n && '/payments/new?' + new URLSearchParams({
    direction:sale ? 'OUT' : 'IN', party:row.partyId || '', document:row.id, amount:decimal(row.refundDue), purpose:'REFUND',
  });
  const content = (row.business?.name || 'HisabPro') + ' · Hello ' + row.partyName + ', ' + (sale ? 'invoice ' : 'purchase bill ')
    + row.number + ' dated ' + row.date + '. Total ' + moneyLabel(row.totals?.total) + '. Paid ' + moneyLabel(row.paidMinor)
    + '. Outstanding ' + moneyLabel(row.outstanding) + (row.dueDate ? '. Due ' + row.dueDate : '') + '.';
  const whatsapp = '/whatsapp?' + new URLSearchParams({ compose:'1', type:sale ? 'INVOICE' : 'PURCHASE',
    content, party:row.partyId || '', document:row.id, source:entity });
  async function pdf(share = false) {
    setBusy(true); setError('');
    try {
      const file = await invoicePdf(row,sale,returnNote);
      if (!share) { file.save(row.number + '.pdf'); return; }
      const files = [new File([file.output('blob')], row.number + '.pdf', { type:'application/pdf' })];
      if (navigator.canShare?.({ files })) await navigator.share({ files, title:row.number });
      else { file.save(row.number + '.pdf'); setNotice('PDF downloaded. Attach it manually in WhatsApp.'); }
    } catch (error) { if (error.name !== 'AbortError') setError('Could not generate or share this PDF.'); }
    finally { setBusy(false); }
  }
  return <div className="page">
    <Link className="breadcrumb" to={'/' + entity}>{title}</Link>
    <PageHeading title={row.number || row.label}>
      {(draft && !row.localOperation || row.localAction === 'save') && <ActionLink primary to={'/' + entity + '/' + row.id + '/edit'}><FilePenLine size={17}/> Edit draft</ActionLink>}
      {(posted || row.status === 'DRAFT') && !returnNote && <ActionLink to={'/' + entity + '/' + row.id + '/duplicate'}><Copy size={16}/> Duplicate</ActionLink>}
      {open && <ActionLink primary to={pay}>{sale ? 'Receive payment' : 'Make payment'}</ActionLink>}
      {refund && <ActionLink primary to={refund}>{sale ? 'Refund customer' : 'Record supplier refund'}</ActionLink>}
      {posted && <><Button disabled={busy} onClick={() => pdf()}><Download size={16}/> PDF</Button>
        <Button onClick={() => window.print()}><Printer size={16}/> Print</Button><Button disabled={busy} onClick={() => pdf(true)}><Share2 size={16}/> Share PDF</Button></>}
      {posted && !returnNote && row.status !== 'CANCELLED' && <ActionLink to={whatsapp}><MessageCircle size={16}/> WhatsApp</ActionLink>}
    </PageHeading>
    <Notice message={error}/><Notice message={notice || (row.localOperation ? 'Provisional record. Awaiting synchronization or review.' : '')} tone="info"/>
    {posted ? <PrintDocument row={row} sale={sale} returnNote={returnNote}/>
      : <section className="panel"><div className="spread"><h2>{draft ? 'Draft details' : 'Document details'}</h2><Badge value={row.status}/></div>
        <p>{row.partyName || 'Party selected'} · {dateLabel(row.date)}</p>
        <Table columns={[col('description'),col('quantity'),col('unit'),col('price')]} rows={row.items || []}/>
      </section>}
    {!returnNote && <section className="panel">
      <div className="spread"><h2>Corrections</h2><div className="actions">
        {canReturn && <Button onClick={() => setAction('return')}>{sale ? 'Sales return · Credit note' : 'Purchase return · Debit note'}</Button>}
        {!row.localOperation && ['DRAFT','POSTED','PARTIAL','PAID'].includes(row.status) && <Button onClick={() => setAction('reverse')}>Cancel document</Button>}
      </div></div>
      {row.reversalReason && <p>{row.reversalReason}</p>}
      {!!returns.length && <Table columns={[col('number','Return',item => <Link to={'/' + entity + '/returns/' + item.id}>{item.number}</Link>),dateCol(),col('notes','Reason')]} rows={returns}/>}
    </section>}
    {action && <Correction entity={entity} row={row} action={action} close={() => setAction('')} done={setNotice}/>}
  </div>;
}

export default function Documents({ entity }) {
  const { '*': path } = useParams();
  const [settings,setSettings] = useState(false);
  const [party,setParty] = useState('');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [first,second] = (path || '').split('/');
  const sale = entity === 'sales';
  if (first === 'new') return <DocForm entity={entity}/>;
  if (first) return <Detail key={path} entity={entity} id={first === 'returns' ? second : first} mode={second} returnNote={first === 'returns'}/>;
  const columns = [col('number',sale ? 'Invoice' : 'Purchase bill',row => <Link className="record-link" to={'/' + entity + '/' + row.id}>{row.number || row.label}</Link>),
    col('partyName',sale ? 'Customer' : 'Supplier'),dateCol(),dateCol('dueDate'),statusCol,
    col('total','Total',row => row.totals ? moneyLabel(row.totals.total) : '—'),currencyCol('outstanding')];
  return <div className="page">
    <PageHeading title={sale ? 'Sales & Invoices' : 'Purchases'} subtitle={sale ? 'Create invoices and track customer payments.' : 'Record supplier bills and track what you owe.'}
      action={<AddButton onClick={() => navigate('/' + entity + '/new')}>{sale ? 'New invoice' : 'New purchase'}</AddButton>}>
      <Button onClick={() => setSettings(true)}>Document settings</Button>
    </PageHeading>
    <Listing entity={entity} columns={columns} statuses={asOptions(seenStatuses)} preserve
      filters={row => (!party || row.partyId === party) && (params.get('filter') !== 'overdue' || (row.dueDate && row.dueDate < businessDate() && BigInt(row.outstanding || 0) > 0n))}>
      <Field field={['party',sale ? 'Customer' : 'Supplier','lookup',{ entity:'parties' }]} value={party} onChange={setParty}/>
    </Listing>
    {settings && <Settings close={() => setSettings(false)}/>}
  </div>;
}

