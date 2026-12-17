<script setup lang="ts">
import { computed } from 'vue'
import { COPY } from '@/content/copy'
import type { PageTransitionState } from '@/features/reading/page-transition'

/**
 * 流程页之间的短暂幕布。
 *
 * 遮罩常驻在应用外壳里，只改 class 触发 CSS 淡入淡出；这样进入时不需要等
 * 下一帧补挂节点，也不会在页面切换的瞬间重建背景。图案只用来暗示下一步，
 * 不展示百分比或阶段名称，避免把短暂等待说成精确的进度。
 */
const props = defineProps<{
  readonly state: PageTransitionState
}>()

const hint = computed(() =>
  props.state.kind ? COPY.pageTransition[props.state.kind] : '',
)
const fourPointStar =
  'M0 -12 C1.3 -3 2.6 -1.2 11 0 C2.6 1.2 1.3 3 0 12 C-1.3 3 -2.6 1.2 -11 0 C-2.6 -1.2 -1.3 -3 0 -12 Z'
const eightPointStar =
  'M0 -23 L4.8 -6.4 L15.5 -15.5 L8.2 -3.8 L24 0 L8.2 3.8 L15.5 15.5 L4.8 6.4 L0 23 L-4.8 6.4 L-15.5 15.5 L-8.2 3.8 L-24 0 L-8.2 -3.8 L-15.5 -15.5 L-4.8 -6.4 Z'
</script>

<template>
  <div
    class="page-transition"
    :class="[
      `mode-${state.mode}`,
      `is-${state.phase}`,
      state.kind && `kind-${state.kind}`,
      { 'has-hint': state.slow },
    ]"
    :data-phase="state.phase"
    :data-kind="state.kind ?? undefined"
    :aria-hidden="state.phase === 'idle' ? 'true' : undefined"
    data-testid="page-transition"
  >
    <div
      class="page-transition__dust"
      aria-hidden="true"
    />

    <div class="page-transition__content">
      <div
        class="page-transition__glyph"
        aria-hidden="true"
      >
        <div class="page-transition__halo" />

        <div
          v-if="state.kind === 'reading'"
          class="reading-ritual"
        >
          <span class="reading-card reading-card--left">
            <svg
              class="reading-card__star"
              viewBox="-14 -14 28 28"
            >
              <path
                :d="fourPointStar"
                fill="currentColor"
              />
            </svg>
            <span class="reading-card__mark" />
          </span>
          <span class="reading-card reading-card--right">
            <svg
              class="reading-card__star"
              viewBox="-14 -14 28 28"
            >
              <path
                :d="fourPointStar"
                fill="currentColor"
              />
            </svg>
            <span class="reading-card__mark" />
          </span>
          <span class="reading-card reading-card--center">
            <svg
              class="reading-card__star"
              viewBox="-14 -14 28 28"
            >
              <path
                :d="fourPointStar"
                fill="currentColor"
              />
            </svg>
            <span class="reading-card__mark" />
          </span>
        </div>

        <div
          v-else-if="state.kind === 'result'"
          class="result-ritual"
        >
          <span class="result-ritual__orbit" />
          <svg
            class="result-ritual__core"
            viewBox="-28 -28 56 56"
          >
            <circle
              r="21"
              fill="none"
              stroke="currentColor"
              stroke-opacity=".22"
            />
            <path
              :d="eightPointStar"
              fill="currentColor"
            />
            <circle
              r="2.2"
              fill="#fff6d8"
            />
          </svg>
          <svg
            class="gather-star gather-star--left"
            viewBox="-14 -14 28 28"
          >
            <path
              :d="fourPointStar"
              fill="currentColor"
            />
          </svg>
          <svg
            class="gather-star gather-star--right"
            viewBox="-14 -14 28 28"
          >
            <path
              :d="fourPointStar"
              fill="currentColor"
            />
          </svg>
          <svg
            class="gather-star gather-star--low"
            viewBox="-14 -14 28 28"
          >
            <path
              :d="fourPointStar"
              fill="currentColor"
            />
          </svg>
        </div>
      </div>

      <div class="page-transition__caption">
        <p
          v-if="state.slow && hint"
          :key="state.kind ?? undefined"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="page-transition-hint"
        >
          {{ hint }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.page-transition {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: grid;
  place-items: center;
  overflow: hidden;
  padding:
    max(1.5rem, env(safe-area-inset-top, 0px))
    max(1rem, env(safe-area-inset-right, 0px))
    max(2rem, env(safe-area-inset-bottom, 0px))
    max(1rem, env(safe-area-inset-left, 0px));
  color: var(--color-text);
  /* 必须完全不透明：旧页的最后一帧不能从图案后面漏出来。 */
  background:
    radial-gradient(ellipse 68% 52% at 50% 43%, #30203f 0%, #1d1428 46%, #120d18 100%);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity 260ms ease;
}

.page-transition.is-entering,
.page-transition.is-loading {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
}

.page-transition.is-leaving {
  opacity: 0;
  visibility: visible;
  pointer-events: auto;
}

.mode-full.is-entering {
  transition-duration: 180ms;
}

.mode-full.is-leaving {
  transition-duration: 260ms;
}

.mode-reduced.is-entering {
  transition-duration: 100ms;
}

.mode-reduced.is-leaving {
  transition-duration: 140ms;
}

.mode-off {
  transition: none;
}

.page-transition::before,
.page-transition::after {
  position: absolute;
  border-radius: 50%;
  content: '';
  pointer-events: none;
}

.page-transition::before {
  inset: -32vmax;
  background: repeating-conic-gradient(
    from 12deg,
    transparent 0deg 28deg,
    rgba(216, 179, 106, 0.035) 28deg 28.4deg,
    transparent 28.4deg 56deg
  );
  mask-image: radial-gradient(circle, transparent 22%, #000 48%, transparent 73%);
}

.page-transition::after {
  inset: 0;
  border-radius: 0;
  box-shadow: inset 0 0 8rem rgba(0, 0, 0, 0.3);
}

.page-transition__dust {
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(circle, rgba(246, 225, 184, 0.7) 0 1px, transparent 1.5px),
    radial-gradient(circle, rgba(196, 166, 224, 0.52) 0 1px, transparent 1.5px),
    radial-gradient(circle, rgba(216, 179, 106, 0.46) 0 1.5px, transparent 2px);
  background-position:
    3.2rem 2.4rem,
    7.8rem 5.1rem,
    1.2rem 9.4rem;
  background-size:
    9.5rem 8.2rem,
    13.4rem 11.7rem,
    19.5rem 15.1rem;
  mask-image: radial-gradient(ellipse at center, #000 0%, rgba(0, 0, 0, 0.58) 46%, transparent 82%);
  opacity: 0.36;
}

.page-transition__content {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  max-width: 24rem;
  text-align: center;
}

.page-transition__glyph {
  position: relative;
  display: grid;
  place-items: center;
  width: min(78vw, 18rem);
  height: clamp(9.25rem, 27vh, 11.75rem);
  isolation: isolate;
}

.page-transition__halo {
  position: absolute;
  z-index: -1;
  width: clamp(10.5rem, 42vw, 15rem);
  aspect-ratio: 1;
  border: 1px solid rgba(216, 179, 106, 0.1);
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(216, 179, 106, 0.12) 0%,
    rgba(137, 96, 164, 0.09) 34%,
    transparent 69%
  );
  box-shadow:
    0 0 0 1.75rem rgba(216, 179, 106, 0.025),
    0 0 0 3.5rem rgba(216, 179, 106, 0.014);
}

.page-transition__caption {
  display: grid;
  place-items: center;
  min-height: 1.9rem;
  margin-top: 0.7rem;
  color: var(--color-text);
}

.page-transition__caption p {
  margin: 0;
  font-size: var(--font-size-label);
  letter-spacing: 0.09em;
  line-height: 1.7;
  text-wrap: balance;
}

/* -------------------------------------------------------------------------- */
/* 提问 → 抽牌：三张牌背从叠拢处轻轻展开。                                    */
/* -------------------------------------------------------------------------- */

.reading-ritual {
  position: relative;
  width: 12.5rem;
  height: 8.5rem;
}

.reading-card {
  position: absolute;
  top: 50%;
  left: 50%;
  display: grid;
  place-items: center;
  /* 装饰牌背也跟随实体牌收窄，同时保留原有牌高。 */
  width: calc(clamp(3.7rem, 15vw, 4.6rem) * 0.84375);
  aspect-ratio: var(--tarot-card-aspect-ratio);
  border: 1px solid rgba(216, 179, 106, 0.68);
  border-radius: 0.58rem;
  color: rgba(230, 194, 128, 0.92);
  background:
    linear-gradient(135deg, rgba(255, 255, 255, 0.09), transparent 31%),
    repeating-linear-gradient(
      45deg,
      rgba(216, 179, 106, 0.055) 0 1px,
      transparent 1px 7px
    ),
    linear-gradient(150deg, #3f2a55 0%, #251733 48%, #2e1c40 100%);
  box-shadow:
    0 1.1rem 2.4rem rgba(3, 2, 8, 0.46),
    0 0 1.3rem rgba(168, 115, 214, 0.1),
    inset 0 0 0 1px rgba(255, 231, 187, 0.08);
}

.reading-card::before {
  position: absolute;
  inset: 0.3rem;
  border: 1px solid rgba(216, 179, 106, 0.29);
  border-radius: 0.32rem;
  content: '';
  pointer-events: none;
}

.reading-card::after {
  position: absolute;
  inset: 0.56rem;
  border: 1px dashed rgba(216, 179, 106, 0.15);
  border-radius: 0.19rem;
  content: '';
  pointer-events: none;
}

.reading-card--left {
  z-index: 1;
  transform: translate(calc(-50% - 3.1rem), calc(-50% + 0.5rem)) rotate(-14deg);
}

.reading-card--center {
  z-index: 2;
  transform: translate(-50%, calc(-50% - 0.42rem));
}

.reading-card--right {
  z-index: 1;
  transform: translate(calc(-50% + 3.1rem), calc(-50% + 0.5rem)) rotate(14deg);
}

.reading-card__star {
  width: 1.65rem;
  height: 1.65rem;
  filter: drop-shadow(0 0 0.35rem rgba(216, 179, 106, 0.36));
}

.reading-card__mark {
  position: absolute;
  top: 1.05rem;
  width: 0.22rem;
  height: 0.22rem;
  border-radius: 50%;
  background: currentColor;
  box-shadow:
    -0.6rem 0.62rem 0 -0.045rem currentColor,
    0.6rem 0.62rem 0 -0.045rem currentColor;
  opacity: 0.62;
}

/* 动画从幕布出现的第一帧就开始，进入 loading 后继续走完，不在 180ms 处截断。 */
.mode-full:is(.is-entering, .is-loading) .reading-card--left {
  animation: card-fan-left 400ms cubic-bezier(0.2, 0.72, 0.25, 1) both;
}

.mode-full:is(.is-entering, .is-loading) .reading-card--center {
  animation: card-fan-center 400ms cubic-bezier(0.2, 0.72, 0.25, 1) both;
}

.mode-full:is(.is-entering, .is-loading) .reading-card--right {
  animation: card-fan-right 400ms cubic-bezier(0.2, 0.72, 0.25, 1) both;
}

.mode-full.is-loading.has-hint .reading-card__star {
  animation: transition-shimmer 2.4s ease-in-out infinite;
}

.mode-full.is-loading.has-hint .reading-card--left .reading-card__star {
  animation-delay: -0.8s;
}

.mode-full.is-loading.has-hint .reading-card--right .reading-card__star {
  animation-delay: -1.6s;
}

/* -------------------------------------------------------------------------- */
/* 抽牌 → 解读：三颗星点向中央聚拢，收成一枚八角星。                         */
/* -------------------------------------------------------------------------- */

.result-ritual {
  position: relative;
  width: 11.5rem;
  height: 8.5rem;
  color: var(--color-accent);
}

.result-ritual__orbit {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 6.1rem;
  height: 6.1rem;
  border: 1px solid rgba(216, 179, 106, 0.19);
  border-radius: 50%;
  box-shadow: inset 0 0 1.8rem rgba(216, 179, 106, 0.035);
  transform: translate(-50%, -50%);

}

.result-ritual__orbit::before,
.result-ritual__orbit::after {
  position: absolute;
  border-radius: 50%;
  content: '';
}

.result-ritual__orbit::before {
  inset: -0.48rem;
  border: 1px dashed rgba(216, 179, 106, 0.11);
}

.result-ritual__orbit::after {
  top: -0.15rem;
  left: 50%;
  width: 0.28rem;
  height: 0.28rem;
  background: var(--color-accent);
  box-shadow: 0 0 0.6rem rgba(216, 179, 106, 0.6);
  transform: translateX(-50%);
}

.result-ritual__core {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 4.4rem;
  height: 4.4rem;
  color: var(--color-accent);
  filter: drop-shadow(0 0 0.55rem rgba(216, 179, 106, 0.45));
  transform: translate(-50%, -50%);

}

.gather-star {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 1.7rem;
  height: 1.7rem;
  color: #ecd096;
  filter: drop-shadow(0 0 0.4rem rgba(216, 179, 106, 0.45));

}

.gather-star--left {
  transform: translate(calc(-50% - 1.35rem), calc(-50% + 0.42rem)) rotate(-16deg) scale(0.64);
  opacity: 0.9;
}

.gather-star--right {
  transform: translate(calc(-50% + 1.43rem), calc(-50% - 0.68rem)) rotate(18deg) scale(0.54);
  opacity: 0.86;
}

.gather-star--low {
  transform: translate(calc(-50% + 0.15rem), calc(-50% + 1.48rem)) rotate(8deg) scale(0.42);
  opacity: 0.74;
}

.mode-full:is(.is-entering, .is-loading) .result-ritual__orbit {
  animation: orbit-gather 400ms cubic-bezier(0.2, 0.72, 0.25, 1) both;
}

.mode-full:is(.is-entering, .is-loading) .result-ritual__core {
  animation: core-appear 400ms cubic-bezier(0.2, 0.72, 0.25, 1) both;
}

.mode-full:is(.is-entering, .is-loading) .gather-star--left {
  animation: star-gather-left 400ms cubic-bezier(0.2, 0.72, 0.25, 1) both;
}

.mode-full:is(.is-entering, .is-loading) .gather-star--right {
  animation: star-gather-right 400ms cubic-bezier(0.2, 0.72, 0.25, 1) both;
}

.mode-full:is(.is-entering, .is-loading) .gather-star--low {
  animation: star-gather-low 400ms cubic-bezier(0.2, 0.72, 0.25, 1) both;
}

.mode-full.is-loading.has-hint .result-ritual__core {
  animation: result-glow 2.2s ease-in-out infinite;
}

.mode-full.is-loading.has-hint .gather-star {
  animation: star-breathe 1.9s ease-in-out infinite;
}

.mode-full.is-loading.has-hint .gather-star--right {
  animation-delay: -0.65s;
}

.mode-full.is-loading.has-hint .gather-star--low {
  animation-delay: -1.25s;
}

/* 关闭动画时保留静态画面；减少动态效果时只有幕布的短淡化。 */
.mode-reduced .reading-card,
.mode-reduced .gather-star,
.mode-reduced .result-ritual__orbit,
.mode-reduced .result-ritual__core,
.mode-off .reading-card,
.mode-off .gather-star,
.mode-off .result-ritual__orbit,
.mode-off .result-ritual__core {
  animation: none;
}

@keyframes card-fan-left {
  from {
    opacity: 0.68;
    transform: translate(calc(-50% - 1.3rem), calc(-50% + 0.25rem)) rotate(-4deg) scale(0.9);
  }

  to {
    opacity: 1;
    transform: translate(calc(-50% - 3.1rem), calc(-50% + 0.5rem)) rotate(-14deg);
  }
}

@keyframes card-fan-center {
  from {
    opacity: 0.82;
    transform: translate(-50%, calc(-50% - 0.2rem)) scale(0.92);
  }

  to {
    opacity: 1;
    transform: translate(-50%, calc(-50% - 0.42rem));
  }
}

@keyframes card-fan-right {
  from {
    opacity: 0.68;
    transform: translate(calc(-50% + 1.3rem), calc(-50% + 0.25rem)) rotate(4deg) scale(0.9);
  }

  to {
    opacity: 1;
    transform: translate(calc(-50% + 3.1rem), calc(-50% + 0.5rem)) rotate(14deg);
  }
}

@keyframes orbit-gather {
  from {
    opacity: 0.15;
    transform: translate(-50%, -50%) scale(1.22);
  }

  to {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
}

@keyframes core-appear {
  from {
    opacity: 0;
    transform: translate(-50%, -50%) rotate(-28deg) scale(0.3);
  }

  to {
    opacity: 1;
    transform: translate(-50%, -50%) rotate(0deg) scale(1);
  }
}

@keyframes star-gather-left {
  from {
    opacity: 0.28;
    transform: translate(calc(-50% - 4.15rem), calc(-50% + 0.95rem)) rotate(-30deg) scale(0.56);
  }

  to {
    opacity: 0.9;
    transform: translate(calc(-50% - 1.35rem), calc(-50% + 0.42rem)) rotate(-16deg) scale(0.64);
  }
}

@keyframes star-gather-right {
  from {
    opacity: 0.22;
    transform: translate(calc(-50% + 4.05rem), calc(-50% - 1.25rem)) rotate(32deg) scale(0.52);
  }

  to {
    opacity: 0.86;
    transform: translate(calc(-50% + 1.43rem), calc(-50% - 0.68rem)) rotate(18deg) scale(0.54);
  }
}

@keyframes star-gather-low {
  from {
    opacity: 0.25;
    transform: translate(calc(-50% + 0.4rem), calc(-50% + 3.18rem)) rotate(14deg) scale(0.38);
  }

  to {
    opacity: 0.74;
    transform: translate(calc(-50% + 0.15rem), calc(-50% + 1.48rem)) rotate(8deg) scale(0.42);
  }
}
@keyframes transition-shimmer {
  0%,
  100% {
    opacity: 0.74;
    filter: drop-shadow(0 0 0.25rem rgba(216, 179, 106, 0.25));
  }

  50% {
    opacity: 1;
    filter: drop-shadow(0 0 0.55rem rgba(216, 179, 106, 0.55));
  }
}

@keyframes result-glow {
  0%,
  100% {
    opacity: 0.88;
    filter: drop-shadow(0 0 0.42rem rgba(216, 179, 106, 0.38));
  }

  50% {
    opacity: 1;
    filter: drop-shadow(0 0 0.82rem rgba(216, 179, 106, 0.62));
  }
}

@keyframes star-breathe {
  0%,
  100% {
    opacity: 0.68;
  }

  50% {
    opacity: 1;
  }
}

@media (max-width: 360px) {
  .reading-card--left {
    transform: translate(calc(-50% - 2.75rem), calc(-50% + 0.5rem)) rotate(-14deg);
  }

  .reading-card--right {
    transform: translate(calc(-50% + 2.75rem), calc(-50% + 0.5rem)) rotate(14deg);
  }
}

@media (max-height: 480px) {
  .page-transition__glyph {
    height: 8.5rem;
  }

  .page-transition__caption {
    margin-top: 0.25rem;
  }
}
</style>
