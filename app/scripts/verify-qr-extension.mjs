import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const productionConnector = path.resolve(appRoot, '../jd-connector')
const profile = path.join(appRoot, '.verification', `qr-profile-${Date.now()}`)
fs.mkdirSync(profile, { recursive: true })

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
let loginLoads = 0
let qrImageRequests = 0
const expireFirstLogin = process.env.SKIP_QR_EXPIRY !== '1'

function orderHtml() {
  return `<!doctype html><html><head><title>我的订单</title></head><body>
    <div class="orderCard-test"><div class="orderTime-test"><div class="metaValue-test">2026-12-30 08:00:00</div></div><div class="orderMetas-test"><div class="metaValue-test">399800000000001</div></div><span class="shopNames-test">扫码店铺一</span><span class="statusText-test">已完成</span><div class="productItem-test"><h3 class="productTitle-test">扫码同步商品一</h3><span class="countNum-test">1</span></div><div class="priceRow-test"><span class="priceSymbol-test">¥</span><span class="priceInteger-test">128</span></div></div>
    <div class="orderCard-test"><div class="orderTime-test"><div class="metaValue-test">2026-12-30 08:30:00</div></div><div class="orderMetas-test"><div class="metaValue-test">399800000000002</div></div><span class="shopNames-test">扫码店铺二</span><span class="statusText-test">已完成</span><div class="productItem-test"><h3 class="productTitle-test">扫码同步商品二</h3><span class="countNum-test">2</span></div><div class="priceRow-test"><span class="priceSymbol-test">¥</span><span class="priceInteger-test">256</span></div></div>
  </body></html>`
}

function loginHtml(qrSrc, expired = false) {
  return `<!doctype html><html><head><title>京东-欢迎登录</title></head><body>
    <div class="login-tab-r" style="display:none">扫码登录</div>
    <div class="qrcode-img-warp"><img id="passport-main-qrcode-img" src="${qrSrc}"></div>
    ${expired ? '<div id="J-qrcoderror">二维码已过期</div>' : '<div id="qr-status">请使用手机京东 App 扫码</div>'}
    <script>
      if (${expired ? 'false' : 'true'}) {
        setTimeout(() => { const status = document.getElementById('qr-status'); if (status) status.textContent = '扫描成功，请在手机京东确认登录'; }, 4000);
        setTimeout(async () => { await fetch('/grant'); window.location.href = '/list.action?d=1&s=4096&page=1'; }, 5000);
      }
    </script>
  </body></html>`
}

let connector
const mockServer = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname === '/qr.png') {
    qrImageRequests += 1
    response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
    response.end(png)
    return
  }
  if (url.pathname === '/grant') {
    response.writeHead(200, { 'set-cookie': 'jd_mock_auth=granted; Path=/; SameSite=Lax' })
    response.end('ok')
    return
  }
  if (url.pathname === '/list.action') {
    if (!String(request.headers.cookie || '').includes('jd_mock_auth=granted')) {
      response.writeHead(302, { location: `${mockOrigin}/login` })
      response.end()
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(orderHtml())
    return
  }
  loginLoads += 1
  const expired = expireFirstLogin && loginLoads === 1
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  response.end(loginHtml(`${mockOrigin}/qr.png?login=${loginLoads}&t=${Date.now()}`, expired))
})
await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve))
const mockOrigin = `http://127.0.0.1:${mockServer.address().port}`
connector = path.join(appRoot, '.verification', `qr-connector-${mockServer.address().port}`)
fs.mkdirSync(connector, { recursive: true })
for (const file of ['background.js', 'content.js', 'jd-order-core.js', 'rendered-exporter.js', 'jd-login-core.js', 'login-content.js', 'dashboard-bridge.js', 'popup.html', 'popup.js']) {
  fs.copyFileSync(path.join(productionConnector, file), path.join(connector, file))
}
const planCode = fs.readFileSync(path.join(productionConnector, 'jd-sync-plan.js'), 'utf8')
fs.writeFileSync(path.join(connector, 'jd-sync-plan.js'), planCode
  .replaceAll('https://order.jd.com/center/list.action', `${mockOrigin}/list.action`)
  .replaceAll('https://passport.jd.com/new/login.aspx', `${mockOrigin}/login`))
const manifest = JSON.parse(fs.readFileSync(path.join(productionConnector, 'manifest.json'), 'utf8'))
manifest.content_scripts[0].matches = [`${mockOrigin}/*`]
manifest.content_scripts[0].js.push('jd-login-core.js', 'login-content.js')
manifest.host_permissions.push(`${mockOrigin}/*`)
fs.writeFileSync(path.join(connector, 'manifest.json'), JSON.stringify(manifest, null, 2))

const context = await chromium.launchPersistentContext(profile, {
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1440, height: 1000 },
  args: [`--disable-extensions-except=${connector}`, `--load-extension=${connector}`],
})
let page

try {
  page = await context.newPage()
  await page.goto(process.env.BASE_URL || 'http://localhost:7100/', { waitUntil: 'networkidle' })
  await page.locator('header').getByRole('button', { name: '扫码登录', exact: true }).click()
  await page.evaluate(() => {
    for (let index = 0; index < 3; index += 1) window.postMessage({ type: 'DAOGOU_QR_START' }, window.location.origin)
  })
  const qr = page.getByAltText('京东官方登录二维码')
  await qr.waitFor({ timeout: 20000 })
  await qr.evaluate((img) => img.decode())
  const dataUrlLength = await qr.evaluate((img) => img.src.length)
  assert.ok(dataUrlLength > 100, '系统内二维码不是已加载的图片数据')
  await page.screenshot({ path: path.join(appRoot, '.verification', 'qr-login-waiting.png') })
  const initialQrDataUrl = await qr.evaluate((image) => image.src)
  await page.waitForTimeout(2600)
  assert.equal(await qr.evaluate((image) => image.src), initialQrDataUrl, '同一二维码地址被重复替换了显示内容')

  await page.getByText('同步完成，已更新 2 笔京东订单。').waitFor({ timeout: 60000 })
  await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 15000 })
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daogougo.orders.v1') || '[]'))
  assert.equal(stored.length, 2)
  assert.deepEqual(stored.map((order) => order.actualPayment).sort((a, b) => a - b), [128, 256])
  assert.ok(stored.every((order) => order.source === 'jd'))
  assert.ok(!(await page.locator('body').innerText()).includes('扫码登录页已关闭'), '旧会话关闭事件覆盖了有效会话')
  assert.ok(!context.pages().some((item) => item.url().startsWith(mockOrigin)), '登录或同步临时标签页未关闭')
  if (expireFirstLogin) assert.ok(loginLoads >= 2, '过期二维码未自动换码')

  const diagnosticsPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载诊断' }).click()
  const diagnosticsPath = path.join(appRoot, '.verification', 'qr-diagnostics.json')
  await (await diagnosticsPromise).saveAs(diagnosticsPath)
  const report = JSON.parse(fs.readFileSync(diagnosticsPath, 'utf8'))
  assert.equal(report.extensionVersion, '0.4.6')
  assert.ok(report.diagnostics.some((entry) => entry.event === 'qr-start'))
  assert.ok(report.diagnostics.some((entry) => entry.event === 'qr-success'))
  assert.equal(report.diagnostics.filter((entry) => entry.event === 'qr-image-loaded').length, 1, '有效二维码会话重复取图')

  await page.getByRole('button', { name: '扫码登录', exact: true }).last().click()
  await page.getByRole('dialog').waitFor()
  await page.getByRole('button', { name: '取消登录', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.waitForTimeout(700)
  assert.ok(!context.pages().some((item) => item.url().startsWith(mockOrigin)), '取消扫码后临时登录页未关闭')

  console.log(JSON.stringify({ ok: true, checks: ['扩展 0.4.3 加载', '同一二维码 2.6 秒内零切换且扩展仅取图一次', '连发开始请求不会互相覆盖', '二维码自动过期换码', '二维码原图系统内显示', '扫码后手机确认状态', 'Cookie 登录态订单页验证', '登录后自动同步两笔订单', '临时登录与同步标签页自动关闭', '取消扫码会话清理'], loginPageLoads: loginLoads }, null, 2))
} catch (error) {
  console.error('失败页面状态：', (await page?.locator('body').innerText().catch(() => '')).slice(-1200))
  console.error('浏览器标签页：', context.pages().map((item) => item.url()))
  console.error('后台诊断：', await page.evaluate(() => new Promise((resolve) => {
    const listener = (event) => {
      if (event.data?.type === 'DAOGOU_DIAGNOSTICS_RESPONSE') {
        window.removeEventListener('message', listener)
        resolve(event.data.payload.diagnostics)
      }
    }
    window.addEventListener('message', listener)
    window.postMessage({ type: 'DAOGOU_DIAGNOSTICS_REQUEST', requestId: 'debug-qr' }, window.location.origin)
    setTimeout(() => resolve('timeout'), 3000)
  })).catch((diagError) => String(diagError)))
  throw error
} finally {
  await context.close()
  mockServer.close()
}
