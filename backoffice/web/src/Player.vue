<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as AsciinemaPlayer from 'asciinema-player'
import 'asciinema-player/dist/bundle/asciinema-player.css'
import { keyBytes } from './keys'

const props = defineProps<{ kind: 'watch' | 'rec'; id: number; title?: string; say?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const screen = ref<HTMLDivElement>()
let player: AsciinemaPlayer.Player | undefined

// Control (live only): the instructor's keys go to the student's terminal
// (control.go); the student's page shows a toast. The screen stays the stream.
const control = ref<'off' | 'connecting' | 'on'>('off')
const controlError = ref('')
let ctl: WebSocket | undefined

function takeControl() {
  if (ctl) return
  controlError.value = ''
  control.value = 'connecting'
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/streams/${props.id}/control`)
  ctl = ws
  ws.onmessage = (e) => {
    let m: { type?: string; error?: string }
    try { m = JSON.parse(e.data) } catch { return }
    if (m.type === 'ready') {
      control.value = 'on'
      if (queued) flush()
      else if (!props.say) screen.value?.focus()
    } else if (m.type === 'error') controlError.value = m.error || 'Control failed'
  }
  ws.onclose = () => {
    if (ctl !== ws) return
    ctl = undefined
    if (control.value === 'connecting' && !controlError.value) controlError.value = 'Could not take control'
    control.value = 'off'
    queued = ''
    sending.value = false
  }
}

// A message (live only): a whole text typed here goes to the terminal in one piece, then Enter,
// so it does not mix with the student's keys as single keys do. It is for a program that reads
// a line: a shell, or the coding agent (Codewhale). Control is taken for it when it is not on.
const message = ref('')
const sending = ref(false)
const box = ref<HTMLTextAreaElement>()
let queued = ''

function flush() {
  const text = queued
  queued = ''
  sendInput(text)
  // Enter apart: a full-screen program takes a text that ends with Enter at once as a paste with a new line in it.
  window.setTimeout(() => { sendInput('\r'); sending.value = false }, 250)
}

function say() {
  const text = message.value.replace(/\s*\r?\n\s*/g, ' ').trim()
  if (!text || sending.value) return
  message.value = ''
  sending.value = true
  queued = text
  if (control.value === 'on') flush()
  else takeControl()
}

function releaseControl() {
  const ws = ctl
  ctl = undefined
  control.value = 'off'
  ws?.close(1000, 'released')
}

function sendInput(data: string) {
  if (control.value === 'on' && ctl?.readyState === WebSocket.OPEN) ctl.send(JSON.stringify({ type: 'input', data }))
}

function onKey(event: KeyboardEvent) {
  if (control.value === 'on' && !(event.target as HTMLElement)?.closest?.('.player-bar')) {
    const data = keyBytes(event)
    if (data === null) return
    event.preventDefault()
    event.stopPropagation()
    sendInput(data)
    return
  }
  if (event.key === 'Escape') escapePlayer(event)
}

function onPaste(event: ClipboardEvent) {
  if (control.value !== 'on' || (event.target as HTMLElement)?.closest?.('.player-bar')) return
  const text = event.clipboardData?.getData('text/plain')
  if (!text) return
  event.preventDefault()
  sendInput(text.replace(/\r?\n/g, '\r'))
}

function openPlayer() {
  player?.dispose()
  if (!screen.value) return
  const live = props.kind === 'watch'
  const src = live
    ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/streams/${props.id}/watch`
    : `/api/recordings/${props.id}.cast`
  player = AsciinemaPlayer.create(src, screen.value, {
    fit: 'both', controls: true, autoPlay: true, terminalFontSize: '14px', theme: 'asciinema',
    ...(live ? {} : { idleTimeLimit: 2, speed: 1 }),
  })
}

function escapePlayer(event: KeyboardEvent) {
  // The player handles Escape inside its shortcut help and fullscreen view.
  if (document.fullscreenElement || screen.value?.querySelector('.ap-overlay-help')) return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

onMounted(() => {
  dialog.value?.showModal()
  openPlayer()
  if (props.say) void nextTick(() => box.value?.focus())
})
watch(() => [props.kind, props.id], () => { releaseControl(); controlError.value = ''; openPlayer() }, { flush: 'post' })
onBeforeUnmount(() => {
  releaseControl()
  player?.dispose()
  dialog.value?.close()
})
</script>

<template>
  <dialog ref="dialog" class="terminal-dialog" aria-labelledby="terminal-title" @click.self="emit('close')"
    @cancel.prevent="emit('close')" @keydown.capture="onKey" @paste.capture="onPaste">
    <div class="player-panel">
      <div class="player-bar">
        <h2 id="terminal-title">{{ title || (kind === 'watch' ? `Live terminal #${id}` : `Recording #${id}`) }}</h2>
        <span v-if="controlError" class="control-error" role="alert">{{ controlError }}</span>
        <template v-if="kind === 'watch'">
          <button v-if="control === 'off'" type="button" class="control" @click="takeControl">Take control</button>
          <button v-else-if="control === 'connecting'" type="button" class="control" disabled>Connecting…</button>
          <template v-else>
            <span class="control-hint" id="control-hint">Your keys and pastes go to the student's terminal, Esc too</span>
            <button type="button" class="control on" aria-describedby="control-hint" @click="releaseControl">Release control</button>
          </template>
        </template>
        <button type="button" class="close-player" autofocus @click="emit('close')">Close</button>
      </div>
      <div ref="screen" class="screen" :class="{ controlled: control === 'on' }" tabindex="-1"></div>
      <form v-if="kind === 'watch'" class="player-bar say" @submit.prevent="say">
        <label for="say-box" class="sr-only">Message to the terminal</label>
        <textarea id="say-box" ref="box" v-model="message" rows="1" :disabled="sending"
          placeholder="Write a message or a command. Enter sends it in one piece; Shift+Enter makes a new line."
          @keydown.enter.exact.prevent="say"></textarea>
        <button type="submit" class="control" :disabled="sending || !message.trim()">{{ sending ? 'Sending…' : 'Send' }}</button>
      </form>
    </div>
  </dialog>
</template>

<style scoped>
.terminal-dialog {
  color-scheme: dark;
  inset: 0;
  width: 100%; max-width: none; height: 100%; max-height: none;
  margin: 0; padding: clamp(8px, 2.5vw, 32px); border: 0; background: var(--brand-backdrop);
}
.terminal-dialog[open] { display: grid; place-items: center; }
/* The dialog covers the window and draws the veil itself: ::backdrop does not get the page's
   custom properties in every browser. */
.terminal-dialog::backdrop { background: transparent; }
:global(body:has(.terminal-dialog[open])) { overflow: hidden; }
.player-panel {
  width: min(1200px, 100%); height: min(820px, 100%); min-height: 0; min-width: 0;
  display: flex; flex-direction: column; overflow: hidden;
  color: white; background: var(--brand-surface-dark);
  box-shadow: 0 16px 70px rgb(0 0 0 / 40%);
}
.player-bar {
  display: flex; align-items: center; gap: 12px; padding: .7rem clamp(14px, 2vw, 28px);
  border-bottom: 4px solid var(--brand-accent); background: var(--brand-primary);
}
.player-bar h2 { margin: 0; flex: 1; color: #fff; font-size: clamp(1.2rem, 2vw, 1.65rem); overflow-wrap: anywhere; }
.close-player {
  min-height: 40px; margin: 0; padding: .3rem 1rem; color: #fff;
  background: transparent; border: 1px solid #fff; cursor: pointer;
}
.close-player:hover { border-color: #fff; color: var(--brand-primary); background: #fff; }
.close-player:focus-visible { outline: 3px solid var(--brand-highlight); outline-offset: 3px; }
/* The terminal's own background (the asciinema theme), so the space the player leaves to keep
   the student's columns and rows (fit: both) does not show as a frame of another colour. */
.screen { flex: 1; min-height: 0; min-width: 0; outline: none; background: #121314; }
/* In control: an accent line on the terminal itself, drawn over its edge, so nothing moves. */
.screen.controlled :deep(.ap-player) { position: relative; }
.screen.controlled :deep(.ap-player)::after {
  content: ''; position: absolute; inset: 0; z-index: 10; pointer-events: none;
  border: 2px solid var(--brand-accent);
}
.control {
  min-height: 40px; margin: 0; padding: .3rem 1rem; color: var(--brand-primary);
  background: #fff; border: 1px solid #fff; cursor: pointer; font-weight: 600;
}
.control.on { color: var(--brand-on-accent); background: var(--brand-accent); border-color: var(--brand-accent); }
.control:disabled { opacity: .7; cursor: progress; }
.control:focus-visible { outline: 3px solid var(--brand-highlight); outline-offset: 3px; }
.control-error { color: #ffd3d3; font-size: .9rem; }
.player-bar.say { border-bottom: 0; border-top: 1px solid rgb(255 255 255 / 20%); align-items: stretch; }
.say textarea {
  flex: 1; min-width: 0; min-height: 40px; max-height: 30vh; padding: .5rem .75rem; resize: vertical;
  font: inherit; color: #fff; background: var(--brand-surface-dark); border: 1px solid rgb(255 255 255 / 45%); border-radius: 3px;
}
.say textarea::placeholder { color: rgb(255 255 255 / 60%); }
.say textarea:focus-visible { outline: 3px solid var(--brand-highlight); outline-offset: 2px; }
.control-hint { color: var(--brand-accent-soft); font-size: .9rem; text-align: right; }
@media (max-width: 760px) { .control-hint { display: none; } }
.screen :deep(.ap-wrapper) { width: 100%; height: 100%; align-items: center; }
</style>
