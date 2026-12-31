import * as Dialog from '@radix-ui/react-dialog'
import { ExternalLink, X } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import type { CostSettings, Order, OrderType } from '@/types/order'
import { allocateOrderCost, countsTowardCost, isCancelled, isCardTopUpOrder, money, orderCost, orderQuantity, orderTypeLabel, orderTypeOf } from '@/lib/orders'
import { ProductImage } from '@/components/ProductImage'

interface PaymentPatch {
  eCardPayment?: number
  fundPayment?: number
  refundAmount?: number
  refundedSkus?: string[]
}

interface OrderDetailProps {
  order: Order | null
  onClose: () => void
  onSetOrderType?: (orderId: string, override: OrderType | null) => void
  costSettings: CostSettings
  onUpdatePayments: (orderId: string, patch: PaymentPatch) => void
}

function AmountField({ label, value, onCommit }: { label: string; value: number; onCommit: (next: number) => void }) {
  const [draft, setDraft] = useState(value ? String(value) : '')

  const commit = () => {
    const parsed = Number(draft.trim() || '0')
    const next = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0
    setDraft(next ? String(next) : '')
    if (next !== value) onCommit(next)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
  }

  return (
    <label className="flex min-w-0 items-center justify-between gap-2 overflow-hidden rounded-lg bg-white px-3 py-2 text-xs text-[#5c6761]">
      <span className="shrink-0">{label}</span>
      <span className="flex shrink-0 items-center gap-1">
        <span className="text-[#89938e]">¥</span>
        <input
          type="number"
          min="0"
          step="0.01"
          aria-label={label}
          value={draft}
          placeholder="0.00"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={onKeyDown}
          className="h-8 w-20 shrink-0 rounded-md border border-[#dbe1da] bg-white px-2 text-right font-mono text-xs text-[#25302b] outline-none focus:border-[#5b836b]"
        />
      </span>
    </label>
  )
}

export function OrderDetail({ order, onClose, onSetOrderType, costSettings, onUpdatePayments }: OrderDetailProps) {
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  return (
    <>
      <Dialog.Root open={Boolean(order)} onOpenChange={(open) => { if (!open) { setPreview(null); onClose() } }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[#111a16]/45 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
          {order && (
            <Dialog.Content className="fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col overflow-y-auto bg-[#fbfcf9] shadow-2xl focus:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right">
              <header className="flex items-start justify-between border-b border-[#e1e6e0] px-6 py-6 md:px-8">
                <div>
                  <Dialog.Title className="font-display text-xl font-bold text-[#233029]">订单成本明细</Dialog.Title>
                  <Dialog.Description className="mt-2 font-mono text-xs tracking-wide text-[#7d8882]">订单号 {order.id}</Dialog.Description>
                  {order.accountLabel && <p className="mt-1.5 text-xs font-medium text-[#466b56]">所属账号：{order.accountLabel}</p>}
                </div>
                <Dialog.Close asChild>
                  <button type="button" aria-label="关闭订单详情" className="grid size-11 cursor-pointer place-items-center rounded-lg text-[#65716a] hover:bg-[#edf1ec] focus-visible:outline-2 focus-visible:outline-[#ef6848]"><X size={20} /></button>
                </Dialog.Close>
              </header>

              <div className="flex-1 space-y-7 px-6 py-6 md:px-8">
                <section className="grid grid-cols-2 gap-5">
                  <div><p className="text-xs text-[#89938d]">{costSettings.mode === 'true' ? '真实成本' : '在线实付成本'}</p><p className="mt-1 font-display text-3xl font-bold text-[#26342c]">{money(orderCost(order, costSettings))}</p></div>
                  <div><p className="text-xs text-[#89938d]">计入采购成本</p><p className={`mt-2 text-sm font-semibold ${countsTowardCost(order, costSettings) ? 'text-[#32704f]' : 'text-[#8a948e]'}`}>{countsTowardCost(order, costSettings) ? '是，按当前口径计入' : isCancelled(order) ? '否，已取消或退款完成' : (order.refundAmount || 0) > 0 ? '否，已全额退款' : '否，购卡充值单不重复计'}</p></div>
                </section>

                <section className="rounded-xl border border-[#e2e7e1] bg-[#f3f6f2] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                    <h3 className="text-sm font-semibold text-[#37443d]">支付构成</h3>
                    <span className="text-xs text-[#87928b]">E卡 / 购物金 / 退款可直接修改（回车或点外部保存）</span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="flex min-w-0 items-center justify-between rounded-lg bg-white px-3 py-2 text-xs text-[#5c6761]">
                      <span className="shrink-0">在线实付</span>
                      <span className="font-mono font-semibold text-[#25302b]">{money(order.actualPayment)}</span>
                    </div>
                    <AmountField key={`e-${order.id}-${order.eCardPayment || 0}`} label="京东E卡 / 礼品卡" value={order.eCardPayment || 0} onCommit={(next) => onUpdatePayments(order.id, { eCardPayment: next })} />
                    <AmountField key={`f-${order.id}-${order.fundPayment || 0}`} label="购物金 / 超市卡" value={order.fundPayment || 0} onCommit={(next) => onUpdatePayments(order.id, { fundPayment: next })} />
                    <AmountField key={`r-${order.id}-${order.refundAmount || 0}`} label="已退款金额" value={order.refundAmount || 0} onCommit={(next) => onUpdatePayments(order.id, { refundAmount: next })} />
                    {order.paidCashAmount !== undefined && (
                      <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs text-[#5c6761] sm:col-span-2">
                        <span>真实支出基数（已剔除不退补贴/立减 {money(Math.max(0, order.actualPayment - order.paidCashAmount))}）</span>
                        <span className="font-mono font-semibold text-[#25302b]">{money(order.paidCashAmount)}</span>
                      </div>
                    )}
                  </div>
                  <p className="mt-3 text-xs leading-5 text-[#87928b]">
                    {(order.paymentManual || order.refundManual) ? '手动填写的数值已优先锁定，重新同步订单不会覆盖。' : '助手已通过支付明细自动读取 E卡/购物金金额；部分退款会自动从成本扣除退款金额，也可手动修正。'}
                    {isCardTopUpOrder(order) ? ' 此订单识别为购卡/充值单：真实成本口径下不计入合计，避免与后续用卡消费重复计算。' : ''}
                    {order.paidCashAmount !== undefined ? ' 本单发生过拆分子单，成本基数按子单银行卡实付腿汇总，平台补贴等非现金立减不计入支出。' : ''}
                  </p>
                </section>

                <section className="border-y border-[#e3e7e2] py-5">
                  <h3 className="text-sm font-semibold text-[#37443d]">订单信息</h3>
                  <dl className="mt-4 grid grid-cols-[88px_1fr] gap-y-3 text-sm">
                    <dt className="text-[#89938d]">订单类型</dt>
                    <dd className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${orderTypeOf(order) === 'takeout' ? 'bg-[#fff0e6] text-[#b74a20]' : 'bg-[#eaf1ec] text-[#35664b]'}`}>{orderTypeLabel(orderTypeOf(order))}</span>
                      <select
                        aria-label="手动修改订单类型"
                        value={order.orderTypeOverride ?? 'auto'}
                        onChange={(event) => {
                          const value = event.target.value
                          onSetOrderType?.(order.id, value === 'auto' ? null : value as OrderType)
                        }}
                        className="h-7 cursor-pointer rounded-md border border-[#dbe1da] bg-white px-1.5 text-xs text-[#5c6761] outline-none focus:border-[#668b75]"
                      >
                        <option value="auto">自动识别</option>
                        <option value="takeout">手动：京东外卖</option>
                        <option value="normal">手动：普通商品</option>
                      </select>
                    </dd>
                    <dt className="text-[#89938d]">店铺</dt><dd className="text-[#4a5750]">{order.shopName}</dd>
                    <dt className="text-[#89938d]">下单时间</dt><dd className="text-[#4a5750]">{order.orderedAt || '—'}</dd>
                    <dt className="text-[#89938d]">支付方式</dt><dd className="text-[#4a5750]">{order.paymentMethod || '—'}</dd>
                    <dt className="text-[#89938d]">订单状态</dt><dd className="text-[#4a5750]">{order.status}</dd>
                    <dt className="text-[#89938d]">商品总价</dt><dd className="text-[#4a5750]">{order.productTotal ? money(order.productTotal) : '未补充详情'}</dd>
                    <dt className="text-[#89938d]">运费 / 京豆</dt><dd className="text-[#4a5750]">{money(order.shipping)} / {money(order.beanDeduction)}</dd>
                    {order.detailUrl && <><dt className="text-[#89938d]">京东详情页</dt><dd><a href={order.detailUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-[#35664f] hover:underline">打开原订单详情核对 <ExternalLink size={12} /></a></dd></>}
                  </dl>
                </section>

                <section>
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#37443d]">商品明细 · {orderQuantity(order)} 件</h3>
                    <span className="text-xs text-[#89938d]">{order.refundedSkus?.length ? '已标记退款商品分摊为 ¥0，剩余计入未退款商品' : '按件数均摊估算'}</span>
                  </div>
                  <div className="mt-4 space-y-4">
                    {allocateOrderCost(order, costSettings).map((item, index) => {
                      const isRefundedItem = Boolean(order.refundedSkus?.includes(item.productId))
                      return (
                        <div key={`${item.productId}-${index}`} className={`rounded-lg border p-4 ${isRefundedItem ? 'border-[#d8ddd9] bg-[#f6f7f6]' : 'border-[#e2e7e1]'}`}>
                          <div className="flex items-start gap-4">
                            <ProductImage src={item.imageUrl} alt={item.name} showHint onPreview={(src) => setPreview({ src, alt: item.name })} className="size-24 shrink-0 rounded-lg border border-[#e5e9e3]" />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium leading-6 text-[#35423b]">{item.name}</p>
                              <p className="mt-1 font-mono text-[11px] text-[#909a94]">SKU {item.productId || '—'}</p>
                              {isRefundedItem && <span className="mt-2 inline-flex rounded-md bg-[#e6ebe7] px-2 py-0.5 text-xs font-medium text-[#58655d]">该商品已退款，不计成本</span>}
                              <div className="mt-3 flex items-end justify-between gap-3">
                                <span className="text-xs text-[#7f8a84]">数量 × {item.quantity}</span>
                                <span className="font-display text-sm font-bold text-[#2f3e35]">{money(item.allocatedCost ?? 0)}</span>
                              </div>
                            </div>
                          </div>
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            {item.productUrl ? <a href={item.productUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-[#35664f] hover:underline">查看京东商品 <ExternalLink size={13} /></a> : <span />}
                            <button
                              type="button"
                              onClick={() => {
                                const current = order.refundedSkus || []
                                const nextSkus = isRefundedItem ? current.filter((sku) => sku !== item.productId) : [...current, item.productId]
                                onUpdatePayments(order.id, { refundedSkus: nextSkus })
                              }}
                              className={`inline-flex min-h-9 cursor-pointer items-center rounded-md px-3 text-xs font-medium transition ${isRefundedItem ? 'bg-[#e2e8e3] text-[#3c4b42] hover:bg-[#d5ded8]' : 'bg-[#f3f5f2] text-[#7a8780] hover:bg-[#e8efea] hover:text-[#2f5c45]'}`}
                            >
                              {isRefundedItem ? '取消退款标记' : '标记该商品已退款'}
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <p className="mt-4 text-xs leading-5 text-[#8b958f]">凑单后退掉某件商品时，点「标记该商品已退款」即可把它的成本分摊归零、只保留剩余商品成本；在上方「已退款金额」填入 App 里看到的实际退款金额后，订单总成本会按精确金额扣除。手动标记重新同步不会被覆盖。</p>
                </section>
              </div>
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[70] bg-[#111a16]/75 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
          {preview && (
            <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[80] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 rounded-xl bg-white p-4 shadow-2xl focus:outline-none">
              <Dialog.Title className="sr-only">{preview.alt}</Dialog.Title>
              <div className="flex items-center justify-between gap-4 pb-3"><p className="text-sm font-medium text-[#3d4a42]">{preview.alt}</p><Dialog.Close asChild><button type="button" aria-label="关闭大图" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-[#65716a] hover:bg-[#edf1ec]"><X size={20} /></button></Dialog.Close></div>
              <img src={preview.src} alt={preview.alt} referrerPolicy="no-referrer" className="max-h-[70dvh] w-full rounded-lg bg-white object-contain" />
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
