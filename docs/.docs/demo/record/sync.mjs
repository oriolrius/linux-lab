// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Finds the sync flashes (xflash.mjs: a full-screen magenta window) in a master file: the
// first frame, in each source, whose picture is mostly magenta near an expected time.
import { execFileSync } from "node:child_process";

/**
 * Looks for the first magenta frame of the source at x (width w) between t - before and
 * t + after (seconds, master timeline). Returns { frame, t } or null.
 */
export function findFlash(file, x, w, t, { before = 1, after = 1.5, h = 1008 } = {}) {
	const ss = Math.max(0, t - before);
	const out = execFileSync("ffmpeg", ["-hide_banner", "-nostdin", "-ss", ss.toFixed(3), "-i", file, "-t", String(before + after),
		"-vf", `crop=${w}:${h}:${x}:0,scale=16:8:flags=area,format=rgb24`, "-f", "rawvideo", "-vsync", "passthrough", "-"],
	{ maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
	const fsz = 16 * 8 * 3;
	// Frame times: the frames come in order from the first frame at or after ss.
	const first = Math.ceil(ss * 30 - 1e-6);
	for (let i = 0; i * fsz < out.length; i++) {
		let mag = 0;
		for (let p = 0; p < 128; p++) {
			const r = out[i * fsz + p * 3], g = out[i * fsz + p * 3 + 1], b = out[i * fsz + p * 3 + 2];
			if (r > 200 && b > 200 && g < 60) mag++;
		}
		if (mag > 120) return { frame: first + i, t: (first + i) / 30 };
	}
	return null;
}
