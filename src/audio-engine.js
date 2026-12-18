const NOTE=/^([A-G])(#|b)?(-?\d)$/;
function pitchFrequency(pitch){const m=NOTE.exec(pitch||"");if(!m)return 55;const semis={C:0,D:2,E:4,F:5,G:7,A:9,B:11}[m[1]]+(m[2]==="#"?1:m[2]==="b"?-1:0);return 440*Math.pow(2,((Number(m[3])+1)*12+semis-69)/12);}
function distortionCurve(amount=18){const n=1024,curve=new Float32Array(n);for(let i=0;i<n;i++){const x=i*2/n-1;curve[i]=(1+amount)*x/(1+amount*Math.abs(x));}return curve;}
export class AudioEngine{
 constructor(){this.ctx=null;this.master=null;this.active=[];this.timer=null;this.startedAt=0;this.offset=0;this.playing=false;this.onTick=()=>{};this.noise=null;this.lastPlayback=null;this.lastError=null;this.scheduleTimer=null;this.scheduleQueue=[];this.scheduleIndex=0;this.project=null;this.streaming=false;this.pendingNotes=[];this.scheduledIds=new Set();this.scheduledNotes=new Map();this.scheduleAhead=null;this.automationSignature="";}
 async init(){
  if(!this.ctx){const C=window.AudioContext||window.webkitAudioContext;if(!C)throw new Error("Web Audio is not supported in this browser");this.ctx=new C();const resumePromise=this.ctx.state!=="running"?this.ctx.resume():Promise.resolve();this.master=this.ctx.createGain();this.master.gain.value=.58;this.master.connect(this.ctx.destination);this.ctx.onstatechange=()=>{if(this.lastPlayback)this.lastPlayback.contextState=this.ctx.state;};const length=this.ctx.sampleRate*2;this.noise=this.ctx.createBuffer(1,length,this.ctx.sampleRate);const data=this.noise.getChannelData(0);for(let i=0;i<length;i++)data[i]=Math.random()*2-1;await resumePromise;}
  if(this.ctx.state!=="running"){await this.ctx.resume();if(this.ctx.state!=="running")throw new Error("Audio output is not running. Check the browser audio permission or media output.");}
 }
 async testTone(){
  await this.init();const now=this.ctx.currentTime;
  const osc=this.ctx.createOscillator(),gain=this.ctx.createGain();osc.type="sine";osc.frequency.setValueAtTime(440,now);
  gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(.14,now+.025);gain.gain.setValueAtTime(.14,now+.22);gain.gain.exponentialRampToValueAtTime(.0001,now+.42);
  osc.connect(gain);gain.connect(this.ctx.destination);osc.start(now);osc.stop(now+.44);this.trackNodes([osc,gain],[osc]);this.lastPlayback={...(this.lastPlayback||{}),testToneAt:now,contextState:this.ctx.state};
 }
 stop(){if(this.timer)clearInterval(this.timer);if(this.scheduleTimer)clearInterval(this.scheduleTimer);this.timer=null;this.scheduleTimer=null;this.playing=false;this.scheduleAhead=null;this.pendingNotes=[];this.scheduledIds.clear();this.scheduledNotes.clear();if(this.lastPlayback)this.lastPlayback.stoppedAt=this.ctx?.currentTime??null;for(const node of this.active){try{node.stop?.();node.disconnect?.();}catch{}}this.active=[];}
 trackNodes(nodes,sources,onCleanup=()=>{}){this.active.push(...nodes);let remaining=sources.length,cleaned=false;const cleanup=()=>{remaining--;if(remaining>0||cleaned)return;cleaned=true;for(const node of nodes){try{node.disconnect();}catch{}const i=this.active.indexOf(node);if(i>=0)this.active.splice(i,1);}onCleanup();};for(const source of sources)source.onended=cleanup;return {nodes,sources};}
 pause(){if(!this.playing)return this.offset;const current=this.offset+(this.ctx.currentTime-this.startedAt);this.stop();return Math.max(0,current);}
 async play(project,from=0,onTick=()=>{}){
  await this.init();this.stop();this.project=project;this.playing=true;this.offset=Math.max(0,from);this.startedAt=this.ctx.currentTime;this.onTick=onTick;this.lastError=null;
  this.lastPlayback={startedAt:this.startedAt,scheduledStart:this.startedAt+.06,contextState:this.ctx.state,from:this.offset,duration:project.duration,projectNoteCount:project.notes?.length??0,scheduledNotes:0,failedNotes:0,activeNodes:0,firstNotes:[],masterInitial:project.master?.gain??.82,automation:[]};
  const start=this.ctx.currentTime+.06;
  this.pendingNotes=(project.notes||[]).filter(n=>n.start+n.duration>this.offset).slice().sort((a,b)=>a.start-b.start);
  this.scheduledIds.clear();this.scheduledNotes.clear();
  this.applyMasterAutomation(this.offset,start,true);
  const scheduleAhead=()=>{
   if(!this.playing)return;
   const timelineNow=this.offset+(this.ctx.currentTime-this.startedAt),horizon=timelineNow+.24;
   while(this.pendingNotes.length&&this.pendingNotes[0].start<=horizon){
    const n=this.pendingNotes.shift(),id=String(n.id??[n.lane,n.start,n.duration,n.pitch].join(":"));
    if(this.scheduledIds.has(id)||n.start+n.duration<=timelineNow+.005)continue;
    const actualStart=Math.max(n.start,timelineNow),at=start+Math.max(0,actualStart-this.offset),dur=n.start+n.duration-actualStart;
    if(dur<=.008)continue;
    try{
     const token={},cleanup=()=>{if(this.scheduledNotes.get(id)?.token===token)this.scheduledNotes.delete(id);};
     const handle=n.lane==="drums"?this.scheduleDrum(n,at,dur,cleanup):this.scheduleTone(n,at,dur,cleanup);
     this.scheduledIds.add(id);this.scheduledNotes.set(id,{...handle,token});
     this.lastPlayback.scheduledNotes++;
     if(this.lastPlayback.firstNotes.length<12)this.lastPlayback.firstNotes.push({lane:n.lane,pitch:n.pitch,start:n.start,duration:n.duration,velocity:n.velocity,frequency:n.frequency??null,scheduledAt:at});
    }catch(error){this.lastPlayback.failedNotes++;this.lastError=String(error?.message||error);}
   }
   this.lastPlayback.activeNodes=this.active.length;
   this.lastPlayback.pendingNotes=this.pendingNotes.length;
  };
  this.scheduleAhead=scheduleAhead;scheduleAhead();
  this.scheduleTimer=setInterval(scheduleAhead,25);
  this.timer=setInterval(()=>{
   if(!this.playing)return;
   const t=this.offset+(this.ctx.currentTime-this.startedAt),duration=Math.max(0,Number(this.project?.duration)||0);
   if(t>=duration&&!this.streaming){this.stop();this.onTick(duration);return;}
   this.onTick(Math.min(Math.max(0,t),duration));
  },40);
 }
 setStreaming(value=true){this.streaming=Boolean(value);}
 updateProject(project){
  this.project=project;
  if(!this.playing)return;
  const current=this.offset+(this.ctx.currentTime-this.startedAt),liveIds=new Set((project.notes||[]).map(n=>String(n.id??[n.lane,n.start,n.duration,n.pitch].join(":"))));
  for(const id of this.scheduledIds){
   if(!liveIds.has(id)){const entry=this.scheduledNotes.get(id);if(entry)this.cancelScheduled(entry);this.scheduledNotes.delete(id);this.scheduledIds.delete(id);}
  }
  const pending=new Map();
  for(const note of this.pendingNotes){const id=String(note.id??[note.lane,note.start,note.duration,note.pitch].join(":"));if(liveIds.has(id)&&!this.scheduledIds.has(id))pending.set(id,note);}
  for(const note of project.notes||[]){
   const id=String(note.id??[note.lane,note.start,note.duration,note.pitch].join(":"));
   if(!this.scheduledIds.has(id)&&!pending.has(id)&&note.start+note.duration>current+.005)pending.set(id,note);
  }
  this.pendingNotes=[...pending.values()].sort((a,b)=>a.start-b.start);
  if(this.lastPlayback){this.lastPlayback.projectNoteCount=project.notes?.length??0;this.lastPlayback.duration=project.duration;this.lastPlayback.pendingNotes=this.pendingNotes.length;}
  this.applyMasterAutomation(current,this.ctx.currentTime+.015);
  this.scheduleAhead?.();
 }
 cancelScheduled(entry){
  const stopAt=(this.ctx?.currentTime??0)+.008;
  for(const source of entry?.sources||[]){try{source.stop(stopAt);}catch{}}
 }
 applyMasterAutomation(from,contextStart=this.ctx.currentTime+.015,force=false){
  if(!this.ctx||!this.master)return;
  const raw=(this.project?.automation||[]).filter(a=>a.target==="master.gain").sort((a,b)=>a.time-b.time),signature=JSON.stringify([this.project?.master?.gain??.82,raw.map(p=>[p.time,p.value])]);
  if(!force&&signature===this.automationSignature)return;
  this.automationSignature=signature;
  const byTime=new Map();for(const point of raw)byTime.set(point.time,point);
  const points=[...byTime.values()].sort((a,b)=>a.time-b.time);
  let initial=this.project?.master?.gain??.82;for(const point of points)if(point.time<=from)initial=point.value;
  const clamp=v=>Math.max(0,Math.min(1,Number(v)||0));
  const now=this.ctx.currentTime;this.master.gain.cancelScheduledValues(now);
  this.master.gain.setValueAtTime(clamp(initial)*.58,Math.max(now,contextStart));
  for(const point of points)if(point.time>from)this.master.gain.setValueAtTime(clamp(point.value)*.58,Math.max(now,contextStart)+point.time-from);
  if(this.lastPlayback)this.lastPlayback.automation=points.map(p=>({time:p.time,value:p.value}));
 }
 scheduleTone(n,at,dur,onCleanup=()=>{}){
  const frequency=Number(n.frequency)||pitchFrequency(n.pitch),isBass=n.lane==="bass",velocity=Number.isFinite(Number(n.velocity))?Math.max(0,Math.min(1,Number(n.velocity))):.7,peak=Math.max(.0001,Math.min(isBass ? .16 : .12,velocity*(isBass ? .2 : .14)));
  const filter=this.ctx.createBiquadFilter(),gain=this.ctx.createGain(),shaper=this.ctx.createWaveShaper();
  filter.type="lowpass";filter.frequency.setValueAtTime(isBass?Math.min(2200,frequency*18):6200,at);filter.frequency.exponentialRampToValueAtTime(isBass?Math.min(900,frequency*8):4200,at+Math.max(.04,dur));filter.Q.value=isBass?2.1:.55;
  shaper.curve=isBass?distortionCurve(13):null;shaper.oversample="2x";
  gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(peak,at+.012);const holdUntil=Math.min(at+dur-.012,Math.max(at+.013,at+dur-.045));if(holdUntil>at+.012)gain.gain.setValueAtTime(peak,holdUntil);gain.gain.exponentialRampToValueAtTime(.0001,at+dur);
  const oscillators=[];
  const makeOsc=(type,freq,detune=0,level=1)=>{const o=this.ctx.createOscillator(),g=this.ctx.createGain();o.type=type;o.frequency.setValueAtTime(freq,at);o.detune.setValueAtTime(detune,at);g.gain.value=level;o.connect(g);g.connect(filter);o.start(at);o.stop(at+dur+.015);oscillators.push(o,g);};
  if(isBass){makeOsc(n.waveform||"sawtooth",frequency,-7,.42);makeOsc(n.waveform||"sawtooth",frequency,7,.42);makeOsc("sine",frequency/2,0,.28);}
  else makeOsc(n.waveform||"triangle",frequency,0,.8);
  filter.connect(shaper);shaper.connect(gain);gain.connect(this.master);return this.trackNodes([...oscillators,filter,shaper,gain],oscillators.filter(node=>typeof node.start==="function"),onCleanup);
 }
 scheduleNoise(at,dur,filterType,cutoff,level,onCleanup=()=>{}){
  const source=this.ctx.createBufferSource(),filter=this.ctx.createBiquadFilter(),gain=this.ctx.createGain();source.buffer=this.noise;filter.type=filterType;filter.frequency.setValueAtTime(cutoff,at);
  gain.gain.setValueAtTime(Math.max(.0001,level),at);gain.gain.exponentialRampToValueAtTime(.0001,at+Math.max(.025,dur));source.connect(filter);filter.connect(gain);gain.connect(this.master);source.start(at);source.stop(at+Math.max(.03,dur)+.01);return this.trackNodes([source,filter,gain],[source],onCleanup);
 }
 scheduleDrum(n,at,dur,onCleanup=()=>{}){
  const kind=(n.pitch||"kick").toLowerCase(),rawVelocity=Number(n.velocity),v=Number.isFinite(rawVelocity)?Math.max(.05,Math.min(1,rawVelocity)):.7;
  if(kind.includes("kick")){
   const o=this.ctx.createOscillator(),g=this.ctx.createGain(),click=this.ctx.createOscillator(),cg=this.ctx.createGain();o.type="sine";o.frequency.setValueAtTime(n.frequency||145,at);o.frequency.exponentialRampToValueAtTime(43,at+.14);g.gain.setValueAtTime(v*.48,at);g.gain.exponentialRampToValueAtTime(.0001,at+.32);click.type="triangle";click.frequency.setValueAtTime(1100,at);cg.gain.setValueAtTime(v*.07,at);cg.gain.exponentialRampToValueAtTime(.0001,at+.012);o.connect(g);g.connect(this.master);click.connect(cg);cg.connect(this.master);o.start(at);o.stop(at+.34);click.start(at);click.stop(at+.02);return this.trackNodes([o,g,click,cg],[o,click],onCleanup);
  }
  if(kind.includes("hat")){return this.scheduleNoise(at,Math.min(.16,dur||.08),"highpass",7200,v*.13,onCleanup);}
  if(kind.includes("snare")){this.scheduleNoise(at,Math.min(.22,dur||.16),"highpass",1500,v*.2);const o=this.ctx.createOscillator(),g=this.ctx.createGain();o.type="triangle";o.frequency.setValueAtTime(185,at);g.gain.setValueAtTime(v*.12,at);g.gain.exponentialRampToValueAtTime(.0001,at+.11);o.connect(g);g.connect(this.master);o.start(at);o.stop(at+.12);return this.trackNodes([o,g],[o],onCleanup);}
  return this.scheduleNoise(at,Math.min(.12,dur||.08),"highpass",4000,v*.1,onCleanup);
 }
 getDebugSnapshot(project=null,playhead=0){
  const ctx=this.ctx,notes=project?.notes||[];
  return {
   context:{state:ctx?.state??"not-created",sampleRate:ctx?.sampleRate??null,currentTime:ctx?.currentTime??null,baseLatency:ctx?.baseLatency??null,outputLatency:ctx?.outputLatency??null,visibility:document.visibilityState},
   masterGain:ctx&&this.master?{value:this.master.gain.value,defaultValue:this.master.gain.defaultValue}:null,
   playback:{playing:this.playing,streaming:this.streaming,offset:this.offset,startedAt:this.startedAt,activeNodes:this.active.length,pendingNotes:this.pendingNotes.length,scheduledNoteGroups:this.scheduledNotes.size,last:this.lastPlayback,lastError:this.lastError},
   project:project?{name:project.name,duration:project.duration,noteCount:notes.length,sectionCount:project.sections?.length??0,lanes:notes.reduce((o,n)=>(o[n.lane]=(o[n.lane]||0)+1,o),{}),noteTiming:{minStart:Math.min(...notes.map(n=>n.start),Infinity),maxEnd:Math.max(...notes.map(n=>n.start+n.duration),0)},velocity:{missing:notes.filter(n=>!Number.isFinite(Number(n.velocity))).length,min:Math.min(...notes.map(n=>Number(n.velocity)||0),Infinity),max:Math.max(...notes.map(n=>Number(n.velocity)||0),0)}}:null,
   playhead
  };
 }
}
