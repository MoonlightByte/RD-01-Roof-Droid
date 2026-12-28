"""Read only. Measure activity / video SurfaceFlinger timestamps and resource use.
Usage: python3 tools/tablet-video-profile.py /path/to/paired-tablet-wrapper
The wrapper invokes adb with an explicit serial. No login, touch or permission changes.
"""
from pathlib import Path
import argparse,json,subprocess,statistics,shlex,time,re
a=argparse.ArgumentParser(description=__doc__)
a.add_argument('wrapper',type=Path)
a.add_argument('--seconds',type=int,default=20)
args=a.parse_args()
if not 5<=args.seconds<=3600:raise SystemExit('Select 5–3600 seconds')
def shell(cmd):
    return subprocess.check_output([str(args.wrapper.resolve()),'shell',cmd],text=True,timeout=12).strip()
pkg='org.rd01.copilot'
if pkg not in shell('dumpsys window | grep mCurrentFocus'):raise SystemExit('Open Co-pilot first')
def procs():
    return shell('pidof '+pkg)
pid=procs()
def mem():
    result=shell('dumpsys meminfo '+pkg+' | grep "TOTAL PSS:"')
    return int(re.search(r'TOTAL PSS:\s*(\d+)',result)[1])
start_mem=mem()
seen={}
metrics=[]
begin=time.monotonic()
while time.monotonic()-begin<args.seconds:
    if procs()!=pid:raise SystemExit('Process changed. Repeat the sample.')
    for name in shell('dumpsys SurfaceFlinger --list |grep org.rd01.copilot').splitlines():
        layer=name.removeprefix('RequestedLayerState{').split(' parentId=')[0].split(' relativeParentId=')[0].rstrip('}')
        if 'SurfaceView' in layer and '(BLAST)' in layer:key='video'
        elif layer.startswith(pkg+'/'+pkg+'.CopilotActivity#'):key='activity'
        else:continue
        times=shell('dumpsys SurfaceFlinger --latency '+shlex.quote(layer))
        stamps={int(s[1]) for s in (r.split() for r in times.splitlines()) if len(s)==3 and s[1].isdigit() and 0<int(s[1])<9000000000000000000}
        if not stamps:continue
        state=seen.setdefault((key,layer),[max(stamps),set()])
        state[1].update(t for t in stamps if t>=state[0])
    raw=shell('head -1 /proc/stat; for i in current_now voltage_now capacity temp; do cat /sys/class/power_supply/battery/$i 2>/dev/null || echo unknown;done; dumpsys thermalservice|grep -m1 "Thermal Status:"').splitlines()
    if raw and raw[0].startswith('cpu '):
        cpu=list(map(int,raw[0].split()[1:9]))
        metrics.append((cpu,raw[1:]))
    time.sleep(1.3)
print(json.dumps(dict(seconds=round(time.monotonic()-begin,2),appPssKiB=[start_mem,mem()])))
for (key,_),(_,values) in seen.items():
    ts=sorted(values)
    if len(ts)<3:continue
    gaps=[(b-a)/1e6 for a,b in zip(ts,ts[1:])]
    print(json.dumps(dict(layer=key,samples=len(gaps),fps=round(1000/statistics.mean(gaps),2),
       medianMs=round(statistics.median(gaps),2),worstGapMs=round(max(gaps),2))))
if len(metrics)>1:
    delta=[y-x for x,y in zip(metrics[0][0],metrics[-1][0])]
    print(json.dumps(dict(systemCpuBusyPct=round(100*(1-sum(delta[3:5])/max(1,sum(delta))),1))))
    good=[list(map(int,v[:4])) for _,v in metrics if len(v)>=4 and all(s.lstrip('-').isdigit() for s in v[:4])]
    if good:
        print(json.dumps(dict(netBatteryMilliAmps=round(statistics.mean(i[0] for i in good)/1000,2),
            batteryPct=good[-1][2],temperatureDeciC=good[-1][3],thermal=metrics[-1][1][4:])))

