// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// The unkernel page: Vite for the client (index.html, src/: React and
// Tailwind), Nitro for the build output (.output/ with the Node preset,
// `node .output/server/index.mjs`; .vercel/output/ on Vercel) and the
// response headers. The page is static: it runs the base bundle
// unkernel.wasm (its UP and SMP kernels, hashed assets in a build) with a
// read-only distro image read by URL, both from virtual:unkernel-kernel
// (scripts/kernel-plugin.ts, which also answers their files on the dev
// server), which scripts/kernel.ts pageSource() picks before anything else. The
// page's service worker (the guest preview's relay) is public/vm-sw.js, the
// preview's server fallback server/vm.ts.
//
// Build settings (environment variables, scripts/kernel.ts): KW_KERNEL and
// KW_DISTROS give the base bundle and the images; else a local build
// (vendor/build) when there is one and it may be used (not where CI or
// VERCEL is set, unless KW_LOCAL=1; KW_LOCAL=0 never); else the newest
// GitHub release (KW_KERNEL_RELEASE=<tag>: that one), whose files the page
// loads from the release mirror (KW_MIRROR); GITHUB_TOKEN for the API.
// KW_WISP=<url>[,<url>...]: the page's default Wisp servers (__KW_WISP__,
// src/net.ts) instead of the project's, which refuses other origins; a
// relative URL (/wisp/) is on the page's own origin.
// KW_PRESENCE=<url>: the page posts a heartbeat there (__KW_PRESENCE__,
// src/presence.ts); empty for none. KW_STUDENT=<url>: the welcome form's API
// (__KW_STUDENT__, src/welcome.ts); empty for no form.
// KW_VERSION=<version>: the deployment's version, shown by the lab's brand and boot
// screen (__KW_VERSION__, src/services.ts labVersion); else `git describe` of the
// console-v* tags (v1.0.0, v1.0.0-3-g1a2b3c4), else the short commit, else none.
// KW_APPS=<group>[,<group>...]: the launcher groups shown (__KW_APPS__,
// src/apps/index.ts: ids of src/apps/<group>/); empty for all.
// KW_DESKTOP_THEME=<id>: the desktop theme of a profile that chose none
// (__KW_DESKTOP_THEME__, src/themes/index.ts DEFAULT_THEME, and index.html's
// first paint), instead of the one by the device; a theme in src/themes/.
// A theme with a brand/ directory (campus) draws the build's brand pack, and
// as the build's theme it also gives the page that pack's title, description,
// icons and web app manifest (/brand/; brand()).
// KW_BRAND=<dir>: the brand pack (absolute, or relative to the repository's
// root), instead of the campus theme's own, src/themes/campus/brand/ (the
// neutral Linux Lab). A pack holds brand.json (name, shortName, description,
// color and background, for the page's head, the manifest and the lab's name;
// optional themeName, the theme's name in Settings, Desktop, by default
// Campus, and organization, who runs the lab), page.css (the --brand-*
// properties the theme reads, which the theme's own pack describes, and any
// @font-face), logo.svg, icon.svg with apple-touch-icon.png, icon-192.png,
// icon-512.png and icon-maskable-512.png, the files page.css names (a
// wallpaper, fonts) and, optional, links.json (bookmarks after the Web
// window's own: an array of { title, url, desc }). The theme imports the pack
// as kw-brand (resolve.alias); __KW_BRAND__ is what its JSON files say
// (src/env.d.ts).
// KW_TAILNET=<login server> <mkey:hex> [exit node]: a deployment's tailnet (__KW_TAILNET__,
// src/config.ts): Tailscale is on by default with that login server and key
// (and the exit node, while the user saved none),
// and with KW_STUDENT the node's host name and auth key come from
// <KW_STUDENT>tailnet (src/tailscale.ts); empty for none.
//
// The guest GL renderer (virgl.mjs and virgl.wasm, only with the page's GL
// option) and the Vulkan translator (kwvk-naga.wasm, only with the Vulkan
// option, at the guest's first Vulkan instance): scripts/kernel-plugin.ts.
// A release is loaded from the release mirror instead (scripts/kernel.ts).
//
// The images: the dev server answers /distros/<name>.erofs itself
// (kernel-plugin.ts); a build names them /distros/<name>-<sha256
// prefix>.erofs and copies them into the output after Nitro has built and
// compressed it (unkernel:distro-images), where the Node server answers them
// (server/distros.ts) and Vercel's CDN serves them as static files,
// immutable either way.
//
// A local wland build (.agents/web.md, Wayland desktop): KW_WLAND_PKG=<dir>
// (a copy of a wland checkout's package.json, LICENSE, README.md and dist/)
// makes a build import `wland` and its subpaths from there instead of
// node_modules (unkernel:wland-pkg), into .wland-local/output/ (Nitro's
// build directory .wland-local/build/), so web/.output, node_modules and a
// running dev server are left alone. Build only: a dev server still takes
// wland from node_modules.
//
// /licenses.md: the repository's THIRD-PARTY.md, then each package the
// page's bundle carries with its license text (unkernel:licenses). The dev
// server answers it with THIRD-PARTY.md alone.
//
// Runtime settings (environment variables of the built Node server):
//   PORT, HOST (NITRO_PORT, NITRO_HOST)  where it listens (default: port 3000, all interfaces)
//   KW_TAILNET  the deployment's tailnet, as the build setting of that name; it wins over the
//               build's (server/runtime.ts: /kw-runtime.js, read by src/config.ts)
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { copyFile, mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, searchForWorkspaceRoot, type Plugin } from "vite";
import { nitro } from "nitro/vite";
import { pageSource, servedName } from "./scripts/kernel.ts";
import { kernelPlugin } from "./scripts/kernel-plugin.ts";
import { IMMUTABLE } from "./server/range.ts";

const require = createRequire(import.meta.url);

const git = (...args: string[]) => {
	try { return execFileSync("git", args, { cwd: import.meta.dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
	catch { return ""; }
};

/**
 * __KW_BUILD__ (src/env.d.ts), shown in the About dialog: the Linux release
 * from the base bundle's banner, the kernel's release tag ("local" for a
 * local build) and the page's commit. Empty where unknown (no git).
 */
async function buildInfo(dev: boolean) {
	const s = await pageSource(dev);
	const [commit = "", date = ""] = git("log", "-1", "--format=%H %cI").split(" ");
	return {
		linux: s.linux,
		kernel: s.kernel.tag,
		commit: commit || process.env.VERCEL_GIT_COMMIT_SHA || "",
		date,
	};
}

/** Where Vite lists the client's bundled packages (build.license), replaced by licenses.md. */
const BUNDLED_LICENSES = ".vite/license.json";

/** A package in Vite's build.license list. */
type BundledPackage = { name: string; version: string; identifier?: string; text?: string };

/**
 * Packages the page carries that Vite's list misses: it follows the JS
 * module graph, and src/style.css's @import of the fonts is not in it.
 */
const CSS_PACKAGES = ["@fontsource-variable/geist", "@fontsource-variable/geist-mono"];

/**
 * /licenses.md: THIRD-PARTY.md (its relative links made links into the
 * repository), then `bundled` and CSS_PACKAGES, each with its license text.
 */
function licenses(bundled: BundledPackage[]): string {
	const repo = "https://github.com/pithings/unkernel/blob/main/"; // src/config.ts REPO
	const notice = readFileSync(path.join(import.meta.dirname, "../THIRD-PARTY.md"), "utf8")
		.replace(/^<!--.*-->\n/gm, "")
		.replace(/\]\((?![a-z]+:)([^)]+)\)/g, (_, p: string) => `](${repo}${p})`);
	if (!bundled.length) return notice; // the dev server
	const all = new Map(bundled.map((p) => [p.name, p]));
	for (const name of CSS_PACKAGES) {
		if (all.has(name)) continue;
		const dir = path.dirname(require.resolve(`${name}/package.json`));
		const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { version: string; license?: string };
		const file = ["LICENSE", "LICENSE.md", "OFL.txt"].map((f) => path.join(dir, f)).find((f) => existsSync(f));
		if (!file) throw new Error(`[licenses] ${name} has no license file`);
		all.set(name, { name, version: pkg.version, identifier: pkg.license, text: readFileSync(file, "utf8").trim() });
	}
	const packages = [...all.values()].sort((a, b) => a.name.localeCompare(b.name)).map((p) =>
		`### ${p.name} ${p.version}${p.identifier ? ` (${p.identifier})` : ""}\n\n${p.text ? `\`\`\`\n${p.text.replaceAll("```", "'''")}\n\`\`\`` : "No license text in the package."}\n`);
	return `${notice}\n## The page's packages\n\n${packages.join("\n")}`;
}

const THEMES = path.join(import.meta.dirname, "src/themes");

/**
 * The desktop themes' ids, as src/themes/index.ts lists them: the page's own,
 * then each directory of src/themes/ with an index.tsx. index.html's first
 * paint takes a saved theme only from these.
 */
const themeIds = (): string[] => ["unkernel", ...readdirSync(THEMES).filter((d) => existsSync(path.join(THEMES, d, "index.tsx"))).sort()];

/** KW_DESKTOP_THEME, checked: empty, "unkernel" (the page's own) or a theme in src/themes/. */
function desktopTheme(): string {
	const id = (process.env.KW_DESKTOP_THEME ?? "").trim();
	if (id && !themeIds().includes(id)) throw new Error(`KW_DESKTOP_THEME=${id}: no such desktop theme in src/themes/`);
	return id;
}

/** The icons of a brand pack, served at /brand/. */
const BRAND_ICONS = ["icon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];
/** A bookmark of the Web window (src/webview.ts WEB_LINKS). */
type WebLink = { title: string; url: string; desc: string };
type Brand = { dir: string; name: string; shortName: string; description: string; color: string; background: string; themeName: string; organization: string; links: WebLink[] };

/**
 * The brand pack's directory: KW_BRAND (absolute, or relative to the
 * repository's root), else the campus theme's own. The theme imports its
 * page.css and logo.svg as kw-brand/ (resolve.alias below).
 */
function brandDir(): string {
	const set = (process.env.KW_BRAND ?? "").trim();
	const dir = set ? path.resolve(import.meta.dirname, "..", set) : path.join(THEMES, "campus/brand");
	for (const f of ["brand.json", "page.css", "logo.svg", ...BRAND_ICONS]) {
		if (!existsSync(path.join(dir, f))) throw new Error(`${set ? `KW_BRAND=${set}` : "the brand pack"}: no ${f} in ${dir}`);
	}
	return dir;
}

/** The brand pack: what its brand.json and links.json say (__KW_BRAND__, src/env.d.ts), and where it is. */
function brandPack(): Brand {
	const dir = brandDir();
	const json = <T>(f: string): T => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as T;
	const b = json<Partial<Record<"name" | "shortName" | "description" | "color" | "background" | "themeName" | "organization", string>>>("brand.json");
	const links = existsSync(path.join(dir, "links.json")) ? json<Partial<WebLink>[]>("links.json") : [];
	if (!Array.isArray(links) || links.some((l) => typeof l?.title !== "string" || typeof l.desc !== "string" || !/^https?:\/\//.test(l.url ?? ""))) {
		throw new Error(`[brand] ${path.join(dir, "links.json")}: not an array of { title, url (http or https), desc }`);
	}
	const name = b.name || "Linux Lab";
	return {
		dir, name, shortName: b.shortName || name, description: b.description ?? "", color: b.color ?? "#000000", background: b.background ?? "#ffffff",
		themeName: b.themeName || "Campus", organization: b.organization ?? "",
		links: links.map((l) => ({ title: l.title!, url: l.url!, desc: l.desc! })),
	};
}

/**
 * The page's brand: the pack, when the build's desktop theme draws it (a
 * theme with a brand/ directory). The page's title, description, icons and
 * web app manifest are then the pack's, not unkernel's. Served at /brand/.
 */
function brand(): Brand | undefined {
	const id = desktopTheme();
	return id && existsSync(path.join(THEMES, id, "brand/brand.json")) ? brandPack() : undefined;
}
/** __KW_BRAND__ (src/env.d.ts): the pack's names and links, whatever the build's theme. */
function brandDefine(): string {
	const { name, shortName, themeName, organization, links } = brandPack();
	return JSON.stringify({ name, shortName, themeName, organization, links });
}
function brandManifest(b: Brand): string {
	return JSON.stringify({
		id: "/", name: b.name, short_name: b.shortName, description: b.description,
		start_url: "/", scope: "/", display: "standalone", orientation: "any",
		background_color: b.background, theme_color: b.color, categories: ["education", "developer"],
		icons: [
			{ src: "/brand/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
			{ src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
			{ src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
			{ src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
		],
	}, null, "\t") + "\n";
}
const attr = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
/** index.html with the brand's head: unkernel's Open Graph tags and llms.txt link go. */
function brandHtml(html: string, b: Brand): string {
	const out = html
		.replace(/<title>[^<]*<\/title>/, `<title>${attr(b.name)}</title>`)
		.replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]*/, `$1${attr(b.shortName)}`)
		.replace(/(<meta name="description" content=")[^"]*/, `$1${attr(b.description)}`)
		.replace(/<meta (property="og:|name="twitter:)[^>]*>\n/g, "")
		.replace(/<!-- For agents:[^\n]*\n<link rel="alternate" type="text\/markdown"[^>]*>\n/, "")
		.replace(/<link rel="icon"[^>]*>/, '<link rel="icon" type="image/svg+xml" href="/brand/icon.svg">')
		.replace(/<link rel="apple-touch-icon"[^>]*>/, '<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">')
		.replace(/<link rel="manifest"[^>]*>/, '<link rel="manifest" href="/brand/manifest.webmanifest">');
	for (const want of ["/brand/icon.svg", "/brand/manifest.webmanifest", `<title>${attr(b.name)}</title>`]) {
		if (!out.includes(want)) throw new Error(`[brand] index.html: could not set ${want}`);
	}
	return out;
}

/** The build output's directories and preset (Nitro's), known once Nitro has compiled. */
let output: { dir: string; publicDir: string; preset: string } | undefined;

/** KW_WLAND_PKG: a local wland package for a build, and where that build goes. */
const wlandPkg = process.env.KW_WLAND_PKG ? path.resolve(import.meta.dirname, process.env.KW_WLAND_PKG) : undefined;
const wlandLocal = path.join(import.meta.dirname, ".wland-local");

/**
 * `wland` and `wland/<sub>` (with any ?query) to the files the local
 * package's exports name. Build only, before Vite's own resolution.
 */
function wlandPkgPlugin(dir: string): Plugin {
	const exports = (JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { exports: Record<string, string> }).exports;
	// Nitro always points node_modules/.nitro/last-build.json at the newest
	// output (for `nitro preview`): put back what it said before.
	const lastBuild = path.join(import.meta.dirname, "node_modules/.nitro/last-build.json");
	let before: string | undefined;
	try { before = readFileSync(lastBuild, "utf8"); } catch {}
	process.once("exit", () => {
		try { if (before === undefined) rmSync(lastBuild, { force: true }); else writeFileSync(lastBuild, before); } catch {}
	});
	return {
		name: "unkernel:wland-pkg",
		apply: "build",
		enforce: "pre",
		configResolved() { console.log(`[wland] from ${dir} (KW_WLAND_PKG), output in ${path.relative(process.cwd(), wlandLocal)}/output`); },
		resolveId(id) {
			const m = /^wland(\/[^?]*)?(\?.*)?$/.exec(id);
			if (!m) return null;
			const target = exports[`.${m[1] ?? ""}`];
			if (!target) throw new Error(`[wland] ${dir}/package.json exports no ${id}`);
			return path.join(dir, target) + (m[2] ?? "");
		},
	};
}

export default defineConfig({
	// Every interface, so a phone on the LAN can open http://<this-machine>:8080/.
	server: {
		host: true,
		port: 8080,
		// The dev server's own responses (modules, /@fs/) do not go through
		// Nitro's route rules below. A worker script must carry COEP itself,
		// or a cross-origin isolated page refuses to start it (?worker=1).
		headers: { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" },
		// A page build's output (its index.html) and the kernel files: a change
		// there must not reload an open dev page, which would end its VM.
		watch: { ignored: ["**/.output/**", "**/.vercel/**", "**/kernel/page/**"] },
		// The files the dev server may send: the repository's (Vite's default,
		// the workspace root) and the brand pack's, which KW_BRAND may put elsewhere.
		fs: { allow: [searchForWorkspaceRoot(import.meta.dirname), brandDir()] },
	},
	// The brand pack as the campus theme imports it: kw-brand/page.css, kw-brand/logo.svg.
	resolve: { alias: { "kw-brand": brandDir() } },
	build: { target: "esnext" },
	// profile.html: the defaults profiler (src/profile.ts), smp-probe.html: the
	// SMP slowdown probe (src/smp-probe.ts), and jit-probe.html: chaining off
	// against on (src/jit-probe.ts), pages of their own. Nitro
	// builds the client environment from index.html alone (its renderer
	// template), so they are a second client environment, which it builds
	// into the same public directory.
	// The page's bundled packages, as JSON for unkernel:licenses (client only:
	// the pages' bundles are a part of it).
	environments: {
		client: { build: { license: { fileName: BUNDLED_LICENSES } } },
		pages: { consumer: "client", build: { rollupOptions: { input: { profile: path.join(import.meta.dirname, "profile.html"), "smp-probe": path.join(import.meta.dirname, "smp-probe.html"), "jit-probe": path.join(import.meta.dirname, "jit-probe.html") } } } },
	},
	// The SDK's worker mode (?worker=1): js/web/worker.ts starts a module worker.
	worker: { format: "es" },
	plugins: [
		{
			// __KW_BUILD__ reads the base's banner, so the kernel is picked (and
			// fetched) first, before the build resolves anything.
			name: "unkernel:build-info",
			async config(_, { command }) {
				const wisp = (process.env.KW_WISP ?? "").split(",").map((s) => s.trim()).filter(Boolean);
				const version = process.env.KW_VERSION?.trim() || git("describe", "--tags", "--match", "console-v*", "--dirty").replace(/^console-/, "") || git("rev-parse", "--short", "HEAD");
				const apps = (process.env.KW_APPS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
				for (const g of apps) if (!/^[a-z0-9-]+$/.test(g) || !existsSync(path.join(import.meta.dirname, "src/apps", g, "index.ts"))) throw new Error(`KW_APPS=${g}: no such group in src/apps/`);
				return { define: { __KW_BUILD__: JSON.stringify(await buildInfo(command === "serve")), __KW_WISP__: JSON.stringify(wisp), __KW_APPS__: JSON.stringify(apps), __KW_VERSION__: JSON.stringify(version), __KW_PRESENCE__: JSON.stringify(process.env.KW_PRESENCE ?? ""), __KW_STUDENT__: JSON.stringify(process.env.KW_STUDENT ?? ""), __KW_DESKTOP_THEME__: JSON.stringify(desktopTheme()), __KW_BRAND__: brandDefine(), __KW_TAILNET__: JSON.stringify((process.env.KW_TAILNET ?? "").trim()) } };
			},
			// index.html's first-paint script reads the same default, and the themes it may show.
			transformIndexHtml: { order: "pre", handler: (html) => html.replaceAll("%KW_DESKTOP_THEME%", desktopTheme()).replaceAll("%KW_DESKTOP_THEMES%", themeIds().join(",")) },
		},
		{
			// The theme's brand (brand() above): index.html's head, and /brand/.
			name: "unkernel:brand",
			transformIndexHtml: { order: "pre", handler: (html, ctx) => { const b = brand(); return b && ctx.path === "/index.html" ? brandHtml(html, b) : html; } },
			configureServer(server) {
				const b = brand();
				if (!b) return;
				server.middlewares.use("/brand/", (req, res, next) => {
					const name = (req.url ?? "").replace(/\?.*/, "").replace(/^\//, "");
					if (name === "manifest.webmanifest") { res.setHeader("content-type", "application/manifest+json"); res.end(brandManifest(b)); return; }
					if (!BRAND_ICONS.includes(name)) { next(); return; }
					res.setHeader("content-type", name.endsWith(".svg") ? "image/svg+xml" : "image/png");
					res.end(readFileSync(path.join(b.dir, name)));
				});
			},
			generateBundle() {
				const b = brand();
				if (!b || this.environment?.name !== "client") return;
				for (const name of BRAND_ICONS) this.emitFile({ type: "asset", fileName: `brand/${name}`, source: readFileSync(path.join(b.dir, name)) });
				this.emitFile({ type: "asset", fileName: "brand/manifest.webmanifest", source: brandManifest(b) });
			},
		},
		// src/sdk.ts's kernelUrl and kernelSmpUrl, glUrl and vkShaderUrl, and
		// src/config.ts's distros; the dev server's /distros/, /_gl/ and /_vk/.
		kernelPlugin(),
		{
			// Files in public/ are answered by Nitro's dev handler, with neither
			// server.headers above nor the route rules below. Set the isolation
			// headers first, so a document there is
			// cross-origin isolated like the page.
			name: "unkernel:isolate-public",
			configureServer(server) {
				server.middlewares.use((_req, res, next) => {
					res.setHeader("cross-origin-opener-policy", "same-origin");
					res.setHeader("cross-origin-embedder-policy", "require-corp");
					next();
				});
			},
		},
		{
			// Nitro's dev renderer answers every page with index.html: profile.html,
			// smp-probe.html and jit-probe.html here (a build emits them as pages of their own,
			// build.rollupOptions above).
			name: "unkernel:profile-page",
			configureServer(server) {
				server.middlewares.use((req, res, next) => {
					const url = (req.url ?? "").split("?")[0]!;
					if (url !== "/profile.html" && url !== "/smp-probe.html" && url !== "/jit-probe.html") return next();
					readFile(path.join(import.meta.dirname, url.slice(1)), "utf8")
						.then((html) => server.transformIndexHtml(url, html))
						.then((html) => {
							res.setHeader("content-type", "text/html; charset=utf-8");
							res.end(html);
						}, next);
				});
			},
		},
		{
			// /licenses.md (licenses() below): the dev server's, and a build's
			// in place of Vite's JSON list of the client's bundled packages.
			name: "unkernel:licenses",
			configureServer(server) {
				server.middlewares.use((req, res, next) => {
					if ((req.url ?? "").split("?")[0] !== "/licenses.md") return next();
					res.setHeader("content-type", "text/markdown; charset=utf-8");
					res.setHeader("cache-control", "no-cache");
					res.end(licenses([]));
				});
			},
			generateBundle: {
				order: "post", // after vite:license
				handler(_, bundle) {
					if (this.environment.name !== "client") return;
					const list = bundle[BUNDLED_LICENSES];
					if (list?.type !== "asset") throw new Error(`[licenses] Vite gave no ${BUNDLED_LICENSES}`);
					delete bundle[BUNDLED_LICENSES];
					this.emitFile({ type: "asset", fileName: "licenses.md", source: licenses(JSON.parse(String(list.source)) as BundledPackage[]) });
				},
			},
		},
		...(wlandPkg ? [wlandPkgPlugin(wlandPkg)] : []),
		react(),
		tailwindcss(),
		nitro({
			...(wlandPkg ? { buildDir: path.join(wlandLocal, "build"), output: { dir: path.join(wlandLocal, "output") } } : {}),
			// The kernel (9 MiB) is sent br/zstd/gzip-encoded by the Node server.
			// Every file in the output's public directory is compressed (types
			// it does not know count as text), which is why the distro images
			// are copied in only afterwards (unkernel:distro-images).
			compressPublicAssets: true,
			// An earlier dev server's links to the images (web/public/distros/,
			// gitignored): never part of a build.
			ignore: ["public/distros/**"],
			handlers: [
				// The guest preview (src/preview.ts): /vm/** reaches the server only when the
				// service worker (public/vm-sw.js, served at /vm-sw.js) did not answer.
				{ route: "/vm/**", handler: "./server/vm.ts" },
				// The images on the Node server (the dev server answers them in
				// kernelPlugin() before Nitro sees them; Vercel's CDN serves them).
				{ route: "/distros/**", handler: "./server/distros.ts" },
				// The deployment's settings read when the server runs (KW_TAILNET), for index.html.
				{ route: "/kw-runtime.js", handler: "./server/runtime.ts" },
			],
			hooks: {
				compiled(n) { output = { dir: n.options.output.dir, publicDir: n.options.output.publicDir, preset: n.options.preset }; },
			},
			routeRules: {
				// Cross-origin isolation (secure contexts only), so SharedArrayBuffer
				// is available. The kernel does not need it yet (its memory is not shared).
				"/**": {
					headers: {
						"cross-origin-opener-policy": "same-origin",
						"cross-origin-embedder-policy": "require-corp",
					},
				},
				// The documents and the other files whose names hold no hash: checked
				// with the server on every load (a 304 when unchanged). Without a
				// Cache-Control a browser keeps them for a time of its own choice
				// (Safari on an iPad: long), so a release does not reach the device.
				// The hashed files under /assets/ and the images stay immutable.
				...Object.fromEntries(["/", "/ended.html", "/reset.html", "/profile.html", "/jit-probe.html", "/smp-probe.html", "/manifest.webmanifest", "/licenses.md", "/llms.txt"]
					.map((r) => [r, { headers: { "cache-control": "no-cache" } }])),
				// Checked for updates on every load (src/sw.ts); not cached by the CDN.
				"/vm-sw.js": { headers: { "cache-control": "no-cache" } },
				// The preview's WebSocket shim, which vm-sw.js puts into guest pages: in step with the worker.
				"/vm-ws.js": { headers: { "cache-control": "no-cache" } },
				// The images, loadable by the cross-origin-isolated page. Their
				// Cache-Control comes from server/range.ts on Node, and on Vercel from
				// the hit-phase route unkernel:distro-images adds (a found file only,
				// so a 404 is never cached for a year).
				"/distros/**": { headers: { "cross-origin-resource-policy": "same-origin" } },
			},
		}),
		{
			// Copy each image (a real file, never anything else from its
			// directory: vendor/build/distro also holds tar and ext4 files of
			// 100 MB and more) into the output's public/distros/ under its
			// content-addressed name (scripts/kernel.ts servedName()), after
			// Nitro's build (its buildApp hook is "post" too and comes first) and
			// so after it compressed the public files and listed its static
			// assets. The copy keeps the image's mtime. On Vercel, a route in the
			// "hit" phase (a request a static file answers) marks them immutable.
			name: "unkernel:distro-images",
			buildApp: {
				order: "post",
				async handler() {
					const s = await pageSource(false);
					if (!output) throw new Error("[kernel] Nitro gave no output directory for the images");
					const dir = path.join(output.publicDir, "distros");
					await rm(dir, { recursive: true, force: true });
					if (s.remote) return console.log(`[kernel] distro images: on the release mirror, none in the output`);
					await mkdir(dir, { recursive: true });
					for (const d of s.distros) {
						const to = path.join(dir, servedName(d));
						await copyFile(d.file, to);
						const st = await stat(d.file);
						await utimes(to, st.atime, st.mtime);
					}
					console.log(`[kernel] distro images in ${path.relative(process.cwd(), dir)}/: ${s.distros.map((d) => `${servedName(d)} (${(d.size / 1048576).toFixed(1)} MiB)`).join(", ")}`);
					if (output.preset.startsWith("vercel")) await vercelImmutable(path.join(output.dir, "config.json"));
				},
			},
		},
	],
});

/**
 * Vercel (Build Output API v3): the images' Cache-Control. Nitro's route
 * rules become routes before the `filesystem` handle, which also apply to a
 * miss (the function's 404). A route after `{ handle: "hit" }` applies only
 * where a static file answered, as Next.js does for its hashed assets.
 */
async function vercelImmutable(file: string): Promise<void> {
	const config = JSON.parse(await readFile(file, "utf8")) as { routes?: Record<string, unknown>[] };
	const routes = config.routes ??= [];
	if (routes.some((r) => r.handle === "hit")) throw new Error(`[kernel] ${file} has a "hit" phase already; add the images' route to it`);
	routes.push({ handle: "hit" }, {
		src: "^/distros/[a-z0-9]+-[0-9a-f]{16}\\.(?:erofs|ext4)$", // a build's names only (scripts/kernel.ts servedName())
		headers: { "cache-control": IMMUTABLE },
		continue: true,
		important: true,
	});
	await writeFile(file, `${JSON.stringify(config, null, 2)}\n`);
	console.log(`[kernel] ${path.relative(process.cwd(), file)}: /distros/ files immutable (hit phase)`);
}
