import { visitLabels as visits } from './itinerary-fields.ts'
import type { EventTimeKey, EventTimes, Photo, TripDetail } from '../src/data/types'
import { travelLabels, visibilityLabels, type AdminTrip, type AdminTripRow, type listAdminTrips, type tripLookups } from './admin-trips.ts'

export function escape(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]!)
}

const tripPath = (id: string) => '/trips/' + encodeURIComponent(id)
const number = new Intl.NumberFormat('ja-JP')
const status = (trip: AdminTripRow) => trip.deleted_at ? '削除済み' : visibilityLabels[trip.visibility]
const period = ({ start_date, end_date }: AdminTripRow) =>
  [start_date, end_date === start_date ? null : end_date].filter(Boolean).join(' – ') || '日付不明'

const announcements: Record<string, string> = {
  created: '下書きを作成しました。',
  saved: '変更を保存しました。',
  published: '旅行を公開しました。',
  deleted: '旅行を削除しました。削除済み一覧から復元できます。',
  restored: '旅行を下書きとして復元しました。',
  itinerary_saved: '日別・時程の変更を保存しました。',
}

export function page(title: string, content: string, notice?: string | null) {
  const message = notice && Object.hasOwn(announcements, notice) ? announcements[notice] : ''
  return `<!doctype html>
<html lang="ja">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} | Travel Archive</title><link rel="stylesheet" href="/assets/admin.css">
<script type="module" src="/assets/admin.js"></script><script type="module" src="/assets/itinerary.js"></script></head>
<body>
<header class="masthead"><div class="wrap masthead-inner">
<a class="brand" href="/"><span class="brand-mark" aria-hidden="true">旅</span><span>Travel Archive</span></a>
<a class="masthead-label" href="/data">データ管理</a></div></header>
<main class="wrap">
${message ? `<p class="notice" role="status">${escape(message)}</p>` : ''}
${content}
</main>
</body></html>`
}

export function dataPage() {
  return page('データ管理', `
    <nav class="crumb"><a href="/">旅行一覧</a><span aria-hidden="true">›</span><span>データ管理</span></nav>
    <section class="page-head"><h1>データ管理</h1></section>
    <section class="panel form-panel backup-panel"><h2>全旅行のバックアップ</h2>
      <p>非公開・削除済みの旅行、管理者メモ、同行者、費用、写真の登録情報を含むJSONを保存できます。</p>
      <p>個人情報を含むため、安全な場所に保管してください。写真ファイル本体は別途保管が必要です。</p>
      <div class="actions"><a class="button" href="/api/admin/v1/export">バックアップをダウンロード（JSON）</a></div>
    </section>`)
}

function options(labels: Record<string, string>, selected: string | null | undefined) {
  return Object.entries(labels).map(([key, label]) =>
    `<option value="${escape(key)}"${key === selected ? ' selected' : ''}>${escape(label)}</option>`).join('')
}
const editLink = (trip: AdminTripRow) => `<a href="${tripPath(trip.id)}">${escape(trip.title)}</a>`

export function listPage(data: Awaited<ReturnType<typeof listAdminTrips>>, url: URL) {
  const { trips, counts } = data
  const years = Object.fromEntries(data.years.map(year => [year, `${year}年`]))
  function pageLink(pageNumber: number, label: string) {
    const params = new URLSearchParams(url.search)
    params.delete('notice')
    params.set('page', String(pageNumber))
    return `<a class="button secondary" href="/?${escape(params)}">${label}</a>`
  }
  return page('旅行一覧', `
    <section class="page-head">
      <div><h1>旅行一覧</h1><p>登録した旅行の編集と公開状況の確認ができます。</p></div>
      <a class="button" href="/trips/new"><span aria-hidden="true">＋</span> 新規作成</a>
    </section>
    <div class="metrics" aria-label="登録状況">
      ${[['登録旅行', counts.total], ['公開中', counts.public], ['下書き', counts.draft], ['非公開', counts.private]].map(([label, count]) =>
        `<div class="metric"><span>${label}</span><strong>${number.format(Number(count))}<small> 件</small></strong></div>`).join('')}
    </div>
    <section class="panel filter-panel" aria-labelledby="filter-title">
      <h2 id="filter-title">旅行を絞り込む</h2>
      <form class="filter-form" action="/" method="get">
        <label class="item">旅行名<input name="q" type="search" value="${escape(data.query)}" placeholder="旅行名を入力"></label>
        <label class="item">年<select name="year"><option value="">すべて</option>
          ${options(years, data.year)}${options({ unknown: '日付不明' }, data.year)}</select></label>
        <label class="item">公開状態<select name="state"><option value="">すべて</option>
          ${options({ ...visibilityLabels, deleted: '削除済み' }, data.state)}</select></label>
        <label class="item">実施状態<select name="travel"><option value="">すべて</option>
          ${options(travelLabels, data.travel)}</select></label>
        <button class="button secondary" type="submit">検索</button>
      </form>
    </section>
    <section class="records" aria-label="検索結果">
      <div class="list-title"><h2>${data.state === 'deleted' ? '削除済みの旅行' : '登録した旅行'}</h2>
        <a href="${data.state === 'deleted' ? '/' : '/?state=deleted'}">${data.state === 'deleted' ? '旅行一覧へ' : `削除済みを見る（${counts.deleted}件）`}</a></div>
      <p class="result-count">${data.matching}件</p>
      ${trips.length ? `<ul class="trip-list">${trips.map(trip => `<li class="trip-row">
        <div><h3>${editLink(trip)}</h3><p>${escape(period(trip))} <span class="divider">·</span> ${travelLabels[trip.travel_status]}</p></div>
        <div class="row-end"><span class="badge ${trip.deleted_at ? 'deleted' : trip.visibility}">${status(trip)}</span>
        <a class="row-action" href="${tripPath(trip.id)}">${trip.deleted_at ? '確認・復元' : '編集'} <span aria-hidden="true">›</span></a></div>
      </li>`).join('')}</ul>` : '<p class="empty panel">条件に一致する旅行はありません。</p>'}
      <nav class="actions" aria-label="ページ切り替え">${data.page > 1 ? pageLink(data.page - 1, '前へ') : ''}
        ${data.has_more ? pageLink(data.page + 1, '次へ') : ''}</nav>
    </section>`, url.searchParams.get('notice'))
}

function dateInput(name: 'start' | 'end', label: string, trip?: AdminTrip) {
  const precision = name === 'start' ? trip?.start_precision : trip?.end_precision
  const date = name === 'start' ? trip?.start_date : trip?.end_date
  return `<div class="date-group"><label class="item">${label}の精度
    <select data-precision name="${name}_precision">${options({ '': '不明', day: '日まで', month: '月まで', year: '年のみ' }, precision ?? '')}</select>
    </label><label class="item">${label}
    <input name="${name}_date" type="${precision === 'day' ? 'date' : 'text'}" value="${escape(date)}" maxlength="10" placeholder="例 2027-04-15">
    </label></div>`
}

function selection(name: string, choices: { code: string; label: string }[], selected: string[]) {
  return `<div class="choices">${choices.map(({ code, label }) => `<label class="choice"><input type="checkbox" name="${name}" value="${escape(code)}"${selected.includes(code) ? ' checked' : ''}>
    <span>${escape(label)}</span></label>`).join('')}</div>`
}

export function editPage(lookups: Awaited<ReturnType<typeof tripLookups>>, trip?: AdminTrip, notice?: string | null) {
  const path = trip ? tripPath(trip.id) : ''
  return page(trip ? '旅行の編集' : '旅行の新規作成', `
    <nav class="crumb"><a href="/">旅行一覧</a><span aria-hidden="true">›</span><span>${trip ? '編集' : '新規作成'}</span></nav>
    <section class="page-head"><div><h1>${trip ? '旅行の編集' : '旅行の新規作成'}</h1>
      <p>${trip ? escape(trip.title) : '旅行名だけで下書きを作成できます。'}</p></div>
      ${trip ? `<div class="actions"><span class="badge ${trip.visibility}">${status(trip)}</span>
        <a class="button secondary" href="${path}/days">日別記録・時程へ</a></div>` : ''}</section>
    ${trip?.visibility === 'public' ? '<p class="notice caution">公開中です。編集して保存すると一度下書きに戻ります。保存後に公開内容を確認し、再公開してください。</p>' : ''}
    <form class="editor" data-form="save" data-id="${escape(trip?.id)}" data-revision="${trip?.revision ?? ''}" method="post">
      <section class="panel form-panel"><h2>基本情報</h2>
        <label class="item">旅行名 <span class="required">必須</span><input name="title" type="text" value="${escape(trip?.title)}" required maxlength="120" placeholder="例 春の北陸旅行"></label>
        <div class="date-fields">${dateInput('start', '開始日', trip)}${dateInput('end', '終了日', trip)}</div>
        <div class="two"><label class="item">実施状態<select name="travel_status">${options(travelLabels, trip?.travel_status ?? 'unknown')}</select></label>
        ${trip ? `<label class="item">保存時の公開状態<select name="visibility">${options({ draft: '下書き', private: '非公開' }, trip.visibility === 'private' ? 'private' : 'draft')}</select></label>` : ''}
        </div>
        <label class="item">旅行概要<textarea name="summary" rows="4" maxlength="3000" placeholder="一般閲覧者に表示される説明">${escape(trip?.summary)}</textarea></label>
      </section>
      <section class="panel form-panel"><h2>訪問地域と交通手段</h2>
        <label class="item">訪問地域<input name="region" maxlength="120" value="${escape(trip?.region)}" placeholder="例 北陸"></label>
        <details class="regions"${trip?.prefectures.length ? ' open' : ''}><summary>都道府県を選ぶ <span class="hint">複数選択可</span></summary>
          ${selection('prefectures', lookups.prefectures, trip?.prefectures ?? [])}</details>
        <fieldset><legend>主な交通手段 <span class="hint">複数選択可</span></legend>
          ${selection('modes', lookups.modes, trip?.modes ?? [])}</fieldset>
        <label class="item">タグ<input name="tags" maxlength="1000" value="${escape(trip?.tags.join(', '))}" placeholder="例 温泉, 冬旅">
          <span class="hint">複数のタグはカンマで区切ります。</span></label>
      </section>
      <details class="panel form-panel extra" ${trip && (trip.distance_m !== null || trip.cost_yen !== null || trip.companions || trip.admin_note) ? 'open' : ''}>
        <summary>任意の詳細</summary><div class="extra-fields">
          <label class="item">移動距離（km）<input name="distance_km" type="number" min="0" max="999999999" step="0.001" value="${trip?.distance_m != null ? trip.distance_m / 1000 : ''}"></label>
          <div class="private-fields"><h3>管理者だけに表示</h3>
          <label class="item">費用（円）<input name="cost_yen" type="number" min="0" max="999999999999" step="1" value="${escape(trip?.cost_yen)}"></label>
          <label class="item">同行者<input name="companions" maxlength="500" value="${escape(trip?.companions)}"></label>
          <label class="item">管理者メモ<textarea name="admin_note" rows="4" maxlength="6000">${escape(trip?.admin_note)}</textarea></label>
          </div>
        </div>
      </details>
      <div class="actions save-bar"><button class="button" type="submit">${trip ? '変更を保存' : '下書きを作成'}</button>
      ${trip ? `<a class="button secondary" href="${path}/preview">公開内容を確認</a>` :
        '<button class="button secondary" type="submit" value="itinerary">保存して時程入力へ</button><a class="button secondary" href="/">キャンセル</a>'}
      <p class="form-message" role="status" aria-live="polite" hidden></p></div>
    </form>
    ${trip ? `<a class="danger-link" href="${path}/delete">この旅行を削除</a>` : ''}`, notice)
}

function actionForm(trip: AdminTrip, action: 'publish' | 'delete' | 'restore', fields: string, label: string) {
  return `<form data-form="${action}" data-id="${escape(trip.id)}" data-revision="${trip.revision}" method="post">
    ${fields}<div class="actions"><button class="button ${action === 'delete' ? 'danger' : ''}" type="submit">${label}</button>
      <a class="button secondary" href="${tripPath(trip.id)}">戻る</a></div>
    <p class="form-message" role="status" aria-live="polite" hidden></p></form>`
}
const confirm = (name: string, caption: string) =>
  `<label class="confirmation"><input type="checkbox" name="${name}" required><span>${caption}</span></label>`

const japanDateTime = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
})
function detailFields(fields: [string, string | number | undefined][]) {
  const values = fields.filter(([, value]) => value != null && value !== '')
  return values.length ? `<dl class="preview-meta">${values.map(([key, value]) =>
    `<dt>${escape(key)}</dt><dd>${escape(value)}</dd>`).join('')}</dl>` : ''
}
function previewTimes(data: EventTimes) {
  const times: [string, EventTimeKey][] = [
    ['予定 出発', 'planned_departure_at'], ['予定 到着', 'planned_arrival_at'],
    ['実績 出発', 'actual_departure_at'], ['実績 到着', 'actual_arrival_at'],
  ]
  return detailFields(times.map(([label, key]) => {
    const value = data[key]
    const clock = data.local_clocks?.[key]
    return [label, value ? japanDateTime.format(new Date(value))
      : clock ? `${clock.nextDay ? '翌日 ' : ''}${clock.time}（時刻のみ）` : undefined]
  }))
}
function previewImage(photo: Photo) {
  const name = photo.storage_key.split('/').at(-1)
  return `<figure class="preview-photo"><img src="/assets/preview/${escape(name)}" alt="${escape(photo.alt)}">
    ${photo.caption ? `<figcaption>${escape(photo.caption)}</figcaption>` : ''}</figure>`
}
function previewTimeline(days: TripDetail['days']) {
  if (!days.length) return '<p>公開対象の時程はありません。</p>'
  return days.map(({ day, items }) => `<section class="preview-day">
    <h3>${day.day_number}日目 ${escape(day.date ?? '日付不明')} ${escape(day.title)}</h3>
    ${day.summary ? `<p>${escape(day.summary)}</p>` : ''}
    ${day.note ? `<p>${escape(day.note)}</p>` : ''}
    ${detailFields([['宿泊先', day.lodging], ['移動距離（km）', day.distance_km]])}
    ${items.length ? `<ol class="preview-items">${items.map(item => {
      const { detail } = item
      const fields = item.type === 'leg'
        ? detailFields([
          ['出発地', item.origin], ['到着地', item.destination], ['経由地', item.detail.waypoints.join('、')],
          ['経路', item.detail.route_note], ['出典', item.detail.route_source],
          ['距離（km）', item.detail.distance_km], ['地図', detail.map_url], ['関連リンク', item.detail.related_url],
          ...item.detail.mode_details.map(field => [field.label, field.value] as [string, string]),
        ]) + item.detail.segments.map(segment => `<div class="preview-segment"><h4>乗車区間</h4>
          ${detailFields([['事業者', segment.operator], ['路線', segment.route], ['便名', segment.service_name],
            ['番号', segment.service_number], ['出発地', segment.origin_name], ['到着地', segment.destination_name],
            ['距離（km）', segment.distance_km]])}${previewTimes(segment)}</div>`).join('')
        : detailFields([['種類', item.detail.category], ['住所', item.detail.address],
          ['都道府県・市区町村', [item.detail.prefecture_name, item.detail.municipality_name].filter(Boolean).join(' ')],
          ['訪問区分', item.detail.visit_kind ? visits[item.detail.visit_kind as keyof typeof visits] : undefined],
          ['緯度', item.detail.latitude], ['経度', item.detail.longitude], ['地図', detail.map_url],
          ['関連リンク', item.detail.website_url]]) + item.photos.map(previewImage).join('')
      return `<li><strong>${escape(item.type === 'leg' ? modeLabels[item.detail.mode] : item.detail.name)}</strong>
        ${previewTimes(detail)}${fields}${item.note ? `<p>${escape(item.note)}</p>` : ''}</li>`
    }).join('')}</ol>` : '<p>公開対象の項目はありません。</p>'}</section>`).join('')
}

export function previewPage(trip: AdminTrip, preview: TripDetail) {
  const { trip: visible, days } = preview
  return page('公開内容の確認', `
    <nav class="crumb"><a href="/">旅行一覧</a><span aria-hidden="true">›</span><a href="${tripPath(trip.id)}">編集</a><span aria-hidden="true">›</span><span>公開内容の確認</span></nav>
    <section class="page-head"><div><h1>公開内容の確認</h1><p>保存済みの内容から、一般閲覧者に返る情報を確認できます。</p></div></section>
    ${trip.travel_status === 'planned' ? '<p class="notice caution">これは予定の旅行です。公開すると、日付や行き先を一般閲覧者も確認できます。</p>' : ''}
    <section class="panel form-panel"><h2>${escape(visible.title)}</h2>
      <p>${escape(period(trip))} <span class="divider">·</span> ${travelLabels[trip.travel_status]}</p>
      ${visible.summary ? `<p class="preview-summary">${escape(visible.summary)}</p>` : ''}
      <dl class="preview-meta"><dt>訪問地域・都道府県</dt><dd>${escape([visible.region, ...visible.prefectures].filter(Boolean).join('、') || '未登録')}</dd>
      <dt>交通手段</dt><dd>${escape(visible.modes.map(mode => modeLabels[mode]).join('、') || '未登録')}</dd>
      <dt>移動距離</dt><dd>${visible.distance_km == null ? '未登録' : escape(number.format(visible.distance_km) + ' km')}</dd></dl>
      ${preview.cover ? previewImage(preview.cover) : ''}
      <details class="preview-details"><summary>公開対象の時程と詳細（${days.length}日分）</summary>
        ${previewTimeline(days)}</details>
    </section>
    <section class="panel form-panel"><h2>公開前の確認</h2>
      <p>同行者・費用・管理者メモは公開されません。旅行を公開しても、個別に非公開の項目は非公開のままです。</p>
      ${actionForm(trip, 'publish', confirm('confirmPublic', '公開する内容を確認し、概要や時程に非公開にすべき個人情報が含まれていないことを確認しました。')
      + (trip.travel_status === 'planned' ? confirm('confirmPlanned', '予定の日程や行き先を一般公開することに同意します。') : ''), '旅行を公開する')}
    </section>`)
}

const modeLabels = { rail: '鉄道', car: '自動車', walk: '徒歩', bus: 'バス', ship: 'フェリー', flight: '飛行機', other: 'その他' }

export function deletePage(trip: AdminTrip) {
  return page('旅行の削除を確認', `<section class="page-head"><div><h1>旅行の削除を確認</h1><p>${escape(trip.title)}</p></div></section>
    <section class="panel form-panel"><p>削除すると、旅行は公開サイトと登録一覧から見えなくなります。記録は残るため、削除済み一覧から復元できます。</p>
    ${actionForm(trip, 'delete', confirm('confirmDelete', 'この旅行を削除することを確認しました。'), '旅行を削除する')}</section>`)
}

export function restorePage(trip: AdminTrip) {
  return page('削除済みの旅行', `<nav class="crumb"><a href="/?state=deleted">削除済みの一覧</a></nav>
    <section class="page-head"><div><h1>${escape(trip.title)}</h1><p>${escape(period(trip))}</p></div><span class="badge deleted">削除済み</span></section>
    <section class="panel form-panel"><p>復元すると下書きに戻ります。公開するには、復元後に公開内容を確認してください。</p>
      ${actionForm(trip, 'restore', '', '下書きとして復元')}</section>`)
}

export function missingPage() {
  return page('旅行が見つかりません', '<section class="panel form-panel"><h1>旅行が見つかりません</h1><p><a href="/">旅行一覧に戻る</a></p></section>')
}
