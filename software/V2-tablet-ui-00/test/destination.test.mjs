import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {houseNumber,unpackAddresses,postalCode} from '../public/addresses.mjs';
import {positionFeed,startReceiver} from '../host/gnss.mjs';

const pack=readFileSync(new URL('../public/socal-addresses.bin',import.meta.url));
const lookup=unpackAddresses(pack.buffer);
test('digit groups, spoken numbers and postcodes',()=>{
 for(const s of ['1234','one two three four','twelve thirty four','one thousand two hundred and thirty four','twelve hundred thirty four']){
    assert.deepEqual(houseNumber(s+' Main'),{number:1234,rest:'main'});
 }
 assert.equal(postalCode('nine oh zero one two'),'90012');
 assert.equal(postalCode('9021'),'');
 assert.throws(()=>unpackAddresses(pack.buffer.slice(0,22)));
});
test('real address points require the requested number, city, direction and ZIP',()=>{
 const la=lookup('200 N. Spring St, Los Ángeles, CA 90012');
 assert.equal(la.length,1);
 assert.deepEqual(la,lookup('two hundred north spring street los angeles nine zero zero one two'));
 assert.ok(Math.abs(la[0].x/92400-119.1+118.243)<.01);
 assert.ok(Math.abs(34.65-la[0].y/111000-34.054)<.01);
 for(const suffix of ['St Long Beach','St Los Angeles 90013','Ct Los Angeles','Street Los Angeles 12345'])assert.deepEqual(lookup('200 N Spring '+suffix),[]);
 assert.deepEqual(lookup('999999 N Spring St Los Angeles'),[]);
 assert.equal(lookup('123 Main St Vista').length,1);
 assert.ok(lookup('123 Main St').length>=3);
 assert.ok(lookup('1 World Way Los Angeles').length>1);
 assert.equal(lookup('seven hundred exposition park drive los angeles').length,1);
});
const record=(epoch,more={})=>({class:'TPV',device:'gps',mode:3,lat:34.045,lon:-117.54,time:new Date(epoch).toISOString(),epx:3,epy:4,...more});
test('GPSD rejects repeated time, stale and inaccurate readings. Fresh samples restore position',()=>{
 let now=90000;
 const f=positionFeed(()=>now);
 const push=(t,fields)=>{f.ingest(record(t,fields));now+=1000;return f.read()};
 assert.equal(push(1000),null);
 assert.equal(push(1000),null);
 assert.deepEqual(push(2000),{x:0,y:0,age:1000,precision:5,stamp:2000});
 now+=7100;assert.equal(f.read(),null);
 assert.equal(push(2000),null);assert.equal(push(3000),null);assert.ok(push(4000));
 for(const fields of [{mode:1},{eph:45},{lat:null},{lon:181},{time:null},{epx:undefined}])assert.equal(push(5000,fields),null);
 assert.equal(push(6000),null);assert.ok(push(7000));
 assert.equal(push(6000),null);assert.equal(push(8000,{device:'different'}),null);
});
test('local GPSD subscription accepts fragmented lines and clears on lost link',()=>{
 const socket=Object.assign(new EventEmitter(),{setEncoding(){},setTimeout(){},write(s){assert.match(s,/^\?WATCH=/)},destroy(){this.emit('close')}});
 const client=startReceiver(()=>0,opts=>{assert.equal(opts.host,'127.0.0.1');return socket});
 socket.emit('connect');
 const packet=[record(1000),record(2000)].map(r=>JSON.stringify(r)+'\n').join('');
 socket.emit('data',packet.slice(0,10));socket.emit('data',packet.slice(10));
 assert.equal(client.read().precision,5);
 socket.emit('close');assert.equal(client.read(),null);client.close();
});
