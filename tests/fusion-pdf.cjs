// npm install --no-save playwright-core; npx playwright-core install chromium
// node tests/fusion-pdf.cjs (or supply CHROMIUM=/path/to/chromium)
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { PDFDocument, degrees } = require('../vendor/pdf-fusion/pdf-lib.min.js');

const root = path.resolve(__dirname, '..');
const contentTypes = { '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.wasm':'application/wasm' };
const keep = async (loc, expected) => assert.equal(await loc.isVisible(), expected);
async function file(name, widths, form) {
  const pdf = await PDFDocument.create();
  for (const w of widths) {
    const page = pdf.addPage([w, 500]);
    page.drawText(`Page fictive ${w}`, {x:20,y:420});
    if (w === 302) page.setRotation(degrees(90));
  }
  if (form) pdf.getForm().createTextField('fiction').addToPage(pdf.getPage(0), {x:20,y:350,width:120,height:30});
  return {name, mimeType:'application/pdf', buffer:Buffer.from(await pdf.save())};
}
async function scenarios(browser, base) {
  async function scenario(name, check, {touch=false, quota=false}={}) {
    if (process.env.PDF_CASE && !name.startsWith(process.env.PDF_CASE)) return;
    const page = await browser.newPage(touch ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true} : {});
    page.setDefaultTimeout(12000);
    try {
      if (quota) await page.addInitScript(()=>{Storage.prototype.setItem=()=>{throw Error('Quota');};});
      await page.goto(base+'/fusion-pdf.html');
      const input = page.locator('#files:enabled');
      await input.waitFor({state:'attached'});
      const [a,b,form] = await Promise.all([file('A.pdf',[301,302]), file('B.pdf',[401]), file('Formulaire.pdf',[450],true)]);
      await check({page,frame:page,input,a,b,form});
      console.log('PASS',name);
    } finally { await page.close(); }
  }
  await scenario('documents-glisser', async ({page,input,a,b})=>{
    await input.setInputFiles([a,b,await file('C.pdf',[501])]);
    await page.locator('#save:enabled').waitFor();
    await page.locator('#titles').click();
    const labels=page.locator('.block-label');
    const order=async()=> (await labels.allInnerTexts()).map(t=>t.match(/[ABC]\.pdf/)[0]);
    const rows=page.locator('.panel-row');
    const first=await rows.first().boundingBox(), last=await rows.last().boundingBox();
    const middle=await rows.nth(1).boundingBox();
    async function drag(from,y,indicator) {
      await page.mouse.move(from.x+25,from.y+20);
      await page.mouse.down();
      await page.mouse.move(from.x+25,y,{steps:10});
      await page.locator(indicator).waitFor();
      await page.mouse.up();
    }
    await drag(last,(first.y+first.height+middle.y)/2,'.drop-above');
    assert.deepEqual(await order(),['A.pdf','C.pdf','B.pdf']);
    await drag(middle,last.y+last.height+12,'.drop-below');
    assert.deepEqual(await order(),['A.pdf','B.pdf','C.pdf']);
    await labels.first().dragTo(labels.last());
    assert.deepEqual(await order(),['B.pdf','C.pdf','A.pdf']);
    const download=page.waitForEvent('download');
    await page.locator('#save').click();
    const pdf=await PDFDocument.load(await fs.readFile(await (await download).path()));
    assert.deepEqual(pdf.getPages().map(p=>p.getWidth()),[401,501,301,302]);
    await page.locator('#undo').click();
    assert.deepEqual(await order(),['A.pdf','B.pdf','C.pdf']);
    await page.locator('.block-grip').last().dragTo(labels.first());
    assert.deepEqual(await order(),['C.pdf','A.pdf','B.pdf']);
    await labels.nth(1).click();
    assert.equal(await page.locator('#preview-title').innerText(),'2 / 4');
  });
  await scenario('documents-tactile', async ({page,input,a,b})=>{
    await input.setInputFiles([a,b]);
    await page.locator('#save:enabled').waitFor();
    await page.locator('#titles').click();
    const grips=page.locator('.block-grip');
    const from=await grips.first().boundingBox(), to=await grips.last().boundingBox();
    const session=await page.context().newCDPSession(page);
    const touch=(type,y)=>session.send('Input.dispatchTouchEvent',{type,
      touchPoints:y===undefined ? [] : [{x:from.x+8,y}]});
    await touch('touchStart',from.y+10);
    await touch('touchMove',to.y+10);
    await touch('touchEnd');
    assert.match(await page.locator('.block-label').first().innerText(),/B.pdf/);
  },{touch:true});
  await scenario('atelier-selection', async ({page,input,b})=>{
    const plans=await file('Étage.pdf',Array.from({length:100},(_,i)=>500+i));
    await input.setInputFiles([plans,b]);
    await page.locator('#save:enabled').waitFor({timeout:60000});
    await page.locator('.select').nth(1).click();
    await page.locator('.select').nth(99).click({modifiers:['Shift']});
    assert.equal(await page.locator('.mark:checked').count(),99);
    assert.equal(await page.locator('#right').getAttribute('aria-label'),'Tourner les 99 pages cochées à droite');
    assert.equal(await page.locator('#position').getAttribute('title'),'Déplacer les 99 pages cochées');
    await page.locator('#right').click();
    const download=page.waitForEvent('download');
    await page.locator('#extract').click();
    const extracted=await PDFDocument.load(await fs.readFile(await (await download).path()));
    assert.equal(await page.evaluate(()=>document.activeElement.id),'extract');
    assert.equal(extracted.getPageCount(),99);
    assert.ok(extracted.getPages().every((p,i)=>p.getRotation().angle===90 && p.getWidth()===501+i));
    assert.equal(await page.locator('#pages li').count(),101);
    await page.locator('#all').click();
    assert.equal(await page.locator('.mark:checked').count(),101);
    await page.locator('#uncheck').click();
    await page.locator('.mark').first().check();
    await page.locator('.mark').nth(50).click({modifiers:['Shift']});
    assert.equal(await page.locator('.mark:checked').count(),51);
    await page.locator('#titles').click();
    await keep(page.locator('.rail-title'),false);
    assert.match(await page.locator('.panel-row.active').innerText(),/Étage.pdf/);
    await page.getByRole('button',{name:'Monter le bloc'}).last().click();
    assert.match(await page.locator('.panel-row').first().innerText(),/B.pdf/);
    await page.locator('#tiles').click();
    assert.match(await page.locator('.label').first().innerText(),/B.pdf/);
  });
  await scenario('01-taille-export', async ({page,frame,input,a,b,form})=>{
    const plans = await PDFDocument.create();
    const image = await plans.embedPng(await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 120;
      const ctx = c.getContext('2d'), pixels = ctx.createImageData(120,120);
      crypto.getRandomValues(new Uint8Array(pixels.data.buffer));
      ctx.putImageData(pixels,0,0);
      return c.toDataURL();
    }));
    for (let i=0;i<4;i++) plans.addPage([500+i,600]).drawImage(image);
    await input.setInputFiles([{...a,buffer:Buffer.from(await plans.save())},b]);
    async function exportSize(widths) {
      const event = page.waitForEvent('download');
      await frame.locator('#save:enabled').click();
      const bytes = await fs.readFile(await (await event).path());
      assert.deepEqual((await PDFDocument.load(bytes)).getPages().map(p=>p.getWidth()), widths);
      return bytes.length;
    }
    const grouped = await exportSize([500,501,502,503,401]);
    for (const i of [5,4,3]) await frame.getByRole('button',{name:'Monter la page '+i}).click();
    const mixed = await exportSize([500,401,501,502,503]);
    assert.ok(Math.abs(mixed/grouped-1)<=0.05, grouped+' / '+mixed);
  });
  await scenario('02-navigation', async ({page,frame,input,a,b,form})=>{
    const {PDFName,PDFString} = require('../vendor/pdf-fusion/pdf-lib.min.js');
    const nav = await PDFDocument.load(b.buffer);
    const uri = 'https://example.invalid/plan';
    nav.getPage(0).node.set(PDFName.of('Annots'),nav.context.obj([
      {Type:'Annot',Subtype:'Link',Rect:[0,0,80,20],A:{S:'URI',URI:PDFString.of(uri)}},
      {Type:'Annot',Subtype:'Link',Rect:[0,0,80,20],Dest:[nav.getPage(0).ref,'Fit']}
    ]));
    b.buffer = Buffer.from(await nav.save());
    await input.setInputFiles([b,a]);
    await frame.locator('#filename').fill('Reçus fictifs');
    const exported = page.waitForEvent('download');
    await frame.locator('#save:enabled').click();
    const output = await PDFDocument.load(await fs.readFile(await (await exported).path()));
    assert.equal(output.getTitle(),'Reçus fictifs');
    const lookup = (obj,key)=>obj.lookup(PDFName.of(key));
    const tree = lookup(output.catalog,'Outlines');
    assert.equal(lookup(tree,'Count').asNumber(),2);
    assert.equal(lookup(lookup(tree,'First'),'Title').decodeText(),'B');
    assert.equal(lookup(lookup(tree,'Last'),'Dest').get(0),output.getPage(1).ref);
    const links = output.getPage(0).node.Annots();
    assert.equal(links.size(),1);
    assert.equal(lookup(lookup(links.lookup(0),'A'),'URI').decodeText(),uri);
  });
  await scenario('14-incomplets', async ({page,input,a,b})=>{
    const {PDFName} = require('../vendor/pdf-fusion/pdf-lib.min.js');
    for (const [file,props] of [[a,{OCGs:[]}],[b,{D:{}}]]) {
      const doc = await PDFDocument.load(file.buffer);
      doc.catalog.set(PDFName.of('OCProperties'),doc.context.obj(props));
      file.buffer = Buffer.from(await doc.save());
    }
    await input.setInputFiles([a,b]);
    await page.locator('#save:enabled').click();
    await page.locator('#save:enabled').waitFor();
    assert.match(await page.locator('#issues').innerText(),/sans calques/);
    assert.equal(await page.locator('#download').isVisible(),true);
    const event = page.waitForEvent('download');
    await page.locator('#download').click();
    const output = await PDFDocument.load(await fs.readFile(await (await event).path()));
    assert.equal(output.getPageCount(),3);
  });
  await scenario('14-calques', async ({page,frame,input,a,b,form})=>{
    const {PDFName, PDFString} = require('../vendor/pdf-fusion/pdf-lib.min.js');
    const layerDoc = await PDFDocument.load(a.buffer);
    const ctx = layerDoc.context;
    const layer = ctx.register(ctx.obj({Type:'OCG',Name:PDFString.of('Structure')}));
    layerDoc.catalog.set(PDFName.of('OCProperties'),ctx.obj({OCGs:[layer],D:{OFF:[layer]}}));
    layerDoc.getPage(0).node.Resources().set(PDFName.of('Properties'),ctx.obj({Structure:layer}));
    a.buffer = Buffer.from(await layerDoc.save());
    await input.setInputFiles([b,a]);
    await frame.locator('#filename').fill('Reçus fictifs');
    const exported = page.waitForEvent('download');
    await frame.locator('#save:enabled').click();
    const output = await PDFDocument.load(await fs.readFile(await (await exported).path()));
    const props = output.catalog.lookup(PDFName.of('OCProperties'));
    assert.ok(props);
    const off = props.lookup(PDFName.of('D')).lookup(PDFName.of('OFF'));
    assert.equal(off.get(0),output.getPage(1).node.Resources().lookup(PDFName.of('Properties')).get(PDFName.of('Structure')));
  });
  await scenario('04-continuite', async ({page,input,a})=>{
    const plan = await PDFDocument.create();
    plan.addPage([500,500]).drawRectangle({x:0,y:0,width:500,height:500});
    await input.setInputFiles([{...a,buffer:Buffer.from(await plan.save())}]);
    await page.locator('#preview:visible').waitFor();
    const during = await page.evaluate(()=>new Promise(resolve=>{
      const proto = HTMLCanvasElement.prototype;
      const width = Object.getOwnPropertyDescriptor(proto,'width');
      // Observer le canevas visible quand le nouveau rendu vient d’être dimensionné.
      Object.defineProperty(proto,'width',{...width,set(value){
        width.set.call(this,value);
        if (value<=1350) return;
        Object.defineProperty(proto,'width',width);
        const visible = document.querySelector('#preview');
        resolve([visible.width,visible.getContext('2d').getImageData(50,50,1,1).data[3]]);
      }});
      document.querySelector('#plus').click();
      setTimeout(()=>resolve(null),5000);
    }));
    assert.deepEqual(during,[1350,255]);
    await page.waitForFunction(()=>document.querySelector('#preview').width>1350);
  });
  for (const touch of [false,true]) await scenario('04-zoom-'+(touch?'tactile':'bureau'), async ({page,frame,input,a})=>{
    const plan = await PDFDocument.create();
    plan.addPage([2592,3456]).drawText('2 mm', {size:5.67,x:250,y:450});
    await input.setInputFiles([{...a,buffer:Buffer.from(await plan.save())}]);
    await frame.locator('#preview:visible').waitFor();
    await frame.locator('#plus').evaluate(btn=>{for(let i=0;i<12;i++)btn.click();});
    await page.waitForFunction(()=>document.querySelector('#preview').height>2000);
    const pixels = await page.locator('#preview').evaluate(c=>c.width*c.height);
    const limit = touch ? 8000000 : 16000000;
    assert.match(await page.locator('#preview-caption').innerText(),/Résolution maximale atteinte pour cet appareil/);
    assert.ok(pixels<=limit && pixels>limit*0.95, String(pixels));
  }, {touch});
  await scenario('06-espace', async ({page,input,a,b})=>{
    // Simuler deux fichiers de 45 Mio sans allouer 90 Mio.
    await page.evaluate(()=>Object.defineProperty(File.prototype,'size',{get:()=>45*1024*1024}));
    await input.setInputFiles(b);
    await page.getByRole('button',{name:'Retirer la page 1'}).click();
    await input.setInputFiles(a);
    await input.waitFor({state:'attached'});
    assert.equal(await page.locator('#count').innerText(),'2 pages');
    await page.locator('#undo').click();
    await page.locator('#undo').click();
    assert.match(await page.locator('#pages').innerText(),/B.pdf/);
  });
  await scenario('06-historique', async ({page,frame,input,a,b,form})=>{
    await input.setInputFiles(a);
    await frame.getByRole('button',{name:'Retirer la page 1'}).click();
    await input.setInputFiles(b);
    await frame.locator('#save:enabled').waitFor();
    assert.equal(await frame.locator('#undo').isEnabled(),true);
    await frame.locator('#undo').click();
    assert.equal(await frame.locator('#count').innerText(),'1 page');
    await frame.locator('#undo').click();
    assert.equal(await frame.locator('#count').innerText(),'2 pages');
    assert.doesNotMatch(await frame.locator('#pages').innerText(),/B.pdf/);
  });
  await scenario('07-vide', async ({page,input,b})=>{
    await input.setInputFiles(b);
    await page.getByRole('button',{name:'Retirer la page 1'}).click();
    assert.equal(await page.evaluate(()=>{
      let prompted=false;
      window.prompt=()=>{prompted=true;return null;};
      document.querySelector('#position').dispatchEvent(new Event('click'));
      return prompted;
    }),false);
  });
  await scenario('07-deplacer', async ({page,frame,input,a,b,form})=>{
    await input.setInputFiles([a,b]);
    await frame.getByText('3 pages',{exact:true}).waitFor();
    await frame.getByRole('button',{name:'Monter la page 3'}).click();
    await page.locator('.mark').nth(1).check();
    await page.locator('.mark').nth(2).check();
    assert.equal(await page.locator('#position').count(),1);
    page.once('dialog', dialog=>dialog.accept('1'));
    await page.locator('#position').tap();
    assert.match(await page.locator('li').first().innerText(),/B.pdf/);
    assert.match(await page.locator('li').last().innerText(),/A.pdf/);
  }, {touch:true});
  await scenario('08-aplatir', async ({page,frame,input,a,b,form})=>{
    const filled = await PDFDocument.load(form.buffer);
    filled.getForm().getTextField('fiction').setText('Montréal');
    let question;
    page.once('dialog', async dialog=>{question=dialog.message(); await dialog.accept();});
    await input.setInputFiles([{...form,buffer:Buffer.from(await filled.save({updateFieldAppearances:false}))}]);
    await frame.locator('#files:enabled').waitFor({state:'attached'});
    assert.match(question || '',/Aplatir le formulaire/);
    const result = page.waitForEvent('download');
    await frame.locator('#save:enabled').click();
    const flat = await PDFDocument.load(await fs.readFile(await (await result).path()));
    assert.equal(flat.getForm().getFields().length,0);
    assert.ok(flat.getPage(0).node.Resources().get(require('../vendor/pdf-fusion/pdf-lib.min.js').PDFName.of('XObject')));
    const key = require('../vendor/pdf-fusion/pdf-lib.min.js').PDFName.of;
    const fields = filled.catalog.getAcroForm().dict;
    fields.set(key('XFA'),filled.context.obj([]));
    await input.setInputFiles([{...form,buffer:Buffer.from(await filled.save({updateFieldAppearances:false}))}]);
    await frame.getByText(/Formulaire.pdf.*XFA/).waitFor();
    fields.delete(key('XFA'));
    fields.set(key('SigFlags'),filled.context.obj(3));
    const sig = filled.context.obj({FT:'Sig',Type:'Annot',Subtype:'Widget',Rect:[0,0,10,10]});
    const ref = filled.context.register(sig);
    fields.lookup(key('Fields')).push(ref);
    filled.getPage(0).node.addAnnot(ref);
    page.once('dialog', dialog=>dialog.accept());
    await input.setInputFiles([{...form,buffer:Buffer.from(await filled.save({updateFieldAppearances:false}))}]);
    await input.waitFor({state:'attached'});
    assert.equal(await frame.locator('#count').innerText(),'2 pages');
    sig.set(key('V'),filled.context.obj({Type:'Sig'}));
    await input.setInputFiles([{...form,buffer:Buffer.from(await filled.save({updateFieldAppearances:false}))}]);
    await frame.getByText(/Formulaire.pdf.*signature numérique/).waitFor();
    await page.evaluate(()=>{PDFLib.PDFForm.prototype.flatten=()=>{throw Error('Test');};});
    page.once('dialog', dialog=>dialog.accept());
    await input.setInputFiles(form);
    await frame.getByText(/formulaire impossible à aplatir/).waitFor();
    assert.equal(await frame.locator('#count').innerText(),'2 pages');
  });
  await scenario('09-lecture', async ({page,frame,input,a,b,form})=>{
    const damaged = await PDFDocument.load(b.buffer);
    damaged.context.register(damaged.context.obj('RepereFictif'));
    const raw = Buffer.from(await damaged.save({useObjectStreams:false}));
    raw.write('!',raw.indexOf('/RepereFictif'));
    await input.setInputFiles([{...b,buffer:raw}]);
    await frame.locator('#files:enabled').waitFor({state:'attached'});
    assert.match(await frame.locator('#issues').innerText(),/fichier réparé/);
    assert.equal(await frame.locator('#count').innerText(),'1 page');
  });
  await scenario('10-deblocage', async ({page,frame,input,a,b,form})=>{
    await input.setInputFiles([a,b]);
    await frame.getByText('3 pages',{exact:true}).waitFor();
    await frame.getByRole('button',{name:'Monter la page 3'}).click();
    await page.evaluate(()=>{
      const list=document.querySelector('#pages');
      list.replaceChildren=()=>{delete list.replaceChildren; throw Error('Interruption fictive');};
    });
    await page.locator('#save').click();
    assert.equal(await page.locator('#save').isEnabled(),true);
    assert.match(await page.locator('#status').innerText(),/Impossible de créer/);
  });
  await scenario('11-quitter', async ({page,frame,input,a,b,form})=>{
    await input.setInputFiles([a,b]);
    await frame.getByText('3 pages',{exact:true}).waitFor();
    await frame.getByRole('button',{name:'Monter la page 3'}).click();
    const guarded = ()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
    assert.ok(await guarded());
    const received = page.waitForEvent('download');
    await page.locator('#save').click();
    assert.equal(await (await received).failure(),null);
    assert.equal(await guarded(),false);
    await page.locator('#right').click();
    assert.ok(await guarded());
  }, {quota:true});
  await scenario('13-progression', async ({page,frame,input,a,b,form})=>{
    await page.evaluate(()=>{
      window.steps=[];
      const target=document.querySelector('#status');
      new MutationObserver(()=>steps.push(target.textContent)).observe(target,{childList:true});
    });
    await input.setInputFiles([a,b]);
    await frame.getByText('3 pages',{exact:true}).waitFor();
    await frame.getByRole('button',{name:'Monter la page 3'}).click();
    assert.ok(await page.evaluate(()=>steps.some(t=>t.includes('A.pdf') && t.includes('page 1 / 2'))));
  });
  await scenario('15-memoire', async ({page,frame,input,a,b,form})=>{
    await input.setInputFiles([a,b]);
    await frame.getByText('3 pages',{exact:true}).waitFor();
    await frame.getByRole('button',{name:'Monter la page 3'}).click();
    const released = await page.evaluate(async bytes=>{
      const draft = await import('./draft.mjs');
      const doc = {bytes:new Uint8Array(bytes),digest:true};
      await draft.cache([doc]);
      return doc.bytes===null;
    }, Array.from(b.buffer));
    assert.ok(released);
    await page.locator('#files:enabled').setInputFiles(b);
    await page.getByText(/contenu identique/).waitFor();
  });
  await scenario('18-nettoyage', async ({page,frame,input,a,b,form})=>{
    const records = ()=>frame.locator('body').evaluate(()=>new Promise((resolve,reject)=>{
      const db=indexedDB.open('erap-pdf-v1');
      db.onsuccess=()=>{
        const count=db.result.transaction('files').objectStore('files').count();
        count.onsuccess=()=>{db.result.close();resolve(count.result);};
        count.onerror=()=>reject(count.error);
      };
    }));
    const initial = await records();
    await input.setInputFiles([b,a]);
    await frame.getByRole('button',{name:'Retirer la page 1'}).click();
    await frame.locator('#clear').click();
    assert.equal(await records(),initial);
  });
}
async function run() {
  const server = http.createServer(async (req,res) => {
    try {
      if (req.method !== 'GET') {res.writeHead(405).end(); return;}
      const requested = new URL(req.url, 'http://localhost').pathname;
      const filePath = path.join(root, requested === '/' ? 'index.html' : requested);
      if (!filePath.startsWith(root + path.sep)) throw Error('path');
      const body = await fs.readFile(filePath);
      res.writeHead(200, {'Content-Type':contentTypes[path.extname(filePath)] || 'application/octet-stream'}).end(body);
    } catch {res.writeHead(404).end();}
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({headless:true, ...(process.env.CHROMIUM ? {executablePath:process.env.CHROMIUM} : {}), args:['--no-sandbox']});
    await scenarios(browser,base);
    if (process.env.PDF_CASE) return;
    const page = await browser.newPage({viewport:{width:390,height:844}, acceptDownloads:true});
    page.setDefaultTimeout(8000);
    const errors = [], toolTraffic = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('request', r => {
      try { if (r.frame().url().includes('/fusion-pdf.html') || r.url().includes('/vendor/pdf-fusion/')) toolTraffic.push(r); } catch {}
    });
    await page.route('https://cdn.jsdelivr.net/**', async route => {
      if (route.request().url().includes('msal-browser')) {
        // Serve the same MSAL URL and bypass SRI only in this fictional fixture by
        // replacing the parent script tag below. No Microsoft or Graph calls.
        await route.fulfill({contentType:'text/javascript',body:'globalThis.msal={PublicClientApplication:class { handleRedirectPromise(){return Promise.resolve(null)} getActiveAccount(){if(this.read)throw Error("Compte indisponible");this.read=true;return {username:"fixture@example.invalid"}} setActiveAccount(){} }};'});
      } else if (route.request().url().includes('tailwind')) {
        await route.fulfill({contentType:'text/javascript',body:'document.head.insertAdjacentHTML("beforeend","<style>.hidden{display:none}.fixed{position:fixed}.inset-0{inset:0}.z-40{z-index:40}.z-50{z-index:50}</style>");'});
      } else await route.fulfill({status:200,body:''});
    });
    await page.route(base + '/', async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/ integrity="[^"]+"/g, '');
      await route.fulfill({response,body});
    });
    await page.goto(base + '/');
    const entry = page.getByRole('link',{name:/Combiner des PDF/});
    await entry.waitFor();
    await keep(page.locator('[data-mode-btn=personal]'),true);
    assert.equal(await page.locator('[data-mode-btn=work]').count(),0);
    await entry.click();
    for (const [width,height] of [[1855,1032],[1366,768],[390,844]]) {
      await page.setViewportSize({width,height});
      const bounds=await page.locator('#fusion-pdf-dialog').boundingBox();
      assert.equal(bounds.width,width);
      assert.equal(bounds.height,height);
    }
    const frame = page.frameLocator('#fusion-pdf-frame');
    assert.equal(await page.locator('#fusion-pdf-frame').getAttribute('data-owner'),'demo');
    const input = frame.locator('#files:enabled');
    const downloadButton = frame.getByRole('button',{name:'Enregistrer sous'});
    await frame.getByRole('heading',{name:'Combiner des PDF'}).waitFor();
    assert.equal(await downloadButton.isDisabled(),true);
    const inventory = JSON.parse(await fs.readFile(path.join(root,'vendor/pdf-fusion/versions.json'),'utf8'));
    for (const name of ['pdf-lib.min.js','pdf.min.mjs','pdf.worker.min.mjs']) {
      const bytes = await fs.readFile(path.join(root,'vendor/pdf-fusion',name));
      assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),inventory[name].sha256);
      assert.ok(inventory[name].version);
    }
    const [a,b,form] = await Promise.all([file('A.pdf',[301,302]),file('B.pdf',[401]),file('Formulaire.pdf',[450],true)]);
    assert.match(await frame.locator('#status').innerText(),/80 Mio/);
    await input.setInputFiles([a,b,form,{name:'Invalide.pdf',mimeType:'application/pdf',buffer:Buffer.from('pas un PDF')}]);
    await frame.getByText('3 pages',{exact:true}).waitFor();
    await frame.getByText(/Formulaire.pdf.*formulaires/).waitFor();
    assert.match(await frame.locator('#issues').innerText(),/Invalide.pdf/);
    const rail = frame.locator('#pages');
    assert.equal(await rail.locator('img').count(),3);
    await frame.locator('#preview:not([hidden])').waitFor();
    assert.equal(await frame.locator('body').evaluate(el => el.scrollWidth <= el.clientWidth),true);
    if (process.env.FUSION_SCREENSHOT) await page.screenshot({path:process.env.FUSION_SCREENSHOT});
    await frame.getByRole('button',{name:'Monter la page 3'}).click();
    await rail.evaluate(el => {el.scrollTop = 0;});
    const grip = await rail.locator('li').nth(1).locator('.drag-grip').boundingBox();
    const target = await rail.locator('li').nth(0).boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + 70, {steps: 12});
    await page.mouse.move(target.x + target.width / 2 + 2, target.y + 71);
    await page.mouse.up();
    assert.match(await rail.locator('li').nth(0).innerText(),/B.pdf/);
    await frame.getByRole('textbox',{name:'Nom du fichier'}).fill('Reçus fictifs');
    const downloaded = page.waitForEvent('download', {timeout:8000}).catch(() => null);
    await downloadButton.click();
    const download = await downloaded;
    assert.ok(download, await frame.locator('#status').innerText());
    assert.equal(download.suggestedFilename(),'Reçus fictifs.pdf');
    const output = await PDFDocument.load(await fs.readFile(await download.path()));
    assert.deepEqual(output.getPages().map(p=>p.getWidth()),[401,301,302]);
    assert.equal(output.getPage(2).getRotation().angle,90);

    await frame.locator('#save:enabled').waitFor();
    await frame.getByRole('button',{name:'Retirer la page 1'}).click();
    await frame.getByText('2 pages',{exact:true}).waitFor().catch(async e=>{console.error(await frame.locator('#status').innerText(),await frame.locator('#pages').innerText());throw e;});
    assert.equal(await frame.locator('#count').innerText(),'2 pages');
    assert.equal(await frame.locator('#download').isVisible(),false);
    await page.getByRole('button',{name:'Retour à l’accueil'}).click();
    await keep(page.getByRole('dialog'),false);
    await entry.click();
    assert.equal(await frame.locator('#count').innerText(),'2 pages');
    await page.reload();
    await frame.locator('#save:enabled').waitFor();
    assert.equal(await frame.locator('#count').innerText(),'2 pages');
    assert.equal(await frame.locator('#filename').inputValue(),'Reçus fictifs');
    await frame.getByRole('button',{name:'Tout retirer'}).click();
    assert.equal(await frame.locator('#count').innerText(),'0 page');
    assert.equal(await downloadButton.isDisabled(),true);
    const phone = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await phone.goto(base + '/fusion-pdf.html');
    await phone.locator('#files:enabled').setInputFiles([a,b]);
    await phone.getByText('3 pages',{exact:true}).waitFor();
    await phone.getByRole('button',{name:'Monter la page 3'}).tap();
    assert.match(await phone.locator('#pages li').nth(1).innerText(),/B.pdf/);
    assert.equal(await phone.locator('body').evaluate(el => el.scrollWidth <= el.clientWidth),true);
    await phone.close();
    assert.deepEqual(errors,[]);
    assert.ok(toolTraffic.length >= 4);
    assert.ok(toolTraffic.every(r => r.method() === 'GET' && r.url().startsWith(base + '/')));
    console.log('PASS accueil ER_AP → outil → retour; Dépenses MD uniquement (connexion simulée)');
    console.log('PASS 3 vignettes et aperçu; largeur mobile 390 px; fichiers invalide et formulaire refusés sans perdre les pages valides');
    console.log('PASS flèches, glisser-déposer, retrait et remise à zéro');
    console.log('PASS téléchargement « Reçus fictifs.pdf » lu à nouveau : 3 pages dans le bon ordre et rotation conservée');
    console.log('PASS aucun appel externe ni téléversement de l’outil PDF dans ce test');
  } finally { if (browser) await browser.close(); await new Promise(r=>server.close(r)); }
}
run().catch(e => {console.error(e);process.exitCode=1;});
