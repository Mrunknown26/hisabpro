import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Inbox, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { decimal } from '../shared/calculations.js';
import { exportCsv, exportExcel, moneyLabel, tabularPdf } from './exports.js';
import { useRows } from './hooks.js';
import { lookup } from './db.js';

export const dateLabel = value => value ? new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z')) : '—';
export const labelOf = key => key.replace(/([A-Z])/g, ' $1').replaceAll('_',' ').replace(/^./, first => first.toUpperCase());
export const asOptions = list => list.map(value => Array.isArray(value) ? value : [value, labelOf(value.toLowerCase())]);

export function Button({ children, primary, className = '', ...props }) {
  return <button type="button" className={(primary ? 'button primary ' : 'button ') + className} {...props}>{children}</button>;
}
export function ActionLink({ to, children, primary }) {
  return <Link className={'button ' + (primary ? 'primary' : '')} to={to}>{children}</Link>;
}
export function Notice({ message, tone = 'error' }) {
  if (!message) return null;
  return <div className={'notice ' + tone} role={tone === 'error' ? 'alert' : 'status'}><CircleAlert size={17}/><span>{message}</span></div>;
}
export function Empty({ children = 'No records found.' }) {
  return <div className="empty"><Inbox size={24}/><p>{children}</p></div>;
}
export function Badge({ value }) {
  if (!value) return null;
  return <span className={'badge ' + value.toLowerCase()}>{value.replaceAll('_',' ')}</span>;
}
export function Loading() {
  return <div className="loading" aria-label="Loading" role="status"><span/><span/><span/></div>;
}

export function Field({ field, value, onChange, values }) {
  const [key,label,type = 'text',settings = {}] = field;
  const fieldId = useId();
  const options = settings.options;
  const disabled = typeof settings.disabled === 'function' ? settings.disabled(values) : settings.disabled;
  const general = { id: fieldId, value: value ?? '', required: settings.required, disabled, placeholder: settings.placeholder };
  const change = event => onChange(event.target.value);
  let control;
  if (type === 'area') control = <textarea rows="3" {...general} onChange={change}/>;
  else if (type === 'check') return <label className="check"><input id={fieldId} type="checkbox" checked={Boolean(value)} disabled={disabled} onChange={event => onChange(event.target.checked)}/>{label}</label>;
  else if (type === 'choice') control = <div className="select"><select {...general} onChange={change}>
    {settings.empty && <option value="">{settings.empty}</option>}
    {options.map(([option, name]) => <option key={option} value={option}>{name}</option>)}
  </select><ChevronDown size={15}/></div>;
  else if (type === 'lookup') control = <Lookup {...general} entity={settings.entity} filter={settings.filter} onChange={onChange}/>;
  else if (type === 'file') control = <input id={fieldId} type="file" accept={settings.accept || '.pdf,.png,.jpg,.jpeg'} onChange={event => onChange(event.target.files[0])}/>;
  else control = <>
    <input {...general} type={['money','quantity','integer'].includes(type) ? 'number' : type} onChange={change}
      min={settings.min ?? (['money','quantity','integer'].includes(type) ? 0 : undefined)}
      step={{ money: '.01', quantity: '.001', integer: '1' }[type]} maxLength={settings.maxLength}
      list={settings.suggestions?.length ? fieldId + '-suggestions' : undefined}/>
    {!!settings.suggestions?.length && <datalist id={fieldId + '-suggestions'}>
      {settings.suggestions.map(option => <option key={option} value={option}/>)}
    </datalist>}
  </>;
  return <label htmlFor={fieldId} className={type === 'area' ? 'wide' : ''}>{label}{control}</label>;
}
export function Lookup({ id, entity, value, filter, onChange, required, disabled }) {
  const [search,setSearch] = useState('');
  const [debounced,setDebounced] = useState('');
  const [show,setShow] = useState(false);
  const [selected,setSelected] = useState('');
  const data = useRows(entity,{ search: debounced, predicate: filter, limit: 16 },[debounced,filter]);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 180);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    Promise.resolve(lookup(entity,value)).then(row => {
      if (active) setSelected(row?.label || '');
    });
    return () => { active = false; };
  }, [entity,value]);
  const result = data.value.rows;
  const listId = id + '-list';
  return <div className="lookup" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setShow(false); }}>
    <input id={id} value={show ? search : selected} placeholder="Search and select" autoComplete="off" role="combobox"
      aria-expanded={show} aria-controls={listId} aria-autocomplete="list" required={required && !value} disabled={disabled}
      onFocus={() => { setShow(true); setSearch(''); }} onChange={event => setSearch(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); setShow(false); }
        if (event.key === 'ArrowDown') { event.preventDefault(); document.getElementById(listId)?.querySelector('button')?.focus(); }
        if (event.key === 'Enter' && show) {
          event.preventDefault();
          if (result[0]) { onChange(result[0].id, result[0]); setShow(false); }
        }
      }}/>
    {show && <div id={listId} className="options" role="listbox">
      {!required && <button type="button" role="option" aria-selected={!value} onClick={() => { onChange(''); setShow(false); }}>Clear selection</button>}
      {result.map(row => <button key={row.id} type="button" role="option" aria-selected={value === row.id}
        onClick={() => { onChange(row.id,row); setShow(false); }}>{row.label}{row.sku && <small>{row.sku}</small>}</button>)}
      {!result.length && <span>No matching records</span>}
    </div>}
  </div>;
}

export function Fields({ fields, data, change }) {
  return <div className="fields">{fields.filter(field => !field[3]?.show || field[3].show(data)).map(field =>
    <Field key={field[0]} field={field} value={data[field[0]]} values={data} onChange={value => change(field[0], value)}/>)}</div>;
}

export function Modal({ title, children, close }) {
  const dialog = useRef(null);
  const heading = useId();
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={heading} onCancel={event => { event.preventDefault(); close(); }}>
    <div className="dialog-head"><h2 id={heading}>{title}</h2><Button aria-label="Close" onClick={close}><X size={19}/></Button></div>
    {children}
  </dialog>;
}

export function Editor({ title, fields, initial, onSubmit, close, action = 'Save', children }) {
  const [data,setData] = useState(initial);
  const [busy,setBusy] = useState(false);
  const [dirty,setDirty] = useState(false);
  const [error,setError] = useState('');
  const change = (key, value) => { setDirty(true); setData(previous => ({ ...previous, [key]: value })); };
  useUnsaved(dirty);
  function cancel() {
    if (!busy && (!dirty || window.confirm('Discard unsaved changes?'))) close();
  }
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await onSubmit(data); close(); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <Modal title={title} close={cancel}>
    <form onSubmit={save} className="editor">
      <Notice message={error}/>
      <Fields fields={fields} data={data} change={change}/>
      {children?.(data, change)}
      <div className="actions"><Button onClick={cancel} disabled={busy}>Cancel</Button><Button primary type="submit" disabled={busy}>{busy ? 'Saving…' : action}</Button></div>
    </form>
  </Modal>;
}

export function useUnsaved(dirty) {
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); };
    function intercept(event) {
      const link = event.target.closest?.('a[href]');
      if (link && link.origin === window.location.origin && !window.confirm('Discard unsaved changes?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', intercept, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', intercept, true);
    };
  }, [dirty]);
}

export function Table({ columns, rows, empty, caption }) {
  if (!rows?.length) return <Empty>{empty}</Empty>;
  return <div className="table-scroll" tabIndex="0" aria-label={caption || 'Records'}><table>
    {caption && <caption className="visually-hidden">{caption}</caption>}
    <thead><tr>{columns.map(column => <th key={column.key} scope="col" className={column.numeric ? 'numeric' : ''}>{column.label}</th>)}</tr></thead>
    <tbody>{rows.map((row,index) => <tr key={(row.id || row.key || '') + index}>
      {columns.map(column => <td key={column.key} className={column.numeric ? 'numeric' : ''}>
        {column.render ? column.render(row) : row[column.key] ?? '—'}</td>)}
    </tr>)}</tbody>
  </table></div>;
}
export const col = (key,label = labelOf(key),render) => ({ key,label,render });
export const currencyCol = (key,label = labelOf(key)) => ({ key, label, numeric: true,
  render: row => row[key] === undefined ? '—' : moneyLabel(row[key]), export: row => row[key] === undefined ? '' : decimal(row[key]) });
export const stockCol = (key,label = labelOf(key)) => ({ key,label,numeric:true,
  render: row => row[key] === undefined ? '—' : decimal(row[key],3), export: row => row[key] === undefined ? '' : decimal(row[key],3) });
export const statusCol = col('status','Status',row => <Badge value={row.status}/>);
export const dateCol = (key = 'date', label = labelOf(key)) => col(key,label,row => dateLabel(row[key]));
export function Pager({ page, more, set }) {
  if (!page && !more) return null;
  return <div className="pager"><Button aria-label="Previous page" disabled={!page} onClick={() => set(page-1)}><ChevronLeft size={17}/></Button>
    <span>Page {page+1}</span><Button aria-label="Next page" disabled={!more} onClick={() => set(page+1)}><ChevronRight size={17}/></Button></div>;
}

export function SearchBox({ value, onChange, placeholder = 'Search records' }) {
  return <label className="search"><Search size={18}/><input aria-label={placeholder} placeholder={placeholder} value={value} onChange={event => onChange(event.target.value)}/></label>;
}

export function ExportActions({ name, columns, rows }) {
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  async function pdf() {
    setError('');
    setBusy(true);
    try { (await tabularPdf(name,columns,rows)).save(name + '.pdf'); }
    catch { setError('PDF generation failed.'); }
    finally { setBusy(false); }
  }
  return <div className="exports"><div className="actions">
    <Button disabled={!rows.length} onClick={() => exportCsv(name,columns,rows)}>CSV</Button>
    <Button disabled={!rows.length} onClick={() => exportExcel(name,columns,rows)}>Excel</Button>
    <Button disabled={!rows.length || busy} onClick={pdf}>PDF</Button>
    <Button disabled={!rows.length} onClick={() => window.print()}>Print</Button>
  </div><Notice message={error}/></div>;
}

