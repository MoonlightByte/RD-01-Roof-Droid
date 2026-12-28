// RD01's 1440 x 900 instrument artwork. All measured values are supplied by the presentation layer.
const valid=Number.isFinite;
const times=(n,make)=>Array.from({length:n},(_,i)=>make(i)).join('');
export const escapeText=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const ice='#8de2ff',gold='#ffb62d',teal='#70f3df',pale='#ffefd8',fog='#a7c8db',blue='#3c7692';
const st=(x,y,s,size=20,color=pale,w=600,anchor='start',more='')=>`<text x="${x}" y="${y}" font-size="${size}" font-weight="${w}" text-anchor="${anchor}" fill="${color}" ${more}>${escapeText(s)}</text>`;
const sm=(x,y,s,col=fog,anc='start')=>st(x,y,s,16,col,700,anc,'letter-spacing="1.9"');
const line=(d,c=blue,w=1.4,style='')=>`<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" ${style}/>`;
const circ=(x,y,r,fill='none',stroke='none',w=1,other='')=>`<circle cx="${x}" cy="${y}" r="${r}" stroke="${stroke}" fill="${fill}" stroke-width="${w}" ${other}/>`;
const node=(x,y,c=ice)=>circ(x,y,11,'#03182799',c,1.5)+circ(x,y,4.6,c);
const radial=(r,d)=>[r*Math.sin(Math.PI*d/180),-r*Math.cos(Math.PI*d/180)];
const arc=(r,a,b)=>`M${radial(r,a)}A${r} ${r} 0 ${b-a>180?1:0} 1 ${radial(r,b)}`;
const ticks=(r,n,maj=5,alpha=0,length=360)=>times(n,(i)=>{
  const a=alpha+i*length/n, k=i%maj===0;
  return line(`M${radial(r,a)}L${radial(r-(k?16:6),a)}`,k?'#baedff':'#5193b6',k?2:1.1);
});
export const gradients=`<defs>
 <linearGradient id="barline" x1="0" x2="1"><stop stop-color="#236ea4"/><stop offset=".54" stop-color="#65dfff"/><stop offset="1" stop-color="#eafffc"/></linearGradient>
 <linearGradient id="sweep" x1="0" x2="0" y1="1" y2="0"><stop stop-color="#26ceff" stop-opacity=".01"/><stop offset="1" stop-color="#5cdaff" stop-opacity=".46"/></linearGradient>
 <linearGradient id="plan" x1="0" x2="0" y1="1" y2="0"><stop stop-color="#ffb121" stop-opacity=".04"/><stop offset="1" stop-color="#ffb121" stop-opacity=".43"/></linearGradient>
 <linearGradient id="metal"><stop stop-color="#153952"/><stop offset=".2" stop-color="#7daac3"/><stop offset=".5" stop-color="#234f68"/><stop offset=".8" stop-color="#95c5db"/><stop offset="1" stop-color="#143852"/></linearGradient>
 <radialGradient id="halo"><stop stop-color="#55e5ff" stop-opacity=".26"/><stop offset="1" stop-color="#0798cf" stop-opacity="0"/></radialGradient>
 <pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M-1 1L1 -1M0 9L9 0M8 10L10 8" stroke="#5084a6" stroke-width="1"/></pattern>
 </defs>`;
const art=(w,h,d,classes='visual')=>`<svg viewBox="0 0 ${w} ${h}" aria-hidden="true" class="${classes}">${d}</svg>`;
export function pedestal(){
 let d=`<g transform="translate(405 391)"><ellipse rx="385" ry="138" fill="url(#halo)"/><g transform="scale(.87 .27)">`;
 for(const r of [320,338,352,372])d+=circ(0,0,r,'none',r===338?'#4bc4ff':'#33749c',r===338?3:1.5);
 d+=ticks(365,156,6)+line(arc(350,91,119),ice,5)+line(arc(350,131,152),ice,5)+line(arc(350,213,256),ice,5)+line(arc(352,264,279),gold,6);
 return d+'</g></g>';
}
export function speedDial(speed,gear,angle,stalk,estimate=null){
 const val=valid(speed)?Math.round(speed/1.609344):null,at=-131+262*Math.max(0,Math.min(val,100))/100;
 // Only the wheel graphic can coast. Numbers remain raw or unavailable.
 const wheelAngle=valid(estimate)?-estimate:valid(angle)?-angle:0;
 const steer=valid(angle)?Math.round(Math.abs(angle))+'°'+(Math.abs(angle)<.5?'':angle>0?' left':' right'):'—';
 const gearIndex='PRND'.indexOf(gear||'?');
 const direction=stalk==='left'?'Left signal input':stalk==='right'?'Right signal input':stalk==='off'?'Signal off':'Signal unavailable';
 const scale=times(101,i=>{let a=-131+i*2.62,k=i%10===0;
  return line('M'+radial(198,a)+'L'+radial(k?178:i%5===0?184:192,a),i<=val?ice:k?'#d8edf5':'#437595',k?2.6:1.4)+
   (k?st(...radial(153,a),i,19,i<=val?pale:fog,600,'middle','dy="6"'):'')});
 let ring=`<g transform="translate(252,297)">${circ(0,0,218,'url(#halo)')}${line(arc(217,-131,131),'#3b7899',1.4)}${line(arc(207,-131,131),'#123348',8)}${line(arc(207,-131,at),'url(#barline)',9)}${scale}
 ${line(arc(120,-133,133),'#386888',1)}${line(arc(222,98,131),gold,3)}
 <g opacity="${val===null?0:1}" transform="rotate(${at})"><path d="M0 -227L-8 -201L0 -177L8 -201Z" fill="#ffbc40" stroke="#ffe3a3" stroke-width="1.4"/></g>
 ${st(0,23,val??"—",100,pale,700,'middle','letter-spacing="-4"')}${sm(0,61,'MPH',ice,'middle')}
 ${times(4,i=>st(-75+i*50,130,'PRND'[i],24,i===gearIndex?gold:'#7894aa',700,'middle'))}
 <rect opacity="${gearIndex<0?0:1}" x="${gearIndex*50-97}" y="98" width="44" height="45" rx="8" fill="#ffae1c14" stroke="#ffb73b" stroke-width="1.5"/></g>`;
 let wheel=`<g transform="translate(636,250)">${line(arc(119,-99,99),'#3b6a82',2)}${ticks(117,37,6,-90,185)}${line(arc(124,Math.max(-98,Math.min(0,wheelAngle)),Math.min(98,Math.max(0,wheelAngle))),gold,5)}
 <g transform="rotate(${wheelAngle})">${circ(0,0,87,'#061522','#b0e2f6',9)}${circ(0,0,79,'none','#4686a8',1.5)}
 <path d="M-80 -14L-34 -14Q0 -29 34 -14H80V5L38 13Q15 24 14 79H-14Q-15 24 -38 13L-80 5Z" fill="#1e4962" stroke="#9ed8f4" stroke-width="2"/>
 ${circ(0,0,27,'#061626',ice,2)}${circ(0,0,10,'#4184ac')} ${line('M-8 -87h16',gold,10)}</g></g>`;
 return art(820,610,ring+wheel+st(636,384,steer,36,gold,700,'middle')+sm(636,417,valid(estimate)?'EST. WHEEL':'STEERING',valid(estimate)?gold:fog,'middle')+line('M509 130v290','#23506a')+
 `<path opacity="${['left','right'].includes(stalk)?1:0}" transform="${stalk==='right'?'translate(196 0) scale(-1 1)':''}" d="M70 466L94 448V458H126V474H94V484Z" fill="${teal}"/>`+st(141,473,direction,22,teal)+sm(746,473,valid(speed)?Math.round(speed)+' KM/H':'— KM/H',fog,'end'));
}
function trace(a,col,x,y,w,h,min,max,dot=true){
 if(a.length<2||!a.every(valid)||!(max>min))return '';
 const pts=a.map((m,i)=>[x+i*w/(a.length-1),y+h-h*(m-min)/(max-min)]);
 const curve='M'+pts.map(p=>p.join(',')).join('L');
 return `<path d="${curve}V${y+h}H${x}Z" fill="${col}" opacity=".062"/>`+
 line(curve,col,3,'stroke-linecap="round" stroke-linejoin="round"')+(dot?node(...pts.at(-1),col):'');
}
export function batteryGraphic(charge,temperature){
 const P=(x,y,z=0)=>[349+x*1.04-y*.68,184+x*.36+y*.5-z].join(',');
 function poly(pts,fill,stroke='#4887a2',w=1.3){
  return `<polygon points="${pts.map(p=>P(...p)).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${w}" stroke-linejoin="round"/>`;
 }
 const block=(x,y,w,d,z,h,top,front,side,s='#65b6d7')=>
  poly([[x,y+d,z],[x+w,y+d,z],[x+w,y+d,z+h],[x,y+d,z+h]],front,s)+
  poly([[x+w,y,z],[x+w,y+d,z],[x+w,y+d,z+h],[x+w,y,z+h]],side,s)+
  poly([[x,y,z+h],[x+w,y,z+h],[x+w,y+d,z+h],[x,y+d,z+h]],top,s);
 let v='<ellipse cx="400" cy="335" rx="398" ry="141" fill="url(#halo)"/>';
 v+=line('M62 282L327 122L747 265M95 309L515 458L761 293','#36748f',1.2,'stroke-dasharray="6 9"');
 v+=block(-23,-24,397,228,0,17,'#17354c','#112938','#0b202f','#508ba2');
 v+=block(-16,-17,383,214,17,7,'#031621','#29627d','#0d3953','#66b5cf');
 for(let j=0;j<2;j++)for(let i=0;i<4;i++){
  const x=89*i,y=95*j;
  v+=block(x,y,83,87,24,44,'#104456','#103d51','#072334','#57bad4');
  for(let k=0;k<10;k++){
   const xx=x+3+k*7.8;
   const on=valid(charge)&&(i+j*4)*10+k<Math.round(.8*charge);
   const c=on?'#72f2e5':'#497087';
   v+=poly([[xx,y+4,69],[xx+5.6,y+4,69],[xx+5.6,y+83,69],[xx,y+83,69]],on?'#2cacc1':'#17394a',c,.95);
   v+=poly([[xx,y+87,31],[xx+5.6,y+87,31],[xx+5.6,y+87,65],[xx,y+87,65]],on?'#167f9c':'#18455c',c,.7);
  }
  for(const k of [9,71])v+=line('M'+P(x+3,y+k,70)+'L'+P(x+80,y+k,70),'#c4fdfc',1.4);
  for(const k of [6,78])v+=circ(...P(x+k,y+8,72).split(','),2.5,'#f1feff');
 }
 for(let i=0;i<3;i++)v+=line('M'+P(359,-8,26)+'L'+P(359,182+i*3,26)+'L'+P(0,182+i*3,26),i===1?'#ffb33c':'#744424',i===1?3:2);
 v+=block(162,201,41,12,0,17,'#ffba4c','#d67510','#9f510b','#ffd382');
 v+=line('M49 218H167L328 179',ice)+node(328,179)+sm(48,174,'CHARGE',ice)+st(48,205,valid(charge)?charge.toFixed(1)+'%':'—',30,teal);
 v+=line('M533 202L596 156H750',ice)+node(533,202)+sm(750,111,'PACK MEAN',ice,'end')+st(750,143,temperature,28,pale,700,'end');
 return art(820,510,v);
}
function carPlan(tires=false,doors=false,alert=-1){
 let s=`<g stroke-linejoin="round" stroke-linecap="round">
 <rect x="-80" y="-138" width="160" height="287" rx="50" fill="#020d13" opacity=".75"/>
 ${[-1,1].map(k=>[-98,90].map(y=>`<g transform="translate(${k*76},${y})"><rect x="-11" y="-32" width="22" height="64" rx="6" fill="#07121b" stroke="${tires?(alert===(k>0?1:0)+(y>0?2:0)?gold:ice):blue}" stroke-width="2"/>${times(8,i=>line('M-8 '+(-26+i*7.4)+'h16',tires&&alert===(k>0?1:0)+(y>0?2:0)?'#b98740':'#456882',2))}</g>`).join('')).join('')}
 <path d="M0 -174Q56 -174 67 -151Q75 -137 75 -73L78 42L76 126Q76 168 49 172Q0 178 -49 172Q-76 168 -76 126L-78 42L-75 -73Q-75 -137 -67 -151Q-56 -174 0 -174Z" fill="url(#metal)" stroke="#bceaff" stroke-width="2.4"/>
 <path d="M-43 -151Q0 -162 43 -151L53 -114Q0 -121 -53 -114Z" fill="#10374e" stroke="#73b9d7"/>
 <path d="M-64 -104Q0 -133 64 -104L61 104L49 133Q0 143 -49 133L-61 104Z" fill="#021019" stroke="#a7edff" stroke-width="2"/>
 <path d="M-61 -102Q0 -127 61 -102L50 -47Q0 -59 -50 -47Z" fill="#17445f" stroke="#5e9ab6" stroke-width="1.6"/>
 <path d="M-49 -40Q0 -53 49 -40L52 83Q0 94 -52 83Z" fill="#0b2436" stroke="#78adcb" stroke-width="1.6"/>
 <path d="M-48 94Q0 103 48 94L50 120Q0 140 -50 120Z" fill="#1a4257" stroke="#71a8bd"/>
 ${[-1,1].map(k=>`<g transform="scale(${k},1)">
 <path d="M57 -52L69 -83V82L58 96Z" fill="#061824" stroke="${doors?teal:'#68a8cd'}" stroke-width="2"/>
 <path d="M71 -68L94 -57V-49L70 -54Z" fill="#478ca9" stroke="#a6d7f2" stroke-width="2"/>
 <path d="M14 -164H33L40 -153H10Z" fill="#07141e" stroke="#7ab3d6"/>
 <path d="M45 -152L63 -139L64 -120L55 -127Z" fill="#d4fbff" stroke="#a8e4ff"/>
 <path d="M62 125L57 147L31 150" stroke="#ff927b" fill="none" stroke-width="5"/>
 <path d="M55 8H75M51 -43L65 -80M75 37H53M51 85L68 100" stroke="#5592ac"/>
 </g>`).join('')}
 <path d="M-44 159Q0 165 44 159M-36 -142Q0 -151 36 -142" fill="none" stroke="#91bad2" stroke-width="2"/>
 ${circ(0,-159,5,'#96d8fc','#031119',2)}
 </g>`;
 return s;
}

export function overviewArt(hood,doors,tires,pilot){
 const guide=(x,y,l,v,path,c=ice,align='start')=>line('M'+path,c,1.5)+sm(x,y,l,c,align)+st(x,y+31,v,25,pale,700,align);
 return art(840,610,
  guide(54,148,'HOOD',hood,'55 191 H168 L284 304')+node(284,304)+
  guide(773,110,'DOORS',doors,'773 154 H654 L527 278',ice,'end')+node(527,278)+
  guide(57,276,'TIRES',tires,'57 319 H150 L213 427 H407 L428 402',tires==='Mapped'?ice:gold)+node(428,402,gold)+
  guide(772,221,'CHARGE PILOT',pilot,'772 263 H679 L593 237',ice,'end')+node(593,237));
}
export function inspection(mask,labels,alert){
 const body=times(4,i=>{
   const back=i>1,right=i%2!==0,x=right?751:57,y=back?375:169,align=right?'end':'start';
   const sign=right?1:-1,pin=404+sign*(mask==='doors'?65:81),pinY=269+(back?1:-1)*(mask==='doors'?43:99);
   const c=i===alert||labels[i]==='Open'?gold:labels[i].startsWith('—')?fog:ice;
   return line(`M${x} ${y+18}h${-sign*161}L${pin} ${pinY}`,c,1.5)+node(pin,pinY,c)+
     sm(x,y-37,(back?'REAR ':'FRONT ')+(right?'RIGHT':'LEFT'),fog,align)+st(x,y,labels[i],29,c,700,align);
 });
 return art(808,610,`<g transform="translate(404 269)">${circ(0,0,222,'url(#halo)')}${line('M0 -191V198M-193 0H193','#376983',1.2,'stroke-dasharray="4 6"')}${carPlan(mask==='tires',mask==='doors',alert)}</g>`+body);
}
export function spark(samples,unit){
 const a=samples.filter(valid);
 const min=Math.floor(Math.min(...a)*10)/10-.1,max=Math.ceil(Math.max(...a)*10)/10+.1;
 const grid=times(3,i=>line('M62 '+(20+42*i)+'H448','#305876',1,'stroke-dasharray="4 4"')+
   (a.length?st(50,25+42*i,(max-(max-min)*i/2).toFixed(1),16,fog,500,'end'):''));
 return art(470,145,grid+sm(62,139,unit)+sm(446,139,'LATEST',ice,'end')+
   (a.length>1?trace(a,ice,62,20,380,84,min,max):st(254,69,'Waiting for samples',20,fog,500,'middle')));
}
export function driverGraph(rows){
 const chart=(y,name,key,color)=>{
   const a=rows.map(r=>r[key]).filter(valid).slice(-28);
   const max=Math.max(1,Math.ceil(Math.max(...a)));
   return sm(54,y,name,color)+times(8,i=>line('M'+(54+i*99)+' '+(y+17)+'v102','#305876',1,'stroke-dasharray="4 4"'))+
     line('M54 '+(y+119)+'h693',blue)+st(39,y+24,max,16,fog,500,'end')+st(39,y+123,0,16,fog,500,'end')+
     (a.length>1?trace(a,color,54,y+17,690,102,0,max):st(400,y+75,'Learning from matched drives',22,fog,500,'middle'));
 };
 return art(800,364,chart(25,'STEERING EFFORT  /  Nm','torque',ice)+chart(196,'ROTATION RATE  /  °/s','rate',gold)+sm(54,353,'EARLIER')+sm(743,353,'LATEST',ice,'end'));
}
export function radar(heading,target,bearing,hfov){
 const side=Math.sign(bearing);
 const sector=(a,c,id)=>!valid(a)?'':`<g transform="rotate(${a})"><path d="M0 0L${radial(190,-hfov/2)}A190 190 0 0 1 ${radial(190,hfov/2)}Z" fill="url(#${id})" stroke="${c}" stroke-width="1.5"/>${line(arc(190,-hfov/2,hfov/2),c,4)}${line('M0 0V-190',c,3)}</g>`;
 const compass=`<g transform="translate(404,279)">
 ${circ(0,0,242,'url(#halo)')}${[70,130,191,214].map(r=>circ(0,0,r,'none','#4884a3',1.2,r<140?'stroke-dasharray="3 7"':'')).join('')}
 ${times(8,i=>line('M0 0L'+radial(190,i*45),'#3f6b87',1,'stroke-dasharray="4 5"'))}${ticks(209,144,6)}
 ${sector(heading,ice,'sweep')}${sector(target,gold,'plan')}
 ${valid(bearing)?line('M0 0L'+radial(222,bearing),gold,1.9,'stroke-dasharray="4 4"')+node(...radial(190,bearing),gold):''}
 <g transform="scale(.51)">${carPlan()}</g>
 ${node(0,0,ice)}${sm(0,-228,'FRONT',ice,'middle')}${sm(0,242,'REAR',bearing===180?gold:fog,'middle')}${sm(-235,6,'LEFT',side<0?gold:fog,'end')}${sm(235,6,'RIGHT',side>0&&bearing<180?gold:fog)}
 </g>`;
 return art(808,610,compass);
}
export function timeline(event){
 const end=Math.max(.25,...[event?.duration,event?.inside,event?.observed].filter(valid))*1.12;
 const lane=(label,t,y,col)=>sm(44,y,label,col)+line('M44 '+(y+32)+'h672',blue)+
   (valid(t)?line('M44 '+(y+32)+'h'+(t/end*632),col,13)+st(55+t/end*632,y+38,t.toFixed(1)+' s',20,col):st(715,y+24,'Unconfirmed',20,fog,500,'end'));
 return art(780,320,times(6,i=>line('M'+(44+i*126.4)+' 30v245','#38718b',1,'stroke-dasharray="4 6"')+st(44+i*126.4,304,(end*i/5).toFixed(1)+' s',16,fog,500,'middle'))+
  lane('CUE DURATION',event?.duration,38,ice)+lane('PREDICTED VIEW',event?.inside,132,gold)+lane('OBSERVED VIEW',event?.observed,226,teal));
}
export function adapterArt(connected,online){
 const icons=['M-28 8L-19 -12H19L28 8V20H-28Z M-28 5H28M-19 12H-12M12 12H19M-19 20V26M19 20V26','M-32 9A32 32 0 0 1 32 9ZM-34 18H34M-9 -4A9 9 0 1 1 9 -4A9 9 0 1 1 -9 -4','M-30 -22H30V22H-30ZM-5 15H5'];
 let d=line('M123 127H679',blue,4)+line('M123 127H679',ice,1.5,'stroke-dasharray="6 7"');
 [117,400,684].forEach((x,i)=>{
   const c=i===0?!connected?gold:teal:i===1&&!online?gold:ice;
   d+=`<g transform="translate(${x} 127)">${circ(0,0,107,'url(#halo)')}${circ(0,0,78,'#051624',c,1.8)}${ticks(88,48,6)}${line(icons[i],c,5,'stroke-linecap="round"')}
    ${st(0,131,['BMW i3','RD01','Tablet'][i],28,pale,700,'middle')}${sm(0,166,[connected?'OBD READER':'NO DATA',online?'PI ZERO 2':'OFFLINE','ONN'][i],c,'middle')}</g>`;
 });
 return art(802,335,d+sm(260,114,'BLUETOOTH',ice,'middle')+sm(544,114,'WI-FI',ice,'middle'));
}
export const platform=art(840,610,pedestal());
