export const SCHEMA_VERSION = 1;
export const DEFAULT_DURATION = 32;
export const MAX_EVENTS = 12000;
const finite = v => typeof v === "number" && Number.isFinite(v);
const id = () => globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(16).slice(2);
export function createProject() {
  return {schemaVersion:SCHEMA_VERSION,id:id(),name:"Untitled session",tempo:150,meter:[4,4],duration:DEFAULT_DURATION,master:{gain:.82},tracks:[{id:"bass",name:"Bass / Lead",type:"synth",muted:false,volume:.8},{id:"drums",name:"Drums",type:"drums",muted:false,volume:.85},{id:"pad",name:"Pads / FX",type:"synth",muted:false,volume:.65}],notes:[],sections:[],automation:[],updatedAt:new Date().toISOString()};
}
export function validateEvent(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) throw new Error("Event must be a JSON object");
  if (e.type === "project") {
    if (e.name !== undefined && (typeof e.name !== "string" || e.name.length > 100)) throw new Error("Invalid project name");
    if (e.tempo !== undefined && (!finite(e.tempo) || e.tempo < 50 || e.tempo > 220)) throw new Error("Tempo must be between 50 and 220 BPM");
    if (e.duration !== undefined && (!finite(e.duration) || e.duration < 1 || e.duration > 600)) throw new Error("Duration must be between 1 and 600 seconds");
    return e;
  }
  if (e.type === "note") {
    if (!["bass","drums","pad"].includes(e.lane)) throw new Error("Unknown lane");
    if (!finite(e.start) || e.start < 0 || e.start > 600) throw new Error("Invalid note start");
    if (!finite(e.duration) || e.duration <= 0 || e.duration > 30) throw new Error("Invalid note duration");
    if (typeof e.pitch !== "string" || e.pitch.length > 12) throw new Error("Invalid pitch");
    if (!finite(e.velocity) || e.velocity < 0 || e.velocity > 1) throw new Error("Velocity must be 0–1");
    if (e.frequency !== undefined && (!finite(e.frequency) || e.frequency < 20 || e.frequency > 12000)) throw new Error("Frequency out of range");
    if (e.waveform !== undefined && !["sawtooth","square","triangle","sine"].includes(e.waveform)) throw new Error("Unsupported waveform");
    return e;
  }
  if (e.type === "section") {
    if (typeof e.name !== "string" || e.name.length > 50) throw new Error("Invalid section name");
    if (!finite(e.start) || !finite(e.end) || e.start < 0 || e.end <= e.start || e.end > 600) throw new Error("Invalid section range");
    return e;
  }
  if (e.type === "automation") {
    if (!["master.gain","track.bass.gain","track.drums.gain","track.pad.gain","filter.cutoff"].includes(e.target)) throw new Error("Unsupported automation target");
    if (!finite(e.time) || e.time < 0 || e.time > 600 || !finite(e.value) || e.value < 0 || e.value > 1) throw new Error("Invalid automation point");
    return e;
  }
  if (e.type === "region_replace") {
    if (!finite(e.start) || !finite(e.end) || e.start < 0 || e.end <= e.start || e.end > 600) throw new Error("Invalid replacement range");
    if (!Array.isArray(e.notes) || e.notes.length > 3000) throw new Error("Replacement notes must be an array of at most 3000 events");
    for (const n of e.notes) {
      validateEvent({type:"note",...n});
      if (n.start < e.start || n.start + n.duration > e.end + .001) throw new Error("Replacement note falls outside replacement range");
    }
    if (e.sections !== undefined) {
      if (!Array.isArray(e.sections) || e.sections.length > 100) throw new Error("Invalid replacement sections");
      for (const s of e.sections) {
        validateEvent({type:"section",...s});
        if (s.start < e.start || s.end > e.end) throw new Error("Replacement section falls outside replacement range");
      }
    }
    return e;
  }
  if (e.type === "complete") return e;
  throw new Error("Unsupported event type: " + String(e.type));
}
export function applyEvent(project,event) {
  validateEvent(event);
  const next=structuredClone(project);
  if(event.type==="project"){
    if(event.name!==undefined)next.name=event.name;
    if(event.tempo!==undefined)next.tempo=event.tempo;
    if(event.duration!==undefined)next.duration=event.duration;
  } else if(event.type==="note"){
    if(next.notes.length>=MAX_EVENTS)throw new Error("Project event limit reached");
    next.notes.push({id:event.id||id(),lane:event.lane,start:event.start,duration:event.duration,pitch:event.pitch,velocity:event.velocity,frequency:event.frequency??null,waveform:event.waveform||"sawtooth"});
    next.duration=Math.max(next.duration,event.start+event.duration);
  } else if(event.type==="section"){
    next.sections.push({id:event.id||id(),name:event.name,start:event.start,end:event.end});
    next.duration=Math.max(next.duration,event.end);
  } else if(event.type==="automation"){
    next.automation.push({target:event.target,time:event.time,value:event.value});
  } else if(event.type==="region_replace"){
    const {start,end}=event;
    next.notes=next.notes.filter(n=>!(n.start<end && n.start+n.duration>start));
    next.sections=next.sections.filter(s=>!(s.start<end && s.end>start));
    for(const n of event.notes)next.notes.push({id:n.id||id(),lane:n.lane,start:n.start,duration:n.duration,pitch:n.pitch,velocity:n.velocity,frequency:n.frequency??null,waveform:n.waveform||"sawtooth"});
    for(const s of event.sections||[])next.sections.push({id:s.id||id(),name:s.name,start:s.start,end:s.end});
    next.duration=Math.max(next.duration,end);
  }
  if(next.notes.length>MAX_EVENTS)throw new Error("Project event limit reached");
  next.notes.sort((a,b)=>a.start-b.start);
  next.sections.sort((a,b)=>a.start-b.start);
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
