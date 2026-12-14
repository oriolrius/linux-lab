// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Starts the master take of a video (README.md here): it loads the video's director,
// ../videos/<slug>/take.mjs, which acts out the recorded scenes of its script with the
// shared core (director.mjs) and writes the marks file of the assembly tool.
//
//   node take.mjs [--video SLUG] [options]     SLUG default: linux-lab-demo
//   node take.mjs --video SLUG --help          the options and the recorded scenes
//
// The options are in director.mjs. Outputs: /var/tmp/linuxlab-demo/<slug>/recording/.
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { video, videoOption } from "../tools/video.mjs";

const V = video(videoOption([...process.argv]));
if (!existsSync(V.takeFile)) {
	console.error(`take.mjs: no ${V.takeFile}: the scenes of a video live there (README.md, "Add a new video")`);
	process.exit(2);
}
await import(pathToFileURL(V.takeFile).href);
