import os,threading,http.server,fitz
from playwright.sync_api import sync_playwright
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as w:
 engine=os.getenv('ENGINE','chromium')
 b=getattr(w,engine).launch(**(dict(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium')) if engine=='chromium' else {}))
 p=b.new_page()
 p.set_default_timeout(12000)
 p.goto(f'http://127.0.0.1:{s.server_port}/fusion-pdf.html')
 L=p.locator
 d=fitz.open()
 for name in ['A','B','C']:
  d.new_page().insert_text((50,50),name)
 L('#files:enabled').set_input_files(dict(name='test.pdf',mimeType='application/pdf',buffer=d.tobytes()))
 L('#save:enabled').wait_for()
 L('[aria-label="Retirer la page 2"]').click()
 L('[aria-label="Monter la page 2"]').click()
 L('#right').click()
 L('#filename').fill('Factures MD')
 assert 'sauvegardé' in L('#draft').inner_text(),L('#draft').inner_text()
 p.reload()
 L('#save:enabled').wait_for()
 with p.expect_download() as ev:L('#save').click()
 assert ev.value.suggested_filename=='Factures MD.pdf'
 with fitz.open(ev.value.path(),filetype='pdf') as pdf:
  assert [(a.get_text().strip(),a.rotation) for a in pdf]==[('C',90),('A',0)]
 L('#clear').click()
 p.reload()
 L('#files:enabled').wait_for(state='attached')
 assert L('#save').is_disabled()
 print('PASS',engine,'actualisation, ordre, retrait, rotation, nom, export et effacement')
 b.close()
s.shutdown()
