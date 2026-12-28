"""Synthetic matched-motion comparison. No camera, vehicle or tablet access."""
import json, re, subprocess, tempfile
from pathlib import Path

def ff(*args):
    return subprocess.run(['ffmpeg','-hide_banner','-nostdin','-filter_threads','1',
        '-filter_complex_threads','1',*map(str,args)],stderr=subprocess.PIPE,
        check=True,text=True).stderr

def run(folder,rate):
    duration=6
    ref=folder/'reference.mkv'
    ff('-y','-f','lavfi','-i',f'testsrc2=size=1280x720:rate={rate}:duration={duration}',
       '-pix_fmt','yuv420p','-c:v','ffv1','-threads','2',ref)
    for codec in ('jpeg-q8','avc-2','avc-4','avc-6'):
        video=folder/(codec+'.mkv')
        args=['-c:v','mjpeg','-q:v','8','-pix_fmt','yuvj420p'] if codec.startswith('jpeg') else [
             '-c:v','libx264','-profile:v','baseline','-g','10','-b:v',codec[-1]+'M',
             '-tune','zerolatency','-preset','ultrafast','-pix_fmt','yuv420p']
        ff('-y','-i',ref,*args,'-threads','2',video)
        stats=folder/'quality.txt'
        out=ff('-i',video,'-i',ref,'-filter_complex',
               f'[0:v]scale=in_range=auto:out_range=tv,format=yuv420p[dist];[dist][1:v]ssim=stats_file={stats}',
               '-f','null','-')
        n=len(stats.read_text().splitlines())
        assert n==rate*duration,n
        print(json.dumps(dict(codec=codec,fps=rate,frames=n,
            fileMbps=round(video.stat().st_size*8/duration/1e6,3),
            ssim=float(re.search(r'All:([0-9.]+)',out)[1]))),flush=True)

with tempfile.TemporaryDirectory() as t:
    for rate in (20,30):
        run(Path(t),rate)
