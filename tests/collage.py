import base64, fitz, http.server, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
html=Path('index.html').read_text().replace('init();\n</script>', 'loadData=async()=>{};$("auth-modal").classList.add("hidden");showModeScreen();\n</script>')
html=html.replace('<head>', '<head><style>.hidden{display:none!important}</style><script>window.msal={PublicClientApplication:class{}}</script>')
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'))
 ctx=b.new_context(permissions=['clipboard-read','clipboard-write'])
 p=ctx.new_page()
 p.set_default_timeout(4000)
 errors=[]
 p.on('pageerror',lambda e: errors.append(str(e)))
 def route(r):
  if r.request.url==url:r.fulfill(body=html,content_type='text/html')
  elif r.request.url.startswith(url) and r.request.method=='GET':r.continue_()
  else:r.abort()
 p.route('**/*',route)
 p.goto(url)
 p.locator('[data-mode-btn=personal]').click()
 p.evaluate("""async()=>{
 const c=document.createElement('canvas');c.width=300;c.height=400;
 const g=c.getContext('2d');g.fillStyle='#0077dd';g.fillRect(0,0,300,400);
 g.fillStyle='white';g.fillText('FACTURE FICTIVE',10,30);
 const blob=await new Promise(f=>c.toBlob(f));
 await navigator.clipboard.write([new ClipboardItem({'image/png':blob})])
 }""")
 p.locator('#paste-receipt').focus()
 p.keyboard.press('Control+v')
 p.locator('#file-name li').first.wait_for()
 p.locator('#paste-receipt').click()
 p.locator('#file-name li').nth(1).wait_for()
 assert p.evaluate('new Set(pendingReceipts.map(x=>x.uploadId)).size')==2
 data=p.evaluate("""async()=>{const blob=await prepareReceipt(pendingReceipts[0].file);return btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))}""")
 with fitz.open(stream=base64.b64decode(data),filetype='pdf') as d:
  pix=d[0].get_pixmap()
  rgb=pix.pixel(pix.width//2,pix.height//2)
  assert len(d)==1 and rgb[2]>200 and rgb[0]<10,rgb
 p.locator('#file-name button').first.click()
 assert p.locator('#file-name li').count()==1
 p.evaluate("navigator.clipboard.writeText('test texte')")
 p.locator('#exp-note').focus()
 p.keyboard.press('Control+v')
 assert p.locator('#exp-note').input_value()=='test texte'
 p.evaluate("showModeScreen()")
 assert p.locator("[data-mode-btn=work]").count()==0
 assert not p.locator('#paste-receipt').is_visible()
 p.evaluate("""()=>{const dt=new DataTransfer();dt.items.add(new File(['x'],'image.png',{type:'image/png'}));document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt}))}""")
 assert p.evaluate('pendingReceipts.length')==1
 assert not errors,errors
 print('PASS Ctrl+V, bouton, deux captures, PDF rouvert, retrait, texte, accueil sans Travail')
 p.goto(url+'demo/')
 p.locator('#preview:visible').wait_for()
 def columns():return p.evaluate("new Set([...document.querySelectorAll('#pages li')].map(x=>x.offsetLeft)).size")
 n=columns()
 width=p.locator('#pages li').first.bounding_box()['width']
 p.locator('#split').focus()
 for _ in range(7):p.keyboard.press('ArrowRight')
 assert columns()>n and p.locator('#pages li').first.bounding_box()['width']==width
 print('PASS colonnes',n,'->',columns(),'largeur stable',width)
 b.close()
server.shutdown()
