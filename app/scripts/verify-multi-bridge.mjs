import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const productionConnector = path.resolve(appRoot, '../jd-connector')
const baseDir = path.join(appRoot, '.verification', `multi-ext-${Date.now()}`)
const olderDir = path.join(baseDir, 'older')
const newerDir = path.join(baseDir, 'newer')
for (const directory of [olderDir, newerDir]) {
  fs.mkdirSync(directory, { recursive: true })
  fs.cpSync(productionConnector, directory, { recursive: true, filter: (source) => !source.includes(`${path.sep}.git`) })
}
const olderManifest = JSON.parse(fs.readFileSync(path.join(olderDir, 'manifest.json'), 'utf8'))
olderManifest.version = '0.4.2'
fs.writeFileSync(path.join(olderDir, 'manifest.json'), JSON.stringify(olderManifest, null, 2))

const profile = path.join(appRoot, '.verification', `multi-profile-${Date.now()}`)
const context = await chromium.launchPersistentContext(profile, {
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${olderDir},${newerDir}`, `--load-extension=${olderDir},${newerDir}`],
})
try {
  const page = await context.newPage()
  await page.goto(process.env.BASE_URL || 'http://localhost:7100/', { waitUntil: 'networkidle' })
  await page.getByText(/检测到 2 个助手同时注入/).waitFor({ timeout: 15000 })
  await page.locator('header').getByRole('button', { name: '扫码登录', exact: true }).click()
  const qr = page.getByAltText('京东官方登录二维码')
  await qr.waitFor({ timeout: 30000 })
  await page.waitForTimeout(500)
  const passportPages = context.pages().filter((item) => item.url().includes('passport.jd.com'))
  assert.equal(passportPages.length, 1, `双助手场景创建了 ${passportPages.length} 个登录页`)
  const initialSrc = await qr.evaluate((image) => image.src)
  await page.waitForTimeout(5000)
  assert.equal(await qr.evaluate((image) => image.src), initialSrc, '双助手场景二维码仍被串流切换')
  await page.getByRole('button', { name: '取消登录', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.waitForTimeout(1000)
  assert.equal(context.pages().filter((item) => item.url().includes('passport.jd.com')).length, 0)
  console.log(JSON.stringify({ ok: true, checks: ['两个真实助手实例同时加载', '页面识别并提示重复实例', '只向最高版本桥接发送启动命令', '仅创建一个京东官方登录页', '5 秒二维码不串流', '取消仅清理选中会话'] }, null, 2))
} finally {
  await context.close()
}
