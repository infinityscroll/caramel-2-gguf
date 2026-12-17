// Self-contained SVG. All model inputs are verified in the pinned worker.
// No URLs are fetched, including when a damaged or absent member is found.
const NaturalVoice = (() => {
 const model = document.getElementById('natural-model');
 const voice = model.getAttribute('data-voice');
 let worker, queue = Promise.resolve();
 function decode(s) {
   return Uint8Array.fromBase64 ? Uint8Array.fromBase64(s) : Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 }
 function call(msg, transfer) {
   return new Promise((ok,fail)=>{
     worker.onmessage=({data:d})=>{
       if(d.type==='ready'||d.type==='audio')ok(d);
       else if(d.type==='error'||d.type==='cancelled')fail(Error(d.message||'Stopped.'));
     };
     worker.onerror=e=>{
       e.preventDefault();
       fail(Error('This browser could not run the model. Open the SVG in a current desktop browser.'));
     };
     worker.postMessage(msg,transfer||[]);
   });
 }
 async function run(text,params) {
   if(!worker){
     const assets=Object.create(null);
     const keys=['runtime.bin','english.bin','dictionary.bin',voice+'.bin'];
     for(const key of keys){
       let encoded='';
       for(const node of model.children)if(node.getAttribute('data-file')===key)encoded+=node.textContent;
       if(!encoded)throw Error('This picture is missing model data.');
       assets[key]=decode(encoded).buffer;
     }
     const source=decode('@WORKER@');
     const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
     try {
       worker=new Worker(url);
       await call({kind:'load',voice,assets},Object.values(assets));
     } finally {
       URL.revokeObjectURL(url);
     }
   }
   const ratio=2**(params.pitch/12);
   const rate=Math.min(1.5,Math.max(.65,params.rate/ratio));
   const {pcm:src,words,sampleRate}=await call({kind:'speak',text,voice,rate});
   const pcm=new Int16Array(Math.floor(src.length/ratio));
   for(let k=0;k<pcm.length;k++){
     const pos=k*ratio,i=Math.floor(pos),mix=pos-i;
     const x=src[i]+mix*((src[i+1]??src[i])-src[i]);
     pcm[k]=Math.round(Math.min(1,Math.max(-1,x))*32767);
   }
   return {pcm,sampleRate,words:words.map(({word,start,end})=>({word,start:start/ratio,end:end/ratio}))};
 }
 return {speak(text,params){
   const job=queue.then(()=>run(text,params));
   queue=job.then(()=>{},()=>{worker?.terminate();worker=undefined;});
   return job;
 }};
})();
