"""The picture note tells a weak link from a camera that is still starting.
Pass an APK, or omit to test the working tree. No network or device access.
"""
from mimetypes import guess_type
from pathlib import Path
from sys import argv
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import sync_playwright

public = Path(__file__).resolve().parents[1] / 'public'
apk = ZipFile(argv[1]) if len(argv) > 1 else None
writes = []
errors = []
sequence = 0
detected = False
continuous = True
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
    page = browser.new_page(viewport=dict(width=1524,height=1000))
    page.set_default_timeout(8000)
    page.route('**/*',serve)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("""let seq=0;window.waiting=true;window.late=false;window.dead=false;
    window.RD01Documents={softwareScreen:()=>true,pairedVideo:()=>true,stopVideo(){},saveFrame(){},
      videoCodec:()=>'avc',videoStarting:()=>window.waiting,videoLate:()=>window.late,latestVideoSent:()=>200,
      bridgeVideo(x,y,w,h,t){if(window.dead)return 'failed';if(window.waiting)return '';++seq;
        return JSON.stringify([seq,1,seq,seq,63000*seq,0,0,23,9,2,1,t-23,50,23,9,2,0])}};""")
    page.goto('http://localhost/station',wait_until='domcontentloaded')
    note=lambda text:page.wait_for_function("t=>!document.querySelector('#frame-note').hidden&&document.querySelector('#live').hidden&&document.querySelector('#frame-note').textContent===t",arg=text)
    live=lambda:page.wait_for_function("()=>document.querySelector('#frame-note').hidden&&!document.querySelector('#live').hidden")
    put=lambda **k:page.evaluate("o=>Object.assign(window,o)",k)
    note('Connecting to camera…')
    put(late=True);note('Weak Wi-Fi · video delayed')
    put(waiting=False);live()
    put(waiting=True);note('Weak Wi-Fi · video delayed')
    put(late=False);note('Video paused · reconnecting…')
    put(waiting=False);live()
    put(dead=True,late=True);note('Weak Wi-Fi · video delayed')
    put(dead=False);live()
    # An app without the new call still says something true.
    page.evaluate("()=>{delete RD01Documents.videoLate;window.waiting=true}");note('Video paused · reconnecting…')
    assert not errors and not writes,(errors,writes)
    browser.close()
print('PASS connecting, weak link, reconnecting and live are told apart; the note hides as soon as video is live')
