<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { useReadingStore } from '@/stores/reading'
import { useSiteLinks } from '@/site/links'
import {
  READING_PHASE_LABELS,
  READING_ROUTES,
  routeForContinue,
} from '@/features/reading/routes'
import { useAnimationMode } from '@/features/reading/use-animation-mode'
import RecoveryNotice from '@/components/ui/RecoveryNotice.vue'
import HomeOracleVisual from '@/components/home/HomeOracleVisual.vue'
import AiDisclosureNotice from '@/components/reading/AiDisclosureNotice.vue'
import ProductPrivacy from '@/components/product/ProductPrivacy.vue'
import { getProductRuntime } from '@/features/product/runtime'
import puckWhispersUrl from '@/assets/puck-whispers.png'
import {
  normalizeEnhancementConfig,
  readEnhancementConfigFromEnv,
  type EnhancementEntryConfig,
} from '@/features/reading/enhancement-config'
import { COPY } from '@/content/copy'
import { READING_AI_DISCLOSURE_VERSION } from '@/domain/tarot'

/**
 * 首页：牌局的唯一入口。
 *
 * 三处行为对应 00 §7 的入口约束：
 *
 *   - 「继续上次」按恢复出的阶段走 `routeForContinue`（question / reading / result）；
 *   - 有牌局时突出「继续上次 / 查看上次结果」，换个问题只进入空白草稿页；
 *   - 进入提问页和写草稿都不会清除旧牌局，只有用户提交并确认替换后才写入新局。
 */
const router = useRouter()
const links = useSiteLinks()
const readingStore = useReadingStore()
const productRuntime = getProductRuntime()
const props = defineProps<{
  /** 测试可注入公开的 AI 披露配置；默认读取 VITE_AI_* 构建变量。 */
  aiConfig?: EnhancementEntryConfig | null
}>()
const animationMode = useAnimationMode()

const appName = import.meta.env.VITE_APP_NAME || COPY.common.appName
const navigationMessage = ref<string | null>(null)
const busy = ref(false)
const ctaEngaged = ref(false)
// 问句与邀请各占一行；每行再按停顿分组，让窄屏只在短语之间换行。
const introPhrases =
  COPY.home.intro.match(/[^。？！]+[。？！]?/g)?.map((sentence) =>
    sentence.match(/[^，、；：]+[，、；：]?/g) ?? [sentence],
  ) ?? [[COPY.home.intro]]

const hasActiveSession = computed(() => readingStore.hasActiveSession)
const questionText = computed(() => readingStore.currentSession?.question.text ?? '')
const activePhaseLabel = computed(() => {
  const phase = readingStore.currentSession?.phase
  return phase ? READING_PHASE_LABELS[phase] : ''
})
const isCompleted = computed(() => readingStore.currentSession?.phase === 'completed')
const continueLabel = computed(() =>
  isCompleted.value ? COPY.home.viewResult : COPY.home.continue,
)
const startLabel = computed(() =>
  hasActiveSession.value ? COPY.home.newExploration : COPY.home.start,
)
const showRecoveryNote = computed(
  () =>
    readingStore.recoveryStatus === 'invalid-cleared' ||
    readingStore.recoveryStatus === 'version-outdated',
)
const unconsentedAiConfig = computed(() => {
  const config = props.aiConfig === undefined
    ? readEnhancementConfigFromEnv()
    : normalizeEnhancementConfig(props.aiConfig)
  const session = readingStore.currentSession
  if (
    !config ||
    session?.phase !== 'completed' ||
    session.aiDisclosureVersion === READING_AI_DISCLOSURE_VERSION
  ) {
    return null
  }
  return config
})

onMounted(() => {
  productRuntime.observeActivity()
})

function setCtaEngaged(engaged: boolean): void {
  ctaEngaged.value = engaged
}

async function goTo(route: RouteLocationRaw): Promise<boolean> {
  try {
    await router.push(route)
    return true
  } catch {
    return false
  }
}

async function onContinue(): Promise<void> {
  if (busy.value) return
  busy.value = true
  navigationMessage.value = null
  const opened = await goTo(routeForContinue(readingStore.currentSession))
  busy.value = false
  if (!opened) navigationMessage.value = COPY.home.navigationFailed
}

async function onStartNew(): Promise<void> {
  if (busy.value) return
  busy.value = true
  navigationMessage.value = null
  const destination = hasActiveSession.value
    ? { path: READING_ROUTES.question, query: { mode: 'new' } }
    : READING_ROUTES.question
  const opened = await goTo(destination)
  busy.value = false
  if (!opened) {
    navigationMessage.value = COPY.home.navigationFailed
  }
}
</script>

<template>
  <section class="home-page">
    <div
      class="home-view"
      :class="{
        'is-awake': ctaEngaged,
        'animation-still': animationMode !== 'full',
      }"
    >
      <div class="home-view__copy home-view__copy--lead">
        <div class="home-view__eyebrow-row">
          <p class="home-view__eyebrow">{{ COPY.home.eyebrow }}</p>
          <img
            class="home-view__puck"
            :src="puckWhispersUrl"
            width="240"
            height="188"
            alt=""
            aria-hidden="true"
            draggable="false"
            data-testid="home-puck"
          >
        </div>
        <h1 class="home-view__title">{{ appName }}</h1>
        <p class="home-view__subtitle">{{ COPY.home.subtitle }}</p>
      </div>
      <HomeOracleVisual
        class="home-view__oracle"
        :variant="hasActiveSession ? 'compact' : 'default'"
        :animation-mode="animationMode"
        :highlighted="ctaEngaged"
      />

      <div class="home-view__copy home-view__copy--body">
        <p class="home-view__intro">
          <span
            v-for="(sentence, sentenceIndex) in introPhrases"
            :key="sentenceIndex"
            class="home-view__intro-sentence"
          >
            <span
              v-for="(phrase, phraseIndex) in sentence"
              :key="phraseIndex"
              class="home-view__intro-phrase"
            >{{ phrase }}</span>
          </span>
        </p>
        <p class="home-view__flow">{{ COPY.home.flow }}</p>

        <RecoveryNotice
          :message="readingStore.recoveryMessage"
          :status="readingStore.recoveryStatus"
        />

        <article
          v-if="hasActiveSession"
          class="home-view__session"
          data-testid="home-session"
        >
          <p class="home-view__session-title">{{ COPY.home.sessionTitle }}</p>
          <p class="home-view__session-phase">{{ activePhaseLabel }}</p>
          <p class="home-view__session-question">{{ questionText }}</p>
          <button
            class="home-view__button home-view__button--primary"
            type="button"
            data-testid="home-continue"
            :disabled="busy"
            @pointerenter="ctaEngaged = true"
            @pointerleave="ctaEngaged = false"
            @focus="ctaEngaged = true"
            @blur="ctaEngaged = false"
            @click="onContinue"
          >
            {{ continueLabel }}
          </button>
        </article>

        <AiDisclosureNotice
          v-if="unconsentedAiConfig"
          :provider-name="unconsentedAiConfig.providerName"
          :provider-retention="unconsentedAiConfig.providerRetention"
          legacy
        />

        <button
          class="home-view__button"
          :class="hasActiveSession ? 'home-view__button--ghost' : 'home-view__button--primary'"
          type="button"
          data-testid="home-start"
          :disabled="busy"
          @pointerenter="setCtaEngaged(!hasActiveSession)"
          @pointerleave="setCtaEngaged(false)"
          @focus="setCtaEngaged(!hasActiveSession)"
          @blur="setCtaEngaged(false)"
          @click="onStartNew"
        >
          {{ startLabel }}
        </button>

        <p
          v-if="navigationMessage"
          class="home-view__warning"
          role="alert"
          data-testid="home-navigation-message"
        >
          {{ navigationMessage }}
        </p>

        <p
          v-if="showRecoveryNote"
          class="home-view__note"
        >
          {{ COPY.home.note }}
        </p>
      </div>
      <nav
        v-if="links.cards || links.guides"
        class="home-view__links"
        :class="{ 'home-view__links--first': hasActiveSession || showRecoveryNote }"
        aria-label="继续阅读"
      >
        <a
          v-if="links.cards"
          :href="links.cards"
        >牌义图鉴</a>
        <a
          v-if="links.guides"
          :href="links.guides"
        >塔罗入门教程</a>
      </nav>
    </div>
    <nav
      v-if="links.about || links.faq"
      class="home-page__info"
      aria-label="站点信息"
    >
      <a
        v-if="links.about"
        :href="links.about"
      >关于这个小站</a>
      <a
        v-if="links.faq"
        :href="links.faq"
      >常见问题</a>
    </nav>
    <ProductPrivacy class="home-page__privacy" />
  </section>
</template>

<style scoped lang="scss">
.home-page {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 100%;
  isolation: isolate;
}

.home-view {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: 1.5rem 0 1.5rem;
}

.home-page__privacy {
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding-bottom: 0.5rem;
}

.home-view__copy {
  display: contents;
}

.home-view__links,
.home-page__info {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0 1rem;
  font-size: var(--font-size-sm);

  a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding-inline: 0.4rem;
    text-decoration-color: rgba(216, 179, 106, 0.48);
    text-underline-offset: 0.35em;

    &:hover,
    &:focus-visible {
      color: #fffaf1;
      text-decoration-color: currentColor;
    }
  }
}

.home-page__info a {
  color: var(--color-text-muted);
}

.home-view__links--first {
  order: -1;
}

@media (max-height: 780px) {
  .home-view__links {
    order: -1;
  }
}

@media (max-width: 1023px) and (max-height: 780px) {
  .home-view:has(.home-view__links) {
    padding-block: 0.5rem;
    gap: 0.5rem;

    .home-view__oracle {
      --rpx-unit: clamp(0.5px, 0.07vh, 0.55px);
    }
  }
}

.home-view__eyebrow-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.4rem;
  min-width: 0;
}

.home-view__eyebrow {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 0.65rem;
  min-width: 0;
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  letter-spacing: 0.16em;
  text-transform: uppercase;

  &::before {
    display: block;
    flex: none;
    width: 1.55rem;
    height: 1px;
    background: linear-gradient(90deg, rgba(216, 179, 106, 0.12), rgba(237, 203, 141, 0.9));
    content: '';
  }
}

.home-view__puck {
  flex: none;
  width: clamp(4.25rem, 19vw, 7.5rem);
  height: auto;
  margin-bottom: -0.15rem;
  pointer-events: none;
  user-select: none;
}

.home-view__title {
  margin: 0;
  color: #faf5ff;
  font-size: var(--font-size-title);
  line-height: 1.25;
  letter-spacing: 0.03em;
  background: linear-gradient(180deg, #fffaf1 6%, #f0e5f8 63%, #d9c7eb 100%);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  text-wrap: balance;
}

.home-view__subtitle {
  margin: 0;
  color: var(--color-text);
  font-size: 1.0625rem;
  line-height: 1.6;
}

.home-view__intro {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.7;
  text-wrap: pretty;
}

.home-view__intro-phrase {
  display: inline-block;
}

.home-view__intro-sentence {
  display: block;
}

.home-view__flow {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  letter-spacing: 0.04em;
  line-height: 1.6;
}

.home-view__oracle {
  // 星轨是局部装饰：两个布局各用固定设计尺寸，不随窗口宽度缩放。
  --rpx-unit: 0.68px;
  margin: 0.25rem 0;
}

.home-view__session {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
}

.home-view__session-title {
  margin: 0;
  font-size: var(--font-size-label);
  font-weight: 600;
}

.home-view__session-phase {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-xs);
  letter-spacing: 0.06em;
}

.home-view__session-question {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.home-view__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: stretch;
  gap: 0.6rem;
  min-height: var(--touch-target);
  padding: 0.625rem 1.25rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  font: inherit;
  font-size: var(--font-size-base);
  line-height: 1.5;
  cursor: pointer;
  transition:
    transform 280ms cubic-bezier(0.2, 0.72, 0.25, 1),
    box-shadow 280ms ease,
    border-color 280ms ease,
    background-color 280ms ease;

  &--primary {
    border-color: rgba(246, 221, 164, 0.9);
    background: linear-gradient(135deg, #efdaa0 0%, #d8b36a 52%, #c69b54 100%);
    color: #1c1226;
    font-weight: 700;
    box-shadow:
      0 0.55rem 1.45rem rgba(4, 2, 9, 0.34),
      0 0 1.65rem rgba(216, 179, 106, 0.1),
      inset 0 1px 0 rgba(255, 249, 226, 0.48);

    &::after {
      font-size: 0.74em;
      font-weight: 400;
      line-height: 1;
      opacity: 0.72;
      transition: transform 380ms cubic-bezier(0.2, 0.72, 0.25, 1), opacity 280ms ease;
      content: '✦';
    }
  }

  &--ghost {
    background: none;
    color: var(--color-text);

    @media (hover: hover) {
      &:hover:not(:disabled) {
        border-color: rgba(216, 179, 106, 0.72);
        background-color: rgba(216, 179, 106, 0.06);
      }
    }
  }

  &:focus-visible {
    outline-color: #f5d894;
    outline-offset: 4px;
  }

  &:disabled {
    opacity: 0.6;
    cursor: progress;
  }
}

@media (hover: hover) {
  .home-view__button--primary:hover:not(:disabled) {
    transform: translateY(-2px);
    border-color: #fbe7b7;
    box-shadow:
      0 0.8rem 1.9rem rgba(4, 2, 9, 0.42),
      0 0 2.2rem rgba(235, 197, 125, 0.3),
      inset 0 1px 0 rgba(255, 251, 236, 0.58);

    &::after {
      opacity: 1;
      transform: rotate(90deg) scale(1.12);
    }
  }
}

.home-view__button--primary:focus-visible:not(:disabled) {
  transform: translateY(-2px);
  box-shadow:
    0 0.8rem 1.9rem rgba(4, 2, 9, 0.42),
    0 0 2.2rem rgba(235, 197, 125, 0.3),
    inset 0 1px 0 rgba(255, 251, 236, 0.58);

  &::after {
    opacity: 1;
    transform: rotate(90deg) scale(1.12);
  }
}

// reduced / off 只保留明暗与描边反馈；按钮和星芒都不位移、不旋转。
.animation-still {
  .home-view__button,
  .home-view__button--primary::after {
    transition: none;
  }

  @media (hover: hover) {
    .home-view__button--primary:hover:not(:disabled) {
      transform: none;

      &::after {
        transform: none;
      }
    }
  }

  .home-view__button--primary:focus-visible:not(:disabled) {
    transform: none;

    &::after {
      transform: none;
    }
  }
}

.home-view__warning {
  margin: 0;
  padding: 0.625rem 0.875rem;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-md);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.6;
}

.home-view__note {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.6;
}

@media (min-width: 1024px) and (orientation: landscape) {
  .home-page {
    min-height: 100vh;
    min-height: 100dvh;
  }

  .home-view {
    display: grid;
    flex: 1 0 auto;
    grid-template-columns: minmax(0, 1.04fr) minmax(0, 0.96fr);
    align-content: center;
    align-items: center;
    column-gap: clamp(2rem, 3vw, 4.5rem);
    row-gap: clamp(0.9rem, 1.6vh, 1.25rem);
    max-width: 1200px;
    padding: 2rem var(--page-gutter);
  }

  .home-view:has(.home-view__links) {
    padding-top: 4rem;
  }

  .home-view__links {
    position: absolute;
    inset-block-start: 0.75rem;
    inset-inline-end: var(--page-gutter);
    z-index: 1;
    font-size: var(--font-size-base);
  }

  .home-page__privacy {
    max-width: 1200px;
    padding: 0 var(--page-gutter) 0.5rem;
  }

  .home-view__copy {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
  }

  .home-view__copy--lead {
    grid-row: 1;
    grid-column: 1;
    align-self: end;
    gap: clamp(0.56rem, 0.9vh, 0.75rem);
  }

  .home-view__copy--body {
    grid-row: 2;
    grid-column: 1;
    align-self: start;
    gap: clamp(0.9rem, 1.35vh, 1.15rem);
  }

  .home-view__oracle {
    grid-row: 1 / span 2;
    grid-column: 2;
    align-self: center;
    justify-self: center;
    --rpx-unit: clamp(1.21px, calc(0.85px + 0.045vw), 1.56px);
    margin: 0;
  }

  // 有活动牌局时，紧凑星轨仍保留独立的设计尺寸，不沿用手机的缩小比例。
  .home-view__oracle.variant-compact {
    // 紧凑版少的是外围星点与位置标签，不是主角的体量；视觉直径与默认版接近。
    --rpx-unit: clamp(2.12px, calc(1.49px + 0.079vw), 2.74px);
  }

  .home-view__eyebrow {
    font-size: var(--font-size-xs);
    letter-spacing: 0.16em;
  }

  .home-view__puck {
    width: 7rem;
  }

  .home-view__title {
    font-size: clamp(2.75rem, calc(1.8vw + 1.5rem), 3.5rem);
    line-height: 1.14;
    letter-spacing: 0.035em;
    text-shadow: 0 0 2.5rem rgba(183, 152, 214, 0.14);
  }

  .home-view__subtitle {
    font-size: clamp(1.125rem, calc(0.55vw + 0.7rem), 1.3rem);
    line-height: 1.58;
  }

  .home-view__intro {
    max-width: 34rem;
    font-size: clamp(1rem, calc(0.38vw + 0.66rem), 1.125rem);
    line-height: 1.82;
    text-wrap: balance;
  }

  .home-view__button {
    align-self: flex-start;
    width: auto;
    min-width: 10.5rem;
  }

  .home-view__button--primary {
    min-width: 12.25rem;
    padding: 0.8rem 1.65rem;
    border-radius: 0.82rem;
  }

  .home-view__button--ghost {
    align-self: stretch;
    width: 100%;
  }
}

@media (min-width: 1200px) and (orientation: landscape) {
  .home-view__eyebrow {
    font-size: var(--font-size-label);
    letter-spacing: 0.22em;

    &::before {
      width: 1.9rem;
    }
  }

  .home-view__puck {
    width: clamp(7.5rem, 10vw, 9.5rem);
  }
}

@media (min-width: 1024px) and (max-width: 1399px) and (orientation: landscape) {
  .home-view__links {
    inset-inline-end: clamp(2.5rem, 7vw, 5rem);
  }

  .home-view,
  .home-page__privacy {
    padding-inline: clamp(2.5rem, 7vw, 5rem);
  }
}

@media (min-width: 1600px) and (max-width: 1799px) and (orientation: landscape) {
  .home-view__button--primary {
    min-width: 12.75rem;
    padding-block: 0.86rem;
    font-size: 1.0625rem;
  }
}

// 大横屏：左栏标题更有分量，右栏三牌成为整幅星图的视觉重心。
@media (min-width: 1800px) and (orientation: landscape) {
  .home-view {
    grid-template-columns: minmax(0, 1.04fr) minmax(0, 0.96fr);
    column-gap: clamp(2.5rem, 3.6vw, 4.5rem);
    row-gap: 1rem;
    max-width: 1440px;
    padding: 2.25rem var(--page-gutter);
  }

  .home-page__privacy {
    max-width: 1440px;
  }

  .home-view__copy--lead {
    gap: 0.72rem;
  }

  .home-view__copy--body {
    gap: 1.18rem;
  }

  .home-view__eyebrow {
    font-size: 0.875rem;
    letter-spacing: 0.27em;

    &::before {
      width: 2.3rem;
    }
  }

  .home-view__puck {
    width: clamp(9rem, 10vw, 10.5rem);
  }

  .home-view__title {
    font-size: clamp(3.5rem, 3.35vw, 4.25rem);
    line-height: 1.12;
    letter-spacing: 0.04em;
  }

  .home-view__subtitle {
    font-size: 1.25rem;
    line-height: 1.65;
  }

  .home-view__intro {
    max-width: 35rem;
    font-size: 1.0625rem;
    line-height: 1.85;
  }

  .home-view__oracle {
    --rpx-unit: 1.84px;
  }

  .home-view__oracle.variant-compact {
    --rpx-unit: 3.23px;
  }

  .home-view__button--primary {
    min-width: 13rem;
    min-height: 3.25rem;
    padding: 0.84rem 1.8rem;
    font-size: 1.0625rem;
  }

  .home-view__session {
    align-self: flex-start;
    gap: 0.5rem;
    box-sizing: border-box;
    width: 100%;
    max-width: 34rem;
    padding: 1rem 1.125rem;
    background:
      linear-gradient(135deg, rgba(105, 78, 132, 0.26), transparent 64%),
      var(--color-surface);
  }

  .home-view__session .home-view__button--primary {
    align-self: stretch;
    width: 100%;
  }

  .home-view__session-title {
    font-size: var(--font-size-base);
  }

  .home-view__session-phase {
    font-size: var(--font-size-sm);
  }

  .home-view__session-question {
    font-size: var(--font-size-base);
    line-height: 1.6;
  }

  .home-view__warning,
  .home-view__note {
    max-width: 35rem;
  }
}

// 矮桌面优先保证入口可见：收缩垂直留白与装饰舞台，不压缩正文与按钮。
@media (min-width: 1024px) and (orientation: landscape) and (max-height: 700px) {
  .home-view {
    row-gap: 0.72rem;
    padding-block: 1.25rem;
  }

  .home-view__copy--body {
    gap: 0.8rem;
  }

  .home-view__button--primary {
    min-height: var(--touch-target);
    padding-block: 0.6rem;
  }

  .home-view__oracle {
    --rpx-unit: clamp(0.98px, calc(0.66px + 0.034vw), 1.22px);
  }

  .home-view__oracle.variant-compact {
    --rpx-unit: clamp(1.72px, calc(1.32px + 0.048vw), 2.15px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-view__button,
  .home-view__button--primary::after {
    transition: none;
  }
}
</style>
