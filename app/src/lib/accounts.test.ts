import { describe, expect, it } from 'vitest'
import type { Order } from '@/types/order'
import {
  accountLabelFor, computeAccountOrderStats, computeAccountSummaries, filterAndSortAccounts,
  runBatchAccountCheck, supportsMultiAccountVersion, toggleAllFiltered,
} from './accounts'
import { mergeOrders, normalizeOrder } from './orders'
import { defaultFilters, filterOrders } from './orderFilters'

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: '1', parentId: '', shopName: '店铺', items: [{ productId: 'p1', name: '商品', quantity: 1 }],
    actualPayment: 100, productTotal: 100, shipping: 0, beanDeduction: 0, paymentMethod: '在线支付',
    paymentTime: '', orderedAt: '2026-12-01 10:00:00', status: '已完成', detailStatus: '未请求', source: 'jd', updatedAt: '',
    ...overrides,
  }
}

describe('多账号归属、合并与汇总', () => {
  it('normalizeOrder 与 mergeOrders 保留账号归属与备注', () => {
    const first = normalizeOrder({ id: '111', shopName: '店', accountId: 'acc-1', accountLabel: '主号' }, 'jd')
    expect(first.accountId).toBe('acc-1')
    const merged = mergeOrders([first], [makeOrder({ id: '111', actualPayment: 88 })])
    expect(merged[0].accountId).toBe('acc-1')
    expect(merged[0].accountLabel).toBe('主号')
    expect(merged[0].actualPayment).toBe(88)
  })

  it('computeAccountSummaries 合并计算全部账号成本并按账号拆分', () => {
    const orders = [
      makeOrder({ id: '1', accountId: 'a1', accountLabel: '旧名', actualPayment: 100, refundAmount: 20 }),
      makeOrder({ id: '2', accountId: 'a1', accountLabel: '旧名', actualPayment: 50, status: '已取消' }),
      makeOrder({ id: '3', accountId: 'a2', accountLabel: '小号', actualPayment: 200 }),
      makeOrder({ id: '4', actualPayment: 30 }),
    ]
    const accounts = [{ id: 'a1', label: '主号备注' }, { id: 'a2', label: '副号备注' }]
    const sums = computeAccountSummaries(orders, accounts)
    expect(sums.reduce((s, x) => s + x.cost, 0)).toBe(310) // (100-20) + 200 + 30 = 310
    const byKey = new Map(sums.map((s) => [s.key, s]))
    expect(byKey.get('a1')?.label).toBe('主号备注') // 优先用最新备注
    expect(byKey.get('a1')?.validCount).toBe(1)
    expect(byKey.get('a2')?.cost).toBe(200)
    expect(byKey.get('')?.cost).toBe(30)
    expect(accountLabelFor({ accountId: undefined }, accounts)).toBe('默认浏览器账号')
  })

  it('filterOrders 支持按账号筛选（含未标记空键）与账号名搜索', () => {
    const orders = [
      makeOrder({ id: '1', accountId: 'a1', accountLabel: '主号' }),
      makeOrder({ id: '2', accountId: 'a2', accountLabel: '小号' }),
      makeOrder({ id: '3' }),
    ]
    expect(filterOrders(orders, { ...defaultFilters, account: 'a2' }).map((o) => o.id)).toEqual(['2'])
    expect(filterOrders(orders, { ...defaultFilters, account: '' }).map((o) => o.id)).toEqual(['3'])
    expect(filterOrders(orders, { ...defaultFilters, query: '小号' }).map((o) => o.id)).toEqual(['2'])
    expect(filterOrders(orders, defaultFilters).length).toBe(3)
  })

  it('supportsMultiAccountVersion 只对 0.6.0+ 开启', () => {
    expect(supportsMultiAccountVersion('0.5.1')).toBe(false)
    expect(supportsMultiAccountVersion('0.6.0')).toBe(true)
    expect(supportsMultiAccountVersion('1.0.0')).toBe(true)
  })
})


describe('账号管理筛选、统计与批量检测', () => {
  const baseAccounts = [
    { id: 'a1', pin: 'Pin_One', label: '主号', createdAt: '', updatedAt: '', lastStatus: 'ok' as const, lastCheckedAt: '', lastMessage: '' },
    { id: 'a2', pin: 'pin_two', label: '副号B', createdAt: '', updatedAt: '', lastStatus: 'expired' as const, lastCheckedAt: '', lastMessage: '' },
    { id: 'a3', pin: 'pin_three', label: '副号C', createdAt: '', updatedAt: '', lastStatus: 'risk' as const, lastCheckedAt: '', lastMessage: '' },
    { id: 'a4', pin: 'pin_four', label: '新号', createdAt: '', updatedAt: '', lastStatus: 'unknown' as const, lastCheckedAt: '', lastMessage: '' },
  ]

  it('filterAndSortAccounts 支持备注/pin 搜索与状态筛选（含异常聚合）', () => {
    expect(filterAndSortAccounts(baseAccounts, { query: 'PIN_ONE' }).map((a) => a.id)).toEqual(['a1'])
    expect(filterAndSortAccounts(baseAccounts, { query: '副号' }).map((a) => a.id)).toEqual(['a2', 'a3'])
    expect(filterAndSortAccounts(baseAccounts, { status: 'expired' }).map((a) => a.id)).toEqual(['a2'])
    expect(filterAndSortAccounts(baseAccounts, { status: 'abnormal' }).map((a) => a.id)).toEqual(['a2', 'a3'])
  })

  it('filterAndSortAccounts 支持异常优先与按成本排序', () => {
    const byAbnormal = filterAndSortAccounts(baseAccounts, { sortBy: 'abnormalFirst' })
    expect(byAbnormal[0].id).toBe('a2')
    expect(byAbnormal[byAbnormal.length - 1].id).toBe('a1')
    const stats = new Map([['a1', { orderCount: 2, cost: 50 }], ['a2', { orderCount: 1, cost: 300 }], ['a3', { orderCount: 1, cost: 120 }]])
    expect(filterAndSortAccounts(baseAccounts, { sortBy: 'costDesc' }, stats).slice(0, 3).map((a) => a.id)).toEqual(['a2', 'a3', 'a1'])
  })

  it('computeAccountOrderStats 排除取消单与演示数据并按账号汇总', () => {
    const orders = [
      makeOrder({ id: '1', accountId: 'a1', actualPayment: 100 }),
      makeOrder({ id: '2', accountId: 'a1', actualPayment: 50, status: '已取消' }),
      makeOrder({ id: '3', accountId: 'a2', actualPayment: 200, refundAmount: 50 }),
      makeOrder({ id: '4', actualPayment: 30 }),
    ]
    const stats = computeAccountOrderStats(orders)
    expect(stats.get('a1')).toEqual({ orderCount: 2, cost: 100 })
    expect(stats.get('a2')).toEqual({ orderCount: 1, cost: 150 })
    expect(stats.get('')).toEqual({ orderCount: 1, cost: 30 })
  })

  it('runBatchAccountCheck 并发不超过 2、单个失败不中断整批', async () => {
    let inflight = 0
    let maxInflight = 0
    const items = Array.from({ length: 6 }, (_, i) => ({ id: `id-${i}` }))
    const summary = await runBatchAccountCheck(
      items,
      async (item) => {
        inflight += 1
        maxInflight = Math.max(maxInflight, inflight)
        await new Promise((r) => setTimeout(r, 5))
        inflight -= 1
        if (item.id === 'id-2') throw new Error('network')
        return item.id === 'id-1' ? 'expired' : 'ok'
      },
      (status) => (status === 'ok' ? 'ok' : 'abnormal'),
      { concurrency: 2, minDelayMs: 0, maxDelayMs: 0 },
    )
    expect(maxInflight).toBeLessThanOrEqual(2)
    expect(summary).toMatchObject({ total: 6, completed: 6, ok: 4, abnormal: 1, failed: 1, cancelled: false })
  })

  it('runBatchAccountCheck 支持中途取消，不再派发剩余任务', async () => {
    const signal = { cancelled: false }
    const started: number[] = []
    const items = Array.from({ length: 10 }, (_, i) => i)
    const summary = await runBatchAccountCheck(
      items,
      async (i) => {
        started.push(i)
        if (i === 1) signal.cancelled = true
        return 'ok'
      },
      () => 'ok',
      { concurrency: 1, minDelayMs: 0, maxDelayMs: 0, signal },
    )
    expect(summary.cancelled).toBe(true)
    expect(summary.completed).toBeLessThan(10)
    expect(Math.max(...started)).toBeLessThanOrEqual(1)
  })

  it('toggleAllFiltered 只增删当前筛选的 id 并保持账号顺序且不重复', () => {
    expect(toggleAllFiltered(['a1', 'a3'], ['a1', 'a2', 'a3', 'a4'], ['a2', 'a3'], true)).toEqual(['a1', 'a2', 'a3'])
    expect(toggleAllFiltered(['a1', 'a2', 'a3'], ['a1', 'a2', 'a3', 'a4'], ['a2', 'a4'], false)).toEqual(['a1', 'a3'])
  })
})
