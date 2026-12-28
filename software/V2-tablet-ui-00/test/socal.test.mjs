import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cities,environment,point,fromTablet,toTablet,unpack,limit,dist,miles} from '../public/socal.mjs';
import {projection} from '../public/nav-scene.mjs';

const bin=key=>readFileSync(new URL('../public/socal-'+key+'.bin',import.meta.url)).buffer;
const net=unpack(bin('roads')),geo=environment(bin('height'),bin('city'),bin('land'));
const city=name=>cities.find(p=>p.name===name);

test('SoCal road graph and signed terrain heights, with regional building data',()=>{
 assert.ok(net.n>1100000&&net.m>2600000);
 assert.ok(geo.count>4800000);
 const bear=city('Big Bear Lake'),beach=city('Santa Monica');
 assert.ok(geo.elevation(bear.x,bear.y)>1900);
 assert.ok(geo.elevation(beach.x,beach.y)<100);
 assert.equal(net.route(city('Riverside'),point(-123,37)),null);
 assert.equal(net.route(city('Riverside'),city('Riverside')),null);
 assert.throws(()=>unpack(new ArrayBuffer(256)),/Invalid road pack/);
});
test('Saved coordinates and both camera projections round trip within a metre',()=>{
 for(const p of cities){
   assert.ok(dist(fromTablet(toTablet(p)),p)<1);
   for(const three of [true,false]){
     const {project,inverse}=projection({...p,three,heading:1.2,scale:.8},1536);
     const target={x:p.x+202,y:p.y-80};
     assert.ok(dist(inverse(...project(target.x,target.y)),target)<.01);
   }
 }
});
test('Riverside replay opens on a real right turn and mapped 35 mph segment',()=>{
 const r=net.route(city('Riverside'),city('UC Riverside'));
 assert.equal(r.turns[0].road,'University Ave');
 assert.equal(r.turns[0].kind,'Right');
 assert.equal(miles(r.turns[0].d).toFixed(1),'0.4');
 assert.equal(limit(r.path[0].t),35);
 assert.ok(Math.abs(r.nearest(r.sample(220)).d-220)<.1);
});
test('Every city connects to Riverside and back on allowed directed edges',()=>{
 for(const city of cities.slice(1)){
   for(const [a,b] of [[cities[0],city],[city,cities[0]]]){
     const r=net.route(a,b);
     assert.ok(r&&r.length>0&&r.seconds>0,a.name+' to '+b.name);
     assert.ok(dist(a,r.path[0])<650&&dist(b,r.path.at(-1))<650);
     assert.equal(r.turns.at(-1).kind,'Arrive');
     for(let j=1;j<r.path.length;j++){
       assert.ok(!(r.path[j-1].t>>>31));
       assert.ok(r.path[j].sec>r.path[j-1].sec);
     }
   }
 }
});
test('LA, mountains and coast long trips are contiguous in both directions',()=>{
 for(const [name,other] of [['Los Angeles','Big Bear Lake'],['Big Bear Lake','Santa Monica'],['Newport Beach','Redondo Beach'],['Laguna Beach','San Diego']]){
   for(const [a,b] of [[city(name),city(other)],[city(other),city(name)]]){
     const route=net.route(a,b);
     assert.ok(route.length>=dist(a,b)*.975&&route.length<dist(a,b)*2.5);
     assert.ok(route.path.every(p=>Number.isFinite(p.d)));
   }
 }
});
