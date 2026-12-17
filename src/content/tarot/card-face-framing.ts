import type { CardId } from '@/domain/tarot'

/**
 * 牌面取景系数，以牌面显示框的宽、高为百分比基准。
 *
 * 素材统一为 640×1024，旧纸边与黑框并不等宽。下列系数以 9:16 画框居中铺满为起点，
 * 再按每张原稿的实际墨框收紧取景：保留四周约 2 个源像素的纸边，不裁到黑框、编号或牌名。
 * 这是静态素材的展示标定值，不在运行时分析图片。
 */
export interface CardFaceFraming {
  /** 相对居中铺满时的等比放大系数。 */
  readonly scale: number
  /** 原稿在画框内的水平位移，单位为画框宽度的百分比。 */
  readonly x: number
  /** 原稿在画框内的垂直位移，单位为画框高度的百分比。 */
  readonly y: number
}

export const DEFAULT_CARD_FACE_FRAMING: CardFaceFraming = {
  scale: 1,
  x: 0,
  y: 0,
}

export const CARD_FACE_FRAMINGS: Readonly<Record<string, CardFaceFraming>> = {
  'major-00-the-fool': { scale: 1.04727, x: 0.7273, y: 1.3295 },
  'major-01-the-magician': { scale: 1.05882, x: 1.1029, y: 2.068 },
  'major-02-the-high-priestess': { scale: 1.04159, x: 1.1754, y: 1.5766 },
  'major-03-the-empress': { scale: 1.03041, x: 0.9839, y: 1.5597 },
  'major-04-the-emperor': { scale: 1.05109, x: -0.365, y: 0.8725 },
  'major-05-the-hierophant': { scale: 1.04159, x: 0.8137, y: 1.1189 },
  'major-06-the-lovers': { scale: 1.03597, x: 0, y: 2.074 },
  'major-07-the-chariot': { scale: 1.05495, x: 1.0989, y: 1.4938 },
  'major-08-strength': { scale: 1.05676, x: 1.1008, y: 1.1868 },
  'major-09-the-hermit': { scale: 1.04348, x: 0.1812, y: 1.4266 },
  'major-10-wheel-of-fortune': { scale: 1.05302, x: 0.6399, y: 1.6453 },
  'major-11-justice': { scale: 1.04348, x: 0.7246, y: 1.4266 },
  'major-12-the-hanged-man': { scale: 1.05109, x: 1.0949, y: 0.7185 },
  'major-13-death': { scale: 1.05302, x: 1.5539, y: 1.2854 },
  'major-14-temperance': { scale: 1.04348, x: 0.9058, y: 1.8342 },
  'major-15-the-devil': { scale: 1.05882, x: 0.3676, y: 2.2231 },
  'major-16-the-tower': { scale: 1.04727, x: 1.8182, y: 1.6875 },
  'major-17-the-star': { scale: 1.03041, x: 0.805, y: 2.4653 },
  'major-18-the-moon': { scale: 1.06077, x: 0.6446, y: 1.6575 },
  'major-19-the-sun': { scale: 1.04727, x: 1.0909, y: 1.7386 },
  'major-20-judgement': { scale: 1.03784, x: 0.6306, y: 1.3682 },
  'major-21-the-world': { scale: 1.03597, x: -0.1799, y: 1.5681 },
  'minor-cups-ace': { scale: 1.03784, x: 0.4505, y: 0.5068 },
  'minor-cups-eight': { scale: 1.05495, x: 0.7326, y: 0.0515 },
  'minor-cups-five': { scale: 1.05688, x: 1.7431, y: 1.2901 },
  'minor-cups-four': { scale: 1.03971, x: 1.2635, y: 0.7615 },
  'minor-cups-king': { scale: 1.04537, x: 0.0907, y: 1.174 },
  'minor-cups-knight': { scale: 1.05302, x: 1.3711, y: 1.3883 },
  'minor-cups-nine': { scale: 1.06273, x: 1.107, y: 1.0378 },
  'minor-cups-page': { scale: 1.05302, x: 1.0055, y: 0.7713 },
  'minor-cups-queen': { scale: 1.04537, x: 0.9982, y: 1.7865 },
  'minor-cups-seven': { scale: 1.06273, x: 0.369, y: 2.6464 },
  'minor-cups-six': { scale: 1.04918, x: 0.4554, y: 2.0492 },
  'minor-cups-ten': { scale: 1.05109, x: 0.9124, y: 1.1291 },
  'minor-cups-three': { scale: 1.04159, x: 1.1754, y: 2.0852 },
  'minor-cups-two': { scale: 1.05688, x: -0.2752, y: 1.6514 },
  'minor-pentacles-ace': { scale: 1.04727, x: 0.9091, y: 0.7159 },
  'minor-pentacles-eight': { scale: 1.04918, x: 0.6375, y: 1.5881 },
  'minor-pentacles-five': { scale: 1.04537, x: 0.0907, y: 2.7564 },
  'minor-pentacles-four': { scale: 1.05302, x: 1.3711, y: 1.7482 },
  'minor-pentacles-king': { scale: 1.04727, x: 0.9091, y: 0.5625 },
  'minor-pentacles-knight': { scale: 1.05495, x: 1.0989, y: 2.0089 },
  'minor-pentacles-nine': { scale: 1.04918, x: 1.184, y: 0 },
  'minor-pentacles-page': { scale: 1.04727, x: 1.2727, y: 1.5341 },
  'minor-pentacles-queen': { scale: 1.05109, x: 0.5474, y: 1.3857 },
  'minor-pentacles-seven': { scale: 1.05688, x: 0.2752, y: 0.9805 },
  'minor-pentacles-six': { scale: 1.04727, x: 0.5455, y: 1.1761 },
  'minor-pentacles-ten': { scale: 1.03784, x: 0.991, y: 1.9764 },
  'minor-pentacles-three': { scale: 1.05109, x: 0.7299, y: 0.2566 },
  'minor-pentacles-two': { scale: 1.03784, x: 0.0901, y: 0.6081 },
  'minor-swords-ace': { scale: 1.04348, x: 0.5435, y: 2.7004 },
  'minor-swords-eight': { scale: 1.04159, x: 1.3562, y: 1.8818 },
  'minor-swords-five': { scale: 1.05495, x: 0.5495, y: 1.5453 },
  'minor-swords-four': { scale: 1.0535, x: 0.6401, y: 0.823 },
  'minor-swords-king': { scale: 1.04727, x: 0.5455, y: 0.3068 },
  'minor-swords-knight': { scale: 1.04159, x: 0.4521, y: 1.068 },
  'minor-swords-nine': { scale: 1.06077, x: 1.7495, y: 2.7452 },
  'minor-swords-page': { scale: 1.04348, x: 0.7246, y: 1.5795 },
  'minor-swords-queen': { scale: 1.05495, x: 0.9158, y: 1.3393 },
  'minor-swords-seven': { scale: 1.04918, x: 1.3661, y: 1.332 },
  'minor-swords-six': { scale: 1.04918, x: 1.0018, y: 0.1025 },
  'minor-swords-ten': { scale: 1.05109, x: 1.2774, y: 2.6688 },
  'minor-swords-three': { scale: 1.06667, x: 0, y: 1.25 },
  'minor-swords-two': { scale: 1.04537, x: 0.0907, y: 0.6125 },
  'minor-wands-ace': { scale: 1.04918, x: 0.8197, y: 2.1516 },
  'minor-wands-eight': { scale: 1.05302, x: 0.6399, y: 1.3883 },
  'minor-wands-five': { scale: 1.04159, x: 0.8137, y: 2.1869 },
  'minor-wands-four': { scale: 1.05688, x: 1.5596, y: 0.4644 },
  'minor-wands-king': { scale: 1.05495, x: 1.6484, y: 1.1332 },
  'minor-wands-knight': { scale: 1.03784, x: 0.6306, y: 0.9122 },
  'minor-wands-nine': { scale: 1.04159, x: -0.0904, y: 2.3395 },
  'minor-wands-page': { scale: 1.04348, x: 0.1812, y: 0.9681 },
  'minor-wands-queen': { scale: 1.04918, x: 0.6375, y: 1.6906 },
  'minor-wands-seven': { scale: 1.04348, x: 1.2681, y: 1.2738 },
  'minor-wands-six': { scale: 1.03784, x: 0.6306, y: 0.4561 },
  'minor-wands-ten': { scale: 1.05109, x: 1.8248, y: 1.6423 },
  'minor-wands-three': { scale: 1.05688, x: 0.2752, y: 1.0837 },
  'minor-wands-two': { scale: 1.04727, x: 0.1818, y: 1.2273 },
}

export function getCardFaceFraming(cardId: CardId): CardFaceFraming {
  return CARD_FACE_FRAMINGS[cardId] ?? DEFAULT_CARD_FACE_FRAMING
}
