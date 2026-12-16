<script setup lang="ts">
import type { AnimationMode } from '@/features/reading/animation'

/**
 * 应用外壳的全幅星图。
 *
 * 四边各有一件可以辨认的常驻装饰：月相、星盘刻度弧、星座、地平线星芒。
 * 由外壳只挂载一次，切换步骤时不停顿；首页完整呈现，流程页收起亮度，
 * 把中央的对比度留给表单、牌桌与解读。这里只画背景，不接收指针事件，
 * 也不进入无障碍树；所有运动都由 CSS 完成。
 */
defineProps<{
  readonly animationMode: AnimationMode
  /** 提问、抽牌与解读页使用低亮度版本，避免星线穿过正文。 */
  readonly quiet?: boolean
}>()

// 月相：两端细、中央满，像一次从新月走到满月再回来的呼吸。
const moonPhases = [
  { x: 278, r: 3.3, cutX: -2.1 },
  { x: 309, r: 5.8, cutX: -3.1 },
  { x: 339, r: 8.6, quarter: 'first' },
  { x: 380, r: 13.6, full: true },
  { x: 421, r: 8.6, quarter: 'last' },
  { x: 451, r: 5.8, cutX: 3.1 },
  { x: 482, r: 3.3, cutX: 2.1 },
]

const topSparks = [
  { x: 54, y: 48, size: 0.72, delay: 0 },
  { x: 92, y: 48, size: 0.4, delay: 1.4 },
  { x: 247, y: 48, size: 0.46, delay: 0.8 },
  { x: 523, y: 48, size: 0.46, delay: 0.2 },
  { x: 668, y: 48, size: 0.4, delay: 1.9 },
  { x: 706, y: 48, size: 0.72, delay: 0.7 },
  { x: 150, y: 84, size: 0.28, delay: 1.1 },
  { x: 614, y: 84, size: 0.28, delay: 0.5 },
  { x: 380, y: 103, size: 0.31, delay: 0.9 },
]

// 左侧星盘：圆心在屏幕左侧之外，只让右半段弧线探入画面。
const ARC_CENTER = { x: -155, y: 450 }
const ARC_RADIUS = 360

function polar(angle: number, radius: number) {
  const radians = (angle * Math.PI) / 180
  return {
    x: Number((ARC_CENTER.x + Math.cos(radians) * radius).toFixed(2)),
    y: Number((ARC_CENTER.y + Math.sin(radians) * radius).toFixed(2)),
  }
}

const arcTicks = Array.from({ length: 33 }, (_, index) => {
  const angle = -64 + index * 4
  const major = index % 4 === 0
  const inner = polar(angle, major ? 334 : 348)
  const outer = polar(angle, ARC_RADIUS + 1)
  return { ...inner, x2: outer.x, y2: outer.y, major }
})

const arcRays = [-53, -31, -10, 17, 39, 57].map((angle) => {
  const inner = polar(angle, 285)
  const outer = polar(angle, ARC_RADIUS)
  return { ...inner, x2: outer.x, y2: outer.y }
})

const arcBodies = [
  { ...polar(-38, 316), r: 3.8, ring: 10 },
  { ...polar(-21, 329), r: 2.1, ring: 0 },
  { ...polar(22, 312), r: 2.8, ring: 7 },
  { ...polar(45, 325), r: 4.4, ring: 12 },
  { ...polar(58, 302), r: 1.7, ring: 0 },
]

const arcSparks = [
  { ...polar(-50, 339), size: 0.72 },
  { ...polar(-27, 296), size: 0.46 },
  { ...polar(-4, 343), size: 0.5 },
  { ...polar(30, 288), size: 0.6 },
  { ...polar(51, 343), size: 0.54 },
  { ...polar(63, 299), size: 0.34 },
]

// 右侧星座：不追求真实星表，只让连线在边缘长出一枝可读的星象。
const constellationStars = [
  { x: 421, y: 34, r: 2.1 },
  { x: 457, y: 118, r: 3.6, bright: true },
  { x: 385, y: 168, r: 1.9 },
  { x: 432, y: 239, r: 2.4 },
  { x: 344, y: 277, r: 1.7 },
  { x: 394, y: 365, r: 4.1, bright: true },
  { x: 463, y: 418, r: 2.1 },
  { x: 347, y: 481, r: 2.6 },
  { x: 405, y: 561, r: 3.8, bright: true },
  { x: 316, y: 609, r: 1.8 },
  { x: 457, y: 653, r: 2.5 },
  { x: 378, y: 728, r: 3.3, bright: true },
  { x: 450, y: 781, r: 1.9 },
  { x: 300, y: 791, r: 1.4 },
]

const constellationThreads = [
  'M421 34 L457 118 L432 239 L394 365 L405 561 L457 653 L450 781',
  'M457 118 L385 168 L344 277 L394 365',
  'M394 365 L463 418',
  'M394 365 L347 481 L405 561',
  'M347 481 L316 609 L300 791',
  'M405 561 L378 728 L450 781',
  'M378 728 L300 791',
]

const rightDust = [
  { x: 475, y: 68, r: 0.9 },
  { x: 328, y: 88, r: 0.65 },
  { x: 410, y: 207, r: 0.8 },
  { x: 472, y: 286, r: 0.55 },
  { x: 310, y: 340, r: 0.75 },
  { x: 436, y: 330, r: 0.6 },
  { x: 480, y: 503, r: 0.9 },
  { x: 322, y: 532, r: 0.55 },
  { x: 455, y: 592, r: 0.75 },
  { x: 360, y: 657, r: 0.6 },
  { x: 482, y: 710, r: 0.65 },
  { x: 338, y: 750, r: 0.8 },
  { x: 422, y: 809, r: 0.55 },
  { x: 472, y: 824, r: 0.7 },
]

// 底部星尘：刻意分成靠近弧线的密簇和向外散开的疏点。
const horizonDust = [
  { x: 42, y: 142, r: 1.2 }, { x: 86, y: 168, r: 0.8 }, { x: 137, y: 113, r: 0.7 },
  { x: 174, y: 152, r: 1.5 }, { x: 221, y: 126, r: 0.8 }, { x: 268, y: 178, r: 0.65 },
  { x: 316, y: 99, r: 1.1 }, { x: 382, y: 145, r: 0.75 }, { x: 432, y: 116, r: 0.6 },
  { x: 497, y: 163, r: 1.3 }, { x: 548, y: 121, r: 0.7 }, { x: 598, y: 172, r: 0.9 },
  { x: 659, y: 111, r: 0.65 }, { x: 704, y: 151, r: 1.2 }, { x: 749, y: 105, r: 0.7 },
  { x: 851, y: 108, r: 0.8 }, { x: 894, y: 156, r: 1.1 }, { x: 939, y: 122, r: 0.65 },
  { x: 1001, y: 166, r: 0.8 }, { x: 1062, y: 109, r: 1.4 }, { x: 1117, y: 147, r: 0.7 },
  { x: 1171, y: 105, r: 0.8 }, { x: 1234, y: 173, r: 1.1 }, { x: 1298, y: 131, r: 0.7 },
  { x: 1357, y: 164, r: 0.9 }, { x: 1409, y: 108, r: 0.65 }, { x: 1462, y: 157, r: 1.3 },
  { x: 1521, y: 122, r: 0.8 }, { x: 1568, y: 163, r: 0.75 }, { x: 112, y: 235, r: 0.8 },
  { x: 204, y: 220, r: 0.75 }, { x: 310, y: 232, r: 1.1 }, { x: 416, y: 204, r: 0.6 },
  { x: 568, y: 231, r: 0.8 }, { x: 682, y: 220, r: 0.7 }, { x: 920, y: 222, r: 0.8 },
  { x: 1042, y: 206, r: 0.65 }, { x: 1198, y: 231, r: 1.05 }, { x: 1328, y: 219, r: 0.7 },
  { x: 1434, y: 208, r: 0.7 }, { x: 1541, y: 226, r: 0.85 }, { x: 82, y: 267, r: 0.7 },
  { x: 246, y: 262, r: 0.65 }, { x: 374, y: 253, r: 0.75 }, { x: 636, y: 262, r: 0.8 },
  { x: 754, y: 243, r: 0.6 }, { x: 876, y: 258, r: 0.75 }, { x: 1008, y: 248, r: 0.6 },
  { x: 1152, y: 269, r: 0.8 }, { x: 1378, y: 257, r: 0.65 }, { x: 1508, y: 267, r: 0.7 },
]

const fourPointSpark =
  'M0 -12 C1.3 -3 2.6 -1.2 11 0 C2.6 1.2 1.3 3 0 12 C-1.3 3 -2.6 1.2 -11 0 C-2.6 -1.2 -1.3 -3 0 -12 Z'

const eightPointStar =
  'M0 -23 L4.8 -6.4 L15.5 -15.5 L8.2 -3.8 L24 0 L8.2 3.8 L15.5 15.5 L4.8 6.4 L0 23 L-4.8 6.4 L-15.5 15.5 L-8.2 3.8 L-24 0 L-8.2 -3.8 L-15.5 -15.5 L-4.8 -6.4 Z'
</script>

<template>
  <div
    class="celestial-backdrop"
    :class="[`mode-${animationMode}`, { 'is-quiet': quiet }]"
    aria-hidden="true"
    data-testid="celestial-backdrop"
  >
    <div class="celestial-backdrop__breath" />
    <div class="celestial-backdrop__vignette" />

    <!-- 上：月相带 -->
    <svg
      class="sky-layer sky-layer--moons"
      viewBox="0 0 760 124"
      fill="none"
      data-sky-edge="top"
    >
      <defs>
        <linearGradient
          id="sky-moon-line"
          x1="28"
          y1="48"
          x2="732"
          y2="48"
          gradientUnits="userSpaceOnUse"
        >
          <stop
            offset="0"
            stop-color="#d8b36a"
            stop-opacity="0"
          />
          <stop
            offset=".18"
            stop-color="#d8b36a"
            stop-opacity=".42"
          />
          <stop
            offset=".5"
            stop-color="#f3dca4"
            stop-opacity=".78"
          />
          <stop
            offset=".82"
            stop-color="#d8b36a"
            stop-opacity=".42"
          />
          <stop
            offset="1"
            stop-color="#d8b36a"
            stop-opacity="0"
          />
        </linearGradient>
        <radialGradient
          id="sky-moon-fill"
          cx="35%"
          cy="28%"
          r="78%"
        >
          <stop stop-color="#fff4d6" />
          <stop
            offset=".55"
            stop-color="#e7c47e"
          />
          <stop
            offset="1"
            stop-color="#b88946"
          />
        </radialGradient>
        <radialGradient id="sky-moon-halo">
          <stop
            stop-color="#e6bd73"
            stop-opacity=".28"
          />
          <stop
            offset=".55"
            stop-color="#d8b36a"
            stop-opacity=".1"
          />
          <stop
            offset="1"
            stop-color="#d8b36a"
            stop-opacity="0"
          />
        </radialGradient>
        <mask
          v-for="(phase, index) in moonPhases"
          :id="`sky-moon-mask-${index}`"
          :key="index"
          maskUnits="userSpaceOnUse"
          :x="phase.x - phase.r - 2"
          :y="48 - phase.r - 2"
          :width="phase.r * 2 + 4"
          :height="phase.r * 2 + 4"
        >
          <circle
            :cx="phase.x"
            cy="48"
            :r="phase.r"
            fill="#fff"
          />
          <circle
            v-if="phase.cutX"
            :cx="phase.x + phase.cutX"
            cy="48"
            :r="phase.r"
            fill="#000"
          />
          <rect
            v-if="phase.quarter"
            :x="phase.quarter === 'first' ? phase.x - phase.r - 1 : phase.x"
            :y="48 - phase.r - 1"
            :width="phase.r + 1"
            :height="phase.r * 2 + 2"
            fill="#000"
          />
        </mask>
      </defs>

      <path
        d="M28 48 H251"
        stroke="url(#sky-moon-line)"
        stroke-width="1"
      />
      <path
        d="M509 48 H732"
        stroke="url(#sky-moon-line)"
        stroke-width="1"
      />
      <path
        d="M112 67 H240 M520 67 H648"
        stroke="#b59bc7"
        stroke-opacity=".19"
        stroke-width=".8"
        stroke-dasharray="1 7"
        stroke-linecap="round"
      />
      <path
        d="M226 91 Q380 118 534 91"
        stroke="#d8b36a"
        stroke-opacity=".24"
        stroke-width=".9"
        stroke-dasharray="1 8"
        stroke-linecap="round"
      />
      <path
        d="M272 104 Q380 120 488 104"
        stroke="#c7b8d4"
        stroke-opacity=".13"
        stroke-width=".8"
      />
      <circle
        cx="380"
        cy="48"
        r="31"
        stroke="#d8b36a"
        stroke-opacity=".22"
        stroke-width=".9"
        stroke-dasharray="1 5"
      />
      <path
        d="M380 9 V20 M380 76 V87 M341 48 H352 M408 48 H419"
        stroke="#d8b36a"
        stroke-opacity=".56"
        stroke-width=".9"
      />

      <g class="sky-moons">
        <circle
          class="sky-moon-halo"
          cx="380"
          cy="48"
          r="29"
          fill="url(#sky-moon-halo)"
        />
        <g
          v-for="(phase, index) in moonPhases"
          :key="index"
          class="sky-moon-phase"
          :style="`--phase-order: ${index}`"
        >
          <circle
            :cx="phase.x"
            :cy="48"
            :r="phase.r"
            fill="url(#sky-moon-fill)"
            :mask="`url(#sky-moon-mask-${index})`"
          />
          <circle
            v-if="phase.full"
            :cx="phase.x"
            cy="48"
            :r="phase.r + 4.5"
            stroke="#e6c98e"
            stroke-opacity=".42"
            stroke-width=".8"
          />
          <circle
            v-if="!phase.full"
            :cx="phase.x"
            cy="48"
            :r="phase.r + 4.5"
            stroke="#d8b36a"
            stroke-opacity=".22"
            stroke-width=".7"
          />
        </g>

        <g
          v-for="(spark, index) in topSparks"
          :key="`top-${index}`"
          class="sky-sparkle"
          :style="`--twinkle-delay: ${spark.delay}s`"
          :transform="`translate(${spark.x} ${spark.y}) scale(${spark.size})`"
        >
          <path
            :d="fourPointSpark"
            fill="#efd69e"
          />
        </g>
      </g>
      <circle
        cx="380"
        cy="48"
        r="1.7"
        fill="#fff4d6"
      />
    </svg>

    <!-- 左：探入画面的星盘刻度弧 -->
    <svg
      class="sky-layer sky-layer--arc"
      viewBox="0 0 420 900"
      fill="none"
      data-sky-edge="left"
    >
      <defs>
        <linearGradient
          id="sky-arc-gold"
          x1="0"
          y1="90"
          x2="205"
          y2="810"
          gradientUnits="userSpaceOnUse"
        >
          <stop
            stop-color="#bca5d4"
            stop-opacity=".08"
          />
          <stop
            offset=".23"
            stop-color="#d8b36a"
            stop-opacity=".66"
          />
          <stop
            offset=".52"
            stop-color="#f2d699"
            stop-opacity=".86"
          />
          <stop
            offset=".8"
            stop-color="#d8b36a"
            stop-opacity=".54"
          />
          <stop
            offset="1"
            stop-color="#bca5d4"
            stop-opacity=".06"
          />
        </linearGradient>
        <radialGradient id="sky-arc-halo">
          <stop
            stop-color="#e8be78"
            stop-opacity=".42"
          />
          <stop
            offset=".45"
            stop-color="#d8b36a"
            stop-opacity=".12"
          />
          <stop
            offset="1"
            stop-color="#d8b36a"
            stop-opacity="0"
          />
        </radialGradient>
      </defs>
      <circle
        cx="-155"
        cy="450"
        r="360"
        stroke="url(#sky-arc-gold)"
        stroke-width="1.4"
      />
      <circle
        cx="-155"
        cy="450"
        r="348"
        stroke="#d8b36a"
        stroke-opacity=".32"
        stroke-width=".9"
        stroke-dasharray="2 10"
        stroke-linecap="round"
      />
      <circle
        cx="-155"
        cy="450"
        r="373"
        stroke="#baa1d4"
        stroke-opacity=".21"
        stroke-width=".8"
        stroke-dasharray="40 24 3 24"
      />
      <circle
        cx="-155"
        cy="450"
        r="300"
        stroke="#d8b36a"
        stroke-opacity=".3"
        stroke-width="1"
        stroke-dasharray="1 7"
        stroke-linecap="round"
      />
      <circle
        cx="-155"
        cy="450"
        r="271"
        stroke="#bba5d1"
        stroke-opacity=".19"
        stroke-width=".8"
      />
      <circle
        cx="-155"
        cy="450"
        r="238"
        stroke="#d8b36a"
        stroke-opacity=".12"
        stroke-width=".8"
      />

      <path
        v-for="(ray, index) in arcRays"
        :key="`ray-${index}`"
        :d="`M${ray.x} ${ray.y} L${ray.x2} ${ray.y2}`"
        stroke="#d8b36a"
        stroke-opacity=".3"
        stroke-width=".9"
      />
      <path
        v-for="(tick, index) in arcTicks"
        :key="`tick-${index}`"
        :d="`M${tick.x} ${tick.y} L${tick.x2} ${tick.y2}`"
        :stroke="tick.major ? '#e7c886' : '#c6a76d'"
        :stroke-opacity="tick.major ? '.73' : '.48'"
        :stroke-width="tick.major ? '1.25' : '.85'"
        stroke-linecap="round"
      />

      <g
        v-for="(body, index) in arcBodies"
        :key="`body-${index}`"
        class="sky-arc-body"
        :style="`--body-order: ${index}`"
      >
        <circle
          v-if="body.ring"
          :cx="body.x"
          :cy="body.y"
          :r="body.ring"
          stroke="#d8b36a"
          stroke-opacity=".4"
          stroke-width=".85"
        />
        <circle
          :cx="body.x"
          :cy="body.y"
          :r="body.r * 3.2"
          fill="url(#sky-arc-halo)"
        />
        <circle
          :cx="body.x"
          :cy="body.y"
          :r="body.r"
          fill="#edcf93"
        />
        <circle
          :cx="body.x - body.r * 0.28"
          :cy="body.y - body.r * 0.28"
          :r="body.r * 0.36"
          fill="#fff5dd"
          fill-opacity=".78"
        />
      </g>
      <g
        v-for="(spark, index) in arcSparks"
        :key="`arc-spark-${index}`"
        class="sky-sparkle"
        :style="`--twinkle-delay: ${0.4 + index * 0.37}s`"
        :transform="`translate(${spark.x} ${spark.y}) scale(${spark.size})`"
      >
        <path
          :d="fourPointSpark"
          fill="#f2d89f"
        />
      </g>

      <!-- 沿刻度慢慢巡游的亮星；只转动这一颗，不持续重绘整张星盘。 -->
      <g class="sky-arc-mote">
        <circle
          cx="205"
          cy="450"
          r="17"
          fill="url(#sky-arc-halo)"
        />
        <circle
          cx="205"
          cy="450"
          r="3.2"
          fill="#fff2ce"
        />
        <circle
          cx="205"
          cy="450"
          r="7"
          stroke="#f0d59c"
          stroke-opacity=".66"
          stroke-width=".8"
        />
        <path
          d="M205 437 V443 M205 457 V463 M192 450 H198 M212 450 H218"
          stroke="#f8e5b5"
          stroke-opacity=".8"
          stroke-width=".8"
        />
      </g>
    </svg>

    <!-- 右：沿边缘垂落的星座 -->
    <svg
      class="sky-layer sky-layer--constellation"
      viewBox="0 0 500 840"
      fill="none"
      data-sky-edge="right"
    >
      <defs>
        <linearGradient
          id="sky-thread"
          x1="300"
          y1="34"
          x2="470"
          y2="810"
          gradientUnits="userSpaceOnUse"
        >
          <stop
            stop-color="#d8b36a"
            stop-opacity=".18"
          />
          <stop
            offset=".32"
            stop-color="#e7c98e"
            stop-opacity=".62"
          />
          <stop
            offset=".58"
            stop-color="#b9a4d2"
            stop-opacity=".5"
          />
          <stop
            offset=".82"
            stop-color="#d8b36a"
            stop-opacity=".58"
          />
          <stop
            offset="1"
            stop-color="#d8b36a"
            stop-opacity=".12"
          />
        </linearGradient>
        <radialGradient id="sky-star-halo">
          <stop
            stop-color="#f6dca9"
            stop-opacity=".55"
          />
          <stop
            offset=".4"
            stop-color="#d8b36a"
            stop-opacity=".17"
          />
          <stop
            offset="1"
            stop-color="#d8b36a"
            stop-opacity="0"
          />
        </radialGradient>
      </defs>

      <!-- 一条极淡的伴行曲线，让直线星座与右边框之间有了流动感。 -->
      <path
        d="M476 -10 C438 102 492 172 462 268 C425 380 480 458 454 558 C431 655 475 728 458 850"
        stroke="#bca5d4"
        stroke-opacity=".17"
        stroke-width=".9"
        stroke-dasharray="1 9"
        stroke-linecap="round"
      />
      <path
        d="M468 54 C470 96 466 136 462 170"
        stroke="#d8b36a"
        stroke-opacity=".24"
        stroke-width="1"
      />
      <circle
        cx="466"
        cy="80"
        r="16"
        stroke="#d8b36a"
        stroke-opacity=".2"
        stroke-width=".8"
        stroke-dasharray="2 5"
      />

      <g class="sky-constellation__threads">
        <path
          v-for="(thread, index) in constellationThreads"
          :key="`thread-${index}`"
          :d="thread"
          stroke="url(#sky-thread)"
          stroke-width="1.05"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
      </g>
      <g class="sky-constellation__glints">
        <path
          v-for="(thread, index) in constellationThreads"
          :key="`glint-${index}`"
          :d="thread"
          pathLength="100"
          stroke="#fff0c5"
          stroke-width="1.4"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-dasharray="7 93"
          stroke-dashoffset="108"
          :style="`--thread-order: ${index}`"
        />
      </g>

      <g
        v-for="(star, index) in constellationStars"
        :key="`star-${index}`"
        class="sky-constellation__star"
        :class="{ 'is-bright': star.bright }"
        :style="`--star-order: ${index}`"
      >
        <circle
          v-if="star.bright"
          :cx="star.x"
          :cy="star.y"
          :r="star.r * 4.4"
          fill="url(#sky-star-halo)"
        />
        <circle
          v-if="star.bright"
          :cx="star.x"
          :cy="star.y"
          :r="star.r * 2.3"
          stroke="#e7c98e"
          stroke-opacity=".3"
          stroke-width=".8"
          :stroke-dasharray="index === 5 ? '2 4' : undefined"
        />
        <g
          v-if="star.bright"
          :transform="`translate(${star.x} ${star.y}) scale(${star.r / 4.1})`"
        >
          <path
            class="sky-constellation__flare"
            :d="fourPointSpark"
          />
        </g>
        <path
          v-else-if="star.r < 2"
          :d="fourPointSpark"
          :transform="`translate(${star.x} ${star.y}) scale(${star.r / 4.8})`"
        />
        <circle
          v-else
          :cx="star.x"
          :cy="star.y"
          :r="star.r"
          fill="#e7d5a7"
        />
      </g>

      <circle
        v-for="(dot, index) in rightDust"
        :key="`right-dust-${index}`"
        :cx="dot.x"
        :cy="dot.y"
        :r="dot.r"
        fill="#cbb7d8"
        :fill-opacity=".3 + (index % 3) * 0.14"
      />
      <path
        d="M478 360 L469 373 L485 393"
        stroke="#d8b36a"
        stroke-opacity=".18"
        stroke-width=".8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle
        cx="478"
        cy="360"
        r="1.1"
        fill="#e7c98e"
        fill-opacity=".6"
      />
      <circle
        cx="485"
        cy="393"
        r="1.4"
        fill="#e7c98e"
        fill-opacity=".54"
      />
    </svg>

    <!-- 下：向中央星芒汇聚的两道弧与星尘 -->
    <svg
      class="sky-layer sky-layer--horizon"
      viewBox="0 0 1600 300"
      preserveAspectRatio="xMidYMax slice"
      fill="none"
      data-sky-edge="bottom"
    >
      <defs>
        <linearGradient
          id="sky-horizon-line"
          x1="0"
          y1="0"
          x2="1600"
          y2="0"
          gradientUnits="userSpaceOnUse"
        >
          <stop
            stop-color="#d8b36a"
            stop-opacity=".04"
          />
          <stop
            offset=".12"
            stop-color="#c2a57d"
            stop-opacity=".38"
          />
          <stop
            offset=".34"
            stop-color="#9e8ab8"
            stop-opacity=".38"
          />
          <stop
            offset=".5"
            stop-color="#f0d397"
            stop-opacity=".82"
          />
          <stop
            offset=".66"
            stop-color="#9e8ab8"
            stop-opacity=".38"
          />
          <stop
            offset=".88"
            stop-color="#c2a57d"
            stop-opacity=".38"
          />
          <stop
            offset="1"
            stop-color="#d8b36a"
            stop-opacity=".04"
          />
        </linearGradient>
        <radialGradient
          id="sky-horizon-star"
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(800 196) scale(190)"
        >
          <stop
            stop-color="#edc77d"
            stop-opacity=".23"
          />
          <stop
            offset=".32"
            stop-color="#b27a9e"
            stop-opacity=".1"
          />
          <stop
            offset="1"
            stop-color="#8260a2"
            stop-opacity="0"
          />
        </radialGradient>
        <radialGradient id="sky-horizon-star-core">
          <stop stop-color="#fff7e3" />
          <stop
            offset=".45"
            stop-color="#f0d39a"
          />
          <stop
            offset="1"
            stop-color="#c89a55"
          />
        </radialGradient>
      </defs>

      <ellipse
        cx="800"
        cy="196"
        rx="470"
        ry="118"
        fill="url(#sky-horizon-star)"
      />
      <path
        d="M-30 306 C220 258 528 214 800 196 C1072 214 1380 258 1630 306"
        stroke="url(#sky-horizon-line)"
        stroke-width="1.25"
      />
      <path
        d="M-30 296 C244 267 540 232 800 215 C1060 232 1356 267 1630 296"
        stroke="#c3a978"
        stroke-opacity=".2"
        stroke-width=".9"
        stroke-dasharray="1 7"
        stroke-linecap="round"
      />
      <path
        d="M-30 283 C272 275 544 250 800 234 C1056 250 1328 275 1630 283"
        stroke="#b9a1d0"
        stroke-opacity=".14"
        stroke-width=".9"
      />
      <path
        d="M-30 270 C280 284 530 274 716 247 M1630 270 C1320 284 1070 274 884 247"
        stroke="#d8b36a"
        stroke-opacity=".15"
        stroke-width=".85"
        stroke-dasharray="2 9"
        stroke-linecap="round"
      />

      <g class="sky-horizon__dust">
        <circle
          v-for="(dot, index) in horizonDust"
          :key="`dust-${index}`"
          :cx="dot.x"
          :cy="dot.y"
          :r="dot.r"
          :fill="index % 5 === 0 ? '#edcf93' : '#cbb5dd'"
          :fill-opacity="index % 5 === 0 ? '.66' : '.42'"
        />
        <path
          v-for="(dot, index) in horizonDust.filter((_, i) => i % 11 === 3)"
          :key="`dust-spark-${index}`"
          :d="fourPointSpark"
          :transform="`translate(${dot.x} ${dot.y}) scale(.24)`"
          fill="#f3dba9"
          fill-opacity=".68"
        />
      </g>

      <g
        class="sky-horizon__star"
        transform="translate(800 196)"
      >
        <circle
          r="40"
          stroke="#e3c184"
          stroke-opacity=".19"
          stroke-width=".85"
        />
        <circle
          r="34"
          stroke="#e3c184"
          stroke-opacity=".23"
          stroke-width=".8"
          stroke-dasharray="2 6"
        />
        <path
          d="M0 -38 V-28 M0 28 V38 M-38 0 H-28 M28 0 H38"
          stroke="#e4c589"
          stroke-opacity=".67"
          stroke-width=".9"
        />
        <path
          d="M0 -31 V-25 M0 25 V31 M-31 0 H-25 M25 0 H31"
          stroke="#e4c589"
          stroke-opacity=".38"
          stroke-width=".8"
        />
        <path
          :d="eightPointStar"
          fill="url(#sky-horizon-star-core)"
        />
        <path
          :d="eightPointStar"
          transform="rotate(45) scale(.61)"
          fill="#efd398"
        />
        <circle
          r="4.2"
          fill="#fff8e7"
        />
      </g>

      <g class="sky-horizon__orbits">
        <ellipse
          cx="800"
          cy="196"
          rx="116"
          ry="26"
          stroke="#d8b36a"
          stroke-opacity=".26"
          stroke-width=".9"
          transform="rotate(-8 800 196)"
        />
        <circle
          cx="688"
          cy="212"
          r="3.2"
          fill="#eed398"
        />
        <circle
          cx="688"
          cy="212"
          r="8"
          stroke="#d8b36a"
          stroke-opacity=".38"
          stroke-width=".8"
        />
        <circle
          cx="908"
          cy="179"
          r="2.2"
          fill="#d8b36a"
          fill-opacity=".82"
        />
      </g>
      <path
        d="M1068 122 Q1098 120 1127 108"
        stroke="#d8b36a"
        stroke-opacity=".27"
        stroke-width=".9"
        stroke-linecap="round"
        stroke-dasharray="18 5 4 5"
      />
      <path
        d="M528 128 Q502 125 476 112"
        stroke="#c7b8d4"
        stroke-opacity=".22"
        stroke-width=".9"
        stroke-linecap="round"
        stroke-dasharray="10 5 3 5"
      />
    </svg>
  </div>
</template>

<style scoped lang="scss">
.celestial-backdrop {
  position: fixed;
  z-index: 0;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  background:
    radial-gradient(ellipse 52% 54% at 68% 48%, rgba(92, 59, 122, 0.3), transparent 72%),
    radial-gradient(ellipse 46% 34% at 15% 100%, rgba(53, 71, 114, 0.28), transparent 76%),
    radial-gradient(ellipse 38% 30% at 94% 100%, rgba(104, 55, 96, 0.21), transparent 74%),
    linear-gradient(138deg, #100c17 0%, #130e1a 46%, #100d19 100%);
}

.celestial-backdrop.is-quiet {
  .celestial-backdrop__vignette::after {
    position: absolute;
    inset: 0;
    background: radial-gradient(
      ellipse 62% 72% at 50% 48%,
      rgba(13, 10, 20, 0.54) 0%,
      rgba(13, 10, 20, 0.28) 58%,
      transparent 82%
    );
    content: '';
  }

  .sky-layer--moons {
    opacity: 0.58;
  }

  .sky-layer--arc {
    opacity: 0.46;
  }

  .sky-layer--constellation {
    opacity: 0.48;
  }

  .sky-layer--horizon {
    opacity: 0.5;
  }

  .celestial-backdrop__breath {
    opacity: 0.52;
  }
}


.celestial-backdrop__breath {
  position: absolute;
  top: 47%;
  left: 68%;
  width: min(66vw, 1020px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(129, 85, 153, 0.18), rgba(77, 50, 106, 0.1) 38%, transparent 69%);
  transform: translate(-50%, -50%);
  opacity: 0.72;
}

.celestial-backdrop__vignette {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, rgba(11, 8, 17, 0.28) 0%, transparent 29%, transparent 82%, rgba(10, 8, 16, 0.16) 100%),
    linear-gradient(180deg, rgba(12, 9, 18, 0.12), transparent 22%, transparent 82%, rgba(9, 7, 14, 0.26));
}

.sky-layer {
  position: absolute;
  display: block;
  overflow: visible;
}

.sky-layer--moons {
  top: clamp(20px, 3.8vh, 42px);
  left: 50%;
  width: clamp(340px, 42vw, 760px);
  height: auto;
  transform: translateX(-50%);
}

.sky-layer--arc {
  top: 50%;
  left: -3px;
  width: clamp(185px, 18vw, 285px);
  height: auto;
  transform: translateY(-50%);
}

.sky-layer--constellation {
  top: clamp(34px, 6vh, 68px);
  right: -4px;
  width: clamp(250px, 27vw, 500px);
  height: auto;
}

.sky-layer--horizon {
  bottom: 0;
  left: 0;
  width: 100%;
  height: clamp(210px, 30vh, 300px);
}

.sky-moon-phase {
  transform-box: fill-box;
  transform-origin: center;
}

.sky-moon-halo {
  transform-box: fill-box;
  transform-origin: center;
}

.sky-sparkle path {
  fill: #f0d69d;
}

.sky-constellation__flare {
  fill: #f9e4b3;
}

.sky-constellation__star:not(.is-bright) path {
  fill: #f6dda7;
}

.sky-constellation__glints {
  opacity: 0;
}

.mode-full {
  .celestial-backdrop__breath {
    animation: sky-breathe 13s ease-in-out infinite alternate;
  }

  .sky-moon-phase {
    animation: sky-moon-wake 1.15s cubic-bezier(0.2, 0.68, 0.28, 1) both;
    animation-delay: calc(80ms + var(--phase-order) * 105ms);
  }

  .sky-moon-halo {
    animation: sky-halo-breathe 6.8s ease-in-out infinite;
  }

  .sky-arc-body {
    animation: sky-body-glow 7s ease-in-out infinite alternate;
    animation-delay: calc(var(--body-order, 0) * 1.4s);
  }

  .sky-arc-mote {
    transform-box: view-box;
    transform-origin: -155px 450px;
    animation: sky-mote-travel 36s ease-in-out infinite alternate;
  }

  .sky-constellation__star.is-bright .sky-constellation__flare {
    transform-box: fill-box;
    transform-origin: center;
    animation: sky-star-breathe 4.8s ease-in-out infinite alternate;
    animation-delay: calc(var(--star-order) * -370ms);
  }

  .sky-constellation__glints {
    opacity: 1;
    animation: sky-glint-window 12s ease-in-out infinite;
  }

  .sky-constellation__glints path {
    animation: sky-thread-run 9s linear infinite;
    animation-delay: calc(var(--thread-order) * -1.3s);
  }

  .sky-horizon__dust {
    animation: sky-dust-drift 26s ease-in-out infinite alternate;
  }

  .sky-horizon__star {
    animation: sky-star-beacon 6s ease-in-out infinite alternate;
  }

  .sky-horizon__orbits {
    animation: sky-orbits-sway 17s ease-in-out infinite alternate;
  }

  .sky-sparkle {
    animation: sky-twinkle 4.6s ease-in-out infinite alternate;
    animation-delay: var(--twinkle-delay, 0s);
  }
}

.mode-reduced {
  .sky-moon-halo {
    animation: sky-halo-breathe 8s ease-in-out infinite alternate;
  }

  .sky-horizon__star {
    animation: sky-soft-light 7s ease-in-out infinite alternate;
  }

  .sky-arc-body,
  .sky-constellation__star.is-bright {
    animation: sky-soft-light 8s ease-in-out infinite alternate;
  }
}

.mode-off {
  .celestial-backdrop__breath {
    opacity: 0.74;
  }
}

@keyframes sky-breathe {
  from {
    opacity: 0.58;
    transform: translate(-50%, -50%) scale(0.95);
  }
  to {
    opacity: 0.9;
    transform: translate(-50%, -50%) scale(1.05);
  }
}

@keyframes sky-moon-wake {
  0% {
    opacity: 0.16;
    transform: scale(0.72);
  }
  58% {
    opacity: 1;
    transform: scale(1.12);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes sky-halo-breathe {
  0%,
  100% {
    opacity: 0.48;
    transform: scale(0.88);
  }
  50% {
    opacity: 1;
    transform: scale(1.12);
  }
}

@keyframes sky-body-glow {
  from {
    opacity: 0.68;
  }
  to {
    opacity: 1;
  }
}

@keyframes sky-mote-travel {
  from {
    transform: rotate(-57deg);
  }
  to {
    transform: rotate(48deg);
  }
}

@keyframes sky-star-breathe {
  from {
    opacity: 0.56;
    transform: scale(0.77) rotate(0deg);
  }
  to {
    opacity: 1;
    transform: scale(1.12) rotate(12deg);
  }
}

@keyframes sky-glint-window {
  0%,
  100% {
    opacity: 0.12;
  }
  10%,
  72% {
    opacity: 0.72;
  }
  42% {
    opacity: 1;
  }
}

@keyframes sky-thread-run {
  from {
    stroke-dashoffset: 108;
  }
  to {
    stroke-dashoffset: -2;
  }
}

@keyframes sky-dust-drift {
  from {
    transform: translate(-9px, 3px);
    opacity: 0.72;
  }
  to {
    transform: translate(12px, -3px);
    opacity: 1;
  }
}

@keyframes sky-star-beacon {
  from {
    opacity: 0.72;
  }
  to {
    opacity: 1;
  }
}

@keyframes sky-orbits-sway {
  from {
    opacity: 0.58;
    transform: translateX(-3px);
  }
  to {
    opacity: 1;
    transform: translateX(4px);
  }
}

@keyframes sky-twinkle {
  from {
    opacity: 0.35;
  }
  to {
    opacity: 1;
  }
}

@keyframes sky-soft-light {
  from {
    opacity: 0.76;
  }
  to {
    opacity: 1;
  }
}

// 1024–1399 的文字栏更靠近屏幕左沿：把星盘再收向边缘，刻度不穿过正文。
@media (min-width: 1024px) and (max-width: 1399px) and (orientation: landscape) {
  .sky-layer--arc {
    left: -16px;
    width: clamp(160px, 15.5vw, 217px);
  }
}

/* 竖屏与手机只留紧凑的上下星图；左右图案让位给单列内容。 */
@media (max-width: 1023px), (orientation: portrait) {
  .sky-layer--arc,
  .sky-layer--constellation {
    display: none;
  }

  .sky-layer--moons {
    top: max(10px, env(safe-area-inset-top, 0px));
    width: clamp(260px, 62vw, 400px);
  }

  .sky-layer--horizon {
    height: clamp(130px, 20vh, 190px);
  }

  .celestial-backdrop__breath {
    top: 39%;
    left: 70%;
    width: 118vw;
    opacity: 0.62;
  }
}

@media (max-width: 599px) {
  .sky-layer--moons {
    top: max(8px, env(safe-area-inset-top, 0px));
    width: 270px;
  }

  .sky-layer--horizon {
    height: 142px;
  }
}

// 极短的小屏容不下独立的装饰留白：底部星芒让位给正文，顶部月相仍保留。
@media (max-width: 379px) and (max-height: 639px) {
  .sky-layer--horizon {
    display: none;
  }
}

// 竖屏平板上半屏给文字与牌阵，下半屏由两翼星图和地平星芒接住，避免底部失重。
@media (orientation: portrait) and (min-width: 600px) {
  .sky-layer--arc,
  .sky-layer--constellation {
    display: block;
  }

  .sky-layer--arc {
    top: 600px;
    bottom: auto;
    left: -8px;
    width: clamp(270px, 44vw, 350px);
    opacity: 0.84;
    transform: none;
  }

  .sky-layer--constellation {
    top: 590px;
    right: -18px;
    width: clamp(340px, 58vw, 450px);
    opacity: 0.78;
  }

  .sky-layer--horizon {
    height: clamp(194px, 23vh, 250px);
  }
}
</style>
