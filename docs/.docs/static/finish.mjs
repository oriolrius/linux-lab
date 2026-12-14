// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Finishes the static build of the docs site (NITRO_PRESET=static, see
// build.sh here) for a plain static host such as GitHub Pages:
//
// - A static host answers /a/b with a redirect to /a/b/ (the page is
//   a/b/index.html). undocs then asks for /api/docs/page/a/b/.json, which does
//   not exist, and draws "Page not found". A script at the start of each page's
//   <head> drops the trailing slash before the app starts.
// - The redirects of docs.yaml are server routes: each one becomes a small
//   page that goes to its target.
// - 404.html, the page the host gives for an unknown path: the home page, so
//   the app draws its own "Page not found".
// - .nojekyll: GitHub Pages skips the folders whose name starts with "_"
//   (_undocs, the app's code) when it runs Jekyll.
// - CNAME, when a domain is given (`--domain`).
//
// Usage: node finish.mjs <public dir> <docs.yaml> [--domain docs.example.com]

import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync, copyFileSync } from "node:fs";
import { join, dirname } from "node:path";

const [root, config, ...rest] = process.argv.slice(2);
if (!root || !config) {
  console.error("usage: node finish.mjs <public dir> <docs.yaml> [--domain NAME]");
  process.exit(2);
}
const domainAt = rest.indexOf("--domain");
const domain = domainAt >= 0 ? rest[domainAt + 1] : undefined;

const slashFix =
  "<script>(function(l){var p=l.pathname;if(p.length>1&&p.endsWith('/'))" +
  "history.replaceState(null,'',p.replace(/\\/+$/,'')+l.search+l.hash)})(location)</script>";

function htmlFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...htmlFiles(path));
    else if (name.endsWith(".html")) out.push(path);
  }
  return out;
}

let fixed = 0;
for (const file of htmlFiles(root)) {
  const html = readFileSync(file, "utf8");
  if (html.includes(slashFix)) continue;
  const at = html.indexOf("<head>");
  if (at < 0) continue;
  writeFileSync(file, html.slice(0, at + 6) + slashFix + html.slice(at + 6));
  fixed++;
}

// The `redirects:` map of docs.yaml: "  /from: /to" lines.
const redirects = [];
let inRedirects = false;
for (const line of readFileSync(config, "utf8").split("\n")) {
  if (/^redirects:\s*$/.test(line)) {
    inRedirects = true;
    continue;
  }
  if (inRedirects) {
    const m = line.match(/^\s+(\/\S*):\s*(\/\S*)\s*$/);
    if (m) redirects.push([m[1], m[2]]);
    else if (/^\S/.test(line)) inRedirects = false;
  }
}
for (const [from, to] of redirects) {
  const file = join(root, from, "index.html");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `<!doctype html><meta charset="utf-8"><title>Moved</title>` +
      `<link rel="canonical" href="${to}"><meta name="robots" content="noindex">` +
      `<meta http-equiv="refresh" content="0; url=${to}">` +
      `<script>location.replace(${JSON.stringify(to)}+location.hash)</script>` +
      `<p>This page moved to <a href="${to}">${to}</a>.</p>\n`,
  );
}

copyFileSync(join(root, "index.html"), join(root, "404.html"));
writeFileSync(join(root, ".nojekyll"), "");
if (domain) writeFileSync(join(root, "CNAME"), `${domain}\n`);

console.log(
  `finish: ${fixed} pages fixed, ${redirects.length} redirects, 404.html, .nojekyll` +
    (domain ? `, CNAME ${domain}` : ""),
);
