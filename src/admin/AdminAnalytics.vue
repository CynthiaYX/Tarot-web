<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ADMIN_ANALYTICS_PATH,
  adminDayBefore,
  isAdminDay,
  type AdminAnalyticsResponse,
} from '@/shared/admin/analytics'
import {
  buildAnalyticsCsv,
  buildAnalyticsView,
  formatPercent,
  type AdminFunnelStep,
} from './analytics-model'
import ReturnBars from './components/ReturnBars.vue'
import TrendChart from './components/TrendChart.vue'

type PresetKey = 'today' | 'yesterday' | '7' | '30' | 'custom'

interface Range {
  readonly from: string
  readonly to: string
}

const PRESETS: ReadonlyArray<{ readonly key: Exclude<PresetKey, 'custom'>; readonly label: string }> = [
  { key: 'today', label: '今天' },
  { key: 'yesterday', label: '昨天' },
  { key: '7', label: '近 7 天' },
  { key: '30', label: '近 30 天' },
]

const COUNT_FORMAT = new Intl.NumberFormat('zh-CN')
const TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

function beijingToday(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function resolvePreset(key: Exclude<PresetKey, 'custom'>, todayDay: string): Range {
  if (key === 'today') return { from: todayDay, to: todayDay }
  if (key === 'yesterday') {
    const yesterday = adminDayBefore(todayDay, 1)
    return { from: yesterday, to: yesterday }
  }
  if (key === '7') return { from: adminDayBefore(todayDay, 6), to: todayDay }
  return { from: adminDayBefore(todayDay, 29), to: todayDay }
}

const today = ref(beijingToday())
const preset = ref<PresetKey>('7')
const initialRange = resolvePreset('7', today.value)
const from = ref(initialRange.from)
const to = ref(initialRange.to)
const draftFrom = ref(initialRange.from)
const draftTo = ref(initialRange.to)

const data = ref<AdminAnalyticsResponse | null>(null)
const loading = ref(false)
const error = ref('')
const loadedAt = ref<Date | null>(null)
let controller: AbortController | null = null
let requestSequence = 0

const view = computed(() => (data.value === null ? null : buildAnalyticsView(data.value)))
const csvReady = computed(() => data.value?.current.hasData === true)

const rangeLabel = computed(() => {
  if (data.value === null) return ''
  const { from: start, to: end, days } = data.value.window
  if (start === end) return `${start}（共 1 天）`
  return `${start} 至 ${end}（共 ${days.length} 天）`
})

const isTodayIncluded = computed(
  () => data.value !== null && data.value.window.to === data.value.today,
)

const loadedAtLabel = computed(() =>
  loadedAt.value === null ? '' : TIME_FORMAT.format(loadedAt.value),
)

const maxReasonCount = computed(() => {
  if (view.value === null) return 1
  return Math.max(1, ...view.value.feedback.reasons.map((reason) => reason.count))
})

function formatCount(value: number | null): string {
  return value === null ? '—' : COUNT_FORMAT.format(value)
}

function funnelWidth(rate: number | null): string {
  if (rate === null || rate <= 0) return '0%'
  return `${Math.max(2, Math.min(100, rate * 100))}%`
}

function funnelLabel(step: AdminFunnelStep): string {
  return step.count === null ? '—' : `${formatCount(step.count)} 次`
}

function ratingWidth(share: number | null): string {
  if (share === null || share <= 0) return '0%'
  return `${share * 100}%`
}

function reasonWidth(count: number): string {
  return `${Math.max(4, (count / maxReasonCount.value) * 100)}%`
}

function isAnalyticsResponse(value: unknown): value is AdminAnalyticsResponse {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  const current = candidate.current as Record<string, unknown> | undefined
  const previous = candidate.previous as Record<string, unknown> | undefined
  const windowInfo = candidate.window as Record<string, unknown> | undefined
  const retention = candidate.retention as Record<string, unknown> | undefined
  return (
    candidate.version === 1 &&
    typeof candidate.generatedAt === 'string' &&
    typeof candidate.today === 'string' &&
    typeof retention?.oldestDay === 'string' &&
    typeof retention?.days === 'number' &&
    typeof windowInfo?.from === 'string' &&
    typeof windowInfo?.to === 'string' &&
    Array.isArray(windowInfo?.days) &&
    typeof current === 'object' &&
    current !== null &&
    Array.isArray(current.metrics) &&
    Array.isArray(current.feedback) &&
    typeof previous === 'object' &&
    previous !== null &&
    Array.isArray(previous.data === null ? [] : (previous.data as { metrics?: unknown }).metrics) &&
    typeof previous.comparable === 'boolean'
  )
}

async function responseErrorMessage(response: Response): Promise<string> {
  if (response.status === 401 || response.status === 403) {
    return '管理员身份未通过验证或没有访问权限，请刷新页面重新登录。'
  }
  if (response.status === 400) {
    return '日期范围无效或超出可查询的 90 天保留窗口，请调整后重试。'
  }
  if (response.status === 404) {
    return '管理接口不存在，请确认已部署最新版本。'
  }
  if (response.status === 503) {
    return '看板暂时不可用：管理员访问配置或数据库尚未就绪，请联系站点管理员。'
  }
  return `数据查询失败（HTTP ${response.status}），请稍后重试。`
}

async function loadRange(rangeFrom: string, rangeTo: string): Promise<void> {
  if (!isAdminDay(rangeFrom) || !isAdminDay(rangeTo)) {
    error.value = '请选择有效的开始日期和结束日期。'
    return
  }
  if (rangeFrom > rangeTo) {
    error.value = '开始日期不能晚于结束日期。'
    return
  }

  controller?.abort()
  const localSequence = ++requestSequence
  const localController = new AbortController()
  controller = localController

  from.value = rangeFrom
  to.value = rangeTo
  loading.value = true
  error.value = ''
  data.value = null

  try {
    const query = new URLSearchParams({ from: rangeFrom, to: rangeTo })
    const response = await fetch(`${ADMIN_ANALYTICS_PATH}?${query.toString()}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: localController.signal,
    })
    if (localSequence !== requestSequence) return
    if (!response.ok) {
      error.value = await responseErrorMessage(response)
      return
    }
    const parsed: unknown = await response.json()
    if (localSequence !== requestSequence) return
    if (!isAnalyticsResponse(parsed)) {
      error.value = '看板数据格式异常，请刷新页面重新登录后重试。'
      return
    }
    data.value = parsed
    loadedAt.value = new Date()
  } catch (caught) {
    if (localSequence !== requestSequence) return
    if (caught instanceof DOMException && caught.name === 'AbortError') return
    error.value = '网络请求失败，请检查网络连接后重试。'
  } finally {
    if (localSequence === requestSequence) {
      loading.value = false
      if (controller === localController) controller = null
    }
  }
}

function selectPreset(key: PresetKey): void {
  today.value = beijingToday()
  if (key === 'custom') {
    preset.value = 'custom'
    draftFrom.value = from.value
    draftTo.value = to.value
    return
  }
  preset.value = key
  const range = resolvePreset(key, today.value)
  draftFrom.value = range.from
  draftTo.value = range.to
  void loadRange(range.from, range.to)
}

function applyCustom(): void {
  preset.value = 'custom'
  void loadRange(draftFrom.value, draftTo.value)
}

function refresh(): void {
  today.value = beijingToday()
  void loadRange(from.value, to.value)
}

function exportCsv(): void {
  if (data.value === null || !data.value.current.hasData) return
  const csv = buildAnalyticsCsv(data.value)
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = `tarot-analytics-${data.value.window.from}_${data.value.window.to}.csv`
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(href), 0)
}

onMounted(() => {
  void loadRange(from.value, to.value)
})

onBeforeUnmount(() => {
  requestSequence += 1
  controller?.abort()
})
</script>

<template>
  <div class="admin-page">
    <div class="admin-shell">
      <header class="admin-hero">
        <div class="admin-hero__brand">
          <span
            class="admin-hero__mark"
            aria-hidden="true"
          >✦</span>
          <div>
            <p class="eyebrow">TAROT · PRIVATE ANALYTICS</p>
            <h1>运营看板</h1>
          </div>
        </div>
        <p class="admin-hero__sub">
          查看匿名使用趋势、转化与 AI 解读反馈。这里只展示按日汇总的统计，不包含问题、牌面或解读正文。
        </p>
        <span class="privacy-chip">
          <span
            class="privacy-chip__dot"
            aria-hidden="true"
          />
          仅管理员可见
        </span>
      </header>

      <section
        class="controls panel"
        aria-label="看板筛选"
      >
        <div class="controls__row">
          <div
            class="presets"
            role="group"
            aria-label="快捷时间范围"
          >
            <button
              v-for="item in PRESETS"
              :key="item.key"
              type="button"
              class="preset"
              :class="{ 'preset--active': preset === item.key }"
              :aria-pressed="preset === item.key"
              @click="selectPreset(item.key)"
            >
              {{ item.label }}
            </button>
            <button
              type="button"
              class="preset"
              :class="{ 'preset--active': preset === 'custom' }"
              :aria-pressed="preset === 'custom'"
              @click="selectPreset('custom')"
            >
              自定义日期
            </button>
          </div>
          <div class="controls__actions">
            <button
              type="button"
              class="btn btn--ghost"
              :disabled="loading"
              @click="refresh"
            >
              刷新
            </button>
            <button
              type="button"
              class="btn btn--primary"
              :disabled="!csvReady || loading"
              @click="exportCsv"
            >
              导出 CSV
            </button>
          </div>
        </div>

        <div
          v-if="preset === 'custom'"
          class="custom-range"
        >
          <label class="date-field">
            <span>开始日期</span>
            <input
              v-model="draftFrom"
              type="date"
              :max="today"
            >
          </label>
          <span
            class="custom-range__to"
            aria-hidden="true"
          >至</span>
          <label class="date-field">
            <span>结束日期</span>
            <input
              v-model="draftTo"
              type="date"
              :max="today"
            >
          </label>
          <button
            type="button"
            class="btn btn--accent"
            @click="applyCustom"
          >
            应用日期
          </button>
        </div>

        <div class="controls__meta">
          <span>北京时间（UTC+8）</span>
          <span
            v-if="rangeLabel"
            class="controls__range"
          >{{ rangeLabel }}</span>
          <span v-if="loadedAtLabel">最后刷新 {{ loadedAtLabel }}</span>
          <span
            v-if="isTodayIncluded"
            class="tag tag--warn"
          >今日尚未结束</span>
        </div>
      </section>

      <div
        v-if="error"
        class="notice notice--error"
        role="alert"
      >
        <span>{{ error }}</span>
        <button
          type="button"
          class="btn btn--ghost btn--small"
          @click="refresh"
        >
          重试
        </button>
      </div>

      <main
        id="analytics-content"
        class="admin-content"
        :aria-busy="loading"
      >
        <div
          v-if="loading"
          class="loading panel"
          role="status"
          aria-live="polite"
        >
          <span
            class="spinner"
            aria-hidden="true"
          />
          正在加载看板数据…
        </div>

        <div
          v-else-if="!data || !view"
          class="empty panel"
        >
          <h2>暂时没有可显示的数据</h2>
          <p>请调整时间范围，或点击「刷新」重试。</p>
        </div>

        <template v-else>
          <section
            class="summary-grid"
            aria-label="核心指标"
          >
            <article
              v-for="card in view.summaries"
              :key="card.key"
              class="summary-card panel"
            >
              <div class="summary-card__head">
                <span>{{ card.label }}</span>
              </div>
              <div class="summary-card__value">
                {{ card.value }}<small v-if="card.unit">{{ card.unit }}</small>
              </div>
              <div
                class="summary-card__delta"
                :class="`delta--${card.delta.tone}`"
              >
                <span>较上期</span>
                <strong>{{ card.delta.label }}</strong>
              </div>
              <p class="summary-card__note">{{ card.note }}</p>
            </article>
          </section>

          <div
            v-if="!view.hasAnyData"
            class="notice notice--info"
          >
            所选时段尚未收到统计数据或评价。下方保留零值与空态，避免把「未收到数据」误解为零使用。
          </div>

          <section class="panel panel--wide">
            <header class="panel__header">
              <div>
                <p class="eyebrow">趋势</p>
                <h2>每日使用趋势</h2>
              </div>
              <span class="panel__hint">按北京时间自然日</span>
            </header>
            <TrendChart
              v-if="view.trend.length"
              :points="view.trend"
            />
            <div
              v-else
              class="empty-inline"
            >
              所选时段尚未收到统计事件。
            </div>
          </section>

          <div class="grid grid--two">
            <section class="panel">
              <header class="panel__header">
                <div>
                  <p class="eyebrow">转化</p>
                  <h2>访问漏斗</h2>
                </div>
              </header>
              <p class="panel__desc">
                按访问开始日归组，展示一次访问内确认并完成新牌局的转化。
              </p>
              <ol class="funnel">
                <li
                  v-for="step in view.visitFunnel"
                  :key="step.key"
                  class="funnel__step"
                >
                  <div class="funnel__head">
                    <span>{{ step.label }}</span>
                    <strong>{{ funnelLabel(step) }}</strong>
                  </div>
                  <div
                    class="funnel__track"
                    aria-hidden="true"
                  >
                    <span
                      class="funnel__bar"
                      :style="{ width: funnelWidth(step.rate) }"
                    />
                  </div>
                  <div class="funnel__meta">占访问开始 {{ formatPercent(step.rate) }}</div>
                </li>
              </ol>
            </section>

            <section class="panel">
              <header class="panel__header">
                <div>
                  <p class="eyebrow">牌局与 AI</p>
                  <h2>牌局流程</h2>
                </div>
              </header>
              <p class="panel__desc">
                按新牌局确认日归组。AI 展示与技术失败可能发生在同一局，不视为互补结果。
              </p>
              <ol class="funnel funnel--compact">
                <li
                  v-for="step in view.sessionFunnel"
                  :key="step.key"
                  class="funnel__step"
                >
                  <div class="funnel__head">
                    <span>{{ step.label }}</span>
                    <strong>{{ funnelLabel(step) }}</strong>
                  </div>
                  <div
                    class="funnel__track"
                    aria-hidden="true"
                  >
                    <span
                      class="funnel__bar funnel__bar--sage"
                      :style="{ width: funnelWidth(step.rate) }"
                    />
                  </div>
                  <div class="funnel__meta">占确认问题 {{ formatPercent(step.rate) }}</div>
                </li>
              </ol>
              <div class="mini-grid">
                <div class="mini-stat">
                  <span>AI 选择率</span>
                  <strong>{{ formatPercent(view.ai.selectionRate) }}</strong>
                  <small>选择 AI 解读 ÷ 完成牌局</small>
                </div>
                <div class="mini-stat">
                  <span>AI 展示成功</span>
                  <strong>{{ formatCount(view.ai.shown) }}</strong>
                  <small>仅完整显示的正文</small>
                </div>
                <div class="mini-stat">
                  <span>AI 技术失败</span>
                  <strong>{{ formatCount(view.ai.failed) }}</strong>
                  <small>不含安全阻断与主动中断</small>
                </div>
              </div>
            </section>
          </div>

          <div class="grid grid--two">
            <section class="panel">
              <header class="panel__header">
                <div>
                  <p class="eyebrow">反馈</p>
                  <h2>AI 解读满意度</h2>
                </div>
              </header>
              <div
                v-if="view.feedback.hasData"
                class="rating-block"
              >
                <div class="rating-head">
                  <div>
                    <span>有帮助占比</span>
                    <strong>{{ formatPercent(view.feedback.helpfulRate) }}</strong>
                  </div>
                  <span class="rating-sample">评价样本 {{ formatCount(view.feedback.total) }} 条</span>
                </div>
                <div
                  class="rating-stack"
                  aria-hidden="true"
                >
                  <span
                    v-for="item in view.feedback.ratings"
                    :key="item.key"
                    class="rating-stack__part"
                    :class="`rating-stack__part--${item.key}`"
                    :style="{ width: ratingWidth(item.share) }"
                  />
                </div>
                <ul class="rating-list">
                  <li
                    v-for="item in view.feedback.ratings"
                    :key="item.key"
                  >
                    <span class="rating-list__label">
                      <i
                        :class="`rating-dot--${item.key}`"
                        aria-hidden="true"
                      />{{ item.label }}
                    </span>
                    <span class="rating-list__num">
                      {{ formatCount(item.count) }}
                      <small>{{ formatPercent(item.share) }}</small>
                    </span>
                  </li>
                </ul>
              </div>
              <div
                v-else
                class="empty-inline"
              >
                所选时段暂无评价样本。
              </div>
              <p class="panel__footnote">
                评价与统计同意相互独立；有帮助占比 = 有帮助 ÷ 评价总数。
              </p>
            </section>

            <section class="panel">
              <header class="panel__header">
                <div>
                  <p class="eyebrow">反馈</p>
                  <h2>评价原因排行</h2>
                </div>
              </header>
              <ul
                v-if="view.feedback.reasons.length"
                class="reason-list"
              >
                <li
                  v-for="reason in view.feedback.reasons"
                  :key="reason.code"
                >
                  <div class="reason__head">
                    <span>{{ reason.label }}</span>
                    <strong>{{ formatCount(reason.count) }}</strong>
                  </div>
                  <div
                    class="reason__track"
                    aria-hidden="true"
                  >
                    <span :style="{ width: reasonWidth(reason.count) }" />
                  </div>
                </li>
              </ul>
              <div
                v-else
                class="empty-inline"
              >
                暂无评价原因标签，用户可能跳过了原因选择。
              </div>
              <p class="panel__footnote">
                多选原因按标签次数统计；「其他」不区分正向与负向。
              </p>
            </section>
          </div>

          <section class="panel panel--wide">
            <header class="panel__header">
              <div>
                <p class="eyebrow">回访与重复使用</p>
                <h2>首次完成后回访分布</h2>
              </div>
              <span class="panel__hint">按首次完成日归组 · D+1 至 D+30</span>
            </header>
            <div class="return-summary">
              <div class="mini-stat">
                <span>首次完成牌局</span>
                <strong>{{ formatCount(view.returns.firstCompleted) }}</strong>
                <small>首次完成事件</small>
              </div>
              <div class="mini-stat">
                <span>首次回访</span>
                <strong>{{ formatCount(view.returns.returnVisit) }}</strong>
                <small>首次完成后再次访问</small>
              </div>
              <div class="mini-stat">
                <span>回访后完成新局</span>
                <strong>{{ formatCount(view.returns.returnCompleted) }}</strong>
                <small>首次完成后的新牌局</small>
              </div>
              <div class="mini-stat">
                <span>同日额外完成</span>
                <strong>{{ formatCount(view.returns.extraCompleted) }}</strong>
                <small>同一自然日第 2 次及以上</small>
              </div>
            </div>
            <ReturnBars
              v-if="view.returns.offsets.length"
              :offsets="view.returns.offsets"
            />
            <div
              v-else
              class="empty-inline"
            >
              所选时段尚未收到统计事件。
            </div>
            <p
              v-if="view.returns.incompleteObservation"
              class="panel__footnote"
            >
              提示：当前所选范围包含首次完成未满 30 天的日期，观察期尚未结束，后续回访仍可能补记。
            </p>
            <p class="panel__footnote">
              这里记录的是「首次回访后完成新局」，不是「回访后确认问题」；不推算精确留存率或独立访客人数。
            </p>
          </section>

          <section class="panel panel--wide">
            <header class="panel__header">
              <div>
                <p class="eyebrow">版本对比</p>
                <h2>评价表现对比</h2>
              </div>
            </header>
            <div
              v-if="view.versions.length"
              class="table-wrap"
            >
              <table class="version-table">
                <caption class="sr-only">按发布版本和提示词版本分组的评价分布</caption>
                <thead>
                  <tr>
                    <th scope="col">发布版本</th>
                    <th scope="col">提示词版本</th>
                    <th scope="col">评价数</th>
                    <th scope="col">有帮助</th>
                    <th scope="col">有一点帮助</th>
                    <th scope="col">没有帮助</th>
                    <th scope="col">有帮助占比</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="row in view.versions"
                    :key="`${row.releaseVersion}-${row.promptVersion}`"
                  >
                    <td>{{ row.releaseVersion }}</td>
                    <td>{{ row.promptVersion }}</td>
                    <td>{{ formatCount(row.total) }}</td>
                    <td>{{ formatCount(row.helpful) }}</td>
                    <td>{{ formatCount(row.partlyHelpful) }}</td>
                    <td>{{ formatCount(row.notHelpful) }}</td>
                    <td class="version-table__rate">{{ formatPercent(row.helpfulRate) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div
              v-else
              class="empty-inline"
            >
              暂无带版本信息的评价数据。
            </div>
            <p class="panel__footnote">
              仅对评价数据按发布版本与提示词版本分组；样本较少的版本不宜直接下结论。
            </p>
          </section>

          <section class="method-note">
            <h2>口径说明</h2>
            <ul>
              <li>统计仅覆盖明确允许匿名统计的访问；拒绝、撤回或未选择不会发送事件，因此不等同于全站真实访问量。</li>
              <li>次数为事件计数，不是独立访客人数；近 N 天含今天，环比对比紧邻等长上期，聚合数据保留最近 90 天。</li>
              <li>环比：次数显示相对变化，比例显示百分点变化；上期无数据或分母为零时显示「—」。</li>
              <li>「AI 解读展示成功」和「AI 技术失败」可能发生在同一局；安全阻断、主动中断、离线和本地存储故障不计入技术失败。</li>
            </ul>
          </section>
        </template>
      </main>

      <footer class="admin-footer">
        塔罗悄悄话 · 私有运营看板 · 只读聚合数据
      </footer>
    </div>
  </div>
</template>

<style scoped>
.admin-page {
  min-height: 100vh;
  background:
    radial-gradient(circle at 12% 0%, rgba(128, 89, 170, 0.24), transparent 32rem),
    radial-gradient(circle at 92% 8%, rgba(216, 179, 106, 0.09), transparent 25rem),
    var(--color-background);
  color: var(--color-text);
}

.admin-shell {
  width: min(100% - 2rem, 86rem);
  margin: 0 auto;
  padding: 2rem 0 2.5rem;
}

.admin-hero {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.65rem 1.5rem;
  align-items: start;
  padding: 0.5rem 0 1.5rem;
}

.admin-hero__brand {
  display: flex;
  align-items: center;
  gap: 0.9rem;
}

.admin-hero__mark {
  display: grid;
  place-items: center;
  width: 3.25rem;
  height: 3.25rem;
  flex: 0 0 auto;
  border: 1px solid rgba(216, 179, 106, 0.5);
  border-radius: 1rem;
  background: linear-gradient(145deg, rgba(216, 179, 106, 0.2), rgba(76, 51, 102, 0.3));
  color: var(--color-accent);
  font-size: 1.55rem;
  box-shadow: inset 0 0 1.2rem rgba(216, 179, 106, 0.12);
}

.eyebrow {
  margin: 0 0 0.25rem;
  color: var(--color-accent);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.admin-hero h1 {
  margin: 0;
  font-size: clamp(1.8rem, 3vw, 2.6rem);
  line-height: 1.2;
  letter-spacing: 0.02em;
}

.admin-hero__sub {
  grid-column: 1 / -1;
  max-width: 54rem;
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.95rem;
}

.privacy-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  justify-self: end;
  margin-top: 0.35rem;
  padding: 0.38rem 0.7rem;
  border: 1px solid rgba(130, 199, 165, 0.35);
  border-radius: 999px;
  background: rgba(130, 199, 165, 0.08);
  color: #b6e3cf;
  font-size: 0.8rem;
  white-space: nowrap;
}

.privacy-chip__dot {
  width: 0.42rem;
  height: 0.42rem;
  border-radius: 50%;
  background: #82c7a5;
}

.panel {
  min-width: 0;
  padding: 1.15rem;
  border: 1px solid rgba(148, 119, 177, 0.23);
  border-radius: 1rem;
  background: linear-gradient(150deg, rgba(40, 27, 56, 0.93), rgba(28, 19, 41, 0.95));
  box-shadow: 0 0.7rem 2rem rgba(0, 0, 0, 0.18);
}

.controls {
  display: grid;
  gap: 0.9rem;
  margin-bottom: 1rem;
}

.controls__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  padding: 0.25rem;
  border-radius: 0.75rem;
  background: rgba(10, 6, 15, 0.36);
}

.preset {
  min-height: 2.45rem;
  padding: 0.4rem 0.8rem;
  border: 1px solid transparent;
  border-radius: 0.55rem;
  background: transparent;
  color: var(--color-text-muted);
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
  touch-action: manipulation;
}

.preset:hover {
  color: var(--color-text);
  background: rgba(255, 255, 255, 0.05);
}

.preset--active {
  border-color: rgba(216, 179, 106, 0.45);
  background: rgba(216, 179, 106, 0.14);
  color: #ffe3a1;
  font-weight: 600;
}

.controls__actions {
  display: flex;
  gap: 0.5rem;
}

.btn {
  min-height: 2.5rem;
  padding: 0.45rem 0.9rem;
  border: 1px solid transparent;
  border-radius: 0.6rem;
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
  transition: background 130ms ease, border-color 130ms ease, opacity 130ms ease;
}

.btn:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.btn--primary {
  background: linear-gradient(135deg, #e3c17e, #c29a54);
  color: #24170c;
}

.btn--primary:hover:not(:disabled) {
  background: linear-gradient(135deg, #f0d398, #d5a964);
}

.btn--accent {
  border-color: rgba(216, 179, 106, 0.5);
  background: rgba(216, 179, 106, 0.12);
  color: #ffe3a1;
}

.btn--ghost {
  border-color: rgba(255, 255, 255, 0.15);
  background: rgba(255, 255, 255, 0.04);
  color: var(--color-text);
}

.btn--ghost:hover:not(:disabled) {
  border-color: rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.08);
}

.btn--small {
  min-height: 2.15rem;
  padding: 0.3rem 0.75rem;
}

.custom-range {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 0.65rem;
  padding: 0.75rem;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 0.75rem;
  background: rgba(10, 6, 15, 0.26);
}

.date-field {
  display: grid;
  gap: 0.3rem;
  color: var(--color-text-muted);
  font-size: 0.8rem;
}

.date-field input {
  min-height: 2.5rem;
  padding: 0.35rem 0.55rem;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 0.5rem;
  background: #1b1228;
  color: var(--color-text);
  font: inherit;
  color-scheme: dark;
}

.custom-range__to {
  padding-bottom: 0.6rem;
  color: var(--color-text-muted);
  font-size: 0.85rem;
}

.controls__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem 0.9rem;
  color: var(--color-text-muted);
  font-size: 0.8rem;
}

.controls__range {
  color: var(--color-text);
  font-weight: 600;
}

.tag {
  display: inline-flex;
  align-items: center;
  padding: 0.18rem 0.55rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
}

.tag--warn {
  border: 1px solid rgba(216, 179, 106, 0.35);
  background: rgba(216, 179, 106, 0.1);
  color: #f0d398;
}

.notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
  padding: 0.8rem 1rem;
  border-radius: 0.75rem;
  font-size: 0.9rem;
}

.notice--error {
  border: 1px solid rgba(239, 137, 137, 0.35);
  background: rgba(160, 54, 66, 0.18);
  color: #ffd1d1;
}

.notice--info {
  border: 1px solid rgba(216, 179, 106, 0.25);
  background: rgba(216, 179, 106, 0.08);
  color: #f0d9ab;
}

.admin-content {
  display: grid;
  gap: 1rem;
}

.admin-content[aria-busy='true'] {
  opacity: 0.98;
}

.loading,
.empty {
  display: grid;
  place-items: center;
  gap: 0.75rem;
  min-height: 15rem;
  text-align: center;
  color: var(--color-text-muted);
}

.empty h2 {
  margin: 0;
  color: var(--color-text);
  font-size: 1.2rem;
}

.empty p {
  margin: 0;
}

.spinner {
  width: 1.6rem;
  height: 1.6rem;
  border: 2px solid rgba(255, 255, 255, 0.16);
  border-top-color: var(--color-accent);
  border-radius: 50%;
  animation: admin-spin 800ms linear infinite;
}

@keyframes admin-spin {
  to {
    transform: rotate(360deg);
  }
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1rem;
}

.summary-card {
  display: grid;
  gap: 0.5rem;
  padding: 1.1rem 1.15rem;
  background:
    linear-gradient(150deg, rgba(49, 33, 68, 0.96), rgba(28, 19, 41, 0.96));
}

.summary-card__head {
  color: var(--color-text-muted);
  font-size: 0.85rem;
  font-weight: 500;
}

.summary-card__value {
  display: flex;
  align-items: baseline;
  gap: 0.3rem;
  font-size: clamp(1.75rem, 2.8vw, 2.35rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.summary-card__value small {
  color: var(--color-text-muted);
  font-size: 0.8rem;
  font-weight: 500;
}

.summary-card__delta {
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
  font-size: 0.8rem;
  color: var(--color-text-muted);
}

.summary-card__delta strong {
  font-size: 0.88rem;
  font-variant-numeric: tabular-nums;
}

.delta--up strong {
  color: #95dabd;
}

.delta--down strong {
  color: #ffabab;
}

.delta--flat strong {
  color: var(--color-text);
}

.delta--unavailable strong {
  color: var(--color-text-muted);
}

.summary-card__note {
  margin: 0;
  color: #a99ab8;
  font-size: 0.76rem;
  line-height: 1.45;
}

.panel--wide {
  width: 100%;
}

.panel__header {
  display: flex;
  flex-wrap: wrap;
  align-items: start;
  justify-content: space-between;
  gap: 0.4rem 1rem;
  margin-bottom: 0.6rem;
}

.panel__header h2 {
  margin: 0;
  font-size: 1.12rem;
  line-height: 1.3;
}

.panel__hint {
  color: var(--color-text-muted);
  font-size: 0.78rem;
}

.panel__desc {
  margin: 0 0 1rem;
  color: var(--color-text-muted);
  font-size: 0.85rem;
  line-height: 1.55;
}

.panel__footnote {
  margin: 0.8rem 0 0;
  padding-top: 0.7rem;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  color: #a99ab8;
  font-size: 0.78rem;
  line-height: 1.55;
}

.grid {
  display: grid;
  gap: 1rem;
}

.grid--two {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.funnel {
  display: grid;
  gap: 0.85rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.funnel--compact {
  gap: 0.68rem;
}

.funnel__step {
  display: grid;
  gap: 0.3rem;
}

.funnel__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.88rem;
}

.funnel__head > span {
  color: var(--color-text-muted);
}

.funnel__head strong {
  font-variant-numeric: tabular-nums;
}

.funnel__track {
  height: 0.56rem;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
}

.funnel__bar {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #b98b44, #e9ca8a);
  transition: width 240ms ease;
}

.funnel__bar--sage {
  background: linear-gradient(90deg, #4f9d86, #98d9c1);
}

.funnel__meta {
  color: #a99ab8;
  font-size: 0.74rem;
  text-align: right;
}

.mini-grid,
.return-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.65rem;
}

.return-summary {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-bottom: 1.1rem;
}

.mini-stat {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
  padding: 0.7rem;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 0.65rem;
  background: rgba(10, 6, 15, 0.23);
}

.mini-stat span {
  color: var(--color-text-muted);
  font-size: 0.78rem;
}

.mini-stat strong {
  font-size: 1.15rem;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.mini-stat small {
  color: #9d8eae;
  font-size: 0.7rem;
  line-height: 1.35;
}

.mini-grid {
  margin-top: 1rem;
}

.rating-block {
  display: grid;
  gap: 0.9rem;
}

.rating-head {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 1rem;
}

.rating-head > div {
  display: grid;
  gap: 0.15rem;
}

.rating-head span {
  color: var(--color-text-muted);
  font-size: 0.82rem;
}

.rating-head strong {
  font-size: 2rem;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.rating-sample {
  padding-bottom: 0.25rem;
  white-space: nowrap;
}

.rating-stack {
  display: flex;
  height: 0.7rem;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
}

.rating-stack__part {
  display: block;
  height: 100%;
  transition: width 240ms ease;
}

.rating-stack__part--helpful,
.rating-dot--helpful {
  background: #82c7a5;
}

.rating-stack__part--partly_helpful,
.rating-dot--partly_helpful {
  background: #d8b36a;
}

.rating-stack__part--not_helpful,
.rating-dot--not_helpful {
  background: #df858b;
}

.rating-list {
  display: grid;
  gap: 0.45rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.rating-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  font-size: 0.86rem;
}

.rating-list__label {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--color-text-muted);
}

.rating-list__label i {
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 50%;
}

.rating-list__num {
  font-variant-numeric: tabular-nums;
}

.rating-list__num small {
  display: inline-block;
  min-width: 3.4rem;
  margin-left: 0.5rem;
  color: #a99ab8;
  text-align: right;
}

.reason-list {
  display: grid;
  gap: 0.65rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.reason__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 0.28rem;
  font-size: 0.84rem;
}

.reason__head span {
  color: var(--color-text-muted);
}

.reason__head strong {
  font-variant-numeric: tabular-nums;
}

.reason__track {
  height: 0.35rem;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
}

.reason__track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #9176ba, #cdb2ed);
}

.empty-inline {
  display: grid;
  place-items: center;
  min-height: 6.5rem;
  padding: 1rem;
  border: 1px dashed rgba(255, 255, 255, 0.1);
  border-radius: 0.7rem;
  color: var(--color-text-muted);
  font-size: 0.86rem;
  text-align: center;
}

.table-wrap {
  overflow-x: auto;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 0.75rem;
}

.version-table {
  width: 100%;
  min-width: 46rem;
  border-collapse: collapse;
  font-size: 0.86rem;
}

.version-table th,
.version-table td {
  padding: 0.65rem 0.8rem;
  text-align: right;
  white-space: nowrap;
}

.version-table th:first-child,
.version-table td:first-child,
.version-table th:nth-child(2),
.version-table td:nth-child(2) {
  text-align: left;
}

.version-table thead th {
  background: rgba(10, 6, 15, 0.32);
  color: var(--color-text-muted);
  font-size: 0.78rem;
  font-weight: 600;
}

.version-table tbody tr + tr {
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.version-table tbody td {
  font-variant-numeric: tabular-nums;
}

.version-table__rate {
  color: #ffe3a1;
  font-weight: 700;
}

.method-note {
  padding: 1.15rem 1.25rem;
  border: 1px dashed rgba(148, 119, 177, 0.28);
  border-radius: 1rem;
  background: rgba(19, 12, 28, 0.32);
}

.method-note h2 {
  margin: 0 0 0.6rem;
  font-size: 0.95rem;
}

.method-note ul {
  display: grid;
  gap: 0.4rem;
  margin: 0;
  padding-left: 1.15rem;
  color: #a99ab8;
  font-size: 0.8rem;
  line-height: 1.6;
}

.admin-footer {
  padding-top: 1.5rem;
  color: #847591;
  font-size: 0.76rem;
  text-align: center;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}

@media (max-width: 980px) {
  .summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .grid--two {
    grid-template-columns: minmax(0, 1fr);
  }

  .return-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .admin-shell {
    width: min(100% - 1.25rem, 86rem);
    padding-top: 1.1rem;
  }

  .admin-hero {
    grid-template-columns: minmax(0, 1fr);
    padding-bottom: 1rem;
  }

  .privacy-chip {
    justify-self: start;
    margin-top: 0;
  }

  .admin-hero__mark {
    width: 2.8rem;
    height: 2.8rem;
  }

  .panel {
    padding: 0.9rem;
    border-radius: 0.85rem;
  }

  .presets {
    width: 100%;
  }

  .preset {
    flex: 1 1 auto;
    padding-inline: 0.6rem;
  }

  .controls__actions {
    width: 100%;
  }

  .controls__actions .btn {
    flex: 1;
  }

  .summary-grid {
    gap: 0.7rem;
  }

  .summary-card {
    padding: 0.9rem;
  }

  .mini-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .return-summary {
    gap: 0.5rem;
  }

  .custom-range {
    align-items: stretch;
  }

  .custom-range__to {
    display: none;
  }

  .date-field {
    flex: 1 1 9rem;
  }

  .custom-range .btn {
    flex: 1 1 100%;
  }
}

@media (max-width: 420px) {
  .summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .return-summary {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none;
  }

  .btn,
  .funnel__bar,
  .rating-stack__part {
    transition: none;
  }
}
</style>
