import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { migrate } from '../migrate.js';
import { createApplication } from '../index.js';
import { applyOperation } from '../operations.js';
import { syncStatus } from '../sync.js';

const browserPath = process.env.HP_TEST_BROWSER;
const databasePort = Number(process.env.HP_TEST_MYSQL_PORT);
assert(browserPath && databasePort > 1024 && databasePort !== 3306, 'Set HP_TEST_BROWSER and an isolated HP_TEST_MYSQL_PORT');
const port = 33310;
const base = 'http://127.0.0.1:' + port;
const name = 'hisabpro_test_browser_' + randomUUID().slice(0,8);
const work = path.resolve('.local-test',name);
await mkdir(path.join(work,'downloads'),{ recursive:true });
const config = { host:'127.0.0.1', port:databasePort, user:process.env.HP_TEST_MYSQL_USER || 'root',
  password:process.env.HP_TEST_MYSQL_PASSWORD, dateStrings:true, supportBigNumbers:true, bigNumberStrings:true };
const admin = await mysql.createConnection(config);
await admin.query('CREATE DATABASE ' + name + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
await admin.end();
const pool = mysql.createPool({ ...config,database:name });
let browser, socket, io;
const wait = time => new Promise(resolve => setTimeout(resolve,time));
async function until(callback,title,ms = 18000) {
  const stop = Date.now()+ms;
  let last;
  while (Date.now() < stop) {
    try { const value = await callback(); if (value) return value; }
    catch (error) { last = error; }
    await wait(120);
  }
  throw Error('Timed out: ' + title + (last ? ' · ' + last.message : ''));
}
try {
  await migrate(pool);
  const { epoch } = await syncStatus(pool);
  const seed = (entity,action,payload) => applyOperation(pool,{ entity,action,payload, id:randomUUID(),operationId:randomUUID() },epoch).then(value => value.record);
  const customer = await seed('parties','save',{ name:'Browser Customer',kind:'customer',phone:'9876543210' });
  const product = await seed('products','save',{ name:'Browser Product',sku:'BROWSER',productType:'GOODS',unit:'PCS',
    openingStock:'20',purchasePrice:'100',sellingPrice:'200',rate:'0' });
  const serverData = createApplication(pool,{ port,backup:{ root:work } });
  io = serverData.io;
  await new Promise(resolve => serverData.server.listen(port,'127.0.0.1',resolve));
  const args = ['--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--no-default-browser-check',
    '--remote-debugging-port=0','--user-data-dir=' + path.join(work,'browser'),'about:blank'];
  browser = spawn(browserPath,args,{ windowsHide:true,stdio:'ignore' });
  let error;
  browser.on('error', value => { error = value; });
  const debug = await until(async () => {
    if (error) throw error;
    const file = await readFile(path.join(work,'browser','DevToolsActivePort'),'utf8');
    return Number(file.split(/\r?\n/)[0]);
  },'browser DevTools startup');
  const targets = await fetch('http://127.0.0.1:' + debug + '/json/list').then(response => response.json());
  socket = new WebSocket(targets.find(item => item.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve,reject) => { socket.addEventListener('open',resolve,{once:true}); socket.addEventListener('error',reject,{once:true}); });
  let sequence = 0;
  const queue = new Map(), exceptions = [];
  socket.addEventListener('message',event => {
    const data = JSON.parse(event.data);
    if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
    const entry = queue.get(data.id);
    if (!entry) return;
    queue.delete(data.id);
    if (data.error) entry.reject(Error(data.error.message)); else entry.resolve(data.result);
  });
  const call = (method,params = {}) => new Promise((resolve,reject) => {
    const id = ++sequence;
    queue.set(id,{ resolve,reject });
    socket.send(JSON.stringify({ id,method,params }));
  });
  const value = async expression => {
    const result = await call('Runtime.evaluate',{ expression,returnByValue:true,awaitPromise:true,userGesture:true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || 'Browser error');
    return result.result.value;
  };
  const go = async route => { await call('Page.navigate',{ url:base+route }); };
  const heading = name => until(() => value('document.querySelector("h1")?.textContent === ' + JSON.stringify(name)),'heading ' + name);
  const click = (selector,text) => value('Array.from(document.querySelectorAll(' + JSON.stringify(selector) + ')).find(node => node.textContent.trim() === ' + JSON.stringify(text) + ')?.click()');
  const fill = (label,content) => value(`(() => {
    const label = [...document.querySelectorAll('label')].find(node => node.firstChild?.textContent.trim() === ` + JSON.stringify(label) + `);
    const input = label?.querySelector('input');
    if (!input) throw Error('Field not found');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    setter.call(input,` + JSON.stringify(content) + `);
    input.dispatchEvent(new Event('input',{ bubbles:true }));
  })()`);
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Network.enable');
  await call('Page.setDownloadBehavior',{ behavior:'allow',downloadPath:path.join(work,'downloads') });
  await go('/dashboard');
  await heading('Dashboard');
  await until(() => value('document.body.innerText.includes("Connected") && Boolean(document.querySelector(".metric"))'),'dashboard and synchronization');
  await until(() => value('Boolean(navigator.serviceWorker.controller)'),'service worker controls app');
  async function fit(route) {
    for (const width of [360,390,768,1024,1440]) {
      await call('Emulation.setDeviceMetricsOverride',{ width,height:900,deviceScaleFactor:1,mobile:false });
      await wait(100);
      assert.equal(await value('document.documentElement.scrollWidth <= innerWidth'),true,route + ' at ' + width);
    }
  }
  await fit('/dashboard');
  for (const [route,title] of [['/sales','Sales & Invoices'],['/purchases','Purchases'],['/payments','Payments'],['/accounts','Bank & Cash'],
    ['/parties','Party Khata'],['/inventory','Inventory'],['/expenses','Expenses'],['/whatsapp','WhatsApp Outbox'],
    ['/reports','Reports & GST'],['/backup','Backup & Restore']]) {
    await go(route);
    await heading(title);
    await fit(route);
  }
  await go('/parties/new');
  await until(() => value('Boolean(document.querySelector("dialog[open]"))'),'add-party dialog');
  await call('Input.dispatchKeyEvent',{ type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27 });
  await call('Input.dispatchKeyEvent',{ type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27 });
  await until(() => value('!document.querySelector("dialog[open]")'),'Escape closes unchanged form');
  await go('/parties/new');
  await until(() => value('Boolean(document.querySelector("dialog[open]"))'),'party form reopened');
  await fill('Party name','Browser form party');
  await click('dialog button','Save');
  await until(() => value('document.body.innerText.includes("Browser form party") && !document.querySelector("dialog[open]")'),'party created in UI');
  const doc = await seed('sales','post',{ partyId:customer.id, date:'2026-11-30',
    items:[{ productId:product.id,quantity:'2',price:'200',rate:'0' }] });
  await go('/sales/' + doc.id);
  await heading(doc.number);
  assert.ok((await value('document.querySelector(".invoice")?.innerText')).includes('Amount in words'));
  await call('Emulation.setEmulatedMedia',{ media:'print' });
  assert.equal(await value('getComputedStyle(document.querySelector(".drawer")).display'),'none');
  assert.equal(await value('getComputedStyle(document.querySelector(".invoice")).display'),'block');
  await call('Emulation.setEmulatedMedia',{ media:'screen' });
  await click('button','PDF');
  const pdf = await until(async () => (await readdir(path.join(work,'downloads'))).find(file => file.endsWith('.pdf')),'PDF download');
  const bytes = await readFile(path.join(work,'downloads',pdf));
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  await call('Network.emulateNetworkConditions',{ offline:true,latency:0,downloadThroughput:0,uploadThroughput:0 });
  await go('/sales/new');
  await heading('New invoice');
  await call('Page.bringToFront');
  const focus = selector => value('(() => { const input = document.querySelector(' + JSON.stringify(selector) + '); input.focus(); input.dispatchEvent(new FocusEvent("focusin",{ bubbles:true })); return Boolean(input); })()');
  await focus('.party-picker input');
  try {
    await until(() => value('Boolean([...document.querySelectorAll("[role=option]")].find(node => node.textContent.includes("Browser Customer")))'),'cached customer is searchable',6000);
  } catch (error) {
    console.error(await value('document.querySelector(".party-picker")?.outerHTML'), await value('document.querySelector(".topbar")?.innerText'));
    throw error;
  }
  await click('[role=option]','Browser Customer');
  await focus('.line-head input');
  await until(() => value('Boolean([...document.querySelectorAll("[role=option]")].find(node => node.textContent.includes("Browser Product")))'),'cached product is searchable');
  await value('[...document.querySelectorAll("[role=option]")].find(node => node.textContent.includes("Browser Product")).click()');
  await click('button','Save draft');
  await until(() => value('document.querySelector(".page h1")?.textContent.includes("Provisional")'),'offline draft saved');
  const draftPath = await value('location.pathname');
  await go(draftPath);
  await until(() => value('document.querySelector(".page h1")?.textContent.includes("Provisional")'),'offline draft survives reload');
  await call('Network.emulateNetworkConditions',{ offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1 });
  await value('document.querySelector(' + JSON.stringify('[aria-label="Synchronize now"]') + ')?.click()');
  await until(() => value('document.querySelector(".page h1")?.textContent.includes("Draft") && !document.body.innerText.includes("1 pending")'),'offline draft synchronized');
  const archive = await serverData.backup.create();
  await call('Network.emulateNetworkConditions',{ offline:true,latency:0,downloadThroughput:0,uploadThroughput:0 });
  await go('/parties/new');
  await until(() => value('Boolean(document.querySelector("dialog[open]"))'),'offline party form');
  await fill('Party name','Review after restore');
  await click('dialog button','Save');
  await until(() => value('!document.querySelector("dialog[open]") && document.body.innerText.includes("1 pending")'),'offline pending party');
  await serverData.backup.restore(archive.id,'RESTORE');
  await call('Network.emulateNetworkConditions',{ offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1 });
  await value('document.querySelector(' + JSON.stringify('[aria-label="Synchronize now"]') + ')?.click()');
  await until(() => value('document.querySelector(".status-control")?.textContent.includes("Connected")'),'reconnect after restore');
  await value('document.querySelector(".status-control").click()');
  await until(() => value('document.querySelector("dialog[open]")?.innerText.includes("REVIEW")'),'restore preserves pending operation for review');
  const [[{ count }]] = await pool.execute('SELECT COUNT(*) count FROM parties WHERE name=?',['Review after restore']);
  assert.equal(Number(count),0);
  assert.deepEqual(exceptions,[]);
  console.log('Browser QA passed: every module at five widths, keyboard dialog, print layout, PDF, offline draft replay and restore review.');
} finally {
  socket?.close();
  if (browser && !browser.killed) browser.kill();
  if (io) await new Promise(resolve => io.close(resolve));
  await pool.end();
}


