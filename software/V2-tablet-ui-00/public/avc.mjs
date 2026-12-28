// Session-local MediaSource decoder. Use a muted video element as the decoder
// and copy each presented frame to the existing camera canvas (including Save).
const MIME='video/mp4; codecs="avc1.42E028"';
export function canTrial(){
  return !!globalThis.MediaSource?.isTypeSupported(MIME)&&
    typeof HTMLVideoElement.prototype.requestVideoFrameCallback==='function';
}
function wait(target,type,signal){
  return new Promise((resolve,reject)=>{
    const finish=e=>{
      target.removeEventListener(type,finish);
      target.removeEventListener('error',finish);
      signal.removeEventListener('abort',finish);
      if(e?.type===type)resolve();else reject(new Error('Decoder ended'));
    };
    if(signal.aborted)return finish();
    target.addEventListener(type,finish);target.addEventListener('error',finish);
    signal.addEventListener('abort',finish);
  });
}

export async function decodeTrial({rate,token,controller,frame,bytes}){
  const {signal}=controller;
  const video=document.createElement('video'),source=new MediaSource();
  video.muted=true;video.playsInline=true;
  const url=URL.createObjectURL(source);
  let watchdog,callback,previous=0;
  function guard(ms){clearTimeout(watchdog);watchdog=setTimeout(()=>controller.abort(),ms);}
  function deliver(now,meta){
    if(signal.aborted)return;
    const behind=Math.max(0,(video.buffered.length?video.buffered.end(video.buffered.length-1):0)-meta.mediaTime);
    if(behind>1){controller.abort();return;}
    video.playbackRate=behind>.25?1.08:1;
    guard(1800);
    frame(video,behind*1000,Math.max(0,meta.presentedFrames-previous-1));
    previous=meta.presentedFrames;
    callback=video.requestVideoFrameCallback(deliver);
  }
  try{
    guard(14000);
    const ready=wait(source,'sourceopen',signal);
    video.src=url;
    await ready;
    const buffer=source.addSourceBuffer(MIME);
    const response=await fetch('/api/video/avc',{headers:{Authorization:'Bearer '+token,'X-RD01-Trial':String(rate)},signal,cache:'no-store'});
    if(!response.ok)throw Error('Trial unavailable');
    const reader=response.body.getReader();
    callback=video.requestVideoFrameCallback(deliver);
    video.play().catch(()=>controller.abort());
    let removed=0;
    while(!signal.aborted){
      const {done,value}=await reader.read();
      if(done)break;
      bytes(value.length);
      if(video.currentTime-removed>6){
        removed=video.currentTime-3;
        buffer.remove(0,removed);
        await wait(buffer,'updateend',signal);
      }
      buffer.appendBuffer(value);
      await wait(buffer,'updateend',signal);
    }
  }finally{
    clearTimeout(watchdog);controller.abort();
    if(callback!=null)video.cancelVideoFrameCallback(callback);
    video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);
  }
}
