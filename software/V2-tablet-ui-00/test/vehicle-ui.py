"""Exercise the shipped modules against a station stub. No Bluetooth or vehicle writes."""
import os
from pathlib import Path
from mimetypes import guess_type
from urllib.parse import urlsplit
from zipfile import ZipFile
from playwright.sync_api import sync_playwright

base=Path(__file__).resolve().parents[1]/'public'
apk=ZipFile(os.environ['TEST_APK']) if 'TEST_APK' in os.environ else None
fixture=(base/'vehicle.webp').read_bytes()
errors=[]
sequence=0
writes=[]
control=dict(state='READY',reference_valid=True,sensors_valid=True,yaw_deg=0,faults=[],
             hall_ready=True,hall_active=True,boot='1234abcd',age_ms=10,uptime_ms=70000,temperature_valid=True,temperature_c=25)
car=dict(link='ok',simulated=True,age_ms=100,found=[],gear='D',state='moving',speed_kph=42.6,
    steering_deg=2.6,steering_rate=13,torque_nm=1.85,indicator='left',adapter_v=14.6,soc_pct=72.4,
    range_km=119,air_c=9,circuit_bar=0,converter_v=14.56,battery_c=21.5,cell_spread_mv=17,
    pilot_active=False,values_assumed=True,open=[],locked=False)
data=dict(schema=1,simulation=True,mode=dict(value='under_way',source='car'),observations=[],
    camera=dict(fov_deg=66,frame_age_ms=30),events=[],car=car,generated_mono_ms=10000,
    status=dict(schema=2,read_only=True,controller=control,alerts=[],camera=dict(status='observing',counts={})),
    head_position=dict(fresh=True,commissioning=True,basis='vehicle',yaw_deg=0))

def serve(route):
    global sequence
    r=route.request
    path=urlsplit(r.url).path
    if r.method=='POST':
        writes.append(path)
        return route.fulfill(status=403)
    if path=='/api/info':return route.fulfill(json=dict(read_only=True,simulation=data['simulation']))
    if path=='/api/station':
        data['generated_mono_ms']+=250
        if data.get('vision_v1'):
            data['vision_v1'].update(sequence=data['generated_mono_ms'],published_mono_ms=data['generated_mono_ms']-data['camera']['frame_age_ms'])
        return route.fulfill(json=data)
    if path=='/api/snapshot':
        sequence+=1
        return route.fulfill(body=fixture,content_type='image/webp',headers={'X-RD01-Snapshot-Sequence':str(sequence)})
    if path.startswith('/api/'):return route.fulfill(status=404)
    name='index.html' if path=='/station' else path[1:]
    body=apk.read('assets/copilot/'+name) if apk else (base/name).read_bytes()
    route.fulfill(body=body,content_type=guess_type(name)[0])

def shot(name):
    if 'PREVIEWS' in os.environ:page.screenshot(path=os.path.join(os.environ['PREVIEWS'],name+'.png'))

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport=dict(width=1280,height=800))
    page.set_default_timeout(5000)
    page.route('**/*',serve)
    page.on('pageerror',lambda e: (print(e),errors.append(str(e))))
    page.add_init_script("""window.spoken=[];window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){spoken.push(s)}};""")
    page.goto('http://localhost/station')
    def voice(text):
        page.evaluate("text=>rd01Voice({type:'heard',sure:1,text:'droid '+text})",text)
    def read(text):
        page.wait_for_function("s=>document.querySelector('#v-content').innerText.toLowerCase().includes(s)",arg=text.lower())
    def tab(key):
        page.click('#v-tabs [data-v="'+key+'"]')
    def action(key):
        page.locator('#p-vehicle [data-v="'+key+'"]:visible').last.click()
    def verify(name):
        page.wait_for_timeout(120)
        overflow=page.evaluate("""()=>[...document.querySelectorAll("#v-tabs,#v-tabs button,#v-content,.v-panel,.v-rows,.v-side .v-info,.v-rows>div,.v-buttons button,.v-result")].filter(e=>e.clientWidth&&(e.scrollWidth>e.clientWidth+3||e.scrollHeight>e.clientHeight+3)).map(e=>[e.className,e.innerText.slice(0,16),e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight])""")
        assert not overflow,(name,overflow)
    page.wait_for_selector('#bridge-camera #live')
    page.wait_for_timeout(500)
    assert not page.locator('#p-bridge [data-v],#vehicle-bridge,#vehicle-open,[data-page=car]').count()
    halt=page.is_visible('#stop')
    page.click('#pilot-call')
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'battery report'})")
    page.wait_for_function("document.querySelector('#msg-bridge').textContent.includes('72.4')")
    shot('00-bridge')
    page.click('[data-page=vehicle]')
    read('BMW i3')
    pages=['overview','live','power','service','pilot','sight','recap','adapter','check']
    for w,h in [(1280,800),(1108,727),(1024,600),(1920,1080)]:
        page.set_viewport_size(dict(width=w,height=h))
        for i,key in enumerate(pages,1):
            if w==1280 and key=='recap':
                car['indicator']='off'
                page.wait_for_timeout(750)
            tab(key)
            if key=='recap' and w==1280:read('lane')
            assert page.is_visible('#stop')==halt
            assert page.locator('#v-content').get_attribute('data-screen')==key
            verify([w,key])
            if w==1280:
                if key=='check':page.wait_for_timeout(2300)
                shot(f'{i:02d}-'+key)
    print('PASS nine pages, four sizes, permanent stop visibility unchanged')
    page.set_viewport_size(dict(width=1280,height=800))
    tab('recap')
    assert not page.evaluate("!!localStorage.getItem('rd01.drive.v1.sim.1')")
    action('remember')
    assert page.evaluate("!!localStorage.getItem('rd01.drive.v1.sim.1')")
    tab('pilot');action('learn');read('Resume learning')
    action('preferences');action('clear');action('clear')
    assert not page.evaluate("!!localStorage.getItem('rd01.drive.v1.sim.1')")
    action('done');action('p2')
    assert page.locator('[data-v=p2]').evaluate("e=>e.classList.contains('v-selected')")
    action('p0');read('Guest mode');action('p1')
    tab('adapter');action('hardware');page.wait_for_selector('#car-desk');page.click('#car-desk')
    assert page.is_hidden('#v-hardware')
    voice('show tire pressure');read('Waiting for wheel data')
    voice('show doors');read('Doors · Closed')
    voice('show brakes');read('Pad thickness')
    car['positions']=True
    for i,corner in enumerate(['FL','FR','RL','RR'],1):
        car['tire'+str(i)]=dict(verified=True,sensor='fixture'+str(i),corner=corner,cold=True,bar=2.35,c=18)
    voice('show tires');read('34.1 psi');verify('mapped')
    action('wheel3');read('Rear right · 34.1 psi')
    car['tire2']['sensor']=car['tire1']['sensor']
    read('Waiting for wheel data')
    car['positions']=False
    voice('show power');read('72.4%')
    voice('show me the telemetry');read('Road speed')
    voice('show driver profile');read('Driver profile')
    voice('show debrief');read('Camera timing')
    voice('show adapter');read('Vehicle data path')
    voice('show vehicle diagnostics');read('BMW i3')
    voice('show battery');read('72.4%')
    voice('next page');read('Tire pressure')
    voice('previous page');read('12 V system')
    voice('show sight line');action('side0');read('180°')
    action('lens')
    page.fill('#v-fov','70')
    page.wait_for_timeout(500)
    assert page.input_value('#v-fov')=='70'
    action('apply');read('70° lens')
    voice('return to bridge');page.wait_for_selector('#p-bridge')
    car['gear']='R'
    page.wait_for_timeout(600)
    voice('show camera coverage');read('180°')
    control['faults']=['STALE'];read('Hold')
    control['faults']=[]
    car['link']='no_dongle'
    tab('live');read('Signal unavailable')
    assert not writes and not errors,(writes,errors)
    print('PASS speech page routing, profiles, setup, optical preview, controller and adapter loss without writes')
    page.close()
    data.update(simulation=False,mode=dict(value='under_way',source='default'))
    data['host']=dict(cpu_temp_c=50)
    car.update(simulated=False,link='ok',gear='R',reverse=True,speed_kph=0,indicator='off',
        age=dict(gear=80,speed=150,reverse=70,soc=210,volts=130,air=80,doors=70))
    def launch():
        global page
        page=browser.new_page(viewport=dict(width=1280,height=800))
        page.set_default_timeout(7000)
        page.route('**/*',serve)
        page.on('pageerror',lambda e:(print(e),errors.append(str(e))))
        page.add_init_script("""window.phone={enabled:true,fix:{x:16564,y:6973,precision:9,age:400,stamp:12000,speed:0}};
            window.RD01PhoneGps={record(){},pending:()=>'[]',acknowledge(){},navigating(){},read:()=>JSON.stringify(phone)};
            window.RD01Location={read:()=>JSON.stringify({enabled:false}),saved:()=>'{}'};
            window.spoken=[];window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){spoken.push(s)}};""")
        page.goto('http://localhost/station')
        page.wait_for_selector('#bridge-camera #live')
    launch()
    old=sequence
    page.click('[data-page=vehicle]');read('Phone GPS')
    tab('sight');read('180°')
    car['reverse']=False;read('Hold')
    car['link']='no_dongle'
    page.evaluate("window.phone.fix.age=9000")
    tab('overview');read('GPS age')
    assert '72.4%' not in page.inner_text('#v-content')
    car.update(link='ok',gear='D',speed_kph=54)
    page.evaluate("window.phone.fix.age=400")
    read('72.4%');read('Phone GPS')
    page.keyboard.press('Escape');page.wait_for_selector('#bridge-camera #live')
    page.wait_for_timeout(2700)
    assert page.is_visible('#p-bridge')
    assert sequence>old and not writes and not errors,(sequence,writes,errors)
    print('PASS provisional Pi format, phone age, reverse disagreement, concurrent pictures and recovery')
    voice('run diagnostics')
    page.wait_for_selector('#v-content[data-screen=check]')
    voice('skip check')
    page.wait_for_selector('#p-bridge')
    voice('run diagnostics')
    page.wait_for_selector('#v-content[data-screen=check]')
    page.wait_for_selector('.v-done')
    read('Provisional')
    assert len(page.evaluate("spoken"))>=2,page.evaluate("spoken")
    assert page.locator('.v-result').count()==9
    voice('return to bridge')
    page.wait_for_selector('#p-bridge')
    page.close()
    car.update(gear='P',speed_kph=0,values_assumed=False)
    data.update(mode=dict(value='parked',source='car'))
    launch()
    page.wait_for_selector('#v-content[data-screen=check]')
    page.wait_for_selector('.v-done')
    shot('10-results')
    page.wait_for_selector('#p-bridge',timeout=8000)
    page.reload()
    page.wait_for_selector('#bridge-camera #live')
    page.wait_for_timeout(3200)
    assert page.is_visible('#p-bridge')
    car['open']=['driver door']
    page.wait_for_selector('#v-content[data-screen=service]')
    read('Open')
    data.update(mode=dict(value='under_way',source='car'))
    car.update(gear='D',speed_kph=14,open=[])
    page.wait_for_selector('#p-bridge')
    assert not errors and not writes,(errors,writes)
    page.close()
    data.update(mode=dict(value='parked',source='pilot'))
    car.update(gear='P',speed_kph=0,values_assumed=True)
    launch()
    page.wait_for_selector('#v-content[data-screen=check]')
    voice('skip startup');page.wait_for_selector('#p-bridge')
    page.click('[data-page=vehicle]')
    tab('pilot');action('preferences');action('auto');action('done')
    page.evaluate("localStorage.removeItem('rd01.check.date')")
    page.reload();page.wait_for_selector('#bridge-camera #live');page.wait_for_timeout(3500)
    assert page.is_visible('#p-bridge')
    assert not errors and not writes,(errors,writes)
    print('PASS spoken result, once-daily parked scan, automatic inspection, driving returns to Bridge, zero writes')
    page.close()
    # A synthetic detector and the live-format advisory path. Playback stays in
    # this browser process. The simulated voice bridge records strings only.
    data.update(mode=dict(value='under_way',source='default'),simulation=False)
    data['status']['camera'].update(counts=dict(person=1))
    data.update(vision_v1=dict(source='fixture',detections=[dict(name='person',x=.42,y=.2,w=.2,h=.54,confidence=.9)]))
    car.update(gear='D',speed_kph=24,indicator='left',reverse=False,simulated=False,values_assumed=True)
    car['age']['stalk']=120
    data['camera']['frame_age_ms']=900
    launch()
    page.wait_for_timeout(1400)
    assert not page.evaluate("spoken.some(v=>v.includes('in camera view'))")
    data['camera']['frame_age_ms']=40
    page.wait_for_function("spoken.includes('Person ahead.')")
    page.wait_for_timeout(800)
    assert page.evaluate("spoken.filter(v=>/person/i.test(v)).length")==1
    assert 'person in camera view' in page.locator('#watch-cue').text_content()
    shot('11-visual-alert')
    car['age']['stalk']=1700
    page.wait_for_function("!document.querySelector('#watch-cue').textContent.includes('person')")
    assert not writes and not errors,(writes,errors)
    print('PASS stale video suppressed, fresh camera alert sent to speech once, expired signal cleared, zero writes')
    browser.close()
