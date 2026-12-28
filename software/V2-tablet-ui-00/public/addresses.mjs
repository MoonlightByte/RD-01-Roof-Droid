// Exact house-number lookup. The index is sorted by number, so even a very
// common street never needs a full scan. Coordinates are in the road pack frame.
const units='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const digits=w=>w==='oh'?0:units.indexOf(w);
const words=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'.]/g,'').replace(/[^a-z0-9]+/g,' ').trim().split(' ');
export function houseNumber(input){
 const a=words(input);
 let total=0,group='',i=0;
 for(;i<a.length;i++){
   const w=a[i],n=digits(w),t=tens.indexOf(w);
   if(/^\d+$/.test(w)){group+=w;continue}
   if(n>=0){group+=n;continue}
   if(t>1){
      const u=digits(a[i+1]);
      group+=10*t+(u>0&&u<10?(i++,u):0);
      continue;
   }
   if(w==='thousand'&&group&&!total){total=Number(group)*1000;group='';continue}
   if(w==='hundred'&&group&&Number(group)<100&&total%1000===0){total+=Number(group)*100;group='';continue}
   if(w==='and'&&total&&!group&&(digits(a[i+1])>=0||tens.indexOf(a[i+1])>1))continue;
   break;
 }
 if(!i||group.length>6||total+Number(group)>999999)return null;
 return {number:total+Number(group),rest:a.slice(i).join(' ')};
}
const abbr={street:'st',avenue:'ave',boulevard:'blvd',highway:'hwy',court:'ct',place:'pl',circle:'cir',terrace:'ter',lane:'ln',drive:'dr',road:'rd',way:'way',parkway:'pkwy',trail:'trl',north:'n',south:'s',east:'e',west:'w',northeast:'ne',northwest:'nw',southeast:'se',southwest:'sw',saint:'st',mount:'mt'};
const ordinals='- first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth'.split(' ');
const canonical=s=>words(s).map(w=>Object.hasOwn(abbr,w)?abbr[w]:ordinals.includes(w)?String(ordinals.indexOf(w)):w.replace(/^(\d+)(st|nd|rd|th)$/,'$1')).join(' ');
export function postalCode(input){
 const code=words(input).map(w=>digits(w)>=0&&digits(w)<10?digits(w):w).join('');
 return /^\d{5}$/.test(code)?code:'';
}
export function unpackAddresses(buffer){
 const data=new DataView(buffer),u=i=>data.getUint32(i,true);
 if(u(0)!==0x31524441||12+u(4)+14*u(8)!==buffer.byteLength)throw Error('Invalid address pack');
 const [streets,places]=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,12,u(4))));
 const offset=12+u(4),count=u(8);
 return function lookup(input){
   const parsed=houseNumber(input);
   if(!parsed||!parsed.rest)return [];
   const {number,rest}=parsed;
   let a=words(rest),zip=postalCode(a.at(-1));
   if(zip)a.pop();
   else if(a.length>5&&(zip=postalCode(a.slice(-5).join(' '))))a.splice(-5);
   const key=canonical(a.join(' ').replace(/ (ca|california)$/,''));
   const out=[];
   let lo=0,hi=count;
   while(lo<hi){
     const mid=(lo+hi)>>>1;
     if((u(offset+mid*14)&0xffffff)<number)lo=mid+1;else hi=mid;
   }
   for(let i=offset+lo*14;i<data.byteLength;i+=14){
     const n=u(i);
     if((n&0xffffff)!==number)break;
     const b=u(i+4),street=streets[b&0xffffff];
     const [city,postal]=places[(b>>>24)*256+data.getUint16(i+12,true)];
     if(zip&&zip!==postal)continue;
     const st=canonical(street);
     if(!st||key!==st&&(!city||key!==st+' '+canonical(city)))continue;
     const xy=u(i+8),x=(xy&65535)+((n>>>24)&3)*65536,y=(xy>>>16)+(n>>>26)*65536;
     const name=[number+' '+street,city,postal].filter(Boolean).join(', ');
     if(!out.some(p=>Math.hypot(x-p.x,y-p.y)<15))out.push({name,x,y});
   }
   return out.sort((a,b)=>a.name.localeCompare(b.name));
 };
}
