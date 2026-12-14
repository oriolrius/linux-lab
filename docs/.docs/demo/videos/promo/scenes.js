// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Draws one frame of the promo video: window.frame(i) reads window.TL (the
// timeline of timeline.mjs), finds the scene, puts the clip frame in its card,
// and redraws the SVG layers for the scene's local time t = frames / 30. All
// motion is a function of t (no CSS animation, no timer), so the output is the
// same on every run.
"use strict";

const FPS = 30;
const NAVY = "#151652";
const ORANGE = "#FF6600";
const WHITE = "#FFFFFF";
const PALE = "#DCE7F5";
const NODE = "#1d1f66";

const clamp01 = (x) => Math.max(0, Math.min(1, x));
// cubic-bezier(0.2, 0.8, 0.2, 1), solved for x by bisection.
function ease(x) {
  const bez = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (bez(0.2, 0.2, mid) < x) lo = mid; else hi = mid;
  }
  return bez(0.8, 1, (lo + hi) / 2);
}
const drawP = (t, t0, frames = 12) => clamp01(((t - t0) * FPS) / frames); // connectors: 12 frames
const fadeP = (t, t0) => clamp01(((t - t0) * FPS) / 6); // labels: 6 frames
const moveP = (t, t0, frames = 15) => ease(clamp01(((t - t0) * FPS) / frames)); // icons: 15 frames
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

// ---- primitives --------------------------------------------------------------
const stroke = (p, color = WHITE, w = 4, extra = "") =>
  `pathLength="1" stroke-dasharray="1" stroke-dashoffset="${(1 - p).toFixed(4)}" stroke="${color}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round" ${extra}`;
function line(x1, y1, x2, y2, p, color = WHITE, w = 4) {
  if (p <= 0) return "";
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${stroke(p, color, w)}/>`;
}
function arrow(x1, y, x2, p, color = WHITE) {
  if (p <= 0) return "";
  const head = p >= 1 ? `<path d="M${x2 - 22} ${y - 16} L${x2} ${y} L${x2 - 22} ${y + 16}" stroke="${color}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` : "";
  return line(x1, y, x2, y, p, color) + head;
}
// Text. cursor: an orange terminal cursor before it (placed after layout, see placeCursors).
function text(x, y, s, { size = 48, weight = 500, anchor = "start", fill = WHITE, o = 1, cursor = false } = {}) {
  if (o <= 0) return "";
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}" opacity="${o.toFixed(3)}"${cursor ? ` data-cursor="${cursor === "after" ? "after" : "before"}"` : ""}>${esc(s)}</text>`;
}
function box(x, y, w, h, { o = 1, rx = 16, fill = NODE, color = WHITE, dash = false } = {}) {
  if (o <= 0) return "";
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${color}" stroke-width="4" opacity="${o.toFixed(3)}"${dash ? ' stroke-dasharray="14 12"' : ""}/>`;
}
function node(x, y, w, h, label, o, opts = {}) {
  return box(x, y, w, h, { o, ...opts }) + text(x + w / 2, y + h / 2 + 17, label, { anchor: "middle", o, ...opts.text });
}

// ---- icons (line art: white 4 px strokes, navy fill, orange accents) -----------
function laptop(cx, top, w, o = 1, inner = "") {
  if (o <= 0) return "";
  const h = Math.round(w * 0.62);
  const x = cx - w / 2;
  return `<g opacity="${o.toFixed(3)}"><rect x="${x}" y="${top}" width="${w}" height="${h}" rx="14" fill="${NODE}" stroke="${WHITE}" stroke-width="4"/>` +
    `<path d="M${x - 40} ${top + h + 34} L${x + w + 40} ${top + h + 34} L${x + w + 8} ${top + h} L${x - 8} ${top + h} Z" fill="${NODE}" stroke="${WHITE}" stroke-width="4" stroke-linejoin="round"/>${inner}</g>`;
}
function slab(x, y, w, h, rx, o = 1, inner = "") {
  if (o <= 0) return "";
  return `<g opacity="${o.toFixed(3)}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${NODE}" stroke="${WHITE}" stroke-width="4"/>` +
    `<line x1="${x + w / 2 - 20}" y1="${y + h - 22}" x2="${x + w / 2 + 20}" y2="${y + h - 22}" stroke="${PALE}" stroke-width="4" stroke-linecap="round"/>${inner}</g>`;
}
function fileIcon(x, y, w, h, o = 1) {
  if (o <= 0) return "";
  const f = w * 0.3;
  const rows = [0.42, 0.56, 0.7].map((r) => `<line x1="${x + w * 0.2}" y1="${y + h * r}" x2="${x + w * 0.8}" y2="${y + h * r}" stroke="${PALE}" stroke-width="4" stroke-linecap="round"/>`).join("");
  return `<g opacity="${o.toFixed(3)}"><path d="M${x} ${y} L${x + w - f} ${y} L${x + w} ${y + f} L${x + w} ${y + h} L${x} ${y + h} Z" fill="${NODE}" stroke="${WHITE}" stroke-width="4" stroke-linejoin="round"/>` +
    `<path d="M${x + w - f} ${y} L${x + w - f} ${y + f} L${x + w} ${y + f}" fill="none" stroke="${WHITE}" stroke-width="4" stroke-linejoin="round"/>${rows}</g>`;
}
function cylinder(cx, top, rx, ry, h, o = 1) {
  if (o <= 0) return "";
  return `<g opacity="${o.toFixed(3)}"><path d="M${cx - rx} ${top} L${cx - rx} ${top + h} A${rx} ${ry} 0 0 0 ${cx + rx} ${top + h} L${cx + rx} ${top} Z" fill="${NODE}" stroke="${WHITE}" stroke-width="4" stroke-linejoin="round"/>` +
    `<ellipse cx="${cx}" cy="${top}" rx="${rx}" ry="${ry}" fill="${NODE}" stroke="${WHITE}" stroke-width="4"/>` +
    `<path d="M${cx - rx} ${top + h * 0.45} A${rx} ${ry} 0 0 0 ${cx + rx} ${top + h * 0.45}" fill="none" stroke="${PALE}" stroke-width="3" opacity="0.6"/></g>`;
}
function disk(cx, cy, s, o = 1) {
  if (o <= 0) return "";
  return `<g opacity="${o.toFixed(3)}"><rect x="${cx - s / 2}" y="${cy - s / 2}" width="${s}" height="${s}" rx="${s * 0.16}" fill="${ORANGE}"/>` +
    `<circle cx="${cx}" cy="${cy - s * 0.06}" r="${s * 0.26}" fill="none" stroke="${NAVY}" stroke-width="4"/><circle cx="${cx}" cy="${cy - s * 0.06}" r="${s * 0.06}" fill="${NAVY}"/>` +
    `<line x1="${cx - s * 0.3}" y1="${cy + s * 0.34}" x2="${cx + s * 0.3}" y2="${cy + s * 0.34}" stroke="${NAVY}" stroke-width="4" stroke-linecap="round"/></g>`;
}
function chip(cx, cy, s, glow) {
  const pins = [];
  for (const k of [-0.25, 0, 0.25]) {
    const d = s * k;
    pins.push(`M${cx + d} ${cy - s / 2} V${cy - s / 2 - 9}`, `M${cx + d} ${cy + s / 2} V${cy + s / 2 + 9}`, `M${cx - s / 2} ${cy + d} H${cx - s / 2 - 9}`, `M${cx + s / 2} ${cy + d} H${cx + s / 2 + 9}`);
  }
  const fill = glow > 0 ? ORANGE : NODE;
  return `<path d="${pins.join(" ")}" stroke="${glow > 0 ? ORANGE : PALE}" stroke-width="4" stroke-linecap="round"/>` +
    `<rect x="${cx - s / 2}" y="${cy - s / 2}" width="${s}" height="${s}" rx="6" fill="${NODE}" stroke="${PALE}" stroke-width="4"/>` +
    (glow > 0 ? `<rect x="${cx - s / 2}" y="${cy - s / 2}" width="${s}" height="${s}" rx="6" fill="${fill}" opacity="${glow.toFixed(3)}"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${s * 1.2}" fill="${ORANGE}" opacity="${(glow * 0.18).toFixed(3)}"/>` : "");
}

// ---- background and caption rail ----------------------------------------------
const BG = `<defs><radialGradient id="glow" cx="0.18" cy="0.08" r="0.9"><stop offset="0" stop-color="#20226e"/><stop offset="1" stop-color="${NAVY}"/></radialGradient>` +
  `<pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" fill="${PALE}" opacity="0.07"/></pattern></defs>` +
  `<rect width="1920" height="1080" fill="url(#glow)"/><rect width="1920" height="872" fill="url(#dots)"/>` +
  `<rect y="872" width="1920" height="208" fill="#0f1044"/><line x1="0" y1="872" x2="1920" y2="872" stroke="${PALE}" stroke-opacity="0.12" stroke-width="2"/>` +
  `<rect x="96" y="870" width="96" height="6" fill="${ORANGE}"/>`;
const caption = (s) => `<text x="96" y="970" font-size="68" font-weight="500" fill="${WHITE}">${esc(s)}</text>`;

// ---- marks on clips -------------------------------------------------------------
function marks(sc, t) {
  let out = "";
  for (const m of sc.clip?.marks ?? []) {
    const p = drawP(t, m.at);
    if (p <= 0) continue;
    if (m.kind === "underline") out += line(m.x1, m.y, m.x2, m.y, p, ORANGE, 6);
    else out += `<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="${Math.min(18, m.h / 3)}" ${stroke(p, ORANGE, 6)}/>`;
  }
  return out;
}

// ---- vector scenes --------------------------------------------------------------
const SCENES = {
  // Below the assistant band: Assistant -> AI gateway, the gateway inside "School".
  "p09-assistant": (t) => {
    const y = 682;
    return node(250, y, 400, 104, "Assistant", fadeP(t, 0.3), { text: { cursor: true } }) +
      box(1000, 648, 720, 172, { o: fadeP(t, 0.6), rx: 22, fill: "none", color: ORANGE, dash: true }) +
      text(1680, 752, "School", { size: 48, weight: 700, anchor: "end", fill: ORANGE, o: fadeP(t, 0.6) }) +
      node(1040, y, 400, 104, "AI gateway", fadeP(t, 0.8), { text: { cursor: true } }) +
      arrow(650, y + 52, 1036, drawP(t, 1.1));
  },
  // Right four columns: a recording file drops into the school's storage.
  "p11-replay": (t) => {
    const cx = 1544;
    const dy = 96 * moveP(t, 1.4);
    return fileIcon(cx - 52, 250 + dy, 104, 132, fadeP(t, 0.9)) +
      cylinder(cx, 470, 160, 40, 190, fadeP(t, 0.4)) +
      text(cx, 760, "School storage", { size: 48, anchor: "middle", o: fadeP(t, 0.4), cursor: true });
  },
  // First four seconds: Instructor above two students, each linked only to the instructor.
  "p12-network": (t) => {
    if (t >= 4) return "";
    const top = laptop(960, 150, 300, fadeP(t, 0.2)) + text(960, 430, "Instructor", { anchor: "middle", o: fadeP(t, 0.2), cursor: true });
    const s1 = laptop(520, 520, 260, fadeP(t, 0.6)) + text(520, 770, "Student", { anchor: "middle", o: fadeP(t, 0.6), cursor: true });
    const s2 = laptop(1400, 520, 260, fadeP(t, 0.6)) + text(1400, 770, "Student", { anchor: "middle", o: fadeP(t, 0.6), cursor: true });
    return line(600, 516, 830, 462, drawP(t, 1.1), ORANGE) + line(1320, 516, 1090, 462, drawP(t, 1.4), ORANGE) + top + s1 + s2;
  },
  // After the suspend card: a disk leaves the laptop along "Export disk" to a file.
  "p13-disk": (t) => {
    if (t < 4) return "";
    const u = t - 4;
    const x0 = 520;
    const x1 = 1300;
    const p = moveP(u, 1.0, 36); // the whole arrow in 1.2 s (see README: deviation)
    const dx = x0 + (x1 - x0 - 60) * p;
    return laptop(380, 330, 360, fadeP(u, 0)) +
      fileIcon(1420, 300, 200, 256, fadeP(u, 0.2)) +
      arrow(x0 + 80, 500, x1, drawP(u, 0.4)) +
      text((x0 + x1) / 2 + 40, 450, "Export disk", { anchor: "middle", o: fadeP(u, 0.5), cursor: true }) +
      disk(dx + 30, 500, 76, fadeP(u, 0.8));
  },
  // Beside the cloud card: the simulation label, from the first frame.
  "p14-sandbox": (_t, sc) => {
    const c = sc.clip.card;
    return text(c.x + c.w + 56, c.y + c.h / 2 + 16, "Simulated account", { size: 48, weight: 400, fill: PALE, cursor: true });
  },
  // The school (columns 1–6) and three devices that each run Linux (columns 8–12).
  "p15-school": (t) => {
    let s = box(96, 110, 904, 290, { o: fadeP(t, 0.2), rx: 24, fill: "none" }) +
      text(150, 186, "School", { size: 48, weight: 700, o: fadeP(t, 0.2), cursor: true });
    const inner = [["Page", 124, 170], ["Proxy", 314, 190], ["Class services", 524, 448]];
    inner.forEach(([l, x, w], k) => { s += node(x, 240, w, 120, l, fadeP(t, 0.5 + k * 0.15)); });
    const opts = [["Recordings", 370], ["Desktop recordings", 610], ["AI gateway", 370]];
    opts.forEach(([l, w], k) => {
      const y = 450 + k * 120;
      const o = fadeP(t, 1.0 + k * 0.15);
      s += box(96, y, w, 92, { o, rx: 46, fill: "none", color: PALE, dash: true }) + text(166, y + 63, l, { o, fill: PALE, cursor: true });
    });
    const glow = (t0) => { const u = (t - t0) / 0.7; return u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u); };
    const linux = (cx, y, o) => text(cx, y, "Linux", { anchor: "middle", weight: 700, o });
    const od = fadeP(t, 0.7);
    s += laptop(1471, 112, 460, od, linux(1471, 222, od) + chip(1471, 300, 46, glow(2.2)));
    s += slab(1150, 506, 280, 334, 28, od, linux(1290, 640, od) + chip(1290, 720, 46, glow(2.5)));
    s += slab(1560, 506, 180, 334, 28, od, linux(1650, 640, od) + chip(1650, 720, 46, glow(2.8)));
    return s;
  },
  // End card.
  "p16-pilot": (t) => {
    return text(960, 340, "Linux Lab", { size: 100, weight: 700, anchor: "middle", o: fadeP(t, 0.1), cursor: "after" }) +
      text(960, 475, "A real Linux machine for every student,", { size: 60, anchor: "middle", o: fadeP(t, 0.5) }) +
      text(960, 550, "in a browser tab", { size: 60, anchor: "middle", o: fadeP(t, 0.5) }) +
      text(960, 685, "linuxlab.oriolrius.me", { size: 36, weight: 400, anchor: "middle", fill: PALE, o: fadeP(t, 0.9) });
  },
};

// After layout: an orange block cursor before each text marked data-cursor
// (after it for the wordmark), sized from the font size.
function placeCursors(svg) {
  for (const el of svg.querySelectorAll("text[data-cursor]")) {
    const size = Number(el.getAttribute("font-size"));
    const b = el.getBBox();
    const w = Math.round(size * 0.42);
    const h = Math.round(size * 0.78);
    const y = Number(el.getAttribute("y")) - Math.round(size * 0.72);
    const after = el.dataset.cursor === "after";
    const x = after ? b.x + b.width + size * 0.18 : b.x - w - size * 0.28;
    const r = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    r.setAttribute("x", x.toFixed(1));
    r.setAttribute("y", String(y));
    r.setAttribute("width", String(w));
    r.setAttribute("height", String(h));
    r.setAttribute("fill", ORANGE);
    r.setAttribute("opacity", el.getAttribute("opacity"));
    el.after(r);
  }
}

// ---- the frame --------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
$("bg").innerHTML = BG;
let lastSrc = "";

window.frame = async function frame(i) {
  const TL = window.TL;
  const sc = TL.scenes.find((s) => i >= s.frame0 && i < s.frame0 + s.frames) ?? TL.scenes[TL.scenes.length - 1];
  const t = (i - sc.frame0) / FPS;
  const card = $("card");
  const img = $("footage");
  const c = sc.clip;
  const showClip = c && t >= c.from && (c.until == null || t < c.until);
  if (showClip) {
    const k = Math.max(0, Math.min(c.frames - 1, Math.floor((t - c.from) * FPS + 1e-6)));
    const src = `/clips/${c.ref}/${String(k + 1).padStart(4, "0")}.jpg`;
    Object.assign(card.style, { left: `${c.card.x}px`, top: `${c.card.y}px`, width: `${c.card.w}px`, height: `${c.card.h}px` });
    img.width = c.card.footage.w;
    img.height = c.card.footage.h;
    if (src !== lastSrc) { img.src = src; lastSrc = src; await img.decode(); }
    card.hidden = false;
  } else {
    card.hidden = true;
  }
  const fg = $("fg");
  fg.innerHTML = (SCENES[sc.id]?.(t, sc) ?? "") + (showClip ? marks(sc, t) : "") + caption(sc.caption);
  placeCursors(fg);
  return { scene: sc.id, t };
};
window.ready = (async () => {
  await document.fonts.ready;
  await Promise.all(["400", "500", "700"].map((w) => document.fonts.load(`${w} 48px "Ubuntu"`)));
  return [...document.fonts].filter((f) => f.family.replace(/"/g, "") === "Ubuntu").map((f) => `${f.weight}:${f.status}`);
})();
