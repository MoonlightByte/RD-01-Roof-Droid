"""Read-only IMX500 checks. Run on the Pi in the camera user's account.
No stream, control or exposure changes. Read timestamp metadata only.
"""
import json, os, re, statistics, subprocess, time
from pathlib import Path

device = next(p.name for p in Path('/sys/class/video4linux').glob('v4l-subdev*')
              if (p/'name').read_text().lower().startswith('imx500 '))
def read(*opts):
    return subprocess.check_output(['v4l2-ctl','-d','/dev/'+device,*opts],text=True)

fmt = read('--get-subdev-fmt=pad=0')
w,h = map(int,re.search(r'Width/Height\s*:\s*(\d+)/(\d+)',fmt).groups())
meta = Path('/run/user') / str(os.getuid()) / 'rd01-camera/snapshot.json'
def controls():
    raw = read('--get-ctrl=exposure,analogue_gain,vertical_blanking,horizontal_blanking,pixel_rate')
    return {name:int(value) for name,value in re.findall(r'(\w+): (\d+)',raw)}
def summary(values):
    return dict(min=min(values),median=statistics.median(values),max=max(values))

exposure,frame,gain,intervals = [],[],[],[]
last = None
start = tick = time.monotonic()
while time.monotonic()-start < 25:
    if time.monotonic()>=tick:
        c = controls()
        line_ms = 1000*(w+c['horizontal_blanking'])/c['pixel_rate']
        exposure.append(round(c['exposure']*line_ms,3))
        frame.append(round((h+c['vertical_blanking'])*line_ms,3))
        gain.append(c['analogue_gain'])
        tick += 1
    row = json.loads(meta.read_text())
    key = row['sequence'],row['published_mono_ms']
    if last and key[0] == last[0]+1:
        intervals.append(key[1]-last[1])
    last = key
    time.sleep(.012)
print(json.dumps(dict(width=w,height=h,controlSamples=len(frame),frameMs=summary(frame),
    estimatedExposureMs=summary(exposure),gainRegister=summary(gain),
    consecutiveIntervals=len(intervals),publishedIntervalMs=summary(intervals) if intervals else None)))
