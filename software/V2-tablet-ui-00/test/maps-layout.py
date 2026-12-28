"""Check chart coverage, alignment and hit testing in source or TEST_APK. No hardware."""
import os
from mimetypes import guess_type
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]/'public'
apk=ZipFile(os.environ['TEST_APK']) if 'TEST_APK' in os.environ else None
errors=[]

def serve(route):
    path=urlsplit(route.request.url).path
    assert route.request.method=='GET'
    if path=='/api/info':
        return route.fulfill(json=dict(read_only=True,simulation=False))
    if path.startswith('/api/'):
        return route.abort()
    name='index.html' if path=='/station' else path[1:]
    data=apk.read('assets/copilot/'+name) if apk else (root/name).read_bytes()
    route.fulfill(body=data,content_type=guess_type(name)[0])

def check_edges(page):
    # Sample the canvas itself so the zoom controls and footer cannot hide a blank band.
    result=page.eval_on_selector('#route-chart',"""canvas=>{
      const g=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
      const spread=data=>{
        const colors=new Set();
        for(let i=0;i<data.length;i+=4)colors.add((data[i]<<16)|(data[i+1]<<8)|data[i+2]);
        return colors.size;
      };
      return [[2,0,1,h],[w-3,0,1,h],[0,2,w,1],[0,h-3,w,1]]
        .map(box=>spread(g.getImageData(...box).data));
    }""")
    assert min(result)>12,result

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    p=browser.new_page(viewport=dict(width=1108,height=727),device_scale_factor=1.375)
    p.set_default_timeout(6000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',serve)
    p.add_init_script("""window.RD01Location={
      read:()=>JSON.stringify({enabled:false,state:'Off'}),saved:()=>'{}',
      rememberPoint:(key,x,y)=>{window.savedPoint=[x,y];return 'OK'}
    }""")
    p.goto('http://localhost/station')
    p.click('#maps-tab');p.click('#nx-trips');p.click('[data-desk=route]')
    p.wait_for_selector('body.monitor #route-chart')
    p.wait_for_function("document.querySelector('#gps-label').textContent==='Location off'")
    p.evaluate("async()=>{await import('./routes.mjs'); await document.fonts.ready}")
    for w,h in [(1108,727),(1280,800),(1280,720),(1024,768)]:
        p.set_viewport_size(dict(width=w,height=h))
        p.wait_for_function("""()=>{const c=document.querySelector('#route-chart');
            return Math.round(c.getBoundingClientRect().width*devicePixelRatio)===c.width}""")
        box=lambda selector:p.locator(selector).bounding_box()
        chart,planner=box('#route-chart'),box('#route-panel')
        assert all(abs(chart[k]-planner[k])<1 for k in ['y','height'])
        assert all(abs(box('#route-origin')[k]-box('#choose-place')[k])<1 for k in ['x','width','height'])
        assert p.is_hidden('#drive-desk>.atabs') and p.is_visible('#statusbar')
        assert p.eval_on_selector('#route-panel','e=>e.scrollHeight<=e.clientHeight+1 && e.scrollWidth<=e.clientWidth+1')
        check_edges(p)
        p.click('#show-charge')
        assert p.is_visible('#charge-detail') and box('#route-chart')==chart
        p.click('#show-charge')
        print('PASS',w,h,'chart fills all four edges, aligned controls and stable charging panel')
    p.set_viewport_size(dict(width=1108,height=727))
    p.click('#route-fit')
    chart=box('#route-chart')
    assert abs(chart['width']/chart['height']-1.3296)<.001,chart
    p.mouse.click(chart['x']+.25*chart['width'],chart['y']+.5*chart['height'])
    p.click('#pin-work')
    x,y=p.evaluate('window.savedPoint')
    assert abs(x-9000)<65 and abs(y-11250)<50,(x,y)
    p.click('#clear-route')
    p.select_option('#route-origin','area0')
    p.select_option('#choose-place','area3')
    p.click('#set-route')
    p.wait_for_function("document.querySelector('#route-heading').textContent.includes(' mi')")
    check_edges(p)
    p.click('#route-in')
    for direction in (-1,1):
        p.mouse.move(chart['x']+chart['width']/2,chart['y']+chart['height']/2)
        p.mouse.down()
        p.mouse.move(chart['x']+chart['width']*(.5+direction),chart['y']+chart['height']*(.5+direction),steps=4)
        p.mouse.up()
        check_edges(p)
    p.click('#route-fit')
    check_edges(p)
    p.click('#route-places')
    assert p.is_visible('#desk-settings') and p.is_visible('#drive-desk>.atabs')
    p.click('[data-desk=route]')
    assert p.is_visible('#route-chart')
    assert not errors,errors
    print('PASS fractional scale pin, route, zoom, pan limits, fit and return from Maps settings')
    browser.close()
