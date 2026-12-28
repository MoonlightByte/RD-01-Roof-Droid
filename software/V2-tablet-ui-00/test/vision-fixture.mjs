// Writes the records BoxRecordTest.java reads, with the encoder the droid uses.
//   node test/vision-fixture.mjs ../V2-tablet-app-00/test/fixtures/vision-records.bin
import {writeFileSync} from 'node:fs';
import {encode} from '../host/vision-feed.mjs';
const box=(name,confidence,x,y,w,h)=>({name,confidence,box:{x,y,w,h}});
writeFileSync(process.argv[2],Buffer.concat([
  encode({sequence:7,published:123456,sent:123460,observing:true,boxes:[box('person',.9,.25,.2,.2,.6),box('possible cyclist',.66,0,0,1,1)]}),
  encode({sequence:8,published:4294967295,sent:5,observing:false,boxes:[box('person',.9,.25,.2,.2,.6)]}),
  encode({sequence:9,published:200000,sent:200003,observing:true,boxes:Array.from({length:30},(_,i)=>box('car',.7,i/40,.1,.2,.3))}),
  encode({sequence:10,published:200050,sent:200051,observing:true,boxes:[]}),
]));
