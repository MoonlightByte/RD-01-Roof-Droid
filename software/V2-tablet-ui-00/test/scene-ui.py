"""Offline, deterministic Vision exercise using assets from the APK. No movement requests."""
from pathlib import Path
from sys import argv
from urllib.parse import urlsplit
from zipfile import ZipFile
from mimetypes import guess_type
from playwright.sync_api import sync_playwright

apk=ZipFile(argv[1])
seq=0
errors=[]
items=['backpack','dog']
def serve(route):
    global seq
    req=route.request
    path=urlsplit(req.url).path
    if req.method!='GET':
        errors.append(path)
        return route.abort()
    if path=='/api/info':
        return route.fulfill(json=dict(read_only=True,simulation=False,avc_continuous=True,video='avc-units-v1'))
    if path=='/api/station':
        seq+=1
        boxes=[dict(name=name,x=.08+i*.5,y=.22,w=.23,h=.36,confidence=.90) for i,name in enumerate(items)]
        ctl=dict(boot='abc123',reference_valid=False,sensors_valid=True,state='HALTED',faults=[],yaw_deg=0,age_ms=20,uptime_ms=1000,hall_ready=True)
        return route.fulfill(json=dict(schema=1,simulation=False,mode=dict(source='default',value='under_way'),
            status=dict(schema=2,read_only=True,controller=ctl,alerts=[],camera=dict(status='observing',counts={})),
            generated_mono_ms=seq*250,events=[],camera=dict(fov_deg=66,frame_age_ms=20),
            vision_v1=dict(sequence=seq,published_mono_ms=seq*250-20,detections=boxes),
            car=dict(link='not_set_up',found=[])))
    if path.startswith('/api/'):return route.fulfill(status=503)
    name='index.html' if path=='/station' else path[1:]
    file='assets/copilot/'+name
    if file not in apk.namelist():return route.abort()
    return route.fulfill(body=apk.read(file),content_type=guess_type(name)[0])

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport=dict(width=1108,height=727))
    page.set_default_timeout(6000)
    page.route('**/*',serve)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("""let seq=0; window.lines=[];
      window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){lines.push(s)}};
      window.RD01Documents={softwareScreen:()=>true,pairedVideo:()=>true,stopVideo(){},saveFrame(){},
        videoAvc(){},videoCodec:()=>'avc',videoStarting:()=>false,latestVideoSent:()=>200,
        bridgeBoxes:()=>true,stopBoxes(){},bridgeVideo(x,y,w,h,t){++seq;
        return JSON.stringify([seq,1,seq,seq,63000*seq,0,0,23,9,2,1,t-23,50,23,9,2,0])}};
      window.ask=text=>rd01Voice({type:'heard',text:'droid '+text,sure:.99});""")
    page.goto('http://localhost/station')
    page.wait_for_selector('html.native-video #picture')
    page.click('[data-page=vision]')
    page.wait_for_selector('#v-list b:text("Dog")')
    assert page.locator('#v-list b').count()==1
    page.evaluate("ask('show all objects')")
    page.wait_for_selector('#v-list b:text("Backpack")')
    assert page.locator('#boxes > div').count()==2
    page.evaluate("ask('do you see my backpack')")
    assert 'on the left' in page.evaluate('lines.at(-1)'),page.evaluate('lines')
    page.click('[data-scene=collection]')
    page.wait_for_selector('#scene-names .found')
    assert page.locator('#scene-names .found').count()==2
    assert page.locator('#scene-names li').count()==80
    items.clear()
    page.click('[data-scene=all]')
    page.wait_for_selector('#v-list b',state='detached')
    page.evaluate("ask('where is my backpack')")
    assert 'recently' in page.evaluate('lines.at(-1)')
    page.click('[data-scene=collection]')
    page.click('#scene-clear')
    page.click('#scene-clear')
    assert page.locator('#scene-names .found').count()==0
    page.click('[data-page=bridge]')
    assert not errors,errors
    print('PASS Road, All, legacy overlay, voice event dispatch, recent sighting, discovery and reset, no writes')
    browser.close()
