<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
// The look and feel of oriolrius.me on the documentation site: its fonts
// (Ubuntu for the text, Yanone Kaffeesatz for the labels), its palette (navy
// #151652, orange #FF6600) and its marks (the orange top rule, the short
// orange bar over the headings). The tokens come from the oriolrius.me site
// (src/styles/tokens.css there). Like LabSiteStyle.vue, this component draws
// nothing: undocs imports every component of .docs/components, so the
// unscoped style below reaches every page.
</script>

<template>
  <!-- Nothing to draw: this file only carries the oriolrius.me theme. -->
</template>

<style>
/* The fonts of oriolrius.me, Latin and Latin Extended only
   (public/fonts/oriolrius, NOTICE.md in public/fonts). */
@font-face {
  font-family: 'Ubuntu';
  font-style: italic;
  font-weight: 300;
  font-display: swap;
  src: url(/fonts/oriolrius/35e8c5d180eac93a.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: italic;
  font-weight: 300;
  font-display: swap;
  src: url(/fonts/oriolrius/7327330f3a6201bf.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: italic;
  font-weight: 400;
  font-display: swap;
  src: url(/fonts/oriolrius/33c6110614d9a850.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: italic;
  font-weight: 400;
  font-display: swap;
  src: url(/fonts/oriolrius/99a17a6a9eeb913e.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: italic;
  font-weight: 500;
  font-display: swap;
  src: url(/fonts/oriolrius/c29324eb9d7774b8.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: italic;
  font-weight: 500;
  font-display: swap;
  src: url(/fonts/oriolrius/d5f536c5aec87596.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: normal;
  font-weight: 300;
  font-display: swap;
  src: url(/fonts/oriolrius/6761b1f201ac114d.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: normal;
  font-weight: 300;
  font-display: swap;
  src: url(/fonts/oriolrius/27f882127032b0cf.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(/fonts/oriolrius/cd93735dae278b20.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(/fonts/oriolrius/890f3f233284fb97.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(/fonts/oriolrius/5aba5c0f95820a4e.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(/fonts/oriolrius/e930ce9108bce70f.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url(/fonts/oriolrius/c733d71fb4d88d5b.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Ubuntu';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url(/fonts/oriolrius/2a25badf90e3267d.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Yanone Kaffeesatz';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(/fonts/oriolrius/8a31fb9f2e5ad49c.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Yanone Kaffeesatz';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(/fonts/oriolrius/b6150cc1e537ffd2.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Yanone Kaffeesatz';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(/fonts/oriolrius/8a31fb9f2e5ad49c.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Yanone Kaffeesatz';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(/fonts/oriolrius/b6150cc1e537ffd2.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Yanone Kaffeesatz';
  font-style: normal;
  font-weight: 600;
  font-display: swap;
  src: url(/fonts/oriolrius/8a31fb9f2e5ad49c.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Yanone Kaffeesatz';
  font-style: normal;
  font-weight: 600;
  font-display: swap;
  src: url(/fonts/oriolrius/b6150cc1e537ffd2.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Yanone Kaffeesatz';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url(/fonts/oriolrius/8a31fb9f2e5ad49c.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Yanone Kaffeesatz';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url(/fonts/oriolrius/b6150cc1e537ffd2.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}

/* The brand tokens. undocs reads the accent from `--brand`: docs.yaml has
   `themeColor: amber`, and the amber of the theme picker is the orange of
   oriolrius.me here. The light value is orange-ink (#B34700), the orange that
   passes WCAG AA as text on white; the dark value is orange-bright. */
:root:root {
  --or-orange: #ff6600;
  --or-orange-brand: #f46524;
  --or-orange-ink: #b34700;
  --or-orange-bright: #ff8533;
  --or-navy: #151652;
  --or-navy-deep: #0e0f3a;
  --or-slate: #54595f;
  --or-mist: #f4f4f4;
  --or-display: "Yanone Kaffeesatz", "Ubuntu Condensed", sans-serif;

  --font-sans: "Ubuntu", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif,
    "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";

  --brand-amber: var(--or-orange-ink);
  --background: #ffffff;
  --foreground: var(--or-navy);
  --card: #fafafa;
  --muted: var(--or-mist);
  --muted-foreground: #575757;
  --accent: #ebebf3;
  --primary: var(--or-navy);
  --primary-foreground: #ffffff;
  --primary-hover: #2a2b7a;
  --ring: var(--or-orange);
  --radius: 2px;
  --grid-guide: #ececef;
  --grid-cross: #c3c5c8;
}

/* The dark mode is the navy of the oriolrius.me hero and footer. */
:root.dark {
  --brand-amber: var(--or-orange-bright);
  --background: var(--or-navy-deep);
  --foreground: #f5f5ff;
  --card: var(--or-navy);
  --muted: #191a5c;
  --muted-foreground: #b5b6dc;
  --accent: #23246e;
  --primary: #f5f5ff;
  --primary-foreground: var(--or-navy-deep);
  --primary-hover: #d1d2ea;
  --ring: var(--or-orange-bright);
  --overlay: #05061f;
  --grid-guide: #1b1c5e;
  --grid-cross: #2e2f80;
  --edge: 0 0 0 1px var(--or-navy-deep);
}

body {
  font-family: var(--font-sans);
}

::selection {
  background: #ff660044;
  color: var(--or-navy);
}
.dark ::selection {
  color: #fff;
}

/* The orange rule on top of the header, as on oriolrius.me. */
header.sticky {
  box-shadow: inset 0 4px 0 var(--or-orange-brand);
}

/* Headings: Ubuntu bold, tight, as the oriolrius.me titles. */
h1,
h2,
h3 {
  font-family: var(--font-sans);
  letter-spacing: -0.02em;
}

/* A short orange bar over each section heading of a page (the eyebrow bar of
   oriolrius.me). */
h2.md-heading::before {
  content: "";
  display: block;
  width: 36px;
  height: 3px;
  margin-bottom: 0.75rem;
  background: var(--or-orange);
}

/* The labels of oriolrius.me: Yanone Kaffeesatz, capitals, spaced, orange. */
.or-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 13px;
  font-family: var(--or-display);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.05;
  letter-spacing: 0.105em;
  text-transform: uppercase;
  color: var(--brand);
}
.or-eyebrow::before {
  content: "";
  flex: none;
  width: 36px;
  height: 3px;
  background: var(--or-orange);
}

/* The oriolrius.me mark in the footer notes (docs.yaml): the orange logo on a
   light page, the white one with the orange frame on a dark page. */
footer img[src^="/brand/"] {
  display: block;
  height: 30px;
  width: auto;
  margin: 0 auto 0.5rem;
}
@media (min-width: 640px) {
  footer img[src^="/brand/"] {
    margin-left: 0;
  }
}
.dark footer img[src="/brand/logo-framed-orange.svg"] {
  content: url(/brand/logo-framed-white-orange-frame.svg);
}
footer a:has(> img[src^="/brand/"]) {
  display: inline-block;
  text-decoration: none;
}
</style>
