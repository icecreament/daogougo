import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import XLSX from 'xlsx'

const output = fileURLToPath(new URL('../.verification/', import.meta.url))
fs.mkdirSync(output, { recursive: true })
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
})
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
const errors = []
const badResponses = []
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
page.on('pageerror', (error) => errors.push(error.message))
page.on('response', (response) => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`) })

try {
  await page.goto(process.env.BASE_URL || 'http://127.0.0.1:7100/', { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  assert.match(await page.title(), /倒货记/)
  assert.equal(await page.getByText(/当前展示演示数据/).count(), 0, '首次进入不应出现演示数据提示')
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]')), [], '首次进入 localStorage 订单应为空')
  assert.ok(await page.locator('section[aria-label="成本摘要"]').innerText().then((t) => t.includes('¥0.00')), '首次进入累计成本应为 ¥0.00')
  await page.screenshot({ path: path.join(output, 'desktop-empty-overview.png'), fullPage: true })

  // 后续交互验收使用测试脚本显式注入的验收订单（不依赖系统内置假数据）
  const fixtureOrders = Array.from({ length: 14 }, (_, i) => {
    const names = ['索尼 WH-1000XM5 无线降噪耳机', '索尼 蓝牙音箱 XB13']
    const name = names[i] || (i % 3 === 0 ? `验收外卖餐品 ${i + 1}` : `验收自营商品 ${i + 1}`)
    const sku = String(800000 + i)
    const isTakeout = i >= 10
    return {
      订单编号: `399001001${String(i + 1).padStart(3, '0')}`,
      店铺名称: isTakeout ? `测试外卖门店 ${i + 1}` : '验收京东自营店',
      订单类型: isTakeout ? '京东外卖' : '普通商品',
      商品名称: name,
      商品数量: '1',
      实付金额: String(100 + i * 10),
      下单时间: `2026-12-${String(20 + (i % 9)).padStart(2, '0')} 12:00:00`,
      订单状态: '已完成',
      商品明细JSON: JSON.stringify([{ 商品编号: sku, 商品名称: name, 数量: '1', 商品链接: isTakeout ? '' : `https://item.jd.com/${sku}.html` }]),
    }
  })
  await page.evaluate((orders) => {
    window.postMessage({ type: 'DAOGOU_JD_SYNC_EVENT', payload: { phase: 'done', message: '已注入验收订单', count: orders.length, orders } }, window.location.origin)
  }, fixtureOrders)
  await page.getByText('同步完成，已更新 14 笔京东订单。').waitFor()
  await page.getByRole('button', { name: '关闭提示' }).click()
  await page.screenshot({ path: path.join(output, 'desktop-overview.png'), fullPage: true })

  await page.getByRole('button', { name: '订单成本', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索订单' }).fill('索尼')
  assert.equal(await page.locator('tbody tr').count(), 2)
  await page.getByRole('row').filter({ hasText: '索尼 WH-1000XM5' }).click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(350)
  assert.match(await page.getByRole('dialog').innerText(), /订单成本明细/)
  await page.screenshot({ path: path.join(output, 'desktop-order-detail.png'), fullPage: true })
  await page.getByRole('button', { name: '关闭订单详情' }).click()

  await page.getByRole('textbox', { name: '搜索订单' }).fill('不存在的商品')
  assert.match(await page.getByText('没有符合条件的订单').innerText(), /没有符合/)
  await page.getByRole('button', { name: '清除筛选' }).click()

  await page.getByLabel('筛选订单类型').selectOption('takeout')
  assert.ok(await page.locator('tbody tr').count() >= 2)
  assert.match(await page.locator('tbody').innerText(), /京东外卖/)
  await page.getByLabel('筛选订单类型').selectOption('all')
  await page.getByRole('button', { name: '下一页' }).click()
  assert.equal(await page.getByRole('button', { name: '第 2 页' }).getAttribute('aria-current'), 'page')
  await page.getByLabel('跳转页码').fill('1')
  await page.getByRole('button', { name: '确定', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '第 1 页' }).getAttribute('aria-current'), 'page')
  await page.getByLabel('每页条数').selectOption('20')
  assert.equal(await page.locator('tbody tr').count(), 14, '注入的 14 笔订单未全部显示')
  await page.screenshot({ path: path.join(output, 'desktop-orders-pagination.png'), fullPage: true })
  await page.getByLabel('每页条数').selectOption('10')

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 Excel' }).click()
  const download = await downloadPromise
  const xlsxPath = path.join(output, 'cost-list.xlsx')
  await download.saveAs(xlsxPath)
  const workbook = XLSX.readFile(xlsxPath)
  assert.deepEqual(workbook.SheetNames, ['订单成本', '商品明细'])
  assert.ok(XLSX.utils.sheet_to_json(workbook.Sheets['订单成本']).length >= 12)

  const csv = '\uFEFF订单编号,店铺名称,商品名称,商品数量,实付金额,下单时间,订单状态,商品明细JSON\n399001002003,验收店铺,验收商品,1,88.50,2026-12-29 12:00:00,已完成,"[{""商品编号"":""90001"",""商品名称"":""验收商品"",""数量"":""1""}]"\n'
  await page.locator('input[type=file]').setInputFiles({ name: 'jd-orders-test.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await page.getByText(/已从 jd-orders-test.csv 导入 1 笔订单/).waitFor()
  assert.match(await page.locator('tbody').innerText(), /验收商品/)

  await page.getByRole('button', { name: '同步京东订单', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  assert.match(await page.getByRole('dialog').innerText(), /连接本机同步助手/)
  await page.getByRole('button', { name: '我已了解' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.waitForTimeout(350)

  await page.evaluate(() => window.postMessage({ type: 'DAOGOU_EXTENSION_READY', version: '0.2.0' }, window.location.origin))
  await page.getByRole('button', { name: '一键同步京东订单' }).click()
  await page.getByRole('dialog').waitFor()
  assert.match(await page.getByRole('dialog').innerText(), /重新加载/)
  await page.getByRole('button', { name: '我已了解' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  await page.evaluate(() => window.postMessage({ type: 'DAOGOU_EXTENSION_READY', version: '0.3.0' }, window.location.origin))
  await page.getByText('助手已连接').waitFor()
  await page.evaluate(() => window.postMessage({
    type: 'DAOGOU_JD_SYNC_EVENT',
    payload: {
      phase: 'done', message: '同步完成：1 个订单', count: 1,
      orders: [{ 订单编号: '399001002004', 店铺名称: '回传店铺', 商品名称: '回传商品', 商品数量: '1', 实付金额: '66.00', 下单时间: '2026-12-29 13:00:00', 订单状态: '已完成', 商品明细JSON: '[{"商品编号":"90002","商品名称":"回传商品","数量":"1"}]' }],
    },
  }, window.location.origin))
  await page.getByText(/同步完成，已更新 1 笔京东订单/).waitFor()
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(output, 'desktop-sync.png'), fullPage: true })

  await page.evaluate(() => window.postMessage({ type: 'DAOGOU_JD_SYNC_EVENT', payload: { phase: 'done', message: '所选范围确实没有订单，原有成本数据未改动', count: 0, orders: [] } }, window.location.origin))
  await page.getByText('所选范围确实没有订单，原有成本数据未改动', { exact: true }).first().waitFor()
  const preservedIds = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]').map((order) => order.id))
  assert.ok(preservedIds.includes('399001002003') && preservedIds.includes('399001002004'), '空同步结果改动了原有订单')

  await page.evaluate(() => window.addEventListener('DAOGOU_BRIDGE_COMMAND', (event) => {
    const data = event.detail
    if (data?.type === 'DAOGOU_DIAGNOSTICS_REQUEST') {
      window.postMessage({ type: 'DAOGOU_DIAGNOSTICS_RESPONSE', payload: { requestId: data.requestId, extensionVersion: '0.3.0', diagnostics: [{ event: 'page-parsed', count: 2 }] } }, window.location.origin)
    }
  }))
  const diagnosticsDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载诊断' }).click()
  const diagnosticsPath = path.join(output, 'diagnostics.json')
  await (await diagnosticsDownload).saveAs(diagnosticsPath)
  assert.equal(JSON.parse(fs.readFileSync(diagnosticsPath, 'utf8')).extensionVersion, '0.3.0')

  await page.evaluate(() => window.postMessage({ type: 'DAOGOU_EXTENSION_READY', version: '0.4.6' }, window.location.origin))
  await page.locator('header').getByRole('button', { name: '扫码登录', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  const qrPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  await page.evaluate((dataUrl) => window.postMessage({ type: 'DAOGOU_JD_QR_EVENT', payload: { phase: 'waiting', message: '请使用手机京东 App 扫码', qrImage: dataUrl } }, window.location.origin), `data:image/png;base64,${qrPng}`)
  await page.getByAltText('京东官方登录二维码').waitFor()
  await page.getByRole('checkbox', { name: /登录成功后自动同步订单/ }).uncheck()
  await page.evaluate(() => window.postMessage({ type: 'DAOGOU_JD_QR_EVENT', payload: { phase: 'scanned', message: '已扫码，请在手机京东上确认登录' } }, window.location.origin))
  await page.getByText('已扫码，请在手机确认').waitFor()
  await page.screenshot({ path: path.join(output, 'desktop-qr-scanned.png') })
  await page.evaluate(() => window.postMessage({ type: 'DAOGOU_JD_QR_EVENT', payload: { phase: 'success', message: '京东扫码登录成功' } }, window.location.origin))
  await page.getByText('京东登录成功').first().waitFor()
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  await page.getByRole('button', { name: '关闭提示' }).click()
  await page.getByRole('button', { name: '成本总览', exact: true }).click()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.screenshot({ path: path.join(output, 'mobile-overview.png'), fullPage: true })
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }))
  assert.ok(dimensions.document <= dimensions.viewport, `移动端页面横向溢出：${JSON.stringify(dimensions)}`)

  await page.setViewportSize({ width: 1440, height: 1000 })
  const svgImage = `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" rx="20" fill="#e9efe9"/><rect x="35" y="40" width="90" height="80" rx="10" fill="#ef6848"/><circle cx="80" cy="70" r="18" fill="#fff"/></svg>')}`
  await page.evaluate((imageUrl) => {
    const key = 'daogougo.orders.v1'
    const saved = JSON.parse(localStorage.getItem(key) || '[]')
    saved[0].items[0].imageUrl = imageUrl
    localStorage.setItem(key, JSON.stringify(saved))
  }, svgImage)
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '订单成本', exact: true }).click()
  await page.locator('tbody tr').first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(350)
  const productImg = page.getByRole('dialog').locator('img').first()
  await productImg.evaluate((image) => image.decode())
  assert.ok(await productImg.evaluate((image) => image.naturalWidth > 0))
  await page.screenshot({ path: path.join(output, 'product-images-detail.png') })
  await page.getByRole('button', { name: /查看大图/ }).click()
  await page.getByRole('button', { name: '关闭大图' }).waitFor()
  await page.screenshot({ path: path.join(output, 'product-image-preview.png') })
  await page.getByRole('button', { name: '关闭大图' }).click()
  await page.getByRole('button', { name: '关闭订单详情' }).click()

  const metrics = await page.evaluate(() => ({
    resources: performance.getEntriesByType('resource').length,
    transferBytes: performance.getEntriesByType('resource').reduce((sum, entry) => sum + (entry.transferSize || 0), 0),
    domNodes: document.getElementsByTagName('*').length,
  }))
  assert.deepEqual(errors, [], `控制台错误：${errors.join('\n')}`)
  assert.deepEqual(badResponses, [], `失败请求：${badResponses.join('\n')}`)
  console.log(JSON.stringify({ ok: true, checks: ['桌面总览', '订单搜索', '空状态', '订单详情', 'Excel 双工作表', 'CSV 导入', '助手安装引导', '旧版助手拦截', '同步事件回传', '空结果保留原数据', '诊断文件下载', '系统内二维码显示', '扫码确认与登录成功界面', '移动端无横向溢出', '商品缩略图与大图预览'], errors, badResponses, metrics }, null, 2))
} finally {
  await browser.close()
}
