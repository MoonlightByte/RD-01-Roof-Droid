"""Compare APKs on the same simulated 720p feed. No device, audio or network required."""
from pathlib import Path
from zipfile import ZipFile
from urllib.parse import urlsplit
from mimetypes import guess_type
import sys, tempfile, subprocess, json
from playwright.sync_api import sync_playwright

here=Path(__file__).resolve().parent
assert sys.argv[1:],"Pass the built APK(s) in comparison order"
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    server=subprocess.Popen(['node',str(here/'stream-fixture.mjs'),tmp],stdout=subprocess.PIPE,text=True)
    try:
        url=server.stdout.readline().strip()
        assert url.startswith('http://127.0.0.1:')
        browser=pw.chromium.launch()
        for file in sys.argv[1:]:
            apk=ZipFile(file)
            page=browser.new_page(viewport=dict(width=1108,height=727),device_scale_factor=1.375)
            errors=[]
            page.on("pageerror",lambda e:errors.append(str(e)))
            def serve(route):
                path=urlsplit(route.request.url).path
                if path.startswith('/api/'):
                    assert route.request.method=="GET"
                    return route.continue_()
                name='index.html' if path=='/station' else path[1:]
                if 'assets/copilot/'+name not in apk.namelist():return route.abort()
                return route.fulfill(body=apk.read('assets/copilot/'+name),content_type=guess_type(name)[0])
            page.route('**/*',serve)
            page.add_init_script("""window.RD01Voice={listen(){},hold(){},state(){return 'listening'},say(){}};
            const orig=window.fetch;
            window.fetch=async(...args)=>{
                const res=await orig(...args);
                if (!res.url.endsWith('/api/station')||!res.ok) return res;
                const data=await res.json();
                data.status.controller={state:'HALTED',reference_valid:true,sensors_valid:true,yaw_deg:288,
                 faults:[],hall_ready:true,hall_active:false,boot:'1234abcd',age_ms:10,uptime_ms:70000,temperature_valid:true,temperature_c:21};
                data.companion={mode:'desk',state:'attentive',available:true,active:false,standalone:true};
                return new Response(JSON.stringify(data),{headers:res.headers});
            };""")
            page.goto(url)
            page.wait_for_selector('#camera-fps',timeout=14000)
            cdp=page.context.new_cdp_session(page)
            cdp.send('Performance.enable')
            def snap():
                return {m['name']:m['value'] for m in cdp.send('Performance.getMetrics')['metrics']}
            page.evaluate("""()=>{window.counts={writes:0,hidden:0,frames:0};
                new MutationObserver(list=>{counts.writes+=list.length;
                  for (const m of list)if (m.target.closest?.('.page[hidden]'))counts.hidden++;
                }).observe(document.body,{attributes:true,subtree:true,childList:true});
                const g=document.querySelector('#snapshot').getContext('2d');
                const draw=g.drawImage.bind(g);
                g.drawImage=(...args)=>{counts.frames++;return draw(...args)};
            }""")
            a=snap()
            page.wait_for_timeout(6500)
            b=snap()
            dt=b['Timestamp']-a['Timestamp']
            info=page.evaluate('counts')
            output=dict(build=Path(file).name,fps=round(info['frames']/dt,2),
                per_second={k:round((b[k]-a[k])/dt*factor,2) for k,factor in
                    [('TaskDuration',1000),('ScriptDuration',1000),('LayoutDuration',1000),('LayoutCount',1),('RecalcStyleCount',1)]},
                mutations=info['writes'],hidden_mutations=info['hidden'],
                heap_MiB=round(b['JSHeapUsedSize']/1048576,2),stream=page.inner_text('#stream-detail'))
            print(json.dumps(output),flush=True)
            assert not errors,errors
            page.close();apk.close()
        browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
