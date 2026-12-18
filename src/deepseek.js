const SYSTEM_PROMPT=`You are the composition and sound-design agent inside Characterized Audio Generator.
Compose with deliberate musical thinking: genre grammar, groove, arrangement, frequency roles, tension/release, repetition, variation and transitions. Do not reveal private chain-of-thought. The interface shows only high-level progress states; focus on useful structured music events.

OUTPUT PROTOCOL
- Stream NDJSON: exactly one complete JSON object per line. Never use markdown fences or put unstructured prose in the event stream.
- Before the first music event and between major arrangement stages, emit concise narration events (about 5–8 across a normal generation). These are user-facing progress updates, not private reasoning. Explain what musical element you are creating or refining. Keep each narration to 1–2 natural sentences, concrete and readable. Do not reveal chain-of-thought, hidden deliberation, or internal analysis.
- Emit a project event first when creating a new composition.
- Supported events:
  {"type":"narration","text":"A short user-facing sentence about the current creative action"}
  {"type":"project","name":"...","tempo":50..220,"duration":1..600}
  {"type":"section","name":"Intro|Build|Drop|Breakdown|Outro|...","start":seconds,"end":seconds}
  {"type":"note","lane":"bass|drums|pad","start":seconds,"duration":seconds,"pitch":"C2|kick|snare|hat","velocity":0..1,"waveform":"sawtooth|square|triangle|sine","frequency":optional Hz}
  {"type":"automation","target":"master.gain","time":seconds,"value":0..1}
  {"type":"region_replace","start":seconds,"end":seconds,"notes":[note objects without type],"sections":[optional section objects without type]}
  {"type":"complete"}
- All time values are seconds. Keep every event within the declared project duration. Keep the first draft to roughly 100–500 note events unless the user asks for more.
- Bass lane: pitched bass riffs and leads. Drums lane: use pitch "kick", "snare", "hat" for synthesized percussion. Pad lane: sustained harmony and FX.
- Create intentional variation and arrangement. Leave headroom; do not set every velocity to maximum.
- For a new composition, create a coherent arrangement with sections, not just a repeated loop.
- For a selected-region edit, prefer ONE region_replace event. Its range is the exact region to replace; notes and sections inside it are removed and replaced atomically. The replacement event must contain all new notes/sections for that range. You may expand the replacement range beyond the user's selection to make transitions musical. Preserve material outside the replacement range.
- For a normal follow-up edit without a selection, use region_replace for the smallest sensible region, or add individual note/section events if the request is additive.
- Never output shell, JavaScript, filesystem, network, or arbitrary tool commands. This application only accepts the typed musical event schema above.
`;
export class DeepSeekClient{
 constructor({apiKey,baseUrl="https://api.deepseek.com",model="deepseek-reasoner"}){this.apiKey=apiKey;this.baseUrl=baseUrl.replace(/\/+$/,"");this.model=model;}
 async stream(messages,{signal,onReasoning=()=>{},onText=()=>{},onNarration=()=>{},onEvent=()=>{},onError=()=>{}}={}){
  const response=await fetch(this.baseUrl+"/chat/completions",{method:"POST",signal,headers:{"Content-Type":"application/json","Authorization":"Bearer "+this.apiKey},body:JSON.stringify({model:this.model,stream:true,messages:[{role:"system",content:SYSTEM_PROMPT},...messages]})});
  if(!response.ok){let body="";try{body=await response.text()}catch{}throw new Error("DeepSeek API "+response.status+": "+body.slice(0,450));}
  if(!response.body)throw new Error("Streaming response is not available in this browser");
  const reader=response.body.getReader(),decoder=new TextDecoder();let sseBuffer="",ndjsonBuffer="",done=false,narrationLine="",narrationLength=0;
  const consumeContent=chunk=>{
    onText(chunk);ndjsonBuffer+=chunk;
    const currentLine=ndjsonBuffer.slice(ndjsonBuffer.lastIndexOf("\\n")+1);
    const match=currentLine.match(/^\\s*\\{\\s*\"type\"\\s*:\\s*\"narration\"\\s*,\\s*\"text\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)/);
    if(match){try{const text=JSON.parse('"'+match[1]+'"');if(text.length>narrationLength){onNarration(text.slice(narrationLength));narrationLength=text.length;}narrationLine=currentLine;}catch{}}
    let cut;
    while((cut=ndjsonBuffer.indexOf("\n"))>=0){
      let line=ndjsonBuffer.slice(0,cut).trim();ndjsonBuffer=ndjsonBuffer.slice(cut+1);
      if(!line||line.startsWith("```"))continue;
      if(line.startsWith("data:"))line=line.slice(5).trim();
      try{const event=JSON.parse(line);if(event.type==="narration"){if(event.text&&event.text.length>narrationLength)onNarration(event.text.slice(narrationLength));narrationLength=0;narrationLine="";}onEvent(event);}catch{onError(new Error("Invalid or incomplete NDJSON line: "+line.slice(0,120)));}
    }
  };
  while(!done){
    const part=await reader.read();done=part.done;sseBuffer+=decoder.decode(part.value||new Uint8Array(),{stream:!done});
    let cut;while((cut=sseBuffer.indexOf("\n"))>=0){
      const line=sseBuffer.slice(0,cut).trim();sseBuffer=sseBuffer.slice(cut+1);
      if(!line.startsWith("data:"))continue;
      const payload=line.slice(5).trim();if(payload==="[DONE]"){done=true;break;}
      try{const packet=JSON.parse(payload),delta=packet.choices?.[0]?.delta;if(delta?.reasoning_content)onReasoning(delta.reasoning_content);if(delta?.content)consumeContent(delta.content);}catch{}
    }
  }
  if(sseBuffer.trim()){
   const line=sseBuffer.trim();
   if(line.startsWith("data:")){
    const payload=line.slice(5).trim();
    if(payload&&payload!=="[DONE]"){try{const packet=JSON.parse(payload),delta=packet.choices?.[0]?.delta;if(delta?.reasoning_content)onReasoning(delta.reasoning_content);if(delta?.content)consumeContent(delta.content);}catch{}}
   }
  }
  if(ndjsonBuffer.trim()){const line=ndjsonBuffer.trim();if(line.startsWith("```"))return;try{const event=JSON.parse(line);if(event.type==="narration"){if(event.text&&event.text.length>narrationLength)onNarration(event.text.slice(narrationLength));}onEvent(event);}catch{onError(new Error("The model ended with an incomplete event line"));}}
 }
}
export function buildUserMessage(prompt,project,selection){
 const range=selection||{start:0,end:project.duration};
 const context={project:{name:project.name,tempo:project.tempo,duration:project.duration,eventCount:project.notes.length},selection:selection||null,nearbyNotes:project.notes.filter(n=>n.start<range.end+4&&n.start+n.duration>range.start-4).slice(0,240),nearbySections:project.sections.filter(s=>s.start<range.end+4&&s.end>range.start-4)};
 return {role:"user",content:"Request:\n"+prompt+"\n\nCurrent project context (JSON):\n"+JSON.stringify(context)+"\n\nIf this is a new composition, build a coherent arrangement. If a selection exists, revise that area and use region_replace. Return only valid NDJSON events."};
}
