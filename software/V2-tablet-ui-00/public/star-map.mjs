// Project the bundled road graph in a north-up view. Markers and paths stay
// in the same coordinate system as the location adapter, including on zoom.
import {districts,zone} from './journey.mjs';
const X=36000,Y=22500,ratio=.831;
const rect=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
let sky;
function backdrop(terrain,roads){
  if(sky?.ready===!!terrain.naturalWidth&&sky?.network===!!roads)return sky;
  const surface=document.createElement('canvas');surface.width=2160;surface.height=1620;
  // The terrain is drawn once and read by both charts. Keep it independent
  // of the live camera's graphics buffers and rebuild after a context loss.
  const g=surface.getContext('2d',{willReadFrequently:true,alpha:false});
  g.fillStyle='#081e30';g.fillRect(0,0,2160,1620);
  if(terrain.naturalWidth){
    g.globalAlpha=.68;g.drawImage(terrain,0,0,2160,1620);g.globalAlpha=1;
  }
  const veil=g.createLinearGradient(0,0,2000,1620);
  veil.addColorStop(0,'#0a172db5');veil.addColorStop(.55,'#18234f63');veil.addColorStop(1,'#06152d9c');
  g.fillStyle=veil;g.fillRect(0,0,2160,1620);
  g.strokeStyle='#87add624';g.lineWidth=1;
  for(let i=0;i<=24;i++){g.beginPath();g.moveTo(i*90,0);g.lineTo(i*90,1620);g.stroke();g.beginPath();g.moveTo(0,i*90);g.lineTo(2160,i*90);g.stroke();}
  if(roads){
    g.beginPath();
    for(const [a,b] of roads.edges){
      const [x,y]=roads.nodes[a],[u,v]=roads.nodes[b];
      g.moveTo(x*.06,y*.072);g.lineTo(u*.06,v*.072);
    }
    g.lineWidth=1.45;g.strokeStyle='#70bfd877';g.stroke();
  }
  let s=637;
  const rnd=()=>((s=s*16807%2147483647)/2147483647);
  for(let k=0;k<970;k++){
    const x=rnd()*2160,y=rnd()*1620,r=rnd();
    g.fillStyle=r>.95?'#e4ffffbb':'#ade2ff66';
    g.fillRect(x,y,1+r*2,1+r*2);
    if(r>.975){g.fillRect(x+1,y-5,1,13);g.fillRect(x-5,y+1,13,1);}
  }
  sky={surface,ready:!!terrain.naturalWidth,network:!!roads};
  return sky;
}
function marker(g,x,y,r,color){
  g.beginPath();
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4,k=i%2?r*.32:r;
    g.lineTo(x+k*Math.cos(a),y+k*Math.sin(a));
  }
  g.closePath();g.fillStyle=color;g.fill();
}
export function starMap(canvas,buttons,pick,refresh){
  let zoom=1,pan=null,drag=null,project,cache='';
  canvas.addEventListener('contextrestored',()=>{sky=null;cache='';refresh();});
  const zoomBy=n=>{zoom=rect(zoom*n,1,8);if(zoom===1)pan=null;cache='';refresh();};
  document.getElementById(buttons+'-in').onclick=()=>zoomBy(1.65);
  document.getElementById(buttons+'-out').onclick=()=>zoomBy(1/1.65);
  document.getElementById(buttons+'-fit').onclick=()=>{pan=null;zoom=1;cache='';refresh();};
  canvas.onpointerdown=e=>{
    if(!project||!e.isPrimary)return;
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,origin:project,shift:false};
  };
  canvas.onpointermove=e=>{
    if(!drag||!e.isPrimary)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y,o=drag.origin;
    if(!drag.shift&&Math.hypot(dx,dy)<9)return;
    drag.shift=true;
    pan={x:o.cx-dx/o.s/ratio,y:o.cy-dy/o.s};
    refresh();
  };
  canvas.onpointercancel=()=>{drag=null;};
  canvas.onpointerup=e=>{
    if(!drag||!e.isPrimary)return;
    const tap=!drag.shift;drag=null;
    if(tap){
      const o=project,r=canvas.getBoundingClientRect();
      const p={x:rect(Math.round(o.cx+(e.clientX-r.left-r.width/2)/o.s/ratio),0,X-1),
        y:rect(Math.round(o.cy+(e.clientY-r.top-r.height/2)/o.s),0,Y-1)};
      if(zone(p))pick(p);
    }
  };
  return ({terrain,roads,fix,goal,path,site,trail,coverage})=>{
    const {width:w,height:h}=canvas.getBoundingClientRect();
    if(!w||!h)return;
    const d=Math.min(devicePixelRatio||1,1.5);
    const id=JSON.stringify([w,h,d,fix?.x,fix?.y,goal?.x,goal?.y,site?.id,path?.length,zoom,pan,!!roads,!!terrain.naturalWidth,trail?.length,coverage.length]);
    if(id===cache)return;
    // Resizing clears the canvas, even when assigned its current size.
    if(canvas.width!==Math.round(w*d))canvas.width=Math.round(w*d);
    if(canvas.height!==Math.round(h*d))canvas.height=Math.round(h*d);
    const g=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    // Use the same fractional CSS dimensions for drawing, dragging and taps.
    // Cover the chart uniformly, even if the panel is narrower than the sheet.
    g.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
    const scale=Math.max(w/(X*ratio),h/Y);
    let s=scale,center={x:X/2,y:Y/2};
    if(zone(fix)&&zone(goal)){
      const pts=[fix,goal,...(path||[])];
      if(zone(site))pts.push(site);
      const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y);
      const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);
      s=Math.max(scale,Math.min(scale*4,.72*w/(ratio*(r-l+1)),.57*h/(b-t+1)));
      center={x:(l+r)/2,y:(t+b)/2};
    }else if(zone(fix))center=fix;
    else if(zone(goal))center=goal;
    s*=zoom;
    const clamp=(x,extent,view)=>view>=extent?extent/2:rect(x,view/2,extent-view/2);
    const cx=clamp((pan??center).x,X,w/s/ratio),cy=clamp((pan??center).y,Y,h/s);
    project={cx,cy,s};
    const at=p=>[w/2+(p.x-cx)*s*ratio,h/2+(p.y-cy)*s];
    const u=Math.max(11,Math.min(18,w/49));
    g.fillStyle='#0a192f';g.fillRect(0,0,w,h);
    const [x0,y0]=at({x:0,y:0});
    g.drawImage(backdrop(terrain,roads).surface,x0,y0,X*ratio*s,Y*s);
    for(const cell of coverage){
      const [x,y]=at({x:cell%40*900,y:Math.floor(cell/40)*750});
      g.fillStyle='#26cdbb25';g.fillRect(x,y,s*ratio*900,s*750);
    }
    // Historic cells are approximate. They never become routing instructions.
    if(trail?.length){
      g.fillStyle='#ecbd76';
      for(const cell of trail){
        const [x,y]=at({x:(cell%40+.5)*900,y:(Math.floor(cell/40)+.5)*750});
        g.beginPath();g.arc(x,y,2.7,0,Math.PI*2);g.fill();
      }
    }
    if(path?.length){
      g.beginPath();for(const p of path)g.lineTo(...at(p));g.lineJoin=g.lineCap='round';
      for(const [width,color] of [[11,'#03101c'],[7,'#ffae21'],[2.5,'#fff3c9']]){
        g.lineWidth=width;g.strokeStyle=color;g.stroke();
      }
    }
    g.font='600 '+u+'px system-ui';g.textAlign='center';g.lineWidth=4;g.strokeStyle='#041426';
    for(const [label,a,b] of districts){
      const [x,y]=at({x:a,y:b});
      if(x<0||x>w||y<0||y>h)continue;
      const margin=g.measureText(label).width/2+8;
      const xx=rect(x,margin,w-margin);
      if(xx+margin>w*.91&&y<h*.36)continue;
      const near=[fix,goal,site].some(p=>zone(p)&&Math.hypot(...at(p).map((v,i)=>v-(i?y:x)))<38);
      if(!near)marker(g,x,y,7,'#a7ecff');
      const gap=near?28:12;
      const ty=y<gap+u+5?y+gap+u:y-gap;
      g.strokeText(label,xx,ty);g.fillStyle='#d7f4ff';g.fillText(label,xx,ty);
    }
    for(const [p,color] of [[goal,'#ffbf61'],[site,'#cea7ff'],[fix,'#85dcff']]){
      if(!zone(p))continue;
      const [x,y]=at(p);
      if(p===fix){
        const glow=g.createRadialGradient(x,y,2,x,y,68);glow.addColorStop(0,'#41ffe455');glow.addColorStop(1,'#41ffe400');
        g.fillStyle=glow;g.fillRect(x-68,y-68,136,136);
      }
      g.strokeStyle=color;g.lineWidth=2;g.fillStyle='#041826';g.beginPath();g.arc(x,y,12,0,Math.PI*2);g.fill();g.stroke();
      if(p===fix){g.beginPath();g.arc(x,y,6,0,Math.PI*2);g.fillStyle=color;g.fill();}
      else marker(g,x,y,10,color);
    }
    cache=id;
  };
}
