"""Exercise the signed WebView surfaces with fake synchronous Android bridges."""
import os
from pathlib import Path
from zipfile import ZipFile
from mimetypes import guess_type
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

app=Path(__file__).resolve().parents[1]
apk=ZipFile(os.getenv('TEST_APK',app/'out/copilot.apk'))
errors=[]
mode='park'
seq=0
def serve(req):
    global seq
    path=urlsplit(req.request.url).path
    assert req.request.method=='GET'
    if not path.startswith('/api/'):
        f='index.html' if path=='/station' else path[1:]
        return req.fulfill(body=apk.read('assets/copilot/'+f),content_type=guess_type(f)[0])
    if path=='/api/info':
        return req.fulfill(json=dict(simulation=True,read_only=True))
    if path=='/api/snapshot':
        seq+=1
        return req.fulfill(body=apk.read('assets/copilot/vehicle.webp'),content_type='image/webp',
            headers={'X-RD01-Snapshot-Sequence':str(seq)})
    assert path=='/api/station'
    ctl=dict(boot='1234abcd',reference_valid=True,sensors_valid=True,state='READY',faults=[],yaw_deg=0,
        age_ms=10,uptime_ms=3000,hall_ready=True,temperature_valid=True,temperature_c=23)
    r=dict(schema=1,simulation=True,generated_mono_ms=seq*250,events=[],observations=[],camera=dict(fov_deg=66,frame_age_ms=30),
        status=dict(schema=2,read_only=True,controller=ctl,alerts=[],camera=dict(status='observing',counts={})),
        car=dict(gear='P',speed_kph=0,link='ok',age_ms=10,simulated=True,soc_verified=True,soc_pct=44,soc_age_ms=45,found=[]),
        mode=dict(value='parked',source='car'))
    if mode=='lost': r['car']['age_ms']=15000
    if mode=='fault': ctl.update(faults=['sensor-wiring'],state='HARD_FAULT')
    if mode=='move':
        r['car'].update(gear='D',speed_kph=50)
        r['mode']['value']='under_way'
    req.fulfill(json=r)
with sync_playwright() as pw:
    b=pw.chromium.launch()
    p=b.new_page(viewport=dict(width=1108,height=727))
    p.set_default_timeout(5500)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',serve)
    p.add_init_script("""window.answers=[]; window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){answers.push(s)}};
    window.RD01Location={read:()=>JSON.stringify({enabled:true,state:'GPS',source:'GPS',fix:{x:5680,y:13280,stamp:55,age:window.stale?10000:200,speed:0,precision:15}}),
      saved:()=>JSON.stringify({home:{x:5680,y:13280},work:{x:20850,y:6900}})}""")
    p.goto('http://localhost/station')
    p.click('[data-page=vehicle]');p.click('[data-v=check]')
    p.wait_for_selector('.v-done',timeout=9000)
    assert '44.0%' in p.inner_text('#v-content')
    p.click('#v-content [data-v=bridge]');p.reload();p.wait_for_timeout(850)
    assert not p.is_visible('#p-vehicle')
    p.click('[data-page=health]');p.click('#system-detail')
    assert 'Referenced' in p.inner_text('#check-list')
    p.click('#close-check')
    p.click('#maps-tab');p.click('#nx-trips')
    p.click('[data-desk=settings]');p.fill('#ev-cap','27.2');p.click('#save-ev')
    p.click('[data-desk=route]');p.select_option('#choose-place','work');p.click('#set-route')
    p.wait_for_function("document.querySelector('#route-heading').textContent.includes('11.0 mi')")
    assert '32%' in p.inner_text('#route-data')
    assert not p.is_visible('#via-plug')
    p.click('#show-charge')
    p.click('#via-plug')
    assert 'Charging time unknown' in p.inner_text('#route-data')
    p.evaluate('window.stale=true')
    p.wait_for_function("!document.querySelector('#route-heading').textContent.includes('mi')")
    assert '32%' not in p.inner_text('#route-data')
    print('PASS first start, relaunch, system detail, EV route, charging detour and stale location')
    p.click('[data-page=game]');p.click('[data-atlas=games]');p.click('#play-blockade')
    p.wait_for_selector('#game-canvas')
    mode='lost'
    p.wait_for_selector('#p-bridge')
    p.click('[data-page=game]');assert p.is_disabled('#play-blockade')
    mode='park'
    p.wait_for_selector('#play-blockade:enabled')
    p.click('#quiz-go');p.click('#quiz-yes');assert 'True or false' in p.inner_text('#trivia-line')
    mode='fault';p.wait_for_function("document.querySelector('#trivia-line').textContent.includes('Paused')")
    mode='move';p.wait_for_selector('#p-bridge')
    p.click('[data-page=game]');p.wait_for_selector('#atlas-quiet')
    assert not p.is_visible('#game-canvas')
    assert p.is_disabled('#acquire') and not errors,errors
    print('PASS verified Park only, arcade exit, suspended trivia and no activity on motion')
    b.close()
