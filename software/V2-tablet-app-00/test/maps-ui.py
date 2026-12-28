"""Exercise the installed web assets with local, simulated location. No vehicle calls."""
import os
from pathlib import Path
from zipfile import ZipFile
from mimetypes import guess_type
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
app=Path(__file__).resolve().parents[1]
apk=ZipFile(os.getenv('TEST_APK',app/'out'/'copilot.apk'))
errors=[];posts=[]
def serve(route):
    path=urlsplit(route.request.url).path
    if route.request.method!='GET':posts.append(path)
    if path.startswith('/api/'):return route.abort()
    name='index.html' if path=='/station' else path[1:]
    return route.fulfill(body=apk.read('assets/copilot/'+name),content_type=guess_type(name)[0])
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    p=browser.new_page(viewport=dict(width=1108,height=727))
    p.set_default_timeout(25000)
    p.route('**/*',serve)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("""localStorage.setItem('rd01-voice','on');window.answers=[];
      Date.now=()=>new Date(2026,11,16,17,0).getTime();
      window.RD01Voice={listen(){},hold(){},state:()=> 'listening',say:s=>answers.push(s)};
      window.RD01Documents={}; window.ack=0;
      window.RD01Location={read:()=>JSON.stringify({enabled:true,state:'GPS',source:'GPS',fix:window.stale?null:{x:20850,y:6900,stamp:900000,age:20,precision:6,speed:0}}),
        saved:()=>JSON.stringify({home:{x:5680,y:13280},work:{x:20850,y:6900}}),
        pending:()=>JSON.stringify(window.batch||[]),acknowledge:stamp=>{window.ack=stamp; window.batch=[];},
        rememberPoint:()=> 'OK', record(){}};
      window.hear=text=>rd01Voice({type:'heard',sure:1,text});""")
    p.goto('http://localhost/station')
    p.wait_for_selector('#pilot-seen')
    assert not p.locator('#bridge-map').count()
    assert not p.is_visible('#trip-strip')
    p.evaluate("hear('yes')")
    assert not p.evaluate('answers.length')
    p.wait_for_function("answers.includes('Heading home?')")
    p.wait_for_selector('#pilot-yes')
    assert p.inner_text('#msg-bridge')=='Heading home?'
    p.evaluate("hear('yes')")
    p.wait_for_function("document.querySelector('#guide-main').textContent==='Home'")
    assert p.is_visible('#trip-strip') and p.is_hidden('#pilot-yes')
    p.evaluate("hear('droid how far to go')")
    assert 'miles to Home' in p.evaluate('answers.at(-1)'),p.evaluate('answers')
    p.evaluate("hear('droid end route')")
    p.evaluate("hear('yes')")
    assert p.evaluate('answers.at(-1)')=='Route ended.'
    p.wait_for_timeout(3300)
    assert p.evaluate("answers.filter(t=>t==='Heading home?').length")==1
    p.evaluate("hear('droid show maps')")
    assert p.is_visible('#desk-route') and not p.is_visible('#charge-detail')
    p.wait_for_selector('#flight-nav')
    p.click('#nx-exit')
    p.click('#maps-tab');p.click('#nx-trips')
    assert p.is_visible('#desk-summary') and p.inner_text('#screen-name')=='MAPS'
    p.click('[data-page=bridge]');p.click('#maps-tab')
    assert p.is_visible('#desk-route') and p.inner_text('#screen-name')=='MAPS'
    p.wait_for_function("document.getElementById('nx-road').textContent!=='Loading map…'")
    p.click('#nx-open');p.click('#nx-options');p.click('#nx-local')
    p.evaluate("window.stale=true")
    p.wait_for_timeout(1500)
    p.select_option('#route-origin','area0');p.select_option('#choose-place','area3');p.click('#set-route')
    p.wait_for_function("document.querySelector('#route-heading').textContent.includes('mi')")
    assert 'Preview' in p.inner_text('#gps-label')
    p.click('#route-chart',position={'x':240,'y':210})
    assert p.is_visible('#pin-work')
    p.click('[data-page=bridge]')
    assert p.is_visible('#trip-strip') and p.is_hidden('#route-chart')
    p.click('#trip-strip')
    assert p.is_visible('#route-chart')
    p.evaluate("hear('droid camera first')")
    assert p.is_visible('#p-bridge') and p.is_hidden('#route-chart')
    p.evaluate("hear('droid map first')")
    assert p.is_visible('#route-chart')
    p.evaluate("localStorage.setItem('rd01-main-panel','map')")
    p.reload()
    p.wait_for_selector('#pilot-seen')
    assert not p.is_visible('#route-chart')
    p.click('[data-page=game]')
    assert p.is_visible('#fleet-launch')
    assert not errors and not posts,(errors,posts)
    print('PASS offline work departure, scoped yes, distance, cancel, voice maps, manual route, pin, route summary, map voice shortcuts, camera default, Fleet Duel')
    p.evaluate("""()=>{window.stale=true;window.batch=Array.from({length:110},(_,i)=>({x:6000+Math.min(i,20)*34,y:13000,
      age:10,stamp:1000+i*2000,precision:7,speed:i<20?15:0,at:Date.now()-230000+i*2000}));
      document.dispatchEvent(new Event('visibilitychange'));}""")
    p.wait_for_function('window.ack===219000')
    assert p.evaluate("JSON.parse(localStorage.getItem('rd01-atlas-v1')).history.length")==1
    assert p.evaluate("JSON.parse(localStorage.getItem('rd01-atlas-v1')).points")==5
    assert not errors and not posts,(errors,posts)
    print('PASS background batch imported once and trip scored from Play without input')
    browser.close()
