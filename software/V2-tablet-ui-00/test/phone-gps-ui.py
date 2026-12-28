"""Exercise Maps from the signed APK without a Pi, a phone or any real geographic data."""
import os
from urllib.parse import urlsplit
from zipfile import ZipFile
from mimetypes import guess_type
from playwright.sync_api import sync_playwright
apk=ZipFile(os.environ['TEST_APK'])
errors=[]
def serve(route):
    r=route.request
    url=urlsplit(r.url)
    if url.hostname!='localhost' or r.method!='GET' or r.headers.get('x-rd01-position'):
        errors.append('Unexpected outbound request')
        return route.abort()
    if url.path=='/api/info':return route.fulfill(json=dict(read_only=True,simulation=False))
    if url.path.startswith('/api/'):return route.fulfill(status=503)
    name='index.html' if url.path=='/station' else url.path[1:]
    if 'assets/copilot/'+name not in apk.namelist():return route.abort()
    route.fulfill(body=apk.read('assets/copilot/'+name),content_type=guess_type(name)[0] or 'application/octet-stream')
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport=dict(width=1108,height=727))
    page.set_default_timeout(15000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.add_init_script("""window.phone={enabled:false};
      window.gpsDemand=[];window.spoken=[];window.receipts=[];window.recordCalls=[];
      window.RD01PhoneGps={record:on=>{recordCalls.push(on);phone.recording=on;},
        pending:()=>JSON.stringify(window.batch||[]),acknowledge:id=>{receipts.push(id);batch=[];},
        navigating:(on,drive)=>gpsDemand.push(!on?0:drive?1000:2000),read:()=>JSON.stringify(phone),choose:()=>window.phone={enabled:true,state:'Waiting for GPS'}};
      window.RD01Location={read:()=>JSON.stringify({enabled:false,state:'Off'}),saved:()=>'{}'};
      window.RD01Documents={softwareScreen:()=>true};
      window.RD01Voice={listen(){},state:()=> 'listening',hold(){},say(s){spoken.push(s)}};
      window.command=(text,type='heard')=>rd01Voice({text,type,sure:1});""")
    page.goto('http://localhost/station')
    page.wait_for_function("document.documentElement.dataset.cockpitReady==='ready'")
    page.click('#maps-tab')
    page.click('#nx-phone')
    page.wait_for_function("document.querySelector('#nx-phone').textContent.includes('Waiting for GPS')")
    def receive():
        page.evaluate("window.phone={enabled:true,fix:{x:16564,y:6973,precision:9,age:400,stamp:12000,speed:12,course:72}}")
        page.wait_for_selector('.nx-ship')
        page.wait_for_selector('#nx-phone.ready')
        assert '±9 m' in page.inner_text('#nx-phone')
        assert page.inner_text('#nx-speed')=='27' and page.inner_text('#nx-track')=='72°'
    receive()
    for w,h in [(1108,727),(1524,1000),(960,600)]:
        page.set_viewport_size(dict(width=w,height=h))
        page.wait_for_timeout(300)
        phone=page.locator('#nx-phone').bounding_box()
        cue=page.locator('#nx-next').bounding_box()
        assert phone['x']>cue['x']+cue['width'] and phone['height']>=43,(phone,cue)
    page.evaluate("window.phone={enabled:true,state:'Reconnecting'}")
    page.wait_for_selector('.nx-ship',state='hidden')
    assert 'Reconnecting' in page.inner_text('#nx-phone')
    assert page.inner_text('#nx-speed')=='—' and page.inner_text('#nx-track')=='—'
    receive()
    page.click('#nx-exit')
    page.wait_for_selector('#p-bridge')
    assert page.evaluate('gpsDemand')==[2000,0]
    page.click('#maps-tab')
    page.wait_for_selector('.nx-ship')
    page.evaluate("command('droid navigate to two hundred north spring street los angeles','address')")
    page.wait_for_function("document.querySelector('#nx-result').textContent.includes('Say confirm')")
    page.evaluate("command('confirm')")
    page.wait_for_function("document.querySelector('#nx-mode').textContent.includes('ESTIMATE')")
    # Move several blocks east of the planned westbound drive. A single
    # sample must not rewrite the route. Then simulate a loss and recover.
    page.evaluate("phone.fix={...phone.fix,x:17264,y:7200,stamp:14000}")
    page.wait_for_function("document.querySelector('#nx-mode').textContent==='OFF ROUTE'")
    page.evaluate("phone.fix.age=9000")
    page.wait_for_function("document.querySelector('#nx-mode').textContent==='LOCATION LOST'")
    assert not page.evaluate("spoken.includes('Route updated.')")
    page.click('#nx-exit')
    page.wait_for_selector('#p-bridge')
    for i in range(6):
        page.evaluate("i=>{phone.fix.age=0;phone.fix.stamp=18000+i*1500}",i)
        page.wait_for_timeout(1270)
    assert page.evaluate("spoken.filter(t=>t==='Route updated.').length")==1,page.evaluate('spoken')
    print('PASS missed turn, stale position, sustained departure and one reroute on Bridge')
    assert page.evaluate('gpsDemand.at(-1)')==1000
    page.evaluate("command('droid cancel route')")
    page.wait_for_function('gpsDemand.at(-1)===0')
    print('PASS active route retains GPS on Bridge and closes the reader on cancellation')
    assert not errors,errors
    print('PASS offline phone GPS, loss and recovery, three sizes, no station fix request or writes')
    assert not page.evaluate("recordCalls.length")
    page.click('#maps-tab');page.click('#nx-trips')
    page.locator('[data-desk=settings]').first.click()
    page.click('#phone-trips')
    page.wait_for_function("document.querySelector('#phone-trips').textContent==='Stop phone trips'")
    page.click('#phone-trips')
    assert page.evaluate('recordCalls')==[True,False]
    page.click('[data-page=bridge]')
    page.evaluate("""()=>{window.batch=Array.from({length:65},(_,i)=>({x:6000+Math.min(i,20)*34,y:13000,
      age:10,stamp:30000+i*4000,precision:7,speed:i<20?10:0,at:Date.now()-330000+i*4000}));
      document.dispatchEvent(new Event('visibilitychange'));}""")
    page.wait_for_function("receipts.length===1")
    page.evaluate("command('droid how was my last trip')")
    assert 'miles' in page.evaluate('spoken.at(-1)'),page.evaluate('spoken.at(-1)')
    page.evaluate("command('droid system check')")
    assert 'Waiting for the droid' in page.evaluate('spoken.at(-1)')
    page.evaluate("command('droid what about now')")
    assert 'Waiting for the droid' in page.evaluate('spoken.at(-1)')
    assert not errors,errors
    print('PASS phone recording opt-in, stop, 4 s batch and voice diagnostics without station')
    browser.close()
