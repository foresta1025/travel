import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, devices } from 'playwright-core'
import { startAdminTestRuntime } from './admin-test-runtime.mjs'

const destination = process.env.TRAVEL_ITINERARY_SCREENSHOTS
if (destination) await mkdir(destination, { recursive: true })

const runtime = await startAdminTestRuntime(async db => {
  await db.prepare(`INSERT INTO trips (id, title, start_date, start_precision, end_date, end_precision, region) VALUES
    ('trip-pc', '北陸の海と鉄道をめぐる旅', '2027-08-01', 'day', '2027-08-03', 'day', '北陸'),
    ('trip-mobile', '北陸の海と鉄道をめぐる旅', '2027-08-01', 'day', '2027-08-03', 'day', '北陸')`).run()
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
    const trip = device === 'desktop' ? 'trip-pc' : 'trip-mobile'
    const page = await browser.newPage(options)
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(origin + '/**', route => route.continue({
      headers: { ...route.request().headers(), 'cf-access-jwt-assertion': token },
    }))
    const click = locator => options.hasTouch ? locator.tap() : locator.click()
    const screenshot = async name => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
      if (destination) {
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.screenshot({ path: join(destination, device + '-' + name + '.png'), fullPage: true, animations: 'disabled' })
      }
    }
    const save = async button => {
      await Promise.all([page.waitForEvent('framenavigated', frame => frame === page.mainFrame()), click(button)])
      await page.getByRole('status').filter({ hasText: '日別・時程の変更を保存しました' }).waitFor()
    }
    const route = origin + '/trips/' + trip + '/days'
    await page.goto(route)
    await click(page.getByText('旅行期間から生成（3日）', { exact: true }))
    await save(page.getByRole('button', { name: '未登録の日を一括生成' }))
    assert.equal(await page.locator('.day-tabs a').count(), 3)

    await click(page.getByText('この日の詳細を編集', { exact: true }))
    const day = page.locator('form[data-itinerary-editor]').filter({ has: page.getByRole('button', { name: '日別記録を保存' }) })
    await day.locator('input[name=title]').fill('海岸と港町をめぐる')
    await click(day.getByText('任意の詳細', { exact: true }))
    await day.locator('textarea[name=summary]').fill('湾岸の散策とローカル線への乗車を記録します。')
    await day.locator('input[name=lodging]').fill('検証用の宿')
    await save(day.getByRole('button', { name: '日別記録を保存' }))

    await click(page.getByRole('link', { name: '訪問地点を追加', exact: false }).last())
    const editor = page.locator('#add-item form')
    await editor.getByLabel('場所名').fill('潮見海岸')
    await editor.locator('[name=actual_arrival_at_clock]').fill('09:15')
    await click(editor.getByText('任意の詳細', { exact: true }))
    await editor.getByLabel('施設分類').fill('景勝地')
    await editor.locator('select[name=prefecture_code]').selectOption('16')
    await editor.getByLabel('市区町村', { exact: true }).fill('検証市')
    await editor.getByLabel('Googleマップのリンク').fill('https://example.com/demo-map')
    await save(editor.getByRole('button', { name: '項目を追加' }))

    await click(page.getByRole('link', { name: '訪問地点を追加', exact: false }).last())
    await editor.getByLabel('場所名').fill('波音駅')
    await editor.locator('[name=actual_arrival_at_clock]').fill('18:45')
    await save(editor.getByRole('button', { name: '項目を追加' }))

    const station = page.locator('.itinerary-entry').filter({ has: page.locator('.entry-title', { hasText: '波音駅' }) })
    await click(station.locator(':scope > summary'))
    await click(station.getByRole('link', { name: 'この前に移動を追加' }))
    await editor.getByRole('radio', { name: '鉄道' }).check()
    await click(editor.getByRole('button', { name: /候補を使う · 潮見海岸/ }))
    await click(editor.getByRole('button', { name: /候補を使う · 波音駅/ }))
    await editor.locator('[name=planned_departure_at_clock]').fill('16:30')
    await editor.locator('[name=actual_departure_at_clock]').fill('16:45')
    await click(editor.getByText('任意の詳細', { exact: true }))
    await editor.locator('[name=mode_rail_route]').fill('海沿い検証線')
    await click(editor.locator('summary').filter({ hasText: /^乗車区間・乗り換え$/ }))
    const addSegment = editor.getByRole('button', { name: /乗車区間・乗り換えを追加/ })
    await click(addSegment)
    await click(addSegment)
    const segments = editor.locator('[data-repeat=segments] [data-row]')
    await segments.nth(0).getByLabel('事業者').fill('検証鉄道A')
    await segments.nth(0).getByLabel('路線', { exact: true }).fill('海岸線')
    await segments.nth(1).getByLabel('事業者').fill('検証鉄道B')
    await segments.nth(1).getByLabel('路線', { exact: true }).fill('港町線')
    await click(segments.nth(1).getByRole('button', { name: /上へ/ }))
    assert.equal(await segments.nth(0).getByLabel('事業者').inputValue(), '検証鉄道B')
    await click(segments.nth(0).getByRole('button', { name: /下へ/ }))
    await screenshot('input')
    await save(editor.getByRole('button', { name: '項目を追加' }))
    assert.deepEqual((await page.locator('.entry-title').allTextContents()).map(text => text.trim().split(/\s+/).at(-1)), ['潮見海岸', '鉄道', '波音駅'])
    await screenshot('timeline')

    const stationLink = page.locator('.itinerary-entry').filter({ has: page.locator('.entry-title', { hasText: '波音駅' }) })
    await click(stationLink.locator(':scope > summary'))
    await save(stationLink.getByRole('button', { name: '複製' }))
    assert.equal(await page.locator('.entry-title', { hasText: '波音駅' }).count(), 2)
    await click(page.locator('.day-tabs a').nth(1))
    await page.getByText('時程項目はまだありません。').waitFor()
    await click(page.getByRole('link', { name: '移動区間を追加', exact: false }).last())
    await editor.getByRole('radio', { name: 'フェリー' }).check()
    await editor.locator('[name=actual_departure_at_clock]').fill('22:15')
    await editor.locator('[name=actual_arrival_at_clock]').fill('06:35')
    const arrival = editor.locator('fieldset.event-time').filter({ has: page.getByText('実績 到着', { exact: true }) })
    await click(arrival.getByText('日時の指定'))
    await arrival.getByRole('checkbox', { name: '翌日' }).check()
    await save(editor.getByRole('button', { name: '項目を追加' }))
    await click(page.locator('.itinerary-entry > summary'))
    assert.equal(await page.locator('[name=actual_arrival_at_date]').inputValue(), '2027-08-03')

    const ferry = page.locator('.itinerary-entry').filter({ has: page.locator('.entry-title', { hasText: 'フェリー' }) })
    await click(ferry.getByText('別の日へ移動・削除', { exact: true }))
    const firstDayUrl = await page.locator('.day-tabs a').first().getAttribute('href')
    await ferry.locator('[name=targetDayId]').selectOption(new URL(firstDayUrl, origin).searchParams.get('day'))
    await save(ferry.getByRole('button', { name: '末尾へ移動する' }))
    assert.match(await page.locator('.entry-title').last().textContent(), /フェリー/)
    assert.equal(await ferry.locator('[name=actual_arrival_at_date]').inputValue(), '2027-08-03')
    await click(ferry.getByText('別の日へ移動・削除', { exact: true }))
    await ferry.getByRole('checkbox', { name: 'この項目を削除する' }).check()
    await save(ferry.getByRole('button', { name: '削除', exact: true }))
    assert.equal(await ferry.count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS', device, 'generate days, enter places, suggest endpoints, insert and order rides, duplicate, overnight input, move and delete')
    await page.close()
  }
} finally {
  await browser?.close()
  await runtime.stop()
}
