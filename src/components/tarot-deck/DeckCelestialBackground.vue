<script setup lang="ts">
import { computed } from 'vue'
import type { AnimationMode } from '@/features/reading/animation'
import type { ReadingPhase } from '@/domain/tarot'

const props = defineProps<{
  readonly animationMode: AnimationMode
  readonly phase?: ReadingPhase
  readonly cutRatio?: number
}>()

const lightStyle = computed<Record<string, string>>(() => {
  const ratio = Math.min(1, Math.max(0, props.cutRatio ?? 0.5))
  return {
    '--cut-left-x': `${(9 + ratio * 45).toFixed(2)}%`,
    '--cut-right-x': `${(91 - ratio * 41).toFixed(2)}%`,
  }
})
</script>

<template>
  <div
    class="deck-celestial"
    :class="[`mode-${animationMode}`, phase ? `phase-${phase}` : '']"
    :style="lightStyle"
    data-testid="deck-celestial-background"
    aria-hidden="true"
  >
    <div class="celestial-glow" />
    <div class="cut-lights">
      <div class="cut-light cut-light--before" />
      <div class="cut-light cut-light--after" />
    </div>
    <div class="celestial-axis" />
    <div class="celestial-orbit orbit-outer">
      <div class="orbit-marker marker-top" />
      <div class="orbit-marker marker-bottom" />
      <div class="orbit-marker marker-left" />
      <div class="orbit-marker marker-right" />
    </div>
    <div class="celestial-orbit orbit-inner" />
    <div class="celestial-sun">
      <div class="sun-rays rays-a" />
      <div class="sun-rays rays-b" />
      <div class="sun-rays rays-c" />
      <div class="sun-rays rays-d" />
      <div class="sun-disc" />
    </div>
    <div class="celestial-moon moon-left"><div class="moon-shadow" /></div>
    <div class="celestial-moon moon-right"><div class="moon-shadow" /></div>
    <div class="celestial-star star-one" />
    <div class="celestial-star star-two" />
    <div class="celestial-star star-three" />
    <div class="celestial-star star-four" />
    <div class="celestial-star star-five" />
    <div class="celestial-star star-six" />
    <div class="celestial-star star-seven" />
    <div class="celestial-star star-eight" />
    <div class="celestial-vignette" />
  </div>
</template>

<style scoped lang="scss">
@use '../../styles/mixins' as *;

.deck-celestial {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

.celestial-glow {
  position: absolute;
  inset: 0;
  background: radial-gradient(
    ellipse at 50% 43%,
    rgba(216, 179, 106, 0.2),
    rgba(128, 89, 170, 0.1) 34%,
    transparent 70%
  );
}

.celestial-vignette {
  position: absolute;
  inset: 0;
  z-index: 4;
  background: radial-gradient(ellipse at 50% 48%, transparent 42%, rgba(7, 4, 13, 0.48) 100%);
}

.celestial-axis {
  position: absolute;
  top: 50%;
  left: 5%;
  width: 90%;
  height: 1px;
  background: linear-gradient(
    90deg,
    transparent,
    rgba(216, 179, 106, 0.24) 18%,
    rgba(244, 220, 157, 0.32) 50%,
    rgba(216, 179, 106, 0.24) 82%,
    transparent
  );
  transform: translateY(-50%);
}

.celestial-orbit {
  position: absolute;
  top: 50%;
  left: 50%;
  box-sizing: border-box;
  aspect-ratio: 1;
  border: 1px solid rgba(216, 179, 106, 0.28);
  border-radius: 50%;
  transform: translate(-50%, -50%);
}

.orbit-outer {
  width: clamp(190px, 56cqw, 650px);
  border-width: 1.5px;
  border-style: dashed;
  border-color: rgba(216, 179, 106, 0.46);
}

.orbit-inner {
  width: clamp(132px, 39cqw, 460px);
  border-color: rgba(199, 184, 212, 0.3);
  box-shadow:
    0 0 0 8px rgba(216, 179, 106, 0.025),
    0 0 42px rgba(216, 179, 106, 0.07);
}

.orbit-marker {
  position: absolute;
  width: 7px;
  height: 7px;
  border: 1px solid rgba(244, 220, 157, 0.78);
  border-radius: 50%;
  background: #251933;
  box-shadow: 0 0 10px rgba(216, 179, 106, 0.45);
}

.marker-top {
  top: -4px;
  left: 50%;
  transform: translateX(-50%);
}

.marker-bottom {
  bottom: -4px;
  left: 50%;
  transform: translateX(-50%);
}

.marker-left {
  top: 50%;
  left: -4px;
  transform: translateY(-50%);
}

.marker-right {
  top: 50%;
  right: -4px;
  transform: translateY(-50%);
}

.celestial-sun {
  position: absolute;
  top: 50%;
  left: 50%;
  width: clamp(66px, 15cqw, 156px);
  height: clamp(66px, 15cqw, 156px);
  transform: translate(-50%, -50%);
  transition: opacity 400ms ease;
}

.sun-rays {
  position: absolute;
  inset: 0;
  border: 1px solid rgba(216, 179, 106, 0.46);
}

.rays-a {
  transform: rotate(0deg);
}

.rays-b {
  transform: rotate(22.5deg);
}

.rays-c {
  transform: rotate(45deg);
}

.rays-d {
  transform: rotate(67.5deg);
}

.sun-disc {
  position: absolute;
  inset: 20%;
  border: 1px solid rgba(244, 220, 157, 0.72);
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(249, 222, 156, 0.28),
    rgba(216, 179, 106, 0.1) 52%,
    transparent 72%
  );
  box-shadow:
    0 0 22px rgba(216, 179, 106, 0.3),
    0 0 46px rgba(216, 179, 106, 0.12);
}

.celestial-moon {
  position: absolute;
  top: 18%;
  width: clamp(18px, 3.3cqw, 32px);
  height: clamp(18px, 3.3cqw, 32px);
  overflow: hidden;
  border: 1px solid rgba(244, 220, 157, 0.62);
  border-radius: 50%;
  background: rgba(216, 179, 106, 0.68);
  box-shadow: 0 0 22px rgba(216, 179, 106, 0.2);
  transition: opacity 400ms ease;
}

.moon-left {
  left: 13%;
}

.moon-right {
  right: 13%;
  transform: rotate(180deg);
}

.moon-shadow {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: #241a30;
  transform: translateX(32%);
}

.celestial-star {
  position: absolute;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: rgba(250, 228, 174, 0.88);
  box-shadow:
    0 0 9px rgba(244, 215, 150, 0.72),
    0 0 18px rgba(216, 179, 106, 0.3);
}

.star-one {
  top: 11%;
  left: 8%;
}

.star-two {
  top: 15%;
  left: 31%;
}

.star-three {
  top: 12%;
  right: 18%;
}

.star-four {
  bottom: 12%;
  left: 19%;
}

.star-five {
  bottom: 14%;
  right: 31%;
}

.star-six {
  bottom: 10%;
  right: 7%;
}

.star-seven {
  top: 30%;
  right: 8%;
  width: 3px;
  height: 3px;
}

.star-eight {
  bottom: 27%;
  left: 6%;
  width: 3px;
  height: 3px;
}

// 切牌时的两束柔光落在左右两叠牌下方，中央纹样压暗，把注意力留给牌与切缝。
.cut-lights {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity 320ms ease;
}

.cut-light {
  position: absolute;
  top: 51%;
  width: 42%;
  height: 76%;
  border-radius: 50%;
  background: radial-gradient(
    ellipse at center,
    rgba(238, 197, 116, 0.26),
    rgba(160, 108, 204, 0.13) 40%,
    transparent 72%
  );
  filter: blur(10px);
  transform: translate(-50%, -50%);
}

.cut-light--before {
  left: var(--cut-left-x, 31%);
}

.cut-light--after {
  left: var(--cut-right-x, 71%);
}

.phase-cutting .cut-lights {
  opacity: 1;
}

.phase-cutting .celestial-orbit,
.phase-cutting .celestial-sun,
.phase-cutting .celestial-moon,
.phase-cutting .celestial-star,
.phase-cutting .celestial-axis {
  opacity: 0.34;
}

.phase-cutting .celestial-glow {
  opacity: 0.5;
}

.phase-selecting .celestial-sun,
.phase-spreading .celestial-sun {
  opacity: 0.46;
}

.phase-selecting .celestial-orbit,
.phase-spreading .celestial-orbit {
  opacity: 0.56;
}

.phase-selecting .celestial-glow,
.phase-spreading .celestial-glow {
  opacity: 0.66;
}

.phase-selecting .celestial-axis,
.phase-spreading .celestial-axis {
  opacity: 0.5;
}

.mode-full .orbit-outer {
  animation: celestial-orbit-spin 32s linear infinite;
}

.mode-full .orbit-inner {
  animation: celestial-orbit-spin-reverse 46s linear infinite;
}

.mode-full .celestial-star {
  animation: celestial-star-pulse 3s ease-in-out infinite alternate;
}

.mode-full .star-two,
.mode-full .star-five,
.mode-full .star-eight {
  animation-delay: 900ms;
}

.mode-full .star-three,
.mode-full .star-six {
  animation-delay: 1800ms;
}

.mode-reduced .celestial-orbit,
.mode-reduced .celestial-star,
.mode-reduced .celestial-glow {
  animation: none;
}

.mode-off .celestial-orbit,
.mode-off .celestial-star,
.mode-off .celestial-glow {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .celestial-sun,
  .celestial-moon,
  .cut-lights {
    transition: none;
  }
}

@keyframes celestial-orbit-spin {
  from {
    transform: translate(-50%, -50%) rotate(0deg);
  }
  to {
    transform: translate(-50%, -50%) rotate(360deg);
  }
}

@keyframes celestial-orbit-spin-reverse {
  from {
    transform: translate(-50%, -50%) rotate(360deg);
  }
  to {
    transform: translate(-50%, -50%) rotate(0deg);
  }
}

@keyframes celestial-star-pulse {
  from {
    opacity: 0.45;
    transform: scale(0.82);
  }
  to {
    opacity: 1;
    transform: scale(1.15);
  }
}
</style>
