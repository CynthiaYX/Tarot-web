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
    </div>
  </article>
</template>

<style scoped lang="scss">
@use '../../styles/mixins' as *;

.reading-result {
  display: flex;
  flex-direction: column;
  gap: rpx(24);
  padding-bottom: rpx(48);
}

.reading-result__primary,
.reading-result__secondary {
  display: contents;
}

.result-question {
  margin: 0;
  padding: rpx(16) rpx(20);
  border-left: rpx(5) solid var(--color-accent);
  border-radius: var(--radius-md);
  background: rgba(33, 22, 44, 0.72);
}

.result-eyebrow {
  margin: 0 0 rpx(8);
  color: var(--color-text-muted);
  font-size: rpx(20);
  letter-spacing: 0.24em;
}

.result-question-label {
  margin: 0;
  color: var(--color-text-muted);
  font-size: rpx(22);
}

.result-question-copy {
  margin: rpx(8) 0 0;
  color: var(--color-text);
  font-size: rpx(28);
  line-height: 1.75;
  word-break: break-word;
}

.result-heading {
  padding: rpx(24) 0 rpx(8);
}

.result-title {
  margin: 0;
  color: var(--color-accent);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: rpx(48);
  line-height: 1.3;
  word-break: break-word;
}

.result-summary {
  margin: rpx(12) 0 0;
  color: var(--color-text-muted);
  font-size: rpx(27);
  line-height: 1.7;
  word-break: break-word;
}

.result-block,
.card-reading {
  margin: 0;
  padding: rpx(24);
  border: rpx(1) solid var(--color-border);
  border-radius: rpx(18);
  background: rgba(33, 22, 44, 0.86);
}

.result-block--disclaimer {
  background: rgba(96, 74, 117, 0.2);
}

.result-block--version {
  padding: rpx(16) rpx(24);
  background: transparent;
}

.section-title {
  margin: 0;
  color: var(--color-accent);
  font-size: rpx(27);
  font-weight: 600;
}

.card-reading-list,
.keyword-list,
.plain-list {
  display: flex;
  flex-direction: column;
  gap: rpx(16);
  margin: 0;
  padding: 0;
  list-style: none;
}

.card-reading-list {
  margin-top: rpx(16);
}

.card-reading {
  padding: rpx(20);
}

.position-name {
  margin: 0;
  color: var(--color-accent);
  font-size: rpx(24);
  font-weight: 500;
}

// 牌面在网页端必须显式收口：`<img>` 会按 SVG 的 640×1024 固有比例撑满容器宽度，
// 不设宽度时一张占位牌就能把结果页拉到几千像素高。这里把视觉宽度锁在 300rpx，
// 高度交给图片自身比例，并对齐参考实现的居中留白。
.card-visual {
  width: min(rpx(300), 100%);
  margin: rpx(16) auto 0;
}

.card-visual :deep(.card-asset-image) {
  height: auto;
  min-height: 0;
  aspect-ratio: 640 / 1024;
}

.keyword-list {
  flex-direction: row;
  flex-wrap: wrap;
  gap: rpx(8);
  margin-top: rpx(12);
}

.keyword {
  padding: rpx(6) rpx(12);
  border-radius: var(--radius-pill);
  background: rgba(96, 74, 117, 0.35);
  color: var(--color-text-muted);
  font-size: rpx(21);
}

.interpretation,
.section-copy,
.list-item {
  margin: 0;
  color: var(--color-text);
  font-size: rpx(27);
  line-height: 1.8;
  word-break: break-word;
}

.interpretation {
  margin-top: rpx(20);
}

.section-copy,
.plain-list {
  margin-top: rpx(12);
}

.section-copy {
  white-space: pre-line;
}

.version-copy {
  margin: 0;
  color: var(--color-text-muted);
  font-size: rpx(20);
  line-height: 1.6;
  word-break: break-all;
}

.content-notice {
  margin: rpx(8) 0 0;
  color: var(--color-text-muted);
  font-size: rpx(20);
  line-height: 1.6;
}

.result-controls {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: rpx(12);
  margin-top: rpx(12);
}

.result-button {
  margin: 0;
  padding: 0 rpx(24);
  font-size: rpx(27);
  line-height: 2.6;
  cursor: pointer;

  &--primary {
    border: rpx(1) solid var(--color-accent);
    border-radius: rpx(18);
    background: transparent;
    color: var(--color-accent);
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

@media (min-width: 1024px) {
  .reading-result {
    display: grid;
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
    align-items: start;
    column-gap: var(--space-lg);
    padding-bottom: 0;
  }

  .reading-result__primary,
  .reading-result__secondary {
    display: flex;
    flex-direction: column;
    gap: rpx(24);
    min-width: 0;
  }

  .reading-result__primary {
    grid-row: 1;
    grid-column: 1;
  }

  .reading-result__secondary {
    position: sticky;
    top: var(--space-lg);
    grid-row: 1;
    grid-column: 2;
    max-height: calc(100dvh - var(--space-lg) * 2);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
}
</style>
