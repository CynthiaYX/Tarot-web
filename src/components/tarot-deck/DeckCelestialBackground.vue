<script setup lang="ts">
import type { AnimationMode } from '@/features/reading/animation'

defineProps<{
  readonly animationMode: AnimationMode
}>()
</script>

<template>
  <div
    class="deck-celestial"
    :class="`mode-${animationMode}`"
    data-testid="deck-celestial-background"
    aria-hidden="true"
  >
    <div class="celestial-glow" />
    <div class="celestial-axis" />
    <div class="celestial-orbit orbit-outer">
      <div class="orbit-marker marker-top" />
      <div class="orbit-marker marker-bottom" />
    </div>
    <div class="celestial-orbit orbit-inner" />
    <div class="celestial-sun">
      <div class="sun-rays" />
      <div class="sun-rays rays-diagonal" />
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
    ellipse at 50% rpx(135),
    rgba(216, 179, 106, 0.3),
    transparent 68%
  );
}

.celestial-axis {
  position: absolute;
  top: rpx(135);
  left: 4%;
  width: 92%;
  height: rpx(1);
  background: linear-gradient(
    90deg,
    transparent,
    rgba(216, 179, 106, 0.25),
    transparent
  );
}

.celestial-orbit {
  position: absolute;
  top: rpx(135);
  left: 50%;
  box-sizing: border-box;
  border: rpx(1) solid rgba(216, 179, 106, 0.3);
  border-radius: 50%;
  transform: translate(-50%, -50%);
}

.orbit-outer {
  width: rpx(246);
  height: rpx(246);
  border-width: rpx(2);
  border-style: dashed;
  border-color: rgba(216, 179, 106, 0.6);
}

.orbit-inner {
  width: rpx(194);
  height: rpx(194);
  border-color: rgba(199, 184, 212, 0.4);
  box-shadow: 0 0 rpx(28) rgba(216, 179, 106, 0.06);
}

.orbit-marker {
  position: absolute;
  left: 50%;
  width: rpx(5);
  height: rpx(5);
  border: rpx(1) solid rgba(216, 179, 106, 0.6);
  border-radius: 50%;
  background: #21162c;
  transform: translateX(-50%);
}

.marker-top {
  top: rpx(-4);
}

.marker-bottom {
  bottom: rpx(-4);
}

.celestial-sun {
  position: absolute;
  top: rpx(135);
  left: 50%;
  width: rpx(104);
  height: rpx(104);
  transform: translate(-50%, -50%);
}

.sun-rays {
  position: absolute;
  inset: 0;
  border: rpx(1) solid rgba(216, 179, 106, 0.6);
  transform: rotate(22.5deg);
}

.rays-diagonal {
  transform: rotate(67.5deg);
}

.sun-disc {
  position: absolute;
  inset: rpx(14);
  border: rpx(1) solid rgba(216, 179, 106, 0.6);
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(216, 179, 106, 0.12),
    transparent 70%
  );
  box-shadow: 0 0 rpx(24) rgba(216, 179, 106, 0.1);
}

.celestial-moon {
  position: absolute;
  top: rpx(30);
  width: rpx(32);
  height: rpx(32);
  overflow: hidden;
  border: rpx(1) solid rgba(216, 179, 106, 0.6);
  border-radius: 50%;
  background: rgba(216, 179, 106, 0.6);
  box-shadow: 0 0 rpx(20) rgba(216, 179, 106, 0.12);
}

.moon-left {
  left: 12%;
}

.moon-right {
  right: 12%;
  transform: rotate(180deg);
}

.moon-shadow {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: #241a30;
  transform: translateX(rpx(10));
}

.celestial-star {
  position: absolute;
  width: rpx(7);
  height: rpx(7);
  border-radius: 50%;
  background: rgba(244, 220, 157, 0.66);
  box-shadow: 0 0 rpx(10) rgba(216, 179, 106, 0.4);
}

.star-one {
  top: rpx(9);
  left: 7%;
}

.star-two {
  top: rpx(12);
  left: 32%;
}

.star-three {
  top: rpx(10);
  right: 17%;
}

.star-four {
  bottom: rpx(10);
  left: 18%;
}

.star-five {
  bottom: rpx(12);
  right: 32%;
}

.star-six {
  bottom: rpx(9);
  right: 6%;
}

.mode-full .orbit-outer {
  animation: celestial-orbit-spin 26s linear infinite;
}

.mode-full .celestial-star {
  animation: celestial-star-pulse 3s ease-in-out infinite alternate;
}

.mode-full .star-two,
.mode-full .star-five {
  animation-delay: 900ms;
}

.mode-full .star-three,
.mode-full .star-six {
  animation-delay: 1800ms;
}

.mode-reduced .celestial-glow {
  animation: celestial-glow-pulse 5s ease-in-out infinite alternate;
}

.mode-off .celestial-orbit,
.mode-off .celestial-star,
.mode-off .celestial-glow {
  animation: none;
}

@keyframes celestial-orbit-spin {
  from {
    transform: translate(-50%, -50%) rotate(0deg);
  }
  to {
    transform: translate(-50%, -50%) rotate(360deg);
  }
}

@keyframes celestial-star-pulse {
  from {
    opacity: 0.65;
  }
  to {
    opacity: 1;
  }
}

@keyframes celestial-glow-pulse {
  from {
    opacity: 0.78;
  }
  to {
    opacity: 1;
  }
}
</style>
