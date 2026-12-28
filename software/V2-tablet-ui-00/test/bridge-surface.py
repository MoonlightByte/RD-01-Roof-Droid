"""Verify the Bridge window stays open through the software WebView.
Pass an APK, or omit to test the working tree. No network or device access.
"""
from io import BytesIO
from mimetypes import guess_type
from pathlib import Path
from sys import argv
from urllib.parse import urlsplit
from zipfile import ZipFile

from PIL import Image
from playwright.sync_api import sync_playwright

public = Path(__file__).resolve().parents[1] / 'public'
apk = ZipFile(argv[1]) if len(argv) > 1 else None
writes = []
errors = []
sequence = 0
detected = False
continuous = False
legacy = []

def serve(route):
    global sequence
    req = route.request
    path = urlsplit(req.url).path
    if req.method != 'GET':
        writes.append(path)
        return route.abort()
    if path == '/api/info':
        return route.fulfill(json=dict(read_only=True, simulation=False, avc_units=True, avc_continuous=continuous, video='avc-units-v1' if continuous else 'jpeg-v1'))
    if path == '/api/station':
        sequence += 1
        ctl = dict(boot='abc123', reference_valid=False, sensors_valid=True,
                   state='READY', faults=[], yaw_deg=0, age_ms=20, uptime_ms=1000, hall_ready=True)
        return route.fulfill(json=dict(schema=1, simulation=False, mode=dict(source='default',value='under_way'),
            status=dict(schema=2, read_only=True, controller=ctl, alerts=[],
                        camera=dict(status='observing',counts={})),
            generated_mono_ms=sequence*250, events=[], camera=dict(fov_deg=66,frame_age_ms=20),
            observations=([dict(name='person',box=dict(x=.15,y=.1,w=.25,h=.6),confidence=.95,
                bearing_deg=None,age_ms=10)] if detected else []),car=dict(link='not_set_up',found=[])))
    if continuous and path in ('/api/video','/api/snapshot'):
        legacy.append(path)
    if path.startswith('/api/'):
        return route.fulfill(status=503)
    name = 'index.html' if path == '/station' else path[1:]
    if name not in files:
        return route.abort()
    data = apk.read('assets/copilot/'+name) if apk else (public/name).read_bytes()
    if name == 'index.html' and not apk:
        data = data.replace(b'<html lang="en">', b'<html lang="en" data-copilot="test">')
    return route.fulfill(body=data,content_type=guess_type(name)[0],headers={
        'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; "
          "img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; "
          "frame-ancestors 'none'; base-uri 'none'; form-action 'none'"})

files = {p.name for p in public.iterdir() if p.is_file()}
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport=dict(width=1280,height=840))
    page.set_default_timeout(8000)
    page.route('**/*',serve)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("""let seq=0;window.stampReads=0;
    window.codec='avc';window.waiting=false;window.rate=0;
    window.RD01Documents={softwareScreen:()=>true, pairedVideo:()=>true, stopVideo(){},
      videoAvc(rate){window.rate=rate},videoCodec:()=>window.codec,videoStarting:()=>window.waiting,
      latestVideoSent(){window.stampReads++;return 200},
      bridgeVideo(x,y,w,h,t){if(window.waiting)return ''; ++seq;
        return JSON.stringify([seq,1,seq,seq,63000*seq,0,0,23,9,2,window.codec==='avc'?1:2,t-23,50,23,9,2,0])}
    };
    if(location.hash==="#avconly")window.RD01Documents.saveFrame=()=>{};""")
    page.goto('http://localhost/station')
    for w,h in [(1280,840),(1108,727),(1524,1000)]:
        page.set_viewport_size(dict(width=w,height=h))
        page.wait_for_selector('html.native-video #picture')
        assert page.evaluate("""()=>getComputedStyle(document.body,'::before').backgroundImage==='none'""")
        box = page.locator('#picture').bounding_box()
        shot = Image.open(BytesIO(page.screenshot(omit_background=True))).convert('RGBA')
        for x in (.2,.5,.8):
            for y in (.3,.5,.7):
                pixel = shot.getpixel((int(box['x']+x*box['width']),int(box['y']+y*box['height'])))
                assert pixel[3] == 0, (w,h,x,y,pixel)
        assert page.locator('#map-toggle').is_visible()
        page.click('[data-page=vision]')
        page.wait_for_selector('html.native-video', state='detached')
        page.click('[data-page=bridge]')
        print('PASS transparent camera and Vision round trip', w,h)
    page.wait_for_function('window.stampReads>0')
    detected = True
    page.wait_for_selector('#boxes > div',state='attached')
    assert page.locator('#boxes > div').evaluate('d=>d.style.width')=='25%'
    assert page.locator('#boxes > div').evaluate('d=>d.style.left')=='15%'
    detected = False
    page.wait_for_selector('#boxes > div',state='detached')
    print('PASS dynamic detection geometry and removal with packaged content policy')
    assert page.evaluate("window.rate")==4
    page.locator("#camera-fps").filter(has_text="Android H.264").wait_for()
    page.evaluate("window.waiting=true")
    page.wait_for_selector('#live',state='hidden')
    page.wait_for_timeout(2600)
    assert page.locator('#camera-fps').is_hidden()
    page.evaluate("window.codec='jpeg';window.waiting=false")
    page.locator("#camera-fps").filter(has_text="Android JPEG").wait_for()
    assert page.locator('#camera-fps').is_visible()
    print('PASS Bridge codec, Live and FPS during native handover')
    assert not errors and not writes,(errors,writes)
    continuous = True
    page.evaluate("location.hash='avconly'")
    page.reload()
    page.wait_for_selector('html.native-video #picture')
    page.set_viewport_size(dict(width=1524,height=1000))
    for name in ['bridge','vision','head','health','bridge']:
        page.click('[data-page='+name+']')
        page.wait_for_timeout(420)
        box=page.locator('#picture').bounding_box()
        shot=Image.open(BytesIO(page.screenshot(omit_background=True))).convert('RGBA')
        pixel=shot.getpixel((int(box['x']+.5*box['width']),int(box['y']+.5*box['height'])))
        assert pixel[3]==0,(name,box,pixel)
        assert page.locator('html.native-video').count()==1
        print('PASS AVC output window',name,round(box['width']),round(box['height']))
    assert not legacy and not errors,(legacy,errors)
    page.click('#maps-tab')
    page.wait_for_selector('body.nav-open #mini #picture')
    page.wait_for_selector("#nx-world[width]:not([width='300'])",timeout=15000)
    assert page.locator("#nx-world").evaluate("canvas=>canvas.width")>320
    page.wait_for_timeout(800)
    box=page.locator('#picture').bounding_box()
    shot=Image.open(BytesIO(page.screenshot(omit_background=True))).convert('RGBA')
    pixel=shot.getpixel((int(box['x']+.5*box['width']),int(box['y']+.5*box['height'])))
    assert pixel[3]==0,('map',box,pixel)
    print('PASS native Maps video window',round(box['width']),round(box['height']))
    page.click('#nx-exit')
    page.wait_for_selector('#bridge-camera #picture')
    page.evaluate("""()=>{
      window.pushed=true;window.boxStops=0;
      RD01Documents.bridgeBoxes=()=>window.pushed;
      RD01Documents.stopBoxes=()=>window.boxStops++;
    }""")
    detected=True
    for name in ('bridge','vision'):
        page.click('[data-page='+name+']')
        page.evaluate('window.pushed=false')
        page.wait_for_selector('#boxes > div',state='attached')
        page.evaluate('window.pushed=true')
        page.wait_for_selector('#boxes > div',state='detached')
        assert page.locator('html.native-video').count()==1
    page.click('[data-page=health]')
    page.wait_for_function('window.boxStops>0')
    detected=False
    page.click('[data-page=bridge]')
    assert not legacy and not errors,(legacy,errors)
    print('PASS native box handoff, feed loss and recovery on Bridge and Vision, previews release the reader')
    game_result=page.evaluate("""async()=>{
      const {createGame}=await import('/game.mjs');
      const els={}, el=id=>els[id]??=document.createElement(id==='game-canvas'?'canvas':'div');
      const canvas=el('game-canvas');
      Object.assign(canvas.style,{width:'640px',height:'360px'});
      document.body.append(canvas);
      const ctx=canvas.getContext('2d');
      let calls=0,legacy=0;
      const original=CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage=function(){legacy++;};
      const sample=()=>{calls++;return [255,0,0,255]};
      const game=createGame({el,report:()=>({observations:[{name:'car',box:{x:.4,y:.4,w:.2,h:.2}}]}),
        say(){},holdMic(){},visible:()=>true,allowed:()=>true,visuals:()=>true,sound:()=>null,
        canFollow:()=>false,headDeg:()=>null,cameraFrame:()=>({canvas:{width:1280,height:720},at:performance.now(),sample})});
      try{
        game.phrase('car hunt');
        await new Promise(resolve=>setTimeout(resolve,600));
        const transparent=ctx.getImageData(120,100,1,1).data[3]===0;
        return {calls,legacy,transparent,active:game.traffic()};
      }finally{
        game.stop();CanvasRenderingContext2D.prototype.drawImage=original;canvas.remove();
      }
    }""")
    assert game_result['active'] and game_result['calls'] and game_result['transparent'] and not game_result['legacy'],game_result
    assert not errors, errors
    print('PASS camera game uses native colour samples and transparent overlay',game_result)
    browser.close()
