// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Build-time constants from vite.config.ts (define).

/** The About dialog's build details; empty strings where unknown. */
declare const __KW_BUILD__: {
	/** Linux release from the base bundle's banner (7.3.8+). */
	linux: string;
	/** The kernel's GitHub release tag (web/scripts/kernel.ts pageSource()), or "local" (a local build: KW_KERNEL, KW_DISTROS or auto-detected). */
	kernel: string;
	/** The page's commit hash and its date (ISO 8601). */
	commit: string;
	date: string;
};

/** KW_WISP at build time, split at commas: the page's default Wisp servers (net.ts); empty for the project's own. */
declare const __KW_WISP__: readonly string[];

/** KW_PRESENCE at build time: where the page posts its heartbeat (presence.ts); empty for none. */
declare const __KW_PRESENCE__: string;

/** KW_STUDENT at build time: the welcome form's API (welcome.ts); empty for no form. */
declare const __KW_STUDENT__: string;

/** KW_VERSION at build time, else git describe of the console-v* tags or the short commit (vite.config.ts); empty where unknown. */
declare const __KW_VERSION__: string;

/** KW_APPS at build time, split at commas: the ids of the launcher groups shown (apps/index.ts); empty for all. */
declare const __KW_APPS__: readonly string[];

/** KW_DESKTOP_THEME at build time: the desktop theme of a profile that chose none (themes/index.ts); empty for the one by the device. */
declare const __KW_DESKTOP_THEME__: string;

/**
 * The build's brand pack (KW_BRAND, else the campus theme's own, themes/campus/brand/;
 * vite.config.ts): what its brand.json and links.json say.
 */
declare const __KW_BRAND__: {
	/** The lab's name (services.ts labName). */
	name: string;
	/** Its short name, next to the campus theme's logo. */
	shortName: string;
	/** The campus theme's name in Settings, Desktop (themes/index.ts). */
	themeName: string;
	/** The organisation that runs the lab, which the campus theme names; empty where the pack names none. */
	organization: string;
	/** Bookmarks after the Web window's own (webview.ts WEB_LINKS). */
	links: readonly { title: string; url: string; desc: string }[];
};

/** KW_TAILNET at build time: "<login server> <mkey:hex> [exit node]", the deployment's tailnet (config.ts DEPLOYMENT_TAILNET); empty for none. */
declare const __KW_TAILNET__: string;

/**
 * The page's kernel and distro images (vite.config.ts, web/scripts/kernel.ts
 * pageSource()): the base bundle's UP kernel and its SMP one (null without
 * an SMP patch), the guest GL renderer's virgl.mjs (null without one; fetched
 * only with the GL option), the guest Vulkan renderer's kwvk-naga.wasm (null
 * without it; fetched only with the Vulkan option), and the images, debian first.
 */
declare module "virtual:unkernel-kernel" {
	export const kernelUrl: URL;
	export const kernelSmpUrl: URL | null;
	export const glUrl: URL | null;
	export const vkShaderUrl: URL | null;
	export const distros: { name: string; url: string; size: number; imageId?: string }[];
}
