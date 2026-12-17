;(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const html = tag => document.createElementNS("http://www.w3.org/1999/xhtml",tag);
  const root = document.documentElement;
  const blank = new XMLSerializer().serializeToString(root);
  const engine = @ENGINE@;
  const line = $("line"), read = $("read");
  const idleMouth = $("mouth").getAttribute("d");
  const playIcon = $("playIcon").getAttribute("d");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const status = msg => $("status").textContent = msg;
  const options = () => ({rate: +$("speed").value/100, pitch: +$("pitch").value});
  let ctx, source, ticks, busy=false, job=0, cached, key;
  const move = (id,x,y,k=1) => $(id).setAttribute("transform","translate("+x+" "+y+") scale("+k+")");

  function layout() {
    const narrow = innerWidth < 700 || innerWidth / innerHeight < 1.05;
    const w = narrow ? 534 : 1120, h = narrow ? 994 : 690;
    root.setAttribute("viewBox","0 0 "+w+" "+h);
    root.style.height = Math.max(innerHeight, narrow ? innerWidth*h/w : Math.min(innerWidth,920)*h/w) + "px";
    move("header",narrow?29:55,narrow?25:36);
    move("flag",narrow?476:1010,21);
    move("bottom",narrow?29:55,narrow?928:623);
    move("editor",narrow?30:592,narrow?451:152);
    move("turntable",narrow?98:53,narrow?116:150,narrow?.72:1);
    $("rule").setAttribute("d","M1 54H"+(narrow?476:1010));
    $("bottomline").setAttribute("d","M0 0H"+(narrow?476:1010));
    $("mark").setAttribute("x",narrow?476:1010);
    fit();
  }
  function fit() {
    for (let size=60;size>=24;size-=2) {
      $("page").style.fontSize = size + "px";
      if (line.scrollHeight<=line.clientHeight+1) break;
    }
  }
  function update() {
    stop();
    const {rate,pitch}=options();
    $("count").textContent = line.value.length + " / 240";
    $("velocity").textContent = Number(rate.toFixed(2)) + "×";
    $("tone").textContent = (pitch>0?"+":"")+pitch;
    $("speed").setAttribute("aria-valuetext",rate+" times");
    $("pitch").setAttribute("aria-valuetext",pitch+" semitones");
    $("needle").setAttribute("transform","rotate("+(rate-1)*270+")");
    fit();
    status("Press Play to listen");
  }

  function render() {
    const params=options(), id=JSON.stringify([line.value,params]);
    if (id!==key) {
      cached=engine.speak(line.value,params);
      key=id;
      if (cached?.then) cached.catch(()=>{ if(key===id)key=null; });
    }
    return cached;
  }

  function stop() {
    if (!busy) return;
    busy=false; job++;
    if (source) {
      source.onended=null;
      source.stop();
      source.disconnect();
      source=null;
    }
    cancelAnimationFrame(ticks);
    $("mouth").setAttribute("d",idleMouth);
    $("mouth").setAttribute("fill","none");
    root.classList.remove("on");
    $("playText").textContent="Play";
    $("playIcon").setAttribute("d",playIcon);
    read.replaceChildren();
    status("Ready to play");
  }

  function follow(u) {
    const spans = [];
    let prev=0, current=-1;
    const tokens=line.value.matchAll(/[A-Za-z]+(?:['’‘][A-Za-z]+)*|[0-9]+(?:\.[0-9]+)?/g);
    for (const m of tokens) {
      const el=html("span");
      el.textContent=m[0];
      read.append(line.value.slice(prev,m.index),el);
      spans.push(el);
      prev=m.index+m[0].length;
    }
    read.append(line.value.slice(prev));
    const start=ctx.currentTime;
    function tick() {
      const t=ctx.currentTime-start;
      const i=u.words.findIndex(w=>t>=w.start && t<=w.end);
      if (i!==current) {
        spans[current]?.classList.remove("lit");
        current=i;
        const word=spans[i];
        if (word) {
          word.classList.add("lit");
          read.scrollTop=Math.max(0,word.offsetTop-read.clientHeight*.4);
        }
      }
      if (!still.matches) {
        let sum=0;
        const a=Math.floor(t*u.sampleRate);
        for(let n=a;n<Math.min(a+480,u.pcm.length);n+=4) sum+=Math.abs(u.pcm[n]);
        const x=Math.min(1,sum/420000);
        $("mouth").setAttribute("fill","#272019");
        $("mouth").setAttribute("d","M-21 14Q0 "+(38+x*14)+" 21 14 Q0 "+(38-x*30)+" -21 14");
      }
      ticks=requestAnimationFrame(tick);
    }
    tick();
  }

  async function toggle() {
    if (busy) return stop();
    const ticket=++job;
    busy=true;
    try {
      if (!window.AudioContext) throw Error("No Web Audio. Try saving a WAV.");
      ctx ??= new AudioContext();
      status("Making speech…");
      await ctx.resume();
      if (ticket!==job) return;
      const u=await render();
      if (ticket!==job) return;
      const buf=ctx.createBuffer(1,u.pcm.length,u.sampleRate);
      const out=buf.getChannelData(0);
      for(let i=0;i<u.pcm.length;i++) out[i]=u.pcm[i]/32768;
      source=ctx.createBufferSource();
      source.buffer=buf;
      source.connect(ctx.destination);
      source.onended=()=>{if(ticket===job) stop()};
      source.start();
      root.classList.add("on");
      $("playText").textContent="Stop";
      $("playIcon").setAttribute("d","M4 4H20V20H4Z");
      status("Playing · "+buf.duration.toFixed(1)+" s");
      follow(u);
    } catch(e) {
      if(ticket===job) { stop(); status(e.message); }
    }
  }

  function wav({sampleRate,pcm}) {
    const bytes=new Uint8Array(44+2*pcm.length);
    const v=new DataView(bytes.buffer);
    const n=(off,x)=>v.setUint32(off,x,true);
    const s=(off,x)=>v.setInt16(off,x,true);
    bytes.set([82,73,70,70]);
    n(4,bytes.length-8); bytes.set([87,65,86,69,102,109,116,32],8);
    n(16,16); s(20,1); s(22,1); n(24,sampleRate); n(28,sampleRate*2); s(32,2); s(34,16);
    bytes.set([100,97,116,97],36); n(40,bytes.length-44);
    for(let i=0;i<pcm.length;i++) s(44+i*2,pcm[i]);
    return bytes;
  }

  async function save(svg) {
    try {
      const data=svg ? prefillSVG(blank,line.value,options()) : wav(await render());
      const a=html("a");
      const blob=new Blob([data],{type:svg?"image/svg+xml;charset=utf-8":"audio/wav"});
      a.download=svg?"My-@BRAND@.svg":"@BRAND@.wav";
      a.href=URL.createObjectURL(blob);
      $("ui").append(a);
      a.click();
      a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      status(svg?"SVG includes your text and voice.":"WAV ready · 24 kHz");
    } catch(e) { status(e.message); }
  }

  const examples=[
    "I live inside a picture. Pull the plug and I can still talk.",
    "The moon called. She wants her records back.",
    "Send this image to a friend and let them change my words.",
    "I’m a picture.\nI can talk."
  ];
  let example=0;
  $("roll").onclick=()=>{ line.value=examples[example++%examples.length]; update(); };
  $("wav").onclick=()=>save(false);
  $("save").onclick=()=>save(true);
  $("play").onclick=toggle;
  $("turntable").style.cursor="pointer";
  $("turntable").onclick=toggle;
  for (const id of ["line","speed","pitch"]) $(id).oninput=update;
  line.onpointerdown=stop;
  line.onkeydown=e=>{
    if(e.key==="Enter" && (e.metaKey || e.ctrlKey)) {e.preventDefault(); toggle()}
    else stop();
  };
  addEventListener("keydown",e=>{if(e.key==="Escape") stop()});
  addEventListener("resize",layout);
  $("passive").setAttribute("display","none");
  $("editor").removeAttribute("display");
  layout();
  update();
  document.fonts.ready.then(fit);
})();
