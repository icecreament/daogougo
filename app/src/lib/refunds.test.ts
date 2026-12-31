import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '@/types/order'
import { allocateOrderCost, countsTowardCost, orderCost, validCostOrders } from '@/lib/orders'
import {
  applyRefundReconciliation,
  isEffectiveAfsTicket,
  parseAllRepairsPage,
  parseGetOrderInfo,
  parseCashPaidFromPayDetail,
  parseOrderListOrders,
  parseRepairOrderListPage,
  runRefundReconciliation,
  sumCompletedCashRefunds,
} from '@/lib/refunds'

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: '1',
    parentId: '0',
    shopName: '测试店',
    orderType: 'normal',
    items: [
      { productId: 'A1', name: '主机', quantity: 1 },
      { productId: 'B2', name: '恒温杯', quantity: 1 },
    ],
    actualPayment: 959.23,
    productTotal: 1502.97,
    shipping: 0,
    beanDeduction: 0,
    paymentMethod: '在线支付',
    paymentTime: '',
    orderedAt: '2026-10-30 21:03:24',
    status: '已完成',
    detailStatus: '成功',
    source: 'jd',
    updatedAt: '',
    ...overrides,
  }
}

describe('官方退款明细解析', () => {
  it('只累计退款完成的真钱腿，排除券腿、补贴腿和退款中腿（恒温杯 195.69）', () => {
    const cupChildResp = {
      newRefund: true,
      newRefundDetailList: [
        { orderId: '3667405007740788', payType: 6, payWay: '快捷', refundAmount: '195.69', refundStatus: 2, refType: 427 },
        { orderId: '3667405007740788', payType: 42, payWay: '优惠券', refundAmount: '0', refundStatus: 2, refType: 427 },
        { orderId: '3667405007740788', payType: 505, payWay: '限时补贴', refundAmount: '0', refundStatus: 2, refType: 427 },
        { orderId: '3667405007740788', payType: 6, payWay: '快捷', refundAmount: '50.00', refundStatus: 1, refType: 430 },
      ],
    }
    expect(sumCompletedCashRefunds(cupChildResp)).toBe(195.69)
    expect(orderCost(makeOrder({ refundAmount: 195.69 }))).toBe(763.54)
  })

  it('支持双重 JSON 字符串和 payAndRefundDetails 嵌套结构，排除非零券/补贴腿', () => {
    const wrapped = JSON.stringify(JSON.stringify({
      payAndRefundDetails: [{ newRefundDetailList: [
        { payType: 6, payWay: '快捷', refundAmount: '100.00', refundStatus: 2 },
        { payType: 42, payWay: '优惠券', refundAmount: '20', refundStatus: 2 },
        { payType: 7, payWay: '限时补贴', refundAmount: '5', refundStatus: 2 },
      ] }],
    }))
    expect(sumCompletedCashRefunds(wrapped)).toBe(100)
    expect(sumCompletedCashRefunds({ flag: true, payAndRefundDetails: [] })).toBe(0)
  })
})

describe('售后记录 HTML 与订单列表解析', () => {
  it('从售后记录行提取 data-orderId / data-wareId 和真实状态，不受操作列「取消退货」按钮干扰', () => {
    const html = `<html><body>
      <table><thead><tr><th>编号</th></tr></thead>
      <tbdoy>
      <tr><td><input name="serviceIdArr" type="hidden" value="1071710501993577" data-orderId="3699405009276085" data-wareId="10240299612459"/><a href="//myjd.jd.com/afs/view/detailById.action?afsServiceId=1071710501993577">1071710501993577</a></td>
      <td>3699405009276085</td><td><div class="p-name"><a id="pName-1071710501993577" href="//item.jd.com/10240299612459.html">鼠标 Pro</a></div></td>
      <td>2026-12-19</td><td>已完成</td><td><a href="#">查看</a> | <a>取消退货</a></td></tr>
      <tr><td><input data-wareId="1002" data-orderId="3438405019872199" value="1043800500048412" name="serviceIdArr"/></td>
      <td>3438405019872199</td><td>牛肉堡</td><td>2026-03-15</td><td>服务单取消</td><td>取消退货</td></tr>
      </tbdoy></table>
      <a class="next" href="//myjd.jd.com/afs/list/allRepairs.action?dateType=0&amp;stateType=0&amp;page=2">下一页</a>
    </body></html>`
    const { tickets, maxPage } = parseAllRepairsPage(html)
    expect(maxPage).toBe(2)
    expect(tickets).toHaveLength(2)
    expect(tickets[0]).toMatchObject({ serviceId: '1071710501993577', orderId: '3699405009276085', wareId: '10240299612459', status: '已完成' })
    expect(isEffectiveAfsTicket(tickets[0])).toBe(true)
    expect(isEffectiveAfsTicket(tickets[1])).toBe(false)
  })

  it('解析已取消列表（含子单 parentId 与 SKU）及 getOrderInfo 返回', () => {
    const listJson = { data: { totalNum: 10, orderList: [{ orderId: '3615405008714825', parentId: '3615405012240110', wareList: [{ productId: 11356010937 }] }] } }
    const parsed = parseOrderListOrders(listJson)
    expect(parsed.totalNum).toBe(10)
    expect(parsed.orders[0]).toEqual({ orderId: '3615405008714825', parentId: '3615405012240110', skus: ['11356010937'] })
    expect(parseGetOrderInfo('{"id":"3667405007740788","parentId":"3667405007756316","splitType":2}')).toEqual({ id: '3667405007740788', parentId: '3667405007756316', splitType: 2 })
  })

  it('从子单支付明细只提取银行卡现金腿（payType=6），剔除券/立减/平台补贴科目', () => {
    const legs787 = [
      { payType: 505, payMoney: 93.2 },
      { payType: 42, payMoney: 7.75 },
      { payType: 42, payMoney: 139.52 },
      { payType: 6, payMoney: 743.71, payEnum: 1408 },
      { payType: 19, payMoney: 5.81, payEnum: 8064 },
    ]
    expect(parseCashPaidFromPayDetail(legs787)).toBe(743.71)
    expect(parseCashPaidFromPayDetail(null)).toBeNull()
    expect(parseCashPaidFromPayDetail('[]')).toBe(0)
  })
})

describe('自动退款写回规则', () => {
  it('AFS 退款按精确金额扣总成本并匹配 SKU 分摊为 0', () => {
    const order = makeOrder({ id: '3438405019872199', actualPayment: 59.8 })
    const res = applyRefundReconciliation([order], {
      orderIds: [order.id],
      refundByOrderId: new Map([[order.id, 12.42]]),
      afsTickets: [{ serviceId: '1', orderId: order.id, wareId: 'B2', status: '已完成', date: '', productName: '' }],
      childContributions: [],
      childIdsByParent: new Map(),
    })
    const next = res.orders[0]
    expect(next.refundAmount).toBe(12.42)
    expect(next.refundAuto).toBe(true)
    expect(next.refundedSkus).toEqual(['B2'])
    expect(orderCost(next)).toBeCloseTo(47.38, 2)
    expect(countsTowardCost(next)).toBe(true)
    const alloc = allocateOrderCost(next)
    expect(alloc.find((i) => i.productId === 'B2')?.allocatedCost).toBe(0)
    expect(alloc.find((i) => i.productId === 'A1')?.allocatedCost).toBeCloseTo(47.38, 2)
  })

  it('隐藏拆分子单退款自动归并到父单，写入子单号并避免与独立子单重复扣减', () => {
    const parent = makeOrder({ id: '3667405007756316', actualPayment: 959.23 })
    // 场景 1：子单不在列表（恒温杯子单 3667405007740788）
    const hidden = applyRefundReconciliation([parent], {
      orderIds: [parent.id],
      refundByOrderId: new Map([[parent.id, 0], ['3667405007740788', 195.69]]),
      afsTickets: [],
      childContributions: [{ childId: '3667405007740788', parentId: parent.id, skus: ['B2'], refundAmount: 195.69 }],
      childIdsByParent: new Map([[parent.id, ['3667405007740787', '3667405007740788']]]),
    }).orders[0]
    expect(hidden.refundAmount).toBe(195.69)
    expect(hidden.refundedSkus).toContain('B2')
    expect(hidden.subOrderIds).toEqual(['3667405007740787', '3667405007740788'])
    expect(orderCost(hidden)).toBe(763.54)

    // 场景 2：子单本身已在订单列表 → 退款只记在子单上，不重复加到父单
    const childStandalone = makeOrder({ id: 'C99', parentId: parent.id, items: [{ productId: 'B2', name: '恒温杯', quantity: 1 }], actualPayment: 200 })
    const both = applyRefundReconciliation([parent, childStandalone], {
      orderIds: [parent.id, 'C99'],
      refundByOrderId: new Map([[parent.id, 0], ['C99', 200]]),
      afsTickets: [],
      childContributions: [{ childId: 'C99', parentId: parent.id, skus: ['B2'], refundAmount: 200 }],
      childIdsByParent: new Map(),
    })
    expect(both.orders.find((o) => o.id === parent.id)?.refundAmount).toBeUndefined()
    expect(both.orders.find((o) => o.id === 'C99')?.refundAmount).toBe(200)
    expect(validCostOrders(both.orders).map((o) => o.id)).toEqual([parent.id])
  })

  it('拆分子单场景优先使用真实现金支出基数 paidCashAmount，恒温杯净成本精确为 743.71', () => {
    const parent = makeOrder({ id: '3667405007756316', actualPayment: 959.23, refundAmount: 195.69, paidCashAmount: 939.40, refundedSkus: ['B2'] })
    expect(orderCost(parent)).toBe(743.71)
    expect(countsTowardCost(parent)).toBe(true)
    const alloc = allocateOrderCost(parent)
    expect(alloc[1].allocatedCost).toBe(0)
    expect(alloc[0].allocatedCost).toBe(743.71)

    const applied = applyRefundReconciliation([makeOrder({ id: '3667405007756316', actualPayment: 959.23 })], {
      orderIds: ['3667405007756316'],
      refundByOrderId: new Map([['3667405007756316', 0], ['3667405007740788', 195.69]]),
      afsTickets: [],
      childContributions: [{ childId: '3667405007740788', parentId: '3667405007756316', skus: ['B2'], refundAmount: 195.69 }],
      childIdsByParent: new Map([['3667405007756316', ['3667405007740787', '3667405007740788']]]),
      paidCashBaseByOrderId: new Map([['3667405007756316', 939.40]]),
    }).orders[0]
    expect(applied.paidCashAmount).toBe(939.40)
    expect(applied.refundAmount).toBe(195.69)
    expect(orderCost(applied)).toBe(743.71)
  })

  it('不覆盖手动退款、不清空已有退款，且单品部分退款不误判全额退款', () => {
    const manual = makeOrder({ id: 'M1', refundManual: true, refundAmount: 50 })
    const keepExisting = makeOrder({ id: 'K1', refundAmount: 195.69, refundedSkus: ['B2'] })
    const singlePartial = makeOrder({ id: 'S1', actualPayment: 100, items: [{ productId: 'A1', name: '单品', quantity: 1 }] })
    const res = applyRefundReconciliation([manual, keepExisting, singlePartial], {
      orderIds: ['K1', 'S1', 'M1'],
      refundByOrderId: new Map([['K1', 0], ['S1', 20], ['M1', 10]]),
      afsTickets: [{ serviceId: '9', orderId: 'S1', wareId: 'A1', status: '已完成', date: '', productName: '' }],
      childContributions: [],
      childIdsByParent: new Map(),
    })
    const [m, k, s] = res.orders
    expect(m.refundAmount).toBe(50)
    expect(k.refundAmount).toBe(195.69)
    expect(s.refundAmount).toBe(20)
    expect(s.refundedSkus).toEqual(['A1'])
    expect(countsTowardCost(s)).toBe(true)
    expect(orderCost(s)).toBe(80)
    expect(allocateOrderCost(s)[0].allocatedCost).toBe(80)
  })
})

function repairOrderPageHtml(pageRows: Array<{ orderId: string; skus: string[] }>, maxPage: number) {
  const rowsHtml = pageRows.map((r) => `<tr>
    <td><a target="_blank" href="http://order.jd.com/center/itemPage.action?orderid=${r.orderId}&PassKey=PK"> ${r.orderId} </a>
      <input type="hidden" name="orderId" value="${r.orderId}" />
      <input type="hidden" name="orderIdStr" value="111111,222222," />
    </td>
    <td><ul>${r.skus.map((sku) => `<li><div class="btns" id="${r.orderId}-${sku}">
      <div class="btns" id="${r.orderId}-${sku}-SQ"></div>
      <a href="//myjd.jd.com/afs/service/apply.action?wareId=${sku}&orderId=${r.orderId}&PassKey=X">申请</a>
    </div></li>`).join('')}</ul></td>
    <td><div class="ftx03">2026-10-30 <br /> 21:03:24</div></td>
  </tr>`).join('')
  const pagesHtml = Array.from({ length: maxPage }, (_, i) => `<a href="//myjd.jd.com/repair/orderlist.action?date=0&amp;page=${i + 1}">${i + 1}</a>`).join('')
  return `<html><body><table><tbody>${rowsHtml}</tbody></table><div class="pagin">${pagesHtml}</div></body></html>`
}

describe('售后订单列表解析与从零拆分子单发现', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('parseRepairOrderListPage 提取子单行 orderId 与 SKU，不受 orderIdStr 或 -SQ 后缀干扰', () => {
    const html = repairOrderPageHtml([
      { orderId: '3667405007740787', skus: ['10211690437805'] },
      { orderId: '3667405007740788', skus: ['10211690873619'] },
    ], 8)
    const parsed = parseRepairOrderListPage(html)
    expect(parsed.maxPage).toBe(8)
    expect(parsed.rows).toEqual([
      { orderId: '3667405007740787', skus: ['10211690437805'], date: '2026-10-30' },
      { orderId: '3667405007740788', skus: ['10211690873619'], date: '2026-10-30' },
    ])
  })

  it('清空缓存后从零自动核对：能从售后订单列表发现隐藏子单 788 并扣除恒温杯退款与标记 SKU', async () => {
    const listeners = new Map<string, Set<(e: unknown) => void>>()
    const origin = 'http://localhost:7100'
    const win: Record<string, unknown> = {
      location: { origin },
      setInterval: (cb: () => void) => globalThis.setInterval(cb, 5) as unknown as number,
      clearInterval: (id: number) => globalThis.clearInterval(id),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => listeners.get(type)?.delete(fn),
    }
    const emitMessage = (data: unknown) => {
      const ev = { type: 'message', origin, source: win, data }
      for (const fn of listeners.get('message') || []) fn(ev)
    }
    const p1Html = repairOrderPageHtml([
      { orderId: '3700000000000001', skus: ['99999999'] }, // 无关普通订单行，SKU 不匹配应被预过滤
      { orderId: '3667405007740788', skus: ['10211690873619'] }, // 隐藏恒温杯子单
    ], 2)

    win.dispatchEvent = (event: { type: string; detail?: Record<string, unknown> }) => {
      if (event.type !== 'DAOGOU_BRIDGE_COMMAND') return true
      const detail = event.detail || {}
      if (detail.type === 'DAOGOU_EXTENSION_PING') {
        emitMessage({ type: 'DAOGOU_EXTENSION_READY', bridgeId: 'b-test', extensionId: 'ext', payload: { version: '0.5.1' } })
        return true
      }
      if (detail.type === 'DAOGOU_REFUND_FETCH') {
        const opts = (detail.options || {}) as { urls?: string[] }
        const pages = (opts.urls || []).map((u) => ({
          requestedUrl: u,
          finalUrl: u,
          status: 200,
          html: u.includes('repair/orderlist.action') ? p1Html : '<html><body></body></html>',
        }))
        queueMicrotask(() => emitMessage({ type: 'DAOGOU_REFUND_RESULT', bridgeId: 'b-test', payload: { ok: true, pages } }))
        return true
      }
      if (detail.type === 'DAOGOU_ORDER_API') {
        const batchResults: Record<string, unknown> = {}
        for (const call of (detail.calls as Array<Record<string, unknown>>) || []) {
          const data = (call.data || {}) as Record<string, unknown>
          let json: unknown = null
          if (call.functionId === 'pcorder_center_list' || call.functionId === 'pcorder_center_recycle') json = { data: { orderList: [], totalNum: 0 } }
          else if (call.functionId === 'pcorderop_getOrderInfo') {
            const oid = String(data.orderid || '')
            if (oid === '3667405007740788') json = { id: oid, parentId: '3667405007756316', splitType: 2 }
            else json = { id: oid, parentId: '0', splitType: 0 }
          } else if (call.functionId === 'pcorderop_getPayDetail') json = null
          else if (call.functionId === 'pcdetail_queryRefundOrderInfo') {
            json = String(data.orderId) === '3667405007740788'
              ? { newRefund: true, newRefundDetailList: [
                  { orderId: '3667405007740788', payType: 42, payWay: '优惠券', refundAmount: '0', refundStatus: 2 },
                  { orderId: '3667405007740788', payType: 6, payWay: '快捷', refundAmount: '195.69', refundStatus: 2 },
                  { orderId: '3667405007740788', payType: 505, payWay: '限时补贴', refundAmount: '0', refundStatus: 2 },
                ] }
              : { flag: true, payAndRefundDetails: [] }
          }
          batchResults[String(call.id)] = { ok: true, result: { status: 200, json } }
        }
        const responsePayload = { ok: true, requestId: detail.requestId, batchResults }
        queueMicrotask(() => emitMessage({ type: 'DAOGOU_ORDER_API_RESULT', bridgeId: 'b-test', payload: responsePayload }))
        return true
      }
      return true
    }
    vi.stubGlobal('window', win)
    vi.stubGlobal('CustomEvent', class {
      type: string
      detail: unknown
      constructor(type: string, init?: { detail?: unknown }) { this.type = type; this.detail = init?.detail }
    })

    const cleanOrder = makeOrder({
      id: '3667405007756316',
      actualPayment: 959.23,
      items: [
        { productId: '10211690437805', name: '孕贝三合一喂养台', quantity: 1 },
        { productId: '10211690873619', name: '孕贝可烧开便携式恒温杯', quantity: 1 },
      ],
      refundAmount: undefined,
      refundedSkus: undefined,
      subOrderIds: undefined,
    })
    expect(orderCost(cleanOrder)).toBe(959.23)

    const result = await runRefundReconciliation({ orders: [cleanOrder] })
    const next = result.orders.find((o) => o.id === cleanOrder.id)!
    expect(next.subOrderIds).toContain('3667405007740788')
    expect(next.refundAmount).toBe(195.69)
    expect(next.refundedSkus).toContain('10211690873619')
    expect(next.refundedSkus).not.toContain('10211690437805')
    expect(orderCost(next)).toBeLessThan(959.23)
    expect(orderCost(next)).toBeCloseTo(959.23 - 195.69, 2)
  })
})
