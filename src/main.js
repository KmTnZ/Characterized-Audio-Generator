import {AudioEngine} from "./audio-engine.js";
import {createProject,applyEvent,validateEvent,exportProject,importProject} from "./project.js";
import {DeepSeekClient,buildUserMessage} from "./deepseek.js";
const $=id=>document.getElementById(id);
const audio=new AudioEngine();
const AUTOSAVE_KEY="cag-project-autosave-v1";
const LIBRARY_KEY="cag-library-v1";
const TASK_KEY="cag-pending-task-v1";
let project=createProject(),playhead=0,selection=null,dragSelection=null,suppressTimelineClick=false,loop=false,busy=false,playbackReady=false,completeReceived=false,abortController=null,history=[],client=null;
let chatMessages=[],autosaveTimer=null,taskSaveTimer=null,activeTask=null,generationRunId=0,renderQueued=false,resumeAfterSeek=false,lastAutosaveAt=0,lastTaskSaveAt=0;
const fmt=s=>{const m=Math.floor(s/60),sec=s%60;return String(m).padStart(2,"0")+":"+sec.toFixed(1).padStart(4,"0")};
const toast=()=>{}; // All transient popup notifications are disabled.
function scrollFeedToBottom(force=false){const feed=$("feed"),nearBottom=feed.scrollHeight-feed.scrollTop-feed.clientHeight<72;if(force||nearBottom)feed.scrollTop=feed.scrollHeight;}
function log(message){$("activity").textContent="• "+message+"\n"+$("activity").textContent.slice(0,3500);}
function addMessage(role,text,cls=""){const el=document.createElement("div");el.className="message "+cls;const r=document.createElement("div");r.className="role";r.textContent=role;const p=document.createElement("p");p.textContent=text;el.append(r,p);$("feed").append(el);scrollFeedToBottom(true);return p;}
function createAgentStream(message){
 const card=document.createElement("div");card.className="agent-live";
 const head=document.createElement("div");head.className="agent-live-head";
 const label=document.createElement("span");label.className="agent-live-label";label.textContent="LIVE OUTPUT";
 const status=document.createElement("span");status.className="agent-live-status";status.innerHTML='<i></i><span>Working</span>';
 head.append(label,status);
 const summary=document.createElement("div");summary.className="agent-live-summary";summary.textContent="Preparing the arrangement…";
 const stats=document.createElement("div");stats.className="agent-live-stats";
 const sections=document.createElement("div");sections.className="agent-live-sections";
 const narrative=document.createElement("div");narrative.className="agent-live-narrative";narrative.setAttribute("aria-live","polite");
 const feed=document.createElement("div");feed.className="agent-live-feed";
 card.append(head,narrative,summary,stats,sections,feed);message.parentElement.append(card);
 return {card,summary,narrative,stats,sections,feed,status,notesSinceUpdate:0,totalNotes:0,items:0};
}
function updateAgentStream(view,event){
 if(!view)return;
 const add=(label,detail="")=>{
  const row=document.createElement("div");row.className="agent-live-item";
  const dot=document.createElement("span");dot.className="agent-live-item-dot";
  const body=document.createElement("div");body.className="agent-live-item-body";
  const title=document.createElement("strong");title.textContent=label;body.append(title);
  if(detail){const sub=document.createElement("span");sub.textContent=detail;body.append(sub);}
  row.append(dot,body);view.feed.append(row);view.items++;
  while(view.feed.children.length>9)view.feed.firstElementChild.remove();
 };
 if(event.type==="project"){
  view.summary.textContent="Setting up "+event.name+" · "+event.tempo+" BPM";
  add("Project initialized",event.name+" · "+event.tempo+" BPM · "+event.duration+" seconds");
 }else if(event.type==="section"){
  view.summary.textContent="Arranging "+event.name.toLowerCase()+" section";
  const item=document.createElement("span");item.className="agent-live-chip";item.textContent=event.name+" · "+fmt(event.start)+"–"+fmt(event.end);view.sections.append(item);
  while(view.sections.children.length>7)view.sections.firstElementChild.remove();
  add("Section arranged",event.name+" · "+fmt(event.start)+"–"+fmt(event.end));
 }else if(event.type==="note"){
  view.totalNotes++;view.notesSinceUpdate++;
  if(view.notesSinceUpdate===1)view.summary.textContent="Writing instrumental parts";
  if(view.notesSinceUpdate>=16){
   add("Instrumental phrase added",view.notesSinceUpdate+" events · "+view.totalNotes+" notes so far");
   view.notesSinceUpdate=0;
  }
 }else if(event.type==="region_replace"){
  view.summary.textContent="Reworking selected arrangement";
  add("Arrangement region replaced",fmt(event.start)+"–"+fmt(event.end)+" · "+(event.notes?.length||0)+" notes");
 }else if(event.type==="automation"){
  view.summary.textContent="Shaping dynamics and transitions";
  add("Automation updated",event.target+" · "+event.time.toFixed(1)+"s");
 }else if(event.type==="complete"){
  if(view.notesSinceUpdate)add("Final instrumental phrase",view.notesSinceUpdate+" events · "+view.totalNotes+" notes total");
  view.notesSinceUpdate=0;view.summary.textContent="Finishing and validating the composition";
  view.status.classList.add("is-finishing");view.status.lastElementChild.textContent="Finalizing";
 }
 view.stats.textContent=view.totalNotes+" notes · "+project.sections.length+" sections · "+eventCountSafe(view.items)+" recent updates";
 scrollFeedToBottom();
}
function eventCountSafe(n){return n;}
function finishAgentStream(view,ok){
 if(!view)return;
 view.status.classList.remove("is-finishing");
 view.status.classList.toggle("is-done",ok);
 view.status.lastElementChild.textContent=ok?"Complete":"Paused";
 view.card.classList.toggle("is-complete",ok);
 if(!ok)view.summary.textContent="Generation paused · saved work is available to continue";
}
function updatePlaybackControls(){const count=project.notes.length,playing=audio.playing;$("playBtn").disabled=false;$("stopBtn").disabled=!playing&&!busy;$("seek").disabled=false;$("loopBtn").disabled=false;$("playBtn").textContent=playing?"Ⅱ Pause":"▶ Play";let status;if(playing)status=(busy?"Live playback":"Playing")+" · "+count+" notes loaded";else if(busy)status=count?(completeReceived?"Finalizing":"Live generation")+" · "+count+" notes ready":"Generating · press Play now; new notes will join live";else status=count?count+" notes · unwritten areas are silent":"Silent timeline · playback and seeking available";$("playbackStatus").textContent=status;$("playbackStatus").classList.toggle("unavailable",!count&&!busy);$("playbackStatus").classList.toggle("live",busy&&playing);}
function setPlaybackReady(v){playbackReady=Boolean(v);updatePlaybackControls();}
function setBusy(v){busy=v;$("sendBtn").textContent=v?"Stop":"Generate ↗";$("sendBtn").classList.toggle("danger",v);$("connectionDot").classList.toggle("busy",v);$("connectionText").textContent=v?"Working":client?"Key configured":"Not connected";$("sendBtn").disabled=!v&&!client;updatePlaybackControls();}
function snapshot(){history.push(structuredClone(project));if(history.length>30)history.shift();$("undoBtn").disabled=!history.length;}
const DEFAULT_TRACKS=[
 {id:"bass",name:"Bass / Lead",type:"synth",muted:false,volume:.8},
 {id:"drums",name:"Drums",type:"drums",muted:false,volume:.85},
 {id:"pad",name:"Pads / FX",type:"synth",muted:false,volume:.65}
];
function hasProjectWork(value=project){
 if(!value)return false;
 if(value.notes?.length||value.sections?.length||value.automation?.length)return true;
 return value.name!=="Untitled session"||value.tempo!==150||value.duration!==32||
  JSON.stringify(value.meter)!=="[4,4]"||value.master?.gain!==.82||
  JSON.stringify(value.tracks)!==JSON.stringify(DEFAULT_TRACKS);
}
function interruptGeneration(){
 if(!busy||!abortController)return true;
 clearTimeout(taskSaveTimer);taskSaveTimer=null;
 if(!saveTask("interrupted"))return false;
 audio.setStreaming(false);
 const controller=abortController;
 generationRunId++;
 abortController=null;
 controller.abort();
 setBusy(false);
 $("resumeTaskBtn").classList.remove("hidden");
 $("resumeTaskBtn").textContent="Resume unfinished task";
 return true;
}
function prepareProjectSwitch(){
 clearTimeout(autosaveTimer);autosaveTimer=null;
 if(!saveAutosaveNow())return false;
 if(!interruptGeneration())return false;
 generationRunId++;
 return true;
}
function saveAutosaveNow(){
 // Keep a pristine default workspace out of Library, but preserve meaningful settings edits too.
 if(!hasProjectWork())return true;
 try{
  const items=loadLibrary(),id="autosave:"+project.id,name=(project.name||"Untitled session").trim()||"Untitled session",now=new Date().toISOString();
  const index=items.findIndex(x=>x.id===id),previous=index>=0?items[index]:null;
  const item={id,projectId:project.id||null,kind:"autosave",name,noteCount:project.notes.length+project.sections.length+project.automation.length,createdAt:previous?.createdAt||now,updatedAt:now,data:exportProject(project)};
  if(index>=0)items[index]=item;else items.unshift(item);
  saveLibrary(items);return true;
 }catch(e){log("Autosave unavailable: browser storage may be full.");return false;}
}
function scheduleAutosave(){
 if(autosaveTimer)return;
 const delay=Math.max(250,900-(Date.now()-lastAutosaveAt));
 autosaveTimer=setTimeout(()=>{autosaveTimer=null;lastAutosaveAt=Date.now();saveAutosaveNow();},delay);
}
function saveTask(status=activeTask?.status||"running"){
 if(!activeTask)return false;
 activeTask.status=status;activeTask.updatedAt=new Date().toISOString();activeTask.messages=structuredClone(chatMessages);activeTask.project=exportProject(project);
 try{localStorage.setItem(TASK_KEY,JSON.stringify(activeTask));return true;}
 catch(e){log("Task checkpoint could not be saved: browser storage may be full.");return false;}
}
function scheduleTaskSave(){if(taskSaveTimer)return;const delay=Math.max(300,1200-(Date.now()-lastTaskSaveAt));taskSaveTimer=setTimeout(()=>{taskSaveTimer=null;lastTaskSaveAt=Date.now();saveTask("running");},delay);}
function loadLibrary(){try{const v=JSON.parse(localStorage.getItem(LIBRARY_KEY)||"[]");return Array.isArray(v)?v:[];}catch{return [];}}
function saveLibrary(items){localStorage.setItem(LIBRARY_KEY,JSON.stringify(items));}
function renderLibrary(){
 const host=$("libraryItems");host.replaceChildren();const items=loadLibrary();
 if(!items.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="Your library is empty. Save the current project to keep it here.";host.append(empty);return;}
 for(const item of items){
  const row=document.createElement("div");row.className="library-item";
  const meta=document.createElement("div");meta.className="library-meta";
  const name=document.createElement("strong");name.textContent=item.name;
  const info=document.createElement("span");info.textContent=(item.kind==="autosave"?"Autosaved draft":"Saved snapshot")+" · "+(item.noteCount||0)+" events · "+new Date(item.updatedAt).toLocaleString();
  meta.append(name,info);
  const actions=document.createElement("div");actions.className="library-actions";
  const open=document.createElement("button");open.textContent="Open";open.addEventListener("click",()=>{try{const next=importProject(item.data);if(!prepareProjectSwitch()){toast("Could not save the current work before switching projects.");return;}snapshot();project=next;playhead=0;selection=null;dragSelection=null;setPlaybackReady(project.notes.length>0);render();scheduleAutosave();$("libraryModal").classList.remove("open");toast("Project opened from Library");}catch(e){toast("Could not open project: "+e.message);}});
  const remove=document.createElement("button");remove.textContent="Delete";remove.className="subtle";remove.addEventListener("click",()=>{saveLibrary(loadLibrary().filter(x=>x.id!==item.id));renderLibrary();});
  actions.append(open,remove);row.append(meta,actions);host.append(row);
 }
}
function saveCurrentToLibrary(silent=false){
 if(!hasProjectWork())return false;
 const items=loadLibrary();const name=(project.name||"Untitled session").trim()||"Untitled session";
 // Save an immutable snapshot and remove this project's now-obsolete autosave draft.
 const id=globalThis.crypto?.randomUUID?.()||("save-"+Date.now()+"-"+Math.random().toString(36).slice(2,10));
 const now=new Date().toISOString();
 const item={id,projectId:project.id||null,name,noteCount:project.notes.length+project.sections.length+project.automation.length,createdAt:now,updatedAt:now,data:exportProject(project)};
 const next=[item,...items.filter(x=>x.id!=="autosave:"+project.id)];
 try{saveLibrary(next);renderLibrary();if(!silent)toast("New Library snapshot saved");return true;}
 catch(e){if(!silent)toast("Library storage is full; export a backup first.");return false;}
}
function showPendingTask(){
 let task=null;try{task=JSON.parse(localStorage.getItem(TASK_KEY)||"null");}catch{}
 if(!task)return null;
 activeTask=task;return task;
}
async function resumePendingTask(){
 const task=activeTask;if(!task||busy)return;
 const key=$("apiKey").value.trim()||sessionStorage.getItem("ds-key")||localStorage.getItem("cag-deepseek-key")||"";
 if(!key){$("settingsModal").classList.add("open");toast("Add your DeepSeek API key to resume the unfinished task");return;}
 if(task.project){try{project=importProject(task.project);playhead=0;selection=null;render();setPlaybackReady(false);scheduleAutosave();}catch(e){toast("Saved task project could not be restored: "+e.message);return;}}
 chatMessages=Array.isArray(task.messages)?task.messages:[];
 const original=task.prompt||"the previous composition";
 const continuation="Continue the unfinished composition request: "+original+". Continue from the current saved project state. Preserve all valid existing material, do not restart or duplicate completed sections, and emit only the remaining structured NDJSON events followed by complete.";
 $("libraryModal").classList.remove("open");
 await generate(continuation,{resume:true,originalPrompt:original,model:task.model,baseUrl:task.baseUrl});
}
function render(){
 const d=Math.max(1,project.duration);$("projectName").textContent=project.name||"Untitled session";$("tempoLabel").textContent=project.tempo+" BPM";$("eventCount").textContent=project.notes.length+" events";$("seek").max=d;$("timeReadout").textContent=fmt(playhead)+" / "+fmt(d);$("seek").value=playhead;$("playhead").style.left=(playhead/d*100)+"%";
 const ruler=$("ruler");ruler.replaceChildren();for(let i=0;i<=8;i++){const s=document.createElement("span");s.textContent=fmt(d*i/8);ruler.append(s);}
 document.querySelectorAll(".lane").forEach(l=>l.querySelectorAll(".note,.section,.selection-highlight").forEach(n=>n.remove()));
 for(const sec of project.sections){const el=document.createElement("div");el.className="section";el.textContent=sec.name;el.style.left=(sec.start/d*100)+"%";el.style.width=(Math.max(.2,sec.end-sec.start)/d*100)+"%";$("timeline").append(el);}
 for(const n of project.notes){const lane=document.querySelector('[data-lane="'+n.lane+'"]');if(!lane)continue;const el=document.createElement("div");el.className="note "+n.lane;el.style.left=(n.start/d*100)+"%";el.style.width=(Math.max(.035,n.duration)/d*100)+"%";el.title=n.pitch+" · "+n.start.toFixed(2)+"s";lane.append(el);}
 if(selection){const el=document.createElement("div");el.className="selection-highlight";el.style.left=(selection.start/d*100)+"%";el.style.width=((selection.end-selection.start)/d*100)+"%";$("timeline").append(el);$("selectionLabel").textContent="Selected "+selection.start.toFixed(1)+"–"+selection.end.toFixed(1)+"s · "+(selection.end-selection.start).toFixed(1)+"s";}else $("selectionLabel").textContent="No active selection";
 updatePlaybackControls();
}
function scheduleRender(){if(renderQueued)return;renderQueued=true;requestAnimationFrame(()=>{renderQueued=false;render();});}
function applyIncoming(event){
 if(event.type==="complete"){completeReceived=true;log("Model marked generation complete; waiting for stream verification.");updatePlaybackControls();return;}
 validateEvent(event);
 if(!applyIncoming.didSnapshot){snapshot();applyIncoming.didSnapshot=true;}
 project=applyEvent(project,event);audio.updateProject(project);scheduleRender();scheduleAutosave();
}
applyIncoming.didSnapshot=false;
function resetSnapshotFlag(){applyIncoming.didSnapshot=false;}
async function generate(prompt,options={}){
 if(busy){abortController?.abort();return;}
 const key=$("apiKey").value.trim()||sessionStorage.getItem("ds-key")||localStorage.getItem("cag-deepseek-key")||"";
 if(!key){$("settingsModal").classList.add("open");toast("Add your DeepSeek API key first");return;}
 const model=options.model||$("model").value,baseUrl=options.baseUrl||$("baseUrl").value.trim()||"https://api.deepseek.com";
 const runId=++generationRunId,controller=new AbortController();
 abortController=controller;
 client=new DeepSeekClient({apiKey:key,baseUrl,model});
 chatMessages.push(buildUserMessage(prompt,project,selection));addMessage("You",prompt,"user");const responseNode=addMessage("Agent","");const agentView=createAgentStream(responseNode);let eventCount=0,errors=0;
 completeReceived=false;audio.setStreaming(true);setBusy(true);resetSnapshotFlag();
 activeTask=options.resume?{...(activeTask||{}),prompt:options.originalPrompt||prompt,model,baseUrl,startedAt:activeTask?.startedAt||new Date().toISOString(),status:"running"}:{prompt,model,baseUrl,startedAt:new Date().toISOString(),status:"running"};
 $("resumeTaskBtn").classList.add("hidden");
 saveTask("running");log("Starting "+model+" stream · playback locked");
 try{
  await client.stream(chatMessages,{signal:controller.signal,
   onReasoning(){if(runId===generationRunId)agentView.summary.textContent="Planning the arrangement…";},
   onText(){if(runId===generationRunId)agentView.status.lastElementChild.textContent="Streaming";},
   onNarration(chunk){if(runId!==generationRunId)return;agentView.narrative.textContent+=chunk;agentView.status.lastElementChild.textContent="Streaming";scrollFeedToBottom();},
   onEvent(event){if(runId!==generationRunId)return;try{if(event.type==="narration")return;applyIncoming(event);eventCount++;scheduleTaskSave();updateAgentStream(agentView,event);responseNode.textContent=event.type==="complete"?"Composition structure received. Validating…":"Live composition · "+eventCount+" events applied";if(["project","section","region_replace","complete"].includes(event.type))log("Applied "+event.type+(event.name?" · "+event.name:event.type==="region_replace"?" · "+event.start.toFixed(1)+"–"+event.end.toFixed(1)+"s":""));else if(eventCount%32===0)log(eventCount+" structured events applied…");}catch(err){errors++;log("Rejected event: "+err.message);}},
   onError(err){if(runId!==generationRunId)return;errors++;log(err.message);}
  });
  if(runId!==generationRunId)return;
  if(completeReceived&&errors===0&&project.notes.length>0){setPlaybackReady(true);finishAgentStream(agentView,true);responseNode.textContent="Composition complete. "+eventCount+" events applied. Playback was available throughout generation.";chatMessages.push({role:"assistant",content:"Composition generated. "+eventCount+" structured events."});localStorage.removeItem(TASK_KEY);activeTask=null;$("resumeTaskBtn").classList.add("hidden");log("Generation verified · "+eventCount+" accepted events · playback unlocked");}else{setPlaybackReady(false);finishAgentStream(agentView,false);responseNode.textContent="Generation did not finish cleanly. Playback remains unavailable. "+eventCount+" events received"+(errors?", "+errors+" issue(s)":"")+". The unfinished task has been saved locally for continuation.";if(activeTask){saveTask("incomplete");$("resumeTaskBtn").classList.remove("hidden");}log("Generation incomplete or invalid · checkpoint saved · playback remains locked");}
 }catch(err){
  if(runId!==generationRunId)return;
  if(err.name==="AbortError"){finishAgentStream(agentView,false);responseNode.textContent="Generation paused. Applied events and task context were saved for continuation.";if(activeTask){saveTask("incomplete");$("resumeTaskBtn").classList.remove("hidden");}log("Generation paused · checkpoint saved.");}
  else{finishAgentStream(agentView,false);responseNode.textContent="Generation failed: "+err.message;if(activeTask){saveTask("incomplete");$("resumeTaskBtn").classList.remove("hidden");}log("ERROR: "+err.message);toast("Generation failed · task checkpoint saved");}
 }finally{
  if(runId===generationRunId){audio.setStreaming(false);setBusy(false);if(abortController===controller)abortController=null;applyIncoming.didSnapshot=false;scheduleAutosave();clearTimeout(taskSaveTimer);taskSaveTimer=null;}
 }
}
$("sendBtn").addEventListener("click",()=>{if(busy){abortController?.abort();return;}const text=$("promptInput").value.trim();if(!text)return;$("promptInput").value="";generate(text);});
$("promptInput").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();$("sendBtn").click();}});
window.addEventListener("keydown",e=>{if(e.code!=="Space"||e.repeat||e.target.closest?.("input,textarea,select,button"))return;e.preventDefault();$("playBtn").click();});
$("testAudioBtn").addEventListener("click",async()=>{try{await audio.testTone();toast("Audio output test played");}catch(e){toast("Audio test failed: "+e.message);}});
$("copyDebugBtn").addEventListener("click",async()=>{
 const report={app:"Characterized Audio Generator",capturedAt:new Date().toISOString(),browser:{userAgent:navigator.userAgent,language:navigator.language,platform:navigator.platform,online:navigator.onLine},ui:{playbackReady,busy,completeReceived,playhead,playbackStatus:$("playbackStatus").textContent},audio:audio.getDebugSnapshot(project,playhead),projectSummary:{tempo:project.tempo,sections:project.sections.map(s=>({name:s.name,start:s.start,end:s.end})),automation:project.automation}};
 const text=JSON.stringify(report,null,2);
 try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);else{const field=document.createElement("textarea");field.value=text;field.style.position="fixed";field.style.opacity="0";document.body.append(field);field.select();const ok=document.execCommand("copy");field.remove();if(!ok)throw new Error("Clipboard permission unavailable");}toast("Debug report copied · API key excluded");}
 catch(error){try{const field=document.createElement("textarea");field.value=text;field.style.position="fixed";field.style.opacity="0";document.body.append(field);field.select();document.execCommand("copy");field.remove();toast("Debug report copied");}catch{toast("Could not copy debug report: "+error.message);}}
});

function handlePlaybackTick(t){playhead=Math.min(t,project.duration);$("seek").value=playhead;$("seek").setAttribute("aria-valuetext",fmt(playhead)+" of "+fmt(project.duration));$("timeReadout").textContent=fmt(playhead)+" / "+fmt(project.duration);$("playhead").style.left=(playhead/Math.max(1,project.duration)*100)+"%";if(!audio.playing&&loop&&!busy){playhead=0;startPlayback(0).catch(error=>log("Loop playback could not restart: "+error.message));return;}updatePlaybackControls();}
async function startPlayback(from=playhead){await audio.play(project,from,handlePlaybackTick);updatePlaybackControls();}
$("playBtn").addEventListener("click",async()=>{try{if(audio.playing){playhead=Math.min(audio.pause(),project.duration);render();return;}if(playhead>=project.duration-.02)playhead=0;await startPlayback(playhead);}catch(e){toast(e.message);updatePlaybackControls();}});
$("stopBtn").addEventListener("click",()=>{audio.stop();playhead=0;render();updatePlaybackControls();});
$("seek").addEventListener("pointerdown",()=>{resumeAfterSeek=audio.playing;if(resumeAfterSeek){audio.stop();updatePlaybackControls();}});
$("seek").addEventListener("input",e=>{playhead=Number(e.target.value);render();});
$("seek").addEventListener("change",()=>{if(resumeAfterSeek){resumeAfterSeek=false;startPlayback(playhead).catch(error=>log("Seek playback could not resume: "+error.message));}});
$("loopBtn").addEventListener("click",()=>{loop=!loop;$("loopBtn").textContent=loop?"Loop on":"Loop off";});
$("timeline").addEventListener("pointerdown",e=>{if(!e.shiftKey||e.target.closest(".note,.section"))return;const rect=$("timeline").getBoundingClientRect(),x=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))*project.duration;dragSelection={anchor:x,current:x};$("timeline").setPointerCapture?.(e.pointerId);e.preventDefault();});
$("timeline").addEventListener("pointermove",e=>{if(!dragSelection)return;const rect=$("timeline").getBoundingClientRect(),x=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))*project.duration;dragSelection.current=x;const a=Math.min(dragSelection.anchor,x),b=Math.max(dragSelection.anchor,x);selection=b-a>=.12?{start:a,end:b}:null;render();});
$("timeline").addEventListener("pointerup",e=>{if(!dragSelection)return;const rect=$("timeline").getBoundingClientRect(),x=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))*project.duration;dragSelection.current=x;const a=Math.min(dragSelection.anchor,x),b=Math.max(dragSelection.anchor,x);if(b-a>=.12){selection={start:a,end:b};$("selStart").value=a.toFixed(2);$("selEnd").value=b.toFixed(2);suppressTimelineClick=true;toast("Timeline range selected");}dragSelection=null;render();});
$("timeline").addEventListener("pointercancel",()=>{dragSelection=null;render();});
$("timeline").addEventListener("click",e=>{if(suppressTimelineClick){suppressTimelineClick=false;return;}if(e.target.closest(".note,.section"))return;const rect=$("timeline").getBoundingClientRect(),x=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));const resume=audio.playing;if(resume)audio.stop();playhead=x*project.duration;render();if(resume)startPlayback(playhead).catch(error=>log("Timeline seek could not resume: "+error.message));});
$("selectBtn").addEventListener("click",()=>{const a=Number($("selStart").value),b=Number($("selEnd").value);if(!Number.isFinite(a)||!Number.isFinite(b)||a<0||b<=a||b>project.duration){toast("Enter a valid range inside the project");return;}selection={start:a,end:b};render();});
$("captureBtn").addEventListener("click",()=>{const a=Math.max(0,playhead-2),b=Math.min(project.duration,a+6);selection={start:a,end:b};$("selStart").value=a.toFixed(1);$("selEnd").value=b.toFixed(1);render();toast("Clip range captured");});
$("clearSelectionBtn").addEventListener("click",()=>{selection=null;render();});
$("undoBtn").addEventListener("click",()=>{if(!history.length)return;project=history.pop();render();$("undoBtn").disabled=!history.length;scheduleAutosave();log("Restored previous project snapshot.");});
$("newBtn").addEventListener("click",()=>{
 clearTimeout(autosaveTimer);autosaveTimer=null;
 const hadWork=hasProjectWork();
 if(hadWork&&!saveCurrentToLibrary(true)){log("Could not save the current project. New project was not created.");return;}
 if(!interruptGeneration()){log("Could not checkpoint the unfinished generation. New project was not created.");return;}
 clearTimeout(taskSaveTimer);taskSaveTimer=null;
 audio.stop();generationRunId++;abortController=null;
 history=[];$("undoBtn").disabled=true;resetSnapshotFlag();
 project=createProject();playhead=0;selection=null;dragSelection=null;suppressTimelineClick=false;loop=false;
 $("loopBtn").textContent="Loop off";$("playBtn").textContent="▶ Play";
 $("promptInput").value="";$("selStart").value="0";$("selEnd").value="8";
 chatMessages=[];const feed=$("feed");feed.replaceChildren();
 addMessage("System","Describe the music you want to create. The agent streams structured events into the timeline as they arrive. Include genre, mood, tempo and sound-design details to guide the first draft.");
 $("activity").textContent="New project ready.";
 completeReceived=false;setPlaybackReady(false);setBusy(false);render();
 if(localStorage.getItem(TASK_KEY)){$("resumeTaskBtn").classList.remove("hidden");$("resumeTaskBtn").textContent="Resume unfinished task";}
});
$("exportBtn").addEventListener("click",()=>{const blob=new Blob([exportProject(project)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=(project.name||"audio-project").toLowerCase().replace(/[^a-z0-9]+/g,"-")+".cag.json";a.click();URL.revokeObjectURL(url);toast("Project JSON exported");});
$("importBtn").addEventListener("click",()=>$("importFile").click());
$("libraryBtn").addEventListener("click",()=>{renderLibrary();$("libraryModal").classList.add("open");});
$("closeLibrary").addEventListener("click",()=>$("libraryModal").classList.remove("open"));
$("saveLibraryBtn").addEventListener("click",()=>saveCurrentToLibrary());
$("resumeTaskBtn").addEventListener("click",resumePendingTask);
$("importFile").addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;try{const imported=importProject(await file.text());if(!prepareProjectSwitch()){toast("Could not save the current work before importing.");return;}snapshot();project=imported;playhead=0;selection=null;dragSelection=null;setPlaybackReady(project.notes.length>0);render();scheduleAutosave();toast("Project imported");log("Imported "+file.name);}catch(err){toast("Import failed: "+err.message);}finally{e.target.value="";}});
$("settingsBtn").addEventListener("click",()=>$("settingsModal").classList.add("open"));
$("closeSettings").addEventListener("click",()=>$("settingsModal").classList.remove("open"));
$("saveSettings").addEventListener("click",()=>{const key=$("apiKey").value.trim();if(!key){toast("Enter an API key");return;}if($("rememberKey").checked){localStorage.setItem("cag-deepseek-key",key);sessionStorage.removeItem("ds-key");}else{sessionStorage.setItem("ds-key",key);localStorage.removeItem("cag-deepseek-key");}client=new DeepSeekClient({apiKey:key,baseUrl:$("baseUrl").value.trim(),model:$("model").value});$("settingsModal").classList.remove("open");$("connectionText").textContent="Key configured";$("sendBtn").disabled=false;toast("Settings saved in this browser");if(activeTask)resumePendingTask();});
$("clearKey").addEventListener("click",()=>{sessionStorage.removeItem("ds-key");localStorage.removeItem("cag-deepseek-key");$("apiKey").value="";client=null;$("connectionText").textContent="Not connected";$("sendBtn").disabled=true;toast("Local API key cleared");});
const savedKey=localStorage.getItem("cag-deepseek-key")||sessionStorage.getItem("ds-key");if(savedKey){$("apiKey").value=savedKey;client=new DeepSeekClient({apiKey:savedKey});$("connectionText").textContent="Key configured";$("sendBtn").disabled=false;}
// Keep the workspace fresh on every page load. Previous work is retained as Library autosaves.
try{
 const previous=localStorage.getItem(AUTOSAVE_KEY);
 if(previous){
  const recovered=importProject(previous),items=loadLibrary(),id="autosave:"+recovered.id;
  if(!items.some(x=>x.id===id)){
   const now=new Date().toISOString();
   items.unshift({id,projectId:recovered.id,kind:"autosave",name:(recovered.name||"Untitled session")+" · Autosave",noteCount:recovered.notes.length,createdAt:now,updatedAt:now,data:previous});
   saveLibrary(items);
  }
  localStorage.removeItem(AUTOSAVE_KEY);
 }
}catch(e){log("Legacy autosave migration skipped: "+e.message);}
render();setPlaybackReady(false);
window.addEventListener("beforeunload",()=>{clearTimeout(autosaveTimer);autosaveTimer=null;saveAutosaveNow();if(busy&&activeTask)saveTask("interrupted");});
const pending=showPendingTask();
if(pending){
 $("resumeTaskBtn").classList.remove("hidden");
 $("resumeTaskBtn").textContent="Resume unfinished task";
 log("Recovered an unfinished generation checkpoint. Open its autosaved project from Library, then resume when ready.");
}
log("Workspace ready. New sessions start blank; project changes are autosaved to Library.");
