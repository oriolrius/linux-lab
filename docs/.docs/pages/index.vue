<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
// The home page of the documentation site: the `/` route, in the place of
// undocs' own landing (docs.yaml has `landing: true`, so `/` gets no sidebar
// and undocs draws its landing backdrop behind it). It is made of undocs'
// blocks, so it follows the site's theme, plus the promotional video in the
// hero (components/LabVideo.vue; its source is .docs/demo/videos/promo).
import AppLink from "undocs/src/app/components/app/AppLink.ts";
import Button from "undocs/src/app/components/ui/Button.vue";
import Container from "undocs/src/app/components/Container.vue";
import Grid from "undocs/src/app/components/grid/Grid.vue";
import GridCell from "undocs/src/app/components/grid/GridCell.vue";
import GridCross from "undocs/src/app/components/grid/GridCross.vue";
import GridSystem from "undocs/src/app/components/grid/GridSystem.vue";
import Icon from "undocs/src/app/components/global/Icon.vue";
import PageFeature from "undocs/src/app/components/blocks/PageFeature.vue";
import PageHero from "undocs/src/app/components/blocks/PageHero.vue";
import PageSection from "undocs/src/app/components/blocks/PageSection.vue";
import { useDocsNav } from "undocs/src/app/composables/useDocsNav.ts";
import { usePageSEO } from "undocs/src/app/composables/usePageSEO.ts";
import LabVideo from "../components/LabVideo.vue";

const tagline = "A real Linux machine for every student, in a browser tab";

// A public file (.docs/public). Bound, not written in the template: the
// template compiler makes an import of a literal `src`, and public files are
// not modules.
const conceptDiagram = "/diagrams/concept.svg";
// The promotional video of the hero (.docs/public/media).
const promo = {
  src: "/media/promo.mp4",
  poster: "/media/promo.jpg",
  captions: "/media/promo.vtt",
  title: "Linux Lab: a real Linux machine for every student, in a browser tab",
};
// The oriolrius.me mark for a navy band (.docs/public/brand).
const authorLogo = "/brand/logo-framed-white-orange-frame.svg";

usePageSEO({
  title: `Linux Lab - ${tagline}`,
  description:
    "Linux Lab gives every student a real Linux machine that runs in a browser tab, with nothing to install, and gives the instructor a live view of the whole class.",
});

// The sections of the site. undocs draws its section tabs on every page but
// the landing, so a reader who arrives here would have no menu: this page
// draws the same bar, in the same place (DocsSectionTabs.vue).
const docsNav = useDocsNav();

// Linux Lab's public repository (also `github` in .config/docs.yaml).
const sourceUrl = "https://github.com/oriolrius/linux-lab";

const heroLinks = [
  { label: "Watch the demo", to: "/product/demo", size: "lg", color: "brand", variant: "solid" },
  { label: "See what it does", to: "/product", size: "lg" },
  { label: "Plan a pilot", to: "/product/deployment#a-pilot", size: "lg" },
  { label: "Source code", to: sourceUrl, target: "_blank", icon: "i-simple-icons-github", size: "lg" },
];

const reasons = [
  {
    icon: "ph:timer-duotone",
    title: "The first command in the first minute",
    description:
      "No installation and no setup session. A current browser is enough, on a laptop, a tablet or a phone.",
  },
  {
    icon: "ph:chalkboard-teacher-duotone",
    title: "The instructor sees and helps",
    description:
      "Live terminals and desktops, in-terminal help, live Slidev slides and anonymous polls in the lab, photo-verified attendance, and workshop recordings.",
  },
  {
    icon: "ph:piggy-bank-duotone",
    title: "No machine to rent",
    description:
      "The machine runs on the student's own device. The institution hosts a small service, and the cost does not grow with the hours of use.",
  },
];

const readers = [
  {
    icon: "ph:student-duotone",
    who: "You study",
    title: "How students learn with it",
    description: "The lab from the student's side, in plain words, and a guide for the first session.",
    to: "/teaching",
  },
  {
    icon: "ph:chalkboard-teacher-duotone",
    who: "You teach",
    title: "Teaching a class",
    description: "The backoffice and Class cockpit, live Slidev slides and polls, photo-verified attendance, terminal help, and workshop ideas.",
    to: "/teaching/instructors",
  },
  {
    icon: "ph:buildings-duotone",
    who: "You decide",
    title: "The product",
    description: "Features, benefits, use cases, specifications, security, and how to start with a pilot.",
    to: "/product",
  },
  {
    icon: "ph:wrench-duotone",
    who: "You build",
    title: "Architecture and SDK",
    description: "How the lab is built, the engine that runs Linux in the browser, and its software kit.",
    to: "/architecture",
  },
];

// The corners of a guided grid of `count` cells in `columns` columns: Grid
// draws the lines, and each cross needs its place at each width.
function corners(count: number, columns: { sm: number; md: number; lg: number }) {
  const rows = {
    sm: Math.ceil(count / columns.sm),
    md: Math.ceil(count / columns.md),
    lg: Math.ceil(count / columns.lg),
  };
  const first = { sm: 1, md: 1, lg: 1 };
  const right = { sm: columns.sm + 1, md: columns.md + 1, lg: columns.lg + 1 };
  const bottom = { sm: rows.sm + 1, md: rows.md + 1, lg: rows.lg + 1 };
  return {
    columns,
    rows,
    crosses: [
      { column: first, row: first },
      { column: right, row: first },
      { column: first, row: bottom },
      { column: right, row: bottom },
    ],
  };
}

const reasonGrid = corners(reasons.length, { sm: 1, md: 3, lg: 3 });
const readerGrid = corners(readers.length, { sm: 1, md: 2, lg: 4 });
</script>

<template>
  <div class="lab-home">
    <div class="hidden w-full border-y border-border md:block">
      <Container>
        <nav class="flex h-12 items-center gap-1 overflow-x-auto" aria-label="Sections">
          <template v-for="section in docsNav.links" :key="section.to">
            <AppLink
              v-if="section.to && section.label"
              :to="section.to"
              class="inline-flex h-full shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground transition-colors hover:border-border hover:text-foreground"
            >
              <Icon v-if="section.icon" :name="section.icon" class="size-4 shrink-0" />
              <span class="whitespace-nowrap">{{ section.label }}</span>
            </AppLink>
          </template>
        </nav>
      </Container>
    </div>

    <PageHero :links="heroLinks">
      <template #headline>
        <a class="or-eyebrow" href="https://oriolrius.me" target="_blank" rel="noopener">
          A project by Oriol Rius · oriolrius.me
        </a>
      </template>

      <template #title>
        Linux Lab<span class="sr-only">: </span><span class="lab-tagline">{{ tagline }}</span>
      </template>

      <template #description>
        Students open a web address and start to work. Nothing to install, and no machine to rent.
        The instructor sees each terminal live and helps in place.
      </template>

      <LabVideo v-bind="promo" />
    </PageHero>

    <PageSection title="What changes in a class" :ui="{ container: 'pt-4 sm:pt-8' }">
      <GridSystem>
        <Grid role="list" :columns="reasonGrid.columns" :rows="reasonGrid.rows">
          <GridCross v-for="(cross, i) in reasonGrid.crosses" :key="i" v-bind="cross" />
          <GridCell v-for="reason in reasons" :key="reason.title" role="listitem">
            <PageFeature v-bind="reason" />
          </GridCell>
        </Grid>
      </GridSystem>
    </PageSection>

    <PageSection
      title="The machine runs in the tab"
      description="The server sends a web page and the system image. The Linux machine then runs on the student's own device, and the class services give the instructor the view of the class."
    >
      <template #actions>
        <Button to="/product" variant="outline">Read the overview</Button>
      </template>

      <div class="lab-figure">
        <img
          :src="conceptDiagram"
          alt="The student types commands in a Linux machine that runs in one browser tab on the student's own device. The school's server serves the lab page, the class services and a network proxy. The instructor watches, helps and replays through the class services."
          loading="lazy"
        />
      </div>
    </PageSection>

    <PageSection title="Start where you are">
      <GridSystem>
        <Grid role="list" :columns="readerGrid.columns" :rows="readerGrid.rows">
          <GridCross v-for="(cross, i) in readerGrid.crosses" :key="i" v-bind="cross" />
          <GridCell v-for="reader in readers" :key="reader.to" role="listitem">
            <AppLink :to="reader.to" class="lab-reader">
              <Icon :name="reader.icon" class="lab-reader-icon" />
              <span class="lab-reader-who">{{ reader.who }}</span>
              <span class="lab-reader-title">{{ reader.title }}</span>
              <span class="lab-reader-text">{{ reader.description }}</span>
            </AppLink>
          </GridCell>
        </Grid>
      </GridSystem>
    </PageSection>

    <PageSection>
      <div class="lab-close">
        <h2>Start with one course</h2>
        <p>
          Take one workshop that you teach today. Put its tools in the lab, teach it once, and
          measure the time until every student typed the first command.
        </p>
        <div class="lab-close-links">
          <Button to="/product/deployment#a-pilot" color="brand" variant="solid" size="lg">
            Plan a pilot
          </Button>
          <Button to="https://oriolrius.me" target="_blank" variant="outline" size="lg">
            Write to the author
          </Button>
          <Button :to="sourceUrl" target="_blank" icon="i-simple-icons-github" variant="outline" size="lg">
            Read the source code
          </Button>
        </div>
        <p class="lab-engine">
          The engine of Linux Lab is
          <AppLink to="/architecture/engine">unkernel</AppLink>, an open-source project by Pooya
          Parsa: the Linux kernel, compiled to WebAssembly.
        </p>
      </div>
    </PageSection>

    <section class="lab-author" aria-labelledby="lab-author-title">
      <div class="lab-author-inner">
        <a href="https://oriolrius.me" target="_blank" rel="noopener" class="lab-author-logo">
          <img :src="authorLogo" alt="oriolrius.me" width="198" height="53" />
        </a>
        <div class="lab-author-text">
          <p class="or-eyebrow">The author</p>
          <h2 id="lab-author-title">Designed and built by Oriol Rius</h2>
          <p>
            Technology with passion: an architect's vision, an engineer's mindset. Linux Lab comes
            from the author's own workshops, where each student needs a real Linux machine in the
            first minute.
          </p>
          <p class="lab-author-slogan">Sharing knowledge, experience and creativity.</p>
          <ul class="lab-author-links">
            <li><a href="https://oriolrius.me" target="_blank" rel="noopener">oriolrius.me</a> professional work and contact</li>
            <li><a href="https://oriolrius.blog" target="_blank" rel="noopener">oriolrius.blog</a> articles and write-ups</li>
            <li><a href="https://oriolrius.cat" target="_blank" rel="noopener">oriolrius.cat</a> personal website</li>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* The section titles get the short orange bar of oriolrius.me. */
.lab-home :deep(section h2.text-heading-24)::before {
  content: "";
  display: block;
  width: 36px;
  height: 3px;
  margin-bottom: 0.75rem;
  background: var(--or-orange);
}
.lab-home :deep(section h2.text-heading-24) {
  font-weight: 700;
}

/* The author band: the navy of oriolrius.me, its orange edge and its logo. */
.lab-author {
  position: relative;
  margin-top: 2rem;
  background: var(--or-navy);
  color: #dedff4;
}
.lab-author::before {
  content: "";
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--or-orange-brand);
}
.lab-author-inner {
  display: grid;
  gap: 2rem;
  align-items: center;
  max-width: var(--ui-container);
  margin: 0 auto;
  padding: 3.5rem 1.5rem;
}
@media (min-width: 768px) {
  .lab-author-inner {
    grid-template-columns: 14rem 1fr;
    gap: 4rem;
    padding: 4.5rem 2rem;
  }
}
.lab-author-logo img {
  width: 198px;
  height: auto;
}
.lab-author .or-eyebrow {
  color: var(--or-orange-bright);
}
.lab-author h2 {
  margin-top: 1rem;
  color: #fff;
  font-size: clamp(1.75rem, 3vw, 2.5rem);
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.045em;
  text-wrap: balance;
}
.lab-author-text > p:not(.or-eyebrow) {
  max-width: 40rem;
  margin-top: 1rem;
  font-size: 1.0625rem;
  font-weight: 300;
  line-height: 1.75;
}
.lab-author-text > p.lab-author-slogan {
  font-family: var(--or-display);
  font-size: 1.375rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  line-height: 1.1;
  text-transform: uppercase;
  color: var(--or-orange-bright);
}
.lab-author-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 2rem;
  margin-top: 1.5rem;
  font-size: 0.875rem;
  color: #b5b6dc;
}
.lab-author-links a {
  margin-right: 0.375rem;
  color: #fff;
  font-weight: 500;
  text-decoration: underline;
  text-decoration-color: var(--or-orange-brand);
  text-underline-offset: 4px;
}
.lab-author-links a:hover {
  color: var(--or-orange-bright);
}

/* The headline's second line: smaller than the name, in the brand colour, as
   undocs' own landing has it, with a line height for two lines. */
.lab-tagline {
  display: block;
  margin-top: 0.75rem;
  color: var(--brand);
  font-size: clamp(1.625rem, 4.2vw, 2.25rem);
  line-height: 1.18;
  letter-spacing: -0.03em;
  text-wrap: balance;
}

/* The diagrams are drawn for a white page, in both colour modes. */
.lab-figure {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 6px);
  background: #fff;
  padding: clamp(0.75rem, 3vw, 2rem);
}
.lab-figure img {
  display: block;
  width: 100%;
  max-width: 60rem;
  height: auto;
  margin: 0 auto;
}

.lab-reader {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  color: var(--muted-foreground);
}
/* The whole cell is the link: the cell (.ug-cell) is the positioned box. */
.lab-reader::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  transition: background-color 0.15s ease;
}
.lab-reader:hover::before {
  background: color-mix(in oklab, var(--brand) 6%, transparent);
}
.lab-reader:focus-visible {
  outline: none;
}
.lab-reader:focus-visible::before {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
}
.lab-reader-icon {
  flex: none;
  width: 2rem;
  height: 2rem;
  margin-bottom: 0.75rem;
  color: var(--brand);
}
.lab-reader-who {
  font-size: 0.875rem;
  line-height: 1.25rem;
}
.lab-reader-title {
  color: var(--foreground);
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.5rem;
  letter-spacing: -0.02em;
}
.lab-reader:hover .lab-reader-title {
  color: var(--brand);
}
.lab-reader-text {
  margin-top: 0.25rem;
  font-size: 0.875rem;
  line-height: 1.375rem;
  text-wrap: pretty;
}

.lab-close {
  display: flex;
  flex-direction: column;
  align-items: center;
  max-width: 40rem;
  margin: 0 auto;
  text-align: center;
}
.lab-close h2 {
  color: var(--foreground);
  font-size: 2rem;
  font-weight: 600;
  line-height: 2.5rem;
  letter-spacing: -0.04em;
  text-wrap: balance;
}
.lab-close p {
  margin-top: 0.75rem;
  color: var(--muted-foreground);
  font-size: 1.125rem;
  line-height: 1.75rem;
  text-wrap: pretty;
}
.lab-close-links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.75rem;
  margin-top: 2rem;
}
.lab-close .lab-engine {
  margin-top: 2.5rem;
  font-size: 0.875rem;
  line-height: 1.375rem;
}
.lab-engine a {
  color: var(--foreground);
  text-decoration: underline;
  text-underline-offset: 4px;
}
.lab-engine a:hover {
  color: var(--brand);
}
</style>
