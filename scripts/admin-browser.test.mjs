import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, devices } from 'playwright-core'
import { startAdminTestRuntime } from './admin-test-runtime.mjs'

const screenshotDir = process.env.TRAVEL_ADMIN_SCREENSHOTS
if (screenshotDir) await mkdir(screenshotDir, { recursive: true })
const runtime = await startAdminTestRuntime(async db => {
  await db.prepare(`INSERT INTO trips (id, title, start_date, start_precision, travel_status, visibility, summary) VALUES
    ('demo-alps','初夏の山あいをめぐる旅','2027-06-12','day','completed','public','渓谷を歩き、ローカル線で山あいの町をめぐる架空の旅程。'),
    ('demo-lake','湖畔と美術館の小旅行','2027-05','month','planned','draft','湖のほとりを歩く計画。'),
    ('demo-island','島の港町を訪ねる','2027-03','month','completed','private','フェリーを使った週末の架空記録。'),
    ('demo-park','春の公園散歩',NULL,NULL,'completed','public','日付が分からない散策の記録。')`).run()
})
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.TRAVEL_CHROMIUM_PATH })
  const origin = runtime.config.ADMIN_ORIGIN
  const token = await runtime.token()
  for (const [device, options] of [
    ['desktop', { viewport: { width: 1440, height: 1000 } }],
    ['mobile', { ...devices['iPhone 13'], deviceScaleFactor: 1 }],
  ]) {
    const page = await browser.newPage({ ...options, acceptDownloads: false })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(origin + '/**', route => route.continue({
      headers: { ...route.request().headers(), 'cf-access-jwt-assertion': token },
    }))
    const click = locator => options.hasTouch ? locator.tap() : locator.click()
    const heading = name => page.getByRole('heading', { name, exact: true })
    const fits = async () => {
      await page.evaluate(() => document.fonts.ready)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), page.url())
    }
    const saveScreenshot = async screen => {
      if (!screenshotDir) return
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: join(screenshotDir, `${device}-${screen}.png`), fullPage: true, animations: 'disabled' })
    }

    await page.goto(origin + '/')
    await heading('旅行一覧').waitFor()
    assert.equal(await page.locator('.metrics .metric').count(), 4)
    await fits()
    await saveScreenshot('list')
    await page.getByRole('searchbox', { name: '旅行名' }).fill('湖畔')
    await page.locator('select[name=year]').selectOption('2027')
    await page.locator('select[name=state]').selectOption('draft')
    await page.locator('select[name=travel]').selectOption('planned')
    await click(page.getByRole('button', { name: '検索' }))
    await page.getByRole('link', { name: '湖畔と美術館の小旅行' }).waitFor()
    assert.equal(await page.locator('.trip-row').count(), 1)
    await click(page.getByRole('link', { name: '新規作成' }))
    await heading('旅行の新規作成').waitFor()
    const title = page.getByLabel(/旅行名/)
    await click(title)
    await title.fill('北陸の温泉と鉄道をめぐる旅（検証用） ' + (device === 'desktop' ? 'PC' : 'モバイル'))
    const dialog = page.waitForEvent('dialog', { timeout: 8000 })
    const leaving = click(page.getByRole('link', { name: 'キャンセル' })).catch(() => {})
    const prompt = await dialog
    assert.equal(prompt.type(), 'beforeunload')
    await prompt.dismiss()
    await leaving
    await heading('旅行の新規作成').waitFor()
    await click(page.getByRole('button', { name: '下書きを作成' }))
    await page.getByRole('status').filter({ hasText: '下書きを作成しました' }).waitFor()
    assert.equal(await page.getByLabel('開始日の精度').inputValue(), '')
    const tripUrl = new URL(page.url()).pathname
    await page.getByLabel('開始日の精度').selectOption('month')
    await page.getByLabel('開始日', { exact: true }).fill('2027-09')
    await page.getByLabel('終了日の精度').selectOption('day')
    await page.getByLabel('終了日', { exact: true }).fill('2027-09-22')
    await page.getByLabel('実施状態').selectOption('planned')
    await page.getByLabel('旅行概要').fill('沿岸の温泉を訪ね、鉄道とバスで移動する架空の旅行です。')
    await page.getByLabel('訪問地域').fill('北陸')
    await click(page.getByText('都道府県を選ぶ', { exact: false }))
    await page.getByRole('checkbox', { name: '富山県', exact: true }).check()
    await page.getByRole('checkbox', { name: '石川県', exact: true }).check()
    await click(page.getByText('都道府県を選ぶ', { exact: false }))
    await page.getByRole('checkbox', { name: '鉄道', exact: true }).check()
    await page.getByRole('checkbox', { name: 'バス', exact: true }).check()
    await page.getByLabel('タグ').fill('温泉、乗り換え')
    await click(page.getByText('任意の詳細', { exact: true }))
    await page.getByLabel('移動距離（km）').fill('125.3')
    await page.getByLabel('費用（円）').fill('15600')
    await page.getByLabel('同行者').fill('検証用の同行者')
    await page.getByLabel('管理者メモ').fill('このメモは公開しない検証用の文章です。')
    await click(page.getByRole('button', { name: '変更を保存' }))
    await page.getByRole('status').filter({ hasText: '変更を保存しました' }).waitFor()
    assert.equal(await page.getByRole('checkbox', { name: '富山県', exact: true }).isChecked(), true)
    assert.equal(await page.getByRole('checkbox', { name: '石川県', exact: true }).isChecked(), true)
    await click(page.getByText('都道府県を選ぶ', { exact: false }))
    await fits()
    await saveScreenshot('edit')

    await click(page.getByRole('link', { name: '公開内容を確認' }))
    await heading('公開内容の確認').waitFor()
    assert.doesNotMatch(await page.locator('main').textContent(), /15600|検証用の同行者|このメモは/)
    await fits()
    await saveScreenshot('preview')
    await page.getByRole('checkbox', { name: /公開する内容を確認し/ }).check()
    await page.getByRole('checkbox', { name: /予定の日程や行き先/ }).check()
    await click(page.getByRole('button', { name: '旅行を公開する' }))
    await page.getByRole('status').filter({ hasText: '旅行を公開しました' }).waitFor()
    assert.equal((await runtime.viewer.fetch('/api/v1' + tripUrl)).status, 200)

    await click(page.getByRole('link', { name: 'この旅行を削除' }))
    await heading('旅行の削除を確認').waitFor()
    await page.getByRole('checkbox', { name: /この旅行を削除することを確認/ }).check()
    await click(page.getByRole('button', { name: '旅行を削除する' }))
    await heading('削除済みの旅行').waitFor()
    assert.equal((await runtime.viewer.fetch('/api/v1' + tripUrl)).status, 404)
    const matching = page.locator('.trip-row').filter({ hasText: '北陸の温泉と鉄道をめぐる旅（検証用） ' + (device === 'desktop' ? 'PC' : 'モバイル') })
    await click(matching.getByRole('link', { name: '確認・復元' }))
    await click(page.getByRole('button', { name: '下書きとして復元' }))
    await page.getByRole('status').filter({ hasText: '旅行を下書きとして復元しました' }).waitFor()
    assert.equal((await page.locator('.page-head .badge').textContent()).trim(), '下書き')
    assert.equal((await runtime.viewer.fetch('/api/v1' + tripUrl)).status, 404)
    assert.deepEqual(errors, [])
    console.log('PASS', device, 'filter, dirty-form dialog, create, edit, publish, delete, restore, and responsive layout')
    await page.close()
  }
} finally {
  await browser?.close()
  await runtime.stop()
}
