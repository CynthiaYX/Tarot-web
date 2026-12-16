<script setup lang="ts">
import { THREE_CARD_SPREAD } from '@/content/tarot/spreads'
import type { AnimationMode } from '@/features/reading/animation'
import { BUNDLED_TAROT_ASSET_PATHS } from '@/features/reading/view-runtime'

defineProps<{
  readonly variant: 'default' | 'compact'
  readonly animationMode: AnimationMode
}>()

const spreadPositions = THREE_CARD_SPREAD.positions
const cardBackSrc = BUNDLED_TAROT_ASSET_PATHS.cardBack
</script>

<template>
  <div
    class="oracle-visual"
    :class="[`variant-${variant}`, `mode-${animationMode}`]"
    :data-testid="`home-oracle-${variant}`"
  >
    <div class="celestial-stage">
      <div class="ambient-glow" />
      <div class="orbit orbit-outer">
        <div class="marker marker-top" />
        <div class="marker marker-right" />
        <div class="marker marker-bottom" />
        <div class="marker marker-left" />
      </div>
      <div class="orbit orbit-middle" />
      <div class="orbit orbit-inner" />
      <div class="axis axis-horizontal" />
      <div class="axis axis-vertical" />

      <div class="moon moon-left"><div class="moon-shadow" /></div>
      <div class="moon moon-right"><div class="moon-shadow" /></div>

      <div class="constellation">
        <div class="constellation-line line-one" />
        <div class="constellation-line line-two" />
        <div class="constellation-line line-three" />
        <div class="star star-one" />
        <div class="star star-two" />
        <div class="star star-three" />
        <div class="star star-four" />
        <div class="star star-five" />
        <div class="star star-six" />
      </div>

      <div class="card-fan">
        <img
          class="oracle-card card-left"
          :src="cardBackSrc"
          alt=""
          draggable="false"
        >
        <img
          class="oracle-card card-center"
          :src="cardBackSrc"
          alt=""
          draggable="false"
        >
        <img
          class="oracle-card card-right"
          :src="cardBackSrc"
          alt=""
          draggable="false"
        >
      </div>
      <div class="center-spark" />
    </div>

    <div
      v-if="variant === 'default'"
      class="spread-labels"
      data-testid="home-spread-labels"
    >
      <template
        v-for="(position, index) in spreadPositions"
        :key="position.id"
      >
        <span class="spread-label">{{ position.name }}</span>
        <span
          v-if="index < spreadPositions.length - 1"
          class="spread-separator"
        >
          ·
        </span>
      </template>
    </div>
  </div>
</template>

<style scoped lang="scss">
@use '../../styles/mixins' as *;

.oracle-visual {
  position: relative;
  width: 100%;
  pointer-events: none;
}

.celestial-stage {
  position: relative;
  width: rpx(330);
  height: rpx(330);
  margin: 0 auto;
}

.ambient-glow {
  position: absolute;
  inset: rpx(28);
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(216, 179, 106, 0.2),
    rgba(96, 74, 117, 0.2) 42%,
    transparent 72%
  );
  filter: blur(rpx(4));
}

.orbit {
  position: absolute;
  top: 50%;
  left: 50%;
  border: rpx(1) solid rgba(216, 179, 106, 0.42);
  border-radius: 50%;
  transform: translate(-50%, -50%);
}

.orbit-outer {
  width: rpx(292);
  height: rpx(292);
  border-style: dashed;
}

.orbit-middle {
  width: rpx(236);
  height: rpx(236);
  border-color: rgba(199, 184, 212, 0.28);
}

.orbit-inner {
  width: rpx(174);
  height: rpx(174);
  border-color: rgba(216, 179, 106, 0.3);
  box-shadow:
    inset 0 0 rpx(32) rgba(96, 74, 117, 0.12),
    0 0 rpx(28) rgba(216, 179, 106, 0.08);
}

.marker {
  position: absolute;
  width: rpx(9);
  height: rpx(9);
  border: rpx(1) solid rgba(216, 179, 106, 0.9);
  border-radius: 50%;
  background: var(--color-background);
  box-shadow: 0 0 rpx(14) rgba(216, 179, 106, 0.65);
}

.marker-top,
.marker-bottom {
  left: 50%;
  transform: translateX(-50%);
}

.marker-top {
  top: rpx(-5);
}

.marker-bottom {
  bottom: rpx(-5);
}

.marker-right,
.marker-left {
  top: 50%;
  transform: translateY(-50%);
}

.marker-right {
  right: rpx(-5);
}

.marker-left {
  left: rpx(-5);
}

.axis {
  position: absolute;
  top: 50%;
  left: 50%;
  width: rpx(270);
  height: rpx(1);
  background: linear-gradient(
    90deg,
    transparent,
    rgba(199, 184, 212, 0.2),
    transparent
  );
  transform-origin: center;
}

.axis-horizontal {
  transform: translate(-50%, -50%);
}

.axis-vertical {
  transform: translate(-50%, -50%) rotate(90deg);
}

.moon {
  position: absolute;
  top: 50%;
  width: rpx(24);
  height: rpx(24);
  overflow: hidden;
  border: rpx(1) solid rgba(216, 179, 106, 0.65);
  border-radius: 50%;
  background: rgba(216, 179, 106, 0.7);
  box-shadow: 0 0 rpx(16) rgba(216, 179, 106, 0.28);
}

.moon-left {
  left: rpx(4);
  transform: translateY(-50%);
}

.moon-right {
  right: rpx(4);
  transform: translateY(-50%) rotate(180deg);
}

.moon-shadow {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: var(--color-background);
  transform: translateX(rpx(8));
}

.constellation-line {
  position: absolute;
  height: rpx(1);
  background: rgba(199, 184, 212, 0.28);
  transform-origin: left center;
}

.line-one {
  top: rpx(58);
  left: rpx(48);
  width: rpx(74);
  transform: rotate(22deg);
}

.line-two {
  top: rpx(90);
  right: rpx(42);
  width: rpx(62);
  transform: rotate(-34deg);
}

.line-three {
  right: rpx(60);
  bottom: rpx(58);
  width: rpx(82);
  transform: rotate(24deg);
}

.star {
  position: absolute;
  width: rpx(6);
  height: rpx(6);
  border-radius: 50%;
  background: #f4dc9d;
  box-shadow: 0 0 rpx(12) rgba(244, 220, 157, 0.8);
}

.star-one {
  top: rpx(49);
  left: rpx(46);
}

.star-two {
  top: rpx(77);
  left: rpx(117);
}

.star-three {
  top: rpx(67);
  right: rpx(45);
}

.star-four {
  top: rpx(101);
  right: rpx(98);
}

.star-five {
  right: rpx(58);
  bottom: rpx(52);
}

.star-six {
  right: rpx(137);
  bottom: rpx(84);
}

.card-fan {
  position: absolute;
  top: 50%;
  left: 50%;
  width: rpx(176);
  height: rpx(172);
  transform: translate(-50%, -50%);
}

.oracle-card {
  position: absolute;
  top: rpx(12);
  left: 50%;
  display: block;
  width: rpx(82);
  height: rpx(132);
  border-radius: rpx(8);
  box-shadow: 0 rpx(18) rpx(30) rgba(5, 2, 9, 0.4);
  object-fit: contain;
  transform-origin: 50% 90%;
}

.card-left {
  transform: translateX(rpx(-76)) rotate(-13deg);
}

.card-center {
  z-index: 2;
  transform: translateX(rpx(-41));
}

.card-right {
  transform: translateX(rpx(-6)) rotate(13deg);
}

.center-spark {
  position: absolute;
  bottom: rpx(56);
  left: 50%;
  z-index: 3;
  width: rpx(8);
  height: rpx(8);
  border-radius: 50%;
  background: #f6e6b9;
  box-shadow:
    0 0 rpx(12) rgba(246, 230, 185, 0.9),
    0 0 rpx(32) rgba(216, 179, 106, 0.65);
  transform: translateX(-50%);
}

.spread-labels {
  display: flex;
  justify-content: center;
  align-items: center;
  margin-top: -0.125rem;
  color: rgba(216, 179, 106, 0.88);
  font-size: var(--font-size-sm);
  letter-spacing: 0.14em;
}

.spread-separator {
  margin: 0 0.75rem;
  color: rgba(199, 184, 212, 0.55);
}

.variant-compact .celestial-stage {
  width: rpx(188);
  height: rpx(188);
}

.variant-compact .orbit-outer {
  width: rpx(170);
  height: rpx(170);
}

.variant-compact .orbit-middle {
  width: rpx(136);
  height: rpx(136);
}

.variant-compact .orbit-inner {
  width: rpx(96);
  height: rpx(96);
}

.variant-compact .axis {
  width: rpx(158);
}

.variant-compact .moon {
  width: rpx(16);
  height: rpx(16);
}

.variant-compact .moon-left {
  left: 0;
}

.variant-compact .moon-right {
  right: 0;
}

.variant-compact .constellation,
.variant-compact .marker-left,
.variant-compact .marker-right {
  display: none;
}

.variant-compact .card-fan {
  width: rpx(100);
  height: rpx(104);
}

.variant-compact .oracle-card {
  top: rpx(7);
  width: rpx(48);
  height: rpx(78);
  border-radius: rpx(5);
}

.variant-compact .card-left {
  transform: translateX(rpx(-44)) rotate(-12deg);
}

.variant-compact .card-center {
  transform: translateX(rpx(-24));
}

.variant-compact .card-right {
  transform: translateX(rpx(-4)) rotate(12deg);
}

.variant-compact .center-spark {
  bottom: rpx(31);
  width: rpx(5);
  height: rpx(5);
}

.mode-full .orbit-outer {
  animation: orbit-spin 26s linear infinite;
}

.mode-full .orbit-middle {
  animation: orbit-spin-reverse 20s linear infinite;
}

.mode-full .card-fan {
  animation: card-float 4.8s ease-in-out infinite;
}

.mode-full .star,
.mode-full .center-spark {
  animation: star-pulse 2.8s ease-in-out infinite alternate;
}

.mode-full .star-two,
.mode-full .star-five {
  animation-delay: 900ms;
}

.mode-full .star-three,
.mode-full .star-six {
  animation-delay: 1600ms;
}

.mode-reduced .ambient-glow,
.mode-reduced .center-spark {
  animation: reduced-pulse 5s ease-in-out infinite alternate;
}

.mode-off .orbit,
.mode-off .card-fan,
.mode-off .star,
.mode-off .ambient-glow,
.mode-off .center-spark {
  animation: none;
}

@keyframes orbit-spin {
  from {
    transform: translate(-50%, -50%) rotate(0deg);
  }
  to {
    transform: translate(-50%, -50%) rotate(360deg);
  }
}

@keyframes orbit-spin-reverse {
  from {
    transform: translate(-50%, -50%) rotate(360deg);
  }
  to {
    transform: translate(-50%, -50%) rotate(0deg);
  }
}

@keyframes card-float {
  0%,
  100% {
    transform: translate(-50%, -50%);
  }
  50% {
    transform: translate(-50%, calc(-50% - #{rpx(8)}));
  }
}

@keyframes star-pulse {
  from {
    opacity: 0.38;
  }
  to {
    opacity: 1;
  }
}

@keyframes reduced-pulse {
  from {
    opacity: 0.78;
  }
  to {
    opacity: 1;
  }
}
</style>
