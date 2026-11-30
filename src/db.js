import Dexie from 'dexie';
export const db=new Dexie('hisabpro-v1');
db.version(1).stores({parties:'id,name',outbox:'operationId'});
export async function createParty(values){const p={...values,id:crypto.randomUUID(),operationId:crypto.randomUUID()};await db.transaction('rw',db.parties,db.outbox,async()=>{await db.parties.add({...p,pending:true});await db.outbox.add(p);});}
let running;
export function sync(){if(running)return running;running=(async()=>{for(const p of await db.outbox.toArray()){const r=await fetch('/api/parties',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});if(!r.ok)throw Error(`Sync rejected (${r.status})`);const row=await r.json();await db.transaction('rw',db.parties,db.outbox,async()=>{await db.parties.put(row);await db.outbox.delete(p.operationId);});}const r=await fetch('/api/parties');if(!r.ok)throw Error('Server unavailable');const rows=await r.json();await db.parties.bulkPut(rows);})().finally(()=>{running=null;});return running;}
