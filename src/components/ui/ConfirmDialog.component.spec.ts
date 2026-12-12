import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mountWebComponent } from '@/test/component/harness'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { cancelPendingConfirm, confirmDialog, useConfirm } from '@/components/ui/confirm'

/**
 * 确认框用例（步骤 4，01 §8.4）：
 *
 *   - `confirmDialog()` 返回 Promise<boolean>，点确定 / 取消 / 按 Esc 都能结算；
 *   - 重复结算只生效一次（连点两下不会 resolve 两次）；
 *   - 新请求会把旧请求判为取消，旧 Promise 不会永远挂着；
 *   - `aria-modal`、焦点落在「取消」、Esc 关闭三条无障碍要求。
 */
afterEach(() => {
  cancelPendingConfirm()
})

describe('ConfirmDialog', () => {
  it('点确定 resolve true，对话框消失', async () => {
    const { wrapper } = await mountWebComponent(ConfirmDialog, { initialRoute: '/' })

    const answer = confirmDialog({ title: '替换当前牌局？', content: '旧牌局会被清除。' })
    await nextTick()

    const dialog = wrapper.get('[role="dialog"]')
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(dialog.text()).toContain('替换当前牌局？')

    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')

    await expect(answer).resolves.toBe(true)
    expect(useConfirm().request.value).toBeNull()
  })

  it('点取消 resolve false', async () => {
    const { wrapper } = await mountWebComponent(ConfirmDialog, { initialRoute: '/' })

    const answer = confirmDialog({ title: '清除本次牌局？' })
    await nextTick()

    await wrapper.get('.confirm-dialog__button--ghost').trigger('click')

    await expect(answer).resolves.toBe(false)
  })

  it('Esc 关闭等同于取消', async () => {
    const { wrapper } = await mountWebComponent(ConfirmDialog, { initialRoute: '/' })

    const answer = confirmDialog({ title: '确定要离开吗？' })
    await nextTick()

    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' })

    await expect(answer).resolves.toBe(false)
  })

  it('结算只生效一次：先点确定，再补一个 Esc 不改变结果', async () => {
    const { wrapper } = await mountWebComponent(ConfirmDialog, { initialRoute: '/' })

    let settlements = 0
    const answer = confirmDialog({ title: '继续？' }).then((value) => {
      settlements += 1
      return value
    })
    await nextTick()

    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    cancelPendingConfirm()
    await nextTick()

    await expect(answer).resolves.toBe(true)
    expect(settlements).toBe(1)
  })

  it('新请求把旧请求判为取消，不会留下悬挂的 Promise', async () => {
    await mountWebComponent(ConfirmDialog, { initialRoute: '/' })

    const first = confirmDialog({ title: '第一个问题' })
    const second = confirmDialog({ title: '第二个问题' })

    await expect(first).resolves.toBe(false)
    expect(useConfirm().request.value?.title).toBe('第二个问题')
    cancelPendingConfirm()
    await expect(second).resolves.toBe(false)
  })

  it('打开时焦点落在「取消」按钮上', async () => {
    const { wrapper } = await mountWebComponent(ConfirmDialog, {
      initialRoute: '/',
      attachTo: document.body,
    })

    confirmDialog({ title: '删除后不可恢复' })
    await nextTick()
    await nextTick()

    expect(document.activeElement).toBe(wrapper.get('.confirm-dialog__button--ghost').element)
    wrapper.unmount()
  })
})
