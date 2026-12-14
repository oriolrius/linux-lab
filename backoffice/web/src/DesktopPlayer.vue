<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
// A student's desktop (the console page, one frame a second): live through
// WebRTC from the media server (the backoffice's /api/desktops/<id>/watch
// signalling), or a recorded clip (/api/desktops/<session>/clip/<clip>.webm;
// `id` is then "<session>-<clip>").
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ kind: 'desk' | 'video'; id: number | string }>()
const clipUrl = computed(() => {
  const [session, clip] = String(props.id).split('-')
  return `/api/desktops/${Number(session)}/clip/${Number(clip)}.webm`
})
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const video = ref<HTMLVideoElement>()
const state = ref('')
let pc: RTCPeerConnection | null = null
let ws: WebSocket | null = null

function stop() {
  ws?.close()
  pc?.close()
  ws = pc = null
  if (video.value) {
    video.value.srcObject = null
    video.value.removeAttribute('src')
  }
}

function watchLive() {
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/desktops/${props.id}/watch`)
  ws = sock
  state.value = 'Connecting…'
  sock.onmessage = async (e) => {
    const m = JSON.parse(e.data)
    if (m.type === 'config') {
      const peer = new RTCPeerConnection({ iceServers: m.iceServers ?? [] })
      pc = peer
      peer.addTransceiver('video', { direction: 'recvonly' })
      peer.ontrack = (ev) => {
        if (video.value) video.value.srcObject = ev.streams[0] ?? new MediaStream([ev.track])
      }
      peer.onicecandidate = (ev) => {
        if (ev.candidate && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: 'candidate', candidate: ev.candidate.toJSON() }))
      }
      peer.onconnectionstatechange = () => {
        state.value = peer.connectionState === 'connected' ? '' : peer.connectionState === 'failed' ? 'The connection failed.' : state.value
      }
      const offer = await peer.createOffer()
      await peer.setLocalDescription(offer)
      sock.send(JSON.stringify({ type: 'offer', sdp: offer.sdp }))
    } else if (m.type === 'answer') {
      await pc?.setRemoteDescription({ type: 'answer', sdp: m.sdp })
      state.value = 'Waiting for the next frame…'
    } else if (m.type === 'candidate' && m.candidate) {
      await pc?.addIceCandidate(m.candidate).catch(() => {})
    } else if (m.type === 'ended') {
      state.value = 'The session ended. Its recording is on the student page.'
    } else if (m.type === 'error') {
      state.value = `Error: ${m.error}`
    }
  }
  sock.onclose = () => { if (ws === sock && !state.value) state.value = 'Disconnected.' }
}

function open() {
  stop()
  state.value = ''
  if (props.kind === 'desk') watchLive()
  else if (video.value) video.value.src = clipUrl.value
}

function playing() {
  if (props.kind === 'desk') state.value = ''
}

onMounted(() => {
  dialog.value?.showModal()
  open()
})
watch(() => [props.kind, props.id], open, { flush: 'post' })
onBeforeUnmount(() => {
  stop()
  dialog.value?.close()
})
</script>

<template>
  <dialog ref="dialog" class="desktop-dialog" aria-labelledby="desktop-title" @click.self="emit('close')" @cancel.prevent="emit('close')">
    <div class="player-panel">
      <div class="player-bar">
        <h2 id="desktop-title">{{ kind === 'desk' ? `Live desktop #${id}` : `Desktop #${String(id).split('-')[0]}, recording` }}</h2>
        <a v-if="kind === 'video'" class="download" :href="clipUrl" download>Download</a>
        <button type="button" class="close-player" title="Close player (Esc)" autofocus @click="emit('close')">Close</button>
      </div>
      <div class="screen">
        <video ref="video" :controls="kind === 'video'" autoplay muted playsinline @playing="playing"></video>
        <p v-if="state" class="state" role="status">{{ state }}</p>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.desktop-dialog {
  color-scheme: dark;
  inset: 0;
  width: 100%; max-width: none; height: 100%; max-height: none;
  margin: 0; padding: clamp(8px, 2.5vw, 32px); border: 0; background: var(--brand-backdrop);
}
.desktop-dialog[open] { display: grid; place-items: center; }
/* The dialog covers the window and draws the veil itself (Player.vue). */
.desktop-dialog::backdrop { background: transparent; }
:global(body:has(.desktop-dialog[open])) { overflow: hidden; }
.player-panel {
  width: min(1600px, 100%); height: min(1000px, 100%); min-height: 0; min-width: 0;
  display: flex; flex-direction: column; overflow: hidden;
  color: white; background: var(--brand-surface-dark);
  box-shadow: 0 16px 70px rgb(0 0 0 / 40%);
}
.player-bar {
  display: flex; align-items: center; gap: 12px; padding: .7rem clamp(14px, 2vw, 28px);
  border-bottom: 4px solid var(--brand-accent); background: var(--brand-primary);
}
.player-bar h2 { margin: 0; flex: 1; color: #fff; font-size: clamp(1.2rem, 2vw, 1.65rem); overflow-wrap: anywhere; }
.close-player, .download {
  min-height: 40px; margin: 0; padding: .3rem 1rem; color: #fff; display: inline-flex; align-items: center;
  background: transparent; border: 1px solid #fff; cursor: pointer; text-decoration: none;
}
.close-player:hover, .download:hover { border-color: #fff; color: var(--brand-primary); background: #fff; }
.close-player:focus-visible, .download:focus-visible { outline: 3px solid var(--brand-highlight); outline-offset: 3px; }
.screen { position: relative; flex: 1; min-height: 0; min-width: 0; display: grid; place-items: center; background: #000; }
.screen video { width: 100%; height: 100%; object-fit: contain; }
.state { position: absolute; margin: 0; padding: .5rem 1rem; background: rgb(0 0 0 / 70%); color: #fff; }
</style>
