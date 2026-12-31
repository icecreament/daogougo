import { ChevronLeft, ChevronRight, ExternalLink, PackageOpen } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { CostSettings, Order } from '@/types/order'
import { ProductImage } from '@/components/ProductImage'
import { countsTowardCost, defaultCostSettings, isCardTopUpOrder, isCancelled, money, orderCardFundTotal, orderCost, orderQuantity, orderTitle, orderTypeLabel, orderTypeOf, shortDate } from '@/lib/orders'

interface OrdersTableProps {
  orders: Order[]
  onSelect: (order: Order) => void
  pageSize?: number
  compact?: boolean
  pagination?: boolean
  costSettings?: CostSettings
}

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100]
const PAGE_SIZE_KEY = 'daogougo.pageSize.v1'

function loadInitialPageSize(fallback: number) {
  try {
    const saved = Number(localStorage.getItem(PAGE_SIZE_KEY))
    if (PAGE_SIZE_OPTIONS.includes(saved)) return saved
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return PAGE_SIZE_OPTIONS.includes(fallback) ? fallback : 10
}

type PageItem = number | string

function getPageItems(current: number, total: number): PageItem[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)
  const pages = new Set<number>([1, total, current - 1, current, current + 1])
  if (current <= 3) [2, 3, 4].forEach((p) => pages.add(p))
  if (current >= total - 2) [total - 3, total - 2, total - 1].forEach((p) => pages.add(p))
  const sorted = Array.from(pages).filter((p) => p >= 1 && p <= total).sort((a, b) => a - b)
  const items: PageItem[] = []
  sorted.forEach((p, index) => {
    if (index > 0 && p - sorted[index - 1] > 1) items.push(`ellipsis-${p}`)
    items.push(p)
  })
  return items
}

function StatusBadge({ status }: { status: string }) {
  const cancelled = isCancelled({ status } as Order)
  const waiting = /等待|待|出库|发货/.test(status)
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${
      cancelled ? 'bg-[#f1f2ef] text-[#68726d]' : waiting ? 'bg-[#fff0e7] text-[#a44525]' : 'bg-[#e7f2eb] text-[#286545]'
    }`}>
      <span className={`size-1.5 rounded-full ${cancelled ? 'bg-[#9ca39f]' : waiting ? 'bg-[#dc7748]' : 'bg-[#438b63]'}`} />
      {status}
    </span>
  )
}

export function OrdersTable({ orders, onSelect, pageSize = 10, compact = false, pagination = true, costSettings = defaultCostSettings }: OrdersTableProps) {
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(() => loadInitialPageSize(pageSize))
  const [jumpText, setJumpText] = useState('')
  const pageCount = Math.max(1, Math.ceil(orders.length / size))
  const currentPage = Math.min(Math.max(1, page), pageCount)
  const visible = pagination ? orders.slice((currentPage - 1) * size, currentPage * size) : orders

  const handleSizeChange = (nextSize: number) => {
    setSize(nextSize)
    setPage(1)
    setJumpText('')
    try { localStorage.setItem(PAGE_SIZE_KEY, String(nextSize)) } catch { /* ignore storage failures */ }
  }

  const handleJump = (event: FormEvent) => {
    event.preventDefault()
    if (!jumpText.trim()) return
    const target = Number.parseInt(jumpText, 10)
    if (Number.isFinite(target)) setPage(Math.min(Math.max(1, target), pageCount))
    setJumpText('')
  }

  if (!orders.length) {
    return (
      <div className="grid min-h-64 place-items-center px-6 py-12 text-center">
        <div>
          <PackageOpen className="mx-auto text-[#9ba59f]" size={30} />
          <p className="mt-3 font-medium text-[#39443f]">没有符合条件的订单</p>
          <p className="mt-1 text-sm text-[#7b8580]">调整筛选条件，或同步新的京东订单。</p>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="relative overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-left">
          <thead>
            <tr className="border-b border-[#e3e7e2] text-xs font-medium text-[#7a847f]">
              <th className="px-5 py-3.5 font-medium md:px-6">商品 / 订单</th>
              {!compact && <th className="hidden w-40 px-4 py-3.5 font-medium lg:table-cell xl:w-48">店铺</th>}
              <th className="hidden w-28 whitespace-nowrap px-4 py-3.5 font-medium sm:table-cell">下单日期</th>
              <th className="w-24 whitespace-nowrap px-4 py-3.5 text-right font-medium sm:w-28">{costSettings.mode === 'true' ? '真实成本' : '实付成本'}</th>
              <th className="hidden w-24 px-4 py-3.5 font-medium sm:table-cell sm:w-28">状态</th>
              <th aria-label="查看详情" className="w-11 px-2 py-3.5 md:w-12 md:px-3" />
            </tr>
          </thead>
          <tbody>
            {visible.map((order) => {
              const type = orderTypeOf(order)
              const counted = countsTowardCost(order, costSettings)
              const cardFund = costSettings.mode === 'true' ? orderCardFundTotal(order) : 0
              const topupExcluded = !counted && !isCancelled(order)
              return (
                <tr
                  key={order.id}
                  onClick={() => onSelect(order)}
                  onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(order) } }}
                  tabIndex={0}
                  className="group cursor-pointer border-b border-[#edf0ec] transition-colors last:border-0 hover:bg-[#f8faf7] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#ef6848]"
                >
                  <td className="px-4 py-4 md:px-5">
                    <div className="flex items-center gap-2.5">
                      <div className="relative shrink-0">
                        <ProductImage src={order.items[0]?.imageUrl} alt={orderTitle(order)} className="size-12 rounded-lg border border-[#e2e7e1] md:size-14" />
                        {order.items.length > 1 && <span className="absolute -bottom-1 -right-1 rounded bg-[#263d32] px-1 text-[10px] font-semibold text-white">{order.items.length}款</span>}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${type === 'takeout' ? 'bg-[#fff0e6] text-[#bd4a1f]' : 'bg-[#edf2ee] text-[#4e6b5b]'}`}>{orderTypeLabel(type)}</span>
                          {isCardTopUpOrder(order) && <span className="shrink-0 rounded bg-[#f2eef8] px-1.5 py-0.5 text-[10px] font-medium text-[#6a4d9c]">购卡充值</span>}
                          {order.accountLabel && <span className="max-w-24 shrink-0 truncate rounded bg-[#ebf1f8] px-1.5 py-0.5 text-[10px] font-medium text-[#3f6387]" title={`所属账号：${order.accountLabel}`}>{order.accountLabel}</span>}
                          <p className="min-w-0 flex-1 truncate text-sm font-medium text-[#25302b]" title={orderTitle(order)}>{orderTitle(order)}</p>
                        </div>
                        <p className="mt-1 truncate font-mono text-[11px] tracking-wide text-[#89938e]">{order.id} · 共 {orderQuantity(order)} 件</p>
                      </div>
                    </div>
                  </td>
                  {!compact && <td className="px-4 py-4 text-sm text-[#5c6761]"><div className="truncate" title={order.shopName}>{order.shopName}</div></td>}
                  <td className="hidden whitespace-nowrap px-4 py-4 text-sm text-[#5c6761] sm:table-cell">{shortDate(order.orderedAt)}</td>
                  <td className="whitespace-nowrap px-4 py-4 text-right">
                    <span className={`font-display text-sm font-bold ${!counted ? 'text-[#939c97] line-through' : 'text-[#25302b]'}`} title={`在线实付 ${money(order.actualPayment)}${cardFund ? ` + E卡/购物金 ${money(cardFund)}` : ''}`}>{money(orderCost(order, costSettings))}</span>
                    {cardFund > 0 && counted && <p className="mt-0.5 text-[10px] text-[#89938e]">含卡/金 {money(cardFund)}</p>}
                    {topupExcluded && <p className="mt-0.5 text-[10px] text-[#89938e]">消费时计入</p>}
                  </td>
                  <td className="hidden px-4 py-4 sm:table-cell"><StatusBadge status={order.status} /></td>
                  <td className="px-3 py-4 text-[#9ca59f]"><ExternalLink size={15} className="transition-colors group-hover:text-[#ef6848]" /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {pagination && (
        <nav aria-label="订单分页" className="flex flex-col gap-3 border-t border-[#e8ece7] px-4 py-3.5 text-xs text-[#76817b] md:flex-row md:items-center md:justify-between md:px-6">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span>共 <strong className="font-semibold text-[#3f4c44]">{orders.length}</strong> 单 · 第 {currentPage} / {pageCount} 页</span>
            <label className="flex items-center gap-2">
              <span>每页</span>
              <select
                aria-label="每页条数"
                value={size}
                onChange={(event) => handleSizeChange(Number(event.target.value))}
                className="h-9 cursor-pointer rounded-md border border-[#dbe1da] bg-white px-2 text-xs text-[#46534b] outline-none focus:border-[#668b75]"
              >
                {PAGE_SIZE_OPTIONS.map((option) => <option key={option} value={option}>{option} 条</option>)}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" aria-label="上一页" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} className="grid size-9 cursor-pointer place-items-center rounded-md hover:bg-[#edf1ec] disabled:cursor-not-allowed disabled:opacity-35"><ChevronLeft size={16} /></button>
            {getPageItems(currentPage, pageCount).map((item) => (
              typeof item === 'number'
                ? <button key={item} type="button" aria-label={`第 ${item} 页`} aria-current={item === currentPage ? 'page' : undefined} onClick={() => setPage(item)} className={`h-9 min-w-9 cursor-pointer rounded-md px-2 text-xs font-medium transition-colors ${item === currentPage ? 'bg-[#315c4b] text-white' : 'text-[#4f5d54] hover:bg-[#edf1ec]'}`}>{item}</button>
                : <span key={item} className="px-1 text-[#a2aba5]" aria-hidden="true">…</span>
            ))}
            <button type="button" aria-label="下一页" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)} className="grid size-9 cursor-pointer place-items-center rounded-md hover:bg-[#edf1ec] disabled:cursor-not-allowed disabled:opacity-35"><ChevronRight size={16} /></button>
            <form onSubmit={handleJump} className="ml-1 flex items-center gap-1.5">
              <label htmlFor={compact ? 'jump-page-compact' : 'jump-page'}>跳至</label>
              <input
                id={compact ? 'jump-page-compact' : 'jump-page'}
                aria-label="跳转页码"
                inputMode="numeric"
                pattern="[0-9]*"
                value={jumpText}
                onChange={(event) => setJumpText(event.target.value.replace(/\D/g, ''))}
                placeholder={String(currentPage)}
                className="h-9 w-14 rounded-md border border-[#dbe1da] bg-white px-2 text-center text-xs text-[#354139] outline-none placeholder:text-[#a2aba5] focus:border-[#668b75]"
              />
              <span>页</span>
              <button type="submit" className="h-9 cursor-pointer rounded-md border border-[#dbe1da] bg-white px-2.5 text-xs font-medium text-[#4d5a52] hover:bg-[#edf1ec]">确定</button>
            </form>
          </div>
        </nav>
      )}
    </div>
  )
}
