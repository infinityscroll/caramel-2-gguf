"use strict";(()=>{var ie=class u{device;subgroups;timestamps;info;pipelines=new Map;owned=new Set;keepAlive;constructor(r,e,t,n,a){this.keepAlive=a,this.device=r,this.info=e,this.subgroups=t,this.timestamps=n}static async create(r,e={}){let t=await r.requestAdapter({powerPreference:"high-performance"});if(!t)throw new Error("WebGPU is available but no GPU adapter was found.");let n=t.info,i=(e.subgroups??!0)&&t.features.has("subgroups")&&n.subgroupMinSize===32&&n.subgroupMaxSize===32,o=!!e.timestamps&&t.features.has("timestamp-query"),c=[];i&&c.push("subgroups"),o&&c.push("timestamp-query");let s=t.limits,d=await t.requestDevice({requiredFeatures:c,requiredLimits:{maxBufferSize:s.maxBufferSize,maxStorageBufferBindingSize:s.maxStorageBufferBindingSize,maxComputeWorkgroupStorageSize:s.maxComputeWorkgroupStorageSize,maxStorageBuffersPerShaderStage:s.maxStorageBuffersPerShaderStage,maxComputeInvocationsPerWorkgroup:Math.min(1024,s.maxComputeInvocationsPerWorkgroup),maxComputeWorkgroupSizeX:Math.min(1024,s.maxComputeWorkgroupSizeX)}});return d.lost.then(f=>{f.reason!=="destroyed"&&console.error("WebGPU device lost:",f.message)}),new u(d,n,i,o,[r,t])}pipeline(r,e="kernel"){let t=this.pipelines.get(r);if(!t){let n=this.device.createShaderModule({code:r,label:e});t=this.device.createComputePipeline({layout:"auto",compute:{module:n,entryPoint:"main"},label:e}),this.pipelines.set(r,t)}return t}buffer(r,e="buf",t=0){let n=Math.max(16,Math.ceil(r/16)*16),a=this.device.createBuffer({size:n,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST|t,label:e});return this.owned.add(a),a}release(r){this.owned.delete(r),r.destroy()}f32(r,e="f32"){return this.buffer(r*4,e)}upload(r,e="upload"){let t=this.buffer(r.byteLength,e);return this.write(t,0,r),t}write(r,e,t){let n=new Uint8Array(t.buffer,t.byteOffset,t.byteLength);if(n.byteLength%4!==0){let a=new Uint8Array(Math.ceil(n.byteLength/4)*4);a.set(n),n=a}this.device.queue.writeBuffer(r,e,n)}async read(r,e=r.size,t=0){let n=this.device.createBuffer({size:Math.ceil(e/4)*4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}),a=!1;try{let i=this.device.createCommandEncoder();return i.copyBufferToBuffer(r,t,n,0,n.size),this.device.queue.submit([i.finish()]),await n.mapAsync(GPUMapMode.READ),a=!0,n.getMappedRange().slice(0,e)}finally{a&&n.unmap(),n.destroy()}}async readF32(r,e,t=0){return new Float32Array(await this.read(r,e*4,t*4))}bind(r,e,t=""){return this.device.createBindGroup({layout:r.getBindGroupLayout(0),entries:e.map((n,a)=>({binding:a,resource:"buffer"in n?n:{buffer:n}})),label:t})}destroy(){for(let r of this.owned)r.destroy();this.owned.clear(),this.device.destroy()}},O=class u{gpu;chunks=[];static CHUNK=256*1024;constructor(r){this.gpu=r}alloc(r){let e=new ArrayBuffer(Math.max(16,Math.ceil(r.length*4/16)*16)),t=new Uint32Array(e),n=new Float32Array(e);r.forEach((o,c)=>{typeof o=="number"?t[c]=o>>>0:n[c]=o.f});let a=this.chunks[this.chunks.length-1];(!a||a.used+256>u.CHUNK)&&(a={buf:this.gpu.device.createBuffer({size:u.CHUNK,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,label:"uniform-arena"}),used:0},this.chunks.push(a));let i=a.used;return a.used+=256,this.gpu.device.queue.writeBuffer(a.buf,i,e),{buffer:a.buf,offset:i,size:e.byteLength}}destroy(){for(let r of this.chunks)r.buf.destroy();this.chunks=[]}},F=class{ops=[];push(r){this.ops.push(r)}append(r){for(let e of r.ops)this.ops.push(e)}encode(r){let e=null;for(let t of this.ops)t.pipeline!==e&&(r.setPipeline(t.pipeline),e=t.pipeline),r.setBindGroup(0,t.bindGroup),r.dispatchWorkgroups(t.grid[0],t.grid[1],t.grid[2])}async run(r){let e=r.device.createCommandEncoder(),t=e.beginComputePass();this.encode(t),t.end(),r.device.queue.submit([e.finish()]),await r.device.queue.onSubmittedWorkDone()}},v=(u,r,e=0)=>({buf:u,off:e,stride:r}),D=(u,r)=>({buf:u.buf,off:u.off+r*u.stride,stride:u.stride}),ue=(u,r)=>({buf:u.buf,off:u.off+r,stride:u.stride});function C(u,r){let e=u.tensors.get(r);if(!e)throw Error("Missing Caramel tensor "+r);return e}var ce=Float32Array.from({length:65536},(u,r)=>{let e=r>>10&31;return(r&32768?-1:1)*(e===31?NaN:(r&1023)+(e?1024:0))*2**((e||1)-25)});function j(u){let r=u.bytes;if(u.type===0)return new Float32Array(r.buffer,r.byteOffset,r.length/4);if(u.type===1){let e=new Uint16Array(r.buffer,r.byteOffset,r.length/2),t=new Float32Array(e.length);for(let n=0;n<e.length;n++)t[n]=ce[e[n]];return t}if(u.type===8){if(r.length%34!==0)throw Error("Truncated Q8_0 block in "+u.name);let e=new Int8Array(r.buffer,r.byteOffset,r.byteLength),t=new Float32Array(r.length/34*32);for(let n=0,a=0;n<r.length;n+=34){let i=ce[r[n]+r[n+1]*256];for(let o=0;o<32;o++)t[a++]=i*e[n+2+o]}return t}throw Error("Expected floating-point weights for "+u.name)}function $e(u,r){let t=new Float32Array(u.length*2048),n=0;for(let a of u){if(!Number.isInteger(a)||a<0||(a+1)*1152>r.length)throw Error("Invalid token");for(let i=a*1152;i<(a+1)*1152;i+=18){let o=ce[r[i]+256*r[i+1]];for(let c=0;c<16;c++){let s=r[i+2+c];t[n+c]=o*((s&15)-8),t[n+c+16]=o*((s>>4)-8)}n+=32}}return t}function wr(u,r=!1){let e=u[0].shape[1],t=u.reduce((s,d)=>s+d.shape[0],0),n=u.some(s=>s.type===8),a=new Uint8Array(t*e/(n?1:2)),i=new Float32Array(t*e/32),o=0,c=0;for(let s of u){if(![2,8].includes(s.type)||s.shape.length!==2||s.shape[1]!==e||e%32!==0)throw Error("Unexpected GGUF matrix "+s.name);let d=s.bytes,f=s.type===8?34:18,l=r&&/\.attn_[qk]\.weight$/.test(s.name);for(let b=0;b<s.shape[0];b++){let g=(l?(b&-128)+(b&63)*2+(b>>6&1):b)*(e/32)*f;for(let h=0;h<e;h+=32,g+=f)if(i[o++]=ce[d[g]+256*d[g+1]],s.type===8)for(let m=0;m<32;m++)a[c++]=d[g+2+m];else if(n){for(let m=0;m<16;m++){let w=d[g+2+m];a[c+m]=(w&15)-8,a[c+16+m]=(w>>4)-8}c+=32}else{for(let m=0;m<8;m++){let w=d[g+2+2*m],y=d[g+3+2*m];a[c+m]=(w&15|y<<4)^136,a[c+m+8]=(w>>4|y&240)^136}c+=16}}}return{K:e,N:t,wide:n,out:a,scales:i}}var te=class{constructor(r,e){this.gpu=r;this.gg=e}gpu;gg;f32(r){return this.gpu.upload(j(C(this.gg,r)),r)}linear(r,e=!1,t=!1){let n=r.map(l=>C(this.gg,l+".weight")),a=n[0],i=e?this.f32(r[0]+".bias"):void 0;if(a.type===1||a.type===0)return{fmt:"f32",N:a.shape[0],K:a.shape[1],w:this.f32(a.name),bias:i};let{K:o,N:c,wide:s,out:d,scales:f}=wr(n,t);return{fmt:s?"q8":"q4",N:c,K:o,G:32,w:this.gpu.upload(d,a.name),scales:this.gpu.upload(f,a.name+".scales"),bias:i}}async stack(r,e,t,n){let a=[],i=r==="a.gen.enc."||r==="a.gen.code.";for(let o=0;o<t;o++){let c=r+"blk."+o+".",s=f=>this.f32(c+f+".weight"),d=(...f)=>this.linear(f.map(l=>c+l),!1,!r);a.push({ln1:s(i?"ln1":"attn_norm"),ln2:s(i?"ln2":"ffn_norm"),qkv:d("attn_q","attn_k","attn_v"),o:d(i?"attn_out":"attn_output"),gu:d("ffn_gate","ffn_up"),down:d("ffn_down")}),o%3===2&&await this.gpu.device.queue.onSubmittedWorkDone(),n()}return{layers:a,norm:this.f32(r+(i?"post_ln":"output_norm")+".weight"),hidden:e.hidden_size,inter:e.intermediate_size,heads:e.num_heads,kvh:2,eps:1e-5}}};var $={renderer:{start:47836,raw:585163336,total:535294863,parts:[{hash:"e25ff74d364c4e31c0331458d54829443db0268c430f0846a7d0edac66004023",size:22541448,raw:25165824},{hash:"e2352d34afae1f307a7b6c2355222906488cea234b659b624f3c9b792c3eca6b",size:23442482,raw:25165824},{hash:"472746d779fab4560d3214107d00b365c2bc4d8b26088905c0fbe74c4ad275a4",size:23278226,raw:25165824},{hash:"703ca298055b366a080daf92452f976b65b8695f6561eb5e60e3b4cfb675ca3c",size:23324976,raw:25165824},{hash:"c19b66859c170e669cdc4f9c260e097e6fb9c74aefaae0272c5edcc928626f7e",size:23376950,raw:25165824},{hash:"4180bb371dfb96d9268ba2122548ec9d3d6d9bb4ea5c0f2bbda51c5192245001",size:23344437,raw:25165824},{hash:"95e608498e8ba2b801cb2b01b3a2138559273f07b512bfdb35f94d34c44db3d5",size:23380031,raw:25165824},{hash:"0f69cb2b0fae6d77813bfedc03a85ff242ab1fb06be206f5da4ecf8cd6151549",size:23349534,raw:25165824},{hash:"743a285434384ad8711f2f8d6aa65e26b10bdc86d302372b65ea7aa1dfd003d4",size:23361256,raw:25165824},{hash:"1ec46ec57264a53aea6e26d1dc9dba1690f6f43dcf5609303f35239927a5920c",size:22837784,raw:25165824},{hash:"3d15e3af54a6b0540aa7b828dfe003a118d0a3f2f0d0dbea9f107da47ae4659b",size:23905832,raw:25165824},{hash:"67be88447307cb55a24e18fe148ce7a8746eec64ed0cbaa3269fcff2b23d3a61",size:23305167,raw:25165824},{hash:"98b1595ac20434e1337aa4deec5d6b70ba8ba83a992da3031abb1da12bb20f49",size:23326816,raw:25165824},{hash:"904e8a09cffd739245dc6a322342e27500945bd70bca83c909ed1de7ce26a2b1",size:23342085,raw:25165824},{hash:"f5e3152405b296ca23a6db52c7f6fa9ee6e2c7c8e64be63e3a0ad6d09e782ff6",size:23354423,raw:25165824},{hash:"3561381e04fc574b5198110f39a7e27c21defb72f5fec4bc21f675308036ac20",size:23479639,raw:25165824},{hash:"4ecb4a80195a6f66dc14fd946f9abb17dbad0e60205eabd392ff19a80c0f84a5",size:23367784,raw:25165824},{hash:"e0c1dd20dcda309e1544033ee8e7e517a942d57c3a8477fa0e5142c3a6cbc319",size:23350978,raw:25165824},{hash:"83905acbc47b227aa1d6a8e943458396e7f58421ead4171d9ebbb2dd27ea22e0",size:23544773,raw:25165824},{hash:"240cb74092f766a91f462d356e72899802e40bc38a40c7d356bc1a7e0717097c",size:25173527,raw:25165824},{hash:"5a0566fe60eed1ca61d60534460b5f78385d7823fe5b84981e26ce8e02f686b3",size:19928619,raw:25165824},{hash:"66620137bd6c7ac26222eaef333d35b97810d5cdd352a9d6aafa1091f33c7aa4",size:19534082,raw:25165824},{hash:"f31b0503bd2d332b65a89d012a45e085d95f5f7ed7ffcab7e8d23fec118bffd0",size:21315901,raw:25165824},{hash:"10c625c14b4550f309a22610b5e76fab48c33995f55d85f9f160a938112c3ace",size:6128113,raw:6349384}]},shared:{start:11452,raw:122358972,total:113391199,parts:[{hash:"c389dddd754bda0879f97a7ed7e1455e7160fdd3c0372e32aab0d04c890ec7e7",size:23208746,raw:25165824},{hash:"571e1378d62fb11a35da7233bfd0608bd3473dd2b2c691f88cfab1b5245cd510",size:23361976,raw:25165824},{hash:"ed5d3c98724fcf0497909dc8a9c3f4283b5a3005a2cdd86eb2e10806fa5dee44",size:23308064,raw:25165824},{hash:"f7b9d9580123b1e05ffb0c4d27ee7518b4c804b8b706e1ef1d072343f3590fd9",size:23379271,raw:25165824},{hash:"e2cfd151a286dbed95cdc0f631065f58be2760a5888283dccd2af94acfb3994e",size:20133142,raw:21695676}]},encoder:{start:11508,raw:192291188,total:161779993,parts:[{hash:"33a2f9695b507cc432cec94d109a8aaad51679a3878978127a3d443673e3f5ab",size:23596190,raw:25165824},{hash:"e0072c2c7f676de7a167e6bbc37f90933edca79f7172c0f90f302374dc499901",size:19086461,raw:25165824},{hash:"4d3f410c2fbbe96f5c5080d8cb65feed6890278d93b8ac629f431fff15c659a6",size:23833115,raw:25165824},{hash:"4642fe2ec7204a4597b4fb577f82411afddfc6d9e04269425bb3cbdbbddb1bfd",size:25173527,raw:25165824},{hash:"12be8c206667faa24c4d39f9e1f96c5cd9aa6cbff574b35698c0e30109c6ea14",size:25169178,raw:25165824},{hash:"0e815ec763f214501477bb72674362d8773c6855d79e0500f58116977b53f6e2",size:25123108,raw:25165824},{hash:"5991bf72194b36e8375e0722ee0c7aecbfd3ccfb2b90bcdd2e00a8b8546d1714",size:13114448,raw:25165824},{hash:"af8c023c0070132e07814d90647c845768b473694e133145bb92056698861212",size:6683966,raw:16130420}]}};var Pr="caramel-cards-q4-v1",we={speak:$.shared.total+$.renderer.total,record:$.shared.total+$.encoder.total};async function We(u,r,e,t){let n=u.getReader(),a=0;try{for(;;){e.throwIfAborted();let{done:i,value:o}=await n.read();if(i)break;if(a+o.length>r.length)throw Error("Oversized model part.");r.set(o,a),a+=o.length,t?.(a)}if(a!==r.length)throw Error("Incomplete model part.")}finally{await n.cancel().catch(()=>{})}}async function Fe(u,r,e,t){if(!u.ok||!u.body)throw Error("Model download failed (HTTP "+u.status+").");let n=new Uint8Array(r.size);await We(u.body,n,e,t);let a=new Uint8Array(await crypto.subtle.digest("SHA-256",n));if(Array.from(a,o=>o.toString(16).padStart(2,"0")).join("")!==r.hash)throw Error("A model file failed its SHA-256 check.");return n}async function _r(u,r,e,t){for(let a=0;;a++){let c=function(){clearTimeout(o),o=setTimeout(()=>i.abort(),3e4)};var n=c;e.throwIfAborted();let i=new AbortController,o;try{c();let s=AbortSignal.any([e,i.signal]),d=await fetch(u,{signal:s,cache:"no-store",credentials:"omit",redirect:"error",mode:"same-origin",referrerPolicy:"no-referrer"});return await Fe(d,r,s,f=>{c(),t(f)})}catch(s){if(e.throwIfAborted(),a===2){let d=s instanceof Error?s.message:"Network error.";throw Error(d+" Check your connection and retry to resume.")}}finally{clearTimeout(o)}await new Promise(s=>setTimeout(s,400*(a+1)))}}async function Te(u,r,e,t){let n=new URL(r||"./model/",self.location.href);if(!self.isSecureContext||n.origin!==self.location.origin||n.protocol!=="https:"&&!["localhost","127.0.0.1","[::1]"].includes(n.hostname))throw Error("Load Caramel from this site over HTTPS.");n.pathname.endsWith("/")||(n.pathname+="/");let a;try{a=await caches.open(Pr)}catch{}let i=new AbortController,o=AbortSignal.any([e,i.signal]),c=new Uint8Array(u.raw),s=0,d=0,f=0,l=0,b=0,p=0;async function g(){for(;s<u.parts.length;){let k=function(x){x<=_||o.aborted||(b+=x-_,_=x,(b===u.total||performance.now()-p>80)&&(p=performance.now(),t(b)))};var h=k;o.throwIfAborted();let m=u.parts[s++],w=c.subarray(d,d+m.raw);d+=m.raw;let y=new URL(m.hash+".bin",n),P,_=0;if(a)try{let x=await a.match(y);x&&(P=await Fe(x,m,o),k(m.size),l++)}catch{o.throwIfAborted(),await a?.delete(y).catch(()=>{})}if(!P&&(P=await _r(y,m,o,k),o.throwIfAborted(),a))try{await a.put(y,new Response(P)),l++}catch{a=void 0}o.throwIfAborted();let B=new Response(P).body.pipeThrough(new DecompressionStream("gzip"));await We(B,w,o),f++}}try{await Promise.all([g(),g(),g()])}finally{i.abort()}return e.throwIfAborted(),{model:c,cached:l===f}}async function Ce(u,r,e,t,n,a){let i=JSON.parse(new TextDecoder().decode(t.subarray(0,u.start))),o=new Uint8Array(Math.max(...i.map(s=>s.size))),c=performance.now();for(let{name:s,type:d,shape:f,offset:l,size:b}of i){let p=u.start+l,g=t.subarray(p,p+b);if(s.startsWith("tokenizer.")){let y=g.slice();r.fields.set(s,{raw:y,prefix:y});continue}let h=[4,2,18,0,0,0,0,0,34][d],m=0;for(let y=0;y<h;y++)for(let P=y;P<b;P+=h)o[P]=g[m++];g.set(o.subarray(0,b));let w={name:s,type:d,shape:f,bytes:g};if(s==="caramel.original_fusion.weight"){let y="a.gen.fusion.weight";e.tensors.set(y,{name:y,type:0,shape:f,bytes:new Uint8Array(j(w).buffer)})}else(s.startsWith("a.")?e:r).tensors.set(s,w);performance.now()-c>80&&(a((p+b)/t.length),await new Promise(y=>setTimeout(y,0)),n.throwIfAborted(),c=performance.now())}}async function Re(u,r,e,t,n){let a=we[u],i=u==="speak"?$.renderer:$.encoder,o=await Te($.shared,r,e,l=>t(l,a)),c=await Te(i,r,e,l=>t($.shared.total+l,a)),s={fields:new Map,tensors:new Map},d={fields:new Map,tensors:new Map},f=$.shared.raw/($.shared.raw+i.raw);return n(0),await Ce($.shared,s,d,o.model,e,l=>n(l*f)),await Ce(i,s,d,c.model,e,l=>n(f+l*(1-f))),n(1),{main:s,audio:d,cached:o.cached&&c.cached}}var ye=u=>u?`enable subgroups;
`:"",fe="fn tanh_safe(x: f32) -> f32 { return tanh(clamp(x, -15.0, 15.0)); }",de="fn silu(x: f32) -> f32 { return x * (1.0 / (1.0 + exp(-x))); }";function Pe(u,r=9){if(u==="silu")return"v = silu(v);";if(u==="fsq"){let e=Number.isInteger(r)?`${r}.0`:String(r);return`v = round(tanh_safe(v) * ${e}) / ${e};`}return""}var K=32,oe=8;function Ee(u){let{MT:r,RPT:e}=u,t=u.fmt==="bf16"||u.fmt==="f32"?2:u.fmt==="q8"?4:8,n=t===2?"vec2<f32>":"vec4<f32>",a=u.fmt==="f32"?"array<vec2<f32>>":"array<u32>",i=u.fmt==="q8"||u.fmt==="q4",o=4,c=[];i&&c.push(`@group(0) @binding(${o++}) var<storage, read> S: array<f32>;`),u.bias&&c.push(`@group(0) @binding(${o++}) var<storage, read> B: array<f32>;`);let s,d;u.fmt==="bf16"||u.fmt==="f32"?(s=u.fmt==="bf16"?"let u = W[rows[r] + k]; wa[r] = vec2<f32>(bitcast<f32>(u << 16u), bitcast<f32>(u & 0xffff0000u));":"wa[r] = W[rows[r] + k];",d="acc[i] = fma(xv.x, wa[r].x, fma(xv.y, wa[r].y, acc[i]));"):u.fmt==="q8"?(s=`let u = W[rows[r] + k];
          let q = vec4<f32>(vec4<i32>(i32(u << 24u) >> 24u, i32(u << 16u) >> 24u, i32(u << 8u) >> 24u, i32(u) >> 24u));
          wa[r] = q * S[srow[r] + (k * 4u) / G];`,d="acc[i] = fma(xv.x, wa[r].x, fma(xv.y, wa[r].y, fma(xv.z, wa[r].z, fma(xv.w, wa[r].w, acc[i]))));"):(s=`let u = W[rows[r] + k];
          let sc = S[srow[r] + (k * 8u) / G];
          wa[r] = vec4<f32>(vec4<i32>(i32(u << 28u) >> 28u, i32(u << 24u) >> 28u, i32(u << 20u) >> 28u, i32(u << 16u) >> 28u)) * sc;
          wb[r] = vec4<f32>(vec4<i32>(i32(u << 12u) >> 28u, i32(u << 8u) >> 28u, i32(u << 4u) >> 28u, i32(u) >> 28u)) * sc;`,d=`acc[i] = fma(xv.x, wa[r].x, fma(xv.y, wa[r].y, fma(xv.z, wa[r].z, fma(xv.w, wa[r].w, acc[i]))));
            acc[i] = fma(xv2.x, wb[r].x, fma(xv2.y, wb[r].y, fma(xv2.z, wb[r].z, fma(xv2.w, wb[r].w, acc[i]))));`);let f=u.fmt==="q4"||u.fmt==="q8"?"vec4<f32>":"vec2<f32>",l=u.fmt==="q4"?"let xb = ((m0 + m) * p.xs + p.xo) / 4u + k * 2u; let xv = X[xb]; let xv2 = X[xb + 1u];":`let xv = X[((m0 + m) * p.xs + p.xo) / ${t}u + k];`,b=u.sg?"let tot = subgroupAdd(acc[i]);":`red[li] = acc[i];
      workgroupBarrier();
      for (var off = ${K/2}u; off > 0u; off = off >> 1u) {
        if (lane < off) { red[li] = red[li] + red[li + off]; }
        workgroupBarrier();
      }
      let tot = red[g * ${K}u];
      workgroupBarrier();`,p=u.sg?`lane == i % ${K}u`:"lane == 0u";return`${ye(u.sg)}
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<${n}>;
@group(0) @binding(2) var<storage, read> W: ${a};
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
${c.join(`
`)}
${fe}
${de}
const MT = ${r}u;
const RPT = ${e}u;
${i?`const G = ${u.G}u;`:""}
${u.sg?"":`var<workgroup> red: array<f32, ${K*oe}>;`}

@compute @workgroup_size(${K*oe})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let lane = li % ${K}u;
  let g = li / ${K}u;
  let n0 = (wid.x * ${oe}u + g) * RPT;
  let m0 = wid.y * MT;
  let KW = p.K / ${t}u;
  let mcount = min(MT, p.M - m0);
  var rows: array<u32, ${e}>;
  ${i?`var srow: array<u32, ${e}>;`:""}
  for (var r = 0u; r < RPT; r++) {
    let n = min(n0 + r, p.N - 1u);
    rows[r] = n * KW;
    ${i?"srow[r] = n * (p.K / G);":""}
  }
  var acc: array<f32, ${r*e}>;
  for (var k = lane; k < KW; k += ${K}u) {
    var wa: array<${f}, ${e}>;
    ${u.fmt==="q4"?`var wb: array<vec4<f32>, ${e}>;`:""}
    for (var r = 0u; r < RPT; r++) {
      ${s}
    }
    for (var m = 0u; m < MT; m++) {
      if (m < mcount) {
        ${l}
        for (var r = 0u; r < RPT; r++) {
          let i = m * RPT + r;
          ${d}
        }
      }
    }
  }
  for (var i = 0u; i < ${r*e}u; i++) {
    ${b}
    let m = i / RPT;
    let r = i % RPT;
    if (${p} && m < mcount && n0 + r < p.N) {
      let n = n0 + r;
      var v = tot${u.bias?" + B[n]":""};
      ${Pe(u.act,u.fsqScale)}
      let yi = (m0 + m) * p.ys + p.yo + n;
      ${u.acc?"Y[yi] = Y[yi] + v;":"Y[yi] = v;"}
    }
  }
}`}function Ne(u){return`
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> W: array<f32>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
${u.bias?"@group(0) @binding(4) var<storage, read> B: array<f32>;":""}
var<workgroup> As: array<array<f32, 64>, 16>;
var<workgroup> Bs: array<array<f32, 64>, 16>;

@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>,
        @builtin(local_invocation_index) li: u32) {
  let mBase = wid.y * 64u;
  let nBase = wid.x * 64u;
  var acc: array<array<f32, 4>, 4>;
  for (var k0 = 0u; k0 < p.K; k0 += 16u) {
    // Each thread loads 4 elements of the A tile (64 x 16) and 4 of the B tile (64 x 16).
    for (var e = 0u; e < 4u; e++) {
      let idx = li + e * 256u;
      let r = idx / 16u;
      let c = idx % 16u;
      let gm = mBase + r;
      let gk = k0 + c;
      var a = 0.0;
      if (gm < p.M && gk < p.K) { a = X[gm * p.xs + p.xo + gk]; }
      As[c][r] = a;
      let gn = nBase + r;
      var b = 0.0;
      if (gn < p.N && gk < p.K) { b = W[gn * p.K + gk]; }
      Bs[c][r] = b;
    }
    workgroupBarrier();
    for (var kk = 0u; kk < 16u; kk++) {
      var av: array<f32, 4>;
      var bv: array<f32, 4>;
      for (var i = 0u; i < 4u; i++) {
        av[i] = As[kk][lid.y + i * 16u];
        bv[i] = Bs[kk][lid.x + i * 16u];
      }
      for (var i = 0u; i < 4u; i++) {
        for (var j = 0u; j < 4u; j++) {
          acc[i][j] = fma(av[i], bv[j], acc[i][j]);
        }
      }
    }
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let m = mBase + lid.y + i * 16u;
    if (m >= p.M) { continue; }
    for (var j = 0u; j < 4u; j++) {
      let n = nBase + lid.x + j * 16u;
      if (n >= p.N) { continue; }
      var v = acc[i][j]${u.bias?" + B[n]":""};
      let yi = m * p.ys + p.yo + n;
      ${u.acc?"Y[yi] = Y[yi] + v;":"Y[yi] = v;"}
    }
  }
}`}function Oe(u){return`${ye(u)}
struct P { N: u32, xs: u32, xo: u32, ys: u32, yo: u32, eps: f32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> Wn: array<f32>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
var<workgroup> part: array<f32, 256>;

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let xb = wid.x * p.xs + p.xo;
  let yb = wid.x * p.ys + p.yo;
  var ss = 0.0;
  for (var i = li; i < p.N; i += 256u) { let v = X[xb + i]; ss = fma(v, v, ss); }
  part[li] = ss;
  workgroupBarrier();
  for (var off = 128u; off > 0u; off = off >> 1u) {
    if (li < off) { part[li] = part[li] + part[li + off]; }
    workgroupBarrier();
  }
  let inv = inverseSqrt(part[0] / f32(p.N) + p.eps);
  for (var i = li; i < p.N; i += 256u) { Y[yb + i] = X[xb + i] * inv * Wn[i]; }
}`}var je=`
struct P { rows: u32, L: u32, pos0: u32, usePos: u32, stride: u32, nh: u32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> QKV: array<f32>;
@group(0) @binding(2) var<storage, read> COS: array<f32>;
@group(0) @binding(3) var<storage, read> SIN: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;          // 0..63 within a head
  let h = gid.y;          // head
  let row = gid.z;
  if (i >= 64u || h >= p.nh || row >= p.rows) { return; }
  var base = p.pos0;
  if (p.usePos != 0u) { base = POS[0]; }
  let pos = base + row % p.L;
  let o = row * p.stride + h * 128u;
  let a = QKV[o + i];
  let b = QKV[o + i + 64u];
  let c = COS[pos * 64u + i];
  let s = SIN[pos * 64u + i];
  QKV[o + i] = a * c - b * s;
  QKV[o + i + 64u] = b * c + a * s;
}`,Ke=`
struct P { L: u32, stride: u32, koff: u32, voff: u32, cacheLen: u32, pos0: u32, usePos: u32, kvh: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> QKV: array<f32>;
@group(0) @binding(2) var<storage, read_write> KC: array<f32>;
@group(0) @binding(3) var<storage, read_write> VC: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let d = gid.x;
  let h = gid.y;
  let bl = gid.z;
  if (d >= 128u || h >= p.kvh) { return; }
  let b = bl / p.L;
  let l = bl % p.L;
  var base = p.pos0;
  if (p.usePos != 0u) { base = POS[0]; }
  let dst = ((b * p.kvh + h) * p.cacheLen + base + l) * 128u + d;
  let src = bl * p.stride + h * 128u + d;
  KC[dst] = QKV[src + p.koff];
  VC[dst] = QKV[src + p.voff];
}`,Ie=`
struct P {
  L: u32, S: u32, H: u32, group: u32, causal: u32, past: u32, usePos: u32, qs: u32,
  qo: u32, ks: u32, ko: u32, kb: u32, kh: u32, scale: f32, _a: u32, _b: u32
}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> Q: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> Kb: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> SC: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let s = gid.x;
  let l = gid.y;
  let bh = gid.z;   // b * H + h
  if (s >= p.S || l >= p.L) { return; }
  let h = bh % p.H;
  let b = bh / p.H;
  var nkeys = p.S;
  if (p.usePos != 0u) { nkeys = POS[0] + 1u; }
  let out = ((b * p.H + h) * p.L + l) * p.S + s;
  var visible = s < nkeys;
  if (p.causal != 0u && s > p.past + l) { visible = false; }
  if (!visible) { SC[out] = -3.0e38; return; }
  let qb = ((b * p.L + l) * p.qs + p.qo + h * 128u) / 4u;
  let kb = (b * p.kb + (h / p.group) * p.kh + s * p.ks + p.ko) / 4u;
  var acc = 0.0;
  for (var d = 0u; d < 32u; d++) { acc += dot(Q[qb + d], Kb[kb + d]); }
  SC[out] = acc * p.scale;
}`,He=`
struct P {
  L: u32, S: u32, H: u32, group: u32, vs: u32, vo: u32, vb: u32, vh: u32,
  os: u32, oo: u32, usePos: u32, _a: u32, _b: u32, _c: u32, _d: u32, _e: u32
}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> SC: array<f32>;
@group(0) @binding(2) var<storage, read> V: array<f32>;
@group(0) @binding(3) var<storage, read_write> O: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;
var<workgroup> red: array<f32, 128>;

@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) d: u32) {
  let l = wid.x;
  let h = wid.y;
  let b = wid.z;
  var nkeys = p.S;
  if (p.usePos != 0u) { nkeys = POS[0] + 1u; }
  let sb = ((b * p.H + h) * p.L + l) * p.S;
  var mx = -3.4e38;
  for (var s = d; s < nkeys; s += 128u) { mx = max(mx, SC[sb + s]); }
  red[d] = mx;
  workgroupBarrier();
  for (var off = 64u; off > 0u; off = off >> 1u) {
    if (d < off) { red[d] = max(red[d], red[d + off]); }
    workgroupBarrier();
  }
  mx = red[0];
  workgroupBarrier();
  var sum = 0.0;
  for (var s = d; s < nkeys; s += 128u) { sum += exp(SC[sb + s] - mx); }
  red[d] = sum;
  workgroupBarrier();
  for (var off = 64u; off > 0u; off = off >> 1u) {
    if (d < off) { red[d] = red[d] + red[d + off]; }
    workgroupBarrier();
  }
  let inv = 1.0 / red[0];
  let vbase = b * p.vb + (h / p.group) * p.vh + p.vo + d;
  var acc = 0.0;
  for (var s = 0u; s < nkeys; s++) {
    acc = fma(exp(SC[sb + s] - mx), V[vbase + s * p.vs], acc);
  }
  O[(b * p.L + l) * p.os + p.oo + h * 128u + d] = acc * inv;
}`,Ve=`
struct P { M: u32, I: u32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> G: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
${de}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let m = gid.y;
  if (i >= p.I || m >= p.M) { return; }
  let g = G[m * 2u * p.I + i];
  let u = G[m * 2u * p.I + p.I + i];
  Y[m * p.I + i] = silu(g) * u;
}`,De=`
struct P { rows: u32, cols: u32, ss: u32, so: u32, ds: u32, do_: u32, sm: u32, dm: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> S: array<f32>;
@group(0) @binding(2) var<storage, read_write> D: array<f32>;
@group(0) @binding(3) var<storage, read> POS: array<u32>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  let r = gid.y;
  if (c >= p.cols || r >= p.rows) { return; }
  let i = POS[1];
  D[r * p.ds + p.do_ + i * p.dm + c] = S[r * p.ss + p.so + i * p.sm + c];
}`,Ye=`
struct P { B: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> LG: array<f32>;
@group(0) @binding(2) var<storage, read_write> STOP: array<u32>;
@group(0) @binding(3) var<storage, read> POS: array<u32>;
@compute @workgroup_size(1)
fn main(@builtin(workgroup_id) wid: vec3<u32>) {
  let b = wid.x;
  STOP[POS[1] * p.B + b] = select(0u, 1u, LG[b * 2u + 1u] > LG[b * 2u]);
}`;function Xe(u){return`${ye(u)}
struct P { posRow: u32, negRow: u32, w: f32, dt: f32, seq: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> VEL: array<f32>;
@group(0) @binding(2) var<storage, read_write> X: array<f32>;
var<workgroup> r1: array<f32, 256>;
var<workgroup> r2: array<f32, 256>;

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) i: u32) {
  let b = wid.x;
  let pv = VEL[(p.posRow + b * p.seq) * 64u + i];
  let nv = VEL[(p.negRow + b * p.seq) * 64u + i];
  r1[i] = pv * nv;
  r2[i] = nv * nv;
  workgroupBarrier();
  for (var off = 128u; off > 0u; off = off >> 1u) {
    if (i < off) { r1[i] = r1[i] + r1[i + off]; r2[i] = r2[i] + r2[i + off]; }
    workgroupBarrier();
  }
  let st = r1[0] / (r2[0] + 1e-8);
  let base = nv * st;
  let guided = base + p.w * (pv - base);
  X[b * 256u + i] = X[b * 256u + i] - p.dt * guided;
}`}function Qe(u){return`
struct P { n: u32, C: u32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
@group(0) @binding(3) var<storage, read> A: array<f32>;
${u?`@group(0) @binding(4) var<storage, read> SCL: array<f32>;
@group(0) @binding(5) var<storage, read> SB: array<f32>;`:""}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let i = gid.x + gid.y * nwg.x * 256u;
  if (i >= p.n) { return; }
  let c = i % p.C;
  var z = X[i];
  ${u?"z = z * SCL[c] + SB[c];":""}
  let a = A[c];
  let s = sin(a * z);
  Y[i] = z + (1.0 / (a + 1e-9)) * (s * s);
}`}var Je=`
struct P { T: u32, C: u32, dil: u32, pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> HIST: array<f32>;
@group(0) @binding(3) var<storage, read> Wt: array<f32>;
@group(0) @binding(4) var<storage, read> Bc: array<f32>;
@group(0) @binding(5) var<storage, read_write> Y: array<f32>;
@compute @workgroup_size(64, 4)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  let t = gid.y + gid.z * 4u * 65535u;
  if (c >= p.C || t >= p.T) { return; }
  var acc = Bc[c];
  for (var j = 0u; j < 7u; j++) {
    let src = i32(t + j * p.dil) - i32(p.pad);
    var v: f32;
    if (src < 0) { v = HIST[u32(i32(p.pad) + src) * p.C + c]; } else { v = X[u32(src) * p.C + c]; }
    acc = fma(Wt[c * 7u + j], v, acc);
  }
  Y[t * p.C + c] = acc;
}`,Ze=`
struct P { T: u32, C: u32, pad: u32, _a: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> HIST: array<f32>;
@group(0) @binding(3) var<storage, read_write> TMP: array<f32>;
@compute @workgroup_size(64, 4)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  let r = gid.y;
  if (c >= p.C || r >= p.pad) { return; }
  let src = i32(p.T) - i32(p.pad) + i32(r);
  var v: f32;
  if (src < 0) { v = HIST[u32(i32(p.pad) + src) * p.C + c]; } else { v = X[u32(src) * p.C + c]; }
  TMP[r * p.C + c] = v;
}`,er=`
struct P { T: u32, s: u32, C: u32, _a: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> Z: array<f32>;
@group(0) @binding(2) var<storage, read> TAIL: array<f32>;
@group(0) @binding(3) var<storage, read> Bc: array<f32>;
@group(0) @binding(4) var<storage, read_write> Y: array<f32>;
@compute @workgroup_size(64, 4)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let co = gid.x;
  let o = gid.y + gid.z * 4u * 65535u;   // output row
  if (co >= p.C || o >= p.T * p.s) { return; }
  let t = o / p.s;
  let r = o % p.s;
  let zrow = 2u * p.s * p.C;
  var v = Z[t * zrow + r * p.C + co];
  if (t > 0u) { v += Z[(t - 1u) * zrow + (p.s + r) * p.C + co]; } else { v += TAIL[r * p.C + co]; }
  Y[o * p.C + co] = v + Bc[co];
}`,rr=`
struct P { T: u32, C: u32, pad: u32, _a: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> HIST: array<f32>;
@group(0) @binding(3) var<storage, read> Wt: array<f32>;
@group(0) @binding(4) var<storage, read> Bc: array<f32>;
@group(0) @binding(5) var<storage, read_write> Y: array<f32>;
${fe}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let t = gid.x + gid.y * nwg.x * 256u;
  if (t >= p.T) { return; }
  var acc = Bc[0];
  for (var j = 0u; j < 7u; j++) {
    let src = i32(t + j) - i32(p.pad);
    for (var c = 0u; c < p.C; c++) {
      var v: f32;
      if (src < 0) { v = HIST[u32(i32(p.pad) + src) * p.C + c]; } else { v = X[u32(src) * p.C + c]; }
      acc = fma(Wt[j * p.C + c], v, acc);
    }
  }
  Y[t] = tanh_safe(acc);
}`;function tr(u){let{MQ:r,NO:e}=u,t=16*r,n=16*e,a=n+1,i=u.fmt==="q8"||u.fmt==="q4",o=u.fmt==="q4"?8:4,c={bf16:"array<vec2<u32>>",f32:"array<vec4<f32>>",q8:"array<u32>",q4:"array<u32>"}[u.fmt],s={bf16:`let u = W[e / 4u];
        r[i][0] = bitcast<f32>(u.x << 16u); r[i][1] = bitcast<f32>(u.x & 0xffff0000u);
        r[i][2] = bitcast<f32>(u.y << 16u); r[i][3] = bitcast<f32>(u.y & 0xffff0000u);`,f32:"let u = W[e / 4u]; r[i][0] = u.x; r[i][1] = u.y; r[i][2] = u.z; r[i][3] = u.w;",q8:`let u = W[e / 4u]; let sc = S[e / G];
        r[i][0] = f32(i32(u << 24u) >> 24u) * sc; r[i][1] = f32(i32(u << 16u) >> 24u) * sc;
        r[i][2] = f32(i32(u << 8u) >> 24u) * sc; r[i][3] = f32(i32(u) >> 24u) * sc;`,q4:`let u = W[e / 8u]; let sc = S[e / G];
        r[i][0] = f32(i32(u << 28u) >> 28u) * sc; r[i][1] = f32(i32(u << 24u) >> 28u) * sc;
        r[i][2] = f32(i32(u << 20u) >> 28u) * sc; r[i][3] = f32(i32(u << 16u) >> 28u) * sc;
        r[i][4] = f32(i32(u << 12u) >> 28u) * sc; r[i][5] = f32(i32(u << 8u) >> 28u) * sc;
        r[i][6] = f32(i32(u << 4u) >> 28u) * sc; r[i][7] = f32(i32(u) >> 28u) * sc;`}[u.fmt],d=4,f=[];i&&f.push(`@group(0) @binding(${d++}) var<storage, read> S: array<f32>;`),u.bias&&!u.split&&f.push(`@group(0) @binding(${d++}) var<storage, read> B: array<f32>;`);let l=[];for(let p=0;p<e;p++){l.push(`let b${p} = Bs[kk * ${a}u + ${p*16}u + tn];`);for(let g=0;g<4;g++)l.push(`acc[${g+4*p}] = fma(vec4<f32>(a[${g}]), b${p}, acc[${g+4*p}]);`)}let b=u.split?"PART[(wid.z * p.M + m) * p.N + n] = acc[i + 4u * o][j];":`var v = acc[i + 4u * o][j]${u.bias?" + B[n]":""};
          ${Pe(u.act,u.fsqScale)}
          let yi = m * p.ys + p.yo + n;
          ${u.acc?"Y[yi] = Y[yi] + v;":"Y[yi] = v;"}`;return`
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, kPer: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> W: ${c};
@group(0) @binding(3) var<storage, read_write> ${u.split?"PART":"Y"}: array<f32>;
${f.join(`
`)}
${fe}
${de}
${i?`const G = ${u.G}u;`:""}
var<workgroup> As: array<vec4<f32>, ${32*r}>;   // [k][m-quad]
var<workgroup> Bs: array<vec4<f32>, ${32*a}>;  // [k][n-quad], padded rows

@compute @workgroup_size(${t})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let n0 = wid.x * ${64*e}u;
  let m0 = wid.y * ${4*r}u;
  let kBeg = wid.z * p.kPer;
  let kEnd = min(p.K, kBeg + p.kPer);
  let tm = li / 16u;
  let tn = li % 16u;
  var acc: array<vec4<f32>, ${4*e}>;
  for (var k0 = kBeg; k0 < kEnd; k0 += 32u) {
    for (var e = li; e < ${32*r}u; e += ${t}u) {
      let q = e % ${r}u;
      let kk = e / ${r}u;
      var v = vec4<f32>(0.0);
      for (var i = 0u; i < 4u; i++) {
        let m = m0 + q * 4u + i;
        if (m < p.M) { v[i] = X[m * p.xs + p.xo + k0 + kk]; }
      }
      As[e] = v;
    }
    for (var e = li; e < ${n*(32/o)}u; e += ${t}u) {
      let kq = e % ${32/o}u;
      let nq = e / ${32/o}u;
      var r: array<array<f32, ${o}>, 4>;
      for (var i = 0u; i < 4u; i++) {
        let n = n0 + nq * 4u + i;
        if (n < p.N) {
          let e = n * p.K + k0 + kq * ${o}u;
          ${s}
        }
      }
      for (var j = 0u; j < ${o}u; j++) {
        Bs[(kq * ${o}u + j) * ${a}u + nq] = vec4<f32>(r[0][j], r[1][j], r[2][j], r[3][j]);
      }
    }
    workgroupBarrier();
    for (var kk = 0u; kk < 32u; kk++) {
      let a = As[kk * ${r}u + tm];
      ${l.join(`
      `)}
    }
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let m = m0 + tm * 4u + i;
    if (m >= p.M) { continue; }
    for (var o = 0u; o < ${e}u; o++) {
      for (var j = 0u; j < 4u; j++) {
        let n = n0 + o * 64u + tn * 4u + j;
        if (n >= p.N) { continue; }
        ${b}
      }
    }
  }
}`}function or(u){return`
struct P { M: u32, N: u32, splits: u32, ys: u32, yo: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> PART: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
${u.bias?"@group(0) @binding(3) var<storage, read> B: array<f32>;":""}
${fe}
${de}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = gid.x;
  let m = gid.y;
  if (n >= p.N || m >= p.M) { return; }
  var v = 0.0;
  for (var s = 0u; s < p.splits; s++) { v += PART[(s * p.M + m) * p.N + n]; }
  ${u.bias?"v += B[n];":""}
  ${Pe(u.act,u.fsqScale)}
  let yi = m * p.ys + p.yo + n;
  ${u.acc?"Y[yi] = Y[yi] + v;":"Y[yi] = v;"}
}`}function ar(u,r){let e=u==="q8"?4:8,t=u==="q8"?8:4,n=u==="q8"?127:7;return`
struct P { groups: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> SRC: array<u32>;
@group(0) @binding(2) var<storage, read_write> WQ: array<u32>;
@group(0) @binding(3) var<storage, read_write> SC: array<f32>;
fn val(i: u32) -> f32 {
  let u = SRC[i / 2u];
  return select(bitcast<f32>(u & 0xffff0000u), bitcast<f32>(u << 16u), i % 2u == 0u);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let g = gid.x + gid.y * nwg.x * 64u;
  if (g >= p.groups) { return; }
  let base = g * ${r}u;
  var amax = 0.0;
  for (var j = 0u; j < ${r}u; j++) { amax = max(amax, abs(val(base + j))); }
  let scale = amax / ${n}.0;
  SC[g] = scale;
  var inv = 0.0;
  if (scale > 0.0) { inv = 1.0 / scale; }
  for (var j = 0u; j < ${r}u; j += ${e}u) {
    var word = 0u;
    for (var e = 0u; e < ${e}u; e++) {
      let q = clamp(floor(val(base + j + e) * inv + 0.5), -${n}.0, ${n}.0);
      word = word | ((u32(i32(q)) & ${(1<<t)-1}u) << (e * ${t}u));
    }
    WQ[(base + j) / ${e}u] = word;
  }
}`}var q=(u,r)=>Math.ceil(u/r);function _e(u,r){let e=q(u,r);return e<=65535?[e,1,1]:[65535,q(e,65535),1]}var le=class u{gpu;arena;pos;rpt=r=>r===1?4:2;part;static PART_FLOATS=4*1024*1024;targetWgs=80;constructor(r){this.gpu=r,this.arena=new O(r),this.pos=r.buffer(16,"pos"),this.part=r.f32(u.PART_FLOATS,"splitk_part")}withArena(r,e){let t=this.arena;this.arena=r;try{return e()}finally{this.arena=t}}setPos(r,e){this.gpu.write(this.pos,0,new Uint32Array([r,e,0,0]))}d(r,e,t,n,a){let i=this.gpu.pipeline(e,t);r.push({pipeline:i,bindGroup:this.gpu.bind(i,n,t),grid:a,label:t})}static pickMT(r){for(let e of[1,2,4,8,12,16,24,32])if(r<=e)return e;return 16}linear(r,e,t,n,a,i={}){let o=i.act??"none",c=!!i.acc,s=i.label??`linear ${t.N}x${t.K}`;if(t.fmt==="f32"&&a>32&&o==="none"){let h=Ne({bias:!!t.bias,acc:c}),w=[this.arena.alloc([a,t.N,t.K,e.stride,e.off,n.stride,n.off,0]),e.buf,t.w,n.buf];t.bias&&w.push(t.bias),this.d(r,h,s,w,[q(t.N,64),q(a,64),1]);return}if(a>=2){this.tiled(r,e,t,n,a,o,c,s,i.fsqScale);return}let d=u.pickMT(a),f=this.rpt(a),l=t.fmt==="q4"?8:t.fmt==="q8"?4:2;if(e.stride%l||e.off%l)throw new Error(`${s}: x view not ${l}-aligned`);let b=Ee({fmt:t.fmt,MT:d,RPT:f,bias:!!t.bias,act:o,acc:c,sg:this.gpu.subgroups,G:t.G,fsqScale:i.fsqScale}),g=[this.arena.alloc([a,t.N,t.K,e.stride,e.off,n.stride,n.off,0]),e.buf,t.w,n.buf];t.scales&&g.push(t.scales),t.bias&&g.push(t.bias),this.d(r,b,s,g,[q(t.N,oe*f),q(a,d),1])}static tileShape(r,e,t,n,a=32768){let i=r>16&&r<=24&&e>=4096&&a>=19968,o=i?6:8,c=i?2:1,s=Math.ceil(e/(64*c)),d=Math.ceil(r/(4*o)),f=t/32,l=s*d>=40?1:Math.max(1,Math.min(Math.ceil(n/(s*d)),Math.floor(f/4))),b=Math.ceil(f/l)*32;return l=Math.ceil(t/b),{MQ:o,NO:c,nT:s,mT:d,splits:l,kPer:b}}tiled(r,e,t,n,a,i,o,c,s){if(t.K%32)throw new Error(`${c}: K=${t.K} not a multiple of 32`);let d=this.gpu.device.limits.maxComputeWorkgroupStorageSize,{MQ:f,NO:l,nT:b,mT:p,splits:g,kPer:h}=u.tileShape(a,t.N,t.K,this.targetWgs,d),m=g>1;if(m&&g*a*t.N>u.PART_FLOATS)throw new Error(`${c}: split-K scratch too small`);let w=tr({fmt:t.fmt,bias:!!t.bias,act:i,acc:o,split:m,MQ:f,NO:l,G:t.G,fsqScale:s}),P=[this.arena.alloc([a,t.N,t.K,e.stride,e.off,n.stride,n.off,h]),e.buf,t.w,m?this.part:n.buf];if(t.scales&&P.push(t.scales),t.bias&&!m&&P.push(t.bias),this.d(r,w,c,P,[b,p,g]),m){let k=[this.arena.alloc([a,t.N,g,n.stride,n.off,0,0,0]),this.part,n.buf];t.bias&&k.push(t.bias),this.d(r,or({bias:!!t.bias,act:i,acc:o,fsqScale:s}),`${c} reduce`,k,[q(t.N,256),a,1])}}quantize(r,e,t,n,a,i,o){let c=a/o,s=this.arena.alloc([c,0,0,0]);this.d(r,ar(i,o),"quantize",[s,e,t,n],_e(c,64))}rmsnorm(r,e,t,n,a,i,o){let c=this.arena.alloc([i,e.stride,e.off,n.stride,n.off,{f:o},0,0]);this.d(r,Oe(!1),"rmsnorm",[c,e.buf,t,n.buf],[a,1,1])}rope(r,e,t,n,a,i,o){let c=this.arena.alloc([t,n,o==="buf"?0:o,o==="buf"?1:0,e.stride,a,0,0]);if(e.off!==0)throw new Error("rope: qkv view must start at row 0");this.d(r,je,"rope",[c,e.buf,i.cos,i.sin,this.pos],[1,a,t])}kvWrite(r,e,t,n,a,i,o,c,s){let d=this.arena.alloc([n,e.stride,a,a+i*128,c,s==="buf"?0:s,s==="buf"?1:0,i]);this.d(r,Ke,"kv_write",[d,e.buf,o.k,o.v,this.pos],[1,i,t*n])}attention(r,e){let t=e.H*128,n=e.H/e.kvh,a=1/Math.sqrt(128),i,o;if(e.cache){let d=e.kvh*e.cache.len*128;i={buf:e.cache.k,s:128,o:0,b:d,h:e.cache.len*128},o={buf:e.cache.v,s:128,o:0,b:d,h:e.cache.len*128}}else{let d=e.qkv.stride;i={buf:e.qkv.buf,s:d,o:t,b:e.L*d,h:128},o={buf:e.qkv.buf,s:d,o:t+e.kvh*128,b:e.L*d,h:128}}let c=this.arena.alloc([e.L,e.S,e.H,n,e.causal?1:0,e.past,e.usePos?1:0,e.qkv.stride,e.qkv.off,i.s,i.o,i.b,i.h,{f:a},0,0]);this.d(r,Ie,"attn_scores",[c,e.qkv.buf,i.buf,e.scores,this.pos],[q(e.S,64),e.L,e.B*e.H]);let s=this.arena.alloc([e.L,e.S,e.H,n,o.s,o.o,o.b,o.h,e.out.stride,e.out.off,e.usePos?1:0,0,0,0,0,0]);this.d(r,He,"attn_pv",[s,e.scores,o.buf,e.out.buf,this.pos],[e.L,e.H,e.B])}siluMul(r,e,t,n,a){let i=this.arena.alloc([n,a,0,0]);this.d(r,Ve,"silu_mul",[i,e,t],[q(a,256),n,1])}copy(r,e,t,n,a,i={}){let o=this.arena.alloc([n,a,e.stride,e.off,t.stride,t.off,i.sm??0,i.dm??0]);this.d(r,De,"copy",[o,e.buf,t.buf,i.pos??this.pos],[q(a,256),n,1])}stop(r,e,t,n=1){let a=this.arena.alloc([n,0,0,0]);this.d(r,Ye,"stop",[a,e,t,this.pos],[n,1,1])}guidance(r,e,t,n,a,i,o,c=1,s=0){let d=this.arena.alloc([n,a,{f:i},{f:o},s,0,0,0]);this.d(r,Xe(!1),"guidance",[d,e,t],[c,1,1])}snake(r,e,t,n,a,i,o){let c=this.arena.alloc([n,a,0,0]),s=[e,t,i];o&&s.push(o[0],o[1]),this.d(r,Qe(!!o),"snake",[c,...s],_e(n,256))}rowsGrid(r,e,t,n){let a=q(r,e);return a<=65535?[q(t,n),a,1]:[q(t,n),65535,q(a,65535)]}dwconv(r,e,t,n,a,i,o,c,s){let d=this.arena.alloc([o,c,s,6*s]);this.d(r,Je,"dwconv",[d,e,t,n,a,i],this.rowsGrid(o,4,c,64))}histUpdate(r,e,t,n,a,i,o){let c=this.arena.alloc([a,i,o,0]);this.d(r,Ze,"hist",[c,e,t,n],[q(i,64),q(o,4),1]),this.copy(r,{buf:n,off:0,stride:i},{buf:t,off:0,stride:i},o,i)}overlapAdd(r,e,t,n,a,i,o,c){let s=this.arena.alloc([i,o,c,0]);this.d(r,er,"overlap_add",[s,e,t,n,a],this.rowsGrid(i*o,4,c,64))}outconv(r,e,t,n,a,i,o,c){let s=this.arena.alloc([o,c,6,0]);this.d(r,rr,"outconv",[s,e,t,n,a,i],_e(o,256))}};var ke={ticks:[1,4,6,8,10,14],coefficients:[[1.0049442052841187,-.09171655029058456,.023544397205114365],[.9997227191925049,-.039592377841472626,.008288895711302757,-.12780945003032684,.040954213589429855],[1.0000337362289429,-.05522036552429199,.020146029070019722,-.07279803603887558,.015459055081009865,-.13766798377037048,.05504657328128815],[1.000597357749939,-.05589080974459648,.013128568418323994,-.08504915237426758,.029154660180211067,-.08185629546642303,.03269646689295769,-.16828347742557526,.08207027614116669],[1.0357637405395508,-.05858270823955536,.013017134740948677,-.07646700739860535,.022999363020062447,-.11157529056072235,.04516180232167244,-.03936674818396568,.05671810731291771,-.45588237047195435,.20463766157627106],[1.044419765472412,-.0690595880150795,.007268297486007214,-.05985511094331741,.02042430080473423,-.13601286709308624,.04456507787108421,-.07721246033906937,.0819891020655632,-.2992091476917267,.1600191593170166,-.33335012197494507,.2796144485473633]]};var xe=new Map(ke.ticks.map((u,r)=>[u,ke.coefficients[r]])),Ge=1+2*xe.size,Gr=`
struct Step { pos: u32, neg: u32, seq: u32, count: u32, weights: array<vec4f, 4> }
@group(0) @binding(0) var<uniform> step: Step;
@group(0) @binding(1) var<storage, read> vel: array<f32>;
@group(0) @binding(2) var<storage, read_write> x: array<f32>;
@group(0) @binding(3) var<storage, read_write> history: array<f32>;
var<workgroup> dots: array<vec2f, 256>;

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = group.x;
  let p = vel[(step.pos + b * step.seq) * 64u + i];
  let n = vel[(step.neg + b * step.seq) * 64u + i];
  dots[i] = vec2f(p * n, n * n);
  workgroupBarrier();
  for (var s = 128u; s > 0u; s >>= 1u) {
    if (i < s) { dots[i] += dots[i + s]; }
    workgroupBarrier();
  }

  // Each lane owns one coordinate across all rows, for one patch.
  let base = b * ${Ge}u * 256u + i;
  let index = b * 256u + i;
  if (step.count == 3u) { history[base] = x[index]; }
  history[base + (step.count - 2u) * 256u] = p;
  history[base + (step.count - 1u) * 256u] = n * (dots[0].x / (dots[0].y + 1e-8)) - p;
  var next = 0.0;
  for (var k = 0u; k < step.count; k++) {
    next += step.weights[k / 4u][k % 4u] * history[base + k * 256u];
  }
  x[index] = next;
}`;function nr(u,r,e,t,n,a,i,o){let c=o-4,s=u.arena.alloc([c,c+i*o,o,a.length,...Array.from({length:16},(b,p)=>({f:a[p]??0}))]),d="flow_fast",f=u.gpu.pipeline(Gr,d),l=u.gpu.bind(f,[s,e,t,n],d);r.push({pipeline:f,bindGroup:l,grid:[i,1,1],label:d})}var G=Math.fround;function Be(u,r,e,t,n,a,i){let o=u/2,c=e/t,s=Math.sqrt(1+Math.log(c)/Math.log(t)),d=e>t?a:n,f=new Float32Array(o),l=new Float32Array(o);for(let h=0;h<o;h++)f[h]=G(1/G(Math.pow(r,G(2*h/u)))),l[h]=G(1/G(d[h]));let b=new Float32Array(i*o),p=new Float32Array(i*o),g=G(s);for(let h=0;h<i;h++)for(let m=0;m<o;m++){let w=G(G(h*l[m])*f[m]);b[h*o+m]=G(G(Math.cos(w))*g),p[h*o+m]=G(G(Math.sin(w))*g)}return{cos:b,sin:p}}var Br={cosine125_180:["cosine",1.25,1.8],cosine130_185:["cosine",1.3,1.85],linear120_185:["linear",1.2,1.85],flat125:["flat",1.25,1.25]};function sr(u,r="cosine125_180"){let[e,t,n]=Br[r],a=new Float32Array(u+1),i=-1/u;for(let f=0;f<=u;f++)a[f]=f===u?0:G(f*i+1);let o=G(Math.PI/2);for(let f=0;f<=u;f++){let l=G(Math.cos(G(o*a[f])));a[f]=G(a[f]+G(G(l-1)+a[f]))}let c=Math.max(1,Math.floor((u+1)*.04)),s=new Float32Array(u);for(let f=0;f<u-c;f++){let l=f/Math.max(1,u-c-1);e==="cosine"?l=(1-Math.cos(Math.PI*l))/2:e==="flat"&&(l=0),s[c+f]=G(t+(n-t)*l)}let d=new Float32Array(u);for(let f=0;f<u;f++)d[f]=G(a[f]-a[f+1]);return{t:a,w:s,dts:d,zero:c}}function ir(u,r){let e=u/2,t=new Float32Array(u),n=G(-(Math.log(1e4)/(e-1))),a=G(1e3*r);for(let i=0;i<e;i++){let o=G(Math.exp(G(i*n))),c=G(a*o);t[i]=G(Math.sin(c)),t[e+i]=G(Math.cos(c))}return t}var pe=class u{cfg;gpu;ops;base;residual;encoder;decoder;enc={};est={};fsqIn;fsqOut;encToLm;lmToDit;resToDit;fusion;stopProj;stopHead;lmRope;localRope;embeddings;constructor(r,e,t,n){this.gpu=r,this.ops=e,this.cfg=t,this.embeddings=n}static async load(r,e,t,n,a){let i={hidden_size:1024,intermediate_size:4096,num_layers:12,num_heads:16,head_dim:128},o={vocab_size:C(t,"token_embd.weight").shape[0],hidden_size:2048,intermediate_size:3072,num_layers:14,num_heads:16,num_kv_heads:2,head_dim:128,rms_eps:1e-5,rope_theta:1e4,max_pos:32768,rope_orig_max_pos:32768,rope_short_factor:[...j(C(t,"rope_factors_short.weight"))],rope_long_factor:[...j(C(t,"rope_factors_long.weight"))],residual_layers:4,residual_no_rope:!0},c={sample_rate:48e3,patch_size:4,feat_dim:64,max_length:2048,fsq_dim:512,fsq_scale:9,backbone:o,encoder:i,flow:i,vocoder_rates:[8,6,5,2,2,2]},s=new u(r,e,c,new Uint8Array((o.vocab_size+77)*1152));s.embeddings.set(C(t,"token_embd.weight").bytes);let d=new te(r,n),f=(p,g=!0)=>d.linear(["a.gen."+p],g);s.base=await new te(r,t).stack("",o,14,a),s.residual=await d.stack("a.gen.res.",o,4,a),s.encoder=await d.stack("a.gen.enc.",i,12,a),s.decoder=await d.stack("a.gen.code.",i,12,a),s.enc={inProj:f("enc.in_proj"),special:d.f32("a.gen.enc.special_token")},s.est={inProj:f("dit.in_proj"),condProj:f("dit.cond_proj"),outProj:f("dit.out_proj"),t1:f("dit.time_mlp.0"),t2:f("dit.time_mlp.1")},s.fsqIn=f("fsq.in"),s.fsqOut=f("fsq.out"),s.encToLm=f("enc_to_lm"),s.lmToDit=f("lm_to_dit"),s.resToDit=f("res_to_dit"),s.fusion=f("fusion"),s.stopProj=f("stop_proj"),s.stopHead=f("stop_head",!1);let l=Be(o.head_dim,o.rope_theta,o.max_pos,o.rope_orig_max_pos,o.rope_short_factor,o.rope_long_factor,c.max_length);s.lmRope={cos:r.upload(l.cos,"lm_cos"),sin:r.upload(l.sin,"lm_sin")};let b=Be(c.flow.head_dim,o.rope_theta,o.max_pos,o.rope_orig_max_pos,o.rope_short_factor,o.rope_long_factor,64);return s.localRope={cos:r.upload(b.cos,"loc_cos"),sin:r.upload(b.sin,"loc_sin")},s}replaceRows(r){let e=this.cfg.backbone.vocab_size*1152;this.embeddings.fill(0,e),this.embeddings.set(r,e)}embed(r){return $e(r,this.embeddings)}scratch(r,e,t){let n=this.gpu,a=(r.heads+2*r.kvh)*128;return{hn:n.f32(e*r.hidden,"hn"),qkv:n.f32(e*a,"qkv"),attn:n.f32(e*r.heads*128,"attn"),scores:n.f32(t,"scores"),gu:n.f32(e*2*r.inter,"gu"),act:n.f32(e*r.inter,"act")}}recordStack(r,e,t,n,a,i){let o=this.ops,c=i.B*i.L,s=e.heads,d=s*128,f=d+2*e.kvh*128,l=v(a.hn,e.hidden),b=v(a.qkv,f),p=v(a.attn,d);for(let g=0;g<e.layers.length;g++){let h=e.layers[g];if(o.rmsnorm(r,t,h.ln1,l,c,e.hidden,e.eps),o.linear(r,l,h.qkv,b,c,{label:"qkv"}),i.rope&&o.rope(r,b,c,i.L,s+e.kvh,i.rope,i.ropePos),i.kv){let m=i.kv.caches[g];if(o.kvWrite(r,b,i.B,i.L,d,e.kvh,m,i.kv.len,i.kv.pos),o.attention(r,{qkv:b,out:p,scores:a.scores,B:i.B,L:i.L,H:s,kvh:e.kvh,S:i.kv.S,causal:i.causal,past:i.past,usePos:i.kv.pos==="buf",cache:{...m,len:i.kv.len}}),i.wordScores){let{S:w,len:y}=i.kv,P=(_,k)=>o.copy(r,v(a.scores,0,((_+1)*i.L-1)*w),v(i.wordScores,0,k*y),1,w);g===10&&P(6,0),g===11&&P(4,1),g===12&&(P(0,2),P(14,3))}}else o.attention(r,{qkv:b,out:p,scores:a.scores,B:i.B,L:i.L,H:s,kvh:e.kvh,S:i.L,causal:i.causal,past:0,usePos:!1});o.linear(r,p,h.o,t,c,{acc:!0,label:"o_proj"}),o.rmsnorm(r,t,h.ln2,l,c,e.hidden,e.eps),o.linear(r,l,h.gu,v(a.gu,2*e.inter),c,{label:"gate_up"}),o.siluMul(r,a.gu,a.act,c,e.inter),o.linear(r,v(a.act,e.inter),h.down,t,c,{acc:!0,label:"down"})}o.rmsnorm(r,t,e.norm,n,i.normRows??c,e.hidden,e.eps)}},be=class{m;cacheLen;steps;batchSize;maxPatches;baseCaches;resCaches;lmH;resH;x;prefixCond;patches;noise;stopFlags;wordScores;tEmbs;schedule;flowProgram;arProgram;arena;ownedBufs=[];tablesReady=!1;constructor(r,e,t,n="cosine125_180",a=1){let i=r.gpu,o=r.cfg,c=o.backbone,s=Math.max(1,Math.min(4,Math.floor(a)));this.m=r,this.cacheLen=e,this.steps=t,this.batchSize=s,this.maxPatches=Math.min(4096,e),this.arena=new O(i);let d=f=>(this.ownedBufs.push(f),f);try{let f=s*c.num_kv_heads*e*128,l=(g,h)=>Array.from({length:g},(m,w)=>({k:d(i.f32(f,`${h}k${w}`)),v:d(i.f32(f,`${h}v${w}`))}));this.baseCaches=l(c.num_layers,"base"),this.resCaches=l(c.residual_layers,"res");let b=c.hidden_size,p=o.patch_size*o.feat_dim;this.lmH=d(i.f32(s*b,"lm_h")),this.resH=d(i.f32(s*b,"res_h")),this.x=d(i.f32(s*p,"x")),this.prefixCond=d(i.f32(s*p,"prefix_cond")),this.patches=d(i.f32(this.maxPatches*s*p,"patches")),this.noise=d(i.f32(this.maxPatches*s*p,"noise")),this.stopFlags=d(i.f32(this.maxPatches*s,"stop")),this.wordScores=d(i.f32(4*e,"word_scores")),this.schedule=sr(t==="fast"?16:t,n),this.tEmbs=d(i.f32(this.schedule.w.length*o.flow.hidden_size,"t_embs")),[this.flowProgram,this.arProgram]=r.ops.withArena(this.arena,()=>this.recordPatch(d))}catch(f){throw this.destroy(),f}}destroy(){for(let r of this.ownedBufs)this.m.gpu.release(r);this.ownedBufs=[],this.arena.destroy()}async buildTables(){if(this.tablesReady)return;let r=this.m,e=r.gpu,t=r.cfg.flow.hidden_size,n=this.schedule.w.length,a=new Float32Array(n*t);for(let f=0;f<n;f++)a.set(ir(t,this.schedule.t[f]),f*t);let i=e.upload(a,"sin_emb"),o=e.f32(n*t,"temb_h"),c=new O(e),s=new F,d=r.ops;d.withArena(c,()=>{d.linear(s,v(i,t),r.est.t1,v(o,t),n,{act:"silu"}),d.linear(s,v(o,t),r.est.t2,v(this.tEmbs,t),n)});try{await s.run(e)}finally{e.release(i),e.release(o),c.destroy()}this.tablesReady=!0}recordPatch(r){let e=this.m,t=e.ops,n=e.gpu,a=e.cfg,i=a.backbone,o=this.batchSize,c=i.hidden_size,s=a.flow.hidden_size,d=a.feat_dim,f=a.patch_size,l=new F,b=W=>{for(let re of Object.values(W))r(re);return W},p=r(n.f32(o*c,"stop_tmp")),g=r(n.f32(Math.max(4,o*2),"stop_logits"));t.linear(l,v(this.lmH,c),e.stopProj,v(p,c),o,{act:"silu",label:"stop_proj"}),t.linear(l,v(p,c),e.stopHead,v(g,2),o,{label:"stop_head"}),t.stop(l,g,this.stopFlags,o);let h=3+f+f,m=r(n.f32(2*o*h*s,"flow_ctx")),w=r(n.f32(2*o*h*s,"flow_seq")),y=r(n.f32(2*o*h*s,"flow_norm")),P=r(n.f32(2*o*h*d,"vel")),_=r(n.f32(o*f*s,"cond_tmp")),k=r(n.f32(o*f*s,"in_tmp")),B=b(e.scratch(e.decoder,2*o*h,2*o*e.decoder.heads*h*h)),x=v(m,s);t.linear(l,v(this.lmH,c),e.lmToDit,{buf:m,stride:h*s,off:0},o,{label:"lm_to_dit"}),t.linear(l,v(this.resH,c),e.resToDit,{buf:m,stride:h*s,off:s},o,{label:"res_to_dit"}),t.linear(l,v(this.prefixCond,d),e.est.condProj,v(_,s),o*f,{label:"cond_proj"}),t.copy(l,{buf:_,stride:f*s,off:0},{buf:m,stride:h*s,off:3*s},o,f*s),t.copy(l,{buf:_,stride:f*s,off:0},{buf:m,stride:h*s,off:(o*h+3)*s},o,f*s),t.copy(l,v(this.noise,0),v(this.x,0),1,o*f*d,{sm:o*f*d});let S=v(w,s),{w:z,dts:E,zero:A}=this.schedule,M=this.steps==="fast"?xe:void 0,Q=M&&r(n.f32(o*Ge*f*d,"flow_history"));for(let W=A;W<z.length;W++){let re=M?.get(W);M&&!re||(t.copy(l,x,S,2*o*h,s),t.copy(l,{buf:this.tEmbs,stride:0,off:W*s},{buf:w,stride:h*s,off:2*s},2*o,s),t.linear(l,v(this.x,d),e.est.inProj,v(k,s),o*f,{label:"flow_in"}),t.copy(l,{buf:k,stride:f*s,off:0},{buf:w,stride:h*s,off:(3+f)*s},o,f*s),t.copy(l,{buf:k,stride:f*s,off:0},{buf:w,stride:h*s,off:(o*h+3+f)*s},o,f*s),e.recordStack(l,e.decoder,S,v(y,s),B,{B:2*o,L:h,rope:e.localRope,ropePos:0,causal:!1,past:0}),t.linear(l,v(y,s),e.est.outProj,v(P,d),2*o*h,{label:"flow_out"}),re&&Q?nr(t,l,P,this.x,Q,re,o,h):t.guidance(l,P,this.x,3+f,o*h+3+f,z[W],E[W],o,h))}t.copy(l,v(this.x,0),v(this.patches,0),1,o*f*d,{dm:o*f*d}),t.copy(l,v(this.x,0),v(this.prefixCond,0),1,o*f*d);let J=l;l=new F;let L=a.encoder.hidden_size,N=r(n.f32(o*(f+1)*L,"enc_seq")),U=r(n.f32(o*f*L,"enc_in_tmp")),T=r(n.f32(o*(f+1)*L,"enc_norm")),ne=b(e.scratch(e.encoder,o*(f+1),o*e.encoder.heads*(f+1)*(f+1)));t.copy(l,v(e.enc.special,0),{buf:N,stride:(f+1)*L,off:0},o,L),t.linear(l,v(this.x,d),e.enc.inProj,v(U,L),o*f,{label:"enc_in"}),t.copy(l,{buf:U,stride:f*L,off:0},{buf:N,stride:(f+1)*L,off:L},o,f*L),e.recordStack(l,e.encoder,v(N,L),v(T,L),ne,{B:o,L:f+1,rope:e.localRope,ropePos:0,causal:!1,past:0,normRows:o===1?1:o*(f+1)});let V=r(n.f32(o*2*c,"cat"));t.linear(l,{buf:T,stride:(f+1)*L,off:0},e.encToLm,ue(v(V,2*c),c),o,{label:"enc_to_lm"});let Z=r(n.f32(o*c,"bx")),ee=r(n.f32(o*c,"bnorm")),se=b(e.scratch(e.base,o,o*e.base.heads*this.cacheLen));t.copy(l,ue(v(V,2*c),c),v(Z,c),o,c),e.recordStack(l,e.base,v(Z,c),v(ee,c),se,{B:o,L:1,rope:e.lmRope,ropePos:"buf",causal:!1,past:0,wordScores:this.wordScores,kv:{caches:this.baseCaches,len:this.cacheLen,pos:"buf",S:this.cacheLen}});let Le=r(n.f32(o*a.fsq_dim,"fsq"));t.linear(l,v(ee,c),e.fsqIn,v(Le,a.fsq_dim),o,{act:"fsq",fsqScale:a.fsq_scale,label:"fsq_in"}),t.linear(l,v(Le,a.fsq_dim),e.fsqOut,v(this.lmH,c),o,{label:"fsq_out"}),t.copy(l,v(this.lmH,c),v(V,2*c),o,c);let qe=r(n.f32(o*c,"rx")),Me=i.residual_no_rope?null:e.lmRope;return t.linear(l,v(V,2*c),e.fusion,v(qe,c),o,{label:"fusion"}),e.recordStack(l,e.residual,v(qe,c),v(this.resH,c),se,{B:o,L:1,rope:Me,ropePos:Me?"buf":0,causal:!1,past:0,kv:{caches:this.resCaches,len:this.cacheLen,pos:"buf",S:this.cacheLen}}),[J,l]}async prefill(r,e=0){let t=this.m,n=t.gpu,a=t.ops,i=t.cfg.backbone,o=i.hidden_size,c=r.length,s=0;if(s+c+1>this.cacheLen)throw new Error("text too long for the KV cache");let d=i.num_kv_heads,f=t.embed(r),l=n.f32(c*2*o,"enc_out"),b=n.f32(c*o,"res_out");try{let p=n.device.limits.maxStorageBufferBindingSize,g=Math.max(1,Math.min(256,Math.floor(p*.75/(t.base.heads*(s+c)*4))));if(e&&(e+2>c||e+1>g))throw Error("The speaker prompt does not fit the device.");let h=i.residual_no_rope?null:t.lmRope;for(let m=0;m<c;m+=g){let w=Math.min(g,c-m),y=s+m,P=y+w,_=n.upload(f.subarray(m*o,(m+w)*o),"prefill_x"),k=n.f32(w*o,"res_in"),B=t.scratch(t.base,w,t.base.heads*w*P),x=new O(n),S=new F,z=D(v(l,2*o),m),E=D(v(b,o),m);a.withArena(x,()=>{let A=m===0?e:0;if(A&&a.copy(S,D(v(_,o),1),ue(D(z,1),o),A,o),t.recordStack(S,t.base,v(_,o),z,B,{B:1,L:w,rope:t.lmRope,ropePos:y,causal:!0,past:y,wordScores:m+w===c?this.wordScores:void 0,kv:{caches:this.baseCaches,len:this.cacheLen,pos:y,S:P}}),A){let M=v(B.hn,t.cfg.fsq_dim);a.linear(S,D(z,1),t.fsqIn,M,A,{act:"fsq",fsqScale:t.cfg.fsq_scale}),a.linear(S,M,t.fsqOut,D(z,1),A)}a.linear(S,z,t.fusion,v(k,o),w,{label:"fusion"}),t.recordStack(S,t.residual,v(k,o),E,B,{B:1,L:w,rope:h,ropePos:h?y:0,causal:!0,past:y,kv:{caches:this.resCaches,len:this.cacheLen,pos:y,S:P}}),m+w===c&&(a.copy(S,{buf:l,stride:0,off:(c-1)*2*o},v(this.lmH,o),this.batchSize,o),a.copy(S,{buf:b,stride:0,off:(c-1)*o},v(this.resH,o),this.batchSize,o))});try{await S.run(n)}finally{for(let A of Object.values(B))n.release(A);n.release(_),n.release(k),x.destroy()}}if(this.batchSize>1){let m=d*this.cacheLen*128*4,w=n.buffer(m,"kv_bcast");try{let y=n.device.createCommandEncoder();for(let P of[this.baseCaches,this.resCaches])for(let _ of P)for(let k of[_.k,_.v]){y.copyBufferToBuffer(k,0,w,0,m);for(let B=1;B<this.batchSize;B++)y.copyBufferToBuffer(w,0,k,B*m,m)}n.device.queue.submit([y.finish()]),await n.device.queue.onSubmittedWorkDone()}finally{n.release(w)}}return n.write(this.prefixCond,0,new Float32Array(this.batchSize*t.cfg.patch_size*t.cfg.feat_dim)),{encOut:l,resOut:b,L:c}}catch(p){throw n.release(l),n.release(b),p}}setNoise(r){this.m.gpu.write(this.noise,0,r)}};var he=class u{gpu;ops;hop;in0w;in0b;in1;blocks=[];outA;outW;outB;latDim=64;constructor(r,e,t){this.gpu=r,this.ops=e,this.hop=t.reduce((n,a)=>n*a,1)}static async load(r,e,t,n,a){let i=new u(r,e,n),o=l=>C(t,"a.gen.vae."+l),c=l=>j(o(l)),s=l=>r.upload(c(l),l),d=l=>{let[b,p]=o(l+".weight").shape;return{fmt:"f32",N:b,K:p,w:s(l+".weight"),bias:s(l+".bias")}};i.in0w=s("conv_in_dw.weight"),i.in0b=s("conv_in_dw.bias"),i.in1=d("conv_in");for(let l=0;l<n.length;l++){let b="blk."+l+".",p=n[l],[g,h,m]=o(b+"up.weight").shape,w=c(b+"up.weight"),y=new Float32Array(w.length);for(let _=0;_<g;_+=32)for(let k=0;k<h;k++)for(let B=0;B<m;B++)for(let x=_;x<_+32;x++)y[(B*h+k)*g+x]=w[(x*h+k)*m+B];let P=[];for(let _=0;_<3;_++){let k=b+"res."+_+".";P.push({a0:s(k+"snake1.alpha"),w1:s(k+"conv1.weight"),b1:s(k+"conv1.bias"),dil:[1,3,9][_],a2:s(k+"snake2.alpha"),w3:d(k+"conv2")})}i.blocks.push({stride:p,cin:g,cout:h,srScale:s(b+"sr_scale"),srBias:s(b+"sr_bias"),upA:s(b+"snake.alpha"),up:{fmt:"f32",N:m*h,K:g,w:r.upload(y,b+"up")},upB:s(b+"up.bias"),res:P}),await r.device.queue.onSubmittedWorkDone(),a()}i.outA=s("post_snake.alpha");let f=c("conv_out.weight");return i.outW=r.upload(Float32Array.from(f,(l,b)=>f[b%32*7+Math.floor(b/32)]),"conv_out"),i.outB=s("conv_out.bias"),i}stream(r=8){return new Se(this,r)}},Se=class{voc;maxFrames;lat;audio;state=[];progs=new Map;bufs;hist=new Map;tails=[];vpos;constructor(r,e){let t=r.gpu;this.voc=r,this.maxFrames=e;let n=e,a=n*r.in1.N,i=n;for(let d of r.blocks)a=Math.max(a,i*d.cin,i*2*d.stride*d.cout,i*d.stride*d.cout),i*=d.stride;let o=d=>t.f32(a,d);this.bufs={x:o("voc_x"),t:o("voc_t"),y:o("voc_y"),z:o("voc_z")},this.lat=t.f32(n*r.latDim,"voc_lat"),this.audio=t.f32(n*r.hop,"voc_audio"),this.vpos=t.buffer(16,"voc_pos");let c=(d,f,l)=>{let b=t.f32(f*l,`hist_${d}`);return this.hist.set(d,b),this.state.push(b),b};c("in",6,r.latDim),r.blocks.forEach((d,f)=>{d.res.forEach((b,p)=>c(`${f}.${p}`,6*b.dil,d.cout));let l=t.f32(d.stride*d.cout,`tail_${f}`);this.tails.push(l),this.state.push(l)}),c("out",6,r.blocks[r.blocks.length-1].cout);let s=0;for(let[,d]of this.hist)s=Math.max(s,d.size/4);this.bufs.histTmp=t.f32(s,"hist_tmp")}reset(){let r=this.voc.gpu.device.createCommandEncoder();for(let e of this.state)r.clearBuffer(e);this.voc.gpu.device.queue.submit([r.finish()])}program(r,e){let t=this.progs.get(r);t||this.progs.set(r,t=new Map);let n=t.get(e??null);return n||(n=this.record(r,e),t.set(e??null,n)),n}record(r,e){if(r>this.maxFrames)throw new Error(`chunk of ${r} frames > maxFrames ${this.maxFrames}`);let t=this.voc,n=t.ops,a=new F,{x:i,t:o,y:c,z:s,histTmp:d}=this.bufs,f=t.latDim;e&&n.copy(a,v(e,0),v(this.lat,f),1,r*f,{sm:4*f,pos:this.vpos}),n.dwconv(a,this.lat,this.hist.get("in"),t.in0w,t.in0b,o,r,f,1),n.histUpdate(a,this.lat,this.hist.get("in"),d,r,f,6),n.linear(a,v(o,f),t.in1,v(i,t.in1.N),r,{label:"voc_in1"});let l=r;t.blocks.forEach((p,g)=>{n.snake(a,i,o,l*p.cin,p.cin,p.upA,[p.srScale,p.srBias]),n.linear(a,v(o,p.cin),p.up,v(s,p.up.N),l,{label:`voc_up${g}`}),n.overlapAdd(a,s,this.tails[g],p.upB,i,l,p.stride,p.cout),n.copy(a,{buf:s,stride:0,off:(l-1)*p.up.N+p.stride*p.cout},v(this.tails[g],0),1,p.stride*p.cout),l*=p.stride,p.res.forEach((h,m)=>{let w=this.hist.get(`${g}.${m}`);n.snake(a,i,o,l*p.cout,p.cout,h.a0),n.dwconv(a,o,w,h.w1,h.b1,c,l,p.cout,h.dil),n.histUpdate(a,o,w,d,l,p.cout,6*h.dil),n.snake(a,c,o,l*p.cout,p.cout,h.a2),n.linear(a,v(o,p.cout),h.w3,v(i,p.cout),l,{acc:!0,label:`voc_res${g}${m}`})})});let b=t.blocks[t.blocks.length-1].cout;return n.snake(a,i,o,l*b,b,t.outA),n.outconv(a,o,this.hist.get("out"),t.outW,t.outB,this.audio,l,b),n.histUpdate(a,o,this.hist.get("out"),d,l,b,6),a}setSourcePatch(r){this.voc.gpu.write(this.vpos,0,new Uint32Array([0,r,0,0]))}async decode(r,e){let t=this.voc.gpu,n=this.voc.latDim,a=r.length/n,i=new Float32Array(a*this.voc.hop);for(let o=0;o<a;o+=this.maxFrames){if(e?.aborted)return new Float32Array(0);let c=Math.min(this.maxFrames,a-o);if(t.write(this.lat,0,r.subarray(o*n,(o+c)*n)),await this.program(c).run(t),e?.aborted)return new Float32Array(0);i.set(await t.readF32(this.audio,c*this.voc.hop),o*this.voc.hop)}return i}};function me(u,{b:r,a:e}){let[t,n,a]=r.map(f=>f/e[0]),[,i,o]=e.map(f=>f/e[0]),c=new Float64Array(u.length),s=0,d=0;for(let f=0;f<u.length;f++){let l=u[f],b=t*l+s;s=n*l-i*b+d,d=a*l-o*b,c[f]=b}return c}function Sr(u,r){let t=2*u/r,n=4*Math.tan(Math.PI*t/2),a=-Math.SQRT1_2,i=Math.SQRT1_2,o=a*a+i*i,c=n*a/o,s=-n*i/o,d=1/(a*a+i*i),f=4,l=f+c,b=f-c,p=b*b+s*s,g=(l*b-s*s)/p,h=(s*b+l*s)/p,m=d*f*f/p;return{b:[m,-2*m,m],a:[1,-2*g,g*g+h*h]}}function ur(u,r,e,t,n){let a=10**(r/40),i=2*Math.PI*(t/n),o=Math.sin(i)/(2*e),c=Math.cos(i);return u==="high_shelf"?{b:[a*(a+1+(a-1)*c+2*Math.sqrt(a)*o),-2*a*(a-1+(a+1)*c),a*(a+1+(a-1)*c-2*Math.sqrt(a)*o)],a:[a+1-(a-1)*c+2*Math.sqrt(a)*o,2*(a-1-(a+1)*c),a+1-(a-1)*c-2*Math.sqrt(a)*o]}:{b:[(1+c)/2,-(1+c),(1+c)/2],a:[1+o,-2*c,1-o]}}function Ur(u){let r=Math.round(u);return Math.abs(u%1)===.5&&r%2!==0?r-1:r}function cr(u,r){let e=me(me(u,ur("high_shelf",4,1/Math.SQRT2,1500,r)),ur("high_pass",0,.5,38,r)),t=.4,n=1-.75,a=e.length/r,i=Ur((a-t)/(t*n))+1,o=new Float64Array(i),c=new Float64Array(i);for(let p=0;p<i;p++){let g=Math.trunc(t*(p*n)*r),h=Math.trunc(t*(p*n+1)*r),m=0;for(let w=g;w<Math.min(h,e.length);w++)m+=e[w]*e[w];o[p]=1/(t*r)*m,c[p]=-.691+10*Math.log10(o[p])}let s=p=>p.length?p.reduce((g,h)=>g+o[h],0)/p.length:NaN,d=[...c.keys()].filter(p=>c[p]>=-70),f=-.691+10*Math.log10(s(d))-10,l=[...c.keys()].filter(p=>c[p]>f&&c[p]>-70),b=s(l);return-.691+10*Math.log10(Number.isNaN(b)?0:b)}function fr(u,r){if(u.length>=r)return u;let e=new Float64Array(r);return e.set(u),e}function Ar(u,r=32,e=12){let t=new Float64Array(u.length),n=u.length-1;for(let a=0;a<u.length;a++){let i=1/0;for(let o=a-r;o<=a+e;o++)i=Math.min(i,u[Math.min(n,Math.max(0,o))]);t[a]=i}return t}function zr(u,r,e){let t=Math.trunc(e*r+.5),n=Array.from({length:2*t+1},(c,s)=>Math.exp(-.5/(r*r)*(s-t)**2)),a=n.reduce((c,s)=>c+s,0),i=new Float64Array(u.length),o=u.length-1;for(let c=0;c<u.length;c++){let s=0;for(let d=0;d<n.length;d++)s+=n[d]/a*u[Math.min(o,Math.max(0,c+d-t))];i[c]=s}return i}function dr(u,r=48e3,e=-16){let t=Float64Array.from(u),n=0;for(let y of t)n=Math.max(n,Math.abs(y));if(n<.001)return Float32Array.from(t);let a=me(t,Sr(72,r)),i=2*Math.PI*2700/r,o=10**(1/40),c=Math.sin(i)/1.6,s=-2*Math.cos(i);a=me(a,{b:[1+c*o,s,1-c*o],a:[1+c/o,s,1-c/o]});let d=Math.round(r*.4),f=cr(fr(a,d),r),l=Number.isFinite(f)&&f>-55?Math.min(24,e-f):0,b=Math.trunc(r/1e3),p=new Float64Array(Math.ceil(a.length/b));for(let y=0;y<a.length;y++)p[y/b|0]=Math.max(p[y/b|0],Math.abs(a[y]));let g=10**(-1.35/20),h=a;for(let y=0;y<3;y++){let P=10**(l/20),_=p.map(x=>Math.min(0,20*Math.log10(g/Math.max(x*P,1e-9)))),k=!1;for(let x=0;x<_.length;x++)if(_[x]<0){k=!0;break}if(k){let x=zr(Ar(_),4,2.5);h=new Float64Array(a.length);let S=x.length-1;for(let z=0;z<a.length;z++){let E=z/b,A=Math.floor(E),M=A>=S?x[S]:x[A]+(x[A+1]-x[A])*(E-A);h[z]=a[z]*10**((l+M)/20)}}else h=a.map(x=>x*P);let B=cr(fr(h,d),r);if(!Number.isFinite(B)||!Number.isFinite(f)||f<=-55||l>=24||e-B<.06)break;l=Math.min(24,l+e-B)}let m=0;for(let y of h)m=Math.max(m,Math.abs(y));let w=m>g?g/m:1;return Float32Array.from(h,y=>y*w)}function lr(u){let r=u.fields.get("tokenizer.ggml.tokens").prefix,e=u.fields.get("tokenizer.ggml.scores").prefix,t=new DataView(r.buffer,r.byteOffset,r.length),n=new DataView(e.buffer,e.byteOffset,e.length),a=new Map,i=new TextDecoder("utf-8",{fatal:!0}),o=0;for(let c=0;c<73448;c++){let s=t.getUint32(o,!0);o+=8,a.set(i.decode(r.subarray(o,o+s)),c),o+=s}return(c,s)=>{let d=c.trim().replace(/\s+/gu," ");if(!d||d.length>400)throw Error("Use one to 400 characters.");let f=[..."▁"+d.replaceAll(" ","▁")],l=new TextEncoder;for(let p=0;p<f.length;p++)if(!a.has(f[p])){let g=Array.from(l.encode(f[p]),h=>"<0x"+h.toString(16).padStart(2,"0").toUpperCase()+">");f.splice(p,1,...g),p+=g.length-1}for(;f.length>1;){let p=-1e9,g=-1;for(let h=0;h+1<f.length;h++){let m=a.get(f[h]+f[h+1]);if(m===void 0)continue;let w=n.getFloat32(m*4,!0);w>p&&(p=w,g=h)}if(g===-1)break;f.splice(g,2,f[g]+f[g+1])}let b=f.map(p=>a.get(p)??0);if(b.length>250)throw Error("That is a long line. Try a shorter sentence.");return{ids:[...Array.from({length:s.count},(p,g)=>s.start+g),...b,101],count:b.length}}}var Lr=[[13,15,26,6],[17,29,16,24]];function pr(u,r,e){let t=[u,r,u^r^466688986],n=new Uint32Array(e),a=Math.ceil(e/2);for(let i=0;i<a;i++){let o=i+u|0,c=(i+a===e?0:i+a)+r|0;for(let s=1;s<=5;s++){for(let d of Lr[s-1&1])o=o+c|0,c=(c<<d|c>>>32-d)^o;o=o+t[s%3]|0,c=c+t[(s+1)%3]+s|0}n[i]=o,i+a<e&&(n[i+a]=c)}return n}var I=Math.fround,qr=[303697567e-18,293243101e-16,122150334e-14,284108955e-13,.000393552968,.00302698812,.00483185798,-.264646143,.840016484].map(I),Mr=[543877832e-17,143285448e-15,122774793e-14,112963626e-15,-56153076e-12,-.000147697632,.00231468678,.0115392581,-.232015476,.886226892].map(I);function $r(u){let r=I(Math.log(I(1-u*u))),e=0;for(let t of r<-6.125?qr:Mr)e=I(e*r+t);return I(u*e)}var ze=new Float32Array(1),Ae=new Uint32Array(ze.buffer);function Tr(u){return ze[0]=u,Ae[0]+32767+(Ae[0]>>>16&1)>>>16}function Ue(u){return Ae[0]=Tr(u)<<16,ze[0]}function br(u,r){if(!Number.isSafeInteger(u)||u<0||u>4294967295)throw new RangeError("Use a seed from 0 to 4294967295.");let e=pr(0,u,4),t=pr(e[2],e[3],r),n=new Float32Array(r),a=1-2**-24,i=Ue(Math.SQRT2);for(let o=0;o<r;o++){let c=I(Math.min(a,I(t[o])/4294967296)*2-a);n[o]=Ue(i*Ue($r(c)))}return n}var H=7680,hr=256,Cr=48e3;async function mr(u,r,e,t){let n=u.device;n.pushErrorScope("out-of-memory"),n.pushErrorScope("validation");let a=lr(r),i=new le(u),o=await pe.load(u,i,r,e,t),s=(await he.load(u,i,e,o.cfg.vocoder_rates,t)).stream(4);r.tensors.clear(),e.tensors.clear(),await n.queue.onSubmittedWorkDone();let d=await n.popErrorScope();if(await n.popErrorScope())throw Error("Insufficient graphics memory. Close other tabs and retry.");if(d)throw Error("WebGPU could not load the voice. "+d.message);let l;return async function(p,g,h,m,w,y){let P=performance.now(),_=p.embeddings.length/1152;if(!Number.isInteger(_)||_<15||_>77)throw Error("Invalid voice card.");let k={name:p.name,start:o.cfg.backbone.vocab_size,count:_},B=a(g,k),{ids:x}=B,S=Math.min(250,6*B.count+16),z=x.length+S+4<=512?512:1024;(!l||l.steps!==m||l.cacheLen!==z)&&(l?.destroy(),l=void 0,l=new be(o,z,m)),await l.buildTables(),w.throwIfAborted(),l.setNoise(br(h,S*hr)),o.replaceRows(p.embeddings);try{let U=await l.prefill(x,_-2);u.release(U.encOut),u.release(U.resOut)}finally{o.replaceRows(new Uint8Array)}s.reset();let E=s.program(4),A=new Float32Array(S*H),M=n.createBuffer({size:(H+1)*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}),Q=0,J=0;try{for(let U=0;U<S;U++){w.throwIfAborted(),i.setPos(x.length+U,U);let T=n.createCommandEncoder(),ne=T.beginComputePass();l.flowProgram.encode(ne),ne.end(),T.copyBufferToBuffer(l.x,0,s.lat,0,hr*4);let V=T.beginComputePass();E.encode(V),V.end(),T.copyBufferToBuffer(l.stopFlags,U*4,M,0,4),T.copyBufferToBuffer(s.audio,0,M,4,H*4);let Z=T.beginComputePass();l.arProgram.encode(Z),Z.end(),n.queue.submit([T.finish()]),await M.mapAsync(GPUMapMode.READ);let ee=M.getMappedRange(),se=new Uint32Array(ee,0,1)[0];if(A.set(new Float32Array(ee,4,H),U*H),M.unmap(),w.throwIfAborted(),U||(Q=performance.now()-P),y(A.slice(U*H,(U+1)*H),U+1),U>2&&se===1){J=U+1;break}}}finally{M.destroy()}if(!J)throw Error("The voice missed a stopping point. Try a shorter line.");let L=dr(A.slice(0,J*H)),N=0;for(let U of L)N=Math.max(N,Math.abs(U));if(!Number.isFinite(N)||N<.001)throw Error("Silent or unstable speech. Try another line.");return{pcm:L,first:Q,ms:performance.now()-P,seconds:L.length/Cr}}}var ge=we.speak,R=(u,r=[])=>self.postMessage(u,{transfer:r}),ve,ae,Y,gr=!1,X="";function vr(){let u=ve;ve=void 0,ae=void 0,u?.destroy()}async function Wr(u,r){let e=(s,d,f=ge)=>{r.throwIfAborted(),R({type:"progress",portion:s,label:d,loaded:f,total:ge})};if(e(0,"Checking WebGPU",0),!navigator.gpu)throw Error("WebGPU is unavailable. Try desktop Chrome or Edge with hardware acceleration.");let t=await ie.create(navigator.gpu);ve=t;function n(s){ve!==t||X||(X=s,Y?Y.abort():(vr(),R({type:"error",kind:"lost",message:s})))}t.device.lost.then(s=>{s.reason!=="destroyed"&&n("The graphics device disconnected. Close other tabs and retry.")}),t.device.addEventListener("uncapturederror",s=>n(s.error.message)),e(0,"Loading Caramel",0);let a=await Re("speak",u,r,s=>e(.88*s/ge,"Loading Caramel",s),s=>e(.88+.06*s,"Preparing weights"));gr=a.cached;let{main:i,audio:o}=a,c=0;ae=await mr(t,i,o,()=>e(.94+.06*Math.min(1,++c/48),"Preparing WebGPU")),e(1,"Ready")}self.onmessage=async({data:u})=>{if(u.kind==="cancel"){Y?.abort();return}if(Y){R({type:"error",kind:u.kind,message:"An operation is already in progress."});return}Y=new AbortController;let r=Y.signal;X="";try{if(u.kind==="load")ae||await Wr(u.base??"./model/",r),r.throwIfAborted(),R({type:"ready",cached:gr,total:ge});else{if(!ae)throw Error("Load Caramel before playing a voice.");let e=await ae(u.voice,u.text,u.seed??42,u.steps??"fast",r,(t,n)=>R({type:"chunk",pcm:t,n},[t.buffer]));r.throwIfAborted(),R({type:"audio",...e},[e.pcm.buffer])}}catch(e){(X||u.kind==="load")&&vr(),X?R({type:"error",kind:"lost",message:X}):r.aborted?R({type:"cancelled"}):R({type:"error",kind:u.kind,message:e instanceof Error?e.message:String(e)})}finally{Y=void 0}};})();
