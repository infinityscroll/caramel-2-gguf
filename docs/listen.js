'use strict';

const el = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const audio = el('audio');
const trial = el('trial');
const titleCase = s => s[0].toUpperCase() + s.slice(1);
const clock = sec => '0:' + String(Math.round(sec)).padStart(2,'0');
const pairs = {
  captain: ['Good evening, this is your captain speaking. We’ve just reached cruising altitude.',
            'We will be landing in San Francisco in about ten minutes.'],
  preset: ['It was almost dark when we made it back to the house. The lights were still on upstairs.',
           'Would you like the directions on your phone?']
};
const tapeColours = {
  captain:['#faca64','#f98a33','#fc5524','#ae2b1b'],
  ada:['#ffcc99','#f88d7a','#cb4854','#822b48'],
  emil:['#bcd8c9','#73a99e','#337d80','#1d4b52'],
  sage:['#d7cde7','#b29cd4','#8763bb','#543b77']
};

let current = 'captain', part = 0, stopAfterA = false, raf, peaks = [];
function icon(button, playing) {
  button.querySelector('use').setAttribute('href',playing ? '#pause':'#play');
}
function press(selector, key, value) {
  for(const node of all(selector)) node.setAttribute('aria-pressed',String(node.dataset[key] === value));
}
function caption(next) {
  part = next;
  const quotes = current === 'captain' ? pairs.captain : pairs.preset;
  el('caption').textContent = '“' + quotes[part] + '”';
  for(const button of all('[data-part]')) {
    button.classList.toggle('active',String(part) === button.dataset.part);
  }
}
function draw() {
  const tape = window.tapes[current], pos = audio.currentTime;
  const next = pos >= tape.start ? 1 : 0;
  if(part !== next) caption(next);
  el('timer').textContent = clock(pos) + ' / ' + clock(tape.duration);
  el('scrub').value = String(pos);
  el('scrub').setAttribute('aria-valuetext',pos.toFixed(1)+' of '+tape.duration.toFixed(1)+' seconds');
  const index = pos / tape.duration * peaks.length;
  for(let i=0;i<peaks.length;i++) peaks[i].classList.toggle('past', i < index);
}
function animate() {
  if(stopAfterA && audio.currentTime >= window.tapes[current].a) {
    audio.pause();
    stopAfterA = false;
    audio.currentTime = window.tapes[current].a;
  }
  draw();
  if(!audio.paused) raf = requestAnimationFrame(animate);
}
function controls(){
  const running = !audio.paused;
  el('deck').classList.toggle('playing',running);
  for(const button of [el('hear'),el('toggle')]) icon(button,running);
  const action = running ? 'Pause' : (audio.ended || audio.currentTime >= window.tapes[current].duration-.02 ? 'Replay' : 'Play');
  el('hear').querySelector('span').textContent = action + ' comparison';
  el('toggle').setAttribute('aria-label',action + ' comparison');
  el('tape').setAttribute('aria-label',action + ' the ' + titleCase(current) + ' comparison');
  cancelAnimationFrame(raf);
  if(running) animate();
  else draw();
}
function selectTape(name) {
  current = name;
  stopAfterA = false;
  const data = window.tapes[name];
  audio.pause();
  trial.pause();
  el('deck').classList.toggle('captain',name === 'captain');
  audio.src = name === 'captain' ? 'audio/captain-html.wav' : 'audio/'+name+'-both.wav';
  el('writing').textContent = titleCase(name);
  tapeColours[name].forEach((c,i)=>el('deck').style.setProperty('--c'+(i+1),c));
  el('scrub').max = String(data.duration);
  press('[data-voice]','voice',name);
  for(const button of all('[data-part]')) {
    const dur = button.dataset.part === '0' ? data.a : data.duration-data.start;
    button.querySelector('span').textContent = dur.toFixed(2) + ' s';
  }
  peaks = data.wave.map(h=>{
    const bar = document.createElement('i');
    bar.style.setProperty('--h', h+'%');
    return bar;
  });
  el('wave').replaceChildren(...peaks);
  caption(0);
  controls();
}
async function playTape(which = -1) {
  trial.pause();
  stopAfterA = which === 0;
  const data = window.tapes[current];
  if(which >= 0) audio.currentTime = which ? data.start : 0;
  else if(audio.ended || audio.currentTime > data.duration-.02) audio.currentTime = 0;
  try{ await audio.play() }
  catch(error){
    if(error.name !== 'AbortError') el('caption').textContent = 'Audio could not load. Try again or download the WAV from GitHub.';
  }
}
for (const name of ['hear','toggle','tape']){
  el(name).addEventListener('click',()=>audio.paused ? playTape() : audio.pause());
}
for(const button of all('[data-voice]')) button.addEventListener('click',()=>{
  if(current === button.dataset.voice) return;
  const playing = !audio.paused;
  selectTape(button.dataset.voice);
  if(playing) playTape();
});
for(const button of all('[data-part]')) button.addEventListener('click',()=>playTape(Number(button.dataset.part)));
el('scrub').addEventListener('input',e=>{
  stopAfterA = false;
  audio.currentTime = Number(e.target.value);
  draw();
});
for(const name of ['play','pause','ended']) audio.addEventListener(name,controls);
audio.addEventListener('timeupdate',()=>{
  if(stopAfterA && audio.currentTime >= window.tapes[current].a) {
    stopAfterA = false;
    audio.pause();
    audio.currentTime = window.tapes[current].a;
  }
  draw();
});
selectTape('captain');

const base = 'https://raw.githubusercontent.com/infinityscroll/caramel-2-gguf/v0.1.0/';
const commands = {
  studio:['uv run '+base+'caramel.py --studio', el('hint').innerHTML],
  wav:['uv run '+base+'caramel.py --voice sage "Would you like the directions on your phone?" -o directions.wav',
       'Use <a href="https://docs.astral.sh/uv/">uv</a> to write directions.wav locally. Change the quoted text or select ada, emil or sage.'],
  bake:['uv run '+base+'bake.py --voice pilot=pilot.wav --slim -o mine',
        'Run with <a href="https://docs.astral.sh/uv/">uv</a> and 2–12 seconds of authorized speech in pilot.wav. This writes a private pair in a new folder called mine. <a href="https://github.com/infinityscroll/caramel-2-gguf#put-your-own-voice-inside-the-model">Run your new voice</a>.'],
  cpp:['llama-tts -mu https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/caramel-2-Q4_0.gguf -mmu https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/mmproj-caramel-2-Q4_0.gguf --tts-voice ada -p "The train leaves in ten minutes." --seed 42 -o hello.wav',
       'With <a href="https://github.com/ggml-org/llama.cpp/releases/tag/b13414">llama.cpp b13414</a> on PATH, this downloads 957 MB and writes hello.wav. Add <code>--offline</code> on later runs. <a href="https://github.com/infinityscroll/caramel-2-gguf#already-have-llamacpp">Manual download and hash checks</a>.']
};
let copyReset;
function setCopyLabel(label){
  el('copy').querySelector('span').textContent = label;
  el('copy').querySelector('use').setAttribute('href',label==='Copied' ? '#check':'#copyIcon');
}
for(const button of all('[data-run]')) button.addEventListener('click',()=>{
  press('[data-run]','run',button.dataset.run);
  const [value, hint] = commands[button.dataset.run];
  el('command').textContent = value;
  el('hint').innerHTML = hint;
  setCopyLabel('Copy');
});
el('copy').addEventListener('click',async ()=>{
  clearTimeout(copyReset);
  try {
    await navigator.clipboard.writeText(el('command').textContent);
    setCopyLabel('Copied');
  } catch {
    const selection = getSelection(), range = document.createRange();
    range.selectNodeContents(el('command'));
    selection.removeAllRanges();
    selection.addRange(range);
    setCopyLabel('Selected');
  }
  copyReset = setTimeout(()=>setCopyLabel('Copy'),2200);
});

const modes = {
  'html-fast':['HTML · Fast','WebGPU'],
  'html-detail':['HTML · 10 steps','WebGPU'],
  reference:['Live WAV','10 steps'],
  baked:['Compiled','10 steps'],
  fast:['Fast','5 steps'],
  personal:['Personal ZIP','One voice'],
  'rows-only':['Control','No correction']
};
const samples = window.caramelSamples;
const lines = Object.keys(samples).filter(key=>key.endsWith('-ada')).map(key=>key.slice(0,2)).sort();
let speaker = 'ada', activeMode;
const key = ()=>el('line').value + '-' + speaker;
for(const id of lines) el('line').add(new Option(id+' · '+samples[id+'-ada'].text,id));
el('line').value = '02';
function updateTrial(){
  for(const button of all('.take')){
    const selected = button.dataset.mode === activeMode;
    const playing = selected && !trial.paused;
    button.classList.toggle('on',playing);
    button.classList.toggle('selected',selected);
    button.setAttribute('aria-label',(playing?'Pause ':'Play ')+modes[button.dataset.mode].join(', '));
    icon(button,playing);
  }
}
async function playTrial(mode){
  audio.pause();
  if(mode === activeMode && !trial.paused){ trial.pause();return }
  if(mode !== activeMode) trial.src = 'samples/'+mode+'/'+key()+'.mp3';
  activeMode = mode;
  const record = samples[key()][mode];
  el('readback').textContent = 'Whisper heard “'+record.heard+'” · Closest voice was '+titleCase(record.closest)+'.';
  try{ await trial.play() }
  catch(e){ if(e.name!=='AbortError') el('readback').textContent='This clip could not play. Try again or use the WAV download.' }
}
for(const name of ['play','pause','ended']) trial.addEventListener(name,updateTrial);
function refresh(){
  trial.pause();
  trial.removeAttribute('src');
  trial.load();
  activeMode = null;
  const row = samples[key()];
  press('[data-bench]','bench',speaker);
  el('readback').textContent = 'Play a take to see its automatic transcript.';
  el('counter').textContent = 'Line ' + el('line').value + ' / ' + lines.length;
  el('prompt').textContent = '“'+row.text+'”';
  el('takes').replaceChildren();
  for(const [id,[label,steps]] of Object.entries(modes)){
    const info = row[id];
    const time = id==='personal'||id==='rows-only' ? '—' : info.first+' ms';
    const button = document.createElement('button');
    button.className = 'take cols';
    button.dataset.mode = id;
    button.innerHTML = '<span><span class="disc"><svg><use href="#play"/></svg></span><span>'+
      label+' <small>'+steps+'</small></span></span><span>'+time+'</span><span>'+
      info.duration.toFixed(2)+' s</span><span>'+info.edits+'</span>';
    button.addEventListener('click',()=>playTrial(id));
    el('takes').append(button);
  }
  updateTrial();
}
function jump(by){
  el('line').selectedIndex = (el('line').selectedIndex + by + lines.length) % lines.length;
  refresh();
}
el('line').addEventListener('change',refresh);
el('back').addEventListener('click',()=>jump(-1));
el('ahead').addEventListener('click',()=>jump(1));
for(const button of all('[data-bench]'))button.addEventListener('click',()=>{speaker=button.dataset.bench;refresh()});
el('miss').addEventListener('click',()=>{
  el('line').value = '04'; speaker='ada'; refresh();playTrial('baked');
  el('prompt').scrollIntoView({block:'center'});
});
refresh();

document.addEventListener('play',event=>{
  for(const player of all('audio,video')){
    if(player !== event.target && !player.paused) player.pause();
  }
},true);
