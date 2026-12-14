// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The desktop stream, for a deployment with a backoffice: with KW_STUDENT set
// at build time (vite.config.ts), the page paints itself once a second (the
// wallpaper, the top bar, the Dock, every window and what it shows) on a
// hidden 1920x1080 canvas (stretched to fill it) and sends it as a WebRTC
// video (VP8, 1 fps) to the backoffice's media server (Kurento), which
// records it and shows it, live, to the instructor. No screen-capture
// prompt: the page draws its own DOM.
//
// The painter is an approximation of the browser's: boxes (background colour
// or image, borders, rounded corners), text (each text node's client rects,
// with its computed font and colour), images, canvases, videos and SVG icons,
// in DOM order with siblings sorted by z-index, clipped by overflow, and the
// top layer (modal dialogs, popovers) last. Cross-origin frames are a grey box.
// WebGL canvases (the Wayland clients) keep their drawing buffer
// (preserveDrawingBuffer, patched below before any is made), so a copy taken
// between their frames is not blank.
//
// Signalling: <KW_STUDENT>desktop/ws?tab=<tab> (backoffice desktop.go). A
// lost connection is opened again; each connection is its own recording.
import { tab } from "./presence.ts";
import { report } from "./services.ts";

const PERIOD = 1000; // ms between frames: one frame a second
// The video is always WIDTH x HEIGHT: the page is stretched to it (each axis on its own), so
// every recording has the same size whatever the student's window.
const WIDTH = 1920;
const HEIGHT = 1080;
const MAX_ELEMENTS = 12000;
const MAX_TEXTS = 8000;
const MAX_BITRATE = 400_000;

// Before any WebGL context exists (main.tsx imports this module first).
if (__KW_STUDENT__) {
	const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, type: string, opts?: object) => RenderingContext | null;
	(HTMLCanvasElement.prototype as unknown as { getContext: typeof get }).getContext = function (type: string, opts?: object) {
		if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") opts = { ...opts, preserveDrawingBuffer: true };
		return get.call(this, type, opts);
	};
}

type Rect = { x: number; y: number; w: number; h: number };

const images = new Map<string, HTMLImageElement | null>(); // background images and SVGs, loading (null) or loaded
function image(src: string): HTMLImageElement | null {
	const have = images.get(src);
	if (have !== undefined) return have?.complete && have.naturalWidth ? have : null;
	if (images.size > 400) images.clear();
	const img = new Image();
	images.set(src, img);
	img.decoding = "async";
	img.onerror = () => images.set(src, null);
	img.src = src;
	return null;
}

const SVG_PROPS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "opacity"];

/** An inline SVG as an image: a copy with the styles CSS gave it (a class
 *  does not follow the markup into an image), currentColor resolved. */
function svgImage(el: SVGSVGElement, st: CSSStyleDeclaration): HTMLImageElement | null {
	const copy = el.cloneNode(true) as SVGSVGElement;
	const src = [el, ...el.querySelectorAll("*")];
	const dst = [copy, ...copy.querySelectorAll("*")];
	if (src.length > 400) return null;
	src.forEach((n, i) => {
		const cs = getComputedStyle(n);
		const d = dst[i] as SVGElement;
		d.removeAttribute("class");
		for (const p of SVG_PROPS) {
			const v = cs.getPropertyValue(p);
			if (v) d.style.setProperty(p, v);
		}
	});
	copy.setAttribute("width", String(el.getBoundingClientRect().width || 24));
	copy.setAttribute("height", String(el.getBoundingClientRect().height || 24));
	copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
	let xml = new XMLSerializer().serializeToString(copy);
	if (xml.length > 64_000) return null;
	xml = xml.replace(/currentColor/g, st.color);
	return image(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`);
}

let scratchCanvas: HTMLCanvasElement | null = null;
function scratch(w: number, h: number): HTMLCanvasElement {
	const c = (scratchCanvas ??= document.createElement("canvas"));
	if (c.width < w) c.width = w;
	if (c.height < h) c.height = h;
	return c;
}

function alpha(c: string): boolean {
	return !!c && c !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(c) && !/\/\s*0\)$/.test(c);
}

function px(v: string): number {
	return parseFloat(v) || 0;
}

function intersect(a: Rect, b: Rect): Rect | null {
	const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
	const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
	return w > 0 && h > 0 ? { x, y, w, h } : null;
}

class Painter {
	private ctx: CanvasRenderingContext2D;
	private elements = 0;
	private texts = 0;
	private top: Element[] = [];
	private range = document.createRange();

	constructor(ctx: CanvasRenderingContext2D) {
		this.ctx = ctx;
	}

	paint(): void {
		const ctx = this.ctx;
		this.elements = this.texts = 0;
		this.top = [];
		const view = { x: 0, y: 0, w: innerWidth, h: innerHeight };
		const rootBg = getComputedStyle(document.documentElement).backgroundColor;
		const bodyBg = getComputedStyle(document.body).backgroundColor;
		ctx.fillStyle = alpha(bodyBg) ? bodyBg : alpha(rootBg) ? rootBg : "#000";
		ctx.fillRect(0, 0, innerWidth, innerHeight);
		this.element(document.body, view, 1, false);
		for (const el of this.top) this.element(el, view, 1, true);
	}

	private element(el: Element, clip: Rect, opacity: number, topLayer: boolean): void {
		if (++this.elements > MAX_ELEMENTS) return;
		if (!topLayer && el !== document.body && el.matches(":modal, :popover-open")) {
			this.top.push(el);
			return;
		}
		const st = getComputedStyle(el);
		if (st.display === "none") return;
		const op = opacity * (parseFloat(st.opacity) || 0);
		if (op <= 0.01) return;
		const visible = st.visibility !== "hidden";
		const r = el.getBoundingClientRect();
		const box = { x: r.left, y: r.top, w: r.width, h: r.height };
		const ctx = this.ctx;
		const shown = intersect(box, clip);
		if (visible && shown && st.display !== "contents") {
			ctx.save();
			ctx.globalAlpha = op;
			ctx.beginPath();
			ctx.rect(clip.x, clip.y, clip.w, clip.h);
			ctx.clip();
			this.box(el, st, box);
			ctx.restore();
		}
		// Children: a box that clips them, or one wholly out of the clip with
		// nothing positioned in it, stops here.
		const clips = st.overflowX !== "visible" || st.overflowY !== "visible" || st.contain.includes("paint") || st.contain === "strict";
		let inner = clip;
		if (clips && st.display !== "contents") {
			const c = intersect(box, clip);
			if (!c) return;
			inner = c;
		}
		if (el instanceof HTMLCanvasElement || el instanceof HTMLImageElement || el instanceof HTMLVideoElement ||
			el instanceof SVGSVGElement || el instanceof HTMLIFrameElement || el instanceof HTMLInputElement ||
			el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return;
		const kids: { z: number; n: Node }[] = [];
		for (let n = el.firstChild; n; n = n.nextSibling) {
			if (n.nodeType === Node.TEXT_NODE) {
				if (visible) kids.push({ z: 0, n });
			} else if (n.nodeType === Node.ELEMENT_NODE) {
				const cs = getComputedStyle(n as Element);
				const z = cs.position !== "static" && cs.zIndex !== "auto" ? parseInt(cs.zIndex, 10) || 0 : 0;
				kids.push({ z, n });
			}
		}
		kids.sort((a, b) => a.z - b.z); // stable: DOM order within one z
		for (const { n } of kids) {
			if (n.nodeType === Node.TEXT_NODE) this.text(n as Text, st, inner, op);
			else this.element(n as Element, inner, op, false);
		}
	}

	private path(st: CSSStyleDeclaration, b: Rect): void {
		const rad = [st.borderTopLeftRadius, st.borderTopRightRadius, st.borderBottomRightRadius, st.borderBottomLeftRadius]
			.map((v) => Math.min(px(v), b.w / 2, b.h / 2));
		this.ctx.beginPath();
		if (rad.some((v) => v > 0)) this.ctx.roundRect(b.x, b.y, b.w, b.h, rad);
		else this.ctx.rect(b.x, b.y, b.w, b.h);
	}

	private box(el: Element, st: CSSStyleDeclaration, b: Rect): void {
		const ctx = this.ctx;
		if (b.w < 0.5 || b.h < 0.5) return;
		const bg = st.backgroundColor;
		const bgImg = st.backgroundImage;
		const mask = st.maskImage || st.getPropertyValue("-webkit-mask-image");
		const m = mask && mask !== "none" ? /url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)/.exec(mask) : null;
		if (m) {
			// An icon: the background (a colour) through the mask's image.
			const img = image((m[1] ?? m[2] ?? m[3] ?? "").trim());
			if (img && alpha(bg)) {
				const tf = ctx.getTransform();
				const k = Math.max(tf.a, tf.d); // the scratch's resolution; drawn back stretched into the box
				const w = Math.max(1, Math.round(b.w * k)), h = Math.max(1, Math.round(b.h * k));
				const tmp = scratch(w, h);
				const t = tmp.getContext("2d")!;
				t.globalCompositeOperation = "source-over";
				t.clearRect(0, 0, w, h);
				const size = (st.maskSize || st.getPropertyValue("-webkit-mask-size") || "").split(",")[0]?.trim();
				let dw = w, dh = h;
				if (size === "contain" || size === "cover") {
					const f = (size === "cover" ? Math.max : Math.min)(w / img.naturalWidth, h / img.naturalHeight);
					dw = img.naturalWidth * f;
					dh = img.naturalHeight * f;
				} else if (size && size !== "auto" && !size.endsWith("%")) {
					dw = (px(size.split(/\s+/)[0] ?? "") || b.w) * k;
					dh = dw * img.naturalHeight / img.naturalWidth;
				}
				t.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
				t.globalCompositeOperation = "source-in";
				t.fillStyle = bg;
				t.fillRect(0, 0, w, h);
				ctx.drawImage(tmp, 0, 0, w, h, b.x, b.y, b.w, b.h);
			}
			return;
		}
		const rounded = px(st.borderTopLeftRadius) > 0 || px(st.borderBottomRightRadius) > 0;
		if (alpha(bg) || bgImg !== "none" || rounded) {
			ctx.save();
			this.path(st, b);
			ctx.clip();
			if (alpha(bg)) {
				ctx.fillStyle = bg;
				ctx.fillRect(b.x, b.y, b.w, b.h);
			}
			if (bgImg !== "none") this.background(bgImg, st, b);
			if (el instanceof HTMLCanvasElement || el instanceof HTMLImageElement || el instanceof HTMLVideoElement) this.media(el, st, b);
			ctx.restore();
		} else if (el instanceof HTMLCanvasElement || el instanceof HTMLImageElement || el instanceof HTMLVideoElement) {
			this.media(el, st, b);
		}
		if (el instanceof SVGSVGElement) {
			const img = svgImage(el, st);
			if (img) ctx.drawImage(img, b.x, b.y, b.w, b.h);
		} else if (el instanceof HTMLIFrameElement) {
			ctx.fillStyle = "#2a2a2a";
			ctx.fillRect(b.x, b.y, b.w, b.h);
		} else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
			const v = el instanceof HTMLSelectElement ? el.selectedOptions[0]?.text ?? "" :
				el instanceof HTMLInputElement && ["password", "hidden", "checkbox", "radio", "range", "file"].includes(el.type) ? "" :
				el.value || (el as HTMLInputElement).placeholder || "";
			if (v) {
				ctx.save();
				ctx.beginPath();
				ctx.rect(b.x, b.y, b.w, b.h);
				ctx.clip();
				ctx.font = st.font || `${st.fontSize} ${st.fontFamily}`;
				ctx.fillStyle = el.value ? st.color : "rgba(128,128,128,.8)";
				ctx.textBaseline = "middle";
				const lines = v.split("\n");
				const lh = px(st.lineHeight) || px(st.fontSize) * 1.3;
				const y0 = el instanceof HTMLTextAreaElement ? b.y + px(st.paddingTop) + lh / 2 : b.y + b.h / 2;
				lines.slice(0, 200).forEach((l, i) => ctx.fillText(l, b.x + px(st.paddingLeft) + px(st.borderLeftWidth), y0 + i * lh));
				ctx.restore();
			}
		}
		this.borders(st, b);
	}

	private borders(st: CSSStyleDeclaration, b: Rect): void {
		const ctx = this.ctx;
		const sides = [
			{ w: px(st.borderTopWidth), c: st.borderTopColor, s: st.borderTopStyle, r: (w: number) => ({ x: b.x, y: b.y, w: b.w, h: w }) },
			{ w: px(st.borderRightWidth), c: st.borderRightColor, s: st.borderRightStyle, r: (w: number) => ({ x: b.x + b.w - w, y: b.y, w, h: b.h }) },
			{ w: px(st.borderBottomWidth), c: st.borderBottomColor, s: st.borderBottomStyle, r: (w: number) => ({ x: b.x, y: b.y + b.h - w, w: b.w, h: w }) },
			{ w: px(st.borderLeftWidth), c: st.borderLeftColor, s: st.borderLeftStyle, r: (w: number) => ({ x: b.x, y: b.y, w, h: b.h }) },
		].filter((d) => d.w > 0 && d.s !== "none" && d.s !== "hidden" && alpha(d.c));
		if (!sides.length) return;
		const first = sides[0]!;
		if (sides.length === 4 && sides.every((d) => d.w === first.w && d.c === first.c)) {
			const h = first.w / 2;
			this.path(st, { x: b.x + h, y: b.y + h, w: b.w - first.w, h: b.h - first.w });
			ctx.lineWidth = first.w;
			ctx.strokeStyle = first.c;
			ctx.stroke();
			return;
		}
		for (const d of sides) {
			const r = d.r(d.w);
			ctx.fillStyle = d.c;
			ctx.fillRect(r.x, r.y, r.w, r.h);
		}
	}

	private background(bgImg: string, st: CSSStyleDeclaration, b: Rect): void {
		const ctx = this.ctx;
		// Layers are painted last first.
		const layers = bgImg.match(/(?:url\((?:"[^"]*"|'[^']*'|[^)]*)\)|(?:repeating-)?(?:linear|radial|conic)-gradient\((?:[^()]|\([^()]*\))*\))/g) ?? [];
		for (const layer of layers.reverse()) {
			if (layer.startsWith("url(")) {
				const src = layer.slice(4, -1).trim().replace(/^["']|["']$/g, "");
				const img = image(src);
				if (!img) continue;
				let { naturalWidth: iw, naturalHeight: ih } = img;
				if (!iw || !ih) iw = ih = 32;
				const size = (st.backgroundSize.split(",")[0] ?? "auto").trim();
				let dw = iw, dh = ih;
				if (size === "cover" || size === "contain") {
					const k = (size === "cover" ? Math.max : Math.min)(b.w / iw, b.h / ih);
					dw = iw * k;
					dh = ih * k;
				} else if (size !== "auto" && size !== "auto auto") {
					const [sw = "auto", sh] = size.split(/\s+/);
					dw = sw.endsWith("%") ? b.w * px(sw) / 100 : px(sw) || iw;
					dh = !sh || sh === "auto" ? dw * ih / iw : sh.endsWith("%") ? b.h * px(sh) / 100 : px(sh);
				}
				const pos = (st.backgroundPosition.split(",")[0] ?? "").trim().split(/\s+/);
				const at = (v: string | undefined, free: number) => !v ? free / 2 : v.endsWith("%") ? free * px(v) / 100 : px(v);
				const x = b.x + at(pos[0], b.w - dw), y = b.y + at(pos[1] ?? pos[0], b.h - dh);
				if (st.backgroundRepeat.startsWith("no-repeat") || size === "cover") ctx.drawImage(img, x, y, dw, dh);
				else {
					for (let ty = y - Math.ceil((y - b.y) / dh) * dh; ty < b.y + b.h; ty += dh)
						for (let tx = x - Math.ceil((x - b.x) / dw) * dw; tx < b.x + b.w; tx += dw) ctx.drawImage(img, tx, ty, dw, dh);
				}
			} else {
				// A gradient: its colours, as a plain gradient in the same direction (good enough at 1 fps).
				const stops = layer.match(/(?:rgba?|hsla?|oklch|oklab|color)\([^)]*\)|#[0-9a-f]{3,8}\b|\btransparent\b/gi) ?? [];
				if (!stops.length) continue;
				const g = layer.includes("radial") ? ctx.createRadialGradient(b.x + b.w / 2, b.y, 0, b.x + b.w / 2, b.y, Math.max(b.w, b.h))
					: ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
				stops.forEach((c, i) => {
					try {
						g.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), c);
					} catch { /* a colour the canvas does not parse */ }
				});
				ctx.fillStyle = g;
				ctx.fillRect(b.x, b.y, b.w, b.h);
			}
		}
	}

	private media(el: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement, st: CSSStyleDeclaration, b: Rect): void {
		const ctx = this.ctx;
		const [iw, ih] = el instanceof HTMLCanvasElement ? [el.width, el.height] :
			el instanceof HTMLImageElement ? [el.naturalWidth, el.naturalHeight] : [el.videoWidth, el.videoHeight];
		if (!iw || !ih) return;
		if (el instanceof HTMLImageElement && !el.complete) return;
		// The content box, fitted as object-fit says.
		const cb = { x: b.x + px(st.borderLeftWidth) + px(st.paddingLeft), y: b.y + px(st.borderTopWidth) + px(st.paddingTop),
			w: b.w - px(st.borderLeftWidth) - px(st.borderRightWidth) - px(st.paddingLeft) - px(st.paddingRight),
			h: b.h - px(st.borderTopWidth) - px(st.borderBottomWidth) - px(st.paddingTop) - px(st.paddingBottom) };
		let dw = cb.w, dh = cb.h;
		const fit = st.objectFit;
		if (fit === "contain" || fit === "cover") {
			const k = (fit === "cover" ? Math.max : Math.min)(cb.w / iw, cb.h / ih);
			dw = iw * k;
			dh = ih * k;
		}
		try {
			ctx.drawImage(el, cb.x + (cb.w - dw) / 2, cb.y + (cb.h - dh) / 2, dw, dh);
		} catch { /* a tainted or broken source */ }
	}

	private text(n: Text, st: CSSStyleDeclaration, clip: Rect, opacity: number): void {
		const s = n.data;
		if (!s.trim() || ++this.texts > MAX_TEXTS) return;
		const ctx = this.ctx;
		this.range.selectNodeContents(n);
		const rects = this.range.getClientRects();
		if (!rects.length) return;
		const bound = this.range.getBoundingClientRect();
		if (!intersect({ x: bound.left, y: bound.top, w: bound.width, h: bound.height }, clip)) return;
		ctx.save();
		ctx.globalAlpha = opacity;
		ctx.beginPath();
		ctx.rect(clip.x, clip.y, clip.w, clip.h);
		ctx.clip();
		ctx.font = st.font || `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
		ctx.fillStyle = st.color;
		ctx.textBaseline = "middle";
		const pre = st.whiteSpace.startsWith("pre") || st.whiteSpace === "break-spaces";
		const tt = st.textTransform;
		const shape = (t: string) => {
			t = pre ? t : t.replace(/\s+/g, " ");
			return tt === "uppercase" ? t.toUpperCase() : tt === "lowercase" ? t.toLowerCase() : t;
		};
		if (rects.length === 1) {
			const r = rects[0]!;
			ctx.fillText(shape(pre ? s : s.trim()), r.left, r.top + r.height / 2, r.width + 2);
		} else {
			// Several lines: each word where the layout put it.
			const re = pre ? /[^\n]+/g : /\S+/g;
			let m: RegExpExecArray | null;
			let words = 0;
			while ((m = re.exec(s)) && words++ < 4000) {
				this.range.setStart(n, m.index);
				this.range.setEnd(n, m.index + m[0].length);
				const rr = this.range.getClientRects();
				if (rr.length === 1) {
					const r = rr[0]!;
					if (r.bottom >= clip.y && r.top <= clip.y + clip.h) ctx.fillText(shape(m[0]), r.left, r.top + r.height / 2, r.width + 2);
				} else if (rr.length > 1 && pre) {
					// A long pre line that wrapped: per character group would be costly; draw it on its first rect.
					const r = rr[0]!;
					ctx.fillText(shape(m[0]), r.left, r.top + r.height / 2);
				}
			}
		}
		ctx.restore();
	}
}

/** The canvas, its track, and the frame loop. */
class Screen {
	readonly canvas = document.createElement("canvas");
	readonly track: MediaStreamTrack;
	private ctx: CanvasRenderingContext2D;
	private painter: Painter;
	private timer = 0;

	constructor() {
		this.ctx = this.canvas.getContext("2d", { alpha: false })!;
		this.painter = new Painter(this.ctx);
		this.size();
		this.track = this.canvas.captureStream(0).getVideoTracks()[0]!;
		(this.track as MediaStreamTrack & { contentHint: string }).contentHint = "text";
	}

	private size(): void {
		if (this.canvas.width !== WIDTH || this.canvas.height !== HEIGHT) {
			this.canvas.width = WIDTH;
			this.canvas.height = HEIGHT;
		}
	}

	frame(): void {
		this.size();
		// CSS pixels to video pixels, stretched: x and y have their own scale.
		this.ctx.setTransform(WIDTH / Math.max(1, innerWidth), 0, 0, HEIGHT / Math.max(1, innerHeight), 0, 0);
		try {
			this.painter.paint();
		} catch (e) {
			console.warn("screencast: paint", e);
		}
		(this.track as MediaStreamTrack & { requestFrame?: () => void }).requestFrame?.();
	}

	start(): void {
		if (this.timer) return;
		this.frame();
		this.timer = window.setInterval(() => this.frame(), PERIOD);
	}
}

class Publisher {
	private screen: Screen;
	private base: string;
	private tries = 0;
	private pc: RTCPeerConnection | null = null;
	private ws: WebSocket | null = null;

	constructor(base: string) {
		this.base = base;
		this.screen = new Screen();
		this.screen.start();
		this.open();
	}

	private open(): void {
		const url = new URL(`${this.base}desktop/ws?tab=${encodeURIComponent(tab)}`, location.href);
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		const ws = new WebSocket(url);
		this.ws = ws;
		let pc: RTCPeerConnection | null = null;
		const fail = () => {
			if (this.ws !== ws) return;
			this.ws = null;
			try { ws.close(); } catch { /* closed */ }
			pc?.close();
			if (this.pc === pc) this.pc = null;
			this.retry();
		};
		ws.onmessage = async (e) => {
			let m: { type: string; sdp?: string; candidate?: RTCIceCandidateInit; iceServers?: RTCIceServer[] };
			try {
				m = JSON.parse(e.data);
			} catch {
				return;
			}
			if (m.type === "config") {
				pc = new RTCPeerConnection({ iceServers: m.iceServers ?? [] });
				this.pc = pc;
				pc.onicecandidate = (ev) => {
					if (ev.candidate && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "candidate", candidate: ev.candidate.toJSON() }));
				};
				pc.onconnectionstatechange = () => {
					if (pc?.connectionState === "failed") fail();
					if (pc?.connectionState === "connected") {
						this.tries = 0;
						report({ id: "kurento", state: "ok", msg: "Started the desktop stream (WebRTC to Kurento, 1 frame a second)", short: "Kurento · live" });
					}
				};
				const tr = pc.addTransceiver(this.screen.track, { direction: "sendonly" });
				const vp8 = RTCRtpSender.getCapabilities?.("video")?.codecs.filter((c) => /vp8/i.test(c.mimeType));
				if (vp8?.length) tr.setCodecPreferences(vp8);
				const p = tr.sender.getParameters();
				p.encodings = [{ ...(p.encodings?.[0] ?? {}), maxFramerate: 1, maxBitrate: MAX_BITRATE }];
				(p as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference = "maintain-resolution";
				await tr.sender.setParameters(p).catch(() => {});
				const offer = await pc.createOffer();
				await pc.setLocalDescription(offer);
				ws.send(JSON.stringify({ type: "offer", sdp: offer.sdp }));
			} else if (m.type === "answer" && pc) {
				await pc.setRemoteDescription({ type: "answer", sdp: m.sdp });
			} else if (m.type === "candidate" && pc && m.candidate) {
				await pc.addIceCandidate(m.candidate).catch(() => {});
			} else if (m.type === "error") {
				fail();
			}
		};
		ws.onclose = fail;
		ws.onerror = () => {};
	}

	private retry(): void {
		this.tries++;
		report({ id: "kurento", state: "warn", msg: "The desktop stream (Kurento) is not connected: trying again", short: "Kurento · reconnecting" });
		setTimeout(() => this.open(), Math.min(60_000, 2000 * 2 ** Math.min(this.tries, 5)));
	}
}

let started = false;

/** Starts the desktop stream (once, in the top-level page, when the build has a backoffice). */
export function startScreencast(): void {
	const base = __KW_STUDENT__;
	if (started || !base || window.top !== window || typeof RTCPeerConnection === "undefined") return;
	if (typeof HTMLCanvasElement.prototype.captureStream !== "function") return;
	started = true;
	new Publisher(base);
}

/** One frame now, as a canvas (for tests and checks). */
export function paintOnce(): HTMLCanvasElement {
	const s = new Screen();
	s.frame();
	return s.canvas;
}
