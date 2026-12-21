<script setup>
// for https://github.com/BadgerHobbs/vitepress-plugin-lightbox

import DefaultTheme from "vitepress/theme";
import { computed, onMounted, onUnmounted, nextTick, reactive, ref, provide, watch } from "vue";
import { useRouter, useData } from "vitepress";
import mediumZoom from "medium-zoom";
import { useOutlineNavigationTransition } from "./components/useOutlineNavigationTransition";
import TaglineCarousel from "./components/TaglineCarousel.vue";
import TopicNavigation from "./components/TopicNavigation.vue";
import { TopicCarouselSelection } from "./components/topicCarouselSelection";
import { topicCarouselKey } from "./components/topicCarouselContext";

const { Layout } = DefaultTheme;
const router = useRouter();
const { animatePendingOutlineNavigation } = useOutlineNavigationTransition();
const { frontmatter, page } = useData();
const topicSelection = reactive(new TopicCarouselSelection());
provide(topicCarouselKey, topicSelection);
watch(() => [page.value.relativePath, frontmatter.value.topicCarouselTopics], () => {
  topicSelection.reset(frontmatter.value.topicCarouselTopics ?? []);
}, { immediate: true, flush: 'sync' });

const carousel = computed(() => frontmatter.value.hero?.carousel);
const hasCarousel = computed(() => carousel.value?.items?.length > 0);
const carouselFadeDuration = computed(() => {
  const seconds = carousel.value?.transitionSeconds;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0 ? `${seconds}s` : "0.25s";
});
const lockupFollowsCarousel = computed(() =>
  page.value.relativePath === "index.md" && frontmatter.value.layout === "home" && hasCarousel.value
);
const carouselPosition = ref(null);
const lockupVisible = ref(false);

watch([carouselPosition, lockupFollowsCarousel], ([element, followsCarousel], _, onCleanup) => {
  if (!element || !followsCarousel) {
    lockupVisible.value = false;
    return;
  }

  const navbar = element.closest(".Layout")?.querySelector(".VPNavBar");
  const hero = element.closest(".VPHomeHero");
  const updateLockup = () => {
    const navbarBottom = Math.max(0, navbar?.getBoundingClientRect().bottom ?? 0);
    lockupVisible.value = element.getBoundingClientRect().top <= navbarBottom;
  };

  updateLockup();
  window.addEventListener("scroll", updateLockup, { passive: true });
  window.addEventListener("resize", updateLockup, { passive: true });

  const resizeObserver = new ResizeObserver(updateLockup);
  if (hero) resizeObserver.observe(hero);
  if (navbar) resizeObserver.observe(navbar);

  onCleanup(() => {
    window.removeEventListener("scroll", updateLockup);
    window.removeEventListener("resize", updateLockup);
    resizeObserver.disconnect();
  });
}, { flush: "post" });

let zoom;
let observer;

// Setup medium zoom and reset instances
const setupMediumZoom = () => {
  if (zoom) {
    zoom.detach();
  }
  
  zoom = mediumZoom("[data-zoomable]", {
    background: "transparent",
  });
};

onMounted(() => {
  setupMediumZoom();

  // Set up a MutationObserver to watch for tab switching
  observer = new MutationObserver((mutations) => {
    // Check if new HTML elements were added to the page
    const hasAddedNodes = mutations.some(
      (mutation) => mutation.type === "childList" && mutation.addedNodes.length > 0
    );
    
    if (hasAddedNodes && zoom) {
      // Instruct medium-zoom to scan the DOM and bind to the new image
      zoom.attach("[data-zoomable]");
    }
  });

  // Watch the entire body for element additions
  observer.observe(document.body, { childList: true, subtree: true });
});

// Clean up the observer if the layout is ever unmounted
onUnmounted(() => {
  if (observer) {
    observer.disconnect();
  }
});

// Subscribe to route changes to fully wipe and re-apply medium zoom 
router.onAfterRouteChange = () => {
  nextTick(setupMediumZoom);
  animatePendingOutlineNavigation();
};
</script>

<template>
  <Layout
    :class="{
      'home-carousel-lockup': lockupFollowsCarousel,
      'home-carousel-lockup-hidden': lockupFollowsCarousel && !lockupVisible,
    }"
    :style="hasCarousel ? { '--carousel-fade-duration': carouselFadeDuration } : undefined"
  >
    <template #home-hero-info-after>
      <div v-if="hasCarousel" ref="carouselPosition">
        <TaglineCarousel
          :items="carousel.items"
          :interval-seconds="carousel.intervalSeconds"
          :font="carousel.font"
          :glow-seconds="carousel.glowSeconds"
        />
      </div>
    </template>
    <template #layout-top>
      <TopicNavigation v-if="frontmatter.topicCarousel" mobile />
    </template>
    <template #aside-outline-before>
      <TopicNavigation v-if="frontmatter.topicCarousel" />
    </template>
  </Layout>
</template>

<style>
.home-carousel-lockup .VPNavBarTitle > a.title {
  transition: none;
}

.home-carousel-lockup-hidden .VPNavBarTitle > a.title {
  visibility: hidden;
  opacity: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .home-carousel-lockup .VPNavBarTitle > a.title {
    transition: opacity var(--carousel-fade-duration) ease;
  }
}

.medium-zoom-overlay {
  backdrop-filter: blur(5rem);
}

.medium-zoom-overlay,
.medium-zoom-image--opened {
  z-index: 999;
}
</style>
