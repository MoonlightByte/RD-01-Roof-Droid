"""Build RD01 vector pack from Geofabrik socal.osm.pbf. Requires pyosmium, little endian host.
OSM data and derived database © OpenStreetMap contributors, ODbL 1.0. See SOCAL.md.
Pass the PBF and an empty output directory. Building shapes are oriented approximations.
"""
import sys,osmium,math,array,struct,re,json,time
from pathlib import Path
assert sys.byteorder=='little'
src=sys.argv[1]; out=Path(sys.argv[2]);out.mkdir(exist_ok=True)
WEST,NORTH=-119.10,34.65
W,H=235620,235320
def xy(p):
    return round((p.lon-WEST)*92400),round((NORTH-p.lat)*111000)
def inside(x,y):return 0<=x<W and 0<=y<H
def cell(x,y):return (x>>10)+((y>>10)<<8)
def write(f,data):array.array('I',data).tofile(f)
def compact(pts,tolerance):
    # Iterative Douglas-Peucker on each stretch between junctions.
    stack=[(0,len(pts)-1)]
    keep={0,len(pts)-1}
    while stack:
        i,j=stack.pop()
        if j<=i+1:continue
        x,y=pts[i][:2]; a,b=pts[j][:2]; dx,dy=a-x,b-y
        dist=tolerance*tolerance*max(1,dx*dx+dy*dy);k=0
        if dx==dy==0:dx=1
        for l in range(i+1,j):
            p,q=pts[l][:2]; d=((p-x)*dy-(q-y)*dx)**2
            if d>dist:k=l;dist=d
        if k:
            keep.add(k);stack.extend([(i,k),(k,j)])
    return [pts[i] for i in sorted(keep)]
def speed(t):
    a=re.fullmatch(r'(\d+)(?:\s*(mph|km/h))?',t.get('maxspeed',''))
    if not a:return 0
    v=round(int(a[1])*(1 if a[2]=='mph' else .621371))
    return v if 5<=v<=85 else 0
def clean(s):
    for long,short in [('Street','St'),('Boulevard','Blvd'),('Avenue','Ave'),('Road','Rd'),('Drive','Dr'),('Parkway','Pkwy'),('Highway','Hwy'),('Freeway','Fwy'),('Lane','Ln'),('Court','Ct'),('Circle','Cir'),('Place','Pl')]:
        if s.endswith(' '+long):return s[:-len(long)]+short
    return s
def pack_city(kindFilter):
    buildings=[bytearray() for _ in range(65536)]
    levels={'residential':1,'living_street':1,'unclassified':1,'tertiary':2,'secondary':3,'primary':4,'trunk':5,'motorway':6}
    data=[];attrs=[];seen=set();cross=set();names={'':0};land=[];count=0;start=time.time()
    process=osmium.FileProcessor(src).with_locations().with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)).with_filter(osmium.filter.KeyFilter(*(['building'] if kindFilter=='city' else ['highway','natural','waterway','leisure'])))
    for w in process:
        if len(w.nodes)<2 or not w.nodes[0].location.valid():continue
        if not inside(*xy(w.nodes[0])):continue
        t=w.tags
        if kindFilter=='city':
            if len(w.nodes)<4 or not w.is_closed():continue
            pts=[xy(n) for n in w.nodes if n.location.valid()][:-1]
            if len(pts)<3:continue
            x,y=pts[0];d=0;dx=1;dy=0
            for u,v in pts[1:]:
                l=(x-u)**2+(y-v)**2
                if l>d:d=l;dx=u-x;dy=v-y
                x,y=u,v
            if d<9:continue
            theta=math.atan2(dy,dx)%math.pi
            c,s=math.cos(theta),math.sin(theta)
            u=[x*c+y*s for x,y in pts];v=[y*c-x*s for x,y in pts]
            a,b=min(u),min(v);l,r=max(u)-a,max(v)-b
            if min(l,r)<3 or max(l,r)>350:continue
            a+=l/2;b+=r/2
            x=round(a*c-b*s);y=round(a*s+b*c)
            if not inside(x,y):continue
            try:h=float(t.get('height','0').split(' ')[0]) or 3.3*float(t.get('building:levels','0'))
            except ValueError:h=0
            if not (0<h<500):h=5 if l*r<320 else 8 if l*r<1200 else 13
            pos=(x&1023)|((y&1023)<<10)|((round(theta*64/math.pi)%64)<<20)|(min(63,max(1,round(h/2)))<<26)
            buildings[cell(x,y)].extend(struct.pack('<IBB',pos,min(255,round(l)),min(255,round(r))))
            count+=1
            if count%500000==0:print('buildings',count,'ways',len(attrs),'elapsed',round(time.time()-start),flush=True)
            continue
        kind=t.get('highway','')
        if not kind:
            typ=t.get('natural','')
            cls=1 if typ=='water' else 2 if typ=='coastline' else 3 if t.get('waterway')=='river' else 4 if t.get('leisure') in ('park','golf_course') else 0
            if cls and (cls in (2,3) or w.is_closed()):
                pts=compact([xy(n) for n in w.nodes if n.location.valid()],8)
                if len(pts)>=2 and (cls in (2,3) or len(pts)>=4):land.append([cls,pts])
            continue
        rank=levels.get(kind.removesuffix('_link'))
        if not rank or t.get('area')=='yes':continue
        access=t.get('motorcar',t.get('motor_vehicle',t.get('vehicle',t.get('access','yes'))))
        if access in ('private','no','agricultural','forestry','customers','delivery','permit'):continue
        way=t.get('oneway','yes' if kind=='motorway' or t.get('junction')=='roundabout' else 'no')
        if way in ('reversible','alternating'):continue
        name=clean(t.get('name',''))
        if t.get('ref') and (rank>=5 or not name):name=t.get('ref').split(';')[0]
        if kind.endswith('_link'):name=clean(t.get('destination','').split(';')[0]) or name or 'Ramp';rank=7
        idx=names.setdefault(name,len(names))
        assert idx<524288
        attr=idx|(rank<<19)|(speed(t)<<22)|((t.get('bridge','no')!='no')<<29)
        pts=[]
        for n in w.nodes:
            if not n.location.valid():pts.append(None);continue
            x,y=xy(n)
            if not inside(x,y):pts.append(None);continue
            if n.ref in seen:cross.add(n.ref)
            else:seen.add(n.ref)
            pts.append((x,y,n.ref))
        if way=='-1':pts.reverse()
        data.append(pts);attrs.append((attr,way in ('yes','1','true','-1')))
    if kindFilter=='city':
        dump_city(buildings,count)
        return
    (out/'socal-land.bin').write_bytes(json.dumps(land,separators=(',',':')).encode())
    print('building count',count,'land',len(land),'road ways',len(data),'vertices',len(seen),'crossings',len(cross),flush=True)
    del seen,land,buildings
    nodes={};edges=[]
    for pts,(attr,one) in zip(data,attrs):
        i=0
        while i<len(pts)-1:
            if pts[i] is None or pts[i+1] is None:i+=1;continue
            j=i+1
            while j<len(pts)-1 and pts[j+1] and pts[j][2] not in cross:j+=1
            segment=pts[i:j+1]
            if j-i>1:segment=compact(segment,3.5)
            prev=None
            for x,y,k in segment:
                if k not in nodes:nodes[k]=(x,y,len(nodes))
                curr=nodes[k][2]
                if prev is not None and prev!=curr:edges.append((prev,curr,attr,one))
                prev=curr
            i=j
    del data,cross,attrs
    # Group nodes by kilometre cell so route lookup and rendering share one spatial index.
    order=sorted(nodes.values(),key=lambda n:cell(n[0],n[1]))
    n=len(order);m=len(edges)*2
    inverse=array.array('I',[0])*n
    grid=array.array('I',[0])*65537
    for i,(x,y,k) in enumerate(order):
        inverse[k]=i;grid[cell(x,y)+1]+=1
    del nodes
    for i in range(65536):grid[i+1]+=grid[i]
    starts=array.array('I',[0])*(n+1)
    for i,j,_,_ in edges:
        starts[inverse[i]+1]+=1;starts[inverse[j]+1]+=1
    for i in range(n):starts[i+1]+=starts[i]
    cursor=starts[:];dest=array.array('I',[0])*m;detail=array.array('I',[0])*m
    for i,j,attr,one in edges:
        a,b=inverse[i],inverse[j]
        dest[cursor[a]]=b;detail[cursor[a]]=attr;cursor[a]+=1
        dest[cursor[b]]=a;detail[cursor[b]]=attr|(1<<30)|(one<<31);cursor[b]+=1
    with (out/'socal-roads.bin').open('wb') as f:
        write(f,[1003,n,m,len(names)])
        grid.tofile(f)
        write(f,(x for x,y,k in order));write(f,(y for x,y,k in order))
        starts.tofile(f);dest.tofile(f);detail.tofile(f)
        f.write(json.dumps(list(names),separators=(',',':'),ensure_ascii=False).encode())
    print('road nodes',n,'segments',m//2,'names',len(names),'elapsed',round(time.time()-start))
def dump_city(buildings,count):
    with (out/'socal-city.bin').open('wb') as f:
        write(f,[1002,count]);k=0
        for b in buildings:write(f,[k]);k+=len(b)//6
        write(f,[k])
        for b in buildings:f.write(b)
    print('building count',count)
for layer in sys.argv[3:] or ['roads','city']:pack_city(layer)
