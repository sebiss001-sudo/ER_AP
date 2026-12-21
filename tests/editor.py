from playwright.sync_api import sync_playwright
import fitz, os, threading, http.server
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
with sync_playwright() as w:
 engine=os.getenv("ENGINE","chromium")
 b=getattr(w,engine).launch(**(dict(executable_path=os.getenv("CHROMIUM","/usr/bin/chromium")) if engine=="chromium" else {}))
 print(engine,b.version)
 p=b.new_page(viewport=dict(width=1220,height=860))
 p.set_default_timeout(4000)
 errors=[]
 p.on('pageerror',lambda e: errors.append(str(e)))
 p.goto(url+'demo/')
 L=p.locator
 L('#preview:visible').wait_for()
 def drag(a,b):
  x,y=a.bounding_box(),b.bounding_box()
  p.mouse.move(x['x']+x['width']/2,x['y']+x['height']/2)
  p.mouse.down()
  p.mouse.move(y['x']+y['width']/2,y['y']+y['height']/2,steps=15)
  p.mouse.up()
 def save():
  with p.expect_download() as ev:L('#save').click()
  with fitz.open(ev.value.path(),filetype='pdf') as pdf:
   return [(a.get_text().splitlines()[1],a.rotation) for a in pdf]
 width=L('.rail').bounding_box()['width']
 drag(L('#split'),L('#preview'))
 assert L('.rail').bounding_box()['width']>width+100
 L('#split').dblclick()
 L('.select').nth(1).click()
 assert L('#preview-title').inner_text()=='2 / 4'
 L('#grid').click()
 assert not L('.paper').is_visible()
 drag(L('.select').first,L('.select').nth(2))
 assert 'Repas' in L('.label').nth(1).inner_text()
 for i in [0,2]:L('.mark').nth(i).check()
 L('#right').click()
 L('#batch').click()
 assert L('.label').count()==2
 L('#undo').click()
 assert save()==[('Hôtel',90),('Déjeuner',0),('Train',90),('Souper',0)]
 drag(L('.select').nth(2),L('.select').nth(3))
 assert save()==[('Déjeuner',0),('Souper',0),('Hôtel',90),('Train',90)]
 L('#uncheck').click()
 L('#grid').click()
 L('#full').click()
 L('#plus').click()
 assert L('#fit').inner_text()=='125 %'
 p.keyboard.press('Escape')
 assert not L('body').get_attribute('class')
 p.goto(url+'fusion-pdf.html')
 d=fitz.open()
 a=d.new_page()
 a.insert_text((40,40),'test')
 a.set_rotation(90)
 item=dict(name='A.pdf',mimeType='application/pdf',buffer=d.tobytes())
 L('#files:enabled').set_input_files([item,item])
 L('#save:enabled').wait_for()
 assert 'identique' in L('#issues').inner_text()
 L('#right').click()
 with p.expect_download() as ev:L('#save').click()
 with fitz.open(ev.value.path(),filetype='pdf') as pdf:assert [a.rotation for a in pdf]==[180,90]
 assert not errors,errors
 print('PASS séparateur, sélection, grille, glisser simple et multiple, annulation, rotation, zoom, doublons, export')
 b.close()
server.shutdown()
