"""A driver fault opens the circuit picture, marked where it stops. Scripted station, no hardware. Optional argument: folder for screenshots."""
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
ctl.update(state='HARD_FAULT',faults=['driver'],sensors_valid=False,uptime_ms=19362946,temperature_c=12.6)
station.update(host=dict(cpu_temp_c=50.4),motor=dict(boot='boot0001',ok=False,raw=0,overtemp=False,communication_fault=True,
    first_error=dict(code=4,register=111,bytes=2,echo=False,at_ms=15346691),recovery=dict(phase='locked',count=1)))
station['status']['alerts']=[dict(id='controller-fault',severity='critical',text='Controller fault: driver')]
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
FIT="""()=>{const bad=[];for(const e of document.querySelectorAll('#circuit-sheet .apad'))if(e.scrollHeight>e.clientHeight+1)bad.push('panel overflows '+e.scrollHeight+'>'+e.clientHeight);
  for(const g of document.querySelectorAll('#circuit-map .part')){const box=g.querySelector('rect').getBoundingClientRect();
    for(const t of g.querySelectorAll('text')){const b=t.getBoundingClientRect();if(b.left<box.left+2||b.right>box.right-2||b.bottom>box.bottom)bad.push(t.textContent)}
    const [name,state]=[...g.querySelectorAll('text')].map(t=>t.getBoundingClientRect());if(state.top<name.bottom-3)bad.push('overlap '+g.textContent)}return bad}"""
with sync_playwright() as pw:
    b=pw.chromium.launch();p=b.new_page(viewport=dict(width=1524,height=1000));p.set_default_timeout(9000);p.route('**/*',serve)
    p.on('pageerror',lambda e:errors.append(str(e)))
    title=lambda text:p.wait_for_function("t=>document.querySelector('#circuit-title').textContent===t",arg=text)
    state=lambda name:p.evaluate("n=>[...document.querySelectorAll('#circuit-map .part')].find(g=>g.querySelector('.part-name').textContent===n).getAttribute('class')",name)
    def shot(n):
        if len(argv)>1:p.screenshot(path=f'{argv[1]}/{n}.png')
    p.goto('http://localhost/station',wait_until='domcontentloaded')
    p.wait_for_function("()=>document.querySelector('#status-right').textContent.includes('SEE WHERE')")
    pico=p.evaluate("()=>document.querySelectorAll('#power-meter span')[2].className");assert pico=='ok',pico
    shot('circuit-bridge')
    p.click('#statusbar');title('The Pico’s line to the motor driver has failed')
    assert state('Data line')=='part fail' and state('Pico')=='part ok' and state('Motor driver')=='part idle'
    for w,h in ((1524,1000),(1108,727),(1280,840)):
        p.set_viewport_size(dict(width=w,height=h));p.wait_for_timeout(250);bad=p.evaluate(FIT);assert not bad,(w,h,bad)
    p.set_viewport_size(dict(width=1524,height=1000));p.wait_for_timeout(200);shot('circuit-fault')
    station['motor']['first_error'].update(code=3,echo=True,bytes=4);title('The motor driver is not answering');assert state('Motor driver')=='part fail' and not p.evaluate(FIT)
    ctl.update(state='UNHOMED',faults=[],sensors_valid=True);station['status']['alerts']=[]
    station['motor'].update(ok=True,communication_fault=False,first_error=None,recovery=dict(phase='restored',count=1))
    title('Working now, but it dropped out earlier');assert state('Data line')=='part warn' and not p.evaluate(FIT)
    down=True;title('No link to the droid');assert state('Pico')=='part idle' and 'Last reading at' in p.inner_text('#circuit-since') and not p.evaluate(FIT);shot('circuit-offline')
    down=False;title('Working now, but it dropped out earlier')
    p.click('.health-switch button:first-child');assert p.is_hidden('#circuit-sheet')
    assert not errors and not [a for a in actions if a.get('action') in ('start','view')],(errors,actions)
    b.close()
print('PASS the warning bar opens the circuit; the failing part, recovery and lost link are each marked; text fits at three sizes')
