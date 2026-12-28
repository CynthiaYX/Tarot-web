<script setup lang="ts">
import { computed } from 'vue'
import type { AdminTrendPoint } from '../analytics-model'

const props = defineProps<{
  points: readonly AdminTrendPoint[]
}>()

const WIDTH = 820
const HEIGHT = 280
const MARGIN = { top: 18, right: 22, bottom: 36, left: 46 }
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom
const COUNT_FORMAT = new Intl.NumberFormat('zh-CN')

const series = [
  { key: 'visits', label: '访问开始', color: '#d8b36a' },
  { key: 'completed', label: '完成牌局', color: '#82c7a5' },
  { key: 'aiShown', label: 'AI 解读展示', color: '#aa9bea' },
] as const

const maxValue = computed(() => {
  let max = 1
  for (const point of props.points) {
    max = Math.max(max, point.visits, point.completed, point.aiShown)
  }
  return max
})

const tickStep = computed(() => {
  const rough = maxValue.value / 4
  const magnitude = 10 ** Math.floor(Math.log10(rough || 1))
  return Math.max(1, Math.ceil(rough / magnitude) * magnitude)
})

const niceMax = computed(() => tickStep.value * 4)

const ticks = computed(() =>
  [0, 1, 2, 3, 4].map((index) => ({
    value: tickStep.value * index,
    y: MARGIN.top + PLOT_HEIGHT - (index / 4) * PLOT_HEIGHT,
  })),
)

function xAt(index: number): number {
  if (props.points.length <= 1) return MARGIN.left + PLOT_WIDTH / 2
  return MARGIN.left + (index / (props.points.length - 1)) * PLOT_WIDTH
}

function yAt(value: number): number {
  return MARGIN.top + PLOT_HEIGHT - (value / niceMax.value) * PLOT_HEIGHT
}

const plottedSeries = computed(() =>
  series.map((item) => ({
    ...item,
    points: props.points.map((point, index) => ({
      x: xAt(index),
      y: yAt(point[item.key]),
      value: point[item.key],
      day: point.day,
    })),
  })),
)

const dateLabels = computed(() => {
  const count = props.points.length
  if (count === 0) return []
  const labelCount = Math.min(count, 7)
  const indices = new Set<number>()
  for (let tick = 0; tick < labelCount; tick += 1) {
    indices.add(labelCount === 1 ? 0 : Math.round((tick * (count - 1)) / (labelCount - 1)))
  }
  return [...indices].map((index) => ({
    x: xAt(index),
    text: (props.points[index]?.day ?? '').slice(5),
  }))
})

const latestDay = computed(() => props.points[props.points.length - 1]?.day ?? '')
const firstDay = computed(() => props.points[0]?.day ?? '')
</script>

<template>
  <div class="trend">
    <div
      class="trend__legend"
      aria-hidden="true"
    >
      <span
        v-for="item in series"
        :key="item.key"
        class="trend__legend-item"
      >
        <i :style="{ background: item.color }" />{{ item.label }}
      </span>
    </div>
    <div class="trend__canvas">
      <svg
        :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
        role="img"
        :aria-label="`每日趋势折线图，${firstDay} 至 ${latestDay}，包含访问开始、完成牌局和 AI 解读展示`"
      >
        <g class="trend__grid">
          <template
            v-for="tick in ticks"
            :key="tick.value"
          >
            <line
              :x1="MARGIN.left"
              :x2="WIDTH - MARGIN.right"
              :y1="tick.y"
              :y2="tick.y"
            />
            <text
              :x="MARGIN.left - 10"
              :y="tick.y + 4"
              text-anchor="end"
            >{{ tick.value }}</text>
          </template>
        </g>
        <g class="trend__dates">
          <text
            v-for="label in dateLabels"
            :key="label.text"
            :x="label.x"
            :y="HEIGHT - 10"
            text-anchor="middle"
          >{{ label.text }}</text>
        </g>
        <g
          v-for="item in plottedSeries"
          :key="item.key"
        >
          <polyline
            v-if="item.points.length > 1"
            :points="item.points.map((point) => `${point.x},${point.y}`).join(' ')"
            fill="none"
            :stroke="item.color"
            stroke-width="2.5"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
          <circle
            v-for="point in item.points"
            :key="point.day"
            :cx="point.x"
            :cy="point.y"
            :r="item.points.length > 60 ? 2 : 3.5"
            :fill="item.color"
            class="trend__dot"
          >
            <title>{{ point.day }} · {{ item.label }}：{{ point.value }} 次</title>
          </circle>
        </g>
      </svg>
    </div>
    <details class="trend__details">
      <summary>查看每日数值明细</summary>
      <div class="trend__table-wrap">
        <table>
          <caption class="sr-only">每日访问、完成牌局和 AI 解读展示次数</caption>
          <thead>
            <tr>
              <th scope="col">日期</th>
              <th scope="col">访问开始</th>
              <th scope="col">完成牌局</th>
              <th scope="col">AI 解读展示</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="point in points"
              :key="point.day"
            >
              <th scope="row">{{ point.day }}</th>
              <td>{{ COUNT_FORMAT.format(point.visits) }}</td>
              <td>{{ COUNT_FORMAT.format(point.completed) }}</td>
              <td>{{ COUNT_FORMAT.format(point.aiShown) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
  </div>
</template>

<style scoped>
.trend {
  display: grid;
  gap: 0.75rem;
}

.trend__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1.25rem;
  color: var(--color-text-muted);
  font-size: 0.875rem;
}

.trend__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}

.trend__legend-item i {
  width: 0.65rem;
  height: 0.65rem;
  border-radius: 50%;
}

.trend__canvas {
  overflow-x: auto;
  min-width: 0;
}

.trend svg {
  display: block;
  width: 100%;
  min-width: 540px;
  height: auto;
}

.trend__grid line {
  stroke: rgba(255, 255, 255, 0.1);
  stroke-dasharray: 3 5;
}

.trend__grid text,
.trend__dates text {
  fill: var(--color-text-muted);
  font-size: 12px;
}

.trend__dot {
  cursor: default;
  transition: r 120ms ease;
}

.trend__dot:hover {
  r: 5.5;
}

.trend__details {
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  padding-top: 0.65rem;
}

.trend__details summary {
  cursor: pointer;
  color: var(--color-accent);
  font-size: 0.875rem;
  width: fit-content;
}

.trend__table-wrap {
  max-height: 15rem;
  margin-top: 0.65rem;
  overflow: auto;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 0.55rem;
}

.trend__table-wrap table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
}

.trend__table-wrap th,
.trend__table-wrap td {
  padding: 0.45rem 0.7rem;
  text-align: right;
  white-space: nowrap;
}

.trend__table-wrap th:first-child {
  text-align: left;
}

.trend__table-wrap thead th {
  position: sticky;
  top: 0;
  background: #251a32;
  color: var(--color-text-muted);
  font-weight: 600;
}

.trend__table-wrap tbody tr + tr {
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.trend__table-wrap tbody th {
  font-weight: 500;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .trend__dot {
    transition: none;
  }
}
</style>
