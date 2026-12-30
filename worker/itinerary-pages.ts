import { escape, page } from './admin-pages.ts'
import type { readItinerary, Day, Item, Segment, Waypoint } from './admin-itinerary.ts'
import { deletionImpact, missingDates, publicationTargets } from './admin-itinerary.ts'
import type { tripLookups } from './admin-trips.ts'
import { modeFields, modeIcons, modeLabels, timeKeys, timeLabels, visitLabels, type Clocks, type ModeKey, type TimesRow } from './itinerary-fields.ts'

type Editor = NonNullable<Awaited<ReturnType<typeof readItinerary>>>
type Lookup = Awaited<ReturnType<typeof tripLookups>>
const visibilityLabels = { private: '非公開（公開候補）', excluded: '非公開を維持', public: '公開対象' }
const fmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
})
const rootOf = (id: string) => '/trips/' + encodeURIComponent(id) + '/days'
const field = (label: string, name: string, value?: unknown, attrs = '') =>
  `<label class="item">${label}<input name="${name}" value="${escape(value)}" ${attrs}></label>`
const area = (label: string, name: string, value?: unknown, max = 3000) =>
  `<label class="item">${label}<textarea name="${name}" rows="3" maxlength="${max}">${escape(value)}</textarea></label>`
const metric = (label: string, name: string, value?: number | null, step = '1') =>
  field(label, name, value, `type="number" min="0" max="999999999999" step="${step}"`)
const km = (metres?: number | null) => metres == null ? null : metres / 1000
const hidden = (name: string, value: unknown) => `<input type="hidden" name="${name}" value="${escape(value)}">`
const option = (code: string, title: string, selected?: unknown) =>
  `<option value="${escape(code)}"${code === selected ? ' selected' : ''}>${escape(title)}</option>`

function publicationControl(row?: { visibility: string; publication_excluded: number }) {
  if (!row) return '<p class="hint">追加した項目は非公開です。公開範囲は保存後に設定できます。</p>'
  const state = row.publication_excluded ? 'excluded' : row.visibility
  return `<label class="item">公開対象<select name="publication">${Object.entries(visibilityLabels).map(([key, value]) => option(key, value, state)).join('')}</select></label>`
}
function rowBadge(row: { visibility: string; publication_excluded: number }) {
  return `<span class="badge ${row.visibility === 'public' ? 'public' : 'private'}">${row.publication_excluded ?
    '非公開を維持' : row.visibility === 'public' ? '公開対象' : '非公開'}</span>`
}
function submit(label: string, cls = 'button') {
  return `<button type="submit" class="${cls}">${label}</button>`
}
const feedback = '<p class="form-message" role="status" aria-live="polite" hidden></p>'
function form(editor: Editor, op: string, body: string, editorForm = false) {
  return `<form class="${editorForm ? 'itinerary-form' : 'itinerary-action'}" method="post" data-itinerary="${escape(editor.trip.id)}"${editorForm ? ' data-itinerary-editor' : ''}>
    ${hidden('op', op)}${hidden('revision', editor.trip.revision)}${body}${feedback}</form>`
}

function deleteSummary(editor: Editor, items: Item[], title: string) {
  const impact = deletionImpact(editor, items)
  return `<div class="delete-impact"><p><strong>削除対象</strong> ${escape(title)}</p>
    <p>訪問地点 ${impact.places}件、移動区間 ${impact.legs}件、経由地 ${impact.waypoints}件、乗車区間 ${impact.segments}件、写真の登録 ${impact.photos}件を削除します。</p>
    ${impact.cover ? '<p>旅行のカバー写真の指定も解除されます。</p>' : ''}
    ${impact.references ? `<p>参照元の移動区間 ${impact.references}件は残し、解除した地点名は管理画面だけに表示します。</p>` : ''}
    <p>削除した項目は個別に元に戻せません。</p></div>`
}

function loc(value?: string | null) {
  if (!value) return ['', '']
  return fmt.format(new Date(value)).split(' ')
}
function clocks(row?: TimesRow) {
  return row ? JSON.parse(row.local_clocks) as Clocks : {}
}
function timeFields(row?: TimesRow, place = false) {
  const undated = clocks(row)
  const keys = place ? [timeKeys[1], timeKeys[0], timeKeys[3], timeKeys[2]] : timeKeys
  return `<div class="event-times">${keys.map(key => {
    const [date, time] = loc(row?.[key])
    const local = undated[key]
    return `<fieldset class="event-time"><legend>${timeLabels[key]}</legend>
      ${field(timeLabels[key] + '時刻', key + '_clock', time || local?.time, 'type="time" step="1"')}
      <details class="time-options"><summary>日時の指定${date ? ` · ${escape(date)}` : local?.nextDay ? ' · 翌日' : ''}</summary>
        ${field('日付（指定しないと選択中の日）', key + '_date', date, 'type="date"')}
        <label class="check-line"><input name="${key}_next" type="checkbox"${local?.nextDay ? ' checked' : ''}> 翌日</label>
        <label class="check-line"><input name="${key}_clock_only" type="checkbox"${local ? ' checked' : ''}> 時刻だけを保存</label>
      </details></fieldset>`
  }).join('')}</div>`
}
function displayTime(item: Item) {
  const undated = clocks(item)
  const order = item.kind === 'place'
    ? ['actual_arrival_at', 'actual_departure_at', 'planned_arrival_at', 'planned_departure_at'] as const
    : ['actual_departure_at', 'planned_departure_at', 'actual_arrival_at', 'planned_arrival_at'] as const
  for (const key of order) {
    const [date, time] = loc(item[key])
    const local = undated[key]
    if (time) return `${date.slice(5).replace('-', '/')} ${time.slice(0, 5)}`
    if (local) return `${local.nextDay ? '翌日 ' : ''}${local.time.slice(0, 5)}`
  }
  return '時刻不明'
}
const nameOf = (item: Item) => item.name || (item.mode ? modeLabels[item.mode] : '移動区間')
function operationBar(editor: Editor, day: Day, item: Item, i: number, count: number) {
  const ids = hidden('itemId', item.id)
  return `<div class="timeline-operations">
    ${i > 0 ? form(editor, 'item-order', ids + hidden('direction', 'up') + submit('↑ 上へ', 'button secondary')) : ''}
    ${i < count - 1 ? form(editor, 'item-order', ids + hidden('direction', 'down') + submit('↓ 下へ', 'button secondary')) : ''}
    ${form(editor, 'item-duplicate', ids + submit('複製', 'button secondary'))}
    <details><summary>別の日へ移動・削除</summary>
      ${editor.days.length > 1 ? form(editor, 'item-move', ids + `<label class="item">移動先の日
        <select name="targetDayId" required><option value="">選択</option>${editor.days.filter(row => row.id !== day.id).map(row =>
          option(row.id, `${row.position}日目 ${row.title || row.date || '日付不明'}`)).join('')}</select></label>` + submit('末尾へ移動する', 'button secondary')) : ''}
      ${form(editor, 'item-delete', ids + deleteSummary(editor, [item], nameOf(item)) +
        '<label class="confirmation"><input type="checkbox" name="confirm" required> この項目を削除する</label>' + submit('削除', 'button danger'))}
    </details>
  </div>`
}

function endpoints(editor: Editor, item: Item | undefined, nearby: { before?: Item; after?: Item }) {
  return ['origin', 'destination'].map((key, index) => {
    const from = key as 'origin' | 'destination'
    const candidate = index === 0 ? nearby.before : nearby.after
    const title = index === 0 ? '出発地' : '到着地'
    const reference = item?.[`${from}_item_id`]
    const retained = item?.[`${from}_retained_name`]
    return `<div class="endpoint">
      <label class="item">${title}（既存地点）<select name="${key}_item_id">
        <option value="">参照しない</option>${editor.items.filter(row => row.kind === 'place').map(row => {
          const day = editor.days.find(day => day.id === row.day_id)!
          return option(row.id, `${day.position}日目 · ${row.position}番 · ${nameOf(row)}${candidate?.id === row.id ? '（候補）' : ''}`, reference)
        }).join('')}</select></label>
      ${candidate && !reference ? `<button class="button secondary choice-action" type="button" data-suggest="${key}_item_id" data-value="${escape(candidate.id)}">候補を使う · ${escape(nameOf(candidate))}</button>` : ''}
      ${field(title + '（自由入力）', key + '_name', item?.[`${from}_name`], 'maxlength="150"')}
      ${retained ? `<p class="hint">削除した参照先（管理者のみ） · ${escape(retained)}</p>` : ''}
    </div>`
  }).join('')
}

function waypointRow(row?: Waypoint) {
  const xyz = 'type="number" step="0.00000001"'
  return `<fieldset class="repeat-row" data-row><legend>経由地点</legend>
    ${hidden('id', row?.id)}${field('経由地名', 'name', row?.name, 'maxlength="150" required')}
    <div class="two">${field('緯度', 'latitude', row?.latitude, xyz)}${field('経度', 'longitude', row?.longitude, xyz)}</div>
    ${publicationControl(row)}
    <div class="actions">${rowButtons()}</div>
  </fieldset>`
}
function rowButtons() {
  return `<button class="button secondary" type="button" data-row-action="up">↑ 上へ</button>
    <button class="button secondary" type="button" data-row-action="down">↓ 下へ</button>
    <button class="button secondary" type="button" data-row-action="remove">行を取り除く</button>`
}
function segmentRow(row?: Segment) {
  return `<fieldset class="repeat-row" data-row><legend>乗車区間</legend>
    ${hidden('id', row?.id)}<div class="two">
      ${field('事業者', 'operator', row?.operator)}${field('路線', 'route', row?.route)}
      ${field('列車・便名', 'service_name', row?.service_name)}${field('列車・便番号', 'service_number', row?.service_number)}
      ${field('乗車地点', 'origin_name', row?.origin_name)}${field('降車地点', 'destination_name', row?.destination_name)}
    </div>
    <details><summary>この区間の予定・実績の日時、距離と費用</summary>${timeFields(row)}
    <div class="two">${metric('区間距離（km）', 'distance_km', km(row?.distance_m), '0.001')}
      ${metric('区間費用（円）', 'cost_yen', row?.fare_yen)}</div></details>
    ${publicationControl(row)}
    <div class="actions">${rowButtons()}</div>
  </fieldset>`
}
function repeating(name: string, title: string, rows: string, template: string, open: boolean) {
  return `<details class="edit-section"${open ? ' open' : ''}><summary>${title}</summary>
    <div data-repeat="${name}">${rows}</div><template data-template="${name}">${template}</template>
    <button class="button secondary choice-action" type="button" data-add-row="${name}">＋ ${title}を追加</button>
  </details>`
}

function itemForm(editor: Editor, day: Day, lookup: Lookup, kind: 'place' | 'leg', given?: Item, beforeId?: string) {
  const rows = editor.items.filter(item => item.day_id === day.id)
  const index = rows.findIndex(item => item.id === (given?.id ?? beforeId))
  const offset = index < 0 ? rows.length : index
  const nearby = { before: rows.slice(0, offset).reverse().find(item => item.kind === 'place'),
    after: rows.slice(offset + (given ? 1 : 0)).find(item => item.kind === 'place') }
  const item = given
  const checked = item?.mode ?? 'walk'
  const savedDetails = new Map<string, string>((JSON.parse(item?.mode_details_json ?? '[]') as { label: string; value: string }[]).map(
    field => [field.label, field.value]))
  const sub = item?.id
  let essentials
  let details
  if (kind === 'place') {
    essentials = field('場所名', 'name', item?.name, 'required maxlength="150" placeholder="例 金沢駅"') + timeFields(item, true)
    details = `<div class="two">
      ${field('施設分類', 'category', item?.category, 'maxlength="100" placeholder="例 駅、博物館、温泉"')}
      <label class="item">訪問区分<select name="visit_kind"><option value="">未登録</option>${Object.entries(visitLabels).map(([key,value]) => option(key,value,item?.visit_kind)).join('')}</select></label>
      <label class="item">都道府県<select name="prefecture_code"><option value="">未登録</option>${lookup.prefectures.map(row => option(row.code,row.label,item?.prefecture_code)).join('')}</select></label>
      ${field('市区町村', 'municipality_name', item?.municipality_name, 'maxlength="100"')}
      ${field('市区町村コード（5桁）', 'municipality_code', item?.municipality_code, 'inputmode="numeric" maxlength="5"')}
      ${field('緯度', 'latitude', item?.latitude, 'type="number" step="0.00000001"')}
      ${field('経度', 'longitude', item?.longitude, 'type="number" step="0.00000001"')}</div>
      ${field('住所', 'address', item?.address, 'maxlength="500"')}
      ${field('Googleマップのリンク', 'map_url', item?.place_map, 'type="url"')}
      ${field('関連サイトのリンク', 'website_url', item?.website_url, 'type="url"')}
      ${metric('費用（円・非公開）', 'cost_yen', item?.cost_yen)}`
  } else {
    essentials = `<fieldset><legend>交通手段</legend><div class="mode-buttons">${Object.entries(modeLabels).map(([key,title]) =>
      `<label class="mode-button"><input type="radio" name="mode" value="${key}"${checked === key ? ' checked' : ''}><span><span aria-hidden="true">${modeIcons[key as ModeKey]}</span> ${title}</span></label>`).join('')}</div></fieldset>
      <div class="two">${endpoints(editor, item, nearby)}</div>${timeFields(item)}`
    details = `${Object.entries(modeFields).map(([mode, fields]) => `<div class="mode-detail" data-mode-panel="${mode}"${mode !== checked ? ' hidden' : ''}>
      <h3>${modeLabels[mode as ModeKey]}の詳細</h3>
      <div class="two">${fields.map(([key,title]) => field(title, `mode_${mode}_${key}`, item?.mode === mode ? savedDetails.get(title) ?? (key === 'route' ? savedDetails.get('路線') : undefined) : '', 'maxlength="300"')).join('')}</div></div>`).join('')}
      ${area('経路情報', 'route_note', item?.route_note)}
      <div class="two">${metric('移動距離（km）', 'distance_km', km(item?.distance_m), '0.001')}
        ${metric('費用（円・非公開）', 'cost_yen', item?.fare_yen)}</div>
      ${field('地図リンク', 'map_url', item?.leg_map, 'type="url"')}
      ${field('関連リンク', 'related_url', item?.related_url, 'type="url"')}`
  }
  const segments = editor.segments.filter(row => row.leg_id === sub)
  const waypoints = editor.waypoints.filter(row => row.leg_id === sub)
  return form(editor, item ? 'item-edit' : 'item-create', hidden('dayId', day.id) + hidden('kind', kind) +
    (item ? hidden('itemId', item.id) : hidden('beforeId', beforeId)) + essentials +
    `<details class="edit-section"><summary>任意の詳細</summary>
    <div class="extra-fields">${details}${area('メモ', 'note', item?.note, 6000)}${publicationControl(item)}</div></details>
    ${kind === 'leg' ? repeating('waypoints', '経由地', waypoints.map(waypointRow).join(''), waypointRow(), waypoints.length > 0) +
      repeating('segments', '乗車区間・乗り換え', segments.map(segmentRow).join(''), segmentRow(), segments.length > 0) +
      '<label class="check-line"><input name="segments_complete" type="checkbox"' + (item?.segments_complete ? ' checked' : '') + '> 乗車区間で全経路を記録した</label>' : ''}
    <div class="actions">${submit(item ? '項目を保存' : '項目を追加')}${item ? '' :
      '<button type="submit" class="button secondary" value="continue">追加して続ける</button>'}</div>`, true)
}

function dayForm(editor: Editor, day?: Day) {
  return form(editor, day ? 'day-edit' : 'day-create',
    (day ? hidden('dayId', day.id) : '') +
    `<div class="two">${field('日付（任意）', 'date', day?.date, 'type="date"')}${field('日別タイトル', 'title', day?.title, 'maxlength="120"')}</div>
    <details class="edit-section"><summary>任意の詳細</summary><div class="extra-fields">
      ${area('概要', 'summary', day?.summary)}
      ${field('宿泊先', 'lodging', day?.lodging)}
      ${area('メモ', 'note', day?.note, 6000)}
      <div class="two">${metric('移動距離（km）', 'distance_km', km(day?.distance_m), '0.001')}
        ${metric('費用（円・非公開）', 'cost_yen', day?.cost_yen)}</div>
      ${publicationControl(day)}
    </div></details><div class="actions">${submit(day ? '日別記録を保存' : '日別記録を追加')}</div>`, true)
}

function addEditor(editor: Editor, day: Day, lookup: Lookup, kind: 'place' | 'leg', before?: string) {
  const title = kind === 'place' ? '訪問地点を追加' : '移動区間を追加'
  return `<section class="panel form-panel" id="add-item"><h3>${title}</h3>${itemForm(editor, day, lookup, kind, undefined, before)}</section>`
}

export function itineraryPage(editor: Editor, lookup: Lookup, url: URL) {
  const root = rootOf(editor.trip.id)
  const sel = editor.days.find(day => day.id === url.searchParams.get('day')) ?? editor.days[0]
  const tripUrl = sel ? `${root}?day=${encodeURIComponent(sel.id)}` : root
  const rows = editor.items.filter(item => item.day_id === sel?.id)
  const add = url.searchParams.get('add')
  const kind = add === 'place' || add === 'leg' ? add : undefined
  const before = url.searchParams.get('before')
  const focusItem = url.searchParams.get('focus')
  const pageSize = 30
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const target = focusItem ?? before ?? url.searchParams.get('target')
  const targetIndex = rows.findIndex(item => item.id === target)
  const requested = Number(url.searchParams.get('page'))
  const pageNumber = targetIndex >= 0 ? Math.floor(targetIndex / pageSize) + 1 : kind ? pages
    : Number.isSafeInteger(requested) ? Math.max(1, Math.min(requested, pages)) : 1
  const offset = (pageNumber - 1) * pageSize
  const visible = rows.slice(offset, offset + pageSize)
  const pageLink = (number: number, label: string) => `<a class="button secondary" href="${tripUrl}&page=${number}#timeline">${label}</a>`
  const dates = missingDates(editor)
  const bulk = url.searchParams.get('bulk')
  const scope = bulk === 'day' ? sel?.id : undefined
  const targets = bulk ? publicationTargets(editor, scope) : []
  return page('日別記録・時程', `
    <nav class="crumb"><a href="/">旅行一覧</a><span aria-hidden="true">›</span>
    <a href="/trips/${encodeURIComponent(editor.trip.id)}">旅行の編集</a></nav>
    <section class="page-head"><div><h1>日別記録・時程</h1><p>${escape(editor.trip.title)}</p></div>
    <a class="button secondary" href="/trips/${encodeURIComponent(editor.trip.id)}/preview">公開内容を確認</a></section>
    ${editor.trip.visibility === 'public' ? '<p class="notice caution">公開中です。日別記録や時程の変更を保存すると、旅行は下書きに戻ります。</p>' : ''}
    <div class="itinerary-grid">
      <aside class="panel itinerary-sidebar">
        <h2>旅行の日程</h2>
        <nav class="day-tabs" aria-label="日付の切り替え">
          ${editor.days.map(day => `<a href="${root}?day=${encodeURIComponent(day.id)}"${sel?.id === day.id ? ' aria-current="page"' : ''}>
            <strong>${day.position}日目</strong><span>${escape(day.title ?? day.date ?? '日付不明')}</span></a>`).join('')}
        </nav>
        <details class="edit-section"${!sel ? ' open' : ''}><summary>＋ 日別記録を追加</summary>${dayForm(editor)}</details>
        ${dates.length ? `<details class="edit-section"><summary>旅行期間から生成（${dates.length}日）</summary>
          <p class="hint">未登録の日付だけを順番に末尾へ追加します。既存の日別記録はそのままです。</p>
          ${form(editor, 'generate', submit('未登録の日を一括生成'))}</details>` : ''}
        <a class="button secondary" href="${tripUrl}${sel ? '&' : '?'}bulk=trip#bulk">旅行全体の公開対象を指定</a>
      </aside>
      <section class="itinerary-main">
        ${bulk ? `<section class="panel form-panel" id="bulk">
          <h2>${scope ? 'この日' : '旅行全体'}の公開対象を確認</h2>
          <p class="hint">「非公開を維持」の項目とその配下、写真は変更しません。旅行を公開するには別途、公開確認が必要です。</p>
          ${targets.length ? `<ul class="targets">${targets.map(row => `<li>${escape(row.label)}</li>`).join('')}</ul>
            ${form(editor, 'bulk-public', hidden('dayId', scope) +
              '<label class="confirmation"><input type="checkbox" name="confirm" required> 上の項目を公開対象に指定する</label>' + submit('対象を一括指定'))}`
            : '<p class="empty">変更対象はありません。</p>'}</section>` : ''}
        ${sel ? `<section class="panel itinerary-day"><div class="list-title">
          <div><h2>${sel.position}日目 ${escape(sel.title ?? '')}</h2><p class="hint">${escape(sel.date ?? '日付不明')}</p></div>${rowBadge(sel)}</div>
          <details class="edit-section"><summary>この日の詳細を編集</summary>${dayForm(editor, sel)}
            <div class="actions">
            ${editor.days.indexOf(sel) > 0 ? form(editor, 'day-order', hidden('dayId', sel.id) + hidden('direction', 'up') + submit('↑ 日を上へ', 'button secondary')) : ''}
            ${editor.days.indexOf(sel) < editor.days.length - 1 ? form(editor, 'day-order', hidden('dayId', sel.id) + hidden('direction', 'down') + submit('↓ 日を下へ', 'button secondary')) : ''}
            </div>
            <details class="edit-section"><summary>この日を削除</summary>${form(editor, 'day-delete', hidden('dayId', sel.id) +
              deleteSummary(editor, rows, `${sel.position}日目 ${sel.title ?? sel.date ?? '日付不明'}`) +
              '<label class="confirmation"><input type="checkbox" name="confirm" required> この日と時程項目を削除する</label>' + submit('日別記録を削除', 'button danger'))}</details>
          </details>
          <a class="button secondary" href="${tripUrl}&bulk=day#bulk">この日の公開対象を指定</a>
        </section>
        <section class="timeline-editor" id="timeline" aria-label="時程表">
        <div class="list-title"><h2>時程表</h2><span class="hint">${rows.length}件</span></div>
        ${pages > 1 ? `<nav class="actions itinerary-pagination" aria-label="時程表のページ切り替え">
          ${pageNumber > 1 ? pageLink(pageNumber - 1, '前の項目') : ''}
          <span>${offset + 1}–${offset + visible.length}件目</span>
          ${pageNumber < pages ? pageLink(pageNumber + 1, '次の項目') : ''}</nav>` : ''}
        ${visible.map((item, i) => `
          ${kind && before === item.id ? addEditor(editor, sel, lookup, kind, item.id) : ''}
          <details class="panel itinerary-entry" id="item-${escape(item.id)}"${focusItem === item.id ? ' open' : ''}>
            <summary><span class="time-stamp">${escape(displayTime(item))}</span><span class="entry-title"><span aria-hidden="true">${item.kind === 'place' ? '📍' : modeIcons[item.mode ?? 'other']}</span>
              ${escape(nameOf(item))}</span>${rowBadge(item)}</summary>
            <div class="entry-body"><div class="insert-actions">
              <a href="${tripUrl}&add=place&before=${encodeURIComponent(item.id)}#add-item">この前に地点を追加</a>
              <a href="${tripUrl}&add=leg&before=${encodeURIComponent(item.id)}#add-item">この前に移動を追加</a>
            </div>${itemForm(editor, sel, lookup, item.kind, item)}
              ${operationBar(editor, sel, item, offset + i, rows.length)}</div>
          </details>`).join('')}
        ${!rows.length && !kind ? '<p class="panel empty">時程項目はまだありません。</p>' : ''}
        ${kind && targetIndex < 0 ? addEditor(editor, sel, lookup, kind) : ''}
        <div class="actions quick-add"><a class="button" href="${tripUrl}&add=place#add-item">＋ 訪問地点を追加</a>
          <a class="button secondary" href="${tripUrl}&add=leg#add-item">＋ 移動区間を追加</a></div>
        </section>` : '<p class="panel empty">日別記録を追加すると、時程表を編集できます。</p>'}
      </section>
    </div>`, url.searchParams.get('notice'))
}
