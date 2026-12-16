<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The live slide on the page Now: the broadcast's build (served at its base path on this
     listener, slides.go), framed as in a student's lab and moved to the instructor's slide and
     click. A build of addon 0.4 or later says where it is ({shown}: the number of slides, the
     clicks of the slide, the titles), which shows beside it as the deck's outline. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Broadcast } from './types'

const props = defineProps<{ broadcast: Broadcast }>()
interface Shown { page: number; clicks: number; clicksTotal: number; total: number; titles: string[] }
const frame = ref<HTMLIFrameElement>()
const shown = ref<Shown | null>(null)
const src = computed(() => `/api/student/slides/${props.broadcast.id}/?linuxlab=follow`)
/** No top navigation; the deck's links open in new tabs. */
const sandbox = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox'

function post() {
  frame.value?.contentWindow?.postMessage({ target: 'linuxlab', page: props.broadcast.page, clicks: props.broadcast.clicks }, location.origin)
}
watch(() => [props.broadcast.id, props.broadcast.page, props.broadcast.clicks], post)
watch(() => props.broadcast.id, () => { shown.value = null })
function hear(e: MessageEvent) {
  const d = e.data
  if (e.source !== frame.value?.contentWindow || e.origin !== location.origin || d?.target !== 'linuxlab') return
  if (d.ready) post()
  const s = d.shown
  if (s && Number.isInteger(s.page) && Number.isInteger(s.total) && Array.isArray(s.titles)) {
    shown.value = {
      page: s.page, clicks: Number(s.clicks) || 0, clicksTotal: Number(s.clicksTotal) || 0, total: s.total,
      titles: s.titles.map((t: unknown) => (typeof t === 'string' ? t : '')),
    }
  }
}
addEventListener('message', hear)
onBeforeUnmount(() => removeEventListener('message', hear))

const page = computed(() => props.broadcast.page)
const title = (i: number) => shown.value?.titles[i - 1] || `Slide ${i}`
/** The outline: a few slides around the current one. */
const around = computed(() => {
  const n = shown.value?.total ?? 0
  if (!n) return []
  const from = Math.max(1, Math.min(page.value - 2, n - 6))
  return Array.from({ length: Math.min(7, n) }, (_, i) => from + i)
})
</script>

<template>
  <div class="preview">
    <div class="screen">
      <iframe :key="broadcast.id" ref="frame" :src="src" :title="`${broadcast.deck}: the live slide`" :sandbox="sandbox" tabindex="-1" @load="post" />
    </div>
    <div class="info">
      <p class="now">
        <b>Slide {{ page }}<template v-if="shown?.total"> of {{ shown.total }}</template></b>
        <template v-if="shown?.titles[page - 1]"> · {{ shown.titles[page - 1] }}</template>
      </p>
      <p class="muted">
        <template v-if="shown && shown.page === page && shown.clicksTotal">Click {{ broadcast.clicks }} of {{ shown.clicksTotal }}</template>
        <template v-else-if="shown && shown.page === page">This slide has no clicks</template>
        <template v-else-if="broadcast.clicks">Click {{ broadcast.clicks }}</template>
        <template v-else>No clicks on this slide yet</template>
      </p>
      <ol v-if="around.length" class="outline" aria-label="The deck's slides">
        <li v-for="i in around" :key="i" :value="i" :aria-current="i === page ? 'step' : undefined" :class="{ past: i < page }">{{ title(i) }}</li>
      </ol>
      <p v-else class="muted small">A deck built with addon 0.4 or later also shows its outline here.</p>
    </div>
  </div>
</template>

<style scoped>
.preview { display: grid; grid-template-columns: minmax(260px, 480px) minmax(200px, 1fr); gap: 20px; align-items: start; margin: 8px 0 20px; }
@media (max-width: 760px) { .preview { grid-template-columns: 1fr; } }
.screen { position: relative; aspect-ratio: 16 / 9; overflow: hidden; background: #000; border: 1px solid var(--line); }
/* The preview follows the instructor: it does not take clicks or keys. */
iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; pointer-events: none; }
.info p { margin: 0 0 6px; }
.now { font-size: 18px; overflow-wrap: anywhere; }
.small { font-size: 13px; }
.outline { margin: 10px 0 0; padding-left: 28px; display: grid; gap: 2px; }
.outline li { padding: 2px 6px; overflow-wrap: anywhere; }
.outline li.past { color: var(--muted, #666); }
.outline li[aria-current] { font-weight: 700; background: var(--brand-accent-soft); }
</style>
