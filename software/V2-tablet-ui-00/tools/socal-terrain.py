"""Read Mapzen Terrarium height samples (signed metres) for RD01. No imagery is retained."""
import math,sys,subprocess,struct,concurrent.futures
from pathlib import Path
from PIL import Image
work=Path(sys.argv[1]); work.mkdir(exist_ok=True)
level=10
def tile(lon,lat):
    return int((lon+180)/360*(1<<level)),int((1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*(1<<level))
x0,y0=tile(-119.32,34.94)
x1,y1=tile(-116.22,32.32)
def get(ij):
    x,y=ij
    f=work/f'height-{x}-{y}.png'
    if not f.exists():
        subprocess.run(['curl','-fsSL','--retry','4',f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{level}/{x}/{y}.png','-o',str(f)],check=True)
    data=Image.open(f).convert('RGB').tobytes()
    assert len(data)==256*256*3
    return (ij,data)
with concurrent.futures.ThreadPoolExecutor(5) as pool:
    tiles=dict(pool.map(get,[(x,y) for x in range(x0,x1+1) for y in range(y0,y1+1)]))
with (work/'socal-height.bin').open('wb') as output:
    output.write(struct.pack('<6I',1001,level,x0,y0,(x1-x0+1)*256,(y1-y0+1)*256))
    for y in range(y0,y1+1):
        for row in range(256):
            for x in range(x0,x1+1):
                d=tiles[x,y][row*768:(row+1)*768]
                values=[(a<<8)+b-32768 for a,b in zip(d[::3],d[1::3])]
                output.write(struct.pack('<256h',*values))
print(len(tiles),'elevation tiles',x0,x1,y0,y1)
