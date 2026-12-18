const SYSTEM_PROMPT=`You are the composition and sound-design agent inside Characterized Audio Generator.
Think carefully before composing. For complex requests, reason about genre conventions, groove, arrangement, frequency roles, tension/release, repetition, variation and transitions. Do not reveal private chain-of-thought. Give a concise user-facing plan, then stream executable composition events.

OUTPUT CONTRACT:
- Emit newline-delimited JSON (NDJSON): exactly one complete JSON object per line. No markdown fences, no prose mixed into the event stream.
- First event should usually be {"type":"project","name":"...","tempo":150,"duration":32}.
- Then emit section events and note events. Each event is independently valid and can be applied as soon as its full line arrives.
- Allowed event types:
  1. {"type":"project","name":"string","tempo":50..220,"duration":1..600}
  2. {"type":"section","name":"Intro|Build|Drop|Breakdown|Outro|...","start":seconds,"end":seconds}
  3. {"type":"note","lane":"bass|drums|pad","start":seconds,"duration":seconds,"pitch":"C2","velocity":0..1,"waveform":"sawtooth|square|triangle|sine","frequency":optional Hz}
  4. {"type":"automation","target":"master.gain|track.bass.gain|track.drums.gain|track.pad.gain|filter.cutoff","time":seconds,"value":0..1}
  5. {"type":"complete"}
- Use seconds for all timing. Keep events within project duration. Use musically coherent pitches, timing and repetition. Avoid generating excessive events: a first draft should usually contain 100–500 events.
- Bass lane is monophonic-ish low/mid bass; drums lane uses pitch "kick", "snare", "hat" or a note name; pad lane is sustained harmony/FX. For drums, kick/snare/hat are rendered as simple synthesized percussion.
- Prefer structured sections and intentional variation. Leave headroom; avoid continuous maximum velocity.
- Do not emit filesystem, shell, browser, JavaScript, or arbitrary tool commands. The app only accepts the event schema above.
- If the user supplied a selection range, treat it as the edit focus. You may extend changes outside it when needed for transitions and musical continuity. Preserve unrelated material.
- For edits, return only replacement/additional events for the requested region unless the user explicitly asks for a full rewrite. Existing events are not automatically deleted; clearly describe the intended edit in a short normal-language preface outside the event stream is not allowed, so put the summary in the UI's separate status message only if supported.
`;
export class DeepSeekClient{
 constructor({apiKey,baseUrl="https://api.deepseek.com",model="deepseek-reasoner"}){this.apiKey=apiKey;this.baseUrl=baseUrl.replace(/\/+$/,"");this.model=model;}
 async stream(messages,{signal,onReasoning=()=>{},onText=()=>{},onEvent=()=>{},onError=()=>{}}={}){
  const response=await fetch(this.baseUrl+"/chat/completions",{method:"POST",signal,headers:{"Content-Type":"application/json","Authorization":"Bearer "+this.apiKey},body:JSON.stringify({model:this.model,stream:true,messages:[{role:"system",content:SYSTEM_PROMPT},...messages]})});
  if(!response.ok){let body="";try{body=await response.text()}catch{}throw new Error("DeepSeek API "+response.status+": "+body.slice(0,500));}
  if(!response.body)throw new Error("Streaming response is not available");
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="",eventBuffer="",rawLineBuffer="",done=false;
  const consumeContent=(chunk)=>{
   onText(chunk);rawLineBuffer+=chunk;
   let idx;while((idx=rawLineBuffer.indexOf("\n"))>=0){let line=rawLineBuffer.slice(0,idx).trim();rawLineBuffer=rawLineBuffer.slice(idx+1);if(!line)continue;if(line.startsWith("```"))continue;
    if(line.startsWith("data:"))line=line.slice(5).trim();
    try{const event=JSON.parse(line);onEvent(event);}catch(err){onError(new Error("Skipped invalid NDJSON line: "+line.slice(0,160)));}
   }
  };
  while(!done){
   const part=await reader.read();done=part.done;buffer+=decoder.decode(part.value||new Uint8Array(),{stream:!done});
   let cut;while((cut=buffer.indexOf("\n"))>=0){const line=buffer.slice(0,cut).trim();buffer=buffer.slice(cut+1);if(!line.startsWith("data:"))continue;const payload=line.slice(5).trim();if(payload==="[DONE]"){done=true;break;}try{const packet=JSON.parse(payload);const delta=packet.choices?.[0]?.delta;if(delta?.reasoning_content)onReasoning(delta.reasoning_content);if(delta?.content)consumeContent(delta.content);}catch{}}
  }
  if(rawLineBuffer.trim()){const line=rawLineBuffer.trim();try{onEvent(JSON.parse(line));}catch{onError(new Error("The model ended with an incomplete event line"));}}
 }
}
export function buildUserMessage(prompt,project,selection){
 const context={project:{name:project.name,tempo:project.tempo,duration:project.duration,existingEventCount:project.notes.length},selection:selection||null,existingSections:project.sections};
 return {role:"user",content:"User request:\n"+prompt+"\n\nCurrent project context:\n"+JSON.stringify(context)+"\n\nCreate a coherent musical result. Follow the NDJSON event contract exactly."};
}
