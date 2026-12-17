<script setup lang="ts">
import { THREE_CARD_SPREAD } from '@/content/tarot/spreads'
import type { AnimationMode } from '@/features/reading/animation'
import { BUNDLED_TAROT_ASSET_PATHS } from '@/features/reading/view-runtime'

defineProps<{
  readonly variant: 'default' | 'compact'
  readonly animationMode: AnimationMode
  readonly highlighted?: boolean
}>()

const spreadPositions = THREE_CARD_SPREAD.positions
const cardBackSrc = BUNDLED_TAROT_ASSET_PATHS.cardBack
</script>

<template>
  <div
    class="oracle-visual"
    :class="[
      `variant-${variant}`,
      `mode-${animationMode}`,
      { 'is-highlighted': highlighted },
    ]"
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
  inset: rpx(20);
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(240, 199, 119, 0.29),
    rgba(116, 83, 149, 0.25) 42%,
    transparent 72%
  );
  filter: blur(rpx(5));
  opacity: 0.78;
  transition: opacity 480ms ease, scale 480ms ease;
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
  border-color: rgba(216, 179, 106, 0.34);
  box-shadow:
    inset 0 0 rpx(32) rgba(96, 74, 117, 0.15),
    0 0 rpx(28) rgba(216, 179, 106, 0.1);
  transition: border-color 420ms ease, box-shadow 420ms ease;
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
  z-index: 1;
  width: rpx(176);
  height: rpx(172);
  transform: translate(-50%, -50%);

  &::before {
    position: absolute;
    inset: rpx(-18) rpx(-46);
    z-index: -1;
    border-radius: 50%;
    background: radial-gradient(
      ellipse at center,
      rgba(245, 205, 128, 0.36),
      rgba(146, 99, 172, 0.17) 38%,
      transparent 70%
    );
    opacity: 0.55;
    transition: opacity 480ms ease;
    content: '';
  }
}

.oracle-card {
  --card-offset: 0px;
  --card-angle: 0deg;
  position: absolute;
  top: rpx(12);
  left: 50%;
  display: block;
  width: rpx(74.25);
  height: rpx(132);
  border-radius: rpx(8);
  box-shadow:
    0 rpx(18) rpx(30) rgba(5, 2, 9, 0.48),
    0 0 0 rpx(1) rgba(221, 180, 111, 0.08);
  object-fit: cover;
  object-position: center;
  transform-origin: 50% 90%;
  transform: translateX(calc(-50% + var(--card-offset))) rotate(var(--card-angle));
  transition:
    translate 460ms cubic-bezier(0.2, 0.72, 0.25, 1),
    filter 420ms ease,
    box-shadow 420ms ease;
}

.card-left {
  --card-offset: #{rpx(-35)};
  --card-angle: -13deg;
}

.card-center {
  z-index: 2;
}

.card-right {
  --card-offset: #{rpx(35)};
  --card-angle: 13deg;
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
  transition: transform 420ms ease;
}

.spread-labels {
  display: flex;
  justify-content: center;
  align-items: center;
  margin-top: -0.125rem;
  color: rgba(232, 199, 136, 0.94);
  font-size: var(--font-size-label);
  letter-spacing: 0.17em;
  text-shadow: 0 0 rpx(16) rgba(216, 179, 106, 0.28);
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
  width: rpx(43.875);
  height: rpx(78);
  border-radius: rpx(5);
}

.variant-compact .card-left {
  --card-offset: #{rpx(-20)};
  --card-angle: -12deg;
}

.variant-compact .card-right {
  --card-offset: #{rpx(20)};
  --card-angle: 12deg;
}

.variant-compact .center-spark {
  bottom: rpx(31);
  width: rpx(5);
  height: rpx(5);
}

.is-highlighted {
  .ambient-glow {
    opacity: 1;
    scale: 1.08;
  }

  .orbit-inner {
    border-color: rgba(247, 218, 158, 0.78);
    box-shadow:
      inset 0 0 rpx(40) rgba(126, 87, 157, 0.24),
      0 0 rpx(38) rgba(235, 193, 117, 0.24);
  }

  .card-fan::before {
    opacity: 1;
  }

  .card-center {
    translate: 0 rpx(-8);
    filter: brightness(1.13) saturate(1.06) drop-shadow(0 rpx(12) rpx(20) rgba(236, 190, 111, 0.34));
  }

  .center-spark {
    transform: translateX(-50%) scale(1.35);
  }
}

.mode-full .orbit-outer {
  animation: orbit-spin 26s linear infinite;
}

.mode-full .ambient-glow {
  animation: ambient-breathe 8.5s ease-in-out infinite alternate;
}

.mode-full .card-left {
  animation: card-deal-left 1.08s cubic-bezier(0.2, 0.76, 0.24, 1) 100ms both;
}

.mode-full .card-center {
  animation: card-arrive 920ms cubic-bezier(0.2, 0.76, 0.24, 1) both;
}

.mode-full .card-right {
  animation: card-deal-right 1.08s cubic-bezier(0.2, 0.76, 0.24, 1) 100ms both;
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

.mode-reduced.is-highlighted {
  .ambient-glow {
    scale: 1;
  }

  .card-center {
    translate: 0 0;
  }

  .center-spark {
    transform: translateX(-50%);
  }
}

.mode-off .orbit,
.mode-off .card-fan,
.mode-off .star,
.mode-off .ambient-glow,
.mode-off .center-spark {
  animation: none;
}

.mode-off {
  .ambient-glow,
  .orbit-inner,
  .card-fan::before,
  .oracle-card,
  .center-spark {
    transition: none;
  }

  &.is-highlighted .ambient-glow {
    scale: 1;
  }

  &.is-highlighted .card-center {
    translate: 0 0;
    filter: brightness(1.08);
  }

  &.is-highlighted .center-spark {
    transform: translateX(-50%);
  }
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

@keyframes ambient-breathe {
  from {
    opacity: 0.68;
    scale: 0.96;
  }
  to {
    opacity: 0.94;
    scale: 1.04;
  }
}

@keyframes card-arrive {
  from {
    opacity: 0.58;
    transform: translateX(calc(-50% + var(--card-offset))) rotate(var(--card-angle)) translateY(rpx(9)) scale(0.94);
  }
  to {
    opacity: 1;
    transform: translateX(calc(-50% + var(--card-offset))) rotate(var(--card-angle)) translateY(0px) scale(1);
  }
}

@keyframes card-deal-left {
  from {
    opacity: 0.18;
    transform: translateX(calc(-50% - #{rpx(4)})) rotate(-3deg) scale(0.9);
  }
  to {
    opacity: 1;
    transform: translateX(calc(-50% + var(--card-offset))) rotate(var(--card-angle)) scale(1);
  }
}

@keyframes card-deal-right {
  from {
    opacity: 0.18;
    transform: translateX(calc(-50% + #{rpx(4)})) rotate(3deg) scale(0.9);
  }
  to {
    opacity: 1;
    transform: translateX(calc(-50% + var(--card-offset))) rotate(var(--card-angle)) scale(1);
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
