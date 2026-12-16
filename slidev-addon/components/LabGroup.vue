<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The group that gets the deck's slides and polls: one choice for all of them. The navigation
     bar and LabPoll have it among their controls; a slide can show it alone. -->
<script setup lang="ts">
import { useIsSlideActive, useNav } from '@slidev/client'
import { live, size, useLab } from '../client/lab'
import GroupSelect from '../client/GroupSelect.vue'

/** inline: in a LabPoll, which shows the state's error itself. */
defineProps<{ inline?: boolean }>()
const { isPrintMode } = useNav()
const e = useLab('', useIsSlideActive())
</script>

<template>
  <GroupSelect v-if="live && !isPrintMode && e.state?.control" :e="e" :inline="inline" :style="{ fontSize: `calc(${size} * .75)` }" />
</template>
