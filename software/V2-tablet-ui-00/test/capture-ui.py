"""Screen picture and video buttons against a scripted tablet bridge. No device, no files written."""
from mimetypes import guess_type
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
public=Path(__file__).resolve().parents[1]/'public';errors=[];writes=[]
ctl=dict(state='READY',reference_valid=True,sensors_valid=True,yaw_deg=0,faults=[],hall_ready=True,hall_active=True,
         boot='boot0001',age_ms=10,uptime_ms=70000,temperature_valid=True,temperature_c=25)
station=dict(schema=1,simulation=False,mode=dict(value='under_way',source='default'),observations=[],camera=dict(fov_deg=66,frame_age_ms=30),
             events=[],car=dict(link='not_set_up',found=[]),status=dict(schema=2,read_only=True,controller=ctl,alerts=[],
             camera=dict(status='observing',counts={})),generated_mono_ms=10000)
def serve(route):
    q=route.request;path=urlsplit(q.url).path
    if q.method!='GET':writes.append(path);return route.abort()
    if path=='/api/info':return route.fulfill(json=dict(read_only=True,simulation=False))
    if path=='/api/station':return route.fulfill(json=station)
    if path.startswith('/api/'):return route.fulfill(status=404)
    name='index.html' if path=='/station' else path[1:]
    return route.fulfill(body=(public/name).read_bytes(),content_type=guess_type(name)[0])
BRIDGE="""window.calls=[];window.cap={state:'idle',serial:0,note:''};window.allow=true;
const seen=()=>[...document.querySelectorAll('#shot,#record')].map(e=>getComputedStyle(e).visibility).join()+'/'+document.querySelector('#capture-note').hidden;
window.RD01Documents={commissioning(){},cockpitReady(){},scanAllowed(){return false},capture(what){
  if(what!=='state')calls.push(what);
  if(what==='arm')setTimeout(()=>{if(allow)cap.state='ready';else{cap.note='Screen capture was not allowed.';cap.serial++}},300);
  if(what==='shot'){window.shotSaw=seen();setTimeout(()=>{cap.note='Picture saved in Pictures, RD01.';cap.serial++},400)}
  if(what==='record'){window.recordSaw=seen();cap.state='recording'}
  if(what==='stop'){cap.state='ready';cap.note='Video saved in Movies, RD01. 2 seconds.';cap.serial++}
  return JSON.stringify({...cap,seconds:0})}};"""
with sync_playwright() as pw:
    b=pw.chromium.launch()
    plain=b.new_page(viewport=dict(width=1108,height=727));plain.route('**/*',serve)
    plain.goto('http://localhost/station',wait_until='domcontentloaded');plain.wait_for_timeout(1200)
    assert plain.is_hidden('#shot') and plain.is_hidden('#record'),'buttons belong to the installed app only'
    plain.close()
    p=b.new_page(viewport=dict(width=1108,height=727));p.set_default_timeout(9000);p.route('**/*',serve);p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){}};"+BRIDGE)
    p.goto('http://localhost/station',wait_until='domcontentloaded');p.wait_for_selector('#shot:visible')
    note=lambda text:p.wait_for_function("t=>{const n=document.querySelector('#capture-note');return !n.hidden&&n.textContent.startsWith(t)}",arg=text)
    for w,h in [(1108,727),(1280,800),(1024,600)]:           # the header still fits on every page
        p.set_viewport_size(dict(width=w,height=h))
        for name in ('bridge','health','vision','head'):
            p.click(f'[data-page={name}]');p.wait_for_timeout(250)
            gap=p.evaluate("(()=>{const t=document.querySelector('#screen-name').getBoundingClientRect(),s=document.querySelector('#shot').getBoundingClientRect(),c=document.querySelector('#pilot-time').getBoundingClientRect();return [s.left-t.right,innerWidth-c.right]})()")
            assert gap[0]>=4 and gap[1]>=0 and p.is_visible('#record'),(w,name,gap)
    p.set_viewport_size(dict(width=1108,height=727));p.click('[data-page=bridge]')
    # A picture: consent first, then everything of ours is hidden at the moment of capture.
    p.click('#shot');note('Picture saved in Pictures, RD01.')
    assert p.evaluate('calls')==['arm','shot'] and p.evaluate('shotSaw')=='hidden,hidden/true',p.evaluate('[calls,shotSaw]')
    assert p.is_visible('#shot') and p.is_visible('#record')
    p.evaluate('calls.length=0');p.click('#shot');note('Picture saved');p.wait_for_function("calls.join()==='shot'")
    # A video: three second notice, clean screen while recording, the clock ends it.
    p.evaluate('calls.length=0;cap.note=""');p.click('#record');note('Recording in 3 · tap the clock to stop')
    p.click('#pilot-time');assert p.evaluate('calls')==[],'the clock does nothing before recording starts'
    p.wait_for_function("calls.join()==='record'",timeout=6000)
    assert p.evaluate('recordSaw')=='hidden,hidden/true'
    p.wait_for_timeout(600);assert p.evaluate("getComputedStyle(document.querySelector('#record')).visibility")=='hidden' and p.is_hidden('#capture-note')
    p.click('#shot',force=True,timeout=1000,trial=True)
    p.click('#pilot-time');note('Video saved in Movies, RD01. 2 seconds.')
    assert p.evaluate('calls')==['record','stop'] and p.is_visible('#record')
    # Consent refused: the reason is shown and nothing is captured.
    p.evaluate("calls.length=0;cap.state='idle';allow=false");p.click('#record');note('Screen capture was not allowed.')
    p.wait_for_timeout(800);assert p.evaluate('calls')==['arm'] and p.is_visible('#record')
    assert not errors and not writes,(errors,writes)
    b.close()
print('PASS hidden in a browser, header fits, picture, repeat without consent, video with notice and clock stop, refusal')
