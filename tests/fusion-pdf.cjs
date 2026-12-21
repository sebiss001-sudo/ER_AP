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
        await route.fulfill({contentType:'text/javascript',body:'globalThis.msal={PublicClientApplication:class { handleRedirectPromise(){return Promise.resolve(null)} getActiveAccount(){return {username:"fixture@example.invalid"}} setActiveAccount(){} }};'});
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
    const frame = page.frameLocator('#fusion-pdf-frame');
    const input = frame.locator('#files:enabled');
    const downloadButton = frame.getByRole('button',{name:'Enregistrer sous'});
    await frame.getByRole('heading',{name:'Combiner des PDF'}).waitFor();
    assert.equal(await downloadButton.isDisabled(),true);
    const [a,b,form] = await Promise.all([file('A.pdf',[301,302]),file('B.pdf',[401]),file('Formulaire.pdf',[450],true)]);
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
    await input.setInputFiles([{...form,buffer:Buffer.from(await filled.save({updateFieldAppearances:false}))}]);
    await frame.getByText(/Formulaire.pdf.*signature numérique/).waitFor();
    assert.equal(await frame.locator('#count').innerText(),'1 page');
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
