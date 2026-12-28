"""Run packaged or source navigation offline and use local fake fixes only."""
import os,json,time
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
        headers={"X-RD01-Fix":json.dumps(dict(x=16564,y=6973,precision=6,age=50,stamp=int(time.monotonic()*1000)))} if req.headers.get("x-rd01-position")=="1" else {}
        return route.fulfill(headers=headers,json=dict(schema=1,simulation=False,mode=dict(value='under_way',source='default'),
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
    from planner_checks import install_tracker,pinch_and_layout
    install_tracker(p)
    p.goto('http://localhost/station')
    # Dictation may search. Only the fixed grammar can confirm.
    def hear(t): p.evaluate('t=>hear(t)',t)
    def address(t): p.evaluate("t=>rd01Voice({type:'address',text:t,sure:1})",t)
    def prompt(t):
        p.wait_for_function("t=>document.querySelector('#nx-result').textContent.includes(t)",arg=t,timeout=25000)
    def shot(key):
        if 'NAV_SHOTS' in os.environ:p.screenshot(path=str(Path(os.environ['NAV_SHOTS'])/(key+'.png')))
    p.wait_for_function("document.documentElement.dataset.cockpitReady==='ready'")
    address('navigate to one two three main street')
    assert p.is_hidden('#flight-nav')
    address('droid navigate to one two three main street')
    prompt('El Segundo')
    assert p.is_visible('#nx-matches')
    hear('repeat')
    hear('one')
    prompt('Preview only')
    shot('no-position')
    hear('preview from riverside')
    p.wait_for_selector('#nx-drawer',state='hidden')
    assert 'PREVIEW' in p.inner_text('#nx-mode')
    hear('droid cancel route')
    hear('droid back to bridge')
    p.wait_for_selector('#p-bridge')
    print('PASS Bridge → spoken ambiguity, choice, preview only, end and return')
    hear('droid enter destination')
    prompt('Say the address')
    address('one world way los angeles')
    prompt('Multiple map points')
    assert p.is_hidden('#nx-confirm')
    address('999999 north spring street los angeles')
    prompt('No offline match')
    hear('correction')
    prompt('house number')
    for phrase in ['two hundred','north spring street','los angeles','nine zero zero one two']:address(phrase)
    prompt('90012')
    hear('cancel')
    assert p.is_hidden('#nx-drawer')
    p.click('#nx-open')
    shot('destinations')
    assert p.is_hidden('#mini')
    p.fill('#nx-search','123 Main St')
    p.wait_for_selector('#nx-matches button')
    shot('addresses')
    p.set_viewport_size(dict(width=1108,height=392))
    p.click('#nx-matches button:has-text("Vista")')
    prompt('Vista')
    p.focus('#nx-search')
    for sel in ['#nx-search','#nx-result','#nx-clear','#nx-confirm','#nx-back']:
        rect=p.locator(sel).bounding_box()
        assert rect and 0<=rect['y']<rect['y']+rect['height']<=392,(sel,rect)
    shot('compact')
    before=frames
    if os.environ.get('NAV_SOAK'):
        for i in range(12):
            p.fill('#nx-search','200 North Spring Street Los Angeles')
            p.wait_for_selector('#nx-matches button')
            p.wait_for_timeout(5000)
            assert p.is_visible('#nx-search')
        assert frames>before
        print('PASS 60s resized viewport with search focus and camera updates',frames-before)
    p.fill('#nx-search','123 Main St')
    hear('confirm')
    assert p.is_hidden('#nx-confirm')
    p.click('#nx-cancel')
    p.set_viewport_size(dict(width=1108,height=727))
    p.click('#nx-options')
    p.click('#nx-source')
    p.wait_for_function("document.querySelector('#nx-source').textContent.includes('±6 m')")
    p.click('#nx-back')
    p.wait_for_selector('.nx-ship')
    print('PASS duplicate points, correction, guided entry, compact controls and receiver')
    p.mouse.move(600,350);p.mouse.down();p.mouse.move(480,350,steps=5);p.mouse.up()
    p.wait_for_timeout(1600)
    assert p.is_hidden('.nx-ship')
    p.click('#nx-orient')
    p.wait_for_selector('.nx-ship')
    hear('droid back to bridge')
    p.wait_for_selector('#p-bridge')
    address('droid navigate to two hundred north spring street los angeles')
    prompt('Say confirm')
    shot('confirm')
    address('confirm')
    assert p.is_visible('#nx-drawer')
    # Re-enter to replace any extraneous dictation.
    address('droid navigate to two hundred north spring street los angeles')
    prompt('Say confirm')
    hear('confirm')
    p.wait_for_selector('#nx-drawer',state='hidden')
    p.wait_for_function("document.querySelector('#nx-mode').textContent.includes('ESTIMATE')")
    p.wait_for_timeout(500)
    shot('active')
    hear('droid cancel route')
    hear('droid back to bridge')
    p.wait_for_selector('#p-bridge')
    assert not errors and not writes,(errors,writes)
    print('PASS pan, recenter, route with fresh fix, cancel and return to Bridge without taps or hardware writes')
    p.reload()
    p.wait_for_function("document.documentElement.dataset.cockpitReady==='ready'")
    pinch_and_layout(p,shot)
    assert not errors and not writes,(errors,writes)
    b.close()
