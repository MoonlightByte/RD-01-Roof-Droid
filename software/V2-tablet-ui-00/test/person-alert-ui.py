"""Person alert on the real tablet page with a scripted station. No network or device. Optional argument: folder for screenshots."""
from mimetypes import guess_type
from pathlib import Path
from sys import argv
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
public=Path(__file__).resolve().parents[1]/'public';files={p.name for p in public.iterdir() if p.is_file()};seq=0;errors=[];writes=[]
S=dict(ind='left',yaw=320,people=[],fault=False)
def serve(route):
    global seq
    q=route.request;path=urlsplit(q.url).path
    if q.method!='GET':writes.append(path);return route.abort()
    if path=='/api/info':return route.fulfill(json=dict(read_only=True,simulation=False,avc_units=True,video='jpeg-v1'))
    if path=='/api/station':
        seq+=1;now=seq*250+5000
        c=dict(boot='abc12345',reference_valid=True,sensors_valid=True,state='READY',faults=[],yaw_deg=S['yaw'],age_ms=20,uptime_ms=1000,hall_ready=True)
        return route.fulfill(json=dict(schema=1,simulation=False,mode=dict(source='default',value='under_way'),
            status=dict(schema=2,read_only=True,controller=c,alerts=[],camera=dict(status='observing',counts={})),generated_mono_ms=now,events=[],
            camera=dict(fov_deg=66,frame_age_ms=20),scene_v1=dict(counts={}),vision_v1=dict(source='sim',sequence=seq,published_mono_ms=now-20,
              detections=[dict(name='person',confidence=.45,x=x,y=.5,w=.04,h=.12) for x in S['people']]),
            car=dict(link='ok',gear='D',age_ms=150,indicator=S['ind'],age=dict(gear=150,stalk=150),values_assumed=True,found=[])))
    if path.startswith('/api/'):return route.fulfill(status=503)
    name='index.html' if path=='/station' else path[1:]
    if name not in files:return route.abort()
    data=(public/name).read_bytes()
    if name=='index.html':data=data.replace(b'<html lang="en">',b'<html lang="en" data-copilot="test">')
    return route.fulfill(body=data,content_type=guess_type(name)[0])
with sync_playwright() as pw:
    b=pw.chromium.launch();p=b.new_page(viewport=dict(width=1280,height=800));p.set_default_timeout(9000);p.route('**/*',serve);p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("""window.said=[];window.RD01Voice={state:()=>'listening',listen(){},hold(){},say(t){window.said.push(t)},openCommand(){},cancelReply(){},addressMode(){}};""")
    p.goto('http://localhost/station');box=p.locator('#person-alert');p.wait_for_timeout(1500);assert box.is_hidden()
    def shot(n):
        if len(argv)>1:p.screenshot(path=f'{argv[1]}/{n}.png')
    S['people']=[.3];box.wait_for(state='visible');assert box.inner_text()=='Person on the left';r=box.bounding_box();assert r['x']==0,r
    shot('alert-left');p.wait_for_timeout(900);assert p.evaluate("said.filter(t=>/person/i.test(t))")==['Person on the left.'],p.evaluate('said')
    for name in ('vision','health'):                              # same place on other pages
        p.evaluate("n=>document.querySelector(`[data-page=\"${n}\"]`)?.click()",name);p.wait_for_timeout(400);assert box.is_visible(),name
    S['people']=[];box.wait_for(state='hidden')
    S.update(ind='right',yaw=35,people=[.45,.7]);box.wait_for(state='visible');assert box.inner_text()=='People on the right';r=box.bounding_box();assert abs(r['x']+r['width']-1280)<1,r
    shot('alert-right');S['ind']='off';box.wait_for(state='hidden')
    text=p.inner_text('body').lower();assert 'no person' not in text and 'all clear' not in text
    assert not errors,errors;b.close()
print('PASS left, right, other pages, one spoken line, hidden when the signal ends. Station writes:',sorted(set(writes)))
