import express from 'express';
import mysql from 'mysql2/promise';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import path from 'node:path';
const app=express();
const pool=mysql.createPool({host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT||3306),database:process.env.DB_NAME,user:process.env.DB_USER,password:process.env.DB_PASSWORD,connectionLimit:5});
app.disable('x-powered-by');
app.use(express.json({limit:'64kb'}));
// Development-only loopback server. Authentication is required before VPN deployment.
app.use('/api',(req,res,next)=>{res.set('Cache-Control','no-store');if(req.method!=='GET'&&req.get('Sec-Fetch-Site')==='cross-site')return res.sendStatus(403);next();});
app.get('/api/health',async(req,res)=>{try{await pool.query('SELECT 1');res.json({database:'connected'});}catch{res.status(503).json({database:'unavailable'});}});
app.get('/api/parties',async(req,res)=>{const [rows]=await pool.query('SELECT id,name,kind,phone,gstin,version FROM parties ORDER BY name,id');res.json(rows);});
const schema=z.object({operationId:z.string().uuid(),id:z.string().uuid(),name:z.string().trim().min(1).max(160),kind:z.enum(['customer','supplier','both']),phone:z.string().max(30),gstin:z.string().max(15)}).strict();
app.post('/api/parties',async(req,res)=>{const parsed=schema.safeParse(req.body);if(!parsed.success)return res.status(400).json({error:'Invalid party details'});const p=parsed.data;const hash=createHash('sha256').update(JSON.stringify(p)).digest('hex');const c=await pool.getConnection();try{await c.beginTransaction();const result={id:p.id,name:p.name,kind:p.kind,phone:p.phone,gstin:p.gstin,version:1};await c.execute('INSERT INTO operations(id,payload_hash,result) VALUES(?,?,?)',[p.operationId,hash,JSON.stringify(result)]);await c.execute('INSERT INTO parties(id,name,kind,phone,gstin) VALUES(?,?,?,?,?)',[p.id,p.name,p.kind,p.phone,p.gstin]);await c.commit();res.status(201).json(result);}catch(e){await c.rollback();if(e.code==='ER_DUP_ENTRY'){const [rows]=await c.execute('SELECT payload_hash,result FROM operations WHERE id=?',[p.operationId]);if(rows.length&&rows[0].payload_hash===hash)return res.json(typeof rows[0].result==='string'?JSON.parse(rows[0].result):rows[0].result);return res.status(409).json({error:'Conflicting identifier'});}throw e;}finally{c.release();}});
app.use('/api',(req,res)=>res.sendStatus(404));
app.use(express.static(path.resolve('dist')));app.get(/.*/,(req,res)=>res.sendFile(path.resolve('dist/index.html')));
app.use((err,req,res,next)=>{console.error(err.code||err.message);res.status(500).json({error:'Server operation failed'});});
app.listen(Number(process.env.PORT||3000),'127.0.0.1',()=>console.log('HisabPro running on loopback'));
