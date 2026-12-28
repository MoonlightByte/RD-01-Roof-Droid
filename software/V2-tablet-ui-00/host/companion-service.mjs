// Opt-in replacement for the passive reader. Launched with the UART already
// locked on descriptor 8. Never open a second serial path or acquire on boot.
import {createReadStream} from 'node:fs';
import {SerialWriter} from '../../V2-firmware-01/candidate/host/src/serial-writer.mjs';
import {start} from './monitor.mjs';
import {companionPort} from './companion-port.mjs';

if(process.env.RD01_COMPANION_FD!=='8')throw Error('Use companion-start.sh with an exclusive UART lock');
start((_store,station)=>{
  const disconnect=()=>{station.companion.stop('UART unavailable');port.control.detach();process.exit(1);};
  const writer=new SerialWriter(8,{onError:disconnect});
  const port=companionPort(station,(line,deadline)=>writer.send(line,deadline));
  station.lastDriver=port.driver;
  const serial=createReadStream(null,{fd:8,autoClose:false});
  serial.on('data',chunk=>port.reader.push(chunk));
  serial.once('error',disconnect);serial.once('end',disconnect);
  setInterval(()=>{station.companion.tick();port.tick();},50);
  return port;
});
