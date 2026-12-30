import '@fontsource-variable/manrope'
import './style.css'
import { travelRepository } from './data/repository'
import type { EventTimeKey, EventTimes, Mode, Photo, Segment, TimelineItem, Trip, TripDetail, TripListEntry } from './data/types'

const svg = import.meta.glob<string>(
  '/node_modules/lucide-static/icons/{compass,map-pin,calendar-days,route,arrow-right,arrow-left,arrow-up-right,chevron-down,chevron-right,train-front,car-front,plane,footprints,bus,ship,search,image,clock,move-horizontal,panels-top-left,list,menu,notebook-text,map-pinned}.svg',
  { eager: true, query: '?raw', import: 'default' },
)

function icon(name: string) {
  return `<span class="icon" aria-hidden="true">${svg[`/node_modules/lucide-static/icons/${name}.svg`]}</span>`
}

const modes: Record<Mode, { label: string; icon: string }> = {
  rail: { label: '鉄道', icon: 'train-front' },
  car: { label: '自動車', icon: 'car-front' },
  flight: { label: '飛行機', icon: 'plane' },
  walk: { label: '徒歩', icon: 'footprints' },
  bus: { label: 'バス', icon: 'bus' },
  ship: { label: 'フェリー', icon: 'ship' },
  other: { label: 'その他', icon: 'route' },
}

function html(value: string | number) {
  const replacements: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return String(value).replace(/[&<>"']/g, character => replacements[character])
}

function dateLabel(date: string, separator = '.') {
  return date.split('-').join(separator)
}

function period(trip: Trip) {
  if (!trip.start_date) return trip.end_date ? `終了 ${dateLabel(trip.end_date)}` : '日付未登録'
  const start = dateLabel(trip.start_date)
  if (!trip.end_date || trip.end_date === trip.start_date) return start
  const end = trip.end_date.length > 4 && trip.end_date.slice(0, 4) === trip.start_date.slice(0, 4)
    ? dateLabel(trip.end_date.slice(5))
    : dateLabel(trip.end_date)
  return `${start} – ${end}`
}

const japanTime = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const japanDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', dateStyle: 'short' })

function timeLabel(value: string | null | undefined, day: string | null) {
  if (!value) return '未登録'
  const instant = new Date(value)
  const date = japanDate.format(instant)
  const time = japanTime.format(instant)
  return date === day ? time : `${dateLabel(date.slice(5), '/')} ${time}`
}

const number = new Intl.NumberFormat('ja-JP')
const distance = (value: number) => `${number.format(value)} km`
const tripUrl = (id: string) => `/trips/${encodeURIComponent(id)}`

function photoUrl(photo: Photo) {
  return '/' + photo.storage_key.split('/').map(encodeURIComponent).join('/')
}

function photoImage(photo: Photo, cl = '') {
  return `<img class="${cl}" src="${html(photoUrl(photo))}" alt="${html(photo.alt)}" decoding="async">`
}

function badge(trip: Trip) {
  const label = trip.status === 'sample' ? 'サンプル旅程'
    : trip.travel_status === 'planned' ? '旅行予定'
    : trip.travel_status === 'completed' ? '確認済みの記録' : '旅行記録'
  return `<span class="badge ${trip.status}">${label}</span>`
}

function transportLabels(trip: Trip) {
  return trip.modes.length
    ? trip.modes.map(mode => `<span class="mode-chip ${mode}">${icon(modes[mode].icon)}${modes[mode].label}</span>`).join('')
    : '<span class="muted">未登録</span>'
}

function brand() {
  return `<a class="brand" href="/"><span class="brand-icon">${icon('compass')}</span><span>Travel Archive</span></a>`
}

function frame(content: string, active: 'home' | 'trips') {
  return `<a class="skip" href="#main">本文へ移動</a>
    <header class="site-header">
      <div class="shell topbar">
        ${brand()}
        <nav class="main-nav" aria-label="メインナビゲーション">
          <a href="/" ${active === 'home' ? 'aria-current="page"' : ''}>ホーム</a>
          <a href="/trips" ${active === 'trips' ? 'aria-current="true"' : ''}>旅行一覧</a>
        </nav>
        <span class="preview-label"><span></span>サンプル版</span>
      </div>
    </header>
    <main id="main" class="shell">${content}</main>
    <footer class="site-footer"><div class="shell footer-inner">
      ${brand()}<p>国内旅行の記録</p>
    </div></footer>`
}

function tripGeography(trip: Trip) {
  return html([trip.region, ...trip.prefectures].filter(Boolean).join('・') || '地域未登録')
}

function tripCard({ trip, cover }: TripListEntry) {
  return `<article class="trip-card">
    <a href="${tripUrl(trip.id)}">
      <div class="card-image">
        ${cover ? photoImage(cover) : `<span class="no-photo">${icon('image')}写真未登録</span>`}
        ${cover?.demo ? '<span class="demo-label">デモ画像</span>' : ''}
      </div>
      <div class="card-body">
        <div class="card-geography">${icon('map-pin')}${tripGeography(trip)}</div>
        <h3>${html(trip.title)}</h3>
        <div class="card-date">${icon('calendar-days')}<span>${html(period(trip))}</span></div>
        <div class="card-modes">${transportLabels(trip)}</div>
        <div class="card-bottom">${badge(trip)}<span class="card-arrow">${icon('arrow-right')}</span></div>
      </div>
    </a>
  </article>`
}

function tripListRow({ trip, cover }: TripListEntry) {
  return `<li>
    <a class="trip-row" href="${tripUrl(trip.id)}">
      <div class="trip-row-copy">
        <div class="trip-row-heading"><h3>${html(trip.title)}</h3>${badge(trip)}</div>
        <div class="trip-row-meta">
          <span class="card-date">${icon('calendar-days')}${html(period(trip))}</span>
          <span class="card-geography">${icon('map-pin')}${tripGeography(trip)}</span>
          ${transportLabels(trip)}
        </div>
      </div>
      ${cover ? `<div class="trip-thumbnail">
        ${photoImage(cover)}
        ${cover.demo ? '<span class="demo-label">デモ画像</span>' : ''}
      </div>` : ''}
      <span class="card-arrow">${icon('arrow-right')}</span>
    </a>
  </li>`
}

function stat(iconName: string, title: string, value: string | number, unit = '') {
  return `<div class="stat"><span class="stat-icon">${icon(iconName)}</span><div>
    <dt>${title}</dt><dd>${html(value)}${unit ? `<span>${unit}</span>` : ''}</dd>
  </div></div>`
}

function home(entries: TripListEntry[]) {
  const recorded = entries.filter(({ trip }) => trip.status === 'recorded' && trip.travel_status === 'completed')
  const knownDistances = recorded.flatMap(({ trip }) => trip.distance_km ?? [])
  const knownRegions = new Set(recorded.flatMap(({ trip }) => trip.prefectures))
  return frame(`
    <section class="hero">
      <img class="hero-photo" src="/images/ama-harashi.webp" alt="" fetchpriority="high">
      <div class="hero-content">
        <p class="hero-kicker">${icon('compass')} 旅行記録</p>
        <h1>旅の記録を、<br>ひとつずつ。</h1>
        <p>いつ、どこを訪れ、どう移動したか。<br>国内旅行の足あとを、時系列で振り返る。</p>
        <a class="button button-light" href="/trips">旅行一覧を見る ${icon('arrow-right')}</a>
      </div>
      <span class="hero-caption">${icon('map-pin')} 雨晴海岸のイメージ（デモ画像）</span>
    </section>
    <section class="stats-section" aria-label="旅行の概要">
      <dl class="stats">
        ${stat('notebook-text', '登録旅行（サンプル含む）', entries.length, '件')}
        ${stat('map-pin', '訪問した都道府県（確認済み）', knownRegions.size || '未登録', knownRegions.size ? '県' : '')}
        ${stat('route', '走行距離（登録分）', knownDistances.length ? number.format(knownDistances.reduce((sum, km) => sum + km, 0)) : '未登録', knownDistances.length ? 'km' : '')}
      </dl>
    </section>
    <section class="recent-section">
      <div class="section-head"><h2>最近の旅行</h2><a class="text-link" href="/trips">すべての旅行 ${icon('arrow-right')}</a></div>
      ${entries.length ? `<div class="card-grid">${entries.slice(0, 3).map(tripCard).join('')}</div>`
        : '<div class="empty-state"><p>公開中の旅行はありません。</p></div>'}
    </section>`, 'home')
}

function breadcrumb(trip?: Trip) {
  return `<nav class="breadcrumb" aria-label="パンくずリスト">
    <a href="/">ホーム</a>${icon('chevron-right')}
    ${trip ? `<a href="/trips">旅行一覧</a>${icon('chevron-right')}<span aria-current="page">${html(trip.title)}</span>` : '<span aria-current="page">旅行一覧</span>'}
  </nav>`
}

function listPage(entries: TripListEntry[]) {
  const years = [...new Set(entries.flatMap(({ trip }) => trip.start_date ? [trip.start_date.slice(0, 4)] : []))].sort().reverse()
  return frame(`${breadcrumb()}
    <div class="page-intro">
      <h1>旅行一覧</h1>
      <p>旅行名や訪れた場所から、これまでの記録を探せます。</p>
    </div>
    <form class="filter-bar" id="filters" role="search" aria-label="旅行を検索">
      <label class="search-field"><span class="field-label">キーワード</span>
        <span class="input-wrap">${icon('search')}<input name="q" type="search" placeholder="旅行名・都道府県・地点名"></span>
      </label>
      <label class="year-field"><span class="field-label">旅行年</span>
        <span class="select-wrap"><select name="year"><option value="">すべての年</option>
          ${years.map(year => `<option value="${html(year)}">${html(year)}年</option>`).join('')}
        </select>${icon('chevron-down')}</span>
      </label>
    </form>
    <div class="list-status"><p id="result-count" role="status"></p><span>新しい順</span></div>
    <div id="results"></div>`, 'trips')
}

function activateFilters(entries: TripListEntry[]) {
  const form = document.querySelector<HTMLFormElement>('#filters')!
  const search = form.querySelector<HTMLInputElement>('input')!
  const year = form.querySelector<HTMLSelectElement>('select')!
  const results = document.querySelector('#results')!
  const count = document.querySelector('#result-count')!
  const params = new URLSearchParams(location.search)
  search.value = params.get('q') ?? ''
  const selectedYear = params.get('year')
  if (selectedYear && [...year.options].some(option => option.value === selectedYear)) year.value = selectedYear

  function update() {
    const keywords = search.value.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean)
    const filtered = entries.filter(({ trip, searchText }) =>
      (!year.value || trip.start_date?.startsWith(year.value)) &&
      keywords.every(word => searchText.normalize('NFKC').toLowerCase().includes(word)),
    )
    count.textContent = `${filtered.length}件の旅行`
    results.innerHTML = filtered.length ? `<ul class="trip-list" role="list">${filtered.map(tripListRow).join('')}</ul>` : `
      <div class="empty-state">${icon('search')}
        <h2>${entries.length ? '条件に一致する旅行がありません' : '公開中の旅行はありません'}</h2>
        ${entries.length ? '<button type="button" class="button button-outline" id="clear-filters">絞り込みを解除</button>' : ''}
      </div>`
    const next = new URLSearchParams()
    if (search.value) next.set('q', search.value)
    if (year.value) next.set('year', year.value)
    const query = next.toString()
    history.replaceState(null, '', query ? `/trips?${query}` : '/trips')
  }
  results.addEventListener('click', event => {
    if ((event.target as Element).closest('#clear-filters')) {
      form.reset()
      update()
      search.focus()
    }
  })
  form.addEventListener('submit', event => event.preventDefault())
  search.addEventListener('input', update)
  year.addEventListener('change', update)
  update()
}

type Field = [label: string, value: string | undefined | null]
function fields(entries: Field[], cl = 'detail-fields') {
  const known = entries.filter(([, value]) => value != null && value !== '')
  if (!known.length) return ''
  return `<dl class="${cl}">${known.map(([label, value]) => `<div><dt>${html(label)}</dt><dd>${html(value!)}</dd></div>`).join('')}</dl>`
}

function mapLink(url: string | undefined, label = '地図で見る') {
  if (!url || !/^https?:\/\//i.test(url)) return ''
  return `<a class="text-link map-link" href="${html(url)}" target="_blank" rel="noopener noreferrer">${icon('map-pinned')}${label} ${icon('arrow-up-right')}</a>`
}

function placePhotos(photos: Photo[]) {
  return photos.map(photo => `<figure class="place-photo">
    ${photoImage(photo)}<figcaption>${html(photo.caption)}</figcaption>
  </figure>`).join('')
}

function eventLabel(detail: EventTimes, key: EventTimeKey, date: string | null) {
  const time = detail[key]
  const clock = detail.local_clocks?.[key]
  if (time) return timeLabel(time, date)
  if (clock) return `${clock.nextDay ? '翌日 ' : ''}${clock.time.slice(0, 5)}（時刻のみ）`
}

function timeFields(detail: EventTimes, date: string | null, arrivalFirst: boolean): Field[] {
  const arrivals: Field[] = [
    ['到着（実績）', eventLabel(detail, 'actual_arrival_at', date)],
    ['到着（予定）', eventLabel(detail, 'planned_arrival_at', date)],
  ]
  const departures: Field[] = [
    ['出発（実績）', eventLabel(detail, 'actual_departure_at', date)],
    ['出発（予定）', eventLabel(detail, 'planned_departure_at', date)],
  ]
  return arrivalFirst ? [...arrivals, ...departures] : [...departures, ...arrivals]
}

const visitLabels: Record<string, string> = { visit: '訪問', stay: '宿泊', stop: '接地', pass: '通過' }

function rideSegments(segments: Segment[], date: string | null) {
  if (!segments.length) return ''
  return `<div class="ride-segments"><h4>乗車区間</h4><ol>
    ${segments.map(segment => `<li>${fields([
      ['事業者', segment.operator], ['路線', segment.route],
      ['列車・便名', segment.service_name], ['番号', segment.service_number],
      ['出発地', segment.origin_name], ['到着地', segment.destination_name],
      ...timeFields(segment, date, false),
      ['距離', segment.distance_km != null ? distance(segment.distance_km) : undefined],
    ]) || '<span class="muted">詳細は未登録です。</span>'}</li>`).join('')}
  </ol></div>`
}

function timelineRow(item: TimelineItem, date: string | null) {
  const detail = item.detail
  const actual = eventLabel(detail, item.type === 'place' ? 'actual_arrival_at' : 'actual_departure_at', date)
    ?? eventLabel(detail, item.type === 'place' ? 'actual_departure_at' : 'actual_arrival_at', date)
  const planned = eventLabel(detail, item.type === 'place' ? 'planned_arrival_at' : 'planned_departure_at', date)
    ?? eventLabel(detail, item.type === 'place' ? 'planned_departure_at' : 'planned_arrival_at', date)
  const when = actual ?? planned
  const rowType = item.type === 'place' ? 'place' : item.detail.mode
  const title = item.type === 'place' ? item.detail.name : modes[item.detail.mode].label
  const marker = item.type === 'place' ? 'map-pin' : modes[item.detail.mode].icon
  const subtitle = item.type === 'place'
    ? item.detail.category
    : [item.origin, item.destination].filter(Boolean).join(' → ')
  const times = timeFields(detail, date, item.type === 'place')
  const body = item.type === 'place'
    ? fields([
      ...times, ['住所', item.detail.address],
      ['都道府県・市区町村', [item.detail.prefecture_name, item.detail.municipality_name].filter(Boolean).join(' ')],
      ['訪問区分', item.detail.visit_kind ? visitLabels[item.detail.visit_kind] : undefined],
      ['座標', item.detail.latitude != null && item.detail.longitude != null
        ? `${item.detail.latitude}, ${item.detail.longitude}` : undefined],
    ]) + placePhotos(item.photos)
    : fields([
      ['出発地', item.origin], ['到着地', item.destination], ...times,
      ['経由地', item.detail.waypoints?.join('、')],
      ...(item.detail.mode_details ?? []).map(({ label, value }): Field => [label, value]),
      ['距離', item.detail.distance_km != null ? distance(item.detail.distance_km) : undefined],
      ['ルート情報', item.detail.route_note], ['出典', item.detail.route_source],
    ]) + rideSegments(item.detail.segments, date)
  const note = item.note ? `<p class="item-note">${html(item.note)}</p>` : ''
  const map = mapLink(detail.map_url) + mapLink(item.type === 'place' ? item.detail.website_url : item.detail.related_url, '関連サイトを見る')
  return `<li class="timeline-item ${rowType}">
    <details>
      <summary>
        <span class="row-marker">${icon(marker)}</span>
        <span class="row-time ${when ? '' : 'unknown'}">${html(when ?? '未登録')}${!actual && planned ? '<small>予定</small>' : ''}</span>
        <span class="row-title"><strong>${html(title)}</strong>${subtitle ? `<small>${html(subtitle)}</small>` : ''}</span>
        <span class="row-chevron">${icon('chevron-down')}</span>
      </summary>
      <div class="row-detail">${body}${note}${map}${body || note || map ? '' : '<p class="muted">詳細は未登録です。</p>'}</div>
    </details>
  </li>`
}

function timeline({ days }: TripDetail) {
  return `<section class="itinerary" aria-labelledby="itinerary-title">
    <div class="section-head itinerary-heading"><h2 id="itinerary-title">${icon('route')} 日別の時程表</h2></div>
    ${days.length > 1 ? `<div class="day-switch" role="group" aria-label="日付を切り替える">
      ${days.map(({ day }, i) => `<button type="button" data-day="${i}" aria-controls="day-panel-${i}" aria-pressed="${i === 0}">
        <strong>${day.day_number}日目</strong><span>${day.date ? html(dateLabel(day.date.slice(5), '/')) : '日付未登録'}</span>
      </button>`).join('')}
    </div>` : ''}
    ${days.map(({ day, items }, i) => `<section class="day-panel" id="day-panel-${i}" ${i ? 'hidden' : ''} aria-labelledby="day-title-${i}">
      <div class="day-heading">
        <div><h3 id="day-title-${i}">${day.day_number}日目 <span>${day.date ? html(dateLabel(day.date)) : '日付未登録'}</span></h3>
          ${day.title ? `<p><strong>${html(day.title)}</strong></p>` : ''}
          ${day.summary ? `<p>${html(day.summary)}</p>` : ''}
          ${day.note ? `<p>${html(day.note)}</p>` : ''}
          ${day.lodging ? `<p>宿泊先 ${html(day.lodging)}</p>` : ''}
          ${day.distance_km != null ? `<p>移動距離 ${html(distance(day.distance_km))}</p>` : ''}
        </div>
        ${items.length ? `<div class="bulk-actions">
          <button type="button" data-bulk="open">すべて展開</button>
          <button type="button" data-bulk="close">すべて閉じる</button>
        </div>` : ''}
      </div>
      ${items.length ? `<ol class="timeline-list">${items.map(item => timelineRow(item, day.date)).join('')}</ol>` : '<p class="muted">この日の時程は未登録です。</p>'}
    </section>`).join('')}
    ${days.length ? '' : `<div class="empty-state">${icon('calendar-days')}<h3>時程は未登録です</h3></div>`}
  </section>`
}

function detailPage(detail: TripDetail) {
  const { trip, cover, dayCount } = detail
  return frame(`${breadcrumb(trip)}
    <article>
      <div class="trip-intro ${cover ? 'with-cover' : ''}">
        <div class="trip-intro-copy">
          ${badge(trip)}
          <h1>${html(trip.title)}</h1>
          <div class="trip-meta">
            <span>${icon('calendar-days')} ${html(period(trip))}</span>
            <span>${icon('map-pin')} ${tripGeography(trip)}</span>
          </div>
          <p>${html(trip.summary)}</p>
        </div>
        ${cover ? `<figure class="detail-cover">${photoImage(cover)}${cover.demo ? '<figcaption class="demo-label">デモ画像</figcaption>' : ''}</figure>` : ''}
      </div>
      <div class="detail-grid">
        ${timeline(detail)}
        <aside class="trip-overview" aria-labelledby="overview-title">
          <h2 id="overview-title">${icon('notebook-text')} 旅行情報</h2>
          <div class="overview-body">
            <div class="overview-prefectures">
              <p>訪問した都道府県</p>
              ${trip.prefectures.length
                ? `<ul>${trip.prefectures.map(prefecture => `<li>${html(prefecture)}</li>`).join('')}</ul>`
                : '<span class="muted">未登録</span>'}
            </div>
            <div class="overview-modes"><p>主な交通手段</p><div>${transportLabels(trip)}</div></div>
            ${fields([
              ['日別記録', dayCount ? `${dayCount}日分` : '未登録'],
              ['走行距離', trip.distance_km != null ? distance(trip.distance_km) : '未登録'],
            ], 'overview-fields')}
          </div>
        </aside>
      </div>
    </article>
    <a class="back-link text-link" href="/trips">${icon('arrow-left')} 旅行一覧に戻る</a>`, 'trips')
}

function activateTimeline() {
  const dayButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-day]')]
  const panels = [...document.querySelectorAll<HTMLElement>('.day-panel')]
  dayButtons.forEach(button => button.addEventListener('click', () => {
    dayButtons.forEach(other => other.setAttribute('aria-pressed', String(button === other)))
    panels.forEach((panel, i) => { panel.hidden = i !== Number(button.dataset.day) })
  }))

  document.querySelectorAll<HTMLButtonElement>('[data-bulk]').forEach(button => {
    button.addEventListener('click', () => {
      const rows = button.closest('.day-panel')!.querySelectorAll<HTMLDetailsElement>('details')
      rows.forEach(row => { row.open = button.dataset.bulk === 'open' })
    })
  })
}

const app = document.querySelector<HTMLDivElement>('#app')!

function messagePage(title: string, retry = false) {
  return frame(`<div class="empty-state error-page"><h1>${title}</h1>
    ${retry ? '<button class="button button-outline" id="retry-trips" type="button">再読み込み</button>' : ''}
    <a class="button button-outline" href="/trips">旅行一覧へ ${icon('arrow-right')}</a></div>`, 'trips')
}

async function render() {
  const path = location.pathname.replace(/\/+$/, '') || '/'
  if (path === '/') {
    app.innerHTML = home(await travelRepository.listTrips())
    return
  }
  if (path === '/trips') {
    const entries = await travelRepository.listTrips()
    document.title = '旅行一覧 | Travel Archive'
    app.innerHTML = listPage(entries)
    activateFilters(entries)
    return
  }
  const route = path.match(/^\/trips\/([\w-]+)$/)
  if (route) {
    const detail = await travelRepository.getTrip(route[1])
    if (detail) {
      document.title = `${detail.trip.title} | Travel Archive`
      app.innerHTML = detailPage(detail)
      activateTimeline()
      return
    }
  }
  document.title = 'ページが見つかりません | Travel Archive'
  app.innerHTML = messagePage('ページが見つかりません')
}

render().catch(error => {
  console.error(error)
  app.innerHTML = messagePage('旅行データを読み込めませんでした', true)
  document.querySelector('#retry-trips')?.addEventListener('click', () => location.reload())
})
