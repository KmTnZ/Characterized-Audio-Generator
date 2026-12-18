const NOTE=/^([A-G])(#|b)?(-?\d)$/;
function pitchFrequency(pitch){
 const m=NOTE.exec(pitch||"");
 if(!m)return 55;
 const semis={C:0,D:2,E:4,F:5,G:7,A:9,B:11}[m[1]]+(m[2]==="#"?1:m[2]==="b"?-1:0);
 const midi=(Number(m[3])+1)*12+semis;
 return 440*Math.pow(2,(midi-69)/12);
}
export class AudioEngine{
 constructor(){this.ctx=null;this.master=null;this.active=[];this.timer=null;this.startedAt=0;this.offset=0;this.playing=false;this.onTick=()=>{};}
 async init(){
  if(!this.ctx){const C=window.AudioContext||window.webkitAudioContext;if(!C)throw new Error("Web Audio is not supported in this browser");this.ctx=new C();this.master=this.ctx.createGain();this.master.gain.value=.78;this.master.connect(this.ctx.destination);}
  if(this.ctx.state==="suspended")await this.ctx.resume();
 }
 stop(){if(this.timer)clearInterval(this.timer);this.timer=null;this.playing=false;for(const node of this.active){try{node.stop?.();node.disconnect?.();}catch{}}this.active=[];}
 async play(project,from=0,onTick=()=>{}){
  await this.init();this.stop();this.playing=true;this.offset=from;this.startedAt=this.ctx.currentTime;this.onTick=onTick;
  const start=this.ctx.currentTime+.06;
  for(const n of project.notes||[]){
   const end=n.start+n.duration;if(end<from)continue;
   const at=start+Math.max(0,n.start-from);const dur=Math.max(.035,n.duration-Math.max(0,from-n.start));
   if(n.lane==="drums")this.scheduleDrum(n,at,dur);
   else this.scheduleTone(n,at,dur);
  }
  this.timer=setInterval(()=>{const t=this.offset+(this.ctx.currentTime-this.startedAt);this.onTick(t);if(t>=project.duration){this.stop();this.onTick(project.duration);}},40);
 }
 scheduleTone(n,at,dur){
  const osc=this.ctx.createOscillator(),gain=this.ctx.createGain(),filter=this.ctx.createBiquadFilter();
  osc.type=["sawtooth","square","triangle","sine"].includes(n.waveform)?n.waveform:"sawtooth";
  osc.frequency.setValueAtTime(n.frequency||pitchFrequency(n.pitch),at);
  filter.type="lowpass";filter.frequency.setValueAtTime(n.lane==="bass"?1200:5000,at);filter.Q.value=.7;
  const peak=Math.max(.0001,Math.min(.55,n.velocity*.32));
  gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(peak,at+.012);gain.gain.setValueAtTime(peak,Math.max(at+.013,at+dur-.045));gain.gain.exponentialRampToValueAtTime(.0001,at+dur);
  osc.connect(filter);filter.connect(gain);gain.connect(this.master);osc.start(at);osc.stop(at+dur+.01);this.active.push(osc,filter,gain);
 }
 scheduleDrum(n,at,dur){
  const isKick=/kick/i.test(n.pitch||"");const osc=this.ctx.createOscillator(),gain=this.ctx.createGain();
  osc.type="sine";const base=n.frequency|| (isKick?115:180);
  osc.frequency.setValueAtTime(base,at);if(isKick)osc.frequency.exponentialRampToValueAtTime(42,at+.13);
  gain.gain.setValueAtTime(Math.max(.0001,n.velocity*.48),at);gain.gain.exponentialRampToValueAtTime(.0001,at+Math.min(.22,Math.max(.05,dur)));
  osc.connect(gain);gain.connect(this.master);osc.start(at);osc.stop(at+Math.min(.24,Math.max(.06,dur)));this.active.push(osc,gain);
 }
 seek(seconds){this.offset=Math.max(0,seconds);}
}
