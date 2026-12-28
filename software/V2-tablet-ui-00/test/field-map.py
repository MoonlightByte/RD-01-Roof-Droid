"""Exercise Maps from the signed APK without a Pi, a phone or any real geographic data."""
import os
from urllib.parse import urlsplit
from zipfile import ZipFile
from mimetypes import guess_type
from playwright.sync_api import sync_playwright
apk=ZipFile(os.environ['TEST_APK'])
errors=[]
def serve(route):
    r=route.request
    url=urlsplit(r.url)
    if url.hostname!='localhost' or r.method!='GET' or r.headers.get('x-rd01-position'):
        errors.append('Unexpected outbound request')
        return route.abort()
    if url.path=='/api/info':return route.fulfill(json=dict(read_only=True,simulation=False))
    if url.path.startswith('/api/'):return route.fulfill(status=503)
    name='index.html' if url.path=='/station' else url.path[1:]
    if 'assets/copilot/'+name not in apk.namelist():return route.abort()
    if name.endswith('.bin'): assets.append(name)
    route.fulfill(body=apk.read('assets/copilot/'+name),content_type=guess_type(name)[0] or 'application/octet-stream')
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport=dict(width=1524,height=1000,device_scale_factor=1.2))
    page.set_default_timeout(15000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.add_init_script("""window.phone={enabled:false};
      window.gpsDemand=[];window.RD01PhoneGps={navigating:(on,drive)=>gpsDemand.push(!on?0:drive?1000:2000),read:()=>JSON.stringify(phone),choose:()=>window.phone={enabled:true,state:'Waiting for GPS'}};
      window.RD01Location={read:()=>JSON.stringify({enabled:false,state:'Off'}),saved:()=>'{}'};
      window.RD01Documents={softwareScreen:()=>true};
      window.RD01Voice={listen(){},state:()=> 'listening',hold(){},say(){}};
      window.command=(text,type='heard')=>rd01Voice({text,type,sure:1});""")
    assets=[]
    page.add_init_script("""window.paints=[];window.RD01Documents.saveFrame=()=>{};
      const sent=new Map();
      const RealWorker=window.Worker;
      window.Worker=class extends RealWorker{
        constructor(...args){super(...args);this.addEventListener('message',({data})=>{
          const a=sent.get(data.id);
          if(a){paints.push({...a,elapsed:performance.now()-a.t});sent.delete(data.id)}
        })}
        postMessage(m,...r){
          if(m.op==='draw') sent.set(m.id,{t:performance.now(),three:m.view.three,scale:m.view.scale,preview:!!m.view.preview});
          super.postMessage(m,...r)
        }
      }""")
    if os.getenv('LOCAL_PAINT'):
        page.add_init_script('window.Worker=undefined')
    page.goto('http://localhost/station')
    page.wait_for_function("document.documentElement.dataset.cockpitReady==='ready'")
    page.click('#maps-tab')
    page.wait_for_function("document.querySelector('#nx-world').width>320",timeout=45000)
    page.evaluate("window.phone={enabled:true,fix:{x:16564,y:6973,precision:9,age:400,stamp:12000,speed:0,course:0}}")
    page.wait_for_selector('#nx-phone.ready')
    page.wait_for_timeout(1200)
    from hashlib import sha256
    from statistics import median
    def frame(tag):
        content = page.evaluate("document.querySelector('#nx-world').toDataURL()")
        assert len(content) > 50000
        print('frame',tag,sha256(content.encode()).hexdigest())
    frame('plan')
    if os.getenv('LOCAL_PAINT'):
        page.click('#nx-three')
        page.wait_for_timeout(1500)
        frame('perspective')
        assert not errors,errors
        browser.close()
        raise SystemExit(0)
    base=len(assets)
    count=page.evaluate('paints.length')
    for n in range(3):
        for control in ['three','in','out','two','in','out']:
            page.click('#nx-'+control)
            page.wait_for_function('(n)=>paints.length>n && !paints.at(-1).preview',arg=count)
            page.wait_for_timeout(220)
            count=page.evaluate('paints.length')
            if n==0 and control=='three':
                frame('perspective')
    assert base==len(assets)
    for three in [False,True]:
        times=[x['elapsed'] for x in page.evaluate('paints.slice(-18)') if x['three']==three]
        assert len(times)==9
        print('3D' if three else '2D','median',round(median(times),1))
    page.evaluate("""()=>{for(let i=0;i<6;i++)
        document.querySelector(i%2?'#nx-out':'#nx-in').click()}""")
    page.wait_for_timeout(1100)
    assert page.evaluate('paints.at(-1).preview===false')
    frame('settled')
    before=page.evaluate('paints.length')
    for v in [1,2,-1,2,-2]:
        page.evaluate('(v)=>{phone.fix.stamp+=1000;phone.fix.x+=v}',v)
        page.wait_for_timeout(1100)
    n=page.evaluate('paints.length')-before
    print('stationary draws',n)
    if page.evaluate("document.documentElement.dataset.mapPack==='2'"):
        assert n==1
    for i in range(3):
        page.evaluate('()=>{phone.fix.stamp+=1000;phone.fix.x+=8}')
        page.wait_for_timeout(1100)
    assert page.evaluate('paints.length')-before-n==3
    assert not errors,errors
    print('PASS larger displacements, stationary fixes, no file reads for repeated zoom, full resolution recovery')
    browser.close()
