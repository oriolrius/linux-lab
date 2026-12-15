// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// /kw-runtime.js on the server: the deployment's settings that the server
// reads from its environment when it runs, so that one built image serves
// any deployment. index.html loads it before the page module, which reads
// self.__KW_RUNTIME__ (src/config.ts runtimeSetting()); a value here wins
// over the same setting given at build time.
//   KW_TAILNET  "<login server> <mkey:hex> [exit node]": the deployment's
//               tailnet (config.ts DEPLOYMENT_TAILNET); empty: the build's.
import { defineHandler } from "nitro";

/** The script's text for these settings: one assignment, JSON (no code from the environment). */
export function runtimeScript(env: Record<string, string | undefined>): string {
	const settings = { tailnet: (env.KW_TAILNET ?? "").trim() };
	return `self.__KW_RUNTIME__=${JSON.stringify(settings).replace(/</g, "\\u003c")};\n`;
}

export default defineHandler(() => new Response(runtimeScript(process.env), {
	headers: {
		"content-type": "text/javascript; charset=utf-8",
		"cache-control": "no-store",
		"cross-origin-resource-policy": "same-origin",
	},
}));
