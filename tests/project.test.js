import test from "node:test";
import assert from "node:assert/strict";
import {createProject,applyEvent,validateEvent,exportProject,importProject} from "../src/project.js";

test("creates a valid empty session",()=>{
 const p=createProject();
 assert.equal(p.tempo,150);
 assert.equal(p.notes.length,0);
 assert.equal(p.duration,32);
});
test("applies a note event and extends duration",()=>{
 const p=createProject();
 const next=applyEvent(p,{type:"note",lane:"bass",start:31,duration:2,pitch:"C2",velocity:.7,waveform:"sawtooth"});
 assert.equal(next.notes.length,1);
 assert.equal(next.duration,33);
 assert.equal(p.notes.length,0,"updates must not mutate the source project");
});
test("rejects malformed and unsafe note values",()=>{
 assert.throws(()=>validateEvent({type:"note",lane:"shell",start:0,duration:1,pitch:"C2",velocity:.5}));
 assert.throws(()=>validateEvent({type:"note",lane:"bass",start:-1,duration:1,pitch:"C2",velocity:.5}));
 assert.throws(()=>validateEvent({type:"note",lane:"bass",start:0,duration:1,pitch:"C2",velocity:2}));
});
test("replaces a region atomically and preserves material outside it",()=>{
 let p=createProject();
 p=applyEvent(p,{type:"note",lane:"bass",start:1,duration:1,pitch:"C2",velocity:.5});
 p=applyEvent(p,{type:"note",lane:"bass",start:10,duration:1,pitch:"D2",velocity:.5});
 const next=applyEvent(p,{type:"region_replace",start:8,end:13,notes:[{lane:"bass",start:9,duration:1,pitch:"F2",velocity:.8}]});
 assert.deepEqual(next.notes.map(n=>n.pitch),["C2","F2"]);
 assert.equal(p.notes.length,2);
});
test("rejects replacement notes outside their replacement range",()=>{
 assert.throws(()=>validateEvent({type:"region_replace",start:4,end:8,notes:[{lane:"bass",start:3,duration:1,pitch:"C2",velocity:.5}]}));
});
test("exports and imports a project without losing notes",()=>{
 let p=createProject();
 p=applyEvent(p,{type:"note",lane:"drums",start:0,duration:.2,pitch:"kick",velocity:.8});
 const restored=importProject(exportProject(p));
 assert.equal(restored.notes.length,1);
 assert.equal(restored.notes[0].pitch,"kick");
});
