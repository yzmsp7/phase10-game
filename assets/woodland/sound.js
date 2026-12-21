// All sounds are synthesized after an explicit click. No network, no autoplay.
const RootSound=(()=>{
  let ctx,loop,beat=0,ambient;
  const tunes={tap:[660],step:[196,294],deal:[493,587,740],build:[262,330,392],battle:[116,65,98],turn:[392,523],win:[330,392,523,659,784]};
  function pluck(freq,time,length,gain,type='triangle'){
    const env=ctx.createGain(),osc=ctx.createOscillator();
    osc.type=type;osc.frequency.value=freq;
    env.gain.setValueAtTime(0,time);env.gain.linearRampToValueAtTime(gain,time+.017);
    env.gain.exponentialRampToValueAtTime(.0001,time+length);
    osc.connect(env);env.connect(ctx.destination);osc.start(time);osc.stop(time+length+.04);
  }
  function play(k){
    if(!ctx||document.hidden)return;
    if(k==='dice'){
      // Short wooden impacts, spaced more closely as the dice settle.
      [0,.052,.21,.35,.46,.54,.61,.66,.7].forEach((t,i)=>{
        pluck(i%2?330:225,ctx.currentTime+t,.067,.095-i*.008,'triangle');
        pluck(i%2?1050:820,ctx.currentTime+t,.042,.035-i*.003);
      });
      return;
    }
    tunes[k].forEach((f,i)=>pluck(f,ctx.currentTime+i*.095,k==='tap'?.1:.45,.065,k==='battle'?'sawtooth':'triangle'));
  }
  function verse(){
    if(!ctx||document.hidden)return;
    const melody=[294,370,440,554,494,440,370,330,247,294,370,440,330,294,220,247];
    const t=ctx.currentTime;
    if(beat%4===0) pluck([147,110,123,98][beat/4],t,2.9,.042,'sine');
    pluck(melody[beat],t,1.7,.023);
    if(beat===10) for(let i=0;i<3;i++) pluck(1760+260*(i%2),t+i*.13,.16,.009,'sine');
    beat=(beat+1)%melody.length;
  }
  function stop(){
    clearInterval(loop);ambient?.stop();ambient=null;ctx?.close();ctx=null;
  }
  function toggle(){
    if(ctx)return stop();
    try{
      ctx=new AudioContext();ctx.resume();
      const noise=ctx.createBuffer(1,ctx.sampleRate*3,ctx.sampleRate);
      const values=noise.getChannelData(0);
      for(let i=0;i<values.length;i++)values[i]=(Math.random()-.5)*.038;
      const filter=ctx.createBiquadFilter();filter.frequency.value=590;
      ambient=ctx.createBufferSource();ambient.buffer=noise;ambient.loop=true;
      ambient.connect(filter);filter.connect(ctx.destination);ambient.start();
      beat=0;verse();loop=setInterval(verse,660);
    }catch{stop();toast('此裝置無法播放音效');}
  }
  return {play,toggle,stop,get enabled(){return !!ctx;}};
})();
