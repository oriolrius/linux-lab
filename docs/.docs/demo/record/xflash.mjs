// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// A tiny X11 client (the core protocol over the display's Unix socket, no library) for the
// sync event of a take (display :n's abstract socket): it maps a magenta override-redirect
// window over the whole screen, waits until the server has drawn it (a round trip), keeps it
// for `ms`, and unmaps it. The capture then holds a magenta frame at a known wall-clock time
// (magenta: nothing else on the screen has that colour, sync.mjs finds it).
import net from "node:net";

const pad4 = (n) => (4 - (n % 4)) % 4;

/** Connects to display `:n` (Xvfb without auth). Returns { flash(ms), close() }. */
export async function xconnect(n, { color = 0xff00ff } = {}) {
	const sock = net.connect(`\0/tmp/.X11-unix/X${n}`); // the abstract socket (rig.mjs startXvfb)
	await new Promise((ok, err) => { sock.once("connect", ok); sock.once("error", err); });
	let buf = Buffer.alloc(0);
	const waiters = [];
	sock.on("data", (d) => {
		buf = Buffer.concat([buf, d]);
		while (waiters.length && buf.length >= waiters[0].need(buf)) {
			const w = waiters.shift();
			const len = w.need(buf);
			const chunk = buf.subarray(0, len);
			buf = buf.subarray(len);
			w.ok(chunk);
		}
	});
	const read = (need) => new Promise((ok) => {
		waiters.push({ need, ok });
		sock.emit("data", Buffer.alloc(0));
	});
	// Connection setup: little endian, protocol 11.0, no authorization.
	const req = Buffer.alloc(12);
	req.write("l", 0);
	req.writeUInt16LE(11, 2);
	sock.write(req);
	const setup = await read((b) => (b.length < 8 ? Infinity : 8 + b.readUInt16LE(6) * 4));
	if (setup[0] !== 1) throw new Error(`X setup failed on :${n}: ${setup.subarray(8).toString()}`);
	const idBase = setup.readUInt32LE(12);
	const vendorLen = setup.readUInt16LE(24);
	const nFormats = setup[29];
	const s = 40 + vendorLen + pad4(vendorLen) + 8 * nFormats;
	const root = setup.readUInt32LE(s);
	const width = setup.readUInt16LE(s + 20);
	const height = setup.readUInt16LE(s + 22);
	const wid = idBase | 1;
	// CreateWindow: InputOutput, background pixel `color`, override-redirect.
	const cw = Buffer.alloc(40);
	cw.writeUInt8(1, 0);
	cw.writeUInt16LE(10, 2);
	cw.writeUInt32LE(wid, 4);
	cw.writeUInt32LE(root, 8);
	cw.writeUInt16LE(width, 16);
	cw.writeUInt16LE(height, 18);
	cw.writeUInt16LE(1, 22); // InputOutput
	cw.writeUInt32LE(0x2 | 0x200, 28); // BackPixel | OverrideRedirect
	cw.writeUInt32LE(color, 32); // a TrueColor pixel: 0xRRGGBB
	cw.writeUInt32LE(1, 36);
	sock.write(cw);
	const simple = (op) => { const b = Buffer.alloc(8); b.writeUInt8(op, 0); b.writeUInt16LE(2, 2); b.writeUInt32LE(wid, 4); return b; };
	/** A round trip (GetInputFocus): the server has done every earlier request. */
	const sync = async () => {
		const b = Buffer.alloc(4);
		b.writeUInt8(43, 0);
		b.writeUInt16LE(1, 2);
		sock.write(b);
		// Skip events and errors (32 bytes each) until the reply (type 1).
		for (;;) {
			const r = await read((x) => (x.length < 32 ? Infinity : 32));
			if (r[0] === 1) return;
		}
	};
	await sync();
	return {
		width, height,
		/** Shows the window; returns the wall-clock ms (performance.timeOrigin based) when the server had drawn it. */
		async flash(ms = 45) {
			// ConfigureWindow stack-mode Above: MapWindow does not raise, and windows made
			// after this one (Chrome's) are above it.
			const cfg = Buffer.alloc(16);
			cfg.writeUInt8(12, 0);
			cfg.writeUInt16LE(4, 2);
			cfg.writeUInt32LE(wid, 4);
			cfg.writeUInt16LE(0x40, 8); // StackMode
			cfg.writeUInt32LE(0, 12); // Above
			sock.write(cfg);
			sock.write(simple(8)); // MapWindow
			await sync();
			const at = performance.timeOrigin + performance.now();
			await new Promise((r) => setTimeout(r, ms));
			sock.write(simple(10)); // UnmapWindow
			await sync();
			return at;
		},
		close() { sock.end(); },
	};
}
