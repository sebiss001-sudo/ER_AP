# Run from the project root with Python, Playwright, Pillow and PyMuPDF.
from pathlib import Path
import http.server, tempfile, threading, os
import fitz
from PIL import Image
from playwright.sync_api import sync_playwright

server = http.server.ThreadingHTTPServer(('127.0.0.1',0),http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'
with tempfile.TemporaryDirectory() as work, sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'))
    page = browser.new_page(viewport={'width':320,'height':568},is_mobile=True,has_touch=True)
    page.set_default_timeout(15000)
    loc = page.locator
    page.goto(url+'demo/')
    loc('#next:enabled').tap()
    assert loc('#preview-title').inner_text() == '2 / 4'
    loc('#prev').tap()
    assert loc('#preview-title').inner_text() == '1 / 4'
    assert page.evaluate('document.body.scrollWidth <= innerWidth')
    assert loc('.moves button').first.bounding_box()['width'] >= 44
    page.goto(url+'fusion-pdf.html')
    doc = fitz.open()
    for size in (5000,6000):
        img = Path(work)/'image.png'
        Image.new('L',(size,size),40).save(img)
        sheet = doc.new_page(width=300,height=300)
        sheet.insert_image(sheet.rect,filename=str(img))
    pdf = Path(work)/'scan.pdf'
    doc.save(pdf)
    loc('#files:enabled').set_input_files(pdf)
    page.evaluate("""()=>{const dt=new DataTransfer();dt.items.add(new File(['x'],'second.pdf'));
      document.querySelector('#drop-zone').dispatchEvent(new DragEvent('drop',{dataTransfer:dt}))}""")
    loc('#preview:not([hidden])').wait_for()
    assert page.evaluate("document.querySelector('#preview').getContext('2d').getImageData(20,20,1,1).data[0]") == 40
    loc('#next').tap()
    assert 'indisponible' in loc('#preview-caption').inner_text()
    loc('[aria-label="Monter la page 2"]').tap()
    assert 'second.pdf' in loc('#issues').inner_text()
    assert 'scan.pdf' in loc('#issues').inner_text()
    with page.expect_download() as event:
        loc('#save').tap()
    out = fitz.open(event.value.path(),filetype='pdf')
    assert len(out)==2 and [p.get_images()[0][2] for p in out]==[6000,5000]
    print('PASS navigation, mobile 320, double dépôt, scans 25 et 36 MP, export')
    browser.close()
server.shutdown()
