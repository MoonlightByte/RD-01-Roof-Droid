"""Build SoCal address points from the same regional OSM PBF as socal-pack.py.
Database © OpenStreetMap contributors, ODbL 1.0. Usage: python tools/socal-addresses.py region.osm.pbf public/socal-addresses.bin
"""
import json,osmium,re,struct,sys
from pathlib import Path
streets,localities={},{}
rows=set()
proc=osmium.FileProcessor(sys.argv[1]).with_locations().with_filter(osmium.filter.KeyFilter('addr:housenumber'))
for obj in proc:
    street=obj.tags.get('addr:street','').strip()
    number=obj.tags.get('addr:housenumber','').strip()
    if not street or not re.fullmatch('[0-9]{1,6}',number):continue
    if obj.is_node():
        if not obj.location.valid():continue
        x,y=obj.location.lon,obj.location.lat
    elif obj.is_way() and obj.is_closed():
        pts=[(n.lon,n.lat) for n in obj.nodes if n.location.valid()][:-1]
        if len(pts)<3:continue
        x,y=map(lambda a:sum(a)/len(a),zip(*pts))
    else:continue
    x=round((x+119.1)*92400);y=round((34.65-y)*111000)
    if not (0<=x<235620 and 0<=y<235320):continue
    city=obj.tags.get('addr:city','').strip()
    postal=obj.tags.get('addr:postcode','').strip()[:5]
    if not re.fullmatch('[0-9]{5}',postal):postal=''
    loc=localities.setdefault((city,postal),len(localities))
    st=streets.setdefault(street,len(streets))
    rows.add((int(number),st,loc,x,y))
assert len(localities)<65536 and len(streets)<2**24 and rows
meta=json.dumps([list(streets),list(localities)],ensure_ascii=False,separators=(',',':')).encode()
with Path(sys.argv[2]).open('wb') as out:
    out.write(struct.pack('<4sII',b'ADR1',len(meta),len(rows)))
    out.write(meta)
    for num,st,loc,x,y in sorted(rows):
        out.write(struct.pack('<IIIH',num|(x>>16)<<24|(y>>16)<<26,st|(loc>>8)<<24,x%65536|(y%65536)<<16,loc%256))
print(len(rows),'points',len(streets),'streets',len(localities),'city/ZIP combinations',sum(bool(list_loc[loc][0]) for list_loc in [list(localities)] for _,_,loc,_,_ in rows),'with city')
