/**
 * Text that fits its widget: the client draws a text component's string past its width, so long
 * lines ran into the boxes beside them. Widths are the client's own glyph advances (printable
 * ASCII 32-126) for the fonts the custom windows use, read from the cache fonts: 494 (p11), 495 (p12)
 * and 496 (b12). `fit` cuts a line to a width with "..." and keeps <col> tags balanced.
 */
const ADVANCES = {
  494: [3,3,5,9,7,11,7,4,3,3,7,7,4,5,3,4,7,4,7,6,5,6,7,6,7,7,3,4,6,6,6,6,10,7,7,7,7,5,5,7,7,3,6,6,5,8,7,7,7,7,7,7,5,7,7,9,7,5,7,4,4,4,7,7,4,6,6,5,6,6,5,6,6,3,5,5,3,7,6,6,6,6,5,6,4,6,7,7,7,6,6,3,3,3,8],
  495: [3,3,5,13,8,11,11,4,4,4,9,7,4,6,3,6,8,6,8,7,7,7,8,7,8,8,3,4,6,8,6,8,13,8,7,7,7,6,6,8,7,3,7,7,6,9,8,8,7,8,7,7,5,8,7,9,7,7,7,5,6,5,8,9,4,7,7,6,7,7,6,7,7,3,6,6,3,9,7,7,7,7,5,7,5,7,7,7,7,7,7,5,3,5,11],
  496: [4,4,7,14,9,12,12,4,5,5,10,8,4,8,4,7,9,7,9,8,8,8,9,7,9,9,4,5,7,9,7,9,14,9,8,8,8,7,7,9,8,4,8,8,7,10,9,9,8,9,8,8,6,9,8,10,8,8,8,6,7,6,9,10,5,8,8,7,8,8,7,8,8,4,7,7,4,10,8,8,8,8,6,8,6,8,8,9,8,8,8,6,4,6,12],
};

const charWidth = (code, font) => (ADVANCES[font] ?? ADVANCES[494])[code - 32] ?? 7;

/** The drawn width of `text` in `font`, tags (<col=..>, <br>) not counted. */
function width(text, font = 494) {
  let total = 0;
  for (const part of String(text ?? "").split(/<[^>]*>/)) {
    for (let i = 0; i < part.length; i++) total += charWidth(part.charCodeAt(i), font);
  }
  return total;
}

/** `text` cut to `maxWidth` pixels with "...", or as it is when it fits. */
function fit(text, maxWidth, font = 494) {
  const source = String(text ?? "");
  if (width(source, font) <= maxWidth) return source;
  const room = maxWidth - width("...", font);
  let used = 0;
  let out = "";
  let open = false;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "<") {
      const end = source.indexOf(">", i);
      if (end < 0) break;
      const tag = source.slice(i, end + 1);
      if (/^<col=/i.test(tag)) open = true;
      else if (/^<\/col>/i.test(tag)) open = false;
      out += tag;
      i = end;
      continue;
    }
    const w = charWidth(source.charCodeAt(i), font);
    if (used + w > room) break;
    used += w;
    out += source[i];
  }
  return `${out.replace(/\s+$/, "")}...${open ? "</col>" : ""}`;
}

/** `text` word-wrapped to `maxWidth`: the lines, as the client breaks them (tags kept). */
function wrap(text, maxWidth, font = 494) {
  const lines = [];
  for (const paragraph of String(text ?? "").split(/<br>/i)) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && width(next, font) > maxWidth) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

/** `text` kept to `maxLines` wrapped lines, the last cut with "..." when it runs over. */
function fitLines(text, maxWidth, maxLines, font = 494) {
  const lines = wrap(text, maxWidth, font);
  if (lines.length <= maxLines) return String(text ?? "");
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = fit(`${kept[maxLines - 1]} ${lines[maxLines]}`, maxWidth, font);
  return kept.join(" ");
}

module.exports = { width, fit, wrap, fitLines, ADVANCES };
