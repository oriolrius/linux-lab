<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The menu has sections; a section with several pages shows them as tabs under it. The
     pages keep their addresses (route.ts), so old links still open them. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { brand, brandLogo, pageTitle } from './brand'
import Dashboard from './Dashboard.vue'
import Students from './Students.vue'
import Student from './Student.vue'
import Player from './Player.vue'
import DesktopPlayer from './DesktopPlayer.vue'
import Aws from './Aws.vue'
import AwsAccount from './AwsAccount.vue'
import Llm from './Llm.vue'
import Tailnet from './Tailnet.vue'
import Kurento from './Kurento.vue'
import Groups from './Groups.vue'
import Import from './Import.vue'
import Polls from './Polls.vue'
import Now from './Now.vue'
import Presentations from './Presentations.vue'
import Attendance from './Attendance.vue'
import AttendanceSession from './AttendanceSession.vue'
import { route, withPlayer } from './route'

type Page = 'live' | 'students' | 'student' | 'groups' | 'import' | 'attendance' | 'attendanceSession' | 'polls' | 'now' | 'presentations' | 'aws' | 'awsAccount' | 'llm' | 'tailnet' | 'kurento'
interface Tab { page: Page; label: string; href: string; also?: Page[] }
interface Section { label: string; tabs: Tab[] }

const sections: Section[] = [
  { label: 'Live overview', tabs: [{ page: 'live', label: 'Live overview', href: '#/' }] },
  { label: 'Students', tabs: [
    { page: 'students', label: 'Directory', href: '#/students', also: ['student'] },
    { page: 'groups', label: 'Groups', href: '#/groups' },
    { page: 'import', label: 'Import', href: '#/groups/import' },
  ] },
  { label: 'Class', tabs: [
    { page: 'now', label: 'Now', href: '#/class' },
    { page: 'presentations', label: 'Presentations', href: '#/presentations' },
    { page: 'polls', label: 'Polls', href: '#/polls' },
    { page: 'attendance', label: 'Attendance', href: '#/attendance', also: ['attendanceSession'] },
  ] },
  { label: 'Services', tabs: [
    { page: 'aws', label: 'AWS sandbox', href: '#/aws', also: ['awsAccount'] },
    { page: 'llm', label: 'LLM usage', href: '#/llm' },
    { page: 'tailnet', label: 'Tailnet', href: '#/tailnet' },
    { page: 'kurento', label: 'Kurento', href: '#/kurento' },
  ] },
]

const version = import.meta.env.VITE_VERSION || 'dev'
const page = computed<Page>(() => {
  const [a, b] = route.value.path
  switch (a) {
    case 'students': return b ? 'student' : 'students'
    case 'groups': return b === 'import' ? 'import' : 'groups'
    case 'attendance': return /^\d+$/.test(b ?? '') ? 'attendanceSession' : 'attendance'
    case 'aws': return /^\d{12}$/.test(b ?? '') ? 'awsAccount' : 'aws'
    case 'class': case 'slides': return 'now'
    case 'polls': case 'presentations': case 'llm': case 'tailnet': case 'kurento': return a
    default: return 'live'
  }
})
const has = (t: Tab, p: Page) => t.page === p || !!t.also?.includes(p)
const section = computed(() => sections.find(s => s.tabs.some(t => has(t, page.value)))!)
const tab = computed(() => section.value.tabs.find(t => has(t, page.value))!)
const arg = computed(() => route.value.path[1])
const content = ref<HTMLElement>()
const player = computed(() => route.value.watch ? { kind: 'watch' as const, id: route.value.watch }
  : route.value.rec ? { kind: 'rec' as const, id: route.value.rec } : null)
const desktop = computed(() => route.value.desk ? { kind: 'desk' as const, id: route.value.desk }
  : route.value.video ? { kind: 'video' as const, id: route.value.video } : null)

const pageName = computed(() => page.value === 'student' ? arg.value! : page.value === 'awsAccount' ? `AWS ${arg.value}`
  : page.value === 'students' ? 'Students' : page.value === 'import' ? 'Import students' : tab.value.label)
watch(pageName, name => { document.title = pageTitle(name) }, { immediate: true })
watch(page, () => {
  content.value?.focus({ preventScroll: true })
  window.scrollTo(0, 0)
}, { flush: 'post' })
</script>

<template>
  <a class="skip" href="#content" @click.prevent="content?.focus()">Skip to content</a>
  <header class="masthead">
    <div class="masthead-inner">
      <a class="brand" href="#/" :aria-label="brand.homeLabel">
        <img :src="brandLogo" alt="" class="brand-logo" />
        <span class="brand-product">{{ brand.product }} <small>Backoffice</small><small class="brand-version">{{ version }}</small></span>
      </a>
      <nav class="primary-nav" aria-label="Main navigation">
        <a v-for="s in sections" :key="s.label" :href="s.tabs[0]!.href" :aria-current="s === section ? (s.tabs.length > 1 || tab.page !== page ? 'location' : 'page') : undefined">
          {{ s.label }}
        </a>
        <span class="nav-sep" aria-hidden="true"></span>
        <a v-if="brand.docsUrl" :href="brand.docsUrl" target="_blank" rel="noopener noreferrer" aria-label="Docs (opens in a new tab)">Docs <span aria-hidden="true">↗</span></a>
      </nav>
    </div>
    <div v-if="section.tabs.length > 1" class="subnav">
      <nav class="subnav-inner" :aria-label="section.label">
        <a v-for="t in section.tabs" :key="t.page" :href="t.href" :aria-current="t === tab ? (t.page === page ? 'page' : 'location') : undefined">{{ t.label }}</a>
        <a v-if="section.label === 'Services' && brand.asciinemaUrl" :href="brand.asciinemaUrl" target="_blank" rel="noopener noreferrer" aria-label="asciinema (opens in a new tab)">asciinema <span aria-hidden="true">↗</span></a>
      </nav>
    </div>
  </header>
  <main id="content" ref="content" tabindex="-1">
    <Llm v-if="page === 'llm'" />
    <Tailnet v-else-if="page === 'tailnet'" />
    <Kurento v-else-if="page === 'kurento'" />
    <Import v-else-if="page === 'import'" />
    <Groups v-else-if="page === 'groups'" />
    <Polls v-else-if="page === 'polls'" />
    <Now v-else-if="page === 'now'" />
    <Presentations v-else-if="page === 'presentations'" />
    <AttendanceSession v-else-if="page === 'attendanceSession'" :id="arg!" />
    <Attendance v-else-if="page === 'attendance'" />
    <AwsAccount v-else-if="page === 'awsAccount'" :id="arg!" />
    <Aws v-else-if="page === 'aws'" />
    <Student v-else-if="page === 'student'" :email="arg!" />
    <Students v-else-if="page === 'students'" />
    <Dashboard v-else />
  </main>
  <Player v-if="player" :kind="player.kind" :id="player.id" :say="route.say" @close="withPlayer()" />
  <DesktopPlayer v-else-if="desktop" :kind="desktop.kind" :id="desktop.id" @close="withPlayer()" />
</template>
