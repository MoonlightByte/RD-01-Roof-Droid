"""Sentry shows the car from above with a red light going around it, gives the controls back at a touch, and stops claiming to watch without a link. Scripted station, no hardware. Optional argument: folder for screenshots."""
from mimetypes import guess_type
from pathlib import Path
from sys import argv
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
public=Path(__file__).resolve().parents[1]/'public';errors=[];actions=[];frames=0
picture=(public/'vehicle.webp').read_bytes()
state=dict(mode='desk',state='checking',available=True,active=False,standalone=True,blocked=None,issue=None,vehicle_ready=False)
ctl=dict(state='UNHOMED',reference_valid=False,sensors_valid=True,yaw_deg=None,faults=[],hall_ready=True,hall_active=True,
         boot='boot0001',age_ms=10,uptime_ms=70000,temperature_valid=True,temperature_c=25)
station=dict(schema=1,simulation=False,mode=dict(value='under_way',source='default'),observations=[],camera=dict(fov_deg=66,frame_age_ms=30),
             events=[],car=dict(link='not_set_up',found=[]),status=dict(schema=2,read_only=True,controller=ctl,alerts=[],
             camera=dict(status='observing',counts={})),companion=state,generated_mono_ms=10000,
             head_position=dict(fresh=True,commissioning=True,basis='vehicle',yaw_deg=0))
station.update(host=dict(cpu_temp_c=50.4),motor=dict(boot='boot0001',ok=True,raw=0,first_error=None,recovery=dict(phase='idle',count=0)))
state.update(mode='desk',state='watching',events=[])
down=False
def serve(route):
    global frames
    q=route.request;path=urlsplit(q.url).path
    if q.method=='POST':actions.append(q.post_data_json);return route.fulfill(json={})
    if path=='/api/info':return route.fulfill(json=dict(read_only=True,simulation=False))
    if path=='/api/station':return route.abort() if down else route.fulfill(json=station)
    if path=='/api/snapshot':
        frames+=1;return route.fulfill(body=picture,content_type='image/webp',headers={'X-RD01-Snapshot-Sequence':str(frames)})
    if path.startswith('/api/'):return route.fulfill(status=404)
    name='index.html' if path=='/station' else path[1:]
    data=(public/name).read_bytes()
    if name=='index.html':data=data.replace(b'<html lang="en">',b'<html lang="en" data-copilot="test">')
    return route.fulfill(body=data,content_type=guess_type(name)[0])
with sync_playwright() as pw:
    b=pw.chromium.launch();p=b.new_page(viewport=dict(width=1524,height=1000));p.set_default_timeout(12000);p.route('**/*',serve)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("{const real=performance.now.bind(performance);window.skip=0;performance.now=()=>real()+window.skip;}")
    shown=lambda yes:p.wait_for_function("v=>document.querySelector('#guard-view').hidden!==v",arg=yes)
    text=lambda id,value:p.wait_for_function("([i,t])=>document.getElementById(i).textContent===t",arg=[id,value])
    pose=lambda:p.evaluate("()=>document.querySelector('#guard-sweep').style.transform")
    def shot(n):
        if len(argv)>1:p.screenshot(path=f'{argv[1]}/{n}.png')
    p.goto('http://localhost/station',wait_until='domcontentloaded')
    p.wait_for_function("()=>document.querySelector('#connection').textContent.startsWith('LINK')")
    p.wait_for_timeout(600);assert p.is_hidden('#guard-view')
    state['mode']='sentry';shown(True);text('guard-title','On guard');text('guard-watch','Camera is watching')
    seen=set()
    for i in range(8):p.wait_for_timeout(600);seen.add(pose())
    assert len(seen)>=5,seen
    shot('guard-watch')
    # Low power: a status check about every two seconds and no camera pictures.
    calls=[];p.on('request',lambda r:calls.append(r.url));p.wait_for_timeout(5000)
    assert 1<=sum('/api/station' in u for u in calls)<=4 and not [u for u in calls if 'snapshot' in u or 'picture' in u or 'jpg' in u],calls
    for w,h in ((1108,727),(1280,840),(1524,1000)):
        p.set_viewport_size(dict(width=w,height=h));p.wait_for_timeout(150)
        bad=p.evaluate("()=>[...document.querySelectorAll('#guard-text>*,#guard-time,#guard-log,#guard-hint')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight)}).map(e=>e.id)");assert not bad,bad
    station['generated_mono_ms']=20000;state['events']=[dict(at=15000,text='Person entered view')];p.wait_for_function("()=>/Person seen/.test(document.querySelector('#guard-log').textContent)")
    station['observations']=[dict(name='person',confidence=.9,box=dict(x=.4,y=.2,w=.2,h=.5),bearing_deg=None,age_ms=20)];text('guard-title','Someone is in view');p.wait_for_timeout(300);shot('guard-alert')
    station['observations']=[];station['generated_mono_ms']=40000;ctl.update(state='HARD_FAULT',faults=['driver']);text('guard-title','On guard');text('guard-note','Head can’t turn · motor driver fault')
    # A touch gives the controls back. The watch returns when nobody is using them.
    p.click('#guard-view');assert p.is_hidden('#guard-view');p.wait_for_timeout(1200);assert p.is_hidden('#guard-view') and p.is_visible('#p-bridge')
    p.click('[data-page=health]');p.wait_for_timeout(300);assert p.is_visible('#p-health')
    p.evaluate("window.skip+=46000");shown(True)
    down=True;p.wait_for_timeout(300);assert p.is_visible('#guard-view');p.evaluate("window.skip+=12500");shown(False);down=False;shown(True)
    state['mode']='parked';shown(False);assert p.locator('#sentry-log li').count()>=3
    p.evaluate("()=>document.querySelector('#guard-view').hidden");p.click('[data-page=health]');p.evaluate("()=>{document.querySelector('#p-health').dataset.detail='log'}");p.wait_for_timeout(300);shot('sentry-log')
    assert not errors and not [a for a in actions if a.get('action') in ('start','view')],(errors,actions)
    b.close()
print('PASS on guard with a moving red light, person alert, honest fault line, touch gives the controls back, hidden without a link')
