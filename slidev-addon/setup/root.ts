// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The broadcast of the slides (node/server.ts), in each window of the deck:
// - In the Slidev server (dev): the instructor's windows send each change of slide or click to
//   /__linuxlab/slide; the server passes it to Linux Lab while a broadcast is live. The server
//   refuses other browsers (403): then this window stops sending.
// - In a student's lab (the build, client/follow.ts): the deck goes where the lab says, and
//   back there after a key, a swipe or a click. The navigation bar is hidden. The lab sends the
//   deck's polls too, which LabPoll shows on its slide. The deck says where it is ({shown}), for
//   the backoffice's preview.
import { useNav } from '@slidev/client'
import { watch } from 'vue'
import { type At, follow, framePolls, fromLab, toLab } from '../client/follow'

function report() {
  const { currentSlideNo, clicks, isPrintMode, isEmbedded, isPlaying, isPresenter } = useNav()
  let refused = false
  let last = ''
  watch([currentSlideNo, clicks], ([page, n]) => {
    if (refused || isPrintMode.value || isEmbedded.value || !(isPlaying.value || isPresenter.value)) return
    const now = `${page}:${n}`
    if (now === last) return
    last = now
    fetch('/__linuxlab/slide', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ page, clicks: n }),
      signal: AbortSignal.timeout(10_000),
    }).then((r) => { if (r.status === 403) refused = true }, () => { last = '' })
  }, { immediate: true })
}

function followLab() {
  const { currentSlideNo, clicks, clicksTotal, slides, total, go } = useNav()
  document.documentElement.classList.add('linuxlab-follow')
  const style = document.createElement('style')
  style.textContent = 'html.linuxlab-follow #page-root nav, html.linuxlab-follow .slidev-goto-dialog { display: none !important }'
  document.head.append(style)
  let target: At | null = null
  const align = () => {
    if (target && (currentSlideNo.value !== target.page || clicks.value !== target.clicks)) void go(target.page, target.clicks)
  }
  addEventListener('message', (e) => {
    const m = fromLab(e)
    if (m?.polls) framePolls.value = m.polls
    if (!m?.at) return
    target = m.at
    align()
  })
  watch([currentSlideNo, clicks], () => setTimeout(align, 0))
  toLab({ ready: true, polls: true })
  // Where the deck is, for a page that shows it (the backoffice's preview): the slide, its clicks
  // and the deck's titles.
  watch([currentSlideNo, clicks, clicksTotal, total], ([page, n, of, all]) => toLab({
    shown: { page, clicks: n, clicksTotal: of, total: all, titles: slides.value.map(r => r.meta?.slide?.title ?? '') },
  }), { immediate: true })
}

export default function setupLinuxLab() {
  if (import.meta.env.DEV) report()
  else if (follow) followLab()
}
