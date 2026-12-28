// Sentry low power. After a quiet spell the camera is switched off and the knock
// sensor on the controller keeps watch. A knock brings the camera back and asks
// for one look around. Without a sensor that says it is watching, the camera
// stays on: nothing else could wake it.
export const REST_AFTER=600000,REST_AGAIN=180000,LOOK_GAP=60000,LOOK_FOR=30000;
export class SentryRest{
  constructor({clock,log,camera}){
    this.now=clock;this.log=log;this.camera=camera;this.off=false;this.lookUntil=-Infinity;this.looked=-Infinity;
    this.quiet=null;this.seen=null;this.boot=null;this.knocks=0;
  }
  get looking(){return this.now()<this.lookUntil;}
  wake(reason){
    if(!this.off)return;
    this.off=false;this.quiet=this.now()-REST_AFTER+REST_AGAIN;
    this.camera(true);this.log('Camera on · '+reason);
  }
  /** bump: the controller's sensor report, or null. moving: the head has moved or may move. */
  update({sentry,bump,person,moving}){
    const now=this.now();
    if(bump&&bump.boot!==this.boot){this.boot=bump.boot;this.seen=bump.events;}
    // Its own turns are ignored by the controller as well.
    const knock=!!bump&&bump.events>this.seen&&!moving;
    if(bump)this.seen=bump.events;
    if(!sentry){this.wake('Sentry ended');this.quiet=null;this.lookUntil=-Infinity;return;}
    this.quiet??=now;
    if(person||moving)this.quiet=Math.max(this.quiet,now-REST_AFTER+REST_AGAIN);
    if(knock){
      this.knocks++;this.log('Knock felt');
      this.wake('knock felt');
      this.quiet=Math.max(this.quiet,now-REST_AFTER+REST_AGAIN);
      if(now-this.looked>=LOOK_GAP){this.looked=now;this.lookUntil=now+LOOK_FOR;}
    }
    if(!bump?.watching&&!(bump&&moving)){
      // A few seconds after a turn the sensor is settling, which is not a loss.
      if(!bump?.settling){this.wake('knock sensor not watching');this.quiet=now;}
      return;
    }
    if(!this.off&&now-this.quiet>=REST_AFTER){
      this.off=true;this.camera(false);this.log('Camera off · knock sensor watching');
    }
  }
  snapshot(){return {camera_off:this.off,looking:this.looking,knocks:this.knocks};}
}
/** Starts or stops the camera service, one request at a time and always the newest wish. */
export function cameraSwitch(run,retry=2000){
  let wanted=null,done=null,busy=false;
  const step=()=>{
    if(busy||wanted===done)return;
    const on=wanted;busy=true;
    run(on,error=>{busy=false;if(error)setTimeout(step,retry).unref?.();else{done=on;step();}});
  };
  return on=>{wanted=on;step();};
}
