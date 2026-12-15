<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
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
import Polls from './Polls.vue'
import { route, withPlayer } from './route'

const version = import.meta.env.VITE_VERSION || 'dev'
const students = computed(() => route.value.path[0] === 'students')
const studentEmail = computed(() => students.value ? route.value.path[1] : undefined)
const aws = computed(() => route.value.path[0] === 'aws')
const llm = computed(() => route.value.path[0] === 'llm')
const tailnet = computed(() => route.value.path[0] === 'tailnet')
const kurento = computed(() => route.value.path[0] === 'kurento')
const groups = computed(() => route.value.path[0] === 'groups')
const polls = computed(() => route.value.path[0] === 'polls')
const awsAccount = computed(() => aws.value && /^\d{12}$/.test(route.value.path[1] ?? '') ? route.value.path[1] : undefined)
const content = ref<HTMLElement>()
const player = computed(() => route.value.watch ? { kind: 'watch' as const, id: route.value.watch }
  : route.value.rec ? { kind: 'rec' as const, id: route.value.rec } : null)
const desktop = computed(() => route.value.desk ? { kind: 'desk' as const, id: route.value.desk }
  : route.value.video ? { kind: 'video' as const, id: route.value.video } : null)

const pageName = computed(() => llm.value ? 'LLM usage' : tailnet.value ? 'Tailnet' : kurento.value ? 'Kurento' : groups.value ? 'Groups' : polls.value ? 'Polls' : awsAccount.value ? `AWS ${awsAccount.value}` : aws.value ? 'AWS sandbox'
  : studentEmail.value || (students.value ? 'Students' : 'Live overview'))
watch(pageName, name => { document.title = pageTitle(name) }, { immediate: true })
watch(pageName, () => {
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
        <a href="#/" :aria-current="!students && !aws && !llm && !tailnet && !kurento && !groups && !polls ? 'page' : undefined">Live overview</a>
        <a href="#/students" :aria-current="students ? (studentEmail ? 'location' : 'page') : undefined">Students</a>
        <a href="#/groups" :aria-current="groups ? 'page' : undefined">Groups</a>
        <a href="#/polls" :aria-current="polls ? 'page' : undefined">Polls</a>
        <a href="#/aws" :aria-current="aws ? (awsAccount ? 'location' : 'page') : undefined">AWS</a>
        <a href="#/llm" :aria-current="llm ? 'page' : undefined">LLM</a>
        <a href="#/tailnet" :aria-current="tailnet ? 'page' : undefined">Tailnet</a>
        <a href="#/kurento" :aria-current="kurento ? 'page' : undefined">Kurento</a>
        <a v-if="brand.asciinemaUrl" :href="brand.asciinemaUrl" target="_blank" rel="noopener noreferrer" aria-label="asciinema (opens in a new tab)">asciinema <span aria-hidden="true">↗</span></a>
        <a v-if="brand.docsUrl" :href="brand.docsUrl" target="_blank" rel="noopener noreferrer" aria-label="Docs (opens in a new tab)">Docs <span aria-hidden="true">↗</span></a>
      </nav>
    </div>
  </header>
  <main id="content" ref="content" tabindex="-1">
    <Llm v-if="llm" />
    <Tailnet v-else-if="tailnet" />
    <Kurento v-else-if="kurento" />
    <Groups v-else-if="groups" />
    <Polls v-else-if="polls" />
    <AwsAccount v-else-if="awsAccount" :id="awsAccount" />
    <Aws v-else-if="aws" />
    <Student v-else-if="studentEmail" :email="studentEmail" />
    <Students v-else-if="students" />
    <Dashboard v-else />
  </main>
  <Player v-if="player" :kind="player.kind" :id="player.id" :say="route.say" @close="withPlayer()" />
  <DesktopPlayer v-else-if="desktop" :kind="desktop.kind" :id="desktop.id" @close="withPlayer()" />
</template>
