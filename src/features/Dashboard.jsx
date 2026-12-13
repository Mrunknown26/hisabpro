import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Boxes, CalendarDays, CircleDollarSign, Clock3, FileText, Landmark, PackageOpen, Plus, Receipt, TrendingUp, Users, Wallet } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { businessDate } from '../../shared/calculations.js';
import { ActionLink, Badge, col, currencyCol, dateCol, Empty, Field, Loading, Notice, stockCol, Table } from '../components.jsx';
import { moneyLabel } from '../exports.js';
import { useRemote } from '../hooks.js';
import { PageHeading } from './common.jsx';

const presets = [['today','Today'],['week','This week'],['month','This month'],['quarter','This quarter'],['fy','This financial year'],['custom','Custom range']];
const metrics = [
  ['totalSales','Total sales',TrendingUp,'violet'],['totalPurchases','Total purchases',PackageOpen,'blue'],
  ['operatingExpenses','Operating expenses',Receipt,'orange'],['grossProfit','Est. gross profit',TrendingUp,'green'],
  ['receivables','Outstanding receivables',ArrowDownLeft,'green'],['payables','Outstanding payables',ArrowUpRight,'orange'],
  ['bank','Bank balance',Landmark,'blue'],['cash','Cash balance',Wallet,'violet'],
  ['received','Payments received',CircleDollarSign,'green'],['paid','Payments made',CircleDollarSign,'orange'],
  ['inventoryValue','Inventory valuation',Boxes,'blue'],['netProfit','Est. net operating profit',TrendingUp,'green'],
];
const actions = [
  ['/sales/new','Create invoice',FileText],['/purchases/new','Add purchase',PackageOpen],['/payments/new?direction=IN','Receive payment',ArrowDownLeft],
  ['/payments/new?direction=OUT','Make payment',ArrowUpRight],['/expenses/new','Add expense',Receipt],['/parties/new','Add party',Users],['/inventory/new','Add product',Boxes],
];
const rupee = new Intl.NumberFormat('en-IN',{ style:'currency', currency:'INR', maximumFractionDigits:0 });
const dateString = date => date.toISOString().slice(0,10);
function range(period,customStart,customEnd) {
  const today = businessDate();
  const year = Number(today.slice(0,4));
  const month = Number(today.slice(5,7));
  if (period === 'today') return [today,today];
  if (period === 'custom') return [customStart,customEnd];
  if (period === 'month') return [today.slice(0,7) + '-01',today];
  if (period === 'fy') return [(month < 4 ? year-1 : year) + '-04-01',today];
  if (period === 'quarter') return [year + '-' + String(Math.floor((month-1)/3)*3+1).padStart(2,'0') + '-01',today];
  const monday = new Date(today + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7);
  return [dateString(monday),today];
}

function Chart({ data, type = 'bar', series, x, empty }) {
  if (!data?.length) return <Empty>{empty}</Empty>;
  const Wrapper = type === 'area' ? AreaChart : BarChart;
  return <div className="chart">
    <ResponsiveContainer minWidth={0} width="100%" height={240}>
      <Wrapper data={data} margin={{ top:8,right:12,bottom:0,left:1 }}>
        <CartesianGrid strokeDasharray="3 5" vertical={false} stroke="#e5eaf2"/>
        <XAxis dataKey={x} tickLine={false} axisLine={false} minTickGap={16} tick={{ fontSize:12, fill:'#5d6a80' }}/>
        <YAxis width={72} tickFormatter={value => rupee.format(value)} tickLine={false} axisLine={false} tick={{ fontSize:11, fill:'#5d6a80' }}/>
        <Tooltip formatter={(value,name) => [rupee.format(value),name]}/>
        {series.map(([key,label,color]) => type === 'area'
          ? <Area key={key} type="monotone" dataKey={key} name={label} stroke={color} fill={color} fillOpacity={.15} strokeWidth={2} />
          : <Bar key={key} dataKey={key} name={label} fill={color} radius={[5,5,0,0]} maxBarSize={28}/>)}
      </Wrapper>
    </ResponsiveContainer>
  </div>;
}

export default function Dashboard() {
  const [period,setPeriod] = useState('fy');
  const [start,setStart] = useState('');
  const [end,setEnd] = useState('');
  const [from,to] = range(period,start,end);
  const state = useRemote('/dashboard?' + new URLSearchParams(Object.fromEntries(Object.entries({ from,to }).filter(([,value]) => value))));
  const info = state.value?.value;
  const trend = info?.trend.map(row => ({ ...row, sales:Number(row.sales)/100, purchases:Number(row.purchases)/100 }));
  const spending = info?.spending.map(row => ({ ...row, expense:Number(row.expense)/100 }));
  const cashFlow = Object.values((info?.cashFlow || []).reduce((result,item) => {
    const day = result[item.date] ?? { date:item.date, inflow:0, outflow:0 };
    day.inflow += Number(item.inflow)/100;
    day.outflow += Number(item.outflow)/100;
    result[item.date] = day;
    return result;
  },{}));
  const net = info && [{ title:'Receivables', amount:Number(info.receivables)/100 },{ title:'Payables', amount:Number(info.payables)/100 }];
  const recentCols = [col('label','Document',row => <Link to={'/' + (row.kind === 'transfers' ? 'accounts' : row.kind + '/' + row.id)}>{row.label}</Link>),
    dateCol(),currencyCol('amount'),col('status','Status',row => <Badge value={row.status}/>)];
  return <div className="page dashboard">
    <PageHeading title="Dashboard" subtitle="Financial activity, balances and stock at a glance."
      action={<ActionLink to="/sales/new" primary><Plus size={18}/> Create invoice</ActionLink>}/>
    <div className="toolbar">
      <div className="range-label"><CalendarDays size={17}/> Reporting period</div>
      <Field field={['period','Period','choice',{ options:presets }]} value={period} onChange={setPeriod}/>
      {period === 'custom' && <><Field field={['start','From','date']} value={start} onChange={setStart}/><Field field={['end','To','date']} value={end} onChange={setEnd}/></>}
    </div>
    <Notice message={state.error || (state.value?.stale ? 'Showing the last synchronized dashboard for this period.' : '')} tone={state.error ? 'error' : 'info'}/>
    {state.loading && <Loading/>}
    {info && <div className="metrics">{metrics.map(([key,label,Icon,tone]) => <article className="metric" key={key}>
      <div className={'metric-icon ' + tone}><Icon size={20}/></div><div><span>{label}</span>
        <strong className={BigInt(info[key] || 0) < 0n ? 'negative' : ''}>{moneyLabel(info[key])}</strong></div></article>)}</div>}
    <section className="quick panel"><h2>Quick actions</h2><div className="quick-actions">{actions.map(([url,label,Icon]) =>
      <ActionLink key={url} to={url}><Icon size={16}/>{label}</ActionLink>)}</div></section>
    {info && <>
      <div className="dashboard-grid">
        <section className="panel"><div className="spread section-title"><h2>Sales vs purchases</h2><div className="legend"><span className="sales">Sales</span><span className="purchase">Purchases</span></div></div>
          <Chart x="month" data={trend} series={ [['sales','Sales','#5663d9'],['purchases','Purchases','#a4b7ef']] } empty="Sales and purchases will appear after posting."/></section>
        <section className="panel"><div className="spread section-title"><h2>Inventory alerts</h2><Link to="/inventory">View inventory</Link></div>
          <Table columns={[col('product','Product',row => <Link to={'/inventory/' + row.id}>{row.product}</Link>),stockCol('stock','Stock'),
            col('stockStatus','Status',row => <Badge value={row.stockStatus === 'OUT' ? 'OUT OF STOCK' : 'LOW STOCK'}/>)]} rows={info.alerts} empty="No low-stock or out-of-stock products."/></section>
      </div>
      <div className="dashboard-grid">
        <section className="panel"><div className="spread section-title"><h2>Recent transactions</h2><Link to="/reports?type=general-ledger">View ledger</Link></div>
          <Table columns={recentCols} rows={info.recent} empty="No posted transactions yet."/></section>
        <section className="panel"><div className="spread section-title"><h2>Payment due dates</h2><Link to="/sales?filter=overdue">Overdue invoices</Link></div>
          <Table columns={[col('document','Invoice',row => <Link to={'/sales/' + row.id}>{row.document}</Link>),dateCol('dueDate','Due'),currencyCol('outstanding','Outstanding')]}
            rows={info.due} empty="No outstanding invoices."/>
          <Link className="pending-link" to="/whatsapp"><Clock3 size={16}/>{info.whatsappPending} pending WhatsApp messages</Link></section>
      </div>
      <div className="dashboard-grid even">
        <section className="panel"><h2>Monthly sales trend</h2><Chart x="month" type="area" data={trend} series={ [['sales','Sales','#5663d9']] } empty="No sales in this period."/></section>
        <section className="panel"><h2>Expense breakdown</h2><Chart x="category" data={spending} series={ [['expense','Expense','#d88649']] } empty="No expenses in this period."/></section>
        <section className="panel"><h2>Receivables and payables</h2><Chart x="title" data={net} series={ [['amount','Outstanding','#6874d9']] }/></section>
        <section className="panel"><h2>Cash flow</h2><Chart x="date" type="area" data={cashFlow} series={ [['inflow','Inflow','#21a283'],['outflow','Outflow','#d88649']] } empty="No account movements in this period."/></section>
      </div>
    </>}
  </div>;
}
