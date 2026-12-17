#!/usr/bin/env python3
# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Run Caramel-2 on stock llama.cpp. Downloads are SHA-256 checked before use.

Caramel-2 by Cloudy (https://cloudy.so), copyright 2026 Cloudy Softwares Inc.,
distilled from VoxCPM2 by OpenBMB. Independent GGUF conversion. Apache-2.0.
Keep the upstream NOTICE and LICENSE when redistributing models or derivatives.
https://github.com/infinityscroll/caramel-2-gguf
"""

from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import platform
import re
import struct
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path

BUILD = "b13414"
RUNTIME_URL = f"https://github.com/ggml-org/llama.cpp/releases/download/{BUILD}"
RELEASE = "https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0"
RUNTIMES = {
    "macos-arm64": (17717571, "59ab463eb8f8689673c3911c7ed8604a014131d947b7630b70f24caf12856fea"),
    "ubuntu-arm64": (20015949, "6f8c8766800820f8ad40326843debbe6543c0ef96b8977d5c6f515b40af88898"),
    "ubuntu-x64": (24616746, "cbf091dcff7f56b996a7e7d070c3d3a8c0b67ba05de0e35bcf5b49df870a651f"),
    "win-cpu-arm64": (15384708, "cd789bd2fbb9e8c53d73de4b394a61fc311094170f67e7136b975289a5929640"),
    "win-cpu-x64": (27547443, "6bea04a00cd09c1fc8f9a32c601bd167f7c849a1a8caaeaccd8a7f60f8d731d5"),
}
WEIGHTS = (
    ("caramel-2-Q4_0.gguf", 316952320, "7062ce938e8fd2f60ec81f16a7d88e0fe399a4328887bce99fbfdd499bf46809"),
    (
        "mmproj-caramel-2-Q4_0.gguf",
        640129920,
        "4c12edde3008d8fd76e240c0f008d5ca5cec4ed8f4bf87628a71e04370a6be67",
    ),
)


def detect():
    os_name = {"Windows": "win-cpu", "Linux": "ubuntu", "Darwin": "macos"}.get(platform.system())
    machine = platform.machine().lower()
    suffix = {"arm64": "arm64", "aarch64": "arm64", "x86_64": "x64", "amd64": "x64"}.get(machine)
    key = f"{os_name}-{suffix}"
    if key not in RUNTIMES:
        raise ValueError("No pinned llama.cpp for this platform. Use --bin-dir with your own build.")
    return key


def verified(path, size, sha):
    if not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == sha


def fetch(cache, url, size, sha, offline=False):
    name = url.rsplit("/", 1)[-1]
    path = cache / name
    if verified(path, size, sha):
        return path
    if path.exists() or path.is_symlink():
        raise ValueError(f"Unexpected checksum at {path}. Choose a clean --cache.")
    if offline:
        raise ValueError(f"Missing {path}. Run once without --offline.")
    cache.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(path.suffix + ".part")
    if part.is_symlink():
        raise ValueError(f"Unexpected symlink at {part}")
    print(f"Downloading {name} from GitHub ({size / 1e6:.0f} MB)", flush=True)
    for attempt in range(3):
        if verified(part, size, sha):
            break
        start = part.stat().st_size if part.exists() else 0
        if start >= size:
            raise ValueError(f"Invalid checksum at {part}. Choose a clean --cache.")
        headers = {"Range": f"bytes={start}-"} if start else {}
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as r:
                if r.status == 200:
                    start = 0
                elif r.status != 206 or not r.headers.get("Content-Range", "").startswith(f"bytes {start}-"):
                    raise ValueError(f"Unexpected server range for {name}")
                mark = start
                with part.open("ab" if start else "wb") as f:
                    while block := r.read(1 << 20):
                        if f.tell() + len(block) > size:
                            raise ValueError(f"Download larger than expected for {name}")
                        f.write(block)
                        if f.tell() - mark >= 64 << 20:
                            mark = f.tell()
                            print(f"  {mark / size:.0%}", flush=True)
            if not verified(part, size, sha):
                raise OSError(f"Incomplete or invalid file at {part}")
            break
        except (OSError, http.client.HTTPException):
            if attempt == 2:
                raise
            time.sleep(2**attempt)
    part.replace(path)
    return path


def runtime(cache, name, directory, offline=False):
    win = name.startswith("win-")
    suffix = ".zip" if win else ".tar.gz"
    url = f"{RUNTIME_URL}/llama-{BUILD}-bin-{name}{suffix}"
    path = fetch(cache, url, *RUNTIMES[name], offline=offline)
    if win:
        with zipfile.ZipFile(path) as z:
            z.extractall(directory)
        return directory
    with tarfile.open(path) as tar:
        tar.extractall(directory, filter="data")
    return directory / f"llama-{BUILD}"


def models(cache, offline=False, custom=None):
    if custom:
        paths = [custom / name for name, _, _ in WEIGHTS]
        if not all(p.is_file() for p in paths):
            raise ValueError(f"Expected the two Caramel-2 Q4_0 files under {custom}")
        return paths
    return [fetch(cache, f"{RELEASE}/{name}", size, sha, offline) for name, size, sha in WEIGHTS]


def arguments(main, audio, cpu):
    args = ["-m", main, "-mm", audio, "-c", "2048", "--offline", "-t", str(min(os.cpu_count() or 2, 6))]
    if cpu:
        args.extend(["-ngl", "0", "--no-mmproj-offload"])
    return args


def save(src, output):
    # Copy only completed renders. Never replace another take.
    if not src.is_file() or src.stat().st_size < 48:
        raise ValueError("llama-tts returned no WAV")
    if not output:
        output = Path("speech.wav")
        count = 1
        while output.exists() or output.is_symlink():
            count += 1
            output = Path(f"speech-{count}.wav")
    with output.open("xb") as f:
        f.write(src.read_bytes())
    print(f"Wrote {output.resolve()}", flush=True)


def voice_info(model, audio):
    """Read only the small metadata prefix written by bake.py, never the tensor data."""

    def header(path):
        with path.open("rb") as f:
            data = f.read(65536)
        if not data.startswith(b"GGUF"):
            raise ValueError("Expected a GGUF file")
        return data

    def field(data, name, prefix, length):
        key = struct.pack("<Q", len(name)) + name + prefix
        start = data.find(key)
        if start < 0:
            raise ValueError("Missing Caramel metadata. Use a released pair or a pair created by bake.py.")
        start += len(key)
        return data[start : start + length]

    def pair(data):
        return field(data, b"caramel.pair_id", struct.pack("<IQ", 8, 16), 16)

    a, b = header(model), header(audio)
    if pair(a) != pair(b) or not re.fullmatch(b"[0-9a-f]{16}", pair(a)):
        raise ValueError("The two GGUF files come from different exports.")
    chunk = field(a, b"caramel.voices", struct.pack("<II", 9, 8), 256)
    count = int.from_bytes(chunk[:8], "little")
    names = []
    pos = 8
    if not 1 <= count <= 4:
        raise ValueError("Invalid preset count")
    for _ in range(count):
        size = int.from_bytes(chunk[pos : pos + 8], "little")
        name = chunk[pos + 8 : pos + 8 + size]
        if size != len(name) or not re.fullmatch(b"[a-z][a-z0-9_-]{0,23}", name):
            raise ValueError("Invalid built-in preset name")
        names.append(name.decode("ascii"))
        pos += 8 + size
    full = field(b, b"clip.has_audio_encoder", struct.pack("<I", 7), 1) == b"\x01"
    return names, full


def serve_args(directory, names, full, port):
    web = directory / "app"
    web.mkdir()
    page = STUDIO.replace("__PRESETS__", json.dumps(names)).replace("__FULL__", json.dumps(full))
    (web / "index.html").write_text(page, encoding="utf-8")
    return [
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
        "-np",
        "1",
        "-a",
        "caramel-2",
        "--path",
        web,
        "--cors-origins",
        "localhost",
    ]


STUDIO = r"""<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; media-src blob:; img-src data:; base-uri 'none'; form-action 'none'">
<link rel="icon" href="data:,">
<title>Caramel-2 · Local speech</title>
<style>
*{box-sizing:border-box} [hidden]{display:none!important}
:root{color:#21211e;background:#f6f5ef;font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
body{max-width:852px;padding:0 26px 30px;margin:auto}
button,select,a,textarea,input{font:inherit;color:inherit}
button,a,select,label.file{cursor:pointer;touch-action:manipulation}
button,a,select,label.file{border:1px solid #d8d8cf;border-radius:9px;text-decoration:none;background:white;font-weight:600;padding:10px 15px}
button:hover,a:hover,select:hover,label.file:hover{border-color:#222}
button:disabled,select:disabled{opacity:.55;cursor:default}
:focus-visible{outline:3px solid #106cb1;outline-offset:3px}
header,footer,.row,.tools,.voices,.actions,.output{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
header,footer,.row{justify-content:space-between}
header{margin:32px auto 65px}
strong{font-size:22px;letter-spacing:-1px;display:inline-flex;align-items:center;gap:9px}
svg{vertical-align:middle}
.small,footer,.file,#fileName,#state{font-size:14px;color:#60615b}
.dot{background:#438256;width:9px;height:9px;border-radius:50%;display:inline-block;margin-right:4px}
h1{font-size:clamp(32px,6vw,52px);letter-spacing:-.055em;line-height:1.1;margin:0 0 22px}
section{border:1px solid #ddddd3;border-radius:18px;background:white;box-shadow:0 3px 12px #3331;padding:22px}
textarea{padding:0 0 10px;width:100%;min-height:165px;resize:vertical;font-size:21px;letter-spacing:-.35px;border:0;line-height:1.45;background:white}
#count{font:12px ui-monospace,monospace;color:#666}
#load{padding:6px 10px;font-size:13px}
.tools{border-top:1px solid #e6e6dd;margin-top:14px;padding-top:18px;justify-content:space-between}
select,#clip{padding:10px 9px;font-size:15px}
#go{background:#ff622d;border:1px solid transparent;color:#1c1c17;padding:11px 22px;min-width:115px}
#go:hover{background:#ff7a4b}
#stop{background:#252522;color:white}
#refPanel{margin-top:14px;background:#fbf8ec;border-radius:9px;padding:14px;font-size:14px}
#refPanel input{width:100%;margin:8px auto}
#state{min-height:1.5em;margin:14px 2px}
#state.error{color:#ab331a}
.output{background:#252520;border-radius:14px;padding:14px 16px;margin:0 auto 18px}
.output audio{flex:1;min-width:200px;height:40px}
.output a{border-color:transparent;font-size:14px}
#previous{list-style:none;margin:18px 0;padding:0}
#previous li{border-top:1px solid #d9d9d0;padding:10px 0}
#previous span{flex:1;min-width:9em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}
#previous audio{width:200px;height:36px}
#previous a{padding:6px 9px;font-size:13px}
footer{margin-top:36px;padding-top:17px;border-top:1px solid #dbdbd1}
@media(max-width:600px){body{padding:0 14px 24px}header{margin:21px auto 38px}section{padding:16px}
  textarea{font-size:18px}select,#go,#stop{font-size:16px;flex:auto}.actions,.voices,.output a{width:100%;text-align:center}
  #previous audio{width:100%;order:-1}.output audio{width:100%}h1{margin-bottom:15px}strong{font-size:20px}}
</style>
<header>
<strong><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#ff622d"/>
<path d="M6 14v5m5-10v14m5-17v20m5-16v12m5-9v6" stroke="#171714" stroke-width="2.4" stroke-linecap="round"/></svg>Caramel-2</strong>
<span class="small"><i class="dot"></i> Local · 48 kHz</span>
</header>
<main>
<h1>What should I say?</h1>
<section>
<textarea id="text" aria-label="English text to read" spellcheck="true" maxlength="12000" placeholder="Type a line or open a text file.">The train leaves in ten minutes.</textarea>
<div class="row"><button id="load">Open text file</button>
<input type="file" id="txt" hidden accept="text/plain,.txt,.md"><span id="count"></span></div>
<div class="tools">
<div class="voices"><select id="speaker" aria-label="Voice"></select>
<select id="steps" aria-label="Flow steps"><option value="10">Standard</option><option value="5">Fast</option></select></div>
<div class="actions">
<button id="stop" hidden>Stop</button>
<button id="go" title="Control or Command + Enter">▶ &nbsp;Speak</button>
</div>
</div>
<div id="refPanel" hidden>Pick 2–12 seconds of clean speech from one speaker you have permission to use.
<input type="file" id="clip" aria-label="Reference WAV" accept=".wav,audio/wav">
<span>Only this local server receives the clip. Each segment uses the recording again.</span></div>
</section>
<p id="state" role="status">Ready. Short English sentences work best.</p>
<div class="output" id="latest" hidden>
<audio id="player" controls preload="metadata"></audio>
<a id="download" download="speech.wav">Save WAV ↓</a>
</div>
<ol id="previous" aria-label="Earlier takes"></ol>
</main>
<footer><span>Caramel-2 by Cloudy · llama.cpp</span><span>Closing this tab clears the takes.</span></footer>
<script>
"use strict";
const $ = id => document.getElementById(id);
const presets = __PRESETS__, full = __FULL__;
const rate = 48000, controls = ['speaker','txt','text','load','steps','go','clip'];
const title = name => name[0].toUpperCase() + name.slice(1);
for (const v of presets) $('speaker').add(new Option(title(v), v));
if (full) $('speaker').add(new Option('Use a WAV…', 'reference'));
$('speaker').onchange = () => { $('refPanel').hidden = $('speaker').value !== 'reference' };
function statusText(text, error=false){
  $('state').textContent = text; $('state').classList.toggle('error',error);
}
function count(){ $('count').textContent = $('text').value.length.toLocaleString() + ' / 12,000' }
$('text').oninput = count; count();
$('load').onclick = () => $('txt').click();
$('txt').onchange = async () => {
  const f = $('txt').files[0]; if(!f) return;
  $('txt').value = '';
  if(f.size > 48000) return statusText('Use a shorter text file (12,000 characters).',true);
  try{
    const text = await f.text();
    if(text.length > 12000 || text.includes('\0')) throw Error('Choose plain text up to 12,000 characters.');
    $('text').value = text; count(); statusText('Loaded ' + f.name + '.');
  } catch(e){ statusText(e.message,true) }
};
function split(text){
  const result = [];
  for (const line of text.trim().split(/\n+/)){
    let s = line.trim().replace(/\s+/g, ' ');
    if(!s) continue;
    while(s.length > 150){
      const candidates = [...s.slice(0,151).matchAll(/[.!?](?:["”’])?\s/g)];
      const end = candidates.at(-1);
      let i = end ? end.index + end[0].length : s.lastIndexOf(' ',150);
      if(i < 1) i = 150;
      result.push(s.slice(0,i).trim()); s = s.slice(i).trim();
    }
    if(s) result.push(s);
  }
  return result;
}
function wav(pieces, size){
  const header = new DataView(new ArrayBuffer(44));
  function tag(offset, word){ for(let i=0; i<word.length; i++) header.setUint8(offset+i,word.charCodeAt(i)) }
  tag(0,'RIFF'); header.setUint32(4,36+size,true); tag(8,'WAVEfmt ');
  header.setUint32(16,16,true); header.setUint16(20,1,true); header.setUint16(22,1,true);
  header.setUint32(24,rate,true); header.setUint32(28,2*rate,true);
  header.setUint16(32,2,true); header.setUint16(34,16,true); tag(36,'data'); header.setUint32(40,size,true);
  return new Blob([header,...pieces],{type:'audio/wav'});
}
let n = 0, previousLabel = '', controller, context;
const tempUrls = [];
function saveTake(blob,label){
  if(n){
    const li = document.createElement('li'), caption = document.createElement('span');
    li.className = "row"; caption.textContent = previousLabel;
    const player = document.createElement('audio');
    player.controls = true; player.src = $('player').src; player.preload = 'none';
    li.append(caption,player,$('download').cloneNode(true));
    li.lastElementChild.removeAttribute('id'); $('previous').prepend(li);
    while($('previous').children.length > 4){
      $('previous').lastElementChild.remove(); URL.revokeObjectURL(tempUrls.shift());
    }
  }
  const url = URL.createObjectURL(blob); tempUrls.push(url);
  $('latest').hidden = false; $('player').src = url; $('download').href = url;
  $('download').download = 'caramel-' + (++n) + '.wav'; previousLabel = label;
}
function busy(value){
  for (const id of controls) $(id).disabled = value;
  $('stop').hidden = !value; $('go').hidden = value;
}
async function readRef(ctx, file){
  if(!file || file.size > 16000000 || !/\.wav$/i.test(file.name)) throw Error('Choose a WAV under 16 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...bytes.slice(0,4)) !== 'RIFF' || String.fromCharCode(...bytes.slice(8,12)) !== 'WAVE')
    throw Error('Choose a valid WAV recording.');
  const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
  if(decoded.duration < 2 || decoded.duration > 12) throw Error('Use a WAV between 2 and 12 seconds.');
  let s = '';
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}

async function speak(){
  if(controller) return;
  const lines = split($('text').value), voice = $('speaker').value;
  if(!lines.length) return statusText('Type something to read.',true);
  if(lines.length > 160) return statusText('Too many separate lines. Use at most 160 sections.',true);
  for (const a of document.querySelectorAll('audio')) a.pause();
  const abort = new AbortController(); controller = abort;
  const signal = abort.signal, pieces = [];
  let size = 0, next = 0, ctx, sample;
  busy(true); statusText('Preparing audio…');
  try{
    ctx = new AudioContext(); context = ctx;
    await Promise.race([ctx.resume().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,1500))]);
    signal.throwIfAborted();
    const live = ctx.state === 'running';
    for(let attempt=0; attempt<180; attempt++){
      const health = await fetch('/health',{signal,cache:'no-store'});
      if(health.ok) break;
      if(health.status !== 503 || attempt === 179) throw Error('Server unavailable. Check the terminal.');
      statusText('Loading the model…');
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    if(voice === 'reference') sample = await readRef(ctx,$('clip').files[0]);
    function push(bytes){
      if(!bytes.length) return;
      size += bytes.length;
      if(size > rate * 2 * 1800) throw Error('The take is over 30 minutes. Use a shorter passage.');
      pieces.push(bytes);
      if(!live) return;
      const buffer = ctx.createBuffer(1,bytes.length/2,rate);
      const data = buffer.getChannelData(0);
      const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      for(let j=0;j<data.length;j++) data[j]=view.getInt16(j*2,true)/32768;
      const source = ctx.createBufferSource();
      source.buffer = buffer; source.connect(ctx.destination);
      if(next <= ctx.currentTime) next = ctx.currentTime + 0.10;
      source.start(next); next += buffer.duration;
    }
    for (const [i, input] of lines.entries()){
      signal.throwIfAborted();
      if(i) push(new Uint8Array(14400));
      const part = 'Section ' + (i+1) + ' of ' + lines.length;
      statusText(part + ' · Generating…');
      const response = await fetch('/v1/audio/speech',{
        method:'POST', headers:{'Content-Type':'application/json'}, signal,
        body:JSON.stringify({model:'caramel-2',voice,input,speaker_ref_b64:sample,seed:42+i,
          stream_format:'audio',response_format:'pcm',flow_steps:Number($('steps').value),n_predict:256})
      });
      if (!response.ok) {
        const error = await response.json().catch(()=>({}));
        throw Error(error.error?.message || 'Server returned ' + response.status + '. Check the terminal.');
      }
      if(!/audio\/pcm.*rate=48000/.test(response.headers.get('Content-Type')||'')) throw Error('Expected 48 kHz PCM.');
      const reader = response.body.getReader();
      let odd = null, before = size;
      while(true){
        const packet = await reader.read();
        if(packet.done) break;
        let bytes = packet.value;
        if(odd !== null){
          const joined = new Uint8Array(bytes.length + 1); joined[0] = odd; joined.set(bytes,1);
          bytes = joined; odd = null;
        }
        if(bytes.length % 2){ odd = bytes.at(-1); bytes = bytes.subarray(0,bytes.length-1) }
        push(bytes);
        statusText(part + ' · ' + (size / (2*rate)).toFixed(1) + ' s of audio');
      }
      if(odd!==null || size===before) throw Error('Incomplete audio. Try a shorter sentence.');
    }
    signal.throwIfAborted();
    saveTake(wav(pieces,size), title(voice) + ' · ' + lines[0]);
    statusText(live ? 'Playing · the WAV is ready to save.' : 'The WAV is ready to play.');
    const deadline = Date.now()+1000*Math.max(0,next-ctx.currentTime)+1500;
    while(!signal.aborted && ctx.state==='running' && ctx.currentTime < next && Date.now() < deadline)
      await new Promise(resolve=>setTimeout(resolve,100));
    statusText((size/(2*rate)).toFixed(2)+' s · 48 kHz mono · '+(lines.length===1?'1 section':lines.length+' sections')+
               ' · Keeping the last five takes in this tab.');
  }catch(e){
    statusText(signal.aborted ? 'Stopped.' : e.message || 'Could not generate speech.', !signal.aborted);
  }finally{
    if(ctx && ctx.state!=='closed') ctx.close().catch(()=>{});
    controller = null; context = null; busy(false);
  }
}
$('go').onclick = speak;
$('stop').onclick = () => {controller?.abort(); if(context && context.state!=='closed') context.close().catch(()=>{})};
document.addEventListener('keydown', e=>{
  if(e.key==='Enter' && (e.ctrlKey||e.metaKey)){e.preventDefault();speak()}
  if(e.key==='Escape' && controller) $('stop').click();
});
document.addEventListener('play', e=>{
  if(controller) $('stop').click();
  for(const a of document.querySelectorAll('audio')) if(a!==e.target) a.pause()
},true);
</script>
</html>"""


def open_when_ready(port):
    import webbrowser

    for _ in range(300):
        time.sleep(0.4)
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
        try:
            conn.request("GET", "/health")
            response = conn.getresponse()
            response.read(1024)
            if response.status == 200:
                conn.close()
                conn.request("GET", "/")
                if b"<title>Caramel-2" in conn.getresponse().read(2048):
                    webbrowser.open(f"http://127.0.0.1:{port}/")
                return
        except (OSError, http.client.HTTPException):
            continue
        finally:
            conn.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("text", nargs="?", help="A short English passage, or - to read stdin.")
    p.add_argument("-o", "--output", type=Path, help="New WAV file, defaults to speech.wav.")
    source = p.add_mutually_exclusive_group()
    source.add_argument("--voice", help="Preset name. Defaults to the first voice (ada in the release).")
    source.add_argument("--reference", type=Path, help="Use a short recording you have permission to use.")
    p.add_argument(
        "--serve", action="store_true", help="Start the local editor and llama.cpp speech API on 127.0.0.1."
    )
    p.add_argument("--studio", action="store_true", help="Same as --serve and open your browser when ready.")
    p.add_argument("--port", type=int, default=8080)
    p.add_argument("--seed", type=int, default=42, help="Seed for a single WAV.")
    p.add_argument("--cache", type=Path, default=Path("caramel-models"), help="Download folder.")
    p.add_argument("--model-dir", type=Path, help="Use your own Q4_0 pair from bake.py.")
    p.add_argument("--bin-dir", type=Path, help="Use your own directory of llama.cpp binaries.")
    p.add_argument("--cpu", action="store_true", help="Disable GPU offload.")
    p.add_argument("--offline", action="store_true", help="Never download missing files.")
    a = p.parse_args()
    a.serve = a.serve or a.studio
    if a.serve and (a.text is not None or a.output or a.voice or a.reference):
        p.error("--serve takes text and voices through the speech API.")
    if not 0 < a.port < 65536:
        p.error("Invalid TCP port")
    if a.text == "-":
        a.text = sys.stdin.read(4097)
    if not a.serve and (not a.text or not a.text.strip() or len(a.text) > 4096):
        p.error("Supply a short line of text (maximum 4096 characters) or use --serve.")
    if a.reference and not a.reference.is_file():
        p.error(f"Missing recording at {a.reference}")
    if a.output and (a.output.exists() or a.output.is_symlink() or not a.output.parent.is_dir()):
        p.error("Choose a new output filename in an existing directory.")
    if a.voice and (not re.fullmatch("[a-z][a-z0-9_-]{0,23}", a.voice) or a.voice == "reference"):
        p.error("Invalid voice name. To pass a recording, use --reference.")
    if not a.model_dir and a.voice and a.voice not in ("ada", "emil", "sage"):
        p.error("Choose ada, emil or sage, or pass --model-dir for a custom preset.")
    if not 0 <= a.seed < 2**32:
        p.error("Seed must fit an unsigned 32-bit integer.")
    try:
        with tempfile.TemporaryDirectory() as d:
            directory = Path(d)
            binaries = a.bin_dir or runtime(a.cache, detect(), directory, a.offline)
            exe = "llama-server" if a.serve else "llama-tts"
            binary = (binaries / (exe + (".exe" if os.name == "nt" else ""))).resolve()
            if not binary.is_file():
                p.error(f"Missing {binary}")
            files = models(a.cache, a.offline, a.model_dir)
            names, full = voice_info(*files)
            if a.voice and a.voice not in names:
                p.error("Choose " + ", ".join(names))
            if a.reference and not full:
                p.error("Slim exports only support their presets.")
            command = [binary, *arguments(*files, cpu=a.cpu)]
            if a.serve:
                command += serve_args(directory, names, full, a.port)
                print(
                    f"Open the local editor at http://127.0.0.1:{a.port}/ once the model is ready.", flush=True
                )
                print(f"Serving at http://127.0.0.1:{a.port}/v1/audio/speech", flush=True)
                if a.studio:
                    threading.Thread(target=open_when_ready, args=(a.port,), daemon=True).start()
            else:
                command += ["-p", a.text, "-o", directory / "out.wav", "--seed", str(a.seed), "-n", "512"]
                if a.reference:
                    command += ["--tts-voice", "reference", "--tts-speaker-file", a.reference]
                elif a.voice:
                    command += ["--tts-voice", a.voice]
            subprocess.run(command, check=True, env={**os.environ, "LLAMA_CACHE": str(directory)})
            if not a.serve:
                save(directory / "out.wav", a.output)
    except (ValueError, OSError, subprocess.CalledProcessError, http.client.HTTPException) as e:
        p.error(str(e))
    except KeyboardInterrupt:
        return 130
    return 0


if __name__ == "__main__":
    sys.exit(main())
