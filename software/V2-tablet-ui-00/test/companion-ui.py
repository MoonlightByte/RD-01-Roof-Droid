"""Exercise RD01 controls in a browser against a simulated station. No hardware."""
import os,re
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile
from mimetypes import guess_type
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]/'public'
apk=ZipFile(os.environ['TEST_APK']) if 'TEST_APK' in os.environ else None
errors=[]
frames=0
network_down=False
fixture=(root/'vehicle.webp').read_bytes()
actions=[]
installed=False
state=dict(mode='driving',state='driving',available=True,active=False)
ctl=dict(state='READY',reference_valid=True,sensors_valid=True,yaw_deg=0,faults=[],
         hall_ready=True,hall_active=True,boot='1234abcd',age_ms=10,uptime_ms=70000,temperature_valid=True,temperature_c=25)
station=dict(schema=1,simulation=False,mode=dict(value='under_way',source='default'),observations=[],
             camera=dict(fov_deg=66,frame_age_ms=30),events=[],car=dict(link='not_set_up',found=[]),
             status=dict(schema=2,read_only=True,controller=ctl,alerts=[],camera=dict(status='observing',counts={})),
             companion=state,generated_mono_ms=10000,head_position=dict(fresh=True,commissioning=True,basis='vehicle',yaw_deg=0))
def serve(route):
    global frames
    r=route.request
    path=urlsplit(r.url).path
    if network_down and path.startswith('/api/'):
        return route.abort('internetdisconnected')
    if r.method=='POST':
        assert path=='/api/station/companion'
        data=r.post_data_json
        actions.append(data)
        action=data['action']
        result={}
        if action=='mode':
            state['mode']=result['mode']=data['mode']
            state['state']='curious' if data['mode']=='desk' else 'driving'
            station['mode']['value']='under_way' if data['mode']=='driving' else 'parked'
        if action in ('prepare','vehicle-prepare'):
            result['token']='confirm'
        if action in ('start','vehicle-start'):
            assert data['token']=='confirm'
            if action=='start':assert data['clear']
            else:assert data['boot']==ctl['boot'] and 'clear' not in data
            result['token']='active'
            state['active']=True
        if action=='keep':
            assert data['token']=='active'
        if action=='stop':
            state['active']=False
        if action=='view':
            result['view']=data['view'] if 'view' in data else str(data['bearing'])+' degrees'
        return route.fulfill(json=result)
    if path=='/api/info':
        return route.fulfill(json=dict(read_only=True,simulation=False))
    if path=='/api/station':
        return route.fulfill(json=station)
    if path=='/api/snapshot':
        frames+=1
        return route.fulfill(body=fixture,content_type='image/webp',headers={'X-RD01-Snapshot-Sequence':str(frames)})
    if path.startswith('/api/'):
        return route.fulfill(status=404)
    name='index.html' if path=='/station' else path[1:]
    source=apk.read('assets/copilot/'+name) if apk else (root/name).read_bytes()
    # The installed app starts the head by itself. The supervised-start steps below
    # run as the browser build; the packaged steps at the end switch this back on.
    if apk and name=='index.html' and not installed:source=re.sub(rb' data-copilot="[^"]*"',b'',source)
    return route.fulfill(body=source,content_type=guess_type(name)[0])

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport=dict(width=1108,height=727))
    page.set_default_timeout(4000)
    page.route('**/*',serve)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("""window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){}};""")
    page.goto('http://localhost/station')
    page.wait_for_selector('#bridge-camera #live')
    def bridge_layout(stage):
        page.wait_for_timeout(300)
        if 'PREVIEWS' in os.environ:
            page.screenshot(path=os.path.join(os.environ['PREVIEWS'],'hub-'+stage+'.png'))
        overflow=page.evaluate("""()=>[...document.querySelectorAll(
          'header,header button,nav,.tabs button,#bridge-info,#instruments,#pilot-actions,#p-bridge button,#comms,#comms .line,#statusbar,.triple strong'
        )].filter(e=>e.clientWidth&&(e.scrollWidth>e.clientWidth+3||e.scrollHeight>e.clientHeight+3))
           .map(e=>[e.id||e.innerText.slice(0,18),e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight])""")
        assert not overflow,(stage,overflow)
        assert page.evaluate("""()=>{
            const box=id=>document.querySelector(id).getBoundingClientRect();
            const cam=box('#flight-camera'),droid=box('#aft'),actions=box('#pilot-actions'),metrics=box('#instruments');
            return cam.width>innerWidth*.56 && cam.right<droid.left && Math.abs(cam.top-droid.top)<2
                && droid.width>innerWidth*.3 && Math.abs(actions.top-metrics.top)<1
                && !document.querySelector('#bridge-map') && box('#route-chart').width===0
        }"""),stage
    for width,height in [(1108,727),(1280,800),(1024,600),(1920,1080)]:
        page.set_viewport_size(dict(width=width,height=height))
        bridge_layout(str(width))
    page.set_viewport_size(dict(width=1108,height=727))
    for shortcut,target in [('read-heading','head'),('read-state','head'),('read-aux','health')]:
        page.click('#'+shortcut)
        assert page.is_visible('#p-'+target)
        page.click('[data-page=bridge]')
    page.click('#pilot-seen')
    assert page.inner_text('#comms-topic')=='REPLY' and page.is_visible('#pilot-repeat')
    page.click('#pilot-call')
    assert 'Listening' in page.inner_text('#pilot-call')
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'status'})")
    page.wait_for_timeout(800)
    assert 'Connected' in page.inner_text('#msg-bridge')
    page.click('#pilot-repeat')
    page.click('#map-toggle')
    assert page.is_visible('#around') and page.is_visible('#mini #snapshot')
    page.click('#map-toggle')
    assert page.is_visible('#bridge-camera #snapshot')
    page.click('#pilot-status')
    station['status']['alerts']=[dict(id='test',severity='critical',text='Test advisory')]
    page.wait_for_selector('#statusbar.warn')
    assert 'Test advisory' in page.inner_text('#msg-bridge')
    assert page.locator('#bridge-arm').count()==0 and page.inner_text('#power-label')=='HEAD FAULT'
    bridge_layout('warning')
    station['status']['alerts']=[]
    state.update(mode='desk',state='attentive',standalone=True)
    ctl.update(state='HALTED',yaw_deg=315)
    page.reload()
    page.wait_for_selector('#bridge-camera #live')
    bridge_layout('desk')
    network_down=True
    page.wait_for_selector('#local-tools')
    assert page.locator('#bridge-arm').count()==0
    bridge_layout('offline')
    assert page.inner_text('#b-head')=='—' and page.is_hidden('#camera-fps')
    network_down=False
    page.wait_for_selector('#bridge-camera #live',timeout=7500)
    ctl.update(state='READY',yaw_deg=0)
    state.update(mode='driving',state='driving',standalone=False)
    assert not actions and not errors,(actions,errors)
    print('PASS camera-first Bridge at four sizes, Talk, reply priority, quick queries, Around you, alerts and reconnect without commands')
    assert 'Droid' in page.inner_text('#pilot-call')
    page.evaluate("""()=>{window.micLive=true;RD01Voice.state=()=>micLive?'listening':'off';
       RD01Voice.listen=on=>{micLive=on;queueMicrotask(()=>rd01Voice({type:on?'listening':'off'}))}}""")
    page.click('[data-page=head]')
    page.evaluate("micLive=false;rd01Voice({type:'off'})")
    page.click('[data-page=bridge]')
    page.wait_for_function("micLive && document.querySelector('#talk').textContent==='MIC ON'")
    page.click('#talk')
    page.click('[data-page=head]');page.click('[data-page=bridge]')
    assert page.evaluate("!micLive && localStorage.getItem('rd01-voice')==='off'")
    page.click('#pilot-call')
    assert page.evaluate("micLive && localStorage.getItem('rd01-voice')==='on'")
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'droid status'})")
    assert 'Connected' in page.inner_text('#msg-bridge')
    print('PASS default hands-free, recorder return, explicit mute and hands-free status after unmute')
    # The APK must wait for the native recorder, even when interrupting a reply.
    page.evaluate("""()=>{window.requests=[]; RD01Voice.openCommand=(id,guard)=>requests.push([id,guard])}""")
    page.click('#pilot-call')
    page.click('#pilot-call')
    assert 'Opening mic' in page.inner_text('#pilot-call')
    page.evaluate("rd01Voice({type:'ready',text:String(requests[0][0])})")
    assert 'Opening mic' in page.inner_text('#pilot-call')
    page.evaluate("rd01Voice({type:'ready',text:String(requests[1][0])})")
    assert 'Listening' in page.inner_text('#pilot-call')
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'status'})")
    assert 'Connected' in page.inner_text('#msg-bridge')
    # A spoken wake already proves the recorder is live. The next result
    # can arrive before even one native round trip.
    page.evaluate("""()=>{window.lines=[];RD01Voice.say=s=>lines.push(s);
      rd01Voice({type:'heard',sure:1,text:'droid'})}""")
    assert 'Listening' in page.inner_text('#pilot-call')
    assert page.evaluate('requests.length')==2
    assert page.is_hidden('#pilot-repeat')
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'what do you see'})")
    assert page.evaluate('lines.length')==1 and page.inner_text('#comms-topic')=='REPLY'
    page.evaluate("""()=>{
      rd01Voice({type:'heard',sure:1,text:'what do you see'});
      rd01Voice({type:'heard',sure:.79,text:'droid what do you see'});
      rd01Voice({type:'heard',sure:.79,text:'droid look behind'});
      rd01Voice({type:'scene',sure:1,text:'droid look behind'});
      rd01Voice({type:'scene',sure:.6,text:'what do you see'});
      rd01Voice({type:'scene',sure:.49,text:'droid what do you see'});
    }""")
    assert page.evaluate('lines.length')==1
    page.evaluate("""()=>{
      rd01Voice({type:'scene',sure:.6,text:'droid what do you see'});
      for(let n=0;n<3;n++)rd01Voice({type:'heard',sure:1,text:'droid what do you see'});
      rd01Voice({type:'heard',sure:1,text:'droid'});
      rd01Voice({type:'scene',sure:.6,text:'what do you see'});
    }""")
    assert page.evaluate('lines.length===6 && new Set(lines).size===1')
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'droid'})")
    page.wait_for_function("document.querySelector('#msg-bridge').innerText.includes('catch that')",timeout=7000)
    assert page.is_hidden('#pilot-repeat') and page.inner_text('#comms-topic')=='VOICE'
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'droid repeat'});delete RD01Voice.openCommand")
    assert page.evaluate('lines.length===7 && new Set(lines).size===1')
    print('PASS tap acknowledgement, continuous wake, repeated direct questions, no stale reply on timeout')
    page.wait_for_timeout(350)
    assert all(a['action']=='call' for a in actions),actions
    actions.clear()
    def footprint():
        return page.evaluate("""()=>['#flight-camera','#pilot-actions','#pilot-status','#instruments','.tabs',
          document.querySelector('#behavior-stop').hidden?'#deck-power':'#behavior-stop'].map(id=>{
          const b=document.querySelector(id).getBoundingClientRect();return [b.x,b.y,b.width,b.height]})""")
    fixed=footprint()
    assert page.inner_text('#power-label')=='AUTO ON'
    page.evaluate("document.querySelector('#deck-power').click()")
    assert page.inner_text('#power-label')=='AUTO ON'
    page.click('#deck-power')
    assert page.inner_text('#power-label')=='MOTION OFF'
    assert fixed==footprint() and not actions
    bridge_layout('motion-off')
    page.reload()
    page.wait_for_selector('#bridge-camera #live')
    page.wait_for_function("document.querySelector('#power-label').textContent==='MOTION OFF'")
    assert fixed==footprint()
    page.click('#deck-power')
    assert page.inner_text('#power-label')=='AUTO ON' and not actions
    page.click('[data-page=head]')
    page.wait_for_selector('#behavior-arm:enabled')
    page.evaluate("document.querySelector('#behavior-arm').click()")
    assert not actions
    page.click('#behavior-arm')
    page.wait_for_selector('#behavior-panel #behavior-confirm')
    assert [a['action'] for a in actions]==['prepare']
    page.evaluate("document.querySelector('#behavior-start').click()")
    assert not state['active']
    page.click('[data-page=bridge]')
    page.wait_for_selector('#behavior-confirm',state='hidden')
    page.click('[data-page=head]')
    page.click('#behavior-arm')
    page.click('#behavior-cancel')
    assert not state['active']
    page.click('#behavior-arm')
    page.wait_for_selector('#behavior-confirm')
    page.wait_for_selector('#behavior-confirm',state='hidden',timeout=7000)
    assert not any(a['action']=='start' for a in actions)
    page.click('#behavior-arm')
    page.click('#behavior-start')
    page.wait_for_selector('#behavior-stop')
    page.click('[data-page=bridge]')
    page.wait_for_timeout(450)
    bridge_layout('motor-on')
    assert fixed==footprint(),(fixed,footprint())
    assert any(a['action']=='keep' for a in actions)
    assert sum(a['action']=='start' for a in actions)==1
    page.click('#behavior-stop')
    page.wait_for_selector('#deck-power:visible')
    assert not state['active'] and page.inner_text('#power-label')=='MOTION OFF'
    actions.clear()
    print('PASS fixed Bridge, single power slot, persistence, manual confirmation, expiry and stop')
    page.click('[data-page=head]')
    page.wait_for_selector('#behavior-panel')
    assert not actions
    page.click('[data-page=vision]')
    page.wait_for_selector('#live')
    for speed in [0,110]:
        station['car'].update(link='ok',age_ms=10,gear='D',state='moving' if speed else 'stopped',
                              speed_kph=speed,indicator='left',values_assumed=False)
        before=frames
        page.wait_for_timeout(750)
        assert frames>before and page.is_visible('#live')
        assert page.is_visible('#snapshot') and page.is_disabled('#save')
    print('PASS live image updates while stopped in Drive and at 110 km/h')
    station['car']=dict(link='not_set_up',found=[])
    page.click('[data-page=head]')
    def hear(text):
        page.evaluate("text=>rd01Voice({type:'heard',sure:1,text})",text)
        page.wait_for_timeout(350)
    def layout(name):
        overflow=page.evaluate("""()=>[...document.querySelectorAll('header,.page:not([hidden]) .panel,.page:not([hidden]) button,nav')].filter(e=>e.clientWidth&&(e.scrollWidth>e.clientWidth+3||e.scrollHeight>e.clientHeight+3)).map(e=>[e.id||e.className,e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight])""")
        if 'PREVIEWS' in os.environ:
            page.screenshot(path=os.path.join(os.environ['PREVIEWS'],name+'.png'))
        assert not overflow,overflow
    page.click('[data-behavior=desk]')
    page.wait_for_selector('[data-behavior=desk][aria-pressed=true]')
    state.update(tracking=dict(state='visible',people=1))
    page.wait_for_function("document.querySelector('#behavior-summary').textContent==='1 person in view'")
    assert 'Tap HOME' in page.inner_text('#behavior-event')
    layout('desk')
    page.click('#behavior-arm')
    page.click('#behavior-start')
    page.wait_for_selector('#behavior-stop')
    for count,label in [(1,'Following'),(2,'Centering'),(0,'Searching')]:
        state.update(tracking=dict(state='visible' if count else 'searching',people=count,direction='left'))
        page.wait_for_function("document.querySelector('#behavior-state').textContent==='"+label+"'")
        layout('desk-'+label)
    assert page.inner_text('#behavior-summary')=='Looking left'
    page.click('#behavior-stop')
    page.wait_for_selector('#behavior-stop',state='hidden')
    state.pop('tracking')
    actions.clear()
    print('PASS preview, follow, group, search and stop readouts')
    page.click('#behavior-tab')
    assert page.is_visible('#motor-panel')
    page.click('#behavior-tab')
    hear('droid')
    assert actions[-1]['action']=='call',actions
    hear('droid go to sleep')
    assert actions[-1]['action']=='sleep'
    hear('droid wake up')
    assert actions[-1]['action']=='wake'
    page.click('#behavior-arm')
    page.wait_for_selector('#behavior-confirm')
    page.click('#behavior-cancel')
    assert all(a['action']!='start' for a in actions)
    hear('droid driving mode')
    page.click('[data-page=head]')
    page.click('#behavior-arm')
    page.click('#behavior-start')
    page.wait_for_selector('#behavior-stop')
    page.wait_for_timeout(650)
    layout('driving')
    assert any(a['action']=='keep' for a in actions),actions
    hear('droid look left')
    hear('droid turn right forty five')
    hear('droid check the door')
    assert [a.get('view',a.get('bearing')) for a in actions if a['action']=='view']==['left',45,'door'],actions
    # Hit test in viewport coordinates so letterboxing or a shifted SVG cannot
    # turn a tap at the forward mark into a side command. All POSTs are mocked.
    for w,h in [(1108,727),(1280,800),(1920,1080)]:
        page.set_viewport_size(dict(width=w,height=h))
        for x,y,bearing in [(0,-185,0),(185,0,90),(0,185,180),(-185,0,270)]:
            point=page.eval_on_selector('#dial',"""(dial,pt)=>{
                const hit=new DOMPoint(...pt).matrixTransform(dial.getScreenCTM());
                return [hit.x,hit.y];
            }""",[x,y])
            before=len(actions)
            page.mouse.click(*point)
            page.wait_for_timeout(130)
            assert [a.get('bearing') for a in actions[before:] if a['action']=='view']==[bearing],(w,bearing,actions[before:])
    print('PASS all four head dial bearings at three tablet sizes')
    page.click('[data-page=game]')
    page.wait_for_timeout(550)
    assert actions[-1]['action']=='stop' and not state['active'],actions
    assert page.is_hidden('#behavior-stop')
    assert not errors,errors
    print('PASS behavior layout, speech, deliberate start, keepalive, full views, game transition stop')
    # Network and motor outages are independent. Model the Pi supervision
    # timeout on the server while requests cannot cross the network.
    page.click('[data-page=head]')
    page.click('#behavior-arm')
    page.click('#behavior-start')
    page.wait_for_selector('#behavior-stop')
    page.wait_for_timeout(400)
    actions.clear()
    network_down=True
    state.update(active=False,reason='Tablet supervision lost')
    page.wait_for_selector('body.offline',timeout=6000)
    assert not actions
    network_down=False
    page.wait_for_selector('#behavior-panel',timeout=6000)
    page.wait_for_function("!document.querySelector('#behavior-arm').disabled")
    page.wait_for_timeout(800)
    assert not actions,actions
    assert page.inner_text('#behavior-power')=='MOTION OFF'
    page.click('[data-page=vision]')
    before=frames
    page.wait_for_selector('#snapshot')
    page.wait_for_timeout(750)
    assert frames>before and not actions
    print('PASS lost station link during supervision, status and video returned without commands')
    page.click('[data-page=head]')
    page.click('#behavior-arm')
    page.click('#behavior-start')
    page.wait_for_selector('#behavior-stop')
    page.wait_for_timeout(400)
    actions.clear()
    ctl.update(state='HARD_FAULT',faults=['driver'],sensors_valid=False,reference_valid=False,yaw_deg=None)
    for text in ['Waiting for motor driver · motion off','Checking driver link · 7/10','Driver locked · inspect the connection']:
        state.update(active=False,issue=text,blocked=text,reason=None)
        page.wait_for_function("s=>document.querySelector('#behavior-reason').textContent===s",arg=text)
        assert page.is_disabled('#behavior-arm')
        assert page.inner_text('#behavior-power')=='MOTION OFF'
        layout('driver-outage')
    # A new boot after a lockout still needs a fresh explicit start.
    ctl.update(boot='1234abce',state='UNHOMED',faults=[],sensors_valid=True)
    state.update(issue=None,blocked=None,reason='Driver reconnected · start to home')
    page.wait_for_function("document.querySelector('#behavior-reason').textContent.includes('reconnected')")
    page.wait_for_timeout(800)
    assert all(a['action'] in ['keep','stop'] for a in actions),actions
    assert page.is_enabled('#behavior-arm') and page.is_hidden('#behavior-confirm')
    assert page.is_hidden('#behavior-stop') and page.inner_text('#behavior-home')=='Unverified'
    assert not errors,errors
    print('PASS driver recovery messages, lockout, no replay, deliberate rearm required')
    if apk and 'assets/copilot/drive-data.mjs' not in apk.namelist():
        page.click('[data-page=bridge]')
        assert page.is_hidden('#bench-open')
        page.evaluate("localStorage.removeItem('rd01-vehicle-motion')")
        actions.clear()
        installed=True
        ctl.update(state='READY',reference_valid=True,yaw_deg=0,hall_active=True)
        state.update(standalone=False,mode='driving',state='driving',reason=None,vehicle_ready=True)
        station['car']=dict(fitted=True,link='ok',gear='D',found=[],age_ms=10,values_assumed=True)
        page.reload()
        page.wait_for_selector('#bridge-camera #live')
        page.wait_for_function("document.querySelector('#power-label').textContent==='STARTING'")
        assert not state['active']
        page.click('#deck-power')
        page.wait_for_timeout(3500)
        assert not any(a['action']=='vehicle-start' for a in actions)
        assert page.inner_text('#power-label')=='MOTION OFF'
        page.reload()
        page.wait_for_selector('#bridge-camera #live')
        page.wait_for_timeout(1000)
        assert not state['active'] and page.inner_text('#power-label')=='MOTION OFF'
        page.click('#deck-power')
        page.wait_for_selector('#behavior-stop',timeout=6500)
        assert state['active']
        assert sum(a['action']=='vehicle-start' for a in actions)==1
        assert not any(a['action']=='start' for a in actions)
        page.click('#behavior-stop')
        page.wait_for_timeout(700)
        assert not state['active'] and page.inner_text('#power-label')=='MOTION OFF'
        assert not errors,errors
        print('PASS standard APK default vehicle countdown, cancel, persistent off, re-enable, auto-session and stop')
    if apk and 'assets/copilot/drive-data.mjs' in apk.namelist():
        # Use a deterministic synthetic reverse even when the private recording differs.
        actions.clear()
        installed=True
        state.update(standalone=True,mode='desk',state='attentive',reason=None)
        ctl.update(state='READY',reference_valid=True,yaw_deg=0,hall_active=True)
        station['car']=dict(link='not_set_up',found=[])
        page.route('**/drive-data.mjs',lambda route:route.fulfill(content_type='text/javascript',body="""
            export default {rows:[[50,0,'gear',{gear:'R'}],[90,51,'reverse',{reverse:true}]],
                count:2,last:8000};
        """))
        page.add_init_script("window.RD01Documents={commissioning(){},cockpitReady(){},scanAllowed(){return false}}")
        page.reload()
        page.click('#bench-open')
        page.click('#bench-preview')
        page.wait_for_function("document.getElementById('bench-result').textContent.includes('180°')")
        assert not actions and not state['active']
        page.click('#bench-end')
        page.click('#bench-open')
        page.click('#bench-live')
        page.wait_for_function("document.getElementById('bench-values').textContent.includes('Start head')")
        assert [a['action'] for a in actions]==['mode']
        page.click('#deck-power')
        page.click('#behavior-start')
        page.wait_for_function("document.getElementById('bench-result').textContent.includes('180°')")
        page.wait_for_timeout(450)
        assert [a['bearing'] for a in actions if a['action']=='view']==[180]
        assert state['active'] and page.is_visible('#bench-end')
        ctl['faults']=['driver']
        page.wait_for_function("document.getElementById('bench-title').textContent==='Station changed'")
        page.wait_for_timeout(400)
        assert not state['active'] and not errors,(state,errors)
        assert actions[-1]['action']=='stop'
        print('PASS isolated preview, operator start, deployed bearing response and controller fault stop')
    browser.close()
