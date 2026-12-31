import { FilterX, LoaderCircle, ReceiptText, Search, XCircle } from 'lucide-react'
import type { CostSettings, Order } from '@/types/order'
import { OrdersTable } from '@/components/OrdersTable'
import { defaultFilters, type OrderFilters } from '@/lib/orderFilters'
import { costBasisLabel, money, orderCost, validCostOrders } from '@/lib/orders'

export interface RefundCheckViewState {
  phase: 'idle' | 'running' | 'done' | 'error'
  message: string
  done: number
  total: number
}

interface OrdersViewProps {
  orders: Order[]
  filters: OrderFilters
  onFilters: (filters: OrderFilters) => void
  onSelect: (order: Order) => void
  costSettings: CostSettings
  refundState: RefundCheckViewState
  onAutoRefund: () => void
  onCancelRefund: () => void
  accountOptions?: Array<{ value: string; label: string }>
}

export function OrdersView({ orders, filters, onFilters, onSelect, costSettings, refundState, onAutoRefund, onCancelRefund, accountOptions = [] }: OrdersViewProps) {
  const hasFilters = filters.query || filters.status !== 'all' || filters.period !== 'all' || filters.orderType !== 'all' || (filters.account !== undefined && filters.account !== 'all')
  const validFiltered = validCostOrders(orders, costSettings)
  const totalCost = validFiltered.reduce((sum, order) => sum + orderCost(order, costSettings), 0)
  const running = refundState.phase === 'running'
  const percent = refundState.total > 0 ? Math.min(100, Math.round((refundState.done / refundState.total) * 100)) : 0
  return (
    <section className="overflow-hidden rounded-xl border border-[#e0e5df] bg-[#fbfcf9]">
      <div className="flex flex-col gap-3 border-b border-[#e3e7e2] p-4 md:p-5 xl:flex-row xl:items-center xl:justify-between">
        <div className="relative min-w-0 flex-1 xl:max-w-md">
          <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8b958f]" />
          <input value={filters.query} onChange={(event) => onFilters({ ...filters, query: event.target.value })} placeholder="搜索订单号、商品、店铺或账号" aria-label="搜索订单" className="min-h-11 w-full rounded-lg border border-[#dbe1da] bg-white pl-10 pr-4 text-sm text-[#354139] outline-none placeholder:text-[#9aa39e] focus:border-[#668b75] focus:ring-2 focus:ring-[#e0ebe3]" />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {accountOptions.length > 1 && (
            <select value={filters.account || 'all'} onChange={(event) => onFilters({ ...filters, account: event.target.value })} aria-label="筛选所属账号" className="min-h-11 cursor-pointer rounded-lg border border-[#dbe1da] bg-white px-3 text-sm text-[#536058] outline-none focus:border-[#668b75]">
              <option value="all">全部账号</option>
              {accountOptions.map((opt) => <option key={opt.value || 'browser-default'} value={opt.value}>{opt.label}</option>)}
            </select>
          )}
          <select value={filters.orderType} onChange={(event) => onFilters({ ...filters, orderType: event.target.value as OrderFilters['orderType'] })} aria-label="筛选订单类型" className="min-h-11 cursor-pointer rounded-lg border border-[#dbe1da] bg-white px-3 text-sm text-[#536058] outline-none focus:border-[#668b75]">
            <option value="all">全部类型</option><option value="normal">普通商品</option><option value="takeout">京东外卖</option>
          </select>
          <select value={filters.period} onChange={(event) => onFilters({ ...filters, period: event.target.value as OrderFilters['period'] })} aria-label="筛选下单时间" className="min-h-11 cursor-pointer rounded-lg border border-[#dbe1da] bg-white px-3 text-sm text-[#536058] outline-none focus:border-[#668b75]">
            <option value="all">全部时间</option><option value="30">近 30 天</option><option value="90">近 90 天</option><option value="year">今年</option>
          </select>
          <select value={filters.status} onChange={(event) => onFilters({ ...filters, status: event.target.value })} aria-label="筛选订单状态" className="min-h-11 cursor-pointer rounded-lg border border-[#dbe1da] bg-white px-3 text-sm text-[#536058] outline-none focus:border-[#668b75]">
            <option value="all">全部状态</option><option value="已完成">已完成</option><option value="等待">等待中</option><option value="取消">已取消</option>
          </select>
          {hasFilters && <button type="button" onClick={() => onFilters(defaultFilters)} className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-sm text-[#68766d] hover:bg-[#edf1ec]"><FilterX size={16} />清除筛选</button>}
          <button
            type="button"
            onClick={onAutoRefund}
            disabled={running}
            title="自动读取官方售后记录与退款明细：只扣真实退回的现金、E卡、购物金（不退优惠券和支付补贴），并自动归并拆分子单退款到父单。多账号时按各账号独立登录态依次核对；手动改过的退款金额不覆盖。"
            className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#bcd4c4] bg-[#edf6ef] px-3.5 text-sm font-semibold text-[#2e6344] transition-colors hover:bg-[#e1efe5] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {running ? <LoaderCircle size={16} className="animate-spin" /> : <ReceiptText size={16} />}
            {running ? '正在核对退款…' : '自动核对退款'}
          </button>
        </div>
      </div>
      {refundState.phase !== 'idle' && (
        <div className={`border-b px-5 py-3 md:px-6 ${refundState.phase === 'error' ? 'border-[#efcfc4] bg-[#fff4ef]' : refundState.phase === 'done' ? 'border-[#cfe1d4] bg-[#eef6ef]' : 'border-[#dce3dd] bg-[#f3f7f3]'}`} role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className={refundState.phase === 'error' ? 'text-[#a34b2c]' : 'text-[#3d5547]'}>{refundState.message}</span>
            {running && (
              <button type="button" onClick={onCancelRefund} className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs text-[#6b7770] hover:bg-[#e5ece6]">
                <XCircle size={14} />取消
              </button>
            )}
          </div>
          {running && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#dde6de]">
              <div className="h-full rounded-full bg-[#4b8a64] transition-all duration-300" style={{ width: `${percent}%` }} />
            </div>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1 px-5 py-3 text-xs text-[#7f8a83] sm:flex-row sm:items-center sm:justify-between md:px-6">
        <span>共找到 {orders.length} 笔订单 · 计入成本合计 <strong className="font-semibold text-[#3d4b43]">{money(totalCost)}</strong></span>
        <span>{costBasisLabel(costSettings)}{costSettings.mode === 'true' ? '（购卡充值单不重复计入）' : ''}</span>
      </div>
      <OrdersTable key={`${filters.query}-${filters.status}-${filters.period}-${filters.orderType}-${filters.account || 'all'}`} orders={orders} onSelect={onSelect} costSettings={costSettings} />
    </section>
  )
}
