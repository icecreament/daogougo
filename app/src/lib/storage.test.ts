import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadOrders, ORDERS_KEY } from '@/lib/storage'
import type { Order } from '@/types/order'

function fakeOrder(id: string, source: Order['source']): Order {
  return {
    id,
    parentId: '',
    shopName: source === 'demo' ? '演示店铺' : '真实店铺',
    items: [],
    actualPayment: 10,
    productTotal: 0,
    shipping: 0,
    beanDeduction: 0,
    paymentMethod: '在线支付',
    paymentTime: '',
    orderedAt: '2026-12-30 10:00:00',
    status: '已完成',
    detailStatus: '未请求',
    source,
    updatedAt: '2026-12-30T10:00:00.000Z',
  }
}

function stubStorage(value: string | null) {
  const store = new Map<string, string>()
  if (value !== null) store.set(ORDERS_KEY, value)
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => { store.set(key, val) },
    removeItem: (key: string) => { store.delete(key) },
  })
  return store
}

afterEach(() => vi.unstubAllGlobals())

describe('本地订单加载', () => {
  it('从未保存过时返回 null（不注入演示数据）', () => {
    stubStorage(null)
    expect(loadOrders()).toBeNull()
  })

  it('自动过滤历史 localStorage 中残留的演示数据', () => {
    stubStorage(JSON.stringify([fakeOrder('demo-1', 'demo'), fakeOrder('real-1', 'jd')]))
    const loaded = loadOrders()
    expect(loaded).toHaveLength(1)
    expect(loaded?.[0].id).toBe('real-1')
  })

  it('仅含演示记录时返回空数组', () => {
    stubStorage(JSON.stringify([fakeOrder('demo-1', 'demo'), fakeOrder('demo-2', 'demo')]))
    expect(loadOrders()).toEqual([])
  })
})
