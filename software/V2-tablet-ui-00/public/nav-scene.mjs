// Shared north/heading-up plan and perspective renderer. World distances are metres.
import {bound,cells,cities,rank,dist,bearing,delta} from './socal.mjs';

const tau=2*Math.PI;
export function projection({x,y,heading,three,scale,centered},w){
 const c=Math.cos(heading),s=Math.sin(heading),mid=w/2,anchor=centered?512:625;
 const horizon=123,depth=420/scale,k=three?1.65*scale:scale;
 function project(X,Y,z=0){
    const right=(X-x)*c+(Y-y)*s,front=(X-x)*s-(Y-y)*c;
    if(!three)return [mid+right*k,anchor-front*k,k,front];
    const q=depth/Math.max(depth*.32,depth+front);
    return [mid+right*k*q,horizon+(anchor-horizon)*q-z*k*q,k*q,front];
 }
 function inverse(u,v){
    const q=three?(Math.max(horizon+42,v)-horizon)/(anchor-horizon):1;
    const right=(u-mid)/(k*q),front=three?depth*(1/q-1):(anchor-v)/k;
    return {x:x+c*right+s*front,y:y+s*right-c*front};
 }
 const far=three?Math.min(4200,2800/scale):0;
 const top=three?horizon+(anchor-horizon)*depth/(depth+far):0;
 const corners=[inverse(0,top),inverse(w,top),inverse(0,1024),inverse(w,1024)];
 const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y);
 return {project,inverse,top,far,rect:[Math.min(...xs)-200,Math.min(...ys)-200,Math.max(...xs)+200,Math.max(...ys)+200]};
}
function line(g,color,width){
 g.strokeStyle=color;g.lineWidth=width;g.stroke();
}
function polygon(g,points){
 g.beginPath();for(const p of points)g.lineTo(p[0],p[1]);g.closePath();
}
function palm(g,x,y,r){
 g.beginPath();g.moveTo(x,y);g.quadraticCurveTo(x+r*.05,y-r*.55,x,y-r);
 line(g,'#011225',Math.max(1,r*.075));line(g,'#428bac',Math.max(.75,r*.024));
 for(let i=0;i<8;i++){
    const dx=Math.cos(i*tau/8+.18)*r*.42,dy=Math.sin(i*tau/8+.18)*r*.25;
    g.beginPath();g.moveTo(x,y-r);g.quadraticCurveTo(x+dx*.55,y-r*1.24+dy,x+dx,y-r+dy+.09*r);
    line(g,'#34bce6',Math.max(.8,r*.038));
 }
}
// The inverse projection is monotone along each edge. Include the relief
// grid's overscan row and column, and the outer edge of the skyline fan.
export function prepareView(terrain,view,size){
 if(!terrain.cache)return;
 const w=size.width*1024/size.height,geo=projection(view,w),step=reliefStep(view);
 let left=view.x,right=view.x,top=view.y,bottom=view.y;
 function include(x,y){
    left=Math.min(left,x);right=Math.max(right,x);
    top=Math.min(top,y);bottom=Math.max(bottom,y);
 }
 for(const u of [0,w+step])for(const v of [geo.top,1024+step]){
    const p=geo.inverse(u,v);include(p.x,p.y);
 }
 if(view.three)for(let u=0;u<=w+8;u+=8){
    const phi=view.heading+Math.atan2(u-w/2,820);
    include(view.x+Math.sin(phi)*48000,view.y-Math.cos(phi)*48000);
 }
 const heights=terrain.heightBounds(left,top,right,bottom);
 return terrain.cache.prepare(geo.rect,view.scale>=.19,heights);
}
const reliefStep=view=>view.scale<.04?11:23;
function skyline(g,w,view,terrain){
 const {x,y,heading}=view;
 const sky=g.createLinearGradient(0,0,0,225);sky.addColorStop(0,'#000e19');sky.addColorStop(1,'#073454');
 g.fillStyle=sky;g.fillRect(0,0,w,270);
 // Radial slices through the elevation field in front of the camera.
 const eye=terrain.elevation(x,y);
 for(let j=0;j<=10;j++){
    const r=48000*Math.pow(.81,j);
    g.beginPath();
    for(let i=0;i<=w+8;i+=8){
        const phi=heading+Math.atan2(i-w/2,820);
        const alt=Math.max(0,terrain.elevation(x+Math.sin(phi)*r,y-Math.cos(phi)*r)-eye);
        g.lineTo(i,164+j*4-Math.min(129,alt*13/Math.sqrt(r)));
    }
    g.lineTo(w,260);g.lineTo(0,260);g.closePath();
    g.fillStyle=j?'#031323aa':'#041627';g.fill();line(g,j?'#29b0dda8':'#62d9ff',j?1.28:1.9);
 }
}
function relief(g,w,view,geo,terrain){
 const {inverse,top,project}=geo;
 const step=reliefStep(view);
 const interval=view.scale<.04?200:view.scale<.3?60:15;
 let prev=[];
 const sea=[];
 g.beginPath();
 for(let j=top;j<1024+step;j+=step){
    const row=[];
    for(let i=0;i<w+step;i+=step){
       const p=inverse(i,j),k=row.length;
       const a=terrain.elevation(p.x,p.y);
       row.push(a);
       if(!k||!prev.length)continue;
       const b=row[k-1],c=prev[k-1],d=prev[k];
       if(Math.min(a,b,c,d)<0){
         const water=[],square=[[i,j,a],[i-step,j,b],[i-step,j-step,c],[i,j-step,d]];
         for(let k=0;k<4;k++){
            const [x1,y1,v1]=square[k],[x2,y2,v2]=square[(k+1)%4];
            if(v1<0)water.push([x1,y1]);
            if((v1<0)!==(v2<0))water.push([x1+(x2-x1)*v1/(v1-v2),y1+(y2-y1)*v1/(v1-v2)]);
         }
         sea.push(water);
       }
       const low=Math.min(a,b,c,d),high=Math.max(a,b,c,d);
       for(let l=Math.max(0,Math.ceil(low/interval)*interval);l<high;l+=interval){
          let start=false;
          const edge=(u,v)=>{if(start)g.lineTo(u,v);else g.moveTo(u,v);start=!start;};
          if((a>l)!==(b>l))edge(i-step*(l-a)/(b-a),j);
          if((b>l)!==(c>l))edge(i-step,j-step*(l-b)/(c-b));
          if((c>l)!==(d>l))edge(i-step+step*(l-c)/(d-c),j-step);
          if((d>l)!==(a>l))edge(i,j-step+step*(l-d)/(a-d));
       }
    }
    prev=row;
 }
 line(g,'#137ca47a',1.15);
 if(sea.length){
    g.beginPath();
    for(const polygon of sea){g.moveTo(...polygon[0]);for(let i=1;i<polygon.length;i++)g.lineTo(...polygon[i]);g.closePath()}
    g.fillStyle='#093455';g.fill();
 }
 const [x0,y0,x1,y1]=geo.rect;
 for(const ob of terrain.overlays){
    if(ob.x1<x0||ob.x0>x1||ob.y1<y0||ob.y0>y1)continue;
    if(view.scale<.055&&(ob.x1-ob.x0)*view.scale<6&&ob.kind!==2)continue;
    g.beginPath();
    for(const [x,y] of ob.pts){
       const p=project(x,y);g.lineTo(p[0],p[1]);
    }
    if(ob.kind===1||ob.kind===4){g.fillStyle=ob.kind===1?'#0b3452':'#083233';g.fill()}
    line(g,ob.kind===4?'#15484b':'#3880a3',ob.kind===3?bound(view.scale*7,1,5):1);
 }
}
function structures(g,w,view,geo,terrain){
 if(view.scale<.19)return;
 const list=[],three=view.three;
 const {project}=geo;
 terrain.structures(geo.rect,(x,y,l,b,angle,h)=>{
   const [u,v,z,f]=project(x,y);
   if(u< -95||u>w+95||v<geo.top||v>1180||z*l<2||z*b<1.6||three&&f>1600/view.scale&&h<23)return;
   list.push([x,y,l,b,angle,h,f,z]);
   if(list.length>8500)return false;
 });
 if(list.length>8500)return;
 if(three)list.sort((a,b)=>b[6]-a[6]);
 for(const [x,y,l,b,angle,h,f,z] of list){
    const c=Math.cos(angle)*.46,s=Math.sin(angle)*.46;
    const pts=[[l,b],[l,-b],[-l,-b],[-l,b]].map(([a,r])=>project(x+a*c-r*s,y+a*s+r*c));
    if(!three){
       polygon(g,pts);g.fillStyle=l*b>400?'#0b2b46':'#08223a';g.fill();
       line(g,'#2f7297',bound(z*1.5,.82,1.35));
       continue;
    }
    const roof=pts.map(([u,v,k])=>[u,v-Math.min(260,h*k*1.65)]);
    for(let j=0;j<4;j++){
       const k=(j+1)%4;
       if(pts[k][0]<pts[j][0])continue;
       polygon(g,[pts[j],pts[k],roof[k],roof[j]]);
       g.fillStyle=j%2?'#03172a':'#06243a';g.fill();
       line(g,'#287eac',bound(z*.7,.55,1.3));
       if(h*z>22&&Math.abs(pts[j][0]-pts[k][0])>16){
         g.beginPath();
         for(let a=4;a<h*1.65&&a*z<250;a+=5){
            g.moveTo(pts[j][0],pts[j][1]-a*pts[j][2]);
            g.lineTo(pts[k][0],pts[k][1]-a*pts[k][2]);
         }
         line(g,'#185884',.65);
       }
    }
    polygon(g,roof);g.fillStyle='#092944';g.fill();line(g,z>.5?'#5fbcdf':'#297498',Math.min(1.6,z+.45));
 }
}
function streets(g,w,view,geo,net){
 // Bucket each projected segment once. Perspective used to scan
 // every road five times for the five apparent stroke widths.
 const groups=Array.from({length:9},()=>Array.from({length:view.three?5:1},()=>[])),labels=new Map(),trees=[];
 const {rect,project}=geo,{X,Y,start,info,target}=net;
 const min=view.scale<.012?4:view.scale<.045?4:view.scale<.09?3:view.scale<.17?2:1;
 const edge=(a,e)=>{
    const t=info[e],r=rank(t);if(t>>>30||r<min||r===7&&min>2)return;
    const b=target[e],p=project(X[a],Y[a]),q=project(X[b],Y[b]);
    if(Math.max(p[1],q[1])<geo.top||Math.min(p[1],q[1])>1040||Math.max(p[0],q[0])<0||Math.min(p[0],q[0])>w)return;
    const band=view.three?Math.min(4,Math.floor((p[2]+q[2])*.93)):0;
    groups[r][band].push(p,q);
    if((t&(1<<29))&&r>=4)groups[8][band].push(p,q);
    const x=(p[0]+q[0])/2,y=(p[1]+q[1])/2;
    if(view.three&&r>=2&&r<5&&y>320&&p[2]>.46&&a%2===0&&view.low){
       const dx=q[0]-p[0],dy=q[1]-p[1],l=Math.hypot(dx,dy)||1;
       trees.push([x+dy/l*14*p[2],y-dx/l*14*p[2],bound(p[2]*26,12,72)]);
    }
    if(x<w*.05||x>w*.92||y<geo.top+38||y<205||y>870||r===7)return;
    const name=net.name(t);
    if(!name||name.length>28||r<2&&min===1)return;
    const score=r*95-Math.abs(x-w*.5)*.075-Math.abs(y-510)*.1+Math.min(45,Math.abs(q[0]-p[0]));
    if((labels.get(name)?.score??-Infinity)<score)labels.set(name,{name,x,y,score});
 };
 if(min>=3){
    // Compact offsets preserve the original drawing order without a boxed JS array.
    if(!net.main){
       const major=t=>!(t>>>30)&&rank(t)>=3&&rank(t)<7;
       const spans=new Uint32Array(65537);
       let count=0;
       for(let c=0;c<65536;c++){
          for(let i=start[net.grid[c]];i<start[net.grid[c+1]];i++)if(major(info[i]))count+=2;
          spans[c+1]=count;
       }
       const pairs=new Uint32Array(count);
       let next=0;
       for(let a=0;a<net.n;a++)for(let i=start[a];i<start[a+1];i++)
          if(major(info[i])){pairs[next++]=a;pairs[next++]=i}
       net.main={spans,pairs};
    }
    const {spans,pairs}=net.main;
    cells(rect,c=>{
       for(let i=spans[c];i<spans[c+1];i+=2){
          const a=pairs[i];if(X[a]>=rect[0]&&X[a]<=rect[2]&&Y[a]>=rect[1]&&Y[a]<=rect[3])edge(a,pairs[i+1]);
       }
    });
 }else net.each(rect,a=>{for(let i=start[a];i<start[a+1];i++)edge(a,i)});
 for(const r of [1,2,3,4,5,7,6,8]){
    for(let k=0;k<groups[r].length;k++){
       const roads=groups[r][k];if(!roads.length)continue;
       g.beginPath();
       for(let i=0;i<roads.length;i+=2){
           const a=roads[i],b=roads[i+1];
           g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);
       }
       const z=view.three?.31+k*.55:view.scale;
       const width=bound([0,8,11,15,17,18,16,8,16][r]*z,r>=5?2.4:r>=3?1.25:.75,40);
       if(width>3)line(g,'#01101c',width+3);
       line(g,r>=5?'#71b8ef':r>=3?'#549fc5':'#246288',width+(width>4?1:0));
       if(width>=3)line(g,r>=5?'#164167':r>=3?'#0b273e':'#041b2e',width-(r>=5?3:1.7));
       if(width>8&&r>=3){g.setLineDash([7,9]);line(g,'#7bcfed99',1.1);g.setLineDash([])}
    }
 }
 for(const tree of trees.slice(0,65))palm(g,...tree);
 return [...labels.values()].sort((a,b)=>b.score-a.score);
}
function routeInk(g,w,view,geo,route,d,action){
 if(!route)return;
 const {project}=geo;
 const screen=p=>project(p.x,p.y);
 const ps=route.path;
 const start=route.sample(Math.max(0,d-2100/view.scale));
 let prev=screen(start);
 g.beginPath();g.moveTo(...prev.slice(0,2));
 for(let i=start.i+1;i<ps.length;i++){
    const p=screen(ps[i]);
    if(view.three&&p[3]<-170/view.scale&&prev[3]<-170/view.scale)g.moveTo(p[0],p[1]);else g.lineTo(p[0],p[1]);
    prev=p;
 }
 const thickness=view.scale<.1?.62:1;
 for(const [width,color] of [[48,'#ff75000e'],[35,'#ff82001a'],[24,'#ff960035'],[16,'#965009'],[13,'#ff9900'],[5,'#ffeb93'],[2,'#fffbd6']])line(g,color,width*thickness);
 if(view.centered){
    const [x,y]=screen(ps[0]);g.beginPath();g.arc(x,y,12,0,tau);g.fillStyle='#63f8e0';g.fill();line(g,'#112736',3);
 }
 if(action&&action.kind!=='Arrive'&&view.scale>.1){
    const a=screen(route.sample(action.d+30)),b=screen(route.sample(action.d+55));
    const angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
    g.save();g.translate(b[0],b[1]);g.rotate(angle);
    polygon(g,[[-16,-16],[17,0],[-16,16],[-6,0]]);g.fillStyle='#fff5d6';g.fill();line(g,'#ff9e03',3);g.restore();
 }
 const [x,y]=screen(ps.at(-1));
 g.beginPath();g.arc(x,y,12,0,tau);g.fillStyle='#061520';g.fill();line(g,'#ffb130',5);
 g.fillStyle='#fff3dd';g.fillRect(x-5,y-5,10,10);
}
function lettering(g,w,view,labels,geo,route,action){
 const bounds=[[0,642,247,755],[0,0,550,225],[0,0,180,398],[w-226,0,w,535],[0,739,550,1024],[w-435,690,w,1024],[w/2-110,510,w/2+110,758],[0,895,w,1024]];
 const place=(value,x,y,size=21,shield=false,primary=false)=>{
   g.font='600 '+size+'px Arial, sans-serif';
   const m=g.measureText(value).width*.5+12,n=shield?34:size*.8;
   if(x<m||x>w-m||y<n||y>1000||bounds.some(([l,t,r,b])=>x+m>l&&x-m<r&&y+n>t&&y-n<b))return false;
   bounds.push([x-m-17,y-n-17,x+m+17,y+n+17]);
   g.textAlign='center';g.textBaseline='middle';
   if(shield){
      g.fillStyle='#eee6d3';polygon(g,[[x-m,y-n*.7],[x,y-n*.98],[x+m,y-n*.7],[x+m*.86,y+n*.37],[x,y+n*.9],[x-m*.86,y+n*.37]]);g.fill();line(g,'#0b1622',4);g.fillStyle='#021521';
   }else{
      g.lineWidth=7;g.strokeStyle='#02101af2';g.strokeText(value,x,y);
      g.fillStyle=primary?'#fff1dc':'#cbdfeb';
   }
   g.fillText(value,x,y);return true;
 };
 if(view.scale>.05){
    const nearest=cities.reduce((a,b)=>dist(view,b)<dist(view,a)?b:a);
    if(dist(view,nearest)<18000)place(nearest.name.toUpperCase().split('').join(' '),w/2+32,115,31,false,true);
 }
 if(route&&action&&action.kind!=='Arrive'&&view.scale>.1){
    const p=route.sample(action.d+Math.min(240,130/view.scale)),[x,y]=geo.project(p.x,p.y);
    if(y>=geo.top)place(action.road,x,y-37,28,false,true);
 }
 if(route&&view.centered){
    for(const p of [route.path[0],route.path.at(-1)]){
       const [x,y]=geo.project(p.x,p.y),city=cities.reduce((a,b)=>dist(p,a)<dist(p,b)?a:b);
       if(dist(city,p)<3500)place(city.name,x,y-42,27,false,true);
       bounds.push([x-21,y-21,x+21,y+21]);
    }
 }
 if(view.scale<.13){
    for(const c of cities){
       if(route&&view.centered&&(dist(c,route.path[0])<3500||dist(c,route.path.at(-1))<3500))continue;
       const [x,y]=geo.project(c.x,c.y);place(c.name,x,y,24,false,true)
    }
 }
 let count=0;
 for(const o of labels){
    if(o.name===action?.road||route&&!view.centered&&Math.abs(o.x-w/2)<85)continue;
    const shield=o.name.match(/^(?:I|US|CA)[ -](\d+)/);
    if(place(shield?shield[1]:o.name,o.x,o.y-12,shield?27:20,!!shield)&&++count>=(view.three?3:view.scale<.05?3:5))break;
 }
}
export function paint(canvas,net,terrain,view,route,d,action,size){
 const rect=size||canvas.getBoundingClientRect(),w=rect.width*1024/rect.height;
 const res=Math.min(1.35,size?.ratio||globalThis.devicePixelRatio||1,1770/rect.width)*(view.preview ? .67 : 1);
 const W=Math.round(rect.width*res),H=Math.round(rect.height*res);
 if(!W||!H)return;
 if(canvas.width!==W)canvas.width=W;
 if(canvas.height!==H)canvas.height=H;
 const g=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
 g.setTransform(W/w,0,0,H/1024,0,0);g.lineCap=g.lineJoin='round';
 g.fillStyle='#031522';g.fillRect(0,0,w,1024);
 const geo=projection(view,w);
 if(view.three)skyline(g,w,view,terrain);
 g.save();g.beginPath();g.rect(0,geo.top,w,1024-geo.top);g.clip();
 g.fillStyle='#031522';g.fillRect(0,geo.top,w,1024);
 relief(g,w,view,geo,terrain);
 view.low=terrain.elevation(view.x,view.y)<470;
 const labels=streets(g,w,view,geo,net);
 structures(g,w,view,geo,terrain);
 if(view.three){
    const fog=g.createLinearGradient(0,geo.top,0,geo.top+180);
    fog.addColorStop(0,'#042037ef');fog.addColorStop(1,'#03203900');
    g.fillStyle=fog;g.fillRect(0,geo.top,w,184);
 }
 routeInk(g,w,view,geo,route,d,action);
 g.restore();
 lettering(g,w,view,labels,geo,route,action);
 return {w,geo};
}
