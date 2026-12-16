<script setup lang="ts">
import CardAssetView from './CardAssetView.vue'
import { COPY, TAROT_CONTENT_NOTICE } from '@/content/copy'
import {
  BUNDLED_TAROT_ASSET_PATHS,
  type CardAssetState,
} from '@/features/reading/view-runtime'
import type { CardId, ReadingResult } from '@/domain/tarot'

/**
 * 结果页的纯展示组件（00 §8）。
 *
 * 只做三件事：按固定顺序渲染九个区块、把牌面状态交给 `CardAssetView`、
 * 把用户动作以事件抛给装配层。不读 Store、不做路由、不生成文案 ——
 * 出口语义与降级决策留在 `ResultView`，这样组件测试可以完全脱离牌局状态。
 *
 * 九个区块的顺序是信息架构的一部分（00 §8），每个区块带 `data-block`，
 * 测试直接按 DOM 顺序断言；第 4/5/6 块（可以尝试 / 不妨留意 / 留给自己的问题）
 * 在列表为空时整块不渲染，连标题都不留。
 */
interface ReadingResultViewProps {
  readonly result: ReadingResult
  readonly assets: Readonly<Record<string, CardAssetState>>
  readonly question?: string
}

const props = defineProps<ReadingResultViewProps>()

const emit = defineEmits<{
  restart: []
  clear: []
  assetRetry: [cardId: CardId]
}>()

/**
 * 资源状态缺失时给一个骨架占位，而不是让模板对 `undefined` 取属性。
 * 与适配器的 `unconfigured` 分支同源：牌面加载中/未配置时文字解读照常可读。
 */
function assetFor(cardId: CardId): CardAssetState {
  return (
    props.assets[cardId] ?? {
      cardId,
      status: 'idle',
      source: 'bundled-placeholder',
      src: BUNDLED_TAROT_ASSET_PATHS.cardSkeleton,
      failureReason: null,
      retryable: true,
    }
  )
}
</script>

<template>
  <article
    class="reading-result"
    data-testid="reading-result"
  >
    <div class="reading-result__primary">
      <div
        v-if="props.question"
        class="result-question"
      >
        <p
          class="result-eyebrow"
          data-testid="result-eyebrow"
        >
          {{ COPY.result.eyebrow }}
        </p>
        <p class="result-question-label">{{ COPY.result.questionLabel }}</p>
        <p
          class="result-question-copy"
          data-testid="result-question"
        >
          {{ props.question }}
        </p>
      </div>

      <header
        class="result-heading"
        data-block="heading"
      >
        <h1 class="result-title">
          {{ props.result.title }}
        </h1>
        <p class="result-summary">
          {{ props.result.summary }}
        </p>
      </header>

      <section
        class="result-block"
        data-block="cards"
      >
        <h2 class="section-title">
          {{ COPY.result.cardsTitle }}
        </h2>
        <ul class="card-reading-list">
          <li
            v-for="reading in props.result.cards"
            :key="reading.positionId"
            class="card-reading"
            :data-testid="`result-card-${reading.positionId}`"
          >
            <h3 class="position-name">
              {{ reading.positionName }}
            </h3>
            <div class="card-visual">
              <CardAssetView
                class="result-card-asset"
                :card-id="reading.cardId"
                :card-name="reading.cardName"
                :orientation="reading.orientation"
                :asset="assetFor(reading.cardId)"
                @retry="emit('assetRetry', $event)"
              />
            </div>
            <ul class="keyword-list">
              <li
                v-for="keyword in reading.keywords"
                :key="keyword"
                class="keyword"
              >
                {{ keyword }}
              </li>
            </ul>
            <p class="interpretation">
              {{ reading.interpretation }}
            </p>
          </li>
        </ul>
      </section>
    </div>

    <div class="reading-result__secondary">
      <section
        class="result-block"
        data-block="synthesis"
      >
        <h2 class="section-title">
          {{ COPY.result.synthesisTitle }}
        </h2>
        <p class="section-copy">
          {{ props.result.synthesis }}
        </p>
      </section>

      <section
        v-if="props.result.actions.length > 0"
        class="result-block"
        data-block="actions"
      >
        <h2 class="section-title">
          {{ COPY.result.actionsTitle }}
        </h2>
        <ul class="plain-list">
          <li
            v-for="action in props.result.actions"
            :key="action"
            class="list-item"
          >
            {{ action }}
          </li>
        </ul>
      </section>

      <section
        v-if="props.result.cautions.length > 0"
        class="result-block"
        data-block="cautions"
      >
        <h2 class="section-title">
          {{ COPY.result.cautionsTitle }}
        </h2>
        <ul class="plain-list">
          <li
            v-for="caution in props.result.cautions"
            :key="caution"
            class="list-item"
          >
            {{ caution }}
          </li>
        </ul>
      </section>

      <section
        v-if="props.result.reflectionQuestions.length > 0"
        class="result-block"
        data-block="reflection"
      >
        <h2 class="section-title">
          {{ COPY.result.reflectionTitle }}
        </h2>
        <ul class="plain-list">
          <li
            v-for="reflectionQuestion in props.result.reflectionQuestions"
            :key="reflectionQuestion"
            class="list-item"
          >
            {{ reflectionQuestion }}
          </li>
        </ul>
      </section>
    </div>

    <!-- 以下三块走正常文档流，桌面排在两栏之后，手机紧接在解读之后。 -->
    <section
      class="result-block result-block--disclaimer"
      data-block="disclaimer"
    >
      <h2 class="section-title">
        {{ COPY.result.disclaimerTitle }}
      </h2>
      <p
        class="section-copy"
        data-testid="result-disclaimer"
      >
        {{ props.result.disclaimer }}
      </p>
    </section>

    <section
      class="result-block result-block--version"
      data-block="version"
    >
      <p
        class="version-copy"
        data-testid="result-version"
      >
        {{ props.result.versionMetadata.schemaVersion }} ·
        {{ props.result.versionMetadata.contentVersion }} ·
        {{ props.result.versionMetadata.engineVersion }}
      </p>
      <p
        class="content-notice"
        data-testid="result-content-notice"
      >
        {{ TAROT_CONTENT_NOTICE }}
      </p>
    </section>

    <footer
      class="result-controls"
      data-block="controls"
    >
      <button
        class="result-button result-button--primary"
        type="button"
        data-testid="result-restart"
        @click="emit('restart')"
      >
        {{ COPY.result.restart }}
      </button>
      <button
        class="result-button result-button--ghost"
        type="button"
        data-testid="result-clear"
        @click="emit('clear')"
      >
        {{ COPY.result.clear }}
      </button>
    </footer>
  </article>
</template>

<style scoped lang="scss">
// 手机：自然流式长页，区块和牌面不依赖 rpx / vw 缩放字号。
// 桌面横屏：正文卡片在左，综合解读在右；声明、版本与操作按钮在两栏之后。
.reading-result {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding-bottom: 1rem;
}

.reading-result__primary,
.reading-result__secondary {
  display: contents;
}

.result-question {
  margin: 0;
  padding: 0.75rem 1rem;
  border-left: 3px solid var(--color-accent);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.72);
}

.result-eyebrow {
  margin: 0 0 0.25rem;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.result-question-label {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.result-question-copy {
  margin: 0.375rem 0 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.result-heading {
  padding: 0.25rem 0 0;
}

.result-title {
  margin: 0;
  color: var(--color-accent);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 1.75rem;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.result-summary {
  margin: 0.5rem 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-label);
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.result-block,
.card-reading {
  margin: 0;
  min-width: 0;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.86);
}

.result-block--disclaimer {
  background: rgba(96, 74, 117, 0.2);
}

.result-block--version {
  padding: 0.75rem 1rem;
  background: transparent;
}

.section-title {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-label);
  font-weight: 600;
  line-height: 1.5;
}

.card-reading-list,
.keyword-list,
.plain-list {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.card-reading-list {
  margin-top: 0.75rem;
}

.card-reading {
  padding: 0.875rem 0.75rem;
}

.position-name {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--font-size-label);
  font-weight: 500;
  line-height: 1.5;
}

// 牌面按自身 5:8 比例居中；宽度只受手机内容宽上限约束。
.card-visual {
  width: min(11rem, 72%);
  margin: 0.75rem auto 0;
}

.card-visual :deep(.card-asset-image) {
  height: auto;
  min-height: 0;
  aspect-ratio: 640 / 1024;
}

.keyword-list {
  flex-direction: row;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-top: 0.625rem;
}

.keyword {
  padding: 0.1875rem 0.5rem;
  border-radius: var(--radius-pill);
  background: rgba(96, 74, 117, 0.35);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.interpretation,
.section-copy,
.list-item {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-label);
  line-height: 1.75;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.interpretation {
  margin-top: 0.75rem;
}

.section-copy,
.plain-list {
  margin-top: 0.5rem;
}

.section-copy {
  white-space: pre-line;
}

.version-copy {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.6;
  word-break: break-all;
}

.content-notice {
  margin: 0.25rem 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.6;
}

.result-controls {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0.5rem;
  margin-top: 0.25rem;
}

.result-button {
  width: 100%;
  min-height: var(--touch-target);
  margin: 0;
  padding: 0.625rem 1rem;
  border-radius: var(--radius-md);
  font: inherit;
  font-size: var(--font-size-label);
  line-height: 1.5;
  cursor: pointer;

  &--primary {
    border: 1px solid var(--color-accent);
    background: transparent;
    color: var(--color-accent);
    font-weight: 500;
  }

  &--ghost {
    border: 0;
    background: transparent;
    color: var(--color-text-muted);
  }

  &:disabled {
    opacity: 0.6;
    cursor: progress;
  }
}

@media (min-width: 1024px) and (orientation: landscape) {
  .reading-result {
    display: grid;
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
    align-items: start;
    column-gap: 2.5rem;
    row-gap: 1rem;
    padding-bottom: 1.5rem;
  }

  .reading-result__primary,
  .reading-result__secondary {
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
    min-width: 0;
  }

  .reading-result__primary {
    grid-column: 1;
    grid-row: 1;
  }

  // 右栏只展示解读正文，不再使用 sticky + 内部滚动，也不再包住声明和按钮。
  .reading-result__secondary {
    grid-column: 2;
    grid-row: 1;
  }

  .result-block--disclaimer,
  .result-block--version,
  .result-controls {
    grid-column: 1 / -1;
  }

  .result-question {
    padding: 1rem 1.25rem;
  }

  .result-eyebrow {
    font-size: var(--font-size-xs);
    letter-spacing: 0.24em;
  }

  .result-question-label {
    font-size: var(--font-size-sm);
  }

  .result-question-copy {
    font-size: var(--font-size-lg);
  }

  .result-title {
    font-size: var(--font-size-title);
  }

  .result-summary {
    font-size: 1.0625rem;
  }

  .result-block,
  .card-reading {
    padding: 1.25rem;
  }

  .result-block--version {
    padding: 0.875rem 1.25rem;
  }

  .card-reading {
    padding: 1rem 1.25rem;
  }

  .section-title {
    font-size: var(--font-size-lg);
  }

  .position-name {
    font-size: var(--font-size-base);
  }

  .card-visual {
    width: min(16rem, 75%);
    margin-top: 1rem;
  }

  .interpretation,
  .section-copy,
  .list-item {
    font-size: var(--font-size-base);
    line-height: 1.8;
  }

  .keyword {
    font-size: var(--font-size-sm);
  }

  .version-copy,
  .content-notice {
    font-size: var(--font-size-sm);
  }

  .result-controls {
    flex-direction: row;
    justify-content: flex-start;
    gap: 0.75rem;
    margin-top: 0;
  }

  .result-button {
    width: auto;
    min-width: 10.5rem;
    padding-inline: 1.5rem;
    font-size: var(--font-size-base);
  }
}


// 全高清横屏：问题与结论标题先通栏，三张牌并排在同一行。
// 每张牌内部改为左图右文，让三张完整牌面、正逆位、关键词与解读同时落在首屏；
// 下方综合/建议/留意按信息量分栏，反思问题横排，声明与版本收在同一行。
@media (min-width: 1024px) and (orientation: landscape) {
  .reading-result {
    grid-template-columns: repeat(12, minmax(0, 1fr));
    column-gap: 1.5rem;
    row-gap: 1.125rem;
    padding-bottom: 0;
  }

  .reading-result__primary {
    grid-column: 1 / -1;
    grid-row: 1;
    gap: 1rem;
  }

  .result-question {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: baseline;
    column-gap: 1rem;
    padding: 0.875rem 1.375rem;
  }

  .result-eyebrow {
    grid-column: 1 / -1;
    margin-bottom: 0.125rem;
  }

  .result-question-label {
    white-space: nowrap;
  }

  .result-question-copy {
    margin: 0;
  }

  .result-heading {
    display: grid;
    grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.45fr);
    align-items: end;
    column-gap: 2.5rem;
    padding: 0 0.25rem;
  }

  .result-title {
    font-size: 2.5rem;
    line-height: 1.2;
  }

  .result-summary {
    margin: 0;
    font-size: 1.0625rem;
    line-height: 1.75;
  }

  .result-block {
    padding: 1.125rem 1.25rem;
  }

  .card-reading-list {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1.25rem;
    margin-top: 0.75rem;
  }

  .card-reading {
    display: grid;
    grid-template-columns: 10.25rem minmax(0, 1fr);
    grid-template-areas:
      'visual title'
      'visual keywords'
      'visual text';
    column-gap: 1rem;
    align-content: start;
    align-items: start;
    padding: 1.125rem;
    background:
      linear-gradient(150deg, rgba(96, 74, 117, 0.2), transparent 52%),
      rgba(33, 22, 44, 0.9);
  }

  .card-reading .position-name {
    grid-area: title;
    font-size: var(--font-size-lg);
    font-weight: 600;
  }

  .card-reading .card-visual {
    grid-area: visual;
    align-self: start;
    width: 100%;
    margin: 0;
  }

  .card-reading .keyword-list {
    grid-area: keywords;
    margin-top: 0.5rem;
  }

  .card-reading .interpretation {
    grid-area: text;
    margin-top: 0.625rem;
    font-size: 0.9375rem;
    line-height: 1.75;
  }

  .reading-result__secondary {
    display: grid;
    grid-column: 1 / -1;
    grid-row: 2;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    column-gap: 1.5rem;
    row-gap: 1rem;
  }

  .reading-result__secondary [data-block='synthesis'] {
    grid-column: span 5;
  }

  .reading-result__secondary [data-block='actions'] {
    grid-column: span 4;
  }

  .reading-result__secondary [data-block='cautions'] {
    grid-column: span 3;
  }

  .reading-result__secondary [data-block='reflection'] {
    grid-column: 1 / -1;
  }

  .reading-result__secondary [data-block='synthesis'] {
    background:
      linear-gradient(145deg, rgba(96, 74, 117, 0.32), transparent 68%),
      rgba(33, 22, 44, 0.9);
  }

  .reading-result__secondary .section-title {
    font-size: 1.125rem;
  }

  .reading-result__secondary .section-copy,
  .reading-result__secondary .list-item {
    font-size: var(--font-size-base);
    line-height: 1.8;
  }

  .reading-result__secondary [data-block='reflection'] .plain-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    column-gap: 2rem;
    row-gap: 0.5rem;
  }

  .reading-result__secondary [data-block='reflection'] .list-item {
    position: relative;
    padding-left: 1rem;
    border-left: 1px solid rgba(216, 179, 106, 0.36);
  }

  .result-block--disclaimer {
    grid-column: 1 / span 8;
    padding: 0.875rem 1.125rem;
  }

  .result-block--version {
    grid-column: 9 / span 4;
    align-self: stretch;
    padding: 0.875rem 1.125rem;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
  }

  .result-block--disclaimer .section-title {
    font-size: var(--font-size-label);
  }

  .result-block--disclaimer .section-copy,
  .result-block--version .version-copy,
  .result-block--version .content-notice {
    font-size: var(--font-size-xs);
    line-height: 1.65;
  }

  .result-controls {
    grid-column: 1 / -1;
    padding-top: 0.25rem;
  }

  .result-button {
    min-width: 11rem;
  }
}

/* 常见笔记本横屏让出正文宽度，避免牌面挤窄解读列。 */
@media (min-width: 1024px) and (max-width: 1535px) and (orientation: landscape) {
  .card-reading {
    grid-template-columns: 8.25rem minmax(0, 1fr);
    column-gap: 0.75rem;
    padding: 0.875rem;
  }
}

/* 1024–1279 的窄横屏：保留三列广度，压缩牌面与留白。 */
@media (min-width: 1024px) and (max-width: 1279px) and (orientation: landscape) {
  .reading-result {
    column-gap: 1rem;
    row-gap: 0.875rem;
  }

  .result-title {
    font-size: 2.125rem;
  }

  .result-heading {
    column-gap: 1.5rem;
  }

  .card-reading-list {
    gap: 0.625rem;
  }

  .card-reading {
    grid-template-columns: 6rem minmax(0, 1fr);
    column-gap: 0.625rem;
    padding: 0.75rem;
  }

  .card-reading .position-name {
    font-size: var(--font-size-base);
  }

  .card-reading .interpretation {
    margin-top: 0.5rem;
    font-size: var(--font-size-sm);
    line-height: 1.7;
  }

  .reading-result__secondary {
    column-gap: 1rem;
  }
}
</style>
