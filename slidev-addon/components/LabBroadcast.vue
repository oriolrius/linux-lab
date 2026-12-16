<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The broadcast's controls on a slide (client/CastPanel.vue). The navigation bar has the same
     ones, so a deck does not need this. Only the instructor's browser sees it. -->
<script setup lang="ts">
import { useIsSlideActive, useNav } from '@slidev/client'
import { live, size, useLab } from '../client/lab'
import CastPanel from '../client/CastPanel.vue'

const { isPrintMode } = useNav()
const e = useLab('', useIsSlideActive())
</script>

<template>
  <div v-if="live && !isPrintMode && e.state?.control" :style="{ fontSize: `calc(${size} * .75)` }">
    <CastPanel :e="e" />
  </div>
</template>
