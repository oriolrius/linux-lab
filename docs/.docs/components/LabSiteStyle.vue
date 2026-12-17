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
/* The diagrams (PlantUML, .docs/diagrams) are drawn for a white page. In the
   dark mode they keep a white sheet, so their text stays readable. */
.dark img[src^="/diagrams/"] {
  border-radius: calc(var(--radius) + 2px);
  background: #fff;
  padding: 0.75rem;
}

/* Each page links a diagram to its own file, because the large ones are too
   small to read in the text column. The link is the picture, not a text link. */
a[href^="/diagrams/"],
a[href^="/screenshots/"] {
  display: block;
  border: 0;
  text-decoration: none;
  cursor: zoom-in;
}

img[src^="/screenshots/"] {
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 4px);
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.08);
}

.dark img[src^="/screenshots/"] {
  box-shadow: 0 10px 28px rgb(0 0 0 / 0.45);
}
</style>
