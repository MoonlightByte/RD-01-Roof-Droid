// The real Bluetooth side of the car link, for a Raspberry Pi (Linux with BlueZ).
// It gives carlink.mjs the two things it needs: `bluetooth` and `dongle`.
//
// Tested with reconstructed ELM replies. Live Pi pairing still needs verification.
// Written for a Vgate vLinker MC+ (ELM327-style commands
// over classic Bluetooth serial). The command recipe for BMW (header 6F1, module as extended
// address) is the one the community uses; the reply layout is my reading of the ELM327 manual.
// When a reply is not understood the raw text is put in the error so it shows on the Test page.
//
// Read only: the only car request sent is service 22 (read data by identifier).
//
// No npm packages. Uses `bluetoothctl` (BlueZ) and python3's built-in Bluetooth socket,
// both present on Raspberry Pi OS.
import {execFile,spawn} from 'node:child_process';

const ADDRESS=/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const check=address=>{if(!ADDRESS.test(address))throw Error('Not a Bluetooth address');return address;};
const run=(args,timeout=20000)=>new Promise(done=>execFile('bluetoothctl',args,{timeout},(error,stdout,stderr)=>done({error,text:String(stdout)+String(stderr)})));
const lastLine=text=>text.replace(/\x1b\[[0-9;]*m/g,'').trim().split('\n').pop()?.trim()||'no reply from bluetoothctl';

// Only the pilot-selected Classic adapter can use the manufacturer's pairing
// PIN. Reject unrelated prompts and do not put pairing dialogue in the log.
export function classic(name){
  if(/^vlinker\s*mc\+?.*(?:ios|ble)/i.test(name))throw Error('Select the Classic Android endpoint');
  return /^vlinker\s*mc\+?(?:[- ]android)?$/i.test(name.trim());
}
export function pairClassic(address,launch=spawn){
  check(address);
  return new Promise((resolve,reject)=>{
    const proc=launch('bluetoothctl',['--agent','KeyboardOnly','--timeout','30','pair',address]);
    const timer=setTimeout(()=>proc.kill('SIGKILL'),35000);
    let output='',sent=false,ok=false;
    proc.stdin.on('error',()=>{});
    function consume(chunk){
      output=(output+chunk).replace(/\x1b\[[0-9;?]*[a-zA-Z]/g,'').slice(-2048);
      if(!sent&&/Enter PIN code\s*:/i.test(output)){
        const last=[...output.matchAll(/(?:Device|device)\s+([0-9A-F:]{17})/gi)].at(-1);
        if(!last||last[1].toUpperCase()!==address){proc.kill();return;}
        sent=true;proc.stdin.write('1234\n');
      }
      if(/Pairing successful|AlreadyExists/.test(output))ok=true;
    }
    proc.stdout.on('data',consume);proc.stderr.on('data',consume);
    proc.on('error',err=>{clearTimeout(timer);reject(err)});
    proc.on('close',()=>{clearTimeout(timer);if(ok)resolve();
      else reject(Error('Press the pairing button, then select the Classic Android adapter again.'));});
  });
}
export const bluetooth={
  async available(){
    let r=await run(['show'],5000);
    if(r.error)return false;
    if(!/Powered: yes/.test(r.text)){await run(['power','on'],5000);r=await run(['show'],5000);}
    return /Powered: yes/.test(r.text);
  },
  async scan(){
    await run(['--timeout','8','scan','on'],12000);
    const r=await run(['devices'],5000),found=[];
    for(const line of r.text.split('\n')){
      const m=/Device (([0-9A-F]{2}:){5}[0-9A-F]{2}) (.+)/.exec(line);
      // Devices that give no name are listed by BlueZ as their address with dashes; leave those out.
      if(m&&m[3].trim().replace(/-/g,':')!==m[1])found.push({address:m[1],name:m[3].trim()});
    }
    return found;
  },
  async pair(address,name=''){
    check(address);
    if(classic(name))await pairClassic(address);
    else {
    const r=await run(['--agent','NoInputNoOutput','--timeout','30','pair',address],40000);
    if(!/Pairing successful|AlreadyExists/.test(r.text))throw Error('Pairing failed: '+lastLine(r.text));
    }
    const result=await run(['trust',address],5000);
    if(result.error||!/trust succeeded|Trusted: yes/i.test(result.text))throw Error('Could not trust the paired device');
  },
  async forget(address){await run(['remove',check(address)],5000);},
};

// A tiny bridge: python3 opens the Bluetooth serial channel and passes bytes both ways.
const BRIDGE=`
import socket,sys,os,threading
s=socket.socket(socket.AF_BLUETOOTH,socket.SOCK_STREAM,socket.BTPROTO_RFCOMM)
s.settimeout(10);s.connect((sys.argv[1],int(sys.argv[2])));s.settimeout(None)
def up():
    while True:
        d=os.read(0,256)
        if not d: os._exit(0)
        s.sendall(d)
threading.Thread(target=up,daemon=True).start()
while True:
    d=s.recv(256)
    if not d: break
    os.write(1,d)
`;
/** Opens the serial channel. Returns {write(text), close()}; calls onData(text) and onClose(). */
export function openSerial(address,{onData,onClose}){
  const child=spawn('python3',['-c',BRIDGE,check(address),process.env.RD01_DONGLE_CHANNEL??'1'],{stdio:['pipe','pipe','ignore']});
  child.stdout.on('data',d=>onData(d.toString('latin1')));
  child.on('error',onClose);child.on('close',onClose);child.stdin.on('error',()=>{});
  return {write:text=>child.stdin.write(text),close:()=>child.kill()};
}

/** Turns the dongle's reply lines into the data bytes after "62 <identifier>". */
export function parseReply(lines,identifier,module){
  const raw=lines.join(' | ');
  if(lines.some(l=>/NO DATA|CAN ERROR|UNABLE TO CONNECT|BUS ERROR|BUS INIT/.test(l)))return null;   // car is silent
  let payload=[],length=null,seq=1;
  for(const line of lines){
    const hex=line.replace(/\s/g,'');
    if(!/^[0-9A-F]+$/.test(hex)||hex.length<5)continue;
    if(module&&!hex.startsWith('6'+module))continue;
    if(hex.length%2===0)throw Error('Malformed reply');
    // Three characters of CAN id, then data bytes. The first data byte is the tester address F1.
    const b=(hex.slice(3).match(/../g)??[]).map(x=>parseInt(x,16));
    if(module&&b[0]!==0xF1)continue;
    if(b[0]===0xF1)b.shift();
    const kind=b[0]>>4;
    if(kind===0){length=b[0]&15;payload=b.slice(1);}
    else if(kind===1){seq=1;length=(b[0]&15)<<8|b[1];payload=b.slice(2);}
    else if(kind===2){
      if(length===null||((seq++)&15)!==(b[0]&15))throw Error('Unexpected frame order');
      payload.push(...b.slice(1));
    }
  }
  if(length===null)throw Error('Dongle reply not understood: '+raw);
  payload=payload.slice(0,length);
  if(payload[0]===0x7F)throw Error('The car refused the read: '+raw);
  const want=[0x62,parseInt(identifier.slice(0,2),16),parseInt(identifier.slice(2),16)];
  if(payload.length<length||want.some((v,i)=>payload[i]!==v))throw Error('Dongle reply not understood: '+raw);
  return Uint8Array.from(payload.slice(3));
}

const SETUP=['ATE0','ATL0','ATS0','ATH1','ATSP6','ATAL','ATSH6F1','ATFCSH6F1'];

/** `open` can be replaced in tests. */
export function makeDongle({open=openSerial,timeout_ms=2500}={}){
  let port=null,address=null,module=null,buffer='',waiting=null,queue=Promise.resolve(),epoch=0;
  const drop=()=>{epoch++;const old=port;port=null;old?.close();module=null;buffer='';waiting?.fail(Error('Dongle not reachable'));};
  const command=text=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{waiting=null;drop();reject(Error('Dongle did not answer'));},timeout_ms);
    waiting={done:lines=>{clearTimeout(timer);waiting=null;resolve(lines);},fail:e=>{clearTimeout(timer);waiting=null;reject(e);}};
    port.write(text+'\r');
  });
  const ok=async text=>{const lines=await command(text);if(!lines.some(l=>l==='OK'))throw Error(`Dongle refused ${text}: ${lines.join(' ')}`);};
  const connect=async to=>{
    address=to;buffer='';
    const id=++epoch;
    port=open(to,{
      onData:text=>{if(id!==epoch)return;buffer+=text;if(buffer.length>20000){drop();return;}const end=buffer.indexOf('>');if(end<0)return;
        const lines=buffer.slice(0,end).split(/[\r\n]+/).map(l=>l.trim()).filter(Boolean);buffer=buffer.slice(end+1);waiting?.done(lines);},
      onClose:()=>{if(id===epoch&&port){port=null;module=null;waiting?.fail(Error('Dongle not reachable'));}},
    });
    await command('ATZ');
    for(const c of SETUP){if(c==='ATAL')await command(c);else await ok(c);}
  };
  const request=async(to,mod,identifier)=>{
    if(!/^[0-9A-F]{2}$/.test(mod)||!/^[0-9A-F]{4}$/.test(identifier))throw Error('Bad read');
    if(port&&address!==to)drop();
    try{
      if(!port)await connect(to);
      if(module!==mod){
        // A partial address change must never be reused as a valid selection.
        module=null;
        for(const c of ['ATCEA'+mod,'ATFCSD'+mod+'300000','ATFCSM1','ATCRA6'+mod])await ok(c);
        module=mod;
      }
      const lines=await command('22'+identifier);
      try{return parseReply(lines,identifier,mod);}
      catch(e){e.channelOnly=true;throw e;}
    }catch(e){if(/not reachable|did not answer|refused AT/.test(e.message))drop();throw e;}
  };
  return {
    // One request at a time: the dongle is a single serial line.
    request:(to,mod,identifier)=>{const p=queue.then(()=>request(to,mod,identifier));queue=p.catch(()=>{});return p;},
    vehicleFeed:true,
    voltage:to=>{
      const p=queue.then(async()=>{
        if(!port||address!==to)return null;
        const line=(await command('ATRV'))[0]??'';
        return /^\d+([.]\d+)?V$/i.test(line)?Number(line.slice(0,-1)):null;
      });queue=p.catch(()=>{});return p;
    },
    close:drop,
  };
}
