// Only use this with a trusted, bundled SVG. This function edits text, not code.
// Never pass user-uploaded SVG data here. Keep the returned file as a download.
function prefillSVG(trustedSvgString, line, {rate=1, pitch=0}={}) {
  const svg = "http://www.w3.org/2000/svg";
  const doc = new DOMParser().parseFromString(trustedSvgString, "image/svg+xml");
  const id = key => doc.getElementById(key);
  if (doc.documentElement.namespaceURI !== svg || !id("line") || !id("quote"))
    throw Error("Invalid voice image.");
  // Restrict text to XML 1.0 characters, including valid surrogate pairs.
  const text = String(line).replace(/\r\n?/g,"\n").replace(/[^\t\n\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,"");
  if (text.length > 240 || !text.trim()) throw Error("Use 1 to 240 characters.");
  const limit = (v,lo,hi,fallback) => Number.isFinite(v) ? Math.max(lo,Math.min(hi,Math.round(v))) : fallback;
  id("line").textContent = text;
  id("speed").setAttribute("value", 5*limit(rate*20,15,27,20));
  id("pitch").setAttribute("value", limit(pitch,-5,5,0));

  // Fit a static copy on the image. The editable version keeps whitespace.
  const preview = id("quote");
  const ctx = document.createElementNS("http://www.w3.org/1999/xhtml","canvas").getContext("2d");
  const words = text.trim().split(/\s+/);
  let size = 62, rows;
  for (; size >= 12; size -= 2) {
    ctx.font = "650 " + size + "px Geist,Arial,sans-serif";
    rows = [""];
    for (const word of words) {
      const n = rows.length - 1;
      const phrase = rows[n] ? rows[n] + " " + word : word;
      if (ctx.measureText(phrase).width <= 454) rows[n] = phrase;
      else {
        if (rows[n]) rows.push("");
        for (const letter of word) {
          const last = rows.length - 1;
          if (ctx.measureText(rows[last]+letter).width>454) rows.push(letter);
          else rows[last] += letter;
        }
      }
    }
    if (size*1.12*rows.length <= 224) break;
  }
  preview.replaceChildren();
  preview.setAttribute("font-size",size);
  preview.setAttribute("letter-spacing",-size*.035);
  preview.setAttribute("y",164 - ((rows.length-1)*1.12-.65)*size/2);
  for (const [i,row] of rows.entries()) {
    const span = doc.createElementNS(svg,"tspan");
    span.setAttribute("x",0);
    span.setAttribute("dy",i ? size*1.12 : 0);
    span.textContent = row;
    preview.append(span);
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(doc.documentElement);
}
