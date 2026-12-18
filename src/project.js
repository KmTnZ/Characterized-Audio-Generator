export const SCHEMA_VERSION = 1;
export const DEFAULT_DURATION = 32;
export const MAX_EVENTS = 12000;
const clamp = (n,min,max)=>Math.min(max,Math.max(min,n));
export function createProject(){
  return {schemaVersion:SCHEMA_VERSION,id:crypto.randomUUID?.()||String(Date.now()),name:"Untitled session",tempo:150,meter:[4,4],duration:DEFAULT_DURATION,master:{gain:0.82},tracks:[{id:"bass",name:"Bass / Lead",type:"synth",muted:false,volume:0.8},{id:"drums",name:"Drums",type:"drums",muted:false,volume:0.85},{id:"pad",name:"Pads / FX",type:"synth",muted:false,volume:0.65}],notes:[],sections:[],automation:[],updatedAt:new Date().toISOString()};
}
const finite=(v)=>typeof v==="number"&&Number.isFinite(v);
export function validateEvent(e){
  if(!e||typeof e!=="object"||Array.isArray(e))throw new Error("Event must be a JSON object");
  if(e.type==="project"){
    if(e.name!==undefined&&(typeof e.name!=="string"||e.name.length>100))throw new Error("Invalid project name");
    if(e.tempo!==undefined&&(!finite(e.tempo)||e.tempo<50||e.tempo>220))throw new Error("Tempo must be between 50 and 220 BPM");
    if(e.duration!==undefined&&(!finite(e.duration)||e.duration<1||e.duration>600))throw new Error("Duration must be between 1 and 600 seconds");
    return e;
  }
  if(e.type==="note"){
    if(!["bass","drums","pad"].includes(e.lane))throw new Error("Unknown lane");
    if(!finite(e.start)||e.start<0||e.start>600)throw new Error("Invalid note start");
    if(!finite(e.duration)||e.duration<=0||e.duration>30)throw new Error("Invalid note duration");
    if(typeof e.pitch!=="string"||e.pitch.length>8)throw new Error("Invalid pitch");
    if(!finite(e.velocity)||e.velocity<0||e.velocity>1)throw new Error("Velocity must be 0–1");
    if(e.frequency!==undefined&&(!finite(e.frequency)||e.frequency<20||e.frequency>12000))throw new Error("Frequency out of range");
    return e;
  }
  if(e.type==="section"){
    if(typeof e.name!=="string"||e.name.length>50)throw new Error("Invalid section name");
    if(!finite(e.start)||!finite(e.end)||e.start<0||e.end<=e.start||e.end>600)throw new Error("Invalid section range");
    return e;
  }
  if(e.type==="automation"){
    if(!["master.gain","track.bass.gain","track.drums.gain","track.pad.gain","filter.cutoff"].includes(e.target))throw new Error("Unsupported automation target");
    if(!finite(e.time)||e.time<0||e.time>600||!finite(e.value))throw new Error("Invalid automation point");
    if(e.value<0||e.value>1)throw new Error("Automation value must be 0–1");
    return e;
  }
  if(e.type==="complete")return e;
  throw new Error("Unsupported event type: "+String(e.type));
}
export function applyEvent(project,event){
  validateEvent(event);
  const next=structuredClone(project);
  if(event.type==="project"){
    if(event.name!==undefined)next.name=event.name;
    if(event.tempo!==undefined)next.tempo=event.tempo;
    if(event.duration!==undefined)next.duration=event.duration;
  }else if(event.type==="note"){
    if(next.notes.length>=MAX_EVENTS)throw new Error("Project event limit reached");
    next.notes.push({id:event.id||crypto.randomUUID?.()||String(Date.now()+Math.random()),lane:event.lane,start:event.start,duration:event.duration,pitch:event.pitch,velocity:event.velocity,frequency:event.frequency??null,waveform:event.waveform||"sawtooth"});
    next.duration=Math.max(next.duration,event.start+event.duration);
  }else if(event.type==="section"){
    next.sections.push({id:event.id||crypto.randomUUID?.()||String(Date.now()+Math.random()),name:event.name,start:event.start,end:event.end});
    next.duration=Math.max(next.duration,event.end);
  }else if(event.type==="automation"){
    next.automation.push({target:event.target,time:event.time,value:event.value});
  }
  next.updatedAt=new Date().toISOString();
  return next;
}
export function exportProject(project){return JSON.stringify({format:"characterized-audio-project",schemaVersion:SCHEMA_VERSION,exportedAt:new Date().toISOString(),project},null,2);}
export function importProject(text){
  const parsed=JSON.parse(text);
  if(parsed?.format!=="characterized-audio-project"||parsed.schemaVersion!==SCHEMA_VERSION||!parsed.project)throw new Error("Unsupported project file");
  const p=parsed.project;
  if(!Array.isArray(p.notes)||!Array.isArray(p.sections)||!Array.isArray(p.tracks))throw new Error("Project data is incomplete");
  if(p.notes.length>MAX_EVENTS)throw new Error("Project contains too many events");
  for(const n of p.notes)validateEvent({type:"note",...n});
  for(const s of p.sections)validateEvent({type:"section",...s});
  return p;
}
