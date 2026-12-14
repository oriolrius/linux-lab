#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The sound and the final files of the promo video.
//   1. The narration: each scene's WAV at its time in timeline.json, with the
//      gentle voice compressor of the older pipeline (../../voice/README.md).
//   2. The music bed (music.py) at MUSIC_LUFS, ducked under the voice with a
//      sidechain compressor, faded in and out.
//   3. Voice + music to -16 LUFS integrated (two-pass loudnorm), true peak -1.5 dB.
//   4. With video/picture.mp4 (render.mjs): H.264 yuv420p two-pass at a bit rate
//      that keeps the file under --max-mb, AAC 128 kb/s, faststart.
//   5. The poster (last frame of p03-desktop, 1280x720), then everything to
//      final/ and, with --publish, to ../../../public/media/ (mode 644).
//
//   node mix.mjs [--max-mb 24] [--no-music] [--publish]
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WORK = join(process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo", "promo");
const MEDIA = join(HERE, "..", "..", "..", "public", "media");
const FINAL = join(WORK, "final");
const args = process.argv.slice(2);
const maxMb = Number(args.includes("--max-mb") ? args[args.indexOf("--max-mb") + 1] : 24);
const MUSIC_LUFS = -31; // before ducking; the voice is about -17
const tl = JSON.parse(readFileSync(join(WORK, "timeline.json"), "utf8"));
const D = tl.duration;
mkdirSync(FINAL, { recursive: true });

const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-v", "error", "-y", ...a], { stdio: ["ignore", "inherit", "inherit"] });
// ffmpeg writes the loudnorm JSON on stderr.
function loud(file) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"], { encoding: "utf8" });
  const m = r.stderr.match(/\{[\s\S]*?\}/g);
  return JSON.parse(m[m.length - 1]);
}

// 1. Narration.
const voice = join(WORK, "voice.wav");
const ins = tl.scenes.flatMap((s) => ["-i", s.voice.file]);
const delays = tl.scenes.map((s, k) => `[${k}:a]aresample=48000,adelay=${Math.round(s.voice.at * 1000)}:all=1[v${k}]`).join(";");
ff([...ins, "-filter_complex",
  `${delays};${tl.scenes.map((_, k) => `[v${k}]`).join("")}amix=inputs=${tl.scenes.length}:normalize=0,` +
  `acompressor=threshold=-20dB:ratio=2.5:attack=6:release=140,apad=whole_dur=${D}[out]`,
  "-map", "[out]", "-ac", "1", "-ar", "48000", "-t", String(D), voice]);

// 2. Music.
const noMusic = args.includes("--no-music");
const music = join(WORK, "music.wav");
const mixed = join(WORK, "mix.wav");
if (!noMusic) {
  execFileSync("uv", ["run", "--quiet", "--with", "numpy", "--with", "scipy", "python", join(HERE, "music.py"), join(WORK, "timeline.json"), music], { stdio: "inherit" });
  const m = loud(music);
  const gain = (MUSIC_LUFS - Number(m.input_i)).toFixed(2);
  ff(["-i", voice, "-i", music, "-filter_complex",
    `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asplit=2[vo][key];` +
    `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=${gain}dB,atrim=0:${D}[mu];` +
    `[mu][key]sidechaincompress=threshold=0.015:ratio=6:attack=40:release=600:makeup=1[duck];` +
    `[vo][duck]amix=inputs=2:normalize=0,afade=t=in:d=0.3,afade=t=out:st=${(D - 1.2).toFixed(2)}:d=1.2[out]`,
    "-map", "[out]", "-ar", "48000", mixed]);
} else {
  ff(["-i", voice, "-af", `aformat=channel_layouts=stereo,afade=t=out:st=${(D - 0.6).toFixed(2)}:d=0.6`, "-ar", "48000", mixed]);
}

// 3. Loudness, two passes.
const L = loud(mixed);
const audio = join(WORK, "audio.m4a");
ff(["-i", mixed, "-af", `loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${L.input_i}:measured_TP=${L.input_tp}:measured_LRA=${L.input_lra}:measured_thresh=${L.input_thresh}:offset=${L.target_offset}:linear=true,aresample=48000`,
  "-c:a", "aac", "-b:a", "128k", audio]);
const after = loud(audio);
console.log(`loudness: ${after.input_i} LUFS integrated, true peak ${after.input_tp} dBTP`);

// 4. Video, two-pass to the size limit.
const picture = join(WORK, "video", "picture.mp4");
const mp4 = join(FINAL, "promo.mp4");
const kbps = Math.floor(((maxMb * 8 * 1000) / D) * 0.96 - 128);
const v = ["-c:v", "libx264", "-preset", "slow", "-b:v", `${kbps}k`, "-maxrate", `${Math.round(kbps * 2)}k`, "-bufsize", `${kbps * 4}k`,
  "-pix_fmt", "yuv420p", "-r", "30", "-g", "60", "-profile:v", "high"];
const passlog = join(WORK, "x264pass");
ff(["-i", picture, ...v, "-pass", "1", "-passlogfile", passlog, "-an", "-f", "mp4", "/dev/null"]);
ff(["-i", picture, "-i", audio, ...v, "-pass", "2", "-passlogfile", passlog, "-map", "0:v", "-map", "1:a", "-c:a", "copy", "-shortest", "-movflags", "+faststart", mp4]);
const mb = statSync(mp4).size / 1e6;
console.log(`promo.mp4: ${mb.toFixed(1)} MB at ${kbps} kb/s video`);

// 5. Poster: the last frame of the desktop scene.
const p3 = tl.scenes.find((s) => s.id === "p03-desktop");
const at = ((p3.frame0 + p3.frames - 1) / tl.fps).toFixed(3);
ff(["-ss", at, "-i", picture, "-frames:v", "1", "-vf", "scale=1280:720:flags=lanczos", "-q:v", "3", join(FINAL, "promo.jpg")]);

if (args.includes("--publish")) {
  for (const f of ["promo.mp4", "promo.jpg", "promo.vtt", "promo.chapters.json"]) {
    copyFileSync(join(FINAL, f), join(MEDIA, f));
    chmodSync(join(MEDIA, f), 0o644);
  }
  console.log(`copied to ${MEDIA}`);
}
