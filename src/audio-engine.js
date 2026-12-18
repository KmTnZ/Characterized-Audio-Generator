const NOTE=/^([A-G])(#|b)?(-?\d)$/;
function pitchFrequency(pitch){const m=NOTE.exec(pitch||"");if(!m)return 55;const semis={C:0,D:2,E:4,F:5,G:7,A:9,B:11}[m[1]]+(m[2]==="#"?1:m[2]==="b"?-1:0);return 440*Math.pow(2,((Number(m[3])+1)*12+semis-69)/12);}
function distortionCurve(amount=18){const n=1024,curve=new Float32Array(n);for(let i=0;i<n;i++){const x=i*2/n-1;curve[i]=(1+amount)*x/(1+amount*Math.abs(x));}return curve;}
export class AudioEngine{
 constructor(){this.ctx=null;this.master=null;this.active=[];this.timer=null;this.startedAt=0;this.offset=0;this.playing=false;this.onTick=()=>{};this.noise=null;this.lastPlayback=null;this.lastError=null;this.scheduleTimer=null;this.scheduleQueue=[];this.scheduleIndex=0;}
 async init(){
  if(!this.ctx){const C=window.AudioContext||window.webkitAudioContext;if(!C)throw new Error("Web Audio is not supported in this browser");this.ctx=new C();const resumePromise=this.ctx.state!=="running"?this.ctx.resume():Promise.resolve();this.master=this.ctx.createGain();this.master.gain.value=.58;this.master.connect(this.ctx.destination);this.ctx.onstatechange=()=>{if(this.lastPlayback)this.lastPlayback.contextState=this.ctx.state;};const length=this.ctx.sampleRate*2;this.noise=this.ctx.createBuffer(1,length,this.ctx.sampleRate);const data=this.noise.getChannelData(0);for(let i=0;i<length;i++)data[i]=Math.random()*2-1;await resumePromise;}
  if(this.ctx.state!=="running"){await this.ctx.resume();if(this.ctx.state!=="running")throw new Error("Audio output is not running. Check the browser audio permission or media output.");}
 }
 async testTone(){
  await this.init();const now=this.ctx.currentTime;
  this.master.gain.cancelScheduledValues(now);this.master.gain.setValueAtTime(.58,now);
  const osc=this.ctx.createOscillator(),gain=this.ctx.createGain();osc.type="sine";osc.frequency.setValueAtTime(440,now);
  gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(.14,now+.025);gain.gain.setValueAtTime(.14,now+.22);gain.gain.exponentialRampToValueAtTime(.0001,now+.42);
  osc.connect(gain);gain.connect(this.ctx.destination);osc.start(now);osc.stop(now+.44);this.trackNodes([osc,gain],[osc]);this.lastPlayback={...(this.lastPlayback||{}),testToneAt:now,contextState:this.ctx.state};
 }
 stop(){if(this.timer)clearInterval(this.timer);if(this.scheduleTimer)clearInterval(this.scheduleTimer);this.timer=null;this.scheduleTimer=null;this.playing=false;if(this.lastPlayback)this.lastPlayback.stoppedAt=this.ctx?.currentTime??null;for(const node of this.active){try{node.stop?.();node.disconnect?.();}catch{}}this.active=[];}
 trackNodes(nodes,sources){this.active.push(...nodes);let remaining=sources.length,cleaned=false;const cleanup=()=>{remaining--;if(remaining>0||cleaned)return;cleaned=true;for(const node of nodes){try{node.disconnect();}catch{}const i=this.active.indexOf(node);if(i>=0)this.active.splice(i,1);}};for(const source of sources)source.onended=cleanup;}
 pause(){if(!this.playing)return this.offset;const current=this.offset+(this.ctx.currentTime-this.startedAt);this.stop();return Math.max(0,current);}
 async play(project,from=0,onTick=()=>{}){
  if(!project.notes?.length)throw new Error("This project has no playable notes yet.");
  await this.init();this.stop();this.playing=true;this.offset=from;this.startedAt=this.ctx.currentTime;this.onTick=onTick;this.lastError=null;
  this.lastPlayback={startedAt:this.startedAt,scheduledStart:this.startedAt+.06,contextState:this.ctx.state,from,duration:project.duration,projectNoteCount:project.notes.length,scheduledNotes:0,failedNotes:0,activeNodes:0,firstNotes:[],masterInitial:project.master?.gain??.82,automation:(project.automation||[]).filter(a=>a.target==="master.gain").map(a=>({time:a.time,value:a.value}))};
  const start=this.ctx.currentTime+.06;
  this.master.gain.cancelScheduledValues(this.ctx.currentTime);
  this.master.gain.setValueAtTime(.58,this.ctx.currentTime);
  const rawPoints=(project.automation||[]).filter(a=>a.target==="master.gain").sort((a,b)=>a.time-b.time);
  const byTime=new Map();for(const point of rawPoints)byTime.set(point.time,point);
  const points=[...byTime.values()].sort((a,b)=>a.time-b.time);
  let initial=project.master?.gain??.82;for(const p of points){if(p.time<=from)initial=p.value;}
  this.master.gain.cancelScheduledValues(start);this.master.gain.setValueAtTime(Math.max(0,Math.min(1,initial))*.58,start);
  for(const p of points){if(p.time>from)this.master.gain.setValueAtTime(Math.max(0,Math.min(1,p.value))*.58,start+p.time-from);}
  this.scheduleQueue=(project.notes||[]).filter(n=>n.start+n.duration>=from).slice().sort((a,b)=>a.start-b.start);
  this.scheduleIndex=0;
  const scheduleAhead=()=>{
   if(!this.playing)return;
   const elapsed=Math.max(0,this.ctx.currentTime-this.startedAt);
   const horizon=from+elapsed+.2;
   while(this.scheduleIndex<this.scheduleQueue.length&&this.scheduleQueue[this.scheduleIndex].start<=horizon){
    const n=this.scheduleQueue[this.scheduleIndex++];
    const at=start+Math.max(0,n.start-from),dur=Math.max(.035,n.duration-Math.max(0,from-n.start));
    try{
     if(n.lane==="drums")this.scheduleDrum(n,at,dur);else this.scheduleTone(n,at,dur);
     this.lastPlayback.scheduledNotes++;
     if(this.lastPlayback.firstNotes.length<12)this.lastPlayback.firstNotes.push({lane:n.lane,pitch:n.pitch,start:n.start,duration:n.duration,velocity:n.velocity,frequency:n.frequency??null,scheduledAt:at});
    }catch(error){this.lastPlayback.failedNotes++;this.lastError=String(error?.message||error);}
   }
   this.lastPlayback.activeNodes=this.active.length;
  };
  scheduleAhead();
  this.scheduleTimer=setInterval(scheduleAhead,25);
  this.timer=setInterval(()=>{const t=this.offset+(this.ctx.currentTime-this.startedAt);this.onTick(t);if(t>=project.duration){this.stop();this.onTick(project.duration);}},40);
 }
 scheduleTone(n,at,dur){
  const frequency=Number(n.frequency)||pitchFrequency(n.pitch),isBass=n.lane==="bass",velocity=Number.isFinite(Number(n.velocity))?Math.max(0,Math.min(1,Number(n.velocity))):.7,peak=Math.max(.0001,Math.min(isBass ? .16 : .12,velocity*(isBass ? .2 : .14)));
  const filter=this.ctx.createBiquadFilter(),gain=this.ctx.createGain(),shaper=this.ctx.createWaveShaper();
  filter.type="lowpass";filter.frequency.setValueAtTime(isBass?Math.min(2200,frequency*18):6200,at);filter.frequency.exponentialRampToValueAtTime(isBass?Math.min(900,frequency*8):4200,at+Math.max(.04,dur));filter.Q.value=isBass?2.1:.55;
  shaper.curve=isBass?distortionCurve(13):null;shaper.oversample="2x";
  gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(peak,at+.012);const holdUntil=Math.min(at+dur-.012,Math.max(at+.013,at+dur-.045));if(holdUntil>at+.012)gain.gain.setValueAtTime(peak,holdUntil);gain.gain.exponentialRampToValueAtTime(.0001,at+dur);
  const oscillators=[];
  const makeOsc=(type,freq,detune=0,level=1)=>{const o=this.ctx.createOscillator(),g=this.ctx.createGain();o.type=type;o.frequency.setValueAtTime(freq,at);o.detune.setValueAtTime(detune,at);g.gain.value=level;o.connect(g);g.connect(filter);o.start(at);o.stop(at+dur+.015);oscillators.push(o,g);};
  if(isBass){makeOsc(n.waveform||"sawtooth",frequency,-7,.42);makeOsc(n.waveform||"sawtooth",frequency,7,.42);makeOsc("sine",frequency/2,0,.28);}
  else makeOsc(n.waveform||"triangle",frequency,0,.8);
  filter.connect(shaper);shaper.connect(gain);gain.connect(this.master);this.trackNodes([...oscillators,filter,shaper,gain],oscillators.filter(node=>typeof node.start==="function"));
 }
 scheduleNoise(at,dur,filterType,cutoff,level){
  const source=this.ctx.createBufferSource(),filter=this.ctx.createBiquadFilter(),gain=this.ctx.createGain();source.buffer=this.noise;filter.type=filterType;filter.frequency.setValueAtTime(cutoff,at);
  gain.gain.setValueAtTime(Math.max(.0001,level),at);gain.gain.exponentialRampToValueAtTime(.0001,at+Math.max(.025,dur));source.connect(filter);filter.connect(gain);gain.connect(this.master);source.start(at);source.stop(at+Math.max(.03,dur)+.01);this.trackNodes([source,filter,gain],[source]);
 }
 scheduleDrum(n,at,dur){
  const kind=(n.pitch||"kick").toLowerCase(),rawVelocity=Number(n.velocity),v=Number.isFinite(rawVelocity)?Math.max(.05,Math.min(1,rawVelocity)):.7;
  if(kind.includes("kick")){
   const o=this.ctx.createOscillator(),g=this.ctx.createGain(),click=this.ctx.createOscillator(),cg=this.ctx.createGain();o.type="sine";o.frequency.setValueAtTime(n.frequency||145,at);o.frequency.exponentialRampToValueAtTime(43,at+.14);g.gain.setValueAtTime(v*.48,at);g.gain.exponentialRampToValueAtTime(.0001,at+.32);click.type="triangle";click.frequency.setValueAtTime(1100,at);cg.gain.setValueAtTime(v*.07,at);cg.gain.exponentialRampToValueAtTime(.0001,at+.012);o.connect(g);g.connect(this.master);click.connect(cg);cg.connect(this.master);o.start(at);o.stop(at+.34);click.start(at);click.stop(at+.02);this.trackNodes([o,g,click,cg],[o,click]);return;
  }
  if(kind.includes("hat")){this.scheduleNoise(at,Math.min(.16,dur||.08),"highpass",7200,v*.13);return;}
  if(kind.includes("snare")){this.scheduleNoise(at,Math.min(.22,dur||.16),"highpass",1500,v*.2);const o=this.ctx.createOscillator(),g=this.ctx.createGain();o.type="triangle";o.frequency.setValueAtTime(185,at);g.gain.setValueAtTime(v*.12,at);g.gain.exponentialRampToValueAtTime(.0001,at+.11);o.connect(g);g.connect(this.master);o.start(at);o.stop(at+.12);this.trackNodes([o,g],[o]);return;}
  this.scheduleNoise(at,Math.min(.12,dur||.08),"highpass",4000,v*.1);
 }
 getDebugSnapshot(project=null,playhead=0){
  const ctx=this.ctx,notes=project?.notes||[];
  return {
   context:{state:ctx?.state??"not-created",sampleRate:ctx?.sampleRate??null,currentTime:ctx?.currentTime??null,baseLatency:ctx?.baseLatency??null,outputLatency:ctx?.outputLatency??null,visibility:document.visibilityState},
   masterGain:ctx&&this.master?{value:this.master.gain.value,defaultValue:this.master.gain.defaultValue}:null,
   playback:{playing:this.playing,offset:this.offset,startedAt:this.startedAt,activeNodes:this.active.length,last:this.lastPlayback,lastError:this.lastError},
   project:project?{name:project.name,duration:project.duration,noteCount:notes.length,sectionCount:project.sections?.length??0,lanes:notes.reduce((o,n)=>(o[n.lane]=(o[n.lane]||0)+1,o),{}),noteTiming:{minStart:Math.min(...notes.map(n=>n.start),Infinity),maxEnd:Math.max(...notes.map(n=>n.start+n.duration),0)},velocity:{missing:notes.filter(n=>!Number.isFinite(Number(n.velocity))).length,min:Math.min(...notes.map(n=>Number(n.velocity)||0),Infinity),max:Math.max(...notes.map(n=>Number(n.velocity)||0),0)}}:null,
   playhead
  };
 }
}
