"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium, firefox, webkit } = require("playwright");
const { createHash } = require("node:crypto");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const root = path.resolve(__dirname, "../..");
const dir = fs.mkdtempSync(path.join(root, "picture-test-"));
const engines = { chrome: chromium, chromium, firefox, webkit };
const voices = process.argv.length > 2 ? process.argv.slice(2) : ["Voice"];
const browsers = (process.env.BROWSERS || "chrome,firefox,webkit").split(",");
const save = process.env.PICTURE_SHOTS;
const wait = (p, msg) =>
  p.waitForFunction((s) => document.getElementById("status").textContent.startsWith(s), msg);
const shot = (p, id) => (save ? p.screenshot({ path: path.join(save, id + ".png") }) : null);
const url = (file) => pathToFileURL(file).href;

async function download(p, button, dest) {
  const [item] = await Promise.all([p.waitForEvent("download"), p.click(button)]);
  await item.saveAs(dest);
  assert.equal(await item.failure(), null);
  return fs.readFileSync(dest);
}

async function check(browser, name, voice) {
  const filename = voice + ".svg";
  const src = path.join(root, "docs", voice === "Voice" ? "" : "cards", filename);
  const file = path.join(dir, filename);
  const copy = path.join(dir, "copy.svg");
  const image = path.join(dir, "passive.html");
  const wav = path.join(dir, "speech.wav");
  const prefix = voice + "-" + name;
  fs.copyFileSync(src, file);
  fs.writeFileSync(image, '<!doctype html><img width="550" alt="Talking picture" src="' + filename + '">');
  const p = await browser.newPage({
    offline: true,
    viewport: { width: 1120, height: 690 },
    acceptDownloads: true,
  });
  p.setDefaultTimeout(8500);
  const errors = [],
    external = [];
  p.on("pageerror", (e) => errors.push(e.message.slice(0, 240)));
  p.on("request", (r) => {
    if (!/^(file|data|blob):/.test(r.url())) external.push(r.url().slice(0, 120));
  });
  try {
    await p.goto(url(file));
    assert.equal(await p.evaluate(() => document.contentType), "image/svg+xml");
    assert.equal(await p.locator("#editor").isVisible(), true);
    assert.equal(await p.locator("#passive").isVisible(), false);
    await p.evaluate(() => document.fonts.ready);
    await shot(p, prefix);
    const title = await p.title();
    assert(title.startsWith(voice + ".svg"), title);
    const line = "The answer is 47. Try another line!";
    await p.fill("#line", line);
    await p.click("#play");
    await wait(p, "Playing");
    await p.waitForSelector("#read .lit");
    await shot(p, prefix + "-playing");
    await wait(p, "Ready");
    const original = await download(p, "#wav", wav);
    assert.equal(original.toString("ascii", 0, 4), "RIFF");
    assert.equal(original.toString("ascii", 8, 12), "WAVE");
    assert.equal(original.readUInt32LE(24), 24000);
    assert.equal(original.length, 44 + original.readUInt32LE(40));
    assert(original.length > 50000 && original.subarray(44).some(Boolean));
    if (voice === "Voice" && engines[name] === chromium) {
      const vm = require("node:vm");
      const source = fs.readFileSync(path.join(__dirname, "tiny/tiny.js"), "utf8");
      const standalone = vm.runInNewContext(source + "\nTinyVoice.speak(line).pcm", { line });
      assert.equal(digest(original.subarray(44)), digest(Buffer.from(standalone.buffer)));
    }
    await p.focus("#speed");
    await p.keyboard.press("ArrowRight");
    await p.focus("#pitch");
    await p.keyboard.press("ArrowLeft");
    assert.equal(await p.locator("#speed").evaluate((e) => e.value), "105");
    assert.equal(await p.locator("#pitch").evaluate((e) => e.value), "-1");
    const tuned = await download(p, "#wav", wav);
    assert.notEqual(digest(original), digest(tuned));
    await p.fill("#line", "  ");
    await p.click("#play");
    await wait(p, "Enter English");
    const hostile = "Safe & private. <g id='oops'/> ]]> \"\n</textarea><script>window.pwn=1</script> 🥁";
    await p.fill("#line", hostile);
    const xml = (await download(p, "#save", copy)).toString("utf8");
    assert(!xml.includes(line));
    assert(
      xml.includes("Apache License") &&
        xml.includes("Geist Project Authors") &&
        xml.includes("Carnegie Mellon"),
    );
    await p.goto(url(copy));
    assert.equal(await p.locator("#line").evaluate((e) => e.value), hostile);
    assert.equal(await p.evaluate(() => window.pwn), undefined);
    assert.equal(await p.locator("#oops").count(), 0);
    assert.equal(await p.locator("script").count(), 1);
    assert.equal(await p.locator("#speed").evaluate((e) => e.value), "105");
    assert.equal(await p.locator("#pitch").evaluate((e) => e.value), "-1");
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForFunction(() => document.documentElement.viewBox.baseVal.width < 600);
    await p.fill("#line", line);
    await p.click("#play");
    await wait(p, "Playing");
    await shot(p, prefix + "-mobile");
    await p.click("#play");
    await wait(p, "Ready");
    assert.equal(digest(await download(p, "#wav", wav)), digest(tuned));
    const resaved = (await download(p, "#save", file)).toString("utf8");
    assert(!resaved.includes("window.pwn") && resaved.includes(line));
    await p.goto(url(file));
    assert.equal(await p.locator("#line").evaluate((e) => e.value), line);
    await p.click("#roll");
    assert.notEqual(await p.locator("#line").evaluate((e) => e.value), line);
    await p.setViewportSize({ width: 570, height: 355 });
    await p.goto(url(image));
    assert.equal(await p.locator("img").evaluate((e) => e.naturalWidth), 1120);
    await shot(p, prefix + "-passive");
    // The host site runs this helper as a classic script on a normal HTML page.
    await p.addScriptTag({ path: path.join(__dirname, "prefill.js") });
    const fromHost = await p.evaluate(
      ([raw, msg]) => {
        return window.prefillSVG(raw, msg + "\u0000\ud800", { rate: 1.25, pitch: 2 });
      },
      [fs.readFileSync(src, "utf8"), hostile],
    );
    fs.writeFileSync(copy, fromHost);
    await p.goto(url(copy));
    assert.equal(await p.locator("#line").evaluate((e) => e.value), hostile);
    assert.equal(await p.locator("#speed").evaluate((e) => e.value), "125");
    assert.equal(await p.locator("#pitch").evaluate((e) => e.value), "2");
    assert.equal(await p.evaluate(() => window.pwn), undefined);
    assert.equal(await p.locator("#oops").count(), 0);
    assert.equal(await p.locator("script").count(), 1);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    // Verify static fallbacks independently of the HTML img element.
    const passive = await browser.newPage({ offline: true, javaScriptEnabled: false });
    try {
      await passive.goto(url(copy));
      assert.equal(await passive.locator("#editor").isVisible(), false);
      assert.equal(await passive.locator("#passive").isVisible(), true);
    } finally {
      await passive.close();
    }
    if (name !== "firefox") {
      const touch = await browser.newPage({
        offline: true,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 1,
        reducedMotion: "reduce",
      });
      touch.setDefaultTimeout(8500);
      try {
        await touch.goto(url(src));
        await touch.evaluate(() => document.fonts.ready);
        await shot(touch, prefix + "-touch");
        if (name === "webkit") {
          // Standalone SVGs use a virtual 980px viewport on iOS. WebKit's
          // touchscreen bridge consumes screen units, so include page scale.
          const [x, y] = await touch.locator("#play").evaluate((el) => {
            const r = el.getBoundingClientRect();
            return [r.x + r.width / 2, r.y + r.height / 2].map((x) => x * visualViewport.scale);
          });
          await touch.touchscreen.tap(x, y);
        } else await touch.tap("#play");
        await wait(touch, "Playing");
        assert.equal(await touch.locator("#disk").evaluate((e) => getComputedStyle(e).animationName), "none");
        await wait(touch, "Ready");
      } finally {
        await touch.close();
      }
    }
    console.log(
      prefix,
      "PASS",
      original.length - 44,
      "audio bytes",
      digest(original).slice(0, 16),
      "offline",
    );
  } finally {
    await p.close();
  }
}

(async () => {
  if (save) fs.mkdirSync(save, { recursive: true });
  for (const name of browsers) {
    const engine = engines[name];
    assert(engine, "Unknown browser: " + name);
    const browser = await engine.launch({
      headless: true,
      ...(name === "chrome" ? { channel: "chrome" } : {}),
    });
    try {
      for (const voice of voices) await check(browser, name, voice);
    } finally {
      await browser.close();
    }
  }
})()
  .catch((e) => {
    console.error(e.message.slice(0, 1000), e.stack?.split("\n").slice(-4));
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
