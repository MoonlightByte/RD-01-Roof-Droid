"""Read the signed APK directly. Exercise cold offline start, legacy Pi, local vision and recovery."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
from urllib.parse import urlsplit
from zipfile import ZipFile
from mimetypes import guess_type
from playwright.sync_api import sync_playwright

app=Path(__file__).resolve().parents[1]
ui=app.parent/'V2-tablet-ui-00'/'public'
apk=ZipFile(app/'out'/'copilot.apk')
# Verify the complete signed map payload using the production decoder. The
# original single-file binaries and the APK chunks have different wire layouts.
with TemporaryDirectory() as tmp:
    for name in apk.namelist():
        if name.startswith('assets/copilot/socal-') and name.endswith('.bin'):
            (Path(tmp)/Path(name).name).write_bytes(apk.read(name))
    subprocess.run(['node',str(app/'test/map-roundtrip.mjs'),tmp],check=True)
for path in ui.iterdir():
    if path.is_file() and path.name!='index.html' and not path.match('socal-*.bin'):
        assert apk.read('assets/copilot/'+path.name)==path.read_bytes(),path.name

errors=[]
writes=[]
documents=[]
requests=[]
ambient=[]
stage='offline'
frame=0
def serve(route):
    global frame
    req=route.request
    path=urlsplit(req.url).path
    if req.method!='GET':
        writes.append(path)
        return route.fulfill(status=403)
    if not path.startswith('/api/'):
        if path=='/station':
            documents.append(path)
        name='index.html' if path=='/station' else path[1:]
        return route.fulfill(body=apk.read('assets/copilot/'+name),content_type=guess_type(name)[0])
    if stage=='offline':
        return route.abort()
    if path=='/api/info':
        return route.fulfill(json=dict(read_only=True,simulation=False,revision='unrelated'))
    if path!='/api/station':
        return route.fulfill(status=503)
    requests.append(req.headers.get('x-rd01-vision'))
    ambient.append(req.headers.get('x-rd01-lux'))
    frame+=1
    ctl=dict(boot='abc123',reference_valid=True,sensors_valid=True,state='READY',
             faults=[],yaw_deg=180,age_ms=20,uptime_ms=1000,hall_ready=True)
    report=dict(schema=1,simulation=False,mode=dict(source='car',value='under_way'),
        status=dict(schema=2,read_only=True,controller=ctl,alerts=[],camera=dict(status='observing',counts={'person':1})),
        generated_mono_ms=frame*250,events=[],camera=dict(fov_deg=66,frame_age_ms=20),
        car=dict(link='ok',age_ms=20,found=[],gear='R',reverse=True,age=dict(gear=20,reverse=20),values_assumed=False))
    if stage=='desk':
        ctl['yaw_deg']=328.054
        report['car']=dict(link='not_set_up',found=[])
        report['mode']=dict(source='default',value='under_way')
        report['status']['camera']['counts']={'car':1,'person':1}
        report['vision_v1']=dict(published_mono_ms=frame*250-20,sequence=frame,
            detections=[dict(x=.8,y=.1,w=.15,h=.4,name='car',confidence=.9),
                        dict(x=.09375,y=0,w=.56484375,h=1,name='person',confidence=.73)])
    elif stage=='legacy':
        report.update(observations=[])
    elif stage=='mismatch':
        report.update(observations=[])
        report['status'].update(read_only=False,control=dict(can_acquire=True,actions={'yaw':True}))
    else:
        report.update(vision_v1=dict(published_mono_ms=frame*250-20,sequence=frame,
            detections=[dict(x=.4,y=.1,w=.2,h=.8,name='person',confidence=.9)]))
    return route.fulfill(json=report,headers={'X-RD01-UI':'another-build'})

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport=dict(width=1108,height=727))
    page.set_default_timeout(6000)
    page.route('**/*',serve)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("""window.answers=[];window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(s){answers.push(s)}};
      window.RD01Documents={ambientLux(){return 31},save(name,value){window.saved=JSON.parse(atob(value))}};""")
    page.goto('http://localhost/station')
    page.wait_for_selector('#local-tools')
    assert page.evaluate("document.documentElement.dataset.cockpitReady==='ready'")
    page.click('#local-link')
    assert page.is_visible('#voice-settings')
    page.click('#test-speech')
    assert 'Speech test complete' in page.evaluate('answers.at(-1)')
    for name in ('droid', 'r d zero one', 'r d oh one'):
        page.evaluate("prefix=>rd01Voice({type:'heard',sure:1,text:prefix+' what time is it'})",name)
        assert page.evaluate("answers.at(-1).startsWith('It’s ')")
    # Exercise the actual local droid audio graph with a short in-memory test tone.
    import io, base64, math, struct, wave
    wavefile=io.BytesIO()
    with wave.open(wavefile,'wb') as tone:
        tone.setparams((1,2,16000,0,'NONE',''))
        tone.writeframes(b''.join(struct.pack('<h',int(7000*math.sin(i*.16))) for i in range(4000)))
    page.evaluate("()=>{window.results=[];RD01Voice.classicResult=(key,state)=>results.push([key,state])}")
    page.evaluate("b64=>rd01VoiceAudio(b64,'one')",base64.b64encode(wavefile.getvalue()).decode())
    page.evaluate("()=>rd01VoiceAudio('bad','two')")
    assert page.evaluate("results")==[['one','playing'],['two','unavailable']]
    # A syntactically valid but silent WAV must not count as spoken audio.
    sample=base64.b64encode(wavefile.getvalue()).decode()
    silent=base64.b64encode(wavefile.getvalue()[:-8000]+bytes(8000)).decode()
    page.evaluate("b64=>rd01VoiceAudio(b64,'silent')",silent)
    assert page.evaluate('results.at(-1)')==['silent','unavailable']
    page.evaluate("""b64=>Promise.all([rd01VoiceAudio(b64,'old'),rd01VoiceAudio(b64,'new')])""",sample)
    assert sorted(page.evaluate("results.slice(-2)"))==[['new','playing'],['old','cancelled']]
    page.click('#sound')
    page.evaluate("b64=>rd01VoiceAudio(b64,'muted')",sample)
    assert page.evaluate("results.at(-1)")==['muted','cancelled']
    page.click('#sound')
    print('PASS Classic output signal, corrupt and silent audio fallback, replacement and mute')
    print('PASS local time, three wake phrases and direct speech')
    for tab in ['vision' ,'head','health','vehicle','game','link','bridge']:
        page.click('[data-page='+tab+']')
        assert page.is_visible('#p-'+tab)
        assert page.is_disabled('#acquire') and page.is_disabled('#stop')
    assert not writes and not errors,(writes,errors)
    print('PASS offline launch, navigation, speech routing, no controls')
    page.evaluate("rd01LocalLink(true)")
    assert 'Wi-Fi connected' in page.inner_text('#power-stage')
    assert '1/5' in page.inner_text('#power-time')
    assert page.is_disabled('#acquire') and page.is_disabled('#stop')
    page.evaluate("rd01LocalLink(false)")
    assert 'Waiting for RD01 Wi-Fi' in page.inner_text('#power-stage')
    # Exercise a notification in the middle of an outstanding failed probe.
    page.wait_for_timeout(100)
    page.evaluate('''() => {
        const original = window.fetch;
        window.fetch = (url, ...args) => {
            if (url !== '/api/station') return original(url,...args);
            window.fetch = original;
            return new Promise((_,fail)=>window.finishProbe=()=>fail(Error('offline')));
        };
        rd01LocalLink(true);
    }''')
    page.wait_for_function("()=>!!window.finishProbe")
    stage='legacy'
    page.evaluate("rd01LocalLink(false);rd01LocalLink(true);finishProbe()")
    page.locator('#local-tools').wait_for(state='hidden',timeout=850)
    assert len(documents)==1 and not writes and not errors,(documents,writes,errors)
    print('PASS Wi-Fi event during timed-out read, immediate authenticated retry without reload or motion')
    page.wait_for_function("()=>document.querySelector('#b-head').innerText.includes('REAR')")
    assert page.is_hidden('#local-tools')
    stage='boxes'
    page.wait_for_function("()=>document.querySelector('#boxes').textContent.includes('PERSON #')")
    # Allow RoadWatch to confirm a stable track across separate fresh frames.
    page.wait_for_function("()=>document.querySelector('#watch-cue').textContent.includes('person in rear view')")
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'droid watch status'})")
    assert 'person in rear view' in page.evaluate('answers.at(-1)')
    assert requests and set(requests)=={'boxes-v1'}
    assert ambient and set(ambient)=={'31'},ambient
    page.evaluate("RD01Documents.ambientLux=()=>-1")
    stage='desk'
    page.wait_for_function("()=>document.querySelector('#b-head').innerText.includes('32')")
    page.wait_for_timeout(600)
    page.evaluate("rd01Voice({type:'heard',sure:1,text:'droid what do you see'})")
    assert page.evaluate('answers.at(-1)')=='I see one person about 40 degrees to my left. I also see a car.',page.evaluate('answers.at(-1)')
    assert not writes
    print('PASS person bearing ahead of unrelated object, no motor requests')
    assert ambient[-1] is None
    print('PASS installed ambient sensor report and missing reading with ordinary polling')
    stage='mismatch'
    page.wait_for_timeout(700)
    assert page.is_disabled('#acquire') and page.is_disabled('#stop')
    assert len(documents)==1
    print('PASS old Pi, local tracking, vehicle advisory, mismatched controller, no reload loop')
    stage='offline'
    page.wait_for_selector('#local-tools')
    page.click('#local-history')
    assert page.inner_text('#event-title')=='TABLET HISTORY'
    assert 'Droid link lost' in page.inner_text('#events')
    assert page.inner_text('#b-head')=='—' and page.is_disabled('#save')
    assert page.evaluate("document.querySelector('#boxes').children.length===0")
    page.reload()
    page.click('#local-history')
    page.click('#export')
    page.wait_for_function("()=>window.saved?.online===false")
    log=page.evaluate('window.saved')
    assert log['status'] is None and log['tablet'][-1]['text']=='Droid link lost'
    assert 'yaw' not in str(log['tablet']) and 'token' not in str(log['tablet'])
    assert not errors and not writes,(errors,writes)
    print('PASS stale display cleared, offline history retained and exported without heading')
    browser.close()
