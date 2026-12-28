<script setup lang="ts">
import { computed } from 'vue'
import type { AdminReturnOffset } from '../analytics-model'

const props = defineProps<{
  offsets: readonly AdminReturnOffset[]
}>()

const maxCount = computed(() => {
  let max = 1
  for (const item of props.offsets) {
    max = Math.max(max, item.visits, item.completed)
  }
  return max
})

function barHeight(value: number): string {
  if (value <= 0) return '0%'
  return `${Math.max(7, (value / maxCount.value) * 100)}%`
}

const strips = computed(() => [
  { key: 'visits', label: '首次回访', values: props.offsets.map((item) => item.visits) },
  { key: 'completed', label: '回访后完成新局', values: props.offsets.map((item) => item.completed) },
])
</script>

<template>
  <div class="returns">
    <div class="returns__chart">
      <div
        v-for="strip in strips"
        :key="strip.key"
        class="returns__row"
      >
        <div class="returns__label">{{ strip.label }}</div>
        <div
          class="returns__strip"
          role="img"
          :aria-label="`${strip.label}按首次完成后第 1 至 30 天分布`"
        >
          <div
            v-for="(value, index) in strip.values"
            :key="index"
            class="returns__column"
            :title="`D+${index + 1}：${value} 次`"
          >
            <span
              class="returns__bar"
              :class="`returns__bar--${strip.key}`"
              :style="{ height: barHeight(value) }"
            />
          </div>
        </div>
      </div>
      <div
        class="returns__axis"
        aria-hidden="true"
      >
        <span />
        <div class="returns__axis-labels">
          <span>D+1</span>
          <span>D+7</span>
          <span>D+14</span>
          <span>D+30</span>
        </div>
      </div>
    </div>
    <details class="returns__details">
      <summary>查看 D+1 至 D+30 明细</summary>
      <div class="returns__table-wrap">
        <table>
          <caption class="sr-only">首次回访和回访后完成新局按天偏移的计数</caption>
          <thead>
            <tr>
              <th scope="col">偏移</th>
              <th scope="col">首次回访</th>
              <th scope="col">回访后完成新局</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in offsets"
              :key="item.offset"
            >
              <th scope="row">D+{{ item.offset }}</th>
              <td>{{ item.visits }}</td>
              <td>{{ item.completed }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
  </div>
</template>

<style scoped>
.returns {
  display: grid;
  gap: 0.85rem;
}

.returns__chart {
  display: grid;
  gap: 0.65rem;
}

.returns__row,
.returns__axis {
  display: grid;
  grid-template-columns: 8.5rem minmax(0, 1fr);
  gap: 0.75rem;
  align-items: center;
}

.returns__label {
  color: var(--color-text-muted);
  font-size: 0.85rem;
}

.returns__strip {
  display: grid;
  grid-template-columns: repeat(30, minmax(3px, 1fr));
  gap: 3px;
  align-items: end;
  height: 7rem;
  padding: 0.35rem 0.25rem 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.18);
  background:
    repeating-linear-gradient(
      to top,
      transparent 0,
      transparent calc(25% - 1px),
      rgba(255, 255, 255, 0.055) calc(25% - 1px),
      rgba(255, 255, 255, 0.055) 25%
    );
}

.returns__column {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  height: 100%;
  min-width: 0;
}

.returns__bar {
  display: block;
  width: 100%;
  max-width: 1.1rem;
  min-height: 0;
  border-radius: 3px 3px 0 0;
  transition: height 200ms ease;
}

.returns__bar--visits {
  background: linear-gradient(to top, #b6893e, #e7c987);
}

.returns__bar--completed {
  background: linear-gradient(to top, #4f9d86, #a2dec8);
}

.returns__axis-labels {
  display: flex;
  justify-content: space-between;
  color: var(--color-text-muted);
  font-size: 0.75rem;
}

.returns__details {
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  padding-top: 0.65rem;
}

.returns__details summary {
  cursor: pointer;
  width: fit-content;
  color: var(--color-accent);
  font-size: 0.875rem;
}

.returns__table-wrap {
  max-height: 16rem;
  margin-top: 0.65rem;
  overflow: auto;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 0.55rem;
}

.returns__table-wrap table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
}

.returns__table-wrap th,
.returns__table-wrap td {
  padding: 0.45rem 0.7rem;
  text-align: right;
  white-space: nowrap;
}

.returns__table-wrap th:first-child {
  text-align: left;
}

.returns__table-wrap thead th {
  position: sticky;
  top: 0;
  background: #251a32;
  color: var(--color-text-muted);
  font-weight: 600;
}

.returns__table-wrap tbody tr + tr {
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.returns__table-wrap tbody th {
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

@media (max-width: 640px) {
  .returns__row,
  .returns__axis {
    grid-template-columns: 5.9rem minmax(0, 1fr);
    gap: 0.5rem;
  }

  .returns__strip {
    gap: 2px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .returns__bar {
    transition: none;
  }
}
</style>
