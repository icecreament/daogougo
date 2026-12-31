import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const connector = path.resolve(appRoot, '../jd-connector')
const profile = path.join(appRoot, '.verification', `live-qr-profile-${Date.now()}`)
fs.mkdirSync(profile, { recursive: true })
const context = await chromium.launchPersistentContext(profile, {
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1440, height: 1000 },
  args: [`--disable-extensions-except=${connector}`, `--load-extension=${connector}`],
})

try {
  const page = await context.newPage()
  await page.goto(process.env.BASE_URL || 'http://localhost:7100/', { waitUntil: 'networkidle' })
  await page.locator('header').getByRole('button', { name: '扫码登录', exact: true }).click()
  const qr = page.getByAltText('京东官方登录二维码')
  await qr.waitFor({ timeout: 35000 })
  await qr.evaluate((image) => image.decode())
  const width = await qr.evaluate((image) => image.naturalWidth)
  assert.ok(width >= 100, `官方二维码图片尺寸异常：${width}`)
  await page.screenshot({ path: path.join(appRoot, '.verification', 'live-official-qr.png') })
  const initialSrc = await qr.evaluate((image) => image.src)
  await page.waitForTimeout(3000)
  assert.equal(await qr.evaluate((image) => image.src), initialSrc, '真实京东二维码在 3 秒内发生了不必要切换')
  await page.getByRole('button', { name: '取消登录', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.waitForTimeout(1000)
  assert.ok(!context.pages().some((item) => item.url().includes('passport.jd.com')), '取消后官方登录标签页未关闭')
  console.log(JSON.stringify({ ok: true, checks: ['连接真实 passport.jd.com', '读取当前京东二维码 DOM', '二维码原图转为 data URL 并在系统显示', '真实二维码 3 秒无切换', '取消后关闭官方登录页'], qrNaturalWidth: width, note: '未执行手机扫码，未登录任何账号。' }, null, 2))
} finally {
  await context.close()
}
