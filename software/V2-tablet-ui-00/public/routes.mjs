// Offline estimates only. The undirected Census graph lacks turn restrictions.
import {riverside as R} from './riverside.mjs';
export const roles={home:'Home',work:'Work',store:'Grocery store',store2:'Second store',plug:'Usual charger',other:'Regular stop'};
export const miles=(a,b)=>Math.hypot((a.x-b.x)*.000574,(a.y-b.y)*.000691);
export const covered=p=>!!p&&p.x>=0&&p.x<=36000&&p.y>=0&&p.y<=22500;
export function locate(p,saved,prior=null){
 if(!p||!Number.isFinite(p.precision)||p.precision>55||p.precision<0||p.age>18000||p.age<0||!Number.isFinite(p.age))return null;
 const r=Object.keys(saved).filter(k=>roles[k]).map(k=>[k,miles(p,saved[k])*1609]).sort((a,b)=>a[1]-b[1]);
 if(!r.length||r[0][1]>(prior===r[0][0]?145:88))return null;
 if(r[1]&&r[1][1]-r[0][1]<Math.max(35,p.precision))return null;return r[0][0]
}
const node=i=>({x:R.nodes[i][0],y:R.nodes[i][1]});
let adj=null,index=new Map(),forest=[];
function network(){
 if(adj)return;
 adj=R.nodes.map((p,i)=>{let id=(p[0]>>9)*100+(p[1]>>9);if(!index.has(id))index.set(id,[]);index.get(id).push(i);return []});
 for(let [a,b] of R.edges){let d=miles(node(a),node(b));adj[a].push([b,d]);adj[b].push([a,d])}
 // Ignore parking-lot fragments disconnected from the main grid.
 let seen=new Set(),largest=[];
 for(let i=0;i<adj.length;i++)if(!seen.has(i)){
  let list=[i];seen.add(i);for(let u of list)for(let [v] of adj[u])if(!seen.has(v)){seen.add(v);list.push(v)}
  if(list.length>largest.length)largest=list
 }
 const keep=new Set(largest);for(let [k,a] of index)index.set(k,a.filter(i=>keep.has(i)));
}
export function nearbySite(p){
 if(!covered(p)||!Number.isFinite(p.precision)||p.precision>40||p.age>18000)return null;
 const found=R.sites.filter(s=>miles(s,p)<.06).sort((a,b)=>miles(a,p)-miles(b,p));
 return found[0]||null
}
function snap(p){
 if(!covered(p))return null;network();let best=.36,idx=-1;
 for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++)for(const n of index.get(((p.x>>9)+i)*100+(p.y>>9)+j)||[]){
  let d=miles(p,node(n));if(d<best){best=d;idx=n}
 }
 return idx<0?null:{idx,spur:best}
}
function tree(id){
 const hit=forest.find(t=>t.id===id);if(hit)return hit;
 const cost=new Float64Array(adj.length).fill(Infinity),prev=new Int32Array(adj.length).fill(-1),heap=[[0,id]];cost[id]=0;
 while(heap.length){
  const [d,u]=heap[0],item=heap.pop();if(heap.length){let k=0;while(k*2+1<heap.length){let child=k*2+1;if(child+1<heap.length&&heap[child+1][0]<heap[child][0])child++;if(heap[child][0]>=item[0])break;heap[k]=heap[child];k=child}heap[k]=item}
  if(d!==cost[u])continue;
  for(const [v,w] of adj[u])if(d+w<cost[v]){
   cost[v]=d+w;prev[v]=u;let q=heap.length;
   while(q>0){let parent=(q-1)>>1;if(heap[parent][0]<=d+w)break;heap[q]=heap[parent];q=parent}
   heap[q]=[d+w,v]
  }
 }
 const t={id,cost,prev};forest.unshift(t);forest.length=Math.min(4,forest.length);return t
}
export function routing(from,to,filter='any'){
 const A=snap(from),B=snap(to),a=A&&tree(A.idx),b=B&&tree(B.idx);
 const dist=(root,end,spur)=>root&&end&&Number.isFinite(root.cost[end.idx])?root.cost[end.idx]+end.spur+spur:null;
 const travel=dist(a,B,A?.spur);
 function path(root,z){let arr=[];if(!root||!z)return arr;for(let i=z.idx;i!==-1;i=root.prev[i])arr.push(node(i));return arr.reverse()}
 const list=[];
 if(a)for(let s of R.sites){
  if(filter!=='any'&&!s[filter])continue;
  const z=snap(s),leg=dist(a,z,A.spur),next=dist(b,z,B?.spur);
  if(leg==null)continue;const delta=next!=null&&travel!=null?Math.max(0,leg+next-travel):null;
  list.push({...s,leg,next,delta,rank:leg*.34+(delta??leg),path:()=>path(a,z).concat(path(b,z).reverse())})
 }
 list.sort((v,w)=>v.rank-w.rank);
 return {travel:travel!=null&&miles(from,to)<.03?0:travel,line:path(a,B),list,siteCount:R.sites.length}
}
export const clamp=(v,l,h)=>Math.min(h,Math.max(l,v));
export function energy(soc,distance,profile){
 const {capacity,eff,reserve}=profile,valid=[capacity,eff,reserve,soc].every(Number.isFinite)&&capacity>0&&eff>0&&soc>=0&&soc<=100&&reserve>=0&&reserve<100;
 const full=capacity*eff,range=valid?Math.max(0,(soc-reserve)*full/100):null;
 if(!valid||!Number.isFinite(distance)||distance<0)return {range,arrival:null,need:null,state:'unknown'};
 const need=distance/eff,arrival=soc-100*need/capacity;
 return {range,arrival,need,state:arrival<0?'short':arrival<reserve?'reserve':'within'}
}
export function chargeTrip(site,soc,profile){
 const arrive=energy(soc,site.leg,profile),goal=site.next==null?null:Math.ceil(profile.reserve+100*site.next/(profile.eff*profile.capacity));
 const target=goal==null?null:Math.max(goal,Math.ceil(arrive.arrival??0));
 return {arrive,goal,target,added:target==null||arrive.arrival==null||arrive.arrival<0||goal>100?null:Math.max(0,(target-arrive.arrival)*profile.capacity/100)}
}

export const roads=R;
