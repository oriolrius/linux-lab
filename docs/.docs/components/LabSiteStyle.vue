<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
// The site's own CSS. undocs has no stylesheet hook for a docs project, but it
// imports every component of .docs/components into the app, so the unscoped
// style below reaches every page. The component draws nothing and no page
// uses it.
</script>

<template>
  <!-- Nothing to draw: this file only carries the site's CSS. -->
</template>

<style>
/* docs.yaml has no `github` (this site is not the engine's repository), so
   the links that undocs makes from it have no target: "Edit this page" under
   each page, and the logo badge on the footer's rule. */
a[href^="https://github.com/undefined"] {
  display: none !important;
}

/* The diagrams (PlantUML, .docs/diagrams) are drawn for a white page. In the
   dark mode they keep a white sheet, so their text stays readable. */
.dark img[src^="/diagrams/"] {
  border-radius: calc(var(--radius) + 2px);
  background: #fff;
  padding: 0.75rem;
}

/* Each page links a diagram to its own file, because the large ones are too
   small to read in the text column. The link is the picture, not a text link. */
a[href^="/diagrams/"] {
  display: block;
  border: 0;
  text-decoration: none;
  cursor: zoom-in;
}
</style>
