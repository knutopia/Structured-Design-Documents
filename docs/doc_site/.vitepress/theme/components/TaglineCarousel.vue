<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{
  items: string[]
  intervalSeconds?: number
  font?: 'body' | 'brand'
  glowSeconds?: number
}>()

const taglineParts = computed(() => props.items.map(item =>
  String(item ?? '').split(/\*([^*\n]+)\*/).map((text, index) => ({
    text,
    marked: index % 2 === 1,
  }))
))
const glowDuration = computed(() => {
  const seconds = props.glowSeconds
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? `${seconds}s` : '0s'
})

const activeIndex = ref(0)
const autoplayEnabled = ref(false)
const hoverPaused = ref(false)
const hasMultipleItems = computed(() => props.items.length > 1)
const isPlaying = computed(() => hasMultipleItems.value && autoplayEnabled.value && !hoverPaused.value)
const intervalMs = computed(() => {
  const seconds = props.intervalSeconds ?? 5
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 5000
})

watch(() => props.items, () => { activeIndex.value = 0 })
watch([isPlaying, intervalMs, activeIndex], ([running, delay], _, onCleanup) => {
  if (!running) return

  const timer = window.setTimeout(advance, delay)
  onCleanup(() => window.clearTimeout(timer))
})

let motionPreference: MediaQueryList | undefined

function updateMotionPreference(event: MediaQueryListEvent) {
  if (event.matches) autoplayEnabled.value = false
}

onMounted(() => {
  motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
  autoplayEnabled.value = !motionPreference.matches
  motionPreference.addEventListener('change', updateMotionPreference)
})

onUnmounted(() => motionPreference?.removeEventListener('change', updateMotionPreference))

function pauseOnKeyboardFocus(event: FocusEvent) {
  if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
    autoplayEnabled.value = false
  }
}

function updateHoverPause(event: PointerEvent) {
  if (event.pointerType === 'mouse') {
    hoverPaused.value = event.type === 'pointerenter'
  }
}

function togglePlayback() {
  autoplayEnabled.value = !isPlaying.value
  hoverPaused.value = false
  if (autoplayEnabled.value) advance()
}

function advance() {
  activeIndex.value = (activeIndex.value + 1) % props.items.length
}

function advanceWhilePaused() {
  if (!isPlaying.value) advance()
}

function select(index: number) {
  activeIndex.value = index
  autoplayEnabled.value = false
}
</script>

<template>
  <div
    role="group"
    aria-label="Taglines"
    @focusin="pauseOnKeyboardFocus"
  >
    <div
      class="taglines"
      :style="{ '--carousel-glow-duration': glowDuration }"
      :aria-live="isPlaying ? 'off' : 'polite'"
      @pointerenter="updateHoverPause"
      @pointerleave="updateHoverPause"
    >
      <p
        v-for="(parts, index) in taglineParts"
        :key="index"
        class="tagline"
        :class="{ active: index === activeIndex, 'tagline--brand': font === 'brand' }"
        :aria-hidden="index !== activeIndex"
      >
        <span v-for="(part, partIndex) in parts" :key="partIndex" :class="{ 'tagline-glow': part.marked }">{{ part.text }}</span>
      </p>
      <button
        v-if="hasMultipleItems"
        type="button"
        class="advance"
        aria-label="Show next tagline"
        :aria-disabled="isPlaying"
        @click="advanceWhilePaused"
      ></button>
    </div>
    <div
      v-if="hasMultipleItems"
      class="controls"
      :class="{ 'controls--playing': isPlaying }"
      :style="{ '--tagline-interval': `${intervalMs}ms` }"
    >
      <button
        type="button"
        class="playback"
        :aria-label="isPlaying ? 'Pause tagline rotation' : 'Play tagline rotation'"
        @click="togglePlayback"
      >
        <span class="fa-solid" :class="isPlaying ? 'fa-pause' : 'fa-play'" aria-hidden="true"></span>
      </button>
      <button
        v-for="(_, index) in items"
        :key="index"
        type="button"
        class="dot"
        :aria-label="`Show tagline ${index + 1} of ${items.length}`"
        :aria-current="index === activeIndex ? 'true' : undefined"
        @click="select(index)"
      >
        <span :key="intervalMs" class="dot-indicator" aria-hidden="true"></span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.taglines {
  /* Keep the hero actions in place as taglines of different lengths rotate. */
  display: grid;
  position: relative;
}

.advance {
  position: absolute;
  inset: 0;
  border-radius: 4px;
}

.advance[aria-disabled='false'] {
  cursor: pointer;
}

.tagline {
  grid-area: 1 / 1;
  visibility: hidden;
  opacity: 0;
/*
  padding-top: 8px;
  font-size: 18px;
  line-height: 28px;
*/
  padding-top: 8px;
  font-size: 32px;
  line-height: 40px;

  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--vp-c-text-2);
}

.tagline.active {
  visibility: visible;
  opacity: 1;
}

.tagline-glow {
  --glow-color: color-mix(in srgb, var(--vp-c-brand-1) 70%, black);
  --glow-halo: color-mix(in srgb, var(--vp-c-brand-1) 45%, transparent);
}

:global(.dark .tagline-glow) {
  --glow-color: #fff;
  --glow-halo: rgb(255 255 255 / 50%);
}

@media (prefers-reduced-motion: no-preference) {
  .tagline {
    transition: opacity var(--carousel-fade-duration) ease, visibility 0s var(--carousel-fade-duration);
  }

  .tagline.active {
    transition-delay: 0s;
  }

  .tagline.active .tagline-glow {
    /* Approximate sine easing on each half of the glow. */
    animation: tagline-glow var(--carousel-glow-duration)
      cubic-bezier(0.37, 0, 0.63, 1) var(--carousel-fade-duration);
  }

  @keyframes tagline-glow {
    50% {
      color: var(--glow-color);
      text-shadow: 0 0 0.22em var(--glow-halo), 0 0 0.5em var(--glow-halo);
    }
  }
}

@media (min-width: 640px) {
  .tagline {
/*
    padding-top: 12px;
    font-size: 20px;
    line-height: 32px;
*/
    padding-top: 12px;
    font-size: 48px;
    line-height: 48px;
  }
}

@media (min-width: 960px) {
  .tagline {
/*
    font-size: 24px;
    line-height: 36px;
*/
    font-size: 56px;
    line-height: 64px;

  }
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin-top: 8px;
  color: var(--vp-c-text-2);
}

.controls button {
  min-height: 32px;
  border-radius: 4px;
}

.controls button:hover {
  color: var(--vp-c-text-1);
}

.controls button:focus-visible,
.advance:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.playback,
.dot {
  display: grid;
  place-items: center;
  width: 32px;
}

.playback {
  font-size: 14px;
}

.dot-indicator {
  width: 8px;
  height: 8px;
  border: 1px solid currentColor;
  border-radius: 50%;
}

.dot[aria-current] .dot-indicator {
  background: currentColor;
}

@property --tagline-dot-progress {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}

@media (prefers-reduced-motion: no-preference) {
  .controls--playing .dot[aria-current] .dot-indicator {
    background: conic-gradient(
      color-mix(in srgb, currentColor 60%, transparent) var(--tagline-dot-progress),
      color-mix(in srgb, currentColor 15%, transparent) var(--tagline-dot-progress)
    );
    animation: tagline-dot-fill var(--tagline-interval) linear forwards;
  }

  @keyframes tagline-dot-fill {
    from { --tagline-dot-progress: 0deg; }
    to { --tagline-dot-progress: 360deg; }
  }
}
</style>
