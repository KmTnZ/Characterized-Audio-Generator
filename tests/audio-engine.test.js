import test from "node:test";
import assert from "node:assert/strict";
import {AudioEngine} from "../src/audio-engine.js";
import {createProject,applyEvent} from "../src/project.js";

class FakeParam{
 constructor(value=0){this.value=value;}
 setValueAtTime(value){this.value=value;}
 exponentialRampToValueAtTime(value){this.value=value;}
 cancelScheduledValues(){}
}
class FakeNode{
 connect(){}
 disconnect(){}
 start(when){this.startedAt=when;}
 stop(when){this.stoppedAt=when;}
}
class FakeAudioContext{
 constructor(){this.state="running";this.currentTime=0;this.sampleRate=48000;this.destination={};}
 async resume(){this.state="running";}
 createBuffer(_channels,length){const data=new Float32Array(length);return{getChannelData:()=>data};}
 createGain(){const node=new FakeNode();node.gain=new FakeParam(1);return node;}
 createOscillator(){const node=new FakeNode();node.frequency=new FakeParam(440);node.detune=new FakeParam(0);return node;}
 createBiquadFilter(){const node=new FakeNode();node.frequency=new FakeParam(1000);node.Q=new FakeParam(0);return node;}
 createWaveShaper(){return new FakeNode();}
 createBufferSource(){return new FakeNode();}
}
async function withFakeAudio(run){
 const previous={window:globalThis.window,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
 globalThis.window={AudioContext:FakeAudioContext};
 globalThis.setInterval=callback=>({callback});
 globalThis.clearInterval=()=>{};
 const engine=new AudioEngine();
 try{return await run(engine);}
 finally{engine.stop();globalThis.window=previous.window;globalThis.setInterval=previous.setInterval;globalThis.clearInterval=previous.clearInterval;}
}

test("starts a silent timeline before the first note arrives",async()=>{
 await withFakeAudio(async engine=>{
  engine.setStreaming(true);
  await engine.play(createProject(),0);
  assert.equal(engine.playing,true);
  assert.equal(engine.lastPlayback.scheduledNotes,0);
 });
});

test("schedules newly streamed notes into an active playback without restarting",async()=>{
 await withFakeAudio(async engine=>{
  const empty=createProject();
  engine.setStreaming(true);
  await engine.play(empty,0);
  const updated=applyEvent(empty,{type:"note",lane:"bass",start:.1,duration:.5,pitch:"C2",velocity:.75});
  engine.updateProject(updated);
  assert.equal(engine.playing,true);
  assert.equal(engine.lastPlayback.projectNoteCount,1);
  assert.equal(engine.lastPlayback.scheduledNotes,1);
 });
});

test("keeps distant timeline regions silent until their notes enter the scheduling window",async()=>{
 await withFakeAudio(async engine=>{
  const project=applyEvent(createProject(),{type:"note",lane:"bass",start:10,duration:.5,pitch:"D2",velocity:.7});
  engine.setStreaming(true);
  await engine.play(project,0);
  assert.equal(engine.lastPlayback.scheduledNotes,0);
  engine.ctx.currentTime=10;
  engine.updateProject(project);
  assert.equal(engine.lastPlayback.scheduledNotes,1);
 });
});
