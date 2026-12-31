import { JSDOM } from 'jsdom'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

interface ParsedPage {
  orders: Array<Record<string, string>>
  totalPages: number | null
  hasNext: boolean
  hasEmptyState: boolean
  diagnostics: { modernCards: number; legacyGroups: number; parsedOrders: number }
}

const require = createRequire(import.meta.url)
const core = require(fileURLToPath(new URL('../../../jd-connector/jd-order-core.js', import.meta.url))) as {
  parsePage: (document: Document, url: string, range: string) => ParsedPage
  deductionByLabels: (text: string, labels: string[]) => string
}
const plan = require(fileURLToPath(new URL('../../../jd-connector/jd-sync-plan.js', import.meta.url))) as {
  buildDateRanges: (mode: string, year: number) => Array<{ label: string; value: string }>
  buildOrderUrl: (date: string, status: string, page: number) => string
}

const url = 'https://order.jd.com/center/list.action?d=1&s=4096&page=1'
const parse = (html: string) => core.parsePage(new JSDOM(html, { url }).window.document, url, '近三个月订单')

describe('当前京东新版订单卡片解析', () => {
  it('解析同一订单多个商品、实付金额、状态和数量', () => {
    const result = parse(`
      <div class="orderCard-b731ca">
        <div class="orderTime-4e"><div class="metaValue-799">2026-12-28 09:57:22</div></div>
        <div class="orderMetas-4f"><div class="metaLabel-23">订单号</div><div class="metaValue-799">1234567890123456</div></div>
        <span class="shopNames-53">小米京东自营旗舰店</span>
        <span class="statusText-ca">已完成</span>
        <div class="productItem-f5"><a href="https://item.jd.com/100123456.html"><h3 class="productTitle-aa">商品一</h3></a><div class="productImg-test"><img data-lazy-src="//img10.360buyimg.com/n5/goods-one.jpg" src="placeholder.png"></div><span class="countNum-dd">2</span></div>
        <div class="productItem-f5"><div class="productImg-test"><img src="https://img20.360buyimg.com/goods-two.jpg"></div><h3 class="productTitle-aa">商品二</h3><span class="countNum-dd">1</span></div>
        <div class="priceRow-56"><span class="priceSymbol-12">¥</span><span class="priceInteger-12">48</span><span class="priceDecimal-12">.39</span></div>
        <div class="paymentTypeName-40">在线支付</div>
        <a class="detailLink-11" href="https://order.jd.com/normal/item.action?orderid=1234567890123456">详情</a>
      </div>`)
    expect(result.orders).toHaveLength(1)
    expect(result.orders[0]).toMatchObject({ 订单编号: '1234567890123456', 实付金额: '48.39', 下单时间: '2026-12-28 09:57:22', 店铺名称: '小米京东自营旗舰店', 订单状态: '已完成' })
    const items = JSON.parse(result.orders[0]['商品明细JSON'])
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ 商品编号: '100123456', 商品名称: '商品一', 数量: '2', 商品图片: 'https://img10.360buyimg.com/n5/goods-one.jpg' })
    expect(items[1].商品图片).toBe('https://img20.360buyimg.com/goods-two.jpg')
    expect(result.diagnostics.modernCards).toBe(1)
    expect(result.orders[0]['订单类型']).toBe('普通商品')
  })

  it('识别新版卡片上的京东外卖标签，且不受普通商品标题干扰', () => {
    const takeout = parse(`
      <div class="orderCard-b731ca">
        <div class="orderMetas-4f"><div class="metaValue-799">1234567890123999</div></div>
        <span class="shopNames-53">某餐饮店</span><span class="tag-abc">京东外卖</span>
        <span class="statusText-ca">已完成</span>
        <div class="productItem-f5"><a href="https://item.jd.com/100123456.html"><h3 class="productTitle-aa">双人套餐</h3></a></div>
        <a class="detailLink-11" href="https://order.jd.com/normal/item.action?orderid=1234567890123999">详情</a>
      </div>`)
    expect(takeout.orders[0]['订单类型']).toBe('京东外卖')

    const normalWithKeyword = parse(`
      <div class="orderCard-b731ca">
        <div class="orderMetas-4f"><div class="metaValue-799">1234567890123888</div></div>
        <span class="shopNames-53">收纳用品旗舰店</span>
        <div class="productItem-f5"><a href="https://item.jd.com/100123457.html"><h3 class="productTitle-aa">外卖打包盒 100 只</h3></a></div>
        <a class="detailLink-11" href="https://order.jd.com/normal/item.action?orderid=1234567890123888">详情</a>
      </div>`)
    expect(normalWithKeyword.orders[0]['订单类型']).toBe('普通商品')
  })

  it('识别餐饮店名+无标准商品链接的外卖卡片，并兼容大写 orderId 的详情链接', () => {
    const result = parse(`
      <div class="orderCard-b731ca">
        <div class="orderTime-4e"><div class="metaValue-799">2026-12-28 12:00:00</div></div>
        <div class="orderMetas-4f"><div class="metaValue-799">3726405015263095</div></div>
        <span class="shopNames-53">饼女婿鸡蛋灌饼（和会街店）</span>
        <span class="statusText-ca">已完成</span>
        <div class="productItem-f5"><div class="productImg-f5"><img src="https://img10.360buyimg.com/n5/takeout.jpg"></div><h3 class="productTitle-aa">（爆品一口价）鸡蛋灌饼+烤肠 一人份</h3><span class="countNum-dd">1</span></div>
        <a class="detailLink-11" href="https://order.jd.com/normal/item.action?orderId=3726405015263095">详情</a>
        <div class="priceRow-56"><span class="priceSymbol-12">¥</span><span class="priceInteger-12">11</span></div>
      </div>`)
    expect(result.orders[0]['订单类型']).toBe('京东外卖')
    expect(result.orders[0]['订单详情链接']).toContain('orderId=3726405015263095')
  })
})

describe('旧版表格与页面边界', () => {
  it('支持 CSS 背景图形式的商品缩略图', () => {
    const result = parse('<div class="orderCard-a"><div class="orderMetas-a"><span class="metaValue-b">399000000000099</span></div><div class="productItem-c"><div class="productImg-d" style="background-image: url(//img30.360buyimg.com/bg-goods.jpg)"></div><h3 class="productTitle-e">背景图商品</h3></div></div>')
    expect(JSON.parse(result.orders[0]['商品明细JSON'])[0].商品图片).toBe('https://img30.360buyimg.com/bg-goods.jpg')
  })

  it('保留旧版表格兼容并继承跨行金额', () => {
    const result = parse(`<table class="order-tb"><tbody id="tb-3500000000000001"><tr class="tr-th"><td><span class="dealtime">2026-12-01 10:00:00</span><span class="number">订单号：3500000000000001</span><span class="order-shop">京东</span></td></tr><tr class="tr-bd"><td><div class="goods-item"><div class="p-img"><img src="//img10.360buyimg.com/legacy.jpg"></div><div class="p-name"><a href="//item.jd.com/100001.html">商品 A</a></div><div class="goods-number">x1</div></div></td><td class="amount" rowspan="2"><span>¥88.00</span><span>在线支付</span></td><td class="status"><span>已完成</span></td></tr><tr class="tr-bd"><td><div class="goods-item"><div class="p-name"><a>商品 B</a></div><div class="goods-number">x2</div></div></td></tr></tbody></table>`)
    expect(result.orders).toHaveLength(1)
    expect(result.orders[0]).toMatchObject({ 实付金额: '88.00', 商品数量: '1\n2' })
    expect(JSON.parse(result.orders[0]['商品明细JSON'])[0].商品图片).toBe('https://img10.360buyimg.com/legacy.jpg')
  })

  it('区分真实空订单和页面未识别，并保留分页总数', () => {
    const empty = parse('<div class="empty-box">暂无订单</div><div>共 1 页</div>')
    expect(empty.hasEmptyState).toBe(true)
    expect(empty.orders).toHaveLength(0)
    const unknown = parse('<main>尚未加载完成的页面骨架</main><a href="?page=2">2</a><span>共 3 页</span>')
    expect(unknown.hasEmptyState).toBe(false)
    expect(unknown.totalPages).toBe(3)
    expect(unknown.hasNext).toBe(true)
  })

  it('近三个月日期参数保持京东 d=1，且分页链接完整', () => {
    expect(plan.buildDateRanges('recent3m', 2026)).toEqual([{ label: '近三个月订单', value: '1' }])
    expect(plan.buildOrderUrl('1', '4096', 3)).toBe('https://order.jd.com/center/list.action?d=1&s=4096&page=3')
  })

  it('从订单详情文本中提取 E卡、购物金、京豆和红包抵扣金额', () => {
    const text1 = '商品总额：¥199.00 运费：¥0.00 优惠减免：-¥30.00 京东E卡：-¥100.00 购物金：-¥50.00 京豆抵扣：-¥10.00 红包抵扣 -¥5.00 应付总额：¥4.00'
    const d = (labels: string[]) => core.deductionByLabels(text1, labels)
    expect(d(['京东E卡', '礼品卡'])).toBe('100.00')
    expect(d(['购物金抵扣', '购物金支付', '购物金'])).toBe('50.00')
    expect(d(['京豆抵扣', '京豆'])).toBe('10.00')
    expect(d(['红包抵扣', '红包'])).toBe('5.00')

    const text2 = '商品总额¥1,299.00礼品卡抵扣-¥300.00 膨胀金 ¥20.00 应付总额¥979.00 京东E卡余额：¥50.00'
    expect(core.deductionByLabels(text2, ['礼品卡'])).toBe('300.00')
    expect(core.deductionByLabels(text2, ['购物金', '膨胀金'])).toBe('20.00')
    expect(core.deductionByLabels(text2, ['京东E卡', 'E卡'])).toBe('')
  })
})
