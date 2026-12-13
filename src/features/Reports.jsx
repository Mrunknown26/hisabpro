import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, col, currencyCol, dateCol, ExportActions, Field, Loading, Notice, stockCol, Table } from '../components.jsx';
import { useRemote } from '../hooks.js';
import { PageHeading } from './common.jsx';

const sales = [col('period','Group'),currencyCol('taxable'),currencyCol('tax','GST'),currencyCol('total','Line totals')];
const due = [col('document'),col('party'),dateCol(),dateCol('dueDate'),col('daysOverdue','Days overdue'),currencyCol('outstanding')];
const definitions = {
  'profit-loss':['Profit and loss',[currencyCol('revenue'),currencyCol('cogs','Cost of goods sold'),currencyCol('grossProfit'),currencyCol('operatingExpenses'),currencyCol('otherIncome'),currencyCol('netProfit')]],
  'sales':['Sales summary',sales], 'purchases':['Purchase summary',sales],
  'receivables':['Open receivables ageing',due], 'payables':['Open payables ageing',due],
  'party-balances':['Party balances',[col('party'),col('kind','Party type'),currencyCol('receivable'),currencyCol('payable'),
    currencyCol('customerAdvances','Customer advances'),currencyCol('supplierAdvances','Supplier advances')]],
  'expenses':['Expenses by category',[col('category'),currencyCol('expense','Net expense')]],
  'inventory':['Stock valuation',[col('product'),col('sku','SKU'),col('category'),stockCol('stock'),currencyCol('inventoryValue','Inventory value'),col('stockStatus')]],
  'stock-movements':['Stock movements',[dateCol(),col('product'),col('type'),stockCol('quantityMilli','Quantity'),currencyCol('inventoryValue','Value change'),col('reason')]],
  'trial-balance':['Trial balance',[col('code'),col('name'),col('class'),currencyCol('debit'),currencyCol('credit'),currencyCol('balance')]],
  'general-ledger':['General ledger',[dateCol(),col('memo'),col('event'),col('code'),currencyCol('debit'),currencyCol('credit')]],
  'audit':['Audit trail',[col('timestampUtc','Timestamp (UTC)'),col('entity'),col('action'),col('entityId','Record ID'),
    col('baseVersion','Base version'),col('finalVersion','Result version'),col('operationId','Operation ID')]],
  'cash-flow':['Cash flow',[dateCol(),col('type'),currencyCol('inflow'),currencyCol('outflow'),currencyCol('net')]],
  'gst':['GST by HSN and rate',[col('supply'),col('hsn','HSN/SAC'),col('rate','Rate (%)'),col('taxClass'),currencyCol('taxable'),
    currencyCol('cgst','CGST'),currencyCol('sgst','SGST'),currencyCol('igst','IGST'),currencyCol('eligibleInput','Eligible input GST')]],
  'gst-outward':['Outward GST summary',[col('supply'),col('hsn','HSN/SAC'),col('rate','Rate (%)'),col('taxClass'),currencyCol('taxable'),
    currencyCol('cgst','CGST'),currencyCol('sgst','SGST'),currencyCol('igst','IGST')]],
  'gst-net':['GST collection and input credit',[col('supply'),currencyCol('taxable'),currencyCol('cgst','CGST'),currencyCol('sgst','SGST'),
    currencyCol('igst','IGST'),currencyCol('eligibleInput','Eligible input GST')]],
};
const groups = [['date','Day'],['month','Month'],['party','Party'],['product','Product'],['category','Category'],['type','Document type']];
function gstTotals(data) {
  const columns = ['taxable','cgst','sgst','igst','eligibleInput'];
  const result = {};
  for (const row of data) {
    result[row.supply] ||= Object.fromEntries(columns.map(key => [key,0n]));
    for (const key of columns) result[row.supply][key] += BigInt(row[key]);
  }
  return Object.entries(result).map(([supply,totals]) => ({ supply,...totals }));
}

export default function Reports() {
  const [params,setParams] = useSearchParams();
  const selected = params.get('type');
  const type = Object.hasOwn(definitions,selected) ? selected : 'profit-loss';
  const [filters,setFilters] = useState({});
  const [title,columns] = definitions[type];
  const doc = ['sales','purchases'].includes(type);
  const gst = type.startsWith('gst');
  const applicable = type === 'party-balances' ? ['to'] : ['from','to'];
  if (doc) applicable.push('group','party','product','category');
  if (gst) applicable.push('party','product');
  if (['receivables','payables','general-ledger','party-balances'].includes(type)) applicable.push('party');
  if (['inventory','stock-movements'].includes(type)) applicable.push('product');
  if (['inventory','expenses'].includes(type)) applicable.push('category');
  if (['cash-flow','general-ledger'].includes(type)) applicable.push('account');
  if (type === 'inventory') applicable.push('status');
  const query = new URLSearchParams(Object.entries(filters).filter(([key,value]) => applicable.includes(key) && value));
  const state = useRemote('/reports/' + (gst ? 'gst' : type) + '?' + query);
  const result = state.value?.value;
  const raw = result?.rows || [];
  const rows = type === 'gst-outward' ? raw.filter(row => row.supply === 'OUTWARD') : type === 'gst-net' ? gstTotals(raw) : raw;
  const fields = {
    from:['from','From','date'],to:['to','To','date'],group:['group','Group by','choice',{ options:groups }],
    party:['party','Party','lookup',{ entity:'parties' }],product:['product','Product','lookup',{ entity:'products' }],
    category:['category','Category'],account:['account','Account','lookup',{ entity:'accounts' }],
    status:['status','Stock status','choice',{ options:[['LOW','Low stock'],['OUT','Out of stock'],['OK','In stock']], empty:'All stock statuses' }],
  };
  return <div className="page">
    <PageHeading title="Reports & GST" subtitle="Review financial results, inventory valuation and GST summaries."/>
    <section className="panel">
      <div className="list-filters">
        <Field field={['type','Report','choice',{ options:Object.entries(definitions).map(([key,[label]]) => [key,label]) }]}
          value={type} onChange={value => setParams({ type:value })}/>
        {applicable.filter(key => !['from','to'].includes(key) || type !== 'inventory').map(key => <Field key={key} field={fields[key]}
          value={filters[key] || (key === 'group' ? 'date' : '')} onChange={value => setFilters(previous => ({ ...previous,[key]:value }))}/>)}
        <Button onClick={() => setFilters({})}>Reset filters</Button>
      </div>
    </section>
    {gst && <Notice message="GST summaries are accounting aids. Confirm the figures before using them in a return." tone="info"/>}
    <Notice message={state.error || (state.value?.stale ? 'Showing the last synchronized report for these filters.' : '')} tone={state.error ? 'error' : 'info'}/>
    <section className="panel print-region"><div className="spread section-title"><h2>{title}</h2><ExportActions name={title} columns={columns} rows={rows}/></div>
      {result?.truncated && <Notice message="Showing the first 5,000 rows. Narrow your filters before exporting." tone="info"/>}
      {state.loading ? <Loading/> : <Table columns={columns} rows={rows}/>}</section>
  </div>;
}
