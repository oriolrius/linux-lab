<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- A poll that the students answer in their Linux Lab. The props are the ones of
     slidev-component-poll's <Poll>, so a deck changes the tag only; the answers come from
     `answers` or, with markdown, from the slot. The others of its props change nothing here:
     the answers are always anonymous, one for each student, and the instructor opens and closes.
     In a student's lab (the broadcast build, client/follow.ts) the student answers on the slide:
     the lab sends this deck's polls, and the one with this key takes the answer. -->
<script setup lang="ts">
import { useIsSlideActive, useNav } from '@slidev/client'
import { Comment, computed, Fragment, h, isVNode, ref, Text, useSlots, watch, type VNode } from 'vue'
import { follow, framePolls, toLab } from '../client/follow'
import { lab, live, size, useLab, type Answer } from '../client/lab'
import LabGroup from './LabGroup.vue'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  question: string
  answers?: string[]
  multiple?: boolean
  correctAnswer?: string | number | number[]
  /** Finds the poll again after a reload: the question by default. Two polls of a deck with the same question need one. */
  id?: string
}>()
const slots = useSlots()
const { isPrintMode } = useNav()
const active = useIsSlideActive()
const key = props.id || props.question
const e = useLab(key, active)
const list = ref<HTMLElement>()
const busy = ref(false)
const error = ref('')

/** The slot's elements: each paragraph or block is an answer, or each item of a single list. */
function blocks(nodes: VNode[]): VNode[] {
  return nodes.flatMap((n) => {
    if (!isVNode(n) || n.type === Comment) return []
    if (n.type === Text) return String(n.children).trim() ? [n] : []
    return n.type === Fragment && Array.isArray(n.children) ? blocks(n.children as VNode[]) : [n]
  })
}
function slotAnswers(): VNode[] {
  const l = blocks((slots.default?.() ?? []) as VNode[])
  const only = l.length === 1 ? l[0]! : null
  return only && (only.type === 'ul' || only.type === 'ol') && Array.isArray(only.children)
    ? blocks(only.children as VNode[]).map(li => h(Fragment, null, Array.isArray(li.children) ? li.children : [String(li.children ?? '')]))
    : l
}
const shown = computed(() => props.answers ?? slotAnswers())
const Content = (p: { of: unknown }) => p.of as VNode
Content.props = ['of']

const poll = computed(() => e.state?.poll ?? null)
const open = computed(() => !!poll.value && !poll.value.closed)
/** The totals fit the slide: an edit of the answers after the launch leaves the old ones out. */
const result = computed(() => (poll.value?.counts.length === shown.value.length ? poll.value : null))
const correct = computed(() => {
  const c = props.correctAnswer
  return c === undefined || c === '' ? [] : (Array.isArray(c) ? c : [Number(c)])
})
const reveal = computed(() => !!poll.value?.closed && correct.value.length > 0)
const share = (i: number) => (result.value?.answered ? Math.round((result.value.counts[i]! / result.value.answered) * 100) : 0)

function content(el: Element): Answer {
  const text = el.cloneNode(true) as Element
  // KaTeX writes a formula twice; its MathML is the one to keep.
  text.querySelectorAll('[aria-hidden=true], annotation').forEach(x => x.remove())
  return { text: (text.textContent ?? '').trim().replace(/\s+/g, ' '), html: el.innerHTML }
}
async function act(f: () => Promise<void>) {
  busy.value = true
  error.value = ''
  try { await f() } catch (x) { error.value = (x as Error).message } finally { busy.value = false }
}
const launch = () => act(() => lab('launch', {
  key,
  question: props.question,
  answers: props.answers?.map(text => ({ text: String(text) })) ?? [...list.value!.querySelectorAll('.lab-poll__text')].map(content),
  multiple: !!props.multiple,
  correct: correct.value,
}))
const close = () => act(() => lab('close', { id: poll.value!.id }))

// The student's side, in the lab's frame.
const mine = computed(() => (follow ? framePolls.value.findLast(p => p.key === key && p.answers === shown.value.length) ?? null : null))
const choosing = computed(() => mine.value?.state === 'open')
const picked = ref<number[]>([])
watch(() => mine.value?.id, () => { picked.value = [] })
watch([() => mine.value?.id, active], ([id, on]) => { if (id !== undefined && on) toLab({ pollSeen: id }) }, { immediate: true })
const isChosen = (i: number) => (choosing.value ? picked.value : mine.value?.chosen ?? []).includes(i)
function pick(i: number) {
  if (!choosing.value) return
  const m = mine.value!
  picked.value = m.multiple ? (picked.value.includes(i) ? picked.value.filter(x => x !== i) : [...picked.value, i]) : [i]
}
function send() {
  if (choosing.value && picked.value.length) toLab({ answer: { id: mine.value!.id, chosen: [...picked.value].sort((a, b) => a - b) } })
}
const shows = computed(() => {
  const m = mine.value
  return m?.closed && m.correct.length ? m.correct : correct.value.length && reveal.value ? correct.value : []
})
const studentNote = computed(() => {
  const m = mine.value
  if (!m) return ''
  if (m.state === 'sending') return 'Sending…'
  if (m.state === 'sent') return m.closed ? 'Your answer was sent. The poll is closed.' : 'Your answer was sent.'
  if (m.state === 'missed') return 'The poll closed before your answer.'
  return m.multiple ? 'Choose one or more answers, then Send.' : 'Choose an answer, then Send.'
})
</script>

<template>
  <div class="lab-poll" :style="{ '--lab-size': size }">
    <div class="lab-poll__question">{{ question }}</div>
    <!-- Not <ul>, <li> and <p>: themes style those, some with !important. -->
    <div ref="list" class="lab-poll__answers" role="list">
      <div v-for="(a, i) in shown" :key="i" class="lab-poll__answer" role="listitem"
        :class="{ 'is-correct': mine ? shows.includes(i) : reveal && correct.includes(i), 'is-other': mine ? shows.length > 0 && !shows.includes(i) : reveal && !correct.includes(i), 'is-chosen': mine && isChosen(i), 'is-choice': choosing }"
        @click.stop="pick(i)">
        <span v-if="mine" class="lab-poll__pick" :role="choosing ? (mine.multiple ? 'checkbox' : 'radio') : undefined" :aria-checked="choosing ? isChosen(i) : undefined"
          :tabindex="choosing ? 0 : undefined" :aria-label="choosing ? `Answer ${i + 1}` : undefined" @keydown.enter.space.prevent.stop="pick(i)">{{ isChosen(i) ? (mine.multiple ? '☑' : '◉') : (mine.multiple ? '☐' : '○') }}</span>
        <span class="lab-poll__bar" :style="{ width: `${share(i)}%` }" aria-hidden="true" />
        <span class="lab-poll__text"><template v-if="typeof a === 'string'">{{ a }}</template><Content v-else :of="a" /></span>
        <span v-if="mine ? shows.includes(i) : reveal && correct.includes(i)" class="lab-poll__mark">✓</span>
        <span v-if="result" class="lab-poll__n">{{ share(i) }}% <small>({{ result.counts[i] }})</small></span>
      </div>
    </div>
    <div v-if="mine" class="lab-poll__foot" @click.stop @keydown.stop>
      <button v-if="choosing || mine.state === 'sending'" type="button" :disabled="!choosing || !picked.length" @click="send">Send</button>
      <span class="lab-poll__status" role="status">{{ studentNote }}</span>
      <span v-if="mine.error" role="alert" class="lab-poll__error">{{ mine.error }}</span>
    </div>
    <div v-if="live && !isPrintMode" class="lab-poll__foot" @click.stop @keydown.stop>
      <span v-if="poll" class="lab-poll__status" role="status">
        <b>{{ poll.answered }}</b> of <b>{{ poll.sent }}</b> {{ poll.sent === 1 ? 'student' : 'students' }} answered · {{ poll.group }} · {{ open ? 'open' : 'closed' }}
      </span>
      <template v-if="e.state?.control">
        <LabGroup v-if="!open" inline />
        <button v-if="open" type="button" :disabled="busy" @click="close">Close poll</button>
        <button v-else type="button" :disabled="busy || !e.state.group" @click="launch">{{ poll ? 'Launch again' : 'Launch poll' }}</button>
      </template>
      <span v-if="error || e.failed || e.state?.error" role="alert" class="lab-poll__error">{{ error || e.failed || e.state?.error }}</span>
    </div>
  </div>
</template>

<style scoped>
.lab-poll { --lab: var(--slidev-theme-primary, #ff6600); margin-block: .8em; font-size: var(--lab-size); }
.lab-poll__question { margin: 0 0 .6em; font-size: 1.15em; font-weight: 600; line-height: 1.3; }
.lab-poll__answers { display: grid; gap: .4em; }
.lab-poll__answer {
  position: relative; display: flex; align-items: center; gap: .8em; padding: .45em .8em; overflow: hidden;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: .35em; line-height: 1.35;
  transition: opacity .3s;
}
.lab-poll__bar { position: absolute; inset: 0 auto 0 0; background: color-mix(in srgb, var(--lab) 28%, transparent); transition: width .5s ease-out; }
.lab-poll__text { position: relative; flex: 1; min-width: 0; }
.lab-poll__text :deep(p), .lab-poll__text :deep(pre) { margin: 0; }
.lab-poll__text :deep(p) { font-size: inherit; line-height: inherit; }
.lab-poll__text :deep(.slidev-code-wrapper) { margin: 0 !important; }
.lab-poll__n, .lab-poll__mark { position: relative; flex: none; font-variant-numeric: tabular-nums; font-weight: 600; }
.lab-poll__n small { font-weight: 400; }
.is-correct { border-color: var(--lab) !important; }
.is-other { opacity: .55; }
.is-choice { cursor: pointer; }
.is-choice:hover { background: color-mix(in srgb, var(--lab) 10%, transparent); }
.is-chosen { border-color: var(--lab) !important; background: color-mix(in srgb, var(--lab) 16%, transparent); }
.lab-poll__pick { position: relative; flex: none; font-size: 1.1em; line-height: 1; }
.lab-poll__pick:focus-visible { outline: 2px solid var(--lab); outline-offset: 2px; border-radius: .2em; }
.lab-poll__foot { display: flex; flex-wrap: wrap; align-items: center; gap: .5em 1.2em; margin-top: .7em; }
.lab-poll__status, .lab-poll__error { font-size: .75em; }
.lab-poll__error { color: #c62828; }
.lab-poll__foot button {
  font: inherit; font-size: .75em; font-weight: 600; line-height: 1.3; padding: .35em 1em; cursor: pointer;
  color: inherit; background: color-mix(in srgb, var(--lab) 18%, transparent); border: 1px solid var(--lab); border-radius: .3em;
}
.lab-poll__foot button:hover:not(:disabled) { background: color-mix(in srgb, var(--lab) 35%, transparent); }
.lab-poll__foot button:disabled { opacity: .45; cursor: default; }
</style>
