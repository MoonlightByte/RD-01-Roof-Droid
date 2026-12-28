// Offline regional data. Metres in an equirectangular projection, north is negative y.
// Keep RD01's existing location coordinate frame intact at the Android boundary.
export const miles=m=>m/1609.344;
export const point=(lon,lat)=>({x:(lon+119.1)*92400,y:(34.65-lat)*111000});
export const fromTablet=p=>p&&point(p.x/100000-117.54,34.045-p.y/100000);
export const toTablet=p=>({x:Math.round((p.x/92400-1.56)*1e5),y:Math.round((p.y/111000-.605)*1e5)});
export const inside=p=>!!p&&p.x>=0&&p.y>=0&&p.x<235620&&p.y<235320;
export const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
export const bearing=(a,b)=>Math.atan2(b.x-a.x,a.y-b.y);
export const delta=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
export const bound=(x,a,b)=>Math.max(a,Math.min(b,x));
export const cities=[
 ['Riverside',-117.37436,33.97527],['Los Angeles',-118.2437,34.0522],['Big Bear Lake',-116.9120,34.2418],
 ['Santa Monica',-118.4934,34.0116],['Huntington Beach',-117.9984,33.6585],['Newport Beach',-117.9296,33.6084],
 ['San Bernardino',-117.2898,34.1083],['Long Beach',-118.1937,33.7683],['San Diego',-117.1611,32.7157],
 ['Anaheim',-117.9144,33.8347],['Pasadena',-118.1445,34.1478],['Hollywood',-118.3391,34.1016],['Burbank',-118.3089,34.1808],
 ['Glendale',-118.2551,34.1463],['Santa Clarita',-118.5426,34.4178],['Thousand Oaks',-118.8376,34.1808],
 ['Malibu',-118.6775,34.0367],['Venice Beach',-118.4702,33.9871],['LAX',-118.3988,33.9462],
 ['Manhattan Beach',-118.4085,33.8847],['Redondo Beach',-118.3917,33.8416],['Torrance',-118.344,33.8359],
 ['San Pedro',-118.2824,33.7361],['Seal Beach',-118.1044,33.7429],['Laguna Beach',-117.7844,33.5427],
 ['Dana Point',-117.6982,33.4666],['San Clemente',-117.6135,33.4269],['Oceanside',-117.3792,33.1959],
 ['Carlsbad',-117.3506,33.1581],['Encinitas',-117.2921,33.045],['La Jolla',-117.2743,32.8453],
 ['Irvine',-117.8282,33.6857],['Costa Mesa',-117.918,33.6411],['Santa Ana',-117.8676,33.749],
 ['Orange',-117.8531,33.7879],['Fullerton',-117.9243,33.8704],['Brea',-117.9001,33.917],
 ['Yorba Linda',-117.8131,33.888],['Whittier',-118.0328,33.9792],['Pomona',-117.7521,34.0551],
 ['Claremont',-117.7198,34.0967],['Ontario',-117.6509,34.0633],['Rancho Cucamonga',-117.5931,34.1064],
 ['Fontana',-117.435,34.0922],['Corona',-117.5664,33.8753],['Eastvale',-117.543,33.963],
 ['Jurupa Valley',-117.4528,33.9994],['La Sierra',-117.49,33.911],['Arlington',-117.4448,33.9188],
 ['UC Riverside',-117.3315,33.9751],['March Field',-117.2706,33.8772],['Moreno Valley',-117.2306,33.9425],
 ['Redlands',-117.1825,34.0556],['Yucaipa',-117.043,34.0336],['Beaumont',-116.9778,33.9295],
 ['Banning',-116.8764,33.9256],['Highland',-117.2086,34.1283],['Running Springs',-117.1093,34.2078],
 ['Lake Arrowhead',-117.1901,34.249],['Crestline',-117.2857,34.2419],['Big Bear City',-116.845,34.2611],
 ['Victorville',-117.291,34.536],['Hesperia',-117.3009,34.4264],['Perris',-117.2297,33.7826],
 ['Lake Elsinore',-117.3295,33.668],['Temecula',-117.1488,33.4949],['Murrieta',-117.214,33.554],
 ['Hemet',-116.9718,33.7475],['Escondido',-117.081,33.1192],['Chula Vista',-117.0842,32.64]
].map(([name,x,y])=>({name,...point(x,y)}));
export function cells(rect,fn){
 const left=Math.max(0,Math.floor(rect[0]/1024)),top=Math.max(0,Math.floor(rect[1]/1024));
 const right=Math.min(255,Math.floor(rect[2]/1024)),bottom=Math.min(255,Math.floor(rect[3]/1024));
 for(let b=top;b<=bottom;b++)for(let a=left;a<=right;a++)if(fn(a+b*256,a*1024,b*1024)===false)return;
}
export const rank=t=>(t>>>19)&7,limit=t=>(t>>>22)&127;
const cruise=t=>Math.min((limit(t)||[0,24,30,35,40,50,65,30][rank(t)])*.44704,[0,8,11,13,15,21,27,12][rank(t)]);
export function unpack(buf){
 const all=new Uint32Array(buf,0,Math.floor(buf.byteLength/4));
 const [format,n,m,names]=all;
 if(format!==1003||!n||!m||m%2||4+65537+3*n+1+2*m>all.length)throw Error('Invalid road pack');
 let cursor=4;
 const take=k=>all.subarray(cursor,cursor+=k);
 const grid=take(65537),X=take(n),Y=take(n),start=take(n+1),target=take(m),info=take(m);
 const lines=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,cursor*4)));
 if(lines.length!==names||start[n]!==m||grid[65536]!==n)throw Error('Incomplete road pack');
 const name=t=>lines[t&524287],pos=i=>({x:X[i],y:Y[i]});
 const each=(rect,fn)=>cells(rect,c=>{for(let a=grid[c];a<grid[c+1];a++)fn(a)});
 // Select nodes with both inbound and outbound connections. Shared OSM IDs,
 // not line intersections, connect the network, keeping overpasses separate.
 // Find the two-way reachable component once. A nearby wharf, isolated park
 // drive or one-way stub can otherwise strand an otherwise valid itinerary.
 let reachable;
 function connect(){
    reachable=new Uint8Array(n);
    const seed=snap(cities[0],true),q=new Uint32Array(n);
    if(seed<0)throw Error('Missing network centre');
    for(const bit of [1,2]){
       let first=0,last=1;q[0]=seed;reachable[seed]|=bit;
       while(first<last){
          const u=q[first++];
          for(let e=start[u];e<start[u+1];e++){
             const v=target[e];if(reachable[v]&bit)continue;
             if(bit===1?info[e]>>>31:!hasBack(v,u))continue;
             q[last++]=v;reachable[v]|=bit;
          }
       }
    }
 }
 function snap(p,seed=false){
    if(!inside(p))return -1;
    if(!reachable)connect();
    let best=-1,score=650;
    each([p.x-650,p.y-650,p.x+650,p.y+650],a=>{
      if(!seed&&reachable[a]!==3)return;
      let d=Math.hypot(X[a]-p.x,Y[a]-p.y);
      if(d>score||start[a+1]-start[a]<2)return;
      let out=false,arrival=false,local=false;
      for(let e=start[a];e<start[a+1];e++){
        const t=info[e];if(!(t>>>31))out=true;
        if(t&(1<<30)||!(t>>>31)&&hasBack(target[e],a))arrival=true;
        if(rank(t)<5)local=true;
      }
      if(!local)d+=220;
      if(out&&arrival&&d<score){score=d;best=a;}
    });
    return best;
 }
 function hasBack(b,a){
    for(let i=start[b];i<start[b+1];i++)if(target[i]===a&&!(info[i]>>>31))return true;
    return false;
 }
 // A* with an admissible time heuristic. Reuse the working set between plans.
 let cost,prev,edge;
 function route(from,to){
    const a=snap(from),z=snap(to);
    if(a<0||z<0||a===z)return null;
    cost??=new Float64Array(n);prev??=new Int32Array(n);edge??=new Uint32Array(n);
    cost.fill(Infinity);cost[a]=0;
    const heap=[[0,a,0]];
    while(heap.length){
      const [,u,g]=heap[0],tail=heap.pop();
      if(u===z)break;
      if(heap.length){
        let i=0;
        while(i*2+1<heap.length){
          let k=i*2+1;if(k+1<heap.length&&heap[k+1][0]<heap[k][0])k++;
          if(heap[k][0]>=tail[0])break;
          heap[i]=heap[k];i=k;
        }
        heap[i]=tail;
      }
      if(g!==cost[u])continue;
      for(let e=start[u];e<start[u+1];e++){
        const t=info[e];if(t>>>31)continue;
        const v=target[e],len=Math.sqrt((X[v]-X[u])**2+(Y[v]-Y[u])**2);
        const val=g+Math.max(.01,len)/cruise(t)+(rank(t)===7&& (u===a||rank(info[edge[u]])!==7)?16:0)+(rank(t)<5&&start[u+1]-start[u]>2?1.8:0);
        if(val>=cost[v])continue;
        cost[v]=val;prev[v]=u;edge[v]=e;
        const f=val+Math.sqrt((X[z]-X[v])**2+(Y[z]-Y[v])**2)/27;
        let i=heap.length;while(i){const k=(i-1)>>1;if(heap[k][0]<=f)break;heap[i]=heap[k];i=k}
        heap[i]=[f,v,val];
      }
    }
    if(!Number.isFinite(cost[z]))return null;
    const path=[{...pos(z),t:0,sec:cost[z]}];
    for(let v=z;v!==a;v=prev[v])path.push({...pos(prev[v]),t:info[edge[v]],sec:cost[prev[v]]});
    path.reverse();
    return describe(path,name);
 }
 return {n,m,grid,X,Y,start,target,info,pos,each,name,snap,route};
}
export function describe(path,name,knownTurns=null){
 let length=0;
 path.forEach((p,i)=>{if(i)length+=dist(path[i-1],p);p.d=length;});
 function sample(d){
    d=bound(d,0,length);
    let i=0,j=path.length-1;
    while(i+1<j){const k=(i+j)>>1;if(path[k].d<=d)i=k;else j=k}
    const a=path[i],b=path[j],f=(d-a.d)/(b.d-a.d||1);
    return {x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f,sec:a.sec+(b.sec-a.sec)*f,t:a.t,i,d};
 }
 const turns=knownTurns||[];
 if(!knownTurns)for(let i=1;i<path.length-1;i++){
    const a=path[i-1],b=path[i];
    if((a.t&524287)===(b.t&524287)&&rank(a.t)===rank(b.t))continue;
    const turn=delta(bearing(b,sample(b.d+32)),bearing(sample(b.d-32),b));
    const road=name(b.t);
    if(!road||road===name(a.t)||Math.abs(turn)<.54&&rank(b.t)!==7||b.d-(turns.at(-1)?.d??-100)<23)continue;
    turns.push({d:b.d,turn,road,kind:rank(b.t)===7?'Ramp':Math.abs(turn)>2.7?'U-turn':turn>0?'Right':'Left'});
 }
 if(!knownTurns)turns.push({d:length,road:'Destination',kind:'Arrive',turn:0});
 function nearest(p,after=0,ahead=Infinity,course=null){
    let best=Infinity,d=0,miss=Infinity;
    for(let i=sample(after-80).i+1;i<path.length;i++){
      const a=path[i-1],b=path[i];if(b.d<after-80)continue;
      if(a.d>after+ahead)break;
      const dx=b.x-a.x,dy=b.y-a.y;
      const f=bound(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
      const err=(p.x-a.x-dx*f)**2+(p.y-a.y-dy*f)**2;
      const along=a.d+f*(b.d-a.d);
      if(along<after-25||along>after+ahead)continue;
      const penalty=Number.isFinite(course)?12*(1-Math.cos(bearing(a,b)-course*Math.PI/180)):0;
      const score=err+penalty*penalty;
      if(score<best){best=score;miss=err;d=along}
    }
    return {d,err:Math.sqrt(miss)};
 }
 return {path,length,sample,nearest,turns,seconds:path.at(-1).sec};
}
export function environment(terrain,buildings,land,cacheFactory){
 const [fmt,z,x0,y0,w,h]=new Uint32Array(terrain,0,6);
 const alt=new Int16Array(terrain,24);
 const head=new Uint32Array(buildings,0,65539);
 if(fmt!==1001||head[0]!==1002||head[65538]!==head[1]||(cacheFactory?
    (w!==2560||h!==2560||alt.length||head.byteLength!==buildings.byteLength):
    (alt.length!==w*h||head[1]*6+head.byteLength!==buildings.byteLength)))throw Error('Invalid scenery');
 const all=new DataView(buildings,head.byteLength),cache=cacheFactory?.(head);
 const overlays=JSON.parse(new TextDecoder().decode(land)).map(([kind,pts])=>{
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for(const [x,y] of pts){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}
    return {kind,pts,x0,y0,x1,y1};
 });
 const scale=256*(1<<z);
 const pixelX=x=>(x/92400+60.9)/360*scale-x0*256-.5;
 const pixelY=y=>(1-Math.asinh(Math.tan((34.65-y/111000)*Math.PI/180))/Math.PI)/2*scale-y0*256-.5;
 // An interpolated height uses the pixel immediately east and south as well.
 function heightBounds(left,top,right,bottom){
    return [Math.max(0,Math.floor(pixelX(left))),Math.max(0,Math.floor(pixelY(top))),
            Math.min(w-1,Math.floor(pixelX(right))+1),Math.min(h-1,Math.floor(pixelY(bottom))+1)];
 }
 function elevation(x,y){
    const u=pixelX(x),v=pixelY(y);
    const i=Math.floor(u),j=Math.floor(v);
    if(i<0||j<0||i>=w-1||j>=h-1)return 0;
    const k=j*w+i,dx=u-i,dy=v-j;
    if(cache){
       const {height}=cache;
       return (height(i,j)*(1-dx)+height(i+1,j)*dx)*(1-dy)+(height(i,j+1)*(1-dx)+height(i+1,j+1)*dx)*dy;
    }
    return (alt[k]*(1-dx)+alt[k+1]*dx)*(1-dy)+(alt[k+w]*(1-dx)+alt[k+w+1]*dx)*dy;
 }
 function structures(rect,fn){
    cells(rect,(k,x,y)=>{
        if(head[k+2]===head[k+3])return;
        const [records,start]=cache?cache.records(k):[all,6*head[k+2]];
        const end=start+6*(head[k+3]-head[k+2]);
        for(let i=start;i<end;i+=6){
          const p=records.getUint32(i,true);
          if(fn(x+(p&1023),y+((p>>>10)&1023),records.getUint8(i+4),records.getUint8(i+5),((p>>>20)&63)*Math.PI/64,(p>>>26)*2)===false)return false;
        }
    });
 }
 return {cache,heightBounds,elevation,structures,overlays,count:head[1]};
}
