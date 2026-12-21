"""Test local depuis la racine du dépôt, sans compte ni document personnel."""
import http.server, os, threading
from playwright.sync_api import sync_playwright
import fitz

server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/fusion-pdf.html'
source = fitz.open()
for i, (width, height, angle) in enumerate([(600,800,0),(800,600,0),(600,800,90),(600,800,-90),(600,800,450),(600,800,0)]):
    sheet = source.new_page(width=width,height=height)
    sheet.insert_text((40,60),f'Plan fictif {i+1}',fontsize=20)
    source.xref_set_key(sheet.xref,'Rotate',str(angle))
    if i==5:
        stream=sheet.get_contents()[-1]
        source.update_stream(stream,source.xref_stream(stream)+b'\n1 0 0 1 100 100 cm\n')
    if i==1:
        sheet.insert_link({'kind':fitz.LINK_GOTO,'from':fitz.Rect(10,10,20,20),'page':0})
source.set_toc([[1,'Étage',1],[2,'Détail',3]])
image = fitz.Pixmap(fitz.csRGB,2400,800,bytes([220,10,10])*1920000,False)
image.set_rect(fitz.IRect(0,0,800,400),(0,0,255))

with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'))
    page = browser.new_page(viewport={'width':1440,'height':900})
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror',lambda error: errors.append(str(error)))
    page.goto(url)
    el = page.locator
    el('#files:enabled').set_input_files(dict(name='Plans.pdf',mimeType='application/pdf',buffer=source.tobytes()))
    el('#preview:visible').wait_for()
    el('#outlines').click()
    page.once('dialog',lambda d:d.accept('Mon repère'))
    el('#panel button').first.click()
    el('#tiles').click()
    el('#all').click()
    assert "1 annotation (Link)" in el('#warnings').inner_text()
    def export():
        with page.expect_download() as event:
            el('#save').click()
        return fitz.open(event.value.path(),filetype='pdf')
    def import_png():
        el('#sign').click()
        el('#png').set_input_files(dict(name='test.png',mimeType='image/png',buffer=image.tobytes('png')))
        page.wait_for_function("()=>document.querySelector('#ink').getContext('2d').getImageData(450,150,1,1).data[3]>0")
    def place(remember, multiple=True, advance=False, x=.3, y=.6):
        import_png()
        assert not el('#multiple').is_checked()
        if multiple: el('#multiple').check()
        if remember: el('#remember').check()
        el('#place').click()
        el('#sheet.placing').wait_for()
        if advance: el('#next').click()
        el('#preview:visible').wait_for()
        r = el('#preview').bounding_box()
        page.mouse.click(r['x']+r['width']*x,r['y']+r['height']*y)
        el('#stamp').wait_for()
    place(False,False,True,.7,.9)
    preview=el('#preview').bounding_box()
    top=(el('#stamp').bounding_box()['y']-preview['y'])/preview['height']
    with export() as pdf:
        assert [len(p.get_images()) for p in pdf]==[0,1,0,0,0,0]
        assert abs(pdf[1].get_image_info()[0]['bbox'][1]/600-top)<.01
    dialogs=[]
    def reject(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss()
    page.once('dialog',reject)
    import_png()
    el('#place').click()
    el('#preview').click()
    assert dialogs==['Remplacer la signature déjà placée sur cette page ?']
    el('#undo').click()
    el('#prev').click()
    el('#uncheck').click()
    place(False,False,x=.7,y=.86)
    with export() as pdf:
        before=fitz.Rect(pdf[0].get_image_info()[0]['bbox'])
    el('#right').click()
    el('#stamp').wait_for()
    with export() as pdf:
        after=fitz.Rect(pdf[0].get_image_info()[0]['bbox'])
        assert pdf[0].rotation==90 and abs(after.height-144)<1
        assert abs(before.tl+before.br-after.tl-after.br)<4,(before,after)
    el('#undo').click()
    el('#undo').click()
    el('#next').click()
    el('#next').click()
    el('#right').click()
    place(False,False)
    with export() as pdf:
        assert pdf[2].rotation==180
        assert pdf[2].get_pixmap().pixel(188,488)==(0,0,255)
    el('#undo').click()
    el('#undo').click()
    el('#prev').click()
    el('#prev').click()
    el('#all').click()
    place(False)
    el('#undo').click()
    assert not el('#stamp').is_visible()
    place(False)
    page.evaluate("window.dispatchEvent(new Event('erap-close'))")
    assert not el('#stamp').is_visible()
    assert not page.evaluate("JSON.stringify(sessionStorage).includes('data:image')")
    place(True)
    page.reload()
    el('#stamp').wait_for()
    page.set_viewport_size({'width':2600,'height':1800})
    page.wait_for_function("()=>document.querySelector('#preview').height>1400")
    page.set_viewport_size({'width':1440,'height':900})
    for index in (3,4):
        el('.select').nth(index).click()
        el('#stamp').wait_for()
        # Le titre en haut à gauche passe en bas à gauche (-90°) ou en haut à droite (450°).
        assert el('#preview').evaluate('''(c, left)=>{
          const w=Math.floor(c.width/2),h=Math.floor(c.height/2);
          const data=c.getContext('2d').getImageData(left?0:w,left?h:0,w,h).data;
          return c.width>c.height && data.some((v,i)=>i%4===0 && v<100);
        }''',index==3)
        canvas=el('#preview').bounding_box()
        stamp=el('#stamp').bounding_box()
        for axis,size,target in [('x','width',.3),('y','height',.6)]:
            assert abs((stamp[axis]-canvas[axis])/canvas[size]-target)<.01
    el('.select').first.click()
    el('#stamp').wait_for()
    with page.expect_download() as event:
        el('#save').click()
    with fitz.open(event.value.path(),filetype='pdf') as pdf:
        assert len(pdf)==6
        assert [p.rotation for p in pdf]==[0,0,90,270,90,0]
        assert [2,'Détail',3] in pdf.get_toc()
        toc = [(title,n) for _,title,n in pdf.get_toc()]
        assert all(pair in toc for pair in [('Étage',1),('Détail',3),('Mon repère',1)]),toc
        for p in pdf:
            pix=p.get_pixmap()
            x,y=int(.3*pix.width),int(.6*pix.height)
            assert len(p.get_images())==1
            assert p.get_images()[0][2]>=2000
            box=fitz.Rect(p.get_image_info()[0]['bbox'])*p.rotation_matrix
            assert abs(box.width-144)<1,(p.number,box)
            assert abs(box.x0-x)<2 and abs(box.y0-y)<2,(p.number,box)
            assert pix.pixel(x+8,y+8)==(0,0,255),(p.number,pix.pixel(x+8,y+8))
            assert pix.pixel(x+95,y+8)[0]>190
            assert pix.pixel(x-8,y)==(255,255,255)
    el('#outlines').click()
    el('#panel input').first.uncheck()
    with page.expect_download() as event:
        el('#save').click()
    with fitz.open(event.value.path(),filetype='pdf') as pdf:
        assert [t for _,t,_ in pdf.get_toc()]==['Plans','Mon repère']
    el('#tiles').click()
    for selector in ['#stamp img','#resize']:
        box=el(selector).bounding_box()
        x,y=box['x']+box['width']/2,box['y']+box['height']/2
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+24,y+10,steps=5)
        page.mouse.up()
        after=el('#stamp img').bounding_box()
        if selector=='#resize': assert after['width']>box['width']
        else: assert after['x']>box['x']+15
    el('#sign').click()
    el('#forget').click()
    el('#forget').wait_for(state='hidden')
    el('#blank').click()
    box=el('#ink').bounding_box()
    page.mouse.move(box['x']+10,box['y']+10)
    page.mouse.down()
    page.mouse.move(box['x']+250,box['y']+80,steps=12)
    page.mouse.up()
    el('#dated').check()
    el('#signer').fill('Test fictif')
    el('#place').click()
    page.once('dialog',lambda d:d.accept())
    el('#preview').click()
    el('#stamp').wait_for()
    assert not errors,errors
    print('PASS signature, export portrait, paysage, rotation 90°, signets, déplacement, taille, tracé, annulation et brouillon')
    browser.close()
server.shutdown()
