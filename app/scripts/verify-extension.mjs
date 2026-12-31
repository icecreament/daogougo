import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const productionConnector = path.resolve(appRoot, '../jd-connector')
let connector
const profile = path.join(appRoot, '.verification', `extension-profile-${Date.now()}`)
fs.mkdirSync(profile, { recursive: true })
let emptyNext = false
let loginNext = false
let page

const placeholderGif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const realLazyImage = `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#159947"/></svg>')}`

function orderCard(orderId, name, amount, date) {
  return `<div class="orderCard-test"><div class="orderTime-test"><div class="metaValue-test">${date}</div></div><div class="orderMetas-test"><div class="metaValue-test">${orderId}</div></div><span class="shopNames-test">端到端测试店铺</span><span class="statusText-test">已完成</span><div class="productItem-test"><div class="productImg-test"><img class="lazy-product-img" data-real-src="${realLazyImage}" src="${placeholderGif}"></div><div><a href="https://item.jd.com/${orderId}.html"><h3 class="productTitle-test">${name}</h3></a><span class="countNum-test">1</span></div></div><a class="detailLink-test" href="/detail?orderid=${orderId}">详情</a><div class="priceRow-test"><span class="priceSymbol-test">¥</span><span class="priceInteger-test">${amount}</span></div></div>`
}

function pageHtml(page) {
  if (loginNext) return '<html><head><title>京东-欢迎登录</title></head><body><form id="loginsubmit"></form></body></html>'
  if (emptyNext) return '<html><head><title>我的订单</title></head><body><div class="empty-box">暂无订单</div></body></html>'
  const cards = page === 1
    ? Array.from({ length: 45 }, (_, index) => orderCard(String(388001000000 + index), `端到端商品${index + 1}`, String(100 + index), '2026-12-28 10:00:00')).join('')
    : orderCard('388001122336', '端到端商品46', '99', '2026-12-26 12:00:00')
  const pagination = page === 1 ? '<a class="next" href="https://order.jd.com/center/list.action?d=1&s=4096&page=2">下一页</a><span>共 2 页</span>' : '<span>共 2 页</span>'
  return `<html><head><title>我的订单</title></head><body><div style="height:1800px"></div>${cards}${pagination}<script>window.addEventListener('scroll',()=>{document.querySelectorAll('.lazy-product-img').forEach((img)=>{const r=img.getBoundingClientRect();if(r.bottom>-50&&r.top<innerHeight+50&&img.getAttribute('src')!==img.dataset.realSrc)img.src=img.dataset.realSrc})})</script></body></html>`
}

const mockServer = http.createServer((request, response) => {
  if (request.url.startsWith('/detail')) {
    const orderId = new URL(request.url, 'http://localhost').searchParams.get('orderid')
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(`<html><body><div class="goods-item"><a href="https://item.jd.com/${orderId}.html">商品详情</a><img data-src="${realLazyImage}"></div></body></html>`)
    return
  }
  const pageNumber = Number(new URL(request.url, 'http://localhost').searchParams.get('page') || 1)
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  response.end(pageHtml(pageNumber))
})
await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve))
const mockOrigin = `http://127.0.0.1:${mockServer.address().port}`
connector = path.join(appRoot, '.verification', `test-connector-${mockServer.address().port}`)
fs.mkdirSync(connector, { recursive: true })
for (const file of ['background.js', 'content.js', 'jd-order-core.js', 'jd-sync-plan.js', 'rendered-exporter.js', 'jd-login-core.js', 'login-content.js', 'dashboard-bridge.js', 'popup.html', 'popup.js']) {
  fs.copyFileSync(path.join(productionConnector, file), path.join(connector, file))
}
const planCode = fs.readFileSync(path.join(productionConnector, 'jd-sync-plan.js'), 'utf8')
fs.writeFileSync(path.join(connector, 'jd-sync-plan.js'), planCode.replaceAll('https://order.jd.com/center/list.action', `${mockOrigin}/list.action`))
const backgroundCode = fs.readFileSync(path.join(connector, 'background.js'), 'utf8')
fs.writeFileSync(path.join(connector, 'background.js'), backgroundCode.replace('if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname)) {', 'if (!((url.protocol === "https:" && ALLOWED_HOSTS.has(url.hostname)) || url.hostname === "127.0.0.1")) {'))
const manifest = JSON.parse(fs.readFileSync(path.join(productionConnector, 'manifest.json'), 'utf8'))
manifest.content_scripts[0].matches = [`${mockOrigin}/*`]
manifest.host_permissions.push(`${mockOrigin}/*`)
fs.writeFileSync(path.join(connector, 'manifest.json'), JSON.stringify(manifest, null, 2))

const context = await chromium.launchPersistentContext(profile, {
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${connector}`, `--load-extension=${connector}`],
})

try {
  page = await context.newPage()
  await page.goto(process.env.BASE_URL || 'http://localhost:7100/', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '数据同步', exact: true }).click()
  await page.getByText('助手已连接').waitFor({ timeout: 15000 })

  await page.getByRole('button', { name: '同步京东订单', exact: true }).click()
  await page.getByText('同步完成，已更新 46 笔京东订单。').waitFor({ timeout: 45000 })
  let stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  assert.equal(stored.length, 46)
  assert.ok(stored.every((order) => order.actualPayment >= 99))
  assert.ok(stored.every((order) => order.items[0]?.name.startsWith('端到端商品')))
  const missingDebug = stored.filter((order) => order.items[0]?.imageUrl !== realLazyImage).slice(0, 4).map((order) => ({ id: order.id, items: order.items }))
  if (missingDebug.length) console.error('缺图商品样本：', JSON.stringify(missingDebug))
  assert.ok(stored.every((order) => order.items[0]?.imageUrl === realLazyImage), '懒加载图片未在同步入库前完成真实地址加载')

  await page.getByRole('button', { name: '数据同步', exact: true }).click()
  const diagnosticsPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载诊断' }).click()
  const diagnosticsPath = path.join(appRoot, '.verification', 'real-extension-diagnostics.json')
  await (await diagnosticsPromise).saveAs(diagnosticsPath)
  const report = JSON.parse(fs.readFileSync(diagnosticsPath, 'utf8'))
  assert.equal(report.extensionVersion, '0.4.6')
  const pageLogs = report.diagnostics.filter((entry) => entry.event === 'page-parsed')
  assert.ok(pageLogs.length >= 2)
  assert.ok(pageLogs.every((entry) => entry.diagnostics.withImageCount === entry.diagnostics.productCount), '诊断中存在未加载图片的商品')
  assert.ok(pageLogs.some((entry) => entry.diagnostics.fallbackImageCount > 0), '测试未覆盖订单详情页图片兜底')

  emptyNext = true
  await page.getByRole('button', { name: '一键同步京东订单' }).click()
  await page.getByText('所选范围确实没有订单，原有成本数据未改动').first().waitFor({ timeout: 30000 })
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  assert.equal(stored.length, 46)

  emptyNext = false
  loginNext = true
  await page.getByRole('button', { name: '一键同步京东订单' }).click()
  await page.getByText(/京东登录状态已失效|京东尚未登录或登录已失效/).first().waitFor({ timeout: 30000 })
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  assert.equal(stored.length, 46)

  console.log(JSON.stringify({ ok: true, checks: ['扩展真实加载', '两页新版订单卡片读取', '后台标签页打开与关闭', '46 个首屏外懒加载商品全部图片真实入库', '真实后台诊断日志', '空结果保留旧数据', '登录失效明确报错'], parsedOrders: 46 }, null, 2))
} catch (error) {
  console.error('页面状态：\n', (await page?.locator('body').innerText().catch(() => '')).slice(-1800))
  console.error('浏览器标签页：', context.pages().map((item) => item.url()))
  try {
    await page.getByRole('button', { name: '数据同步', exact: true }).click()
    const downloadPromise = page.waitForEvent('download', { timeout: 4000 })
    await page.getByRole('button', { name: '下载诊断' }).click()
    const download = await downloadPromise
    const diagnosticPath = path.join(appRoot, '.verification', 'failure-diagnostics.json')
    await download.saveAs(diagnosticPath)
    console.error('诊断日志：\n', fs.readFileSync(diagnosticPath, 'utf8'))
  } catch (diagnosticError) {
    console.error('诊断日志读取失败：', diagnosticError.message)
  }
  throw error
} finally {
  await context.close()
  mockServer.close()
}
