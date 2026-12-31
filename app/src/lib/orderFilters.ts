import type { Order, OrderType } from '@/types/order'
import { orderTypeOf } from '@/lib/orders'

export interface OrderFilters {
  query: string
  status: string
  period: 'all' | '30' | '90' | 'year'
  orderType: 'all' | OrderType
  account: string
}

export const defaultFilters: OrderFilters = { query: '', status: 'all', period: 'all', orderType: 'all', account: 'all' }

export function filterOrders(orders: Order[], filters: OrderFilters) {
  const query = filters.query.trim().toLowerCase()
  const now = new Date()
  const accountFilter = filters.account === undefined || filters.account === null ? 'all' : filters.account
  return orders.filter((order) => {
    const matchesAccount = accountFilter === 'all' || (order.accountId || '') === accountFilter
    const matchesQuery = !query || [order.id, order.shopName, order.accountLabel || '', ...order.items.map((item) => `${item.name} ${item.productId}`)].join(' ').toLowerCase().includes(query)
    const matchesStatus = filters.status === 'all' || order.status.includes(filters.status)
    const matchesType = filters.orderType === 'all' || orderTypeOf(order) === filters.orderType
    let matchesPeriod = true
    const orderDate = new Date(order.orderedAt.replace(' ', 'T'))
    if (filters.period === 'year') matchesPeriod = String(now.getFullYear()) === order.orderedAt.slice(0, 4)
    if (filters.period === '30' || filters.period === '90') {
      const days = Number(filters.period)
      matchesPeriod = !Number.isNaN(orderDate.getTime()) && now.getTime() - orderDate.getTime() <= days * 86400000 && now >= orderDate
    }
    return matchesAccount && matchesQuery && matchesStatus && matchesType && matchesPeriod
  })
}
