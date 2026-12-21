from pathlib import Path
import os, http.server, threading
from playwright.sync_api import sync_playwright
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
html=Path('index.html').read_text().replace('<head>', '<head><script>window.msal={PublicClientApplication:class{}}</script>').replace('init();\n</script>', 'loadData=async()=>{};$("auth-modal").classList.add("hidden");showModeScreen();\n</script>')
with sync_playwright() as w:
 engine=os.getenv('ENGINE','chromium')
 b=getattr(w,engine).launch(**(dict(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium')) if engine=='chromium' else {}))
 p=b.new_page(viewport=dict(width=1200,height=850))
 p.set_default_timeout(8000)
 errors=[]
 p.on('pageerror',lambda e: errors.append(str(e)))
 def route(r):
  if r.request.url==url:r.fulfill(body=html,content_type='text/html')
  elif (r.request.url.startswith(url) or r.request.url.startswith('blob:')) and r.request.method=='GET':r.continue_()
  else:r.abort()
 p.route('**/*',route)
 p.goto(url)
 L=p.locator
 assert L('[data-mode-btn]').count()==1
 if os.getenv('SHOTS'): p.screenshot(path='docs/accueil.png')
 L('#combine-pdf-link').click()
 p.frame_locator('iframe').locator('#files:enabled').wait_for(state='attached')
 L('#fusion-pdf-dialog button').click()
 L('[data-mode-btn=personal]').click()
 assert p.title()=='Dépenses MD' and p.evaluate('dataReady && CFG().file==="depenses.json"')
 assert not L('#exp-project').count()
 p.evaluate("""async()=>{
 const c=document.createElement('canvas');c.width=200;c.height=150;
 const g=c.getContext('2d');g.fillStyle='navy';g.fillText('Exemple fictif',10,30);
 const blob=await new Promise(f=>c.toBlob(f));
 const dt=new DataTransfer(); dt.items.add(new File([blob],'a.png',{type:'image/png'}));
 const event=new Event('paste',{bubbles:true,cancelable:true});
 Object.defineProperty(event,'clipboardData',{value:dt});
 document.querySelector('#paste-receipt').dispatchEvent(event);
 }""")
 assert p.evaluate("async()=> (await prepareReceipt(pendingReceipts[0].file)).slice(0,5).text()")=='%PDF-'
 L('#switch-btn').click()
 assert L('#mode-screen').is_visible() and not errors,errors
 print('PASS',engine,b.version,'accueil, retour, formulaire, collage simulé et PDF')
 b.close()
server.shutdown()
