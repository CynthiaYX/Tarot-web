/* global clearTimeout, setTimeout */
import {
  CardAssetAdapter,
  CardAssetLoadError,
  type CardAssetLoader,
  type CardAssetManifestEntry,
  type CardAssetLoadResult,
} from './card-assets'
import { createCardAssetManifest } from '@/content/tarot/asset-manifest'

/**
 * 牌面资源加载器（`Image()` + `decode()` 版）。
 *
 * 为什么不能靠 HTTP 状态码判 404（`docs/02-cloudflare-deployment.md` §5）：
 * Workers 静态资产开了 SPA 回退，`GET /static/tarot/missing.png` 会返回
 * **200 + index.html 内容**，浏览器只在解码阶段才发现它根本不是图片。
 * 所以错误分类必须全部来自浏览器侧信号，判定顺序不可颠倒：
 *
 *   img.onerror / decode() reject
 *     → navigator.onLine === false → OFFLINE
 *     → 否则                        → NOT_FOUND
 *   decode() reject（已拿到响应）    → NOT_FOUND
 *   超时（> timeoutMs）              → TIMEOUT
 *   其他同步异常                     → UNKNOWN
 *
 * 也**不得**用 `fetch(url).then((r) => r.ok …)` 判断：回退会让 `r.ok` 恒为 true。
 */

function isOffline(): boolean {
  // node 环境下 `navigator.onLine` 实测为 undefined，按「在线」处理，
  // 于是断言里只会出现 NOT_FOUND —— 这是刻意的，不猜断网。
  if (typeof navigator === 'undefined') return false
  return navigator.onLine === false
}

export class ImageCardAssetLoader implements CardAssetLoader {
  load(
    entry: CardAssetManifestEntry,
    options: { readonly timeoutMs: number },
  ): Promise<CardAssetLoadResult> {
    return new Promise((resolve, reject) => {
      let settled = false
      let image: HTMLImageElement

      const settle = (): boolean => {
        if (settled) return false
        settled = true
        clearTimeout(timer)
        return true
      }

      const timer = setTimeout(() => {
        if (!settle()) return
        // 尽力取消在途加载：把 src 置空后浏览器会中止该请求。
        try {
          image.src = ''
        } catch {
          // 取消失败不影响判定，超时结论已经确定。
        }
        reject(new CardAssetLoadError('TIMEOUT', '牌面资源加载超时'))
      }, options.timeoutMs)

      try {
        image = new Image()
      } catch (error) {
        if (settle()) {
          reject(
            new CardAssetLoadError(
              'UNKNOWN',
              error instanceof Error ? error.message : '牌面资源加载失败',
            ),
          )
        }
        return
      }

      // 3.5 末条：默认不设 crossOrigin，避免无谓的 CORS 失败。
      image.onload = (): void => {
        void (async (): Promise<void> => {
          try {
            await image.decode()
          } catch {
            // 已拿到响应但解不出图：SPA 回退返回 HTML 时就是这条路径。
            if (settle()) {
              reject(new CardAssetLoadError('NOT_FOUND', '牌面资源无法解码'))
            }
            return
          }

          if (!settle()) return
          resolve({
            path: entry.url,
            width: image.naturalWidth || entry.width,
            height: image.naturalHeight || entry.height,
          })
        })()
      }

      image.onerror = (): void => {
        if (!settle()) return
        reject(
          isOffline()
            ? new CardAssetLoadError('OFFLINE', '牌面资源加载失败：当前处于离线状态')
            : new CardAssetLoadError('NOT_FOUND', '牌面资源不存在'),
        )
      }

      image.src = entry.url
    })
  }
}

export interface RuntimeAssetEnvironment {
  readonly VITE_TAROT_ASSET_BASE_URL?: string
  /** Vite 的 `BASE_URL`，随 `VITE_BASE_PATH` 变化，形如 `/` 或 `/tarot/`。 */
  readonly BASE_URL?: string
}

export function resolveCardAssetBaseUrl(
  environment: RuntimeAssetEnvironment,
): string | undefined {
  const configured = environment.VITE_TAROT_ASSET_BASE_URL

  // 三种状态必须分清，否则「没配」会被误当成「关掉」：
  //   undefined（变量未定义）→ 站点自托管，跟随 BASE_URL 的根相对路径；
  //   ''（显式空串）        → 视作未配置 CDN，退回骨架占位；
  //   'https://…' 或 '/x'   → 用它。
  if (configured === undefined) {
    const siteBase = environment.BASE_URL ?? '/'
    return `${siteBase.endsWith('/') ? siteBase : `${siteBase}/`}static/tarot`
  }

  return configured
}

const defaultRuntimeAssetEnvironment: RuntimeAssetEnvironment = {
  VITE_TAROT_ASSET_BASE_URL: import.meta.env.VITE_TAROT_ASSET_BASE_URL,
  BASE_URL: import.meta.env.BASE_URL,
}

/**
 * 装配牌面适配器。
 *
 * 默认（未设置 `VITE_TAROT_ASSET_BASE_URL`）用站点自托管的
 * `${BASE_URL}static/tarot` —— 78 张 WebP 由 `npm run assets:build`
 * 打进 `public/static/tarot/<contentVersion>/<hash>/`，因此开箱即有牌面。
 * 显式把它设成空串才会退回「未配置」：manifest 的 `url` 为空，
 * `CardAssetAdapter` 走 `unconfigured` → 骨架占位，连一次请求都不发。
 */
export function createRuntimeCardAssetAdapter(
  environment: RuntimeAssetEnvironment = defaultRuntimeAssetEnvironment,
): CardAssetAdapter {
  return new CardAssetAdapter({
    manifest: createCardAssetManifest(resolveCardAssetBaseUrl(environment)),
    loader: new ImageCardAssetLoader(),
  })
}
