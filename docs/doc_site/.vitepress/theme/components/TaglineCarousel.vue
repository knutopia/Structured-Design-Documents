<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{
  items: string[]
  intervalSeconds?: number
  transitionSeconds?: number
}>()

const activeIndex = ref(0)
const playing = ref(false)
const hovered = ref(false)
const hasMultipleItems = computed(() => props.items.length > 1)
const intervalMs = computed(() => {
  const seconds = props.intervalSeconds ?? 5
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 5000
})
const transitionSeconds = computed(() => {
  const seconds = props.transitionSeconds
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds : 0.25
})

watch(() => props.items, () => { activeIndex.value = 0 })
watch([playing, hovered, hasMultipleItems, intervalMs], ([isPlaying, isHovered, canRotate, delay], _, onCleanup) => {
  if (!isPlaying || isHovered || !canRotate) return

  const timer = window.setInterval(() => {
    activeIndex.value = (activeIndex.value + 1) % props.items.length
  }, delay)
  onCleanup(() => window.clearInterval(timer))
})

let motionPreference: MediaQueryList | undefined

function updateMotionPreference(event: MediaQueryListEvent) {
  if (event.matches) playing.value = false
}

onMounted(() => {
  motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
  playing.value = !motionPreference.matches
  motionPreference.addEventListener('change', updateMotionPreference)
})

onUnmounted(() => motionPreference?.removeEventListener('change', updateMotionPreference))

function pauseOnKeyboardFocus(event: FocusEvent) {
  if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
    playing.value = false
  }
}

function select(index: number) {
  activeIndex.value = index
  playing.value = false
}
</script>

<template>
  <div
    role="group"
    aria-label="Taglines"
    :style="{ '--fade-duration': `${transitionSeconds}s` }"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
    @focusin="pauseOnKeyboardFocus"
  >
    <div class="taglines" :aria-live="playing ? 'off' : 'polite'">
      <p
        v-for="(item, index) in items"
        :key="index"
        class="tagline"
        :class="{ active: index === activeIndex }"
        :aria-hidden="index !== activeIndex"
      >{{ item }}</p>
    </div>
    <div v-if="hasMultipleItems" class="controls">
      <button
        type="button"
        class="playback"
        :aria-label="playing ? 'Pause tagline rotation' : 'Play tagline rotation'"
        @click="playing = !playing"
      >
        <span class="fa-solid" :class="playing ? 'fa-pause' : 'fa-play'" aria-hidden="true"></span>
      </button>
      <button
        v-for="(_, index) in items"
        :key="index"
        type="button"
        class="dot"
        :aria-label="`Show tagline ${index + 1} of ${items.length}`"
        :aria-current="index === activeIndex ? 'true' : undefined"
        @click="select(index)"
      ></button>
    </div>
  </div>
</template>

<style scoped>
.taglines {
  /* Keep the hero actions in place as taglines of different lengths rotate. */
  display: grid;
}

.tagline {
  grid-area: 1 / 1;
  visibility: hidden;
  opacity: 0;
  padding-top: 8px;
  font-size: 18px;
  line-height: 28px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--vp-c-text-2);
}

.tagline.active {
  visibility: visible;
  opacity: 1;
}

@media (prefers-reduced-motion: no-preference) {
  .tagline {
    transition: opacity var(--fade-duration) ease, visibility 0s var(--fade-duration);
  }

  .tagline.active {
    transition-delay: 0s;
  }
}

@media (min-width: 640px) {
  .tagline {
    padding-top: 12px;
    font-size: 20px;
    line-height: 32px;
  }
}

@media (min-width: 960px) {
  .tagline {
    font-size: 24px;
    line-height: 36px;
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

.controls button:focus-visible {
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

.dot::before {
  content: '';
  width: 8px;
  height: 8px;
  border: 1px solid currentColor;
  border-radius: 50%;
}

.dot[aria-current]::before {
  background: currentColor;
}
</style>
