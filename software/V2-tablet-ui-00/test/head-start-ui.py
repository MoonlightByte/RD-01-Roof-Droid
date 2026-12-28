"""Fresh boot starts and homes the head by itself, HOME and look buttons, and the Head camera. Scripted station, no hardware. Optional argument: folder for screenshots."""
from mimetypes import guess_type
from pathlib import Path
from sys import argv
from time import monotonic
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
homed=None
def unhome():
    global homed
    homed=None;state.update(active=False,state='checking');ctl.update(state='UNHOMED',reference_valid=False,yaw_deg=None)
def serve(route):
    global frames,homed
    q=route.request;path=urlsplit(q.url).path
    if q.method=='POST':
        data=q.post_data_json;a=data['action'];actions.append(data);out={}
        if a in('prepare','vehicle-prepare'):out['token']='ticket'
        if a=='start':
            assert data['token']=='ticket' and data['clear'] is True,data
            out['token']='session';state.update(active=True,state='referencing');homed=monotonic()+.8
        if a=='stop':state['active']=False
        if a=='view':
            if state['state']=='referencing':return route.fulfill(status=409,json=dict(error='Enable head motion and wait for home'))
            out['view']=data.get('view',str(data.get('bearing'))+' degrees')
        return route.fulfill(json=out)
    if path=='/api/info':return route.fulfill(json=dict(read_only=True,simulation=False))
    if path=='/api/station':
        if homed and monotonic()>=homed and state['active']:
            homed=None;state['state']='curious';ctl.update(state='READY',reference_valid=True,yaw_deg=0)
        return route.fulfill(json=station)
    if path=='/api/snapshot':
        frames+=1;return route.fulfill(body=picture,content_type='image/webp',headers={'X-RD01-Snapshot-Sequence':str(frames)})
    if path.startswith('/api/'):return route.fulfill(status=404)
    name='index.html' if path=='/station' else path[1:]
    data=(public/name).read_bytes()
    if name=='index.html':data=data.replace(b'<html lang="en">',b'<html lang="en" data-copilot="test">')   # as the installed app
    return route.fulfill(body=data,content_type=guess_type(name)[0])
names=lambda:[a['action'] for a in actions if a['action']!='keep']
with sync_playwright() as pw:
    b=pw.chromium.launch();p=b.new_page(viewport=dict(width=1108,height=727));p.set_default_timeout(9000);p.route('**/*',serve)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){}};")
    p.add_init_script("if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.setItem('rd01-vehicle-motion','off');}")
    label=lambda text:p.wait_for_function("t=>document.querySelector('#power-label').textContent===t",arg=text)
    def shot(n):
        if len(argv)>1:p.screenshot(path=f'{argv[1]}/{n}.png')
    def load():
        p.goto('http://localhost/station',wait_until='domcontentloaded');p.wait_for_selector('#bridge-camera #live')

    # 1. An old stored Motion Off does not survive a fresh droid boot. No car link is needed.
    load();began=monotonic();label('STARTING');assert names()==['prepare'],names()
    p.wait_for_selector('#behavior-stop');assert names()==['prepare','start'] and monotonic()-began>=3,names()
    p.wait_for_function("document.querySelector('#b-state').textContent==='READY'")
    assert p.is_visible('#bridge-looks [data-look=left]') and p.evaluate("document.querySelector('#picture').parentElement.id")=='bridge-camera'
    shot('bridge-on')
    # 2. Bridge look buttons send one view each and do not open Vision.
    for side in ('left','front','right','rear'):
        p.click(f'#bridge-looks [data-look={side}]');p.wait_for_timeout(250)
    assert [a['view'] for a in actions if a['action']=='view']==['left','front','right','rear'] and p.is_visible('#p-bridge')
    print('PASS fresh boot: enabled, three-second notice, start and home with no car link; four Bridge views')

    # 3. Motion Off holds through an app reload in the same droid boot.
    p.click('#behavior-stop');label('MOTION OFF');unhome();actions.clear()
    load();p.wait_for_timeout(4500);assert p.inner_text('#power-label')=='MOTION OFF' and not names(),names()
    # 4. Head page: large picture, HOME button, and the reason when the droid cannot move.
    p.click('[data-page=head]');p.wait_for_timeout(400)
    box=p.evaluate("(()=>{const r=document.querySelector('#head-camera').getBoundingClientRect();return [r.width/innerWidth,r.height/innerHeight,document.querySelector('#picture').parentElement.id,document.querySelector('#mini').hidden]})()")
    assert box[0]>.45 and box[1]>.38 and box[2]=='head-camera' and box[3],box
    assert p.is_visible('#head-home') and all(p.is_visible(f'#p-head [data-look={s}]') for s in ('left','front','right','rear'))
    over=p.evaluate("[...document.querySelectorAll('#head-pad button,#head-pad .head-read,#dial-hint')].filter(e=>e.scrollWidth>e.clientWidth+3||e.scrollHeight>e.clientHeight+3).map(e=>e.id||e.textContent)")
    assert not over,over
    state['issue']='Controller temperature gate';p.wait_for_function("document.querySelector('#dial-hint').textContent==='Cannot move · Controller temperature gate'")
    p.click('#head-home');p.wait_for_timeout(700);assert not names(),names()
    shot('head-blocked');state['issue']=None
    # 5. A tap is its own go-ahead: Motion comes back on, the head homes at once, then takes the view.
    p.wait_for_function("document.querySelector('#dial-hint').textContent.includes('HOME turns it on')")
    began=monotonic();p.click('#p-head [data-look=right]');p.wait_for_selector('#behavior-stop')
    assert names()[:2]==['prepare','start'] and monotonic()-began<2.5,names()
    p.wait_for_function("document.querySelector('#dial-hint').textContent==='Tap a view or any bearing'")
    p.wait_for_timeout(400);assert names()==['prepare','start','view'] and [a['view'] for a in actions if a['action']=='view']==['right'],actions
    shot('head-on')
    print('PASS reload keeps Motion Off; Head picture and HOME; reason shown; a tap starts, homes, then looks')

    # 6. The droid ended the session by itself: one retry follows without a tap.
    actions.clear();unhome();p.wait_for_selector('#behavior-stop',state='hidden')
    p.wait_for_selector('#behavior-stop',timeout=12000);assert names()==['prepare','start'],names()
    # 7. Motion Off, then a new droid boot: enabled again and homing by itself.
    p.click('#behavior-stop');label('MOTION OFF');unhome();actions.clear();p.wait_for_timeout(1200);assert not names()
    ctl['boot']='boot0002';label('STARTING');p.wait_for_selector('#behavior-stop');assert names()==['prepare','start'],names()
    assert not any(a['action'].startswith('vehicle') for a in actions) and not errors,errors
    # 8. The droid restarting its own controller after a fault keeps Motion Off.
    p.click('#behavior-stop');label('MOTION OFF');unhome();actions.clear();p.wait_for_timeout(600)
    state['recovery']={'from':['boot0002']};ctl['boot']='boot0003';p.wait_for_timeout(4500)
    assert not names(),names();label('MOTION OFF')
    state['recovery']={'from':[]};ctl['boot']='boot0004';label('STARTING');p.wait_for_selector('#behavior-stop')
    b.close()
print('PASS automatic retry after the droid ends a session; a new droid boot switches motion back on')
