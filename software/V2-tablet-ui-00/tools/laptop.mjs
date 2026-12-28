// Produce a Windows file:// review build with no server, install, network, API key or device.
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const out=resolve(process.argv[2]);
await mkdir(out+'/Map-data',{recursive:true});
for(const name of ['roads','city','land','height','addresses']){
 const data=await readFile('public/socal-'+name+'.bin');
 const chunks=[];
 for(let i=0;i<data.length;i+=3*131072)chunks.push(data.subarray(i,i+3*131072).toString('base64'));
 await writeFile(out+'/Map-data/'+name+'.js','stash("'+name+'",'+data.length+','+JSON.stringify(chunks)+');');
}
await copyFile('public/nav-instruments.png',out+'/Map-data/nav-instruments.png');
const css=(await readFile('public/nav-hud.css','utf8')).replace('url(nav-instruments.png)','url(Map-data/nav-instruments.png)');
let script='';
for(const module of ['addresses','socal','nav-scene','nav-hud']){
 script+=(await readFile('public/'+module+'.mjs','utf8')).replace(/^import .*?;$/gm,'').replace(/^export /gm,'')+'\n';
}
const demo=await readFile('tools/replay.js','utf8');
const page=(title,replay)=>`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
${css}
*{box-sizing:border-box}
body{margin:0;background:#00111c;color:#fff2de;font:16px Arial,sans-serif;overflow:hidden}
body #flight-nav{bottom:64px}
#review{position:fixed;bottom:0;left:0;right:0;height:64px;display:flex;align-items:center;gap:.72em;padding:0 1.1em;background:#061723;border-top:1px solid #275571;font-size:clamp(12px,1.18vw,18px)}
#review button,#review select{background:#0b2535;border:1px solid #42748c;color:#fff3db;border-radius:.52em;font:inherit;padding:.58em .86em;cursor:pointer}
#review button:hover,#review select:hover{border-color:#ffaf12}
#review #playback{background:#ffad16;color:#171d27;font-weight:bold;width:7.1em}
#review #trip-list{max-width:24vw;text-overflow:ellipsis}
#review input{accent-color:#ffb333;min-width:65px;flex:1}
#review output{color:#9ecadd;font-variant-numeric:tabular-nums;font-size:.95em}
#review small{color:#81d2ec;font-size:.86em;letter-spacing:.1em;font-weight:bold}
@media(max-width:1100px){#review small,#review output{display:none}}
body.immersive #flight-nav{bottom:0}
body.immersive #review{display:none}
#opening{padding:10vh 10vw}
</style></head><body class="monitor"><div id="opening">RD01 · Loading the Southern California road pack…</div>
<footer id="review">
<small>RD01 / REPLAY</small>
<select id="trip-list" aria-label="Choose a trip"></select>
<button id="plan">Route</button>
<button id="playback" title="Space">▶ Play</button>
<select id="pace" aria-label="Replay speed"><option value="1">1×</option><option selected value="5">5×</option><option value="25">25×</option><option value="100">100×</option></select>
<input type="range" id="scrub" min="0" max="10000" value="0" aria-label="Trip position">
<output id="progress"></output>
<button id="whole" title="See the full route">Fit</button>
<button id="restart" title="Restart route">Reset</button>
<button id="expand" title="Hide controls. Press Escape to restore them.">Focus</button>
</footer>
<script>
const packs={};
function stash(name,size,chunks){
 const a=new Uint8Array(size);let n=0;
 for(const data of chunks){
   const s=atob(data);for(let j=0;j<s.length;j++)a[n++]=s.charCodeAt(j);
 }
 packs[name]=a.buffer;
}
</script>
<script src="Map-data/addresses.js"></script><script src="Map-data/roads.js"></script><script src="Map-data/city.js"></script><script src="Map-data/land.js"></script><script src="Map-data/height.js"></script>
<script type="module">
${script}
${replay}
</script></body></html>`;
const start='await hud.open();';
if(!demo.includes(start))throw Error('Missing replay startup in tools/replay.js');
const perspective=demo.replace(start,start+'\nif(hud.ready)hud.orient(true);');
for(const [file,title,replay] of [
 ['Open-RD01-Maps.html','RD01 · Southern California flight preview',demo],
 ['Open-RD01-3D.html','RD01 3D Navigation · Riverside',perspective]
]){
 await writeFile(out+'/'+file,page(title,replay));
 console.log(out+'/'+file);
}
