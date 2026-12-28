"""Run the real tablet page against a local mock. No device connection."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]/'public'
controller=dict(state='UNCOMMISSIONED',reference_valid=False,sensors_valid=True,
                yaw_deg=None,faults=[],hall_ready=True,hall_active=False,boot='1234abcd',
                age_ms=10,uptime_ms=70000,temperature_valid=True,temperature_c=22)
station=dict(schema=1,mode=dict(value='under_way',source='default'),observations=[],
             camera=dict(fov_deg=66),events=[],car=dict(link='not_set_up',found=[]),
             status=dict(schema=2,read_only=True,controller=controller,alerts=[],
                         camera=dict(status='observing',counts={})),
             head_position=dict(fresh=True,commissioning=True,basis='vehicle',yaw_deg=8.219))
posts=[]
errors=[]
reject=True

def respond(route):
    path=urlsplit(route.request.url).path
    if route.request.method=='POST':
        posts.append(path)
        if path=='/api/station/mode' and not reject:
            station['mode']=dict(value=route.request.post_data_json['mode'],source='pilot')
            return route.fulfill(json=station['mode'])
        return route.fulfill(status=403,body='Denied')
    if path=='/api/info':
        return route.fulfill(json=dict(read_only=station['status']['read_only'],simulation=station.get('simulation',False)))
    if path=='/api/station':
        return route.fulfill(json=station)
    asset=root/('index.html' if path=='/station' else path.lstrip('/'))
    if asset.parent==root and asset.is_file():
        return route.fulfill(path=asset)
    route.fulfill(status=404)

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport=dict(width=1524,height=1000))
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',respond)
    page.add_init_script("""window.answers=[];window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){answers.push(s)}};
    window.RD01Documents={save(name,data){window.saved=[name,JSON.parse(atob(data))]}};""")
    page.goto('http://localhost/station')
    page.wait_for_timeout(650)
    def check():
        assert not errors,errors
    def hear(text):
        page.evaluate("s=>rd01Voice({type:'heard',sure:1,text:'droid '+s})",text)
        page.wait_for_timeout(85)
        check()
        return page.evaluate('answers.at(-1)')
    check()
    assert page.inner_text('#b-head')=='UNVERIFIED',page.inner_text('#statusbar')
    original=station['head_position']
    station['head_position']=dict(original,anchor='reference',step_count=0,hall_passes=0,yaw_deg=359.963)
    controller['sensors_valid']=False
    station['status']['alerts']=[dict(id='sensors-unavailable',severity='critical',text='Input warning')]
    page.wait_for_function("document.getElementById('h-target').textContent==='SAVED · UNVERIFIED'",timeout=3000)
    assert 'Driver status missing' in page.text_content('#status-text')
    assert page.inner_text('#status-word')=='WARNING'
    hear('show head')
    assert page.is_visible('#p-head')
    for button in ['acquire','centre','recover','sweep','lamp-on','stop','disable']:
        assert page.is_disabled('#'+button),button
    # A monitor with no companion: the view and HOME buttons send nothing.
    for button in ['#p-head [data-look=left]','#p-head [data-look=rear]','#head-home']:
        page.click(button)
    # Exercise the dial's pointer handler. A recalled position must never
    # grant motion control or supply a verified bearing.
    page.locator('#dial').evaluate("""dial=>{
        const p=new DOMPoint(180,0).matrixTransform(dial.getScreenCTM());
        dial.dispatchEvent(new PointerEvent('pointerup',{clientX:p.x,clientY:p.y}));
    }""")
    for phrase in ['look left','look right','look ahead','look behind','turn left thirty','turn around']:
        assert 'cannot turn' in hear(phrase),phrase
    assert 'unverified' in hear('where are you facing')
    assert 'Monitor only' in hear('stop')
    assert not posts,posts
    print('PASS monitor state with saved estimate, disabled controls, dial and voice sent no requests')
    controller['hall_ready']=False
    page.wait_for_function("document.getElementById('status-text').textContent==='Input warning'",timeout=3000)
    controller.update(hall_ready=True,sensors_valid=True)
    station['status']['alerts']=[]
    station['head_position']=original
    page.wait_for_function("document.getElementById('h-target').textContent==='UNVERIFIED'",timeout=3000)
    for word,tab in [('camera','vision'),('head','head'),('diagnostics','health'),('link','link'),('car','car'),('play','game'),('bridge','bridge')]:
        hear('show '+word)
        page.wait_for_timeout(210)
        assert page.is_visible('#p-'+tab)
        print(tab,'overflow',page.evaluate("""()=>[...document.querySelectorAll('header, .page:not([hidden]) .panel, .page:not([hidden]) button, nav')].filter(e=>e.clientWidth&&(e.scrollWidth>e.clientWidth+3||e.scrollHeight>e.clientHeight+3)).map(e=>[e.id||e.className,e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight])"""))
    assert 'Monitor only' in hear('stop')
    assert 'unverified' in hear('status')
    assert 'unverified' in hear('where are you facing')
    assert 'Connected' in hear('are you connected')
    assert hear('help')==hear('repeat that')
    assert not posts,posts
    assert 'rejected' in hear('parked')
    assert hear('repeat')=='Mode change rejected.'
    assert posts==['/api/station/mode']
    reject=False
    assert hear('parked')=='Parked.'
    station['mode']=dict(value='parked',source='car')
    page.wait_for_timeout(600)
    assert 'follows the car' in hear('driving')
    assert posts==['/api/station/mode']*2
    hear('show health')
    page.click('#export')
    page.wait_for_function("window.saved?.[1]?.status?.schema===2",timeout=2500)
    station['status']['controller']=None
    page.wait_for_timeout(600)
    assert 'No head controller' in hear('status')
    station['status']['controller']=dict(controller,reference_valid=True,yaw_deg=90)
    page.wait_for_timeout(600)
    assert '90 degrees right' in hear('where are you facing')
    assert len(posts)==2
    check()
    print('PASS navigation, replies, monitor stop, repeat, rejected and car-owned mode, export, heading, missing controller')
    # A separate game instance uses synthetic bearings and a recording turn hook.
    turns=page.evaluate("""async()=>{
        const {createGame}=await import('/game.mjs');
        const turns=[],elements={};
        let enabled=true;
        const wait=ms=>new Promise(r=>setTimeout(r,ms));
        const g=createGame({el:id=>elements[id]??=document.getElementById(id).cloneNode(true),
          unlock(){},sound:()=>null,say(){},holdMic(){},headDeg:()=>0,turn:a=>turns.push(a),
          canFollow:()=>enabled,canTurn:()=>true,token:()=>'',visible:()=>false,visuals:()=>false,
          report:()=>({observations:[{name:'car',box:{x:.5,y:.5,w:.1,h:.1},bearing_deg:45}]})});
        g.phrase('car hunt');await wait(300);g.phrase('lock on');await wait(1300);
        const locked=turns.length;
        enabled=false;g.phrase('follow it');enabled=true;await wait(250);
        const denied=turns.length;
        g.phrase('follow it');await wait(250);
        enabled=false;await wait(300);enabled=true;await wait(1600);
        g.phrase('end game');
        return [locked,denied,...turns];
    }""")
    assert turns==[0,0,45],turns
    print('PASS visual lock sends no turn, denied follow stays off, explicit follow only, authority loss cancels')
    check()
    # Delay the HTTP response separately from the controller's serial ACK.
    # The browser must discard an Enable superseded by Halt or page dismissal.
    station['status'].update(read_only=False,control=dict(
        can_acquire=True,session_active=False,session_ready=False,actions={}))
    station['status']['controller']=dict(controller,state='UNHOMED')
    station['simulation']=True
    page.add_init_script("""{
        const real=window.fetch;
        window.commands=[];
        window.fetch=(url,args)=>{
          if(!String(url).startsWith('/api/control/'))return real(url,args);
          const route=url.split('/').pop(),body=JSON.parse(args.body);
          commands.push(body.action||route);
          if(route==='acquire')return new Promise(resolve=>{
            window.finishEnable=()=>resolve(Response.json({lease:'test',server_mono_ms:42}));
          });
          return Promise.resolve(Response.json({status:'accepted'}));
        };
    }""")
    page.reload()
    page.click('[data-page="head"]')
    def enabled():
        page.locator('#acquire:enabled').wait_for(timeout=3500)
        check()
    enabled()
    assert page.evaluate('commands')==[]
    for event,want in [('halt',['acquire','STOP','release']),('hide',['acquire','release'])]:
        page.evaluate('commands.length=0')
        page.click('#acquire')
        assert page.is_disabled('#acquire')
        if event=='halt':
            page.click('#stop')
        else:
            page.evaluate("window.dispatchEvent(new Event('pagehide'))")
        page.evaluate('finishEnable()')
        enabled()
        page.wait_for_timeout(550)
        assert page.evaluate('commands')==want,page.evaluate('commands')
    print('PASS no automatic Enable, late Enable discarded after Halt and page hide, retry available')
    browser.close()
