/** Offline browser round trip. Supply a synthetic compiled voice, never a private file. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { buildSync } = require("esbuild");
const { chromium, firefox, webkit } = require("playwright");

const base = path.resolve(__dirname, "../..");
const template = fs.readFileSync(path.join(base, "docs/Pocket.txt"), "utf8");
const bytes = fs.readFileSync(process.argv[2] || path.join(base, "build/lite/captain.bin"));
const decoder = fs.readFileSync(path.join(base, "web/lite/decoder.js"), "utf8");
const phrase = "This voice lives inside a picture.";
const edited = "Take a spin around the room.";
const hash = (data) => createHash("sha256").update(data).digest("hex");
const speech = vm.runInNewContext(decoder + "\nCaptain.load(bytes); Captain.speak(line).pcm", {
  bytes: Uint8Array.from(bytes),
  line: phrase,
});
const reference = hash(Buffer.from(speech.buffer, speech.byteOffset, speech.byteLength));
const script = buildSync({
  stdin: {
    contents:
      fs.readFileSync(path.join(__dirname, "prefill.js"), "utf8") +
      [
        "\nexport {prefillSVG};",
        'export {pocketPlayer} from "./pocket.js";',
        'export {albumCover,download} from "../player/files.ts";',
      ].join("\n"),
    resolveDir: __dirname,
  },
  bundle: true,
  write: false,
  format: "iife",
  globalName: "kit",
  nodePaths: process.env.NODE_PATH?.split(path.delimiter),
}).outputFiles[0].text;

const engines = { chrome: chromium, chromium, firefox, webkit };
const tmp = fs.mkdtempSync(path.join(base, "pocket-test-"));
const origin = "https://test.invalid/";
const host = '<!doctype html><meta charset="utf-8"><script src="/kit.js"></script>';
const csp = "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'";
async function run(browser, name) {
  const errors = [];
  const page = await browser.newPage({
    offline: true,
    acceptDownloads: true,
    viewport: { width: 1120, height: 690 },
  });
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  page.on("request", (r) => {
    const u = r.url();
    if (![origin, origin + "kit.js", origin + "Pocket.txt"].includes(u) && !/^(blob|file|data):/.test(u))
      errors.push(u.slice(0, 65));
  });
  await page.route(/^https?:\/\//, (route) => {
    switch (route.request().url()) {
      case origin:
        return route.fulfill({
          contentType: "text/html",
          headers: { "Content-Security-Policy": csp },
          body: host,
        });
      case origin + "kit.js":
        return route.fulfill({ contentType: "text/javascript", body: script });
      case origin + "Pocket.txt":
        return route.fulfill({ contentType: "text/plain;charset=utf-8", body: template });
      default:
        return route.abort();
    }
  });
  const download = async (file, action) => {
    const [d] = await Promise.all([page.waitForEvent("download"), action()]);
    const to = path.join(tmp, file);
    await d.saveAs(to);
    return to;
  };
  const check = async (file, expected, cover) => {
    await page.goto(pathToFileURL(file).href);
    assert.equal(await page.title(), "Pocket.svg · A talking picture");
    assert.equal(await page.locator("#line").evaluate((e) => e.value), expected);
    assert.equal(await page.locator("script").count(), 1);
    assert.equal(await page.locator("#oops").count(), 0);
    assert.equal(await page.locator("image").count(), cover ? 1 : 0);
    if (cover) assert.match(await page.locator("image").getAttribute("href"), /^data:image\/png;base64,/);
    const model = await page.locator("#pocket-model").textContent();
    assert.equal(model.length, 994368);
    assert.equal(hash(Buffer.from(model, "base64")), hash(bytes));
    assert.equal(
      hash(await page.locator("script").textContent()),
      hash(template.split("<script><![CDATA[")[1].split("]]></script>")[0]),
    );
    assert.match(await page.locator("#bottom").textContent(), /Personal · synthetic/);
  };
  try {
    for (const cover of [false, true]) {
      // Firefox bypasses mocked HTTP routes when the context is offline.
      // Fulfill only the three known assets, then disconnect before opening any SVG.
      await page.context().setOffline(false);
      await page.goto(origin);
      await page.evaluate(async (encoded) => {
        const template = await (await fetch("/Pocket.txt")).text();
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
        const reject = (source, data) => {
          try {
            kit.pocketPlayer(source, data);
          } catch {
            return;
          }
          throw Error("Unexpectedly accepted invalid data");
        };
        reject(template, new Uint8Array(88));
        reject(template, new Uint8Array(bytes.length + 1));
        reject(template, new Uint16Array(bytes.length / 2));
        reject("<svg/>", bytes);
        window.player = kit.pocketPlayer(template, bytes);
        reject(player, bytes);
        const trap = bytes.slice();
        trap.set(new TextEncoder().encode("</metadata><g id='oops'/>"));
        const xml = kit.pocketPlayer(template, trap);
        const doc = new DOMParser().parseFromString(xml, "image/svg+xml");
        if (doc.getElementById("oops") || doc.querySelectorAll("script").length !== 1)
          throw Error("Invalid serialization");
      }, bytes.toString("base64"));
      const message = "Here & now. ]]> <g id='oops'/>";
      const result = await download("Pocket.svg", () =>
        page.evaluate(
          ({ message, cover }) => {
            let xml = kit.prefillSVG(player, message);
            if (cover) {
              const c = document.createElement("canvas");
              c.width = 1200;
              c.height = 732;
              const g = c.getContext("2d");
              g.fillStyle = "#1b675c";
              g.fillRect(0, 0, c.width, c.height);
              g.fillStyle = "#ffd557";
              g.beginPath();
              g.arc(610, 280, 205, 0, 7);
              g.fill();
              g.fillStyle = "#d25235";
              g.fillRect(0, 370, 1200, 362);
              xml = kit.albumCover(xml, c);
            }
            kit.download(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }), "Pocket.svg");
          },
          { message, cover },
        ),
      );
      await page.context().setOffline(true);
      await check(result, message, cover);
      await page.fill("#line", phrase);
      await page.click("#play");
      await page.waitForFunction(() => document.getElementById("status").textContent.startsWith("Playing"));
      if (process.env.PICTURE_SHOTS) {
        fs.mkdirSync(process.env.PICTURE_SHOTS, { recursive: true });
        await page.waitForTimeout(400);
        await page.screenshot({
          path: path.join(process.env.PICTURE_SHOTS, name + (cover ? "-cover" : "") + ".png"),
        });
      }
      await page.click("#play");
      const wav = await download("clip.wav", () => page.click("#wav"));
      assert.equal(hash(fs.readFileSync(wav).subarray(44)), reference);
      await page.fill("#line", edited);
      const second = await download("second.svg", () => page.click("#save"));
      await check(second, edited, cover);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.click("#play");
      await page.waitForFunction(() => document.getElementById("status").textContent.startsWith("Playing"));
      await page.waitForFunction(() => document.getElementById("status").textContent.startsWith("Ready"));
      await page.setViewportSize({ width: 1120, height: 690 });
    }
    assert.deepEqual(errors, []);
    console.log(
      name,
      "Pocket PASS",
      speech.length,
      "samples",
      reference.slice(0, 16),
      "with and without cover",
    );
  } finally {
    await page.close();
  }
}
(async () => {
  for (const name of (process.env.BROWSERS || "chrome,firefox,webkit").split(",")) {
    const browser = await engines[name].launch({
      headless: true,
      ...(name === "chrome" ? { channel: "chrome" } : {}),
    });
    try {
      await run(browser, name);
    } finally {
      await browser.close();
    }
  }
})()
  .catch((e) => {
    console.error(e.message.slice(0, 500), e.stack?.split("\n").slice(-3));
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
