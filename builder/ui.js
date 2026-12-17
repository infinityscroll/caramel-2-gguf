(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const example = "__EXAMPLE__";
  const rate = 16000;
  const player = new Audio();
  let pcm = null,
    archive = null,
    synthetic = false,
    busy = false,
    busyMic = false;
  let start = 0,
    end = 0,
    worker = null,
    timer = 0,
    started = 0,
    frame = 0;
  let workerURL = "",
    resultURL = "",
    audioURL = "",
    customName = false,
    recording = null,
    channel = null;
  const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  const seconds = (n) => n.toFixed(1) + " s";
  const elapses = () => seconds((performance.now() - started) / 1000);
  const supports =
    window.WebAssembly &&
    window.Worker &&
    window.OfflineAudioContext &&
    window.crypto?.subtle &&
    window.DecompressionStream &&
    window.Blob?.prototype.stream;

  function message(text) {
    $("error").textContent = text;
  }
  function validate() {
    const name = $("name").value;
    const valid = /^[a-z][a-z0-9_-]{0,23}$/.test(name) && name !== "reference";
    $("nameError").textContent = valid
      ? ""
      : name === "reference"
        ? "The word reference is reserved."
        : "Start with a letter. Use lowercase letters, numbers, _ or -.";
    $("name").setAttribute("aria-invalid", String(!valid));
    const permitted = synthetic || $("agree").checked;
    const ready = Boolean(pcm && archive && valid && permitted && supports && !busy && !busyMic && !worker);
    $("make").disabled = !ready;
    $("choose").disabled = $("sample").disabled = busy || busyMic;
    $("preview").disabled = busy || busyMic || !pcm;
    $("record").disabled = !canRecord || busy || (busyMic && !recording);
    $("agree").parentElement.hidden = synthetic;
    $("sampleSafe").hidden = !synthetic;
    $("sampleRow").hidden = synthetic || busyMic;
    $("tryIntro").hidden = Boolean(pcm);
    $("script").hidden = !synthetic || busyMic;
    $("hint").textContent = !supports
      ? "Use an up-to-date desktop browser."
      : busyMic
        ? "Finish the recording first."
        : !pcm && !archive
          ? "Choose a recording and the original Desktop ZIP."
          : !pcm
            ? "Record, open audio or try the Captain sample."
            : !valid
              ? "Check the voice name."
              : !archive
                ? "Choose the original ZIP. Leave it compressed."
                : !permitted
                  ? "Confirm that you can use this voice."
                  : "Produces a private ZIP of about 836 MB.";
    return ready;
  }
  $("name").oninput = () => {
    customName = true;
    $("name").value = $("name").value.toLowerCase();
    validate();
  };
  $("agree").onchange = validate;

  function draw(fraction = 0) {
    const canvas = $("wave"),
      ctx = canvas.getContext("2d");
    const w = canvas.width,
      h = canvas.height,
      count = 108,
      peaks = new Float32Array(count);
    ctx.clearRect(0, 0, w, h);
    let high = 0.00001;
    if (pcm) {
      for (let i = 0; i < count; i++) {
        const a = start + Math.floor(((end - start) * i) / count);
        const b = start + Math.floor(((end - start) * (i + 1)) / count);
        for (let j = a; j < b; j++) peaks[i] = Math.max(peaks[i], Math.abs(pcm[j]));
        high = Math.max(high, peaks[i]);
      }
    }
    for (let i = 0; i < count; i++) {
      const n = pcm ? Math.max(6, 150 * Math.pow(peaks[i] / high, 0.67)) : i % 9 ? 7 : 16;
      ctx.fillStyle = !pcm ? "#777970" : i < count * fraction ? "#fff9df" : "#ff7b48";
      ctx.fillRect((i * w) / count, (h - n) / 2, 5, n);
    }
  }
  function pause() {
    player.pause();
    cancelAnimationFrame(frame);
    $("preview").querySelector("use").setAttribute("href", "#play");
    $("preview").setAttribute("aria-label", "Play recording");
  }
  function animate() {
    if (player.paused) return;
    draw((player.currentTime * rate) / (end - start));
    frame = requestAnimationFrame(animate);
  }
  player.onended = () => {
    pause();
    draw();
  };
  $("preview").onclick = async () => {
    if (!player.paused) return pause();
    try {
      await player.play();
      $("preview").querySelector("use").setAttribute("href", "#pause");
      $("preview").setAttribute("aria-label", "Pause recording");
      animate();
    } catch {
      $("clipError").textContent = "Playback failed. Try a PCM WAV in a desktop browser.";
    }
  };
  function wav(samples) {
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const dv = new DataView(buf);
    const word = (offset, value) => dv.setUint16(offset, value, true);
    const long = (offset, value) => dv.setUint32(offset, value, true);
    const mark = (offset, text) => [...text].forEach((c, i) => dv.setUint8(offset + i, c.charCodeAt(0)));
    mark(0, "RIFF");
    long(4, buf.byteLength - 8);
    mark(8, "WAVEfmt ");
    long(16, 16);
    word(20, 1);
    word(22, 1);
    long(24, rate);
    long(28, rate * 2);
    word(32, 2);
    word(34, 16);
    mark(36, "data");
    long(40, samples.length * 2);
    for (let i = 0; i < samples.length; i++)
      dv.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return new Blob([buf], { type: "audio/wav" });
  }
  function preview() {
    pause();
    if (audioURL) URL.revokeObjectURL(audioURL);
    audioURL = URL.createObjectURL(wav(pcm.subarray(start, end)));
    player.src = audioURL;
    $("time").textContent = seconds((end - start) / rate);
    $("begin").textContent = seconds(start / rate);
    $("end").textContent = seconds(end / rate);
    $("from").value = start / rate;
    $("to").value = end / rate;
    draw();
  }
  $("from").oninput = () => {
    start = Math.max(0, Math.min(pcm.length - 2 * rate, Math.round(Number($("from").value) * rate)));
    end = Math.max(start + 2 * rate, Math.min(start + 12 * rate, end, pcm.length));
    preview();
  };
  $("to").oninput = () => {
    end = Math.min(pcm.length, Math.max(rate * 2, Math.round(Number($("to").value) * rate)));
    start = Math.max(0, Math.min(end - 2 * rate, Math.max(end - 12 * rate, start)));
    preview();
  };
  async function setAudio(blob, label, isSample = false, mic = false) {
    if (busy || busyMic || worker) return;
    busy = true;
    pause();
    message("");
    $("clipError").textContent = "";
    if (audioURL) {
      URL.revokeObjectURL(audioURL);
      audioURL = "";
      player.removeAttribute("src");
      player.load();
    }
    $("agree").checked = false;
    // Never retain a previous voice after an unsuccessful replacement.
    pcm = null;
    synthetic = false;
    $("trim").hidden = true;
    $("track").textContent = "Opening audio…";
    $("time").textContent = "–";
    $("source").textContent = "Decoding locally";
    validate();
    draw();
    try {
      if (blob.size > 48 * 1024 * 1024) throw Error("Choose a recording under 48 MB.");
      const ctx = new OfflineAudioContext(1, 1, rate);
      let decoded;
      try {
        decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
      } catch {
        throw Error("I couldn’t decode that file. Try a PCM WAV.");
      }
      if (decoded.duration < 2 || decoded.duration > 120)
        throw Error("Open 2–120 seconds of audio. You can trim it to 12 seconds here.");
      if (decoded.sampleRate !== rate) throw Error("Use a desktop browser with 16 kHz audio support.");
      let data = new Float32Array(decoded.length);
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        const channel = decoded.getChannelData(c);
        for (let j = 0; j < data.length; j++) data[j] += channel[j] / decoded.numberOfChannels;
      }
      let power = 0,
        peak = 0;
      for (const v of data) {
        power += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
      if (!Number.isFinite(power) || peak > 4) throw Error("The audio contains invalid samples.");
      if (power / data.length < 1e-7) throw Error("This recording is too quiet. Choose a clearer one.");
      if (mic) {
        let a = 0,
          b = data.length;
        const cutoff = peak * 0.035;
        while (a < b && Math.abs(data[a]) < cutoff) a++;
        while (b > a && Math.abs(data[b - 1]) < cutoff) b--;
        a = Math.max(0, a - 2400);
        b = Math.min(b + 3200, data.length);
        if (b - a >= 2 * rate) data = data.slice(a, b);
      }
      pcm = data;
      synthetic = isSample;
      if (!customName) $("name").value = synthetic ? "captain" : "pilot";
      start = 0;
      end = Math.min(data.length, 12 * rate);
      $("track").textContent = label;
      $("source").textContent = synthetic
        ? "Synthetic sample"
        : data.length > 12 * rate
          ? "Trim to 2–12 seconds"
          : "Mono · 16 kHz";
      $("trim").hidden = synthetic || data.length <= 2 * rate;
      $("to").max = data.length / rate;
      $("to").min = 2;
      $("from").max = data.length / rate - 2;
      preview();
    } catch (error) {
      pcm = null;
      $("clipError").textContent = error.message;
      $("track").textContent = "Input";
      $("time").textContent = "00.0 s";
      $("source").textContent = "2–12 sec / One speaker";
    } finally {
      busy = false;
      validate();
    }
  }
  $("choose").onclick = () => $("clip").click();
  $("clip").onchange = () => {
    const f = $("clip").files[0];
    $("clip").value = "";
    if (f) setAudio(f, f.name);
  };
  $("sample").onclick = () =>
    setAudio(
      new Blob([Uint8Array.from(atob(example), (c) => c.charCodeAt(0))], { type: "audio/wav" }),
      "Captain",
      true,
    );

  function endMic() {
    if (recording?.state === "recording") recording.stop();
  }
  $("record").onclick = async () => {
    if (recording) return endMic();
    if (busy || busyMic || worker || !canRecord) return;
    pause();
    busyMic = true;
    $("clipError").textContent = "";
    $("record").querySelector("span").textContent = "Connecting…";
    $("say").hidden = false;
    $("sampleRow").hidden = $("trim").hidden = true;
    validate();
    let stream,
      tick,
      stop,
      failed = false;
    const cleanup = () => {
      clearInterval(tick);
      clearTimeout(stop);
      stream?.getTracks().forEach((t) => t.stop());
      recording = null;
      busyMic = false;
      $("record").querySelector("span").textContent = "Record";
      $("deck").classList.remove("live");
      $("record").classList.remove("live");
      $("sampleRow").hidden = false;
      $("say").hidden = true;
      $("trim").hidden = !pcm || synthetic || pcm.length <= 2 * rate;
      validate();
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      recording = new MediaRecorder(stream);
      const mime = recording.mimeType;
      recording.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recording.onerror = () => {
        failed = true;
        cleanup();
        $("clipError").textContent = "Recording stopped. Open a saved audio file instead.";
      };
      recording.onstop = () => {
        cleanup();
        if (!failed) setAudio(new Blob(chunks, { type: mime }), "Microphone", false, true);
      };
      recording.start();
      const t = performance.now();
      $("deck").classList.add("live");
      $("record").classList.add("live");
      $("record").querySelector("span").textContent = "Stop";
      pcm = null;
      synthetic = false;
      $("agree").checked = false;
      $("track").textContent = "Recording…";
      $("source").textContent = "Stops at 10 seconds";
      $("time").textContent = "0.0 s";
      draw();
      tick = setInterval(() => {
        $("time").textContent = seconds((performance.now() - t) / 1000);
      }, 100);
      stop = setTimeout(endMic, 10000);
      validate();
    } catch {
      cleanup();
      $("clipError").textContent = "Microphone unavailable. Open an audio file or try the sample.";
    }
  };
  if (!canRecord) $("record").title = "Recording is unavailable here. Open a WAV instead.";

  function setArchive(file) {
    if (worker) return;
    const ok = file && file.size > 988900387 && file.size < 991000000;
    archive = ok ? file : null;
    message("");
    $("fileError").textContent = ok
      ? ""
      : "Choose the original 989 MB Caramel-2 Desktop ZIP. The smaller personal ZIP cannot compile another voice.";
    $("filename").textContent = ok ? file.name : "Choose or drop the original ZIP";
    $("drop").classList.toggle("ready", ok);
    $("drop")
      .querySelector("use")
      .setAttribute("href", ok ? "#tick" : "#zip");
    validate();
  }
  $("drop").onclick = () => $("archive").click();
  $("archive").onchange = () => {
    const f = $("archive").files[0];
    $("archive").value = "";
    if (f) setArchive(f);
  };
  for (const event of ["dragover", "drop"])
    window.addEventListener(event, (e) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      if (event !== "drop" || worker) return;
      $("drop").classList.remove("over");
      $("clipPanel").classList.remove("over");
      for (const file of e.dataTransfer.files) {
        if (/\.zip$/i.test(file.name) || file.type === "application/zip") setArchive(file);
        else setAudio(file, file.name);
      }
    });
  for (const id of ["drop", "clipPanel"]) {
    $(id).ondragover = () => $(id).classList.add("over");
    $(id).ondragleave = () => $(id).classList.remove("over");
  }

  function stage(id) {
    for (const elt of ["desk", "working", "complete"]) $(elt).hidden = elt !== id;
    $(id).scrollIntoView({ block: "nearest" });
  }
  function stopWorker() {
    worker?.terminate();
    worker = null;
    channel?.port1.close();
    channel = null;
    clearInterval(timer);
    if (workerURL) URL.revokeObjectURL(workerURL);
    workerURL = "";
  }
  function cancel(text = "") {
    stopWorker();
    stage("desk");
    message(text);
    validate();
    if (text) $("error").scrollIntoView({ block: "nearest" });
  }
  function update(n, text) {
    $("step").textContent = text;
    $("progress").value = n;
    $("percent").textContent = n + "%";
  }
  $("cancel").onclick = () => cancel("Build cancelled. Your files are unchanged.");
  $("again").onclick = () => {
    if (resultURL) URL.revokeObjectURL(resultURL);
    resultURL = "";
    $("save").removeAttribute("href");
    cancel();
  };
  $("make").onclick = () => {
    if (!validate()) return;
    pause();
    message("");
    const name = $("name").value,
      signal = pcm.slice(start, end);
    let power = 0;
    for (const v of signal) power += v * v;
    if (power / signal.length < 1e-7) return message("This selection is too quiet. Trim to the spoken part.");
    stage("working");
    started = performance.now();
    $("clock").textContent = "0 s";
    timer = setInterval(() => {
      $("clock").textContent = elapses();
    }, 250);
    update(0, "Opening the desktop app");
    try {
      workerURL = URL.createObjectURL(new Blob([$("compiler").textContent], { type: "text/javascript" }));
      const task = (worker = new Worker(workerURL));
      task.onmessage = ({ data }) => {
        if (worker !== task) return;
        if (data.error) return cancel(data.error);
        if (data.result) {
          stopWorker();
          resultURL = URL.createObjectURL(data.result);
          $("save").href = resultURL;
          $("save").download = "Caramel-" + name + ".zip";
          $("save").querySelector("span").textContent =
            "Save ZIP · " + Math.round(data.result.size / 1e6) + " MB";
          $("elapsed").textContent = elapses();
          $("details").textContent =
            "Caramel-2 Desktop now uses “" +
            name +
            "” as its only voice. The ZIP contains the app and both GGUF files for llama.cpp.";
          stage("complete");
          $("save").focus({ preventScroll: true });
          return;
        }
        update(Math.round(data.done * 100), data.message);
      };
      task.onerror = (e) => {
        if (worker === task)
          cancel(
            e.message || "The compiler stopped. Try a current desktop browser with several GB of free memory.",
          );
      };
      const input = archive;
      channel = new MessageChannel();
      const { port1, port2 } = channel;
      port1.onmessage = async ({ data: [a, b] }) => {
        try {
          if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a || b > input.size) throw Error();
          const chunk = await input.slice(a, b).arrayBuffer();
          port1.postMessage(chunk, [chunk]);
        } catch {
          port1.postMessage(null);
        }
      };
      task.postMessage({ size: input.size, port: port2, name, pcm: signal }, [signal.buffer, port2]);
    } catch (e) {
      cancel(e.message);
    }
  };
  window.addEventListener("pagehide", () => {
    endMic();
    if (worker) cancel();
  });
  if (!supports) message("This browser lacks an offline compiler feature. Use an up-to-date desktop browser.");
  draw();
  validate();
})();
