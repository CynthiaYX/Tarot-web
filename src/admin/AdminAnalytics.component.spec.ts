import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AdminAnalytics from './AdminAnalytics.vue'
import { enumerateAdminDays } from '@/shared/admin/analytics'
import type { AdminAnalyticsResponse } from '@/shared/admin/analytics'

const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makePayload(options: {
  from: string
  to: string
  today?: string
  empty?: boolean
}): AdminAnalyticsResponse {
  const today = options.today ?? options.to
  if (options.empty) {
    return {
      version: 1,
      generatedAt: `${today}T04:00:00.000Z`,
      timezone: 'Asia/Shanghai',
      today,
      retention: { oldestDay: '2026-10-01', days: 90 },
      window: { from: options.from, to: options.to, days: enumerateAdminDays(options.from, options.to) },
      current: { metrics: [], feedback: [], hasData: false },
      previous: {
        from: '2026-12-08',
        to: '2026-12-14',
        comparable: false,
        data: null,
      },
    }
  }
  return {
    version: 1,
    generatedAt: `${today}T04:00:00.000Z`,
    timezone: 'Asia/Shanghai',
    today,
    retention: { oldestDay: '2026-10-01', days: 90 },
    window: { from: options.from, to: options.to, days: enumerateAdminDays(options.from, options.to) },
    current: {
      metrics: [
        { day: options.to, name: 'visit_started', dayOffset: 0, count: 10 },
        { day: options.to, name: 'visit_confirmed_new_session', dayOffset: 0, count: 6 },
        { day: options.to, name: 'visit_completed_new_session', dayOffset: 0, count: 4 },
        { day: options.to, name: 'question_confirmed', dayOffset: 0, count: 8 },
        { day: options.to, name: 'reading_started', dayOffset: 0, count: 7 },
        { day: options.to, name: 'cards_drawn', dayOffset: 0, count: 6 },
        { day: options.to, name: 'reading_completed', dayOffset: 0, count: 5 },
        { day: options.to, name: 'ai_selected', dayOffset: 0, count: 4 },
        { day: options.to, name: 'ai_result_shown', dayOffset: 0, count: 3 },
        { day: options.to, name: 'ai_technical_failure', dayOffset: 0, count: 1 },
        { day: options.to, name: 'first_completed', dayOffset: 0, count: 1 },
        { day: options.to, name: 'first_return_visit', dayOffset: 1, count: 2 },
        { day: options.to, name: 'first_return_completed', dayOffset: 1, count: 1 },
        { day: options.to, name: 'same_day_extra_completed', dayOffset: 0, count: 1 },
      ],
      feedback: [
        { day: options.to, releaseVersion: 'r-test', promptVersion: 'p-test', rating: 'rating_total', count: 4 },
        { day: options.to, releaseVersion: 'r-test', promptVersion: 'p-test', rating: 'helpful', count: 3 },
        { day: options.to, releaseVersion: 'r-test', promptVersion: 'p-test', rating: 'partly_helpful', count: 1 },
        { day: options.to, releaseVersion: 'r-test', promptVersion: 'p-test', rating: 'reason:new_angle', count: 2 },
        { day: options.to, releaseVersion: 'r-test', promptVersion: 'p-test', rating: 'reason:other', count: 1 },
      ],
      hasData: true,
    },
    previous: {
      from: '2026-12-08',
      to: '2026-12-14',
      comparable: false,
      data: null,
    },
  }
}

function payloadFetch(options: { empty?: boolean } = {}) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(String(input), 'https://tarot.test')
    const from = url.searchParams.get('from') ?? ''
    const to = url.searchParams.get('to') ?? ''
    return jsonResponse(makePayload({ from, to, today: '2026-12-29', ...(options.empty ? { empty: true } : {}) }))
  })
}

describe('AdminAnalytics 页面', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-28T17:00:00.000Z')) // 北京时间 2026-12-29 01:00
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
  })

  it('默认以北京时间近 7 天请求并渲染指标、趋势、回访、版本与口径', async () => {
    const fetchMock = payloadFetch()
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mount(AdminAnalytics)
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/admin/api/v1/analytics?from=2026-12-23&to=2026-12-29')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    })
    const text = wrapper.text()
    expect(text).toContain('运营看板')
    expect(text).toContain('仅管理员可见')
    expect(text).toContain('2026-12-23 至 2026-12-29（共 7 天）')
    expect(text).toContain('今日尚未结束')
    expect(text).toContain('不包含问题、牌面或解读正文')
    expect(wrapper.findAll('.summary-card')).toHaveLength(4)
    expect(wrapper.findAll('.summary-card')[0]?.text()).toContain('10')
    expect(wrapper.findAll('.summary-card')[3]?.text()).toContain('75.0%')
    expect(wrapper.find('.trend svg').exists()).toBe(true)
    expect(text).toContain('首次完成后回访分布')
    expect(text).toContain('观察期尚未结束')
    expect(text).toContain('r-test')
    expect(text).toContain('p-test')
    expect(text).toContain('有帮助占比 = 有帮助 ÷ 评价总数')
    expect(wrapper.get('#analytics-content').attributes('aria-busy')).toBe('false')
    expect(wrapper.get('button.btn--primary').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('未收到数据时保留零值空态，禁用 CSV 并说明不是零使用', async () => {
    vi.stubGlobal('fetch', payloadFetch({ empty: true }))
    const wrapper = mount(AdminAnalytics)
    await flushPromises()

    expect(wrapper.text()).toContain('所选时段尚未收到统计数据或评价')
    expect(wrapper.findAll('.summary-card').map((card) => card.text())).toHaveLength(4)
    expect(wrapper.text()).toContain('评价样本')
    expect(wrapper.find('.trend').exists()).toBe(false)
    expect(wrapper.get('button.btn--primary').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('快捷时间切换与自定义日期校验，不合法时不发起请求', async () => {
    const fetchMock = payloadFetch()
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mount(AdminAnalytics)
    await flushPromises()

    const todayButton = wrapper.findAll('button.preset').find((button) => button.text() === '今天')
    await todayButton!.trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/admin/api/v1/analytics?from=2026-12-29&to=2026-12-29')

    const customButton = wrapper.findAll('button.preset').find((button) => button.text() === '自定义日期')
    await customButton!.trigger('click')
    const inputs = wrapper.findAll<HTMLInputElement>('input[type="date"]')
    expect(inputs).toHaveLength(2)
    await inputs[0]!.setValue('2026-12-30')
    await inputs[1]!.setValue('2026-12-20')
    await wrapper.get('.custom-range button').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[role="alert"]').text()).toContain('开始日期不能晚于结束日期')

    await inputs[0]!.setValue('2026-12-24')
    await inputs[1]!.setValue('2026-12-26')
    await wrapper.get('.custom-range button').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[2]?.[0]).toBe('/admin/api/v1/analytics?from=2026-12-24&to=2026-12-26')
    expect(wrapper.text()).toContain('2026-12-24 至 2026-12-26（共 3 天）')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('快速切换中止旧请求，晚到的旧响应不会覆盖新范围', async () => {
    const pending: Array<{
      url: string
      signal: AbortSignal | undefined
      resolve: (response: Response) => void
    }> = []
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((resolve) => {
        pending.push({
          url: String(input),
          signal: init?.signal ?? undefined,
          resolve,
        })
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mount(AdminAnalytics)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.url).toContain('from=2026-12-23&to=2026-12-29')

    const todayButton = wrapper.findAll('button.preset').find((button) => button.text() === '今天')
    await todayButton!.trigger('click')
    expect(pending).toHaveLength(2)
    expect(pending[0]?.signal?.aborted).toBe(true)
    const yesterdayButton = wrapper.findAll('button.preset').find((button) => button.text() === '昨天')
    await yesterdayButton!.trigger('click')
    expect(pending).toHaveLength(3)
    expect(pending[1]?.signal?.aborted).toBe(true)
    expect(pending[2]?.url).toContain('from=2026-12-28&to=2026-12-28')

    pending[2]!.resolve(jsonResponse(makePayload({
      from: '2026-12-28',
      to: '2026-12-28',
      today: '2026-12-29',
    })))
    await flushPromises()
    expect(wrapper.text()).toContain('2026-12-28（共 1 天）')

    pending[0]!.resolve(jsonResponse(makePayload({
      from: '2026-12-23',
      to: '2026-12-29',
      today: '2026-12-29',
    })))
    await flushPromises()
    expect(wrapper.text()).toContain('2026-12-28（共 1 天）')
    expect(wrapper.text()).not.toContain('2026-12-23 至 2026-12-29')
    expect(wrapper.get('#analytics-content').attributes('aria-busy')).toBe('false')
    wrapper.unmount()
  })

  it('身份失效时提示重新登录，点击重试可恢复数据', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ code: 'UNAUTHORIZED' }, 401))
      .mockResolvedValueOnce(jsonResponse(makePayload({
        from: '2026-12-23',
        to: '2026-12-29',
        today: '2026-12-29',
      })))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mount(AdminAnalytics)
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('管理员身份未通过验证或没有访问权限')
    expect(wrapper.find('.summary-card').exists()).toBe(false)
    expect(wrapper.get('button.btn--primary').attributes('disabled')).toBeDefined()

    const retry = wrapper.findAll('[role="alert"] button').find((button) => button.text() === '重试')
    await retry!.trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('.summary-card')).toHaveLength(4)
    wrapper.unmount()
  })

  it('服务不可用、格式异常与网络失败提供可重试提示', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ code: 'DATABASE_UNAVAILABLE' }, 503))
      .mockResolvedValueOnce(new Response(JSON.stringify({ unexpected: true }), { status: 200 }))
      .mockRejectedValueOnce(new TypeError('network down'))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mount(AdminAnalytics)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('看板暂时不可用')

    const retry = () => wrapper.findAll('[role="alert"] button').find((button) => button.text() === '重试')!
    await retry().trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('看板数据格式异常')

    await retry().trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('网络请求失败')
    expect(wrapper.find('.summary-card').exists()).toBe(false)
    wrapper.unmount()
  })

  it('导出按钮生成带日期的 CSV 下载且不额外请求接口', async () => {
    const fetchMock = payloadFetch()
    vi.stubGlobal('fetch', fetchMock)
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:tarot-test')
    const revokeObjectURL = vi.fn()
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL
    const clicked: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this)
    })
    const wrapper = mount(AdminAnalytics)
    await flushPromises()
    await wrapper.get('button.btn--primary').trigger('click')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob
    expect(blob.type).toBe('text/csv;charset=utf-8')
    expect(blob.size).toBeGreaterThan(0)
    expect(clicked).toHaveLength(1)
    expect(clicked[0]?.download).toBe('tarot-analytics-2026-12-23_2026-12-29.csv')
    expect(clicked[0]?.href).toBe('blob:tarot-test')
    expect(clicked[0]?.isConnected).toBe(false)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:tarot-test')
    wrapper.unmount()
  })
})
