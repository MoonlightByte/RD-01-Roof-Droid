"""Read-only checks of a paired tablet. Run on the laptop for up to 8 hours.
No wake, tap, permission, install, brightness, camera or motion changes.
The optional Pi reader is a paired SSH wrapper. A missing sample stays missing.
"""
import argparse, datetime, json, statistics, subprocess, sys, time
from pathlib import Path

def run(args,timeout):
    return subprocess.check_output(args,text=True,timeout=timeout,stderr=subprocess.DEVNULL).strip()

def capture(adb,pi):
    def shell(cmd):
        return run([adb,'shell',cmd],12)
    row={'at':datetime.datetime.now().astimezone().isoformat(timespec='seconds')}
    try:
        row['pid']=int(shell('pidof org.rd01.copilot'))
        raw=run([sys.executable,str(Path(__file__).with_name('tablet-video-profile.py')),adb,'--seconds','10'],52)
        for item in map(json.loads,raw.splitlines()):
            if 'layer' in item: row[item['layer']]=item
            else: row.update(item)
        row['sameProcess']=shell('pidof org.rd01.copilot')==str(row['pid'])
    except (ValueError,subprocess.SubprocessError,OSError):
        row['status']='tablet or foreground app unavailable'
        return row
    row['status']='video sampled' if 'video' in row else 'no native video sample'
    if pi:
        try:
            probe='cat /sys/class/thermal/thermal_zone0/temp; vcgencmd get_throttled; cat /sys/class/net/wlan0/statistics/tx_bytes; systemctl --user is-active rd01 rd01-camera'
            temp,flags,tx,*services=run([pi,probe],14).splitlines()
            row.update(piTempC=int(temp)/1000,piFlags=flags,piWlanTxBytes=int(tx),services=services)
        except (ValueError,subprocess.SubprocessError,OSError):
            row['piUnavailable']=True
    return row

def report(rows,target):
    valid=[r for r in rows if r.get('sameProcess') and 'video' in r]
    span=rows[-1]['elapsed'] if rows else 0
    complete=span>=target
    lines=['# RD01 Bridge endurance observations','',
           ('Observation window ended.' if complete else 'Collection is in progress.'),
           f'{span/3600:.2f} hours elapsed. Native video measured in {len(valid)} of {len(rows)} checks.',
           'These are short read-only samples. Missing video can mean another page, another app or a lost link. Inspect the Health export for events between samples.','']
    if valid:
        lines+=['| Reading | First | Latest | Median | Minimum | Maximum |','| --- | ---: | ---: | ---: | ---: | ---: |']
        for name,fn in [('Compositor FPS',lambda r:r['video']['fps']),('Largest gap (ms)',lambda r:r['video']['worstGapMs']),
                        ('App PSS (MiB)',lambda r:r['appPssKiB'][-1]/1024),('Total CPU (%)',lambda r:r.get('systemCpuBusyPct')),
                        ('Battery (%)',lambda r:r.get('batteryPct')),('Net battery (mA)',lambda r:r.get('netBatteryMilliAmps')),
                        ('Pi temperature (°C)',lambda r:r.get('piTempC'))]:
            data=[x for r in valid if (x:=fn(r)) is not None]
            if data:lines.append(f'| {name} | {data[0]:.2f} | {data[-1]:.2f} | {statistics.median(data):.2f} | {min(data):.2f} | {max(data):.2f} |')
        lines+=['',f"Distinct app process IDs sampled with video: {len(set(r['pid'] for r in valid))}.",
                f"Pi samples with nonzero flags: {sum(r.get('piFlags','throttled=0x0')!='throttled=0x0' for r in valid)}. Pi samples available: {sum('piFlags' in r for r in valid)}."]
    return '\n'.join(lines)+'\n'

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('wrapper',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--pi',type=Path)
    parser.add_argument('--once',action='store_true')
    args=parser.parse_args()
    path=args.output
    path.mkdir(parents=True,exist_ok=True)
    target=0 if args.once else 8*3600
    start=time.monotonic()
    rows=[]
    with (path/'samples.jsonl').open('x') as f:
        for deadline in range(0,target+1,300):
            time.sleep(max(0,start+deadline-time.monotonic()))
            at=time.monotonic()
            row=capture(str(args.wrapper.resolve()),str(args.pi.resolve()) if args.pi else None)
            row['elapsed']=round(at-start,2)
            f.write(json.dumps(row)+'\n');f.flush();rows.append(row)
            temp=path/'report.tmp'
            temp.write_text(report(rows,target))
            temp.replace(path/'REPORT.md')
            if row['elapsed']>=target: break

if __name__=='__main__':main()
