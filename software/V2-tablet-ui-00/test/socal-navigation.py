"""Run packaged or source navigation offline and use local fake fixes only."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from mimetypes import guess_type
from zipfile import ZipFile
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]/'public'
apk=ZipFile(os.environ['TEST_APK']) if 'TEST_APK' in os.environ else None
errors=[];writes=[];frames=0
def serve(route):
    global frames
    req=route.request
    path=urlsplit(req.url).path
    assert urlsplit(req.url).hostname=='localhost'
    if req.method!='GET':writes.append(path)
    if path=='/api/info':return route.fulfill(json=dict(read_only=True,simulation=False))
    if path=='/api/station':
        ctl=dict(state='READY',reference_valid=True,sensors_valid=True,yaw_deg=0,faults=[],hall_ready=True,
            hall_active=True,boot='1234abcd',age_ms=10,uptime_ms=70000,temperature_valid=True,temperature_c=25)
        return route.fulfill(json=dict(schema=1,simulation=False,mode=dict(value='under_way',source='default'),
            observations=[],camera=dict(fov_deg=66,frame_age_ms=30),events=[],car=dict(link='not_set_up',found=[]),
            status=dict(schema=2,read_only=True,controller=ctl,alerts=[],camera=dict(status='observing',counts={})),
            generated_mono_ms=10000))
    if path=='/api/snapshot':
        frames+=1
        return route.fulfill(body=(root/'vehicle.webp').read_bytes(),content_type='image/webp',headers={'X-RD01-Snapshot-Sequence':str(frames)})
    if path.startswith('/api/'):return route.abort()
    name='index.html' if path=='/station' else path[1:]
    data=apk.read('assets/copilot/'+name) if apk else (root/name).read_bytes()
    route.fulfill(body=data,content_type=guess_type(name)[0] or 'application/octet-stream')
with sync_playwright() as pw:
    b=pw.chromium.launch()
    p=b.new_page(viewport=dict(width=1108,height=727),device_scale_factor=1.375)
    p.set_default_timeout(19000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',serve)
    p.add_init_script("""window.RD01Location={read:()=>JSON.stringify({enabled:!!window.fix,fix:window.fix,state:'Off'}),saved:()=>'{}',enable:()=>window.asked=true};
        window.RD01Documents={softwareScreen:()=>true};
        window.RD01Voice={listen(){},state:()=> 'listening',hold(){},say(){}};
        window.hear=t=>rd01Voice({text:t,type:'heard',sure:1});""")
    p.goto('http://localhost/station')
    p.click('#maps-tab')
    p.wait_for_function("document.querySelector('#nx-world').width>320")
    assert p.evaluate("document.querySelector('#route-chart').width<=300")
    assert p.is_hidden('#nx-drawer')
    assert p.get_attribute('#flight-nav','data-renderer')=='worker'
    assert p.locator('#nx-exit').bounding_box()['height']>=48
    def shot(key):
        if 'NAV_SHOTS' in os.environ:p.screenshot(path=str(Path(os.environ['NAV_SHOTS'])/(key+'.png')))
    shot('tablet-start')
    p.wait_for_selector('#nx-locate')
    assert not p.evaluate('!!window.asked')
    p.evaluate("document.querySelector('#nx-locate').click()")
    assert not p.evaluate('!!window.asked')
    p.click('#nx-locate')
    assert p.evaluate('window.asked')
    p.click('#nx-open')
    assert not p.evaluate("document.activeElement===document.querySelector('#nx-search')")
    p.fill('#nx-search','big bear')
    p.wait_for_selector('#nx-matches button')
    shot('tablet-search')
    p.click('#nx-matches button:text-is("Big Bear Lake")')
    assert p.input_value('#nx-to')=='Big Bear Lake' and p.is_hidden('#nx-matches')
    assert not p.locator('.nx-sample').count()
    p.click('#nx-options')
    p.select_option('#nx-from','Los Angeles')
    p.click('#nx-go')
    p.wait_for_selector('#nx-drawer',state='hidden')
    assert 'PREVIEW' in p.inner_text('#nx-mode')
    p.click('#nx-three')
    assert p.get_attribute('#nx-three','aria-pressed')=='true'
    p.wait_for_timeout(700)
    shot('tablet-3d')
    assert p.eval_on_selector('#mini',"""el=>{const b=el.getBoundingClientRect();return b.width>200&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}""")
    p.click('#nx-two')
    p.click('#nx-exit')
    p.wait_for_function("document.getElementById('guide-main').textContent.includes('Big Bear Lake')")
    p.evaluate("hear('droid enter destination')")
    p.wait_for_selector('#nx-search')
    p.click('#nx-back')
    assert p.is_visible('#nx-world') and p.is_hidden('#nx-drawer')
    p.evaluate("hear('droid navigate to santa monica')")
    p.wait_for_function("document.querySelector('#nx-to').value==='Santa Monica'")
    p.click('#nx-close')
    assert p.is_visible('#p-bridge')
    assert p.is_visible('#trip-strip')
    p.click('#trip-strip')
    p.click('#nx-open')
    p.click('#nx-options')
    p.click('#nx-end')
    p.evaluate('window.fix={x:16564,y:6973,precision:6,age:10,speed:0,stamp:100}')
    p.wait_for_selector('.nx-ship')
    assert p.is_hidden('#nx-locate')
    assert p.inner_text('#nx-mode')=='LOCATION'
    p.select_option('#nx-from','gps')
    p.select_option('#nx-to','UC Riverside')
    p.click('#nx-go')
    p.wait_for_function("document.getElementById('nx-mode').textContent.includes('ESTIMATE')")
    assert p.is_hidden('.nx-limit')
    p.evaluate('window.fix=null')
    p.wait_for_function("document.getElementById('nx-mode').textContent==='LOCATION LOST'")
    assert p.is_hidden('.nx-ship')
    p.evaluate('window.fix={x:16564,y:6973,precision:6,age:10,speed:0,stamp:101}')
    p.wait_for_selector('.nx-ship')
    p.click('#nx-open')
    p.click('#nx-options')
    p.click('#nx-local')
    assert p.is_hidden('#flight-nav') and p.is_visible('#route-chart')
    p.click('[data-page=bridge]')
    # Active guidance retains the graph on Bridge for automatic rerouting.
    assert p.evaluate("document.querySelector('#nx-world').width>1")
    assert p.is_visible('#trip-strip')
    p.click('#maps-tab')
    p.wait_for_function("document.querySelector('#nx-world').width>320")
    assert p.is_hidden('#nx-drawer')
    assert not errors and not writes,(errors,writes)
    print('PASS real pack, no GPS, LA to Big Bear, view switch, camera, Bridge, position loss and return, legacy planner, no hardware commands')
    b.close()
