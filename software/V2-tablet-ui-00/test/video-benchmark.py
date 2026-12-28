"""Local-only codec comparison, including station responsiveness and UI changes."""
import os,subprocess,tempfile,statistics,time
from pathlib import Path
from playwright.sync_api import sync_playwright
def p90(a):
    return round(sorted(a)[int((len(a)-1)*.9)],1)
with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
    proc=subprocess.Popen(['node',str(Path(__file__).with_name('stream-fixture.mjs')),tmp],env={**os.environ,'RD01_BENCH_LONG':'1'},stdout=subprocess.PIPE,text=True)
    try:
        url=proc.stdout.readline().strip()
        assert url.startswith('http://127.0.0.1:')
        browser=pw.chromium.launch()
        page=browser.new_page(viewport=dict(width=1524,height=1000))
        page.set_default_timeout(15000)
        page.add_init_script("""window.RD01Documents={save(n,s){window.bench=JSON.parse(atob(s)).stream}};""")
        page.goto(url)
        page.locator('[data-page=vision]').click()
        def codec(name):
            page.wait_for_function("c=>document.querySelector('#stream-data').textContent.startsWith(c)&&!document.getElementById('live').hidden",arg=name)
        times={}
        for rate in (0,2,4,6):
            codec('JPEG')
            if rate:
                page.select_option('#avc-rate',str(rate))
                page.click('#avc-start')
                codec('H.264')
            times[rate]=[]
            for k in range(20):
                # Click the real expand/restore control and wait for a second animation frame.
                dt=page.evaluate("""async()=>{const b=document.querySelector('#vision-expand'),t=performance.now(),old=b.textContent;b.click();
                  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                  if(b.textContent===old)throw Error('no UI response');return performance.now()-t}""")
                times[rate].append(dt)
                page.wait_for_timeout(330)
            if rate:page.click('#avc-end')
            codec('JPEG')
        page.locator('[data-page=health]').click()
        page.click('#export')
        page.wait_for_function("()=>window.bench?.length")
        records=page.evaluate("()=>window.bench")
        print('target | samples | median payload Mbps | median draws/s | median of age or buffer p90 ms | station RTT p90 ms | button to two RAFs p90 ms')
        for rate,values in times.items():
            rows=[r for r in records if (r['trialMbps']==rate if rate else r['codec']=='JPEG')]
            assert len(rows)>=2,(rate,len(rows))
            def med(key):return round(statistics.median(r[key] for r in rows),2)
            print(rate or 'JPEG',len(rows),med('mbps'),med('fps'),med('age'),p90([r['stationRttMs'] for r in rows]),p90(values),sep=' | ')
        browser.close()
    finally:
        proc.terminate()
        proc.wait(timeout=10)
