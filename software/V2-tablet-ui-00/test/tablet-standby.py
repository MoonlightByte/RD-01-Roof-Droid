"""Exercise the shipped page with a virtual clock, fake microphone and no hardware."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'public'

def serve(route):
    path = urlsplit(route.request.url).path
    file = assets / ('index.html' if path == '/station' else path.lstrip('/'))
    if file.parent == assets and file.is_file():
        route.fulfill(path=file)
    else:
        route.abort()

mock = """
window.probe = {info:0,video:0,up:true, station:0, pictures:0, listening:[], writes:[], answers:[]};
window.RD01Voice = {
  listen(on) {
    probe.listening.push(on);
    queueMicrotask(()=>window.rd01Voice?.({type:on?'listening':'off'}));
  },
  state(){return probe.listening.at(-1)?'listening':'off'},
  say(s){probe.answers.push(s)}, hold(){}
};
const json = data=>({ok:true,status:200,headers:new Headers(),json:async()=>data});
const report = {
  schema:1, mode:{value:'under_way',source:'default'}, observations:[],events:[],
  camera:{fov_deg:66}, status:{schema:2,read_only:true,controller:null,alerts:[],
    camera:{status:'observing',counts:{}}}
};
window.fetch = async(path,opt={})=>{
  if(opt.method==='POST'){probe.writes.push(path);return new Response(null,{status:403});}
  if(path==='/api/info'){
    if(++probe.info===1)throw Error('Link interrupted during startup');
    return json({read_only:true,video:'jpeg-v1'});
  }
  if(path==='/api/video'){
    probe.video++;
    return new Response(null,{status:503});
  }
  if(path==='/api/station'){
    probe.station++;
    if(probe.up==='invalid')return json({schema:0});
    return probe.up?json(report):new Response(null,{status:503});
  }
  if(path==='/api/snapshot'){
    probe.pictures++;
    return new Response(null,{status:503});
  }
  throw Error(path);
};
"""
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    for muted in (False,True):
        page=browser.new_page(viewport={'width':1524,'height':1000})
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.clock.install()
        page.route('**/*',serve)
        page.add_init_script(mock + ("localStorage.setItem('rd01-voice','off');" if muted else ''))
        page.goto('http://localhost/station')
        page.clock.run_for(400)
        text=page.inner_text
        js=page.evaluate
        assert text('#connection').startswith('LINK ·'),(errors,text('#connection'))
        assert js('probe.pictures')>0
        # Missing head telemetry and camera alone must never trigger standby.
        page.clock.run_for(2100)
        assert text('#connection').startswith('LINK ·')
        js('probe.up=false')
        page.clock.run_for(2100)
        assert 'UNAVAILABLE' in text('#connection')
        page.clock.fast_forward(57000)
        assert 'UNAVAILABLE' in text('#connection')
        page.clock.run_for(3200)
        assert text('#connection')=='STANDBY',text('#connection')
        assert js("[...document.querySelectorAll('header,#statusbar')].every(n=>n.scrollWidth<=n.clientWidth+2)")
        assert text('#talk')==('MIC OFF' if muted else 'MIC PAUSED')
        assert not js('probe.listening.at(-1)')
        assert js("localStorage.getItem('rd01-voice')")==('off' if muted else None)
        before=js('probe')
        heartbeat=js('document.documentElement.dataset.rd01Heartbeat')
        js("rd01Voice({type:'heard',text:'droid parked',sure:1});probe.up='invalid'")
        page.clock.run_for(15100)
        after=js('probe')
        assert 2<=after['station']-before['station']<=4,(before,after)
        assert after['pictures']==before['pictures'] and not after['answers']
        assert heartbeat==js('document.documentElement.dataset.rd01Heartbeat')
        assert text('#connection')=='STANDBY'
        js('probe.up=true')
        page.clock.run_for(5400)
        assert text('#connection').startswith('LINK ·')
        assert js('probe.pictures')>after['pictures']
        assert js('probe.info')==2 and js('probe.video')>=1,js('probe')
        assert js('probe.listening.at(-1)')== (not muted)
        assert text('#talk')==('MIC OFF' if muted else 'MIC ON')
        count=js('probe.station')
        page.clock.run_for(1000)
        assert 3<=js('probe.station')-count<=5
        # A second outage and a user wake should not duplicate timers.
        js("probe.up=false")
        page.clock.run_for(2200)
        page.clock.fast_forward(61000)
        assert text('#connection')=='STANDBY'
        page.locator('#statusbar' if muted else '#talk').click()
        page.clock.run_for(250)
        assert 'UNAVAILABLE' in text('#connection')
        assert js('probe.listening.at(-1)')== (not muted)
        page.clock.fast_forward(55000)
        page.locator('[data-page="head"]').click()
        page.clock.run_for(6100)
        assert text('#connection')!='STANDBY'
        js("probe.up=true;dispatchEvent(new Event('online'))")
        page.clock.run_for(300)
        assert text('#connection').startswith('LINK ·') and not js('probe.writes')
        assert not errors,errors
        print('PASS', 'muted' if muted else 'mic on','standby, reduced polling, no camera polling, invalid report, automatic return, tap, reconnect, no POST')
        page.close()
    browser.close()
