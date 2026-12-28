"""Offline media test. Requires ffmpeg with libx264 and Playwright Chromium with AVC."""
import subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    proc=subprocess.Popen(['node',str(Path(__file__).with_name('stream-fixture.mjs')),tmp],stdout=subprocess.PIPE,text=True)
    try:
        origin=proc.stdout.readline().strip()
        assert origin.startswith('http://127.0.0.1:')
        browser=pw.chromium.launch()
        page=browser.new_page(viewport=dict(width=1524,height=1000))
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('console',lambda e:print(e.text[:160]) if e.type=='error' and 'Failed to load resource' not in e.text else None)
        page.add_init_script("""window.RD01Documents={save(name,data){
            if(name.endsWith('.jpg'))window.still=atob(data).startsWith(String.fromCharCode(255,216));
            else window.log=JSON.parse(atob(data));
        }}""")
        page.goto(origin)
        text=page.inner_text
        page.locator('[data-page=vision]').click(timeout=5000)
        def expect(codec):
            page.wait_for_function("""codec=>document.querySelector('#stream-data').textContent.startsWith(codec)&&
              !document.querySelector('#live').hidden&&document.querySelector('#v-age').textContent.includes('fps')""",arg=codec,timeout=14500)
            print(text('#v-age'),text('#stream-data'),text('#stream-detail'))
        expect('JPEG')
        assert page.is_visible('#avc-tools')
        assert page.evaluate("document.querySelector('#snapshot').width===1280")
        for rate in ('4','6','2'):
            page.select_option('#avc-rate',rate)
            page.click('#avc-start',timeout=5000)
            page.wait_for_function("()=>!document.querySelector('#live').hidden && !document.querySelector('#avc-end').hidden",timeout=12000)
            if rate!='2':
                expect('H.264')
                if rate=='4':
                    page.click('#save')
                    page.wait_for_function("()=>window.still===true",timeout=3000)
                    page.click('#avc-end')
                else:
                    page.locator('[data-page=head]').click()
                    page.locator('[data-page=vision]').click()
            page.wait_for_function("()=>document.querySelector('#avc-end').hidden",timeout=7000)
            expect('JPEG')
            print('PASS',rate,'Mbps trial and JPEG recovery')
        assert not errors,errors
        assert page.evaluate("""()=>[...document.querySelectorAll('#p-vision .panel')].every(e=>e.scrollHeight<=e.clientHeight+3)""")
        page.locator('[data-page=health]').click()
        page.wait_for_function("()=>document.querySelector('#snapshot').width===448",timeout=3000)
        page.locator('[data-page=bridge]').click()
        page.wait_for_function("()=>document.querySelector('#snapshot').width===1280",timeout=3000)
        page.locator('[data-page=health]').click()
        page.click('#export')
        page.wait_for_function("()=>window.log?.stream?.length>0",timeout=3000)
        records=page.evaluate("()=>window.log.stream")
        assert any(s['codec']=='JPEG' and s['publication'] and s['intervalP90Ms']>0 for s in records),records
        assert any(s['codec']=='H.264' and s['trialMbps']==4 for s in records)
        print('PASS still JPEG from AVC canvas and stream log with matching Pi publication')
        browser.close()
    finally:
        proc.terminate()
        proc.wait(timeout=9)
