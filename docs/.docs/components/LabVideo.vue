<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
// A video player for Markdown pages, used as an MDC block:
//   ::lab-video{src="/media/x.mp4" poster="/media/x.jpg" captions="/media/x.vtt" chapters="/media/x.chapters.json" title="..."}
//   ::
// undocs registers every file of .docs/components for Markdown (kebab-case tag
// name) and passes the attributes of the block as props, all as strings.
//
// Why it is not only a <video src>: the docs server (Nitro) answers a Range
// request with 200 and the whole file, with no Accept-Ranges header. Safari
// does not play a file without byte ranges, and the other browsers cannot seek
// ahead in it. So the component probes the server once (`Range: bytes=0-0`):
//   206  -> the <video> element gets the file's URL.
//   else -> the component downloads the whole file when the visitor starts the
//           video, shows the progress, and plays it from a Blob URL, which
//           every browser can seek in.
// Nothing here runs outside onMounted or an event handler that needs `window`,
// so the component renders on the server. The paths of the media are bound
// (`:src`), never written as literals in the template: the template compiler
// would turn a literal path into an import.
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";

interface Chapter {
  id?: string;
  title: string;
  start: number;
}

const props = withDefaults(
  defineProps<{
    src: string;
    poster?: string;
    captions?: string;
    chapters?: string;
    title?: string;
    lang?: string;
  }>(),
  { poster: "", captions: "", chapters: "", title: "Video", lang: "en" },
);

const video = ref<HTMLVideoElement | null>(null);
const chapterList = ref<Chapter[]>([]);
const knownDuration = ref(0);
const currentTime = ref(0);

const started = ref(false); // the visitor asked to play
const rangeOk = ref<boolean | null>(null); // null until probed
const mediaUrl = ref(""); // what the <video> element plays
const progress = ref<number | null>(null); // 0..1 while the Blob downloads, null when unknown
const downloading = ref(false);
const failed = ref(false);

let blobUrl = "";
let abort: AbortController | null = null;
let probing: Promise<void> | null = null;
let pendingSeek: number | null = null;

const duration = computed(() => knownDuration.value);

function clock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const durationLabel = computed(() => (duration.value > 0 ? clock(duration.value) : ""));

const activeChapter = computed(() => {
  let active = -1;
  chapterList.value.forEach((chapter, index) => {
    if (currentTime.value >= chapter.start - 0.05) active = index;
  });
  return started.value ? active : -1;
});

const percent = computed(() => (progress.value === null ? null : Math.round(progress.value * 100)));

onMounted(() => {
  void loadChapters();
  probing = probe();
});

onBeforeUnmount(() => {
  abort?.abort();
  if (blobUrl) URL.revokeObjectURL(blobUrl);
});

async function loadChapters() {
  if (!props.chapters) return;
  try {
    const response = await fetch(props.chapters);
    if (!response.ok) return;
    const data = await response.json();
    chapterList.value = (data.chapters ?? []) as Chapter[];
    if (typeof data.duration === "number") knownDuration.value = data.duration;
  } catch {
    // No chapters: the player still works.
  }
}

// One request for one byte. Only a 206 proves that the server does ranges.
async function probe() {
  try {
    const response = await fetch(props.src, { headers: { Range: "bytes=0-0" }, cache: "no-store" });
    rangeOk.value = response.status === 206;
    // Do not read the body of a whole-file answer.
    void response.body?.cancel();
  } catch {
    rangeOk.value = false;
  }
}

async function download(): Promise<string> {
  abort = new AbortController();
  downloading.value = true;
  progress.value = null;
  const response = await fetch(props.src, { signal: abort.signal });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const total = Number(response.headers.get("content-length")) || 0;
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    received += value.length;
    if (total) progress.value = Math.min(1, received / total);
  }
  const type = response.headers.get("content-type") || "video/mp4";
  return URL.createObjectURL(new Blob(parts as BlobPart[], { type }));
}

async function start(seekTo: number | null = null) {
  if (started.value && mediaUrl.value) {
    seek(seekTo);
    return;
  }
  if (seekTo !== null) pendingSeek = seekTo;
  if (started.value) return; // already loading
  started.value = true;
  failed.value = false;
  await probing;
  try {
    if (rangeOk.value) {
      mediaUrl.value = props.src;
    } else {
      blobUrl = await download();
      mediaUrl.value = blobUrl;
    }
    downloading.value = false;
    await nextTick();
    video.value?.focus();
  } catch (error) {
    downloading.value = false;
    if ((error as Error).name !== "AbortError") failed.value = true;
    started.value = false;
  }
}

function seek(time: number | null) {
  const element = video.value;
  if (time === null || !element) return;
  element.currentTime = time;
  currentTime.value = time;
  void element.play().catch(() => {});
}

function onChapter(chapter: Chapter) {
  if (started.value && mediaUrl.value) seek(chapter.start);
  else void start(chapter.start);
}

function onLoadedMetadata() {
  const element = video.value;
  if (!element) return;
  if (Number.isFinite(element.duration)) knownDuration.value = element.duration;
  // Captions on by default, also where the browser ignores `default`.
  for (const track of Array.from(element.textTracks)) {
    if (track.kind === "captions") track.mode = "showing";
  }
  if (pendingSeek !== null) {
    element.currentTime = pendingSeek;
    pendingSeek = null;
  }
  void element.play().catch(() => {});
}

function onTimeUpdate() {
  if (video.value) currentTime.value = video.value.currentTime;
}

function onError() {
  failed.value = true;
}
</script>

<template>
  <figure class="lab-video" :aria-label="title">
    <div class="lab-video-stage">
      <video
        v-if="started && mediaUrl && !failed"
        ref="video"
        class="lab-video-el"
        :src="mediaUrl"
        :poster="poster || undefined"
        :aria-label="title"
        controls
        playsinline
        preload="auto"
        @loadedmetadata="onLoadedMetadata"
        @timeupdate="onTimeUpdate"
        @seeked="onTimeUpdate"
        @error="onError"
      >
        <track
          v-if="captions"
          kind="captions"
          :src="captions"
          :srclang="lang"
          label="English"
          default
        />
      </video>

      <template v-else>
        <img v-if="poster" class="lab-video-poster" :src="poster" alt="" />
        <div v-else class="lab-video-poster lab-video-blank" />

        <div v-if="failed" class="lab-video-message" role="alert">
          <p>This video cannot play in your browser.</p>
          <p>
            <a :href="src" download>Download the video</a>
            and play it with any video player.
          </p>
        </div>

        <div v-else-if="downloading" class="lab-video-message" role="status">
          <p>Loading the video{{ percent === null ? "" : `: ${percent} %` }}</p>
          <div
            class="lab-video-bar"
            role="progressbar"
            aria-label="Download of the video"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="percent ?? undefined"
          >
            <span :style="{ width: percent === null ? '30%' : `${percent}%` }" :class="{ indeterminate: percent === null }" />
          </div>
        </div>

        <button v-else type="button" class="lab-video-play" :aria-label="`Play the video: ${title}`" @click="start()">
          <span class="lab-video-pill">
            <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" focusable="false">
              <path d="M8 5.14v13.72a1 1 0 0 0 1.53.85l10.7-6.86a1 1 0 0 0 0-1.7L9.53 4.29A1 1 0 0 0 8 5.14z" fill="currentColor" />
            </svg>
            <span class="lab-video-play-text">Play</span>
            <span v-if="durationLabel" class="lab-video-duration">{{ durationLabel }}</span>
          </span>
        </button>
      </template>
    </div>

    <nav v-if="chapterList.length" class="lab-video-chapters" aria-label="Chapters of the video">
      <p class="lab-video-chapters-title">Chapters</p>
      <ol>
        <li v-for="(chapter, index) in chapterList" :key="chapter.id ?? index">
          <button
            type="button"
            :aria-current="activeChapter === index ? 'true' : undefined"
            :class="{ active: activeChapter === index }"
            @click="onChapter(chapter)"
          >
            <span class="lab-video-time">{{ clock(chapter.start) }}</span>
            <span class="lab-video-chapter-title">{{ chapter.title }}</span>
          </button>
        </li>
      </ol>
    </nav>
  </figure>
</template>

<style>
.lab-video {
  margin: 1.5rem 0;
}

.lab-video-stage {
  position: relative;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 2px);
  background: #0b0c2a;
}

.lab-video-el,
.lab-video-poster {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #0b0c2a;
}

.lab-video-el:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}

/* The whole poster starts the video. The pill is at the bottom, below the
   title of the poster, so that it does not hide it. */
.lab-video-play {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 0 1.75rem;
  border: 0;
  background: transparent;
  font: inherit;
  cursor: pointer;
}

/* The text is white on a dark brand colour and black on a light one. */
.lab-video-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.7rem 1.3rem 0.7rem 1rem;
  border-radius: 999px;
  background: var(--brand);
  color: #fff;
  color: oklch(from var(--brand) calc((0.6 - l) * 1000) 0 0);
  font-weight: 600;
  line-height: 1.2;
  box-shadow: 0 6px 24px rgb(0 0 0 / 0.35);
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.lab-video-play:hover .lab-video-pill {
  transform: scale(1.04);
}

.lab-video-play:focus-visible {
  outline: none;
}

.lab-video-play:focus-visible .lab-video-pill {
  outline: 3px solid #fff;
  outline-offset: 3px;
  box-shadow: 0 0 0 6px var(--brand);
}

/* A small poster (a phone): a small pill, to stay below the title. */
@media (max-width: 640px) {
  .lab-video-play {
    padding-bottom: 0.4rem;
  }
  .lab-video-pill {
    gap: 0.4rem;
    padding: 0.35rem 0.85rem 0.35rem 0.6rem;
    font-size: 0.875rem;
  }
  .lab-video-pill svg {
    width: 18px;
    height: 18px;
  }
}

.lab-video-duration {
  padding-left: 0.6rem;
  border-left: 1px solid color-mix(in srgb, currentColor 50%, transparent);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}

.lab-video-message {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 1rem;
  background: rgb(11 12 42 / 0.82);
  color: #fff;
  text-align: center;
}

.lab-video-message p {
  margin: 0;
}

.lab-video-message a {
  color: #fff;
  text-decoration: underline;
}

.lab-video-bar {
  width: min(22rem, 80%);
  height: 0.5rem;
  overflow: hidden;
  border-radius: 999px;
  background: rgb(255 255 255 / 0.25);
}

.lab-video-bar span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--brand);
  transition: width 0.15s linear;
}

.lab-video-bar span.indeterminate {
  animation: lab-video-slide 1.2s ease-in-out infinite alternate;
}

@keyframes lab-video-slide {
  from { transform: translateX(0); }
  to { transform: translateX(230%); }
}

.lab-video-chapters {
  margin-top: 1rem;
}

.lab-video-chapters-title {
  margin: 0 0 0.5rem;
  color: var(--muted-foreground);
  font-size: 0.8rem;
  font-weight: 600;
}

.lab-video-chapters ol {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.lab-video-chapters li {
  margin: 0;
  padding: 0;
}

.lab-video-chapters li::marker {
  content: "";
}

.lab-video-chapters button {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  width: 100%;
  min-height: 2.75rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 0.9rem;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.lab-video-chapters button:hover {
  border-color: var(--brand);
}

.lab-video-chapters button:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.lab-video-chapters button.active {
  border-color: var(--brand);
  background: color-mix(in oklab, var(--brand) 14%, var(--card));
  font-weight: 600;
}

.lab-video-time {
  flex: none;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

.lab-video-chapters button.active .lab-video-time {
  color: var(--brand);
}

@media (prefers-reduced-motion: reduce) {
  .lab-video-pill,
  .lab-video-bar span,
  .lab-video-chapters button {
    transition: none;
  }
  .lab-video-play:hover .lab-video-pill {
    transform: none;
  }
  .lab-video-bar span.indeterminate {
    animation: none;
    width: 100% !important;
    opacity: 0.6;
  }
}
</style>
