import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { ActionLink, Button, Field, Loading, Notice, Pager, SearchBox, Table } from '../components.jsx';
import { useRows } from '../hooks.js';

export function PageHeading({ title, subtitle, action, children }) {
  return <div className="page-head">
    <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
    <div className="actions">{children}{action && (typeof action === 'string'
      ? <ActionLink to={action} primary><Plus size={18}/> Create</ActionLink> : action)}</div>
  </div>;
}

export function Listing({ entity, columns, statuses, filters, preserve, children, empty }) {
  const [search,setSearch] = useState('');
  const [status,setStatus] = useState('');
  const [from,setFrom] = useState('');
  const [to,setTo] = useState('');
  const [page,setPage] = useState(0);
  const [debounced,setDebounced] = useState('');
  const [params] = useSearchParams();
  useEffect(() => {
    const token = setTimeout(() => { setDebounced(search); setPage(0); }, 180);
    return () => clearTimeout(token);
  }, [search]);
  const state = useRows(entity,{ search: debounced, status, from, to, page, predicate: filters, includePending: true },
    [debounced,status,from,to,page,filters,params.toString()]);
  const { rows,more } = state.value;
  return <section className="panel">
    <div className="list-filters">
      <SearchBox value={search} onChange={setSearch}/>
      {statuses && <Field field={['status','Status','choice',{ options: statuses, empty: 'All statuses' }]} value={status} onChange={value => { setStatus(value); setPage(0); }}/>}
      {preserve && <>
        <Field field={['from','From','date']} value={from} onChange={value => { setFrom(value); setPage(0); }}/>
        <Field field={['to','To','date']} value={to} onChange={value => { setTo(value); setPage(0); }}/>
      </>}
      {children}
    </div>
    <Notice message={state.error}/>
    {state.loading ? <Loading/> : <Table columns={columns} rows={rows} empty={empty}/>}
    <Pager page={page} more={more} set={setPage}/>
  </section>;
}

export function AddButton({ children, onClick }) {
  return <Button primary onClick={onClick}><Plus size={18}/>{children}</Button>;
}
