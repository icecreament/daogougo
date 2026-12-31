import { ArrowUpRight, CalendarDays, CircleDollarSign, ListChecks, Package } from 'lucide-react'
import type { CostSettings, JdAccount, Order } from '@/types/order'
import { costBasisLabel, money, monthlyCosts, number, orderCardFundTotal, orderCost, orderQuantity, topShops, validCostOrders } from '@/lib/orders'
import { computeAccountSummaries } from '@/lib/accounts'
import { OrdersTable } from '@/components/OrdersTable'

interface OverviewProps {
  orders: Order[]
  onSelect: (order: Order) => void
  onViewOrders: () => void
  costSettings: CostSettings
  accounts?: Pick<JdAccount, 'id' | 'label'>[]
}

export function Overview({ orders, onSelect, onViewOrders, costSettings, accounts = [] }: OverviewProps) {
  const accountSummaries = computeAccountSummaries(orders, accounts, costSettings)
  const valid = validCostOrders(orders, costSettings)
  const total = valid.reduce((sum, order) => sum + orderCost(order, costSettings), 0)
  const cardFundTotal = costSettings.mode === 'true' ? valid.reduce((sum, order) => sum + orderCardFundTotal(order), 0) : 0
  const excludedCount = orders.filter((order) => !valid.includes(order)).length
  const units = valid.reduce((sum, order) => sum + orderQuantity(order), 0)
  const average = valid.length ? total / valid.length : 0
  const months = monthlyCosts(orders, costSettings)
  const maxMonth = Math.max(...months.map((item) => item.cost), 1)
  const shops = topShops(orders, costSettings)
  const maxShop = Math.max(...shops.map((item) => item.cost), 1)

  const stats = [
    { label: '累计采购成本', value: money(total), note: cardFundTotal > 0 ? `其中 E卡/购物金 ${money(cardFundTotal)}` : `${excludedCount} 笔取消或充值单未计入`, icon: CircleDollarSign },
    { label: '有效订单', value: number(valid.length), note: `${excludedCount} 笔取消或充值单未计入`, icon: ListChecks },
    { label: '采购商品', value: `${number(units)} 件`, note: `${valid.reduce((sum, order) => sum + order.items.length, 0)} 条商品明细`, icon: Package },
    { label: '单均成本', value: money(average), note: `${costSettings.mode === 'true' ? '真实成本' : '在线实付'} ÷ 有效订单`, icon: CalendarDays },
  ]

  return (
    <div className="space-y-6">
      <section aria-label="成本摘要" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {stats.map(({ label, value, note, icon: Icon }, index) => (
          <article key={label} className={`rounded-xl border bg-[#fbfcf9] p-4 md:p-5 ${index === 0 ? 'border-[#d8dfd9]' : 'border-[#e3e7e2]'}`}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#69756e] md:text-sm">{label}</p>
              <Icon size={17} className={index === 0 ? 'text-[#e46445]' : 'text-[#8a958e]'} />
            </div>
            <p className="mt-3 truncate font-display text-xl font-bold tracking-tight text-[#202c26] md:text-[28px]" title={value}>{value}</p>
            <p className="mt-1 hidden text-xs text-[#89928d] sm:block">{note}</p>
          </article>
        ))}
      </section>

      <section className="grid gap-5 xl:grid-cols-[1.65fr_1fr]">
        <article className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-5 md:p-6">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-[#26322c]">采购成本走势</h2>
              <p className="mt-1 text-xs text-[#849089]">近 6 个有订单月份 · {costBasisLabel(costSettings)}</p>
            </div>
            <span className="rounded-md bg-[#eef2ed] px-2.5 py-1 text-xs text-[#65736b]">人民币</span>
          </div>
          <div className="mt-7 flex h-52 items-end gap-3 md:gap-5" role="img" aria-label={months.map((item) => `${item.label}成本${money(item.cost)}`).join('，')}>
            {months.length ? months.map((item) => (
              <div key={item.month} className="flex h-full min-w-0 flex-1 flex-col justify-end gap-2 text-center">
                <span className="truncate font-display text-[10px] font-semibold text-[#6b7770] md:text-xs">{money(item.cost).replace('CN¥', '¥')}</span>
                <div className="relative mx-auto flex w-full max-w-14 flex-1 items-end rounded-t-md bg-[#f0f2ee]">
                  <div className="w-full rounded-t-md bg-[#315c4b] transition-[height] duration-200 hover:bg-[#e46445]" style={{ height: `${Math.max(8, (item.cost / maxMonth) * 100)}%` }} />
                </div>
                <span className="text-xs text-[#7e8983]">{item.label}</span>
              </div>
            )) : <p className="m-auto text-sm text-[#89938e]">同步订单后生成成本走势</p>}
          </div>
        </article>

        <article className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-5 md:p-6">
          <div>
            <h2 className="font-display text-base font-bold text-[#26322c]">店铺成本排行</h2>
            <p className="mt-1 text-xs text-[#849089]">快速定位主要采购渠道</p>
          </div>
          <div className="mt-6 space-y-5">
            {!shops.length && <p className="text-sm text-[#89938e]">同步或导入订单后展示店铺排行</p>}
            {shops.map((shop, index) => (
              <div key={shop.name}>
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="truncate text-[#4c5952]" title={shop.name}><span className="mr-2 font-display font-bold text-[#9aa39e]">{index + 1}</span>{shop.name}</span>
                  <span className="shrink-0 font-display font-semibold text-[#34423a]">{money(shop.cost)}</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#edf0ec]">
                  <div className="h-full rounded-full bg-[#91aa9b]" style={{ width: `${(shop.cost / maxShop) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-6 border-t border-[#e8ece7] pt-4 text-xs leading-5 text-[#8a948e]">
            {costSettings.mode === 'true' ? '真实成本口径：在线实付 + E卡 + 购物金，购卡充值单不重复计入。' : '在线实付口径：仅按现金实付统计，含购卡充值现金支出。'}
          </p>
        </article>
      </section>

      {accountSummaries.length > 1 && (
        <section aria-label="分账号成本" className="rounded-xl border border-[#e0e5df] bg-[#fbfcf9] p-5 md:p-6">
          <h2 className="font-display text-base font-bold text-[#26322c]">分账号成本汇总</h2>
          <p className="mt-1 text-xs text-[#849089]">各账号独立归集，上方累计采购成本为全部账号合计</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {accountSummaries.map((item) => (
              <div key={item.key || 'default'} className="rounded-lg border border-[#e5eae4] bg-white p-4">
                <p className="truncate text-sm font-semibold text-[#33423a]" title={item.label}>{item.label}</p>
                <p className="mt-2 font-display text-xl font-bold text-[#202c26]">{money(item.cost)}</p>
                <p className="mt-1 text-xs text-[#849089]">{item.validCount} 笔有效订单 · 共 {item.orderCount} 笔已同步</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="overflow-hidden rounded-xl border border-[#e0e5df] bg-[#fbfcf9]">
        <div className="flex items-center justify-between px-5 py-4 md:px-6">
          <div>
            <h2 className="font-display text-base font-bold text-[#26322c]">最近订单</h2>
            <p className="mt-1 text-xs text-[#849089]">点击订单查看商品、卡券抵扣与成本明细</p>
          </div>
          <button type="button" onClick={onViewOrders} className="flex min-h-11 cursor-pointer items-center gap-1 rounded-lg px-3 text-sm font-medium text-[#365f4e] transition-colors hover:bg-[#edf2ed] focus-visible:outline-2 focus-visible:outline-[#ef6848]">
            查看全部 <ArrowUpRight size={16} />
          </button>
        </div>
        <OrdersTable orders={orders.slice(0, 5)} onSelect={onSelect} compact pagination={false} costSettings={costSettings} />
      </section>
    </div>
  )
}
