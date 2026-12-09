'use strict';
/* ===== 基礎 ===== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const DRAFT_KEY = 'trip-planner-draft-v1';
const HH = 44;               // 週視圖每小時高度 (px)
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CATS = {
  spot: { label: '景點', color: '#F6D27A' }, food: { label: '餐飲', color: '#F2A497' },
  lodging: { label: '住宿', color: '#A8D3E6' }, transport: { label: '交通', color: '#B9DAA5' }, flight: { label: '航班', color: '#B9DAA5' }
};
const MODES = {
  walk: ['🚶', '步行', '#84909E'], train: ['🚆', '火車', '#4678C5'], subway: ['🚇', '地鐵', '#9266C2'],
  shinkansen: ['🚄', '新幹線', '#D8902C'], bus: ['🚌', '公車', '#3A9B80'], taxi: ['🚕', '計程車', '#D77968'], plane: ['✈️', '飛機', '#3A9B80']
};
const WD = ['日', '一', '二', '三', '四', '五', '六'];
let S = { trip: null, base: null, day: null, view: 'week', tab: 'plan', showCost: false, undo: [], mapMode: 'route', pack: { q: '', f: 'all' }, focusId: null };

const t2m = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
const m2t = m => { m = Math.max(0, Math.round(m)); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const tr = it => it.localTimes ? `${it.localTimes.dep}（${it.localTimes.depTz}）→ ${it.localTimes.arr}（${it.localTimes.arrTz}）` : `${it.start}–${m2t(t2m(it.start) + it.duration)}`;
const endMin = it => t2m(it.start) + it.duration;
const fmtDur = m => m < 60 ? `${m} 分鐘` : (m % 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分鐘` : `${m / 60} 小時`);
const snap = (m, s = 15) => Math.round(m / s) * s;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const uid = () => 'i-' + Math.random().toString(36).slice(2, 8);
const meta = () => S.trip.meta;
const days = () => { const a = []; let d = new Date(meta().start + 'T00:00:00Z'); const e = new Date(meta().end + 'T00:00:00Z'); while (d <= e) { a.push(d.toISOString().slice(0, 10)); d = new Date(d.getTime() + 864e5); } return a; };
const wday = iso => WD[new Date(iso + 'T00:00:00Z').getUTCDay()];
const md = iso => `${+iso.slice(5, 7)}/${+iso.slice(8)}`;
const dayItems = date => S.trip.items.filter(i => i.date === date).sort((a, b) => t2m(a.start) - t2m(b.start) || a.id.localeCompare(b.id));
const byId = id => S.trip.items.find(i => i.id === id);
const nTrav = () => (meta().travelers.adults || 0) + (meta().travelers.children || 0);
const rateOf = c => c === meta().settleCurrency ? 1 : (meta().rates?.[c] ?? null);
const isWalkOnly = it => it.category === 'transport' && (it.segments || []).length && it.segments.every(s => s.mode === 'walk');
const fmtMoney = (n, c) => (c === 'JPY' ? '¥' : c === 'TWD' ? 'NT$' : c + ' ') + Math.round(n).toLocaleString('en-US');

/* ===== 狀態、草稿、復原 ===== */
function save() { try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ trip: S.trip })); } catch (e) { } }
function commit(fn, msg) {
  S.undo.push(JSON.stringify(S.trip)); if (S.undo.length > 50) S.undo.shift();
  fn(); save(); renderAll(); if (msg) toast(msg);
}
function undo() {
  if (!S.undo.length) return toast('沒有可復原的動作');
  S.trip = JSON.parse(S.undo.pop()); save(); renderAll(); toast('已復原');
}
let toastT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 4000); }

/* ===== 警示：重疊與可能遲到 ===== */
const hav = (a, b) => { const R = 6371, r = x => x * Math.PI / 180; const dLa = r(b.lat - a.lat), dLo = r(b.lng - a.lng); const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
function warnings(date) {
  const W = {}; const add = (id, m) => (W[id] = W[id] || []).push(m);
  const its = dayItems(date);
  its.forEach((a, i) => {
    its.slice(i + 1).forEach(b => { if (t2m(b.start) < endMin(a)) { add(a.id, `與「${b.name}」時間重疊`); add(b.id, `與「${a.name}」時間重疊`); } });
  });
  const stops = its.filter(i => i.category !== 'transport' && i.lat != null);
  stops.forEach((a, k) => {
    const b = stops[k + 1]; if (!b) return;
    const d = hav(a, b); if (d < 1) return;
    const hasT = its.some(t => t.category === 'transport' && t2m(t.start) >= t2m(a.start) && t2m(t.start) < t2m(b.start));
    const gap = t2m(b.start) - endMin(a);
    const need = Math.max(10, Math.round(d / 30 * 60));
    if (!hasT) add(b.id, `「${a.name}」到這裡約 ${d.toFixed(0)} 公里，中間沒有交通安排`);
    else if (gap < 0) add(b.id, '前一站結束前就開始，可能遲到');
    else if (gap < 5 && d < 20) add(b.id, `與前一站只間隔 ${gap} 分鐘，可能遲到（直線約 ${d.toFixed(1)} 公里）`);
  });
  return W;
}
const allWarnings = () => { const o = {}; days().forEach(d => Object.assign(o, warnings(d))); return o; };

/* ===== 插圖（原創 SVG，40×30） ===== */
const STROKE = 'fill="none" stroke="#3E3A39" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
const ILLUS = {
  plane: ['飛機', `<g ${STROKE}><path d="M2 11h7M1 16h8M4 21h5" stroke="#A8D3E6"/><path d="M10 16c0-3 3-5 7-5h12c4 0 8 2 8 5s-4 4-8 4H17c-4 0-7-1-7-4z" fill="#fff"/><path d="M12 16.5h24" stroke="#F2A497"/><path d="M21 11l-4-7h4l7 7zM21 21l-4 6h4l7-6zM12 13l-3-5h4l3 4z" fill="#fff"/><circle cx="29" cy="14.5" r="1" fill="#3E3A39"/><circle cx="33" cy="14.8" r="1" fill="#3E3A39"/></g>`],
  bricks: ['積木', `<g ${STROKE}><rect x="3" y="17" width="16" height="9" rx="1.5" fill="#EE8B7E"/><rect x="21" y="17" width="16" height="9" rx="1.5" fill="#F6D27A"/><rect x="7" y="8" width="14" height="9" rx="1.5" fill="#8FC0DC"/><rect x="22" y="8" width="12" height="9" rx="1.5" fill="#B9DAA5"/><path d="M6 15v-2M10 15v-2M16 15v-2M25 15v-2M30 15v-2M9 6v2M14 6v2M18 6v2" /><path d="M5 20.5h3M23 20.5h3" stroke="#fff"/></g>`],
  f1: ['賽車與摩天輪', `<g ${STROKE}><path d="M3 22h14l3-4h6" /><path d="M2 21c0-2 3-3 7-3h8c2 0 3-2 5-2h2l1 3c0 2-2 3-3 3H5c-2 0-3 0-3-1z" fill="#F2A497"/><circle cx="8" cy="23" r="3" fill="#fff"/><circle cx="19" cy="23" r="3" fill="#fff"/><circle cx="29" cy="12" r="8.5" fill="none"/><path d="M29 3.5v17M20.5 12h17M23 6l12 12M35 6L23 18" stroke-width="1"/><circle cx="29" cy="3.5" r="1.8" fill="#F6D27A"/><circle cx="37.5" cy="12" r="1.8" fill="#A8D3E6"/><circle cx="29" cy="20.5" r="1.8" fill="#B9DAA5"/><circle cx="20.5" cy="12" r="1.8" fill="#F2A497"/><path d="M25 28l4-8 4 8"/></g>`],
  train: ['新幹線', `<g ${STROKE}><path d="M2 20c0-4 4-8 10-8h22c3 0 5 2 5 5v3H2z" fill="#fff"/><path d="M3 18.5h34" stroke="#4678C5"/><path d="M12 13h5v4h-7zM20 13h5v4h-5zM28 13h5v4h-5z" fill="#A8D3E6"/><circle cx="10" cy="23" r="2.2" fill="#B9DAA5"/><circle cx="20" cy="23" r="2.2" fill="#B9DAA5"/><circle cx="30" cy="23" r="2.2" fill="#B9DAA5"/><path d="M1 27h38" stroke="#B9DAA5"/></g>`],
  hotel: ['住宿', `<g ${STROKE}><rect x="8" y="9" width="24" height="17" rx="2" fill="#A8D3E6"/><path d="M6 9l14-6 14 6z" fill="#fff"/><rect x="12" y="13" width="5" height="5" fill="#fff"/><rect x="23" y="13" width="5" height="5" fill="#fff"/><path d="M17 26v-5h6v5" fill="#fff"/><path d="M2 26h36"/></g>`],
  bowl: ['餐點', `<g ${STROKE}><path d="M6 15h28c0 7-5 11-14 11S6 22 6 15z" fill="#F2A497"/><path d="M10 15c1-3 4-4 6-4s5 1 6 4M24 11l5-6M27 12l5-5" /><circle cx="15" cy="14" r="1" fill="#3E3A39"/></g>`]
};
function pickIllus(date) {
  const its = dayItems(date), txt = its.map(i => i.name + ' ' + i.address).join(' ');
  if (its.some(i => i.category === 'flight')) return 'plane';
  if (/樂高|lego/i.test(txt)) return its.some(i => /賽道|賽車|鈴鹿/.test(i.name)) ? 'f1' : 'bricks';
  if (/賽道|賽車|鈴鹿|摩天輪/.test(txt)) return 'f1';
  if (its.some(i => i.mode === 'shinkansen')) return 'train';
  if (its.some(i => i.category === 'spot')) return 'bowl';
  if (its.some(i => i.category === 'food')) return 'bowl';
  return 'hotel';
}
const illusSVG = key => `<svg viewBox="0 0 40 30" role="img" aria-label="${ILLUS[key][0]}">${ILLUS[key][1]}</svg>`;
function brandSVG() {
  return `<svg viewBox="0 0 251 66" role="img" aria-label="城堡、列車、賽車與摩天輪的原創插圖"><g fill="none" stroke="#3E3A39" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
<path d="M4 60h243"/>
<g><rect x="8" y="30" width="46" height="30" rx="2" fill="#fff"/><rect x="8" y="22" width="12" height="8" fill="#fff"/><rect x="42" y="22" width="12" height="8" fill="#fff"/><path d="M24 30v-8h14v8" fill="#fff"/><path d="M26 22l5-9 5 9" fill="#F6D27A"/><path d="M26 60v-12a5 5 0 0 1 10 0v12" fill="#A8D3E6"/><path d="M14 40h4M44 40h4" stroke-width="2"/></g>
<g class="brand-train"><path d="M66 54c0-8 6-16 16-16h46c6 0 10 4 10 10v6z" fill="#fff"/><path d="M68 49h68" stroke="#4678C5" stroke-width="2.5"/><path d="M80 42h10v6H78zM94 42h10v6H94zM108 42h10v6h-10z" fill="#A8D3E6" stroke-width="2"/><circle cx="82" cy="57" r="4" fill="#B9DAA5"/><circle cx="106" cy="57" r="4" fill="#B9DAA5"/><circle cx="128" cy="57" r="4" fill="#B9DAA5"/></g>
<g><path d="M150 56h28" /><path d="M148 55c0-4 6-6 14-6h12c4 0 6-4 9-4h3l3 6c0 3-3 4-6 4h-32c-2 0-3 0-3-0z" fill="#F2A497"/><circle cx="158" cy="58" r="5" fill="#fff"/><circle cx="184" cy="58" r="5" fill="#fff"/></g>
<g><circle cx="222" cy="30" r="22" /><path d="M222 8v44M200 30h44M206 14l32 32M238 14L206 46" stroke-width="2"/><circle cx="222" cy="8" r="4" fill="#F6D27A"/><circle cx="244" cy="30" r="4" fill="#A8D3E6"/><circle cx="222" cy="52" r="4" fill="#B9DAA5"/><circle cx="200" cy="30" r="4" fill="#F2A497"/><path d="M210 60l12-22 12 22"/></g>
</g></svg>`;
}

/* ===== 初始化 ===== */
async function init() {
  let base;
  if (location.protocol === 'file:') {
    const embedded = $('#embedded-trip-data');
    if (embedded && embedded.textContent.trim()) {
      try { base = JSON.parse(embedded.textContent); } catch (e) { }
    }
  }
  if (!base) {
    try {
      base = await (await fetch('trip.json', { cache: 'no-store' })).json();
    } catch (err) {
      const embedded = $('#embedded-trip-data');
      if (embedded && embedded.textContent.trim()) {
        base = JSON.parse(embedded.textContent);
      } else {
        throw err;
      }
    }
  }
  S.base = base; let trip = base;
  try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d?.trip?.items) trip = d.trip; } catch (e) { }
  S.trip = trip; S.day = days()[0];
  const today = new Date().toLocaleDateString('en-CA', { timeZone: meta().tz });
  if (days().includes(today)) S.day = today;
  $('#brandArt').innerHTML = brandSVG();
  bindStatic(); initMap(); renderAll();
  setInterval(updateNow, 15000);
  addEventListener('resize', () => { placeIllus(false); updateFocus(); });
}

function bindStatic() {
  $$('.tab').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; renderTabs(); if (S.tab === 'plan') { map && setTimeout(() => map.invalidateSize(), 50); } });
  $('#eyeBtn').onclick = () => { S.showCost = !S.showCost; renderHeader(); };
  $('#viewWeek').onclick = () => { S.view = 'week'; renderPlan(); };
  $('#viewDay').onclick = () => { S.view = 'day'; renderPlan(); };
  $('#addBtn').onclick = () => openEdit(null);
  $('#undoBtn').onclick = undo;
  $('#previewroute').onclick = () => { S.mapMode = 'route'; renderMap(); };
  $('#overview').onclick = () => { S.mapMode = 'overview'; renderMap(); };
  $('#fit').onclick = () => fitMap();
  const fab = $('#fabBtn'), menu = $('#fabMenu');
  const setMenu = o => { menu.hidden = !o; fab.setAttribute('aria-expanded', String(o)); };
  fab.onclick = () => setMenu(menu.hidden);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
  document.addEventListener('click', e => { if (!$('#fab').contains(e.target)) setMenu(false); });
  menu.onclick = e => {
    const a = e.target.closest('button')?.dataset.act; if (!a) return; setMenu(false);
    if (a === 'add') openEdit(null); if (a === 'undo') undo();
    if (a === 'export-json') download('trip.json', JSON.stringify(S.trip, null, 2), 'application/json');
    if (a === 'import-json') $('#importFile').click();
    if (a === 'export-ics') download('trip.ics', buildICS(), 'text/calendar');
    if (a === 'reset') { commit(() => { S.trip = JSON.parse(JSON.stringify(S.base)); S.day = days()[0]; }, '已還原為初始資料（可用「復原」取消）'); }
  };
  $('#importFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!j.meta || !Array.isArray(j.items)) throw new Error('缺少 meta 或 items');
      commit(() => { S.trip = j; S.day = days()[0]; }, `已匯入 ${j.items.length} 個行程`);
    } catch (err) { toast('匯入失敗：' + err.message); }
  };
}
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ===== 渲染 ===== */
function renderAll() { renderHeader(); renderTabs(); renderPlan(); renderExpenses(); renderPacking(); }
function renderTabs() {
  $$('.tab').forEach(b => { const on = b.dataset.tab === S.tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
  $('#planpage').hidden = S.tab !== 'plan'; $('#expensespage').hidden = S.tab !== 'expenses'; $('#packingpage').hidden = S.tab !== 'packing';
}
function totals() {
  let conv = 0, pend = 0, est = 0; const byCur = {}, byCat = {}; const rows = [];
  S.trip.items.forEach(it => {
    const c = it.cost || {}; const mult = c.unit === 'person' ? nTrav() : 1;
    if (c.amount == null || c.amount === '') { pend++; rows.push({ it, sub: null }); return; }
    const sub = c.amount * mult; rows.push({ it, sub });
    byCur[c.currency] = (byCur[c.currency] || 0) + sub;
    const r = rateOf(c.currency); if (r == null) { pend++; return; }
    conv += sub * r; byCat[it.category === 'flight' ? 'transport' : it.category] = (byCat[it.category === 'flight' ? 'transport' : it.category] || 0) + sub * r;
    if (c.status !== 'confirmed') est++;
  });
  return { conv: Math.round(conv), pend, est, byCur, byCat, rows };
}
function renderHeader() {
  const m = meta(), ds = days();
  document.title = m.name + '｜旅行規劃';
  $('#tripTitle').textContent = m.name;
  $('#tripMeta').textContent = `${m.destination}・${m.start.replace(/-/g, '/')}–${m.end.replace(/-/g, '/')}・${m.tz}`;
  $('#statDays').textContent = `${ds.length}`;
  const places = new Set(S.trip.items.filter(i => ['spot', 'food', 'lodging'].includes(i.category)).map(i => i.name.replace(/（.*?）|入住 |退房 |寄放行李／|\(.*?\)/g, '').trim()));
  $('#statPlaces').textContent = places.size;
  const T = totals();
  $('#totalCost').textContent = S.showCost ? (T.conv ? `約 ${fmtMoney(T.conv, m.settleCurrency)}${T.pend ? `（另有 ${T.pend} 項未填）` : ''}` : (T.pend ? `尚未填金額（${T.pend} 項）` : '0')) : '＊＊＊＊';
  $('#eyeBtn').setAttribute('aria-pressed', String(S.showCost));
  $('#undoBtn').disabled = !S.undo.length;
}

function renderPlan() {
  const ds = days();
  if (!ds.includes(S.day)) S.day = ds[0];
  $('#calendarpanel').classList.toggle('timelinepreview', S.view === 'day');
  $('#viewWeek').classList.toggle('active', S.view === 'week'); $('#viewDay').classList.toggle('active', S.view === 'day');
  $('#viewWeek').setAttribute('aria-pressed', S.view === 'week'); $('#viewDay').setAttribute('aria-pressed', S.view === 'day');
  const [y, mo] = S.day.split('-'); $('#monthLabel').textContent = `${y} 年 ${+mo} 月`;
  $('#undoBtn').disabled = !S.undo.length;
  renderDates(); S.view === 'week' ? renderWeek() : renderDay(); renderMap(); renderRoute();
}

let lastIllusDay = null;
function renderDates() {
  const ds = days(), W = allWarnings(), el = $('#dateStrip');
  el.innerHTML = ds.map((d, i) => {
    const wn = dayItems(d).some(it => W[it.id]);
    return `<button class="date-btn ${d === S.day ? 'active' : ''}" data-d="${d}" aria-pressed="${d === S.day}" aria-label="第 ${i + 1} 天 ${md(d)} 週${wday(d)}${wn ? '，有警示' : ''}"><span class="dn">${md(d)}</span><span class="dw">週${wday(d)}${wn ? ' <span class="warn-dot">⚠</span>' : ''}</span></button>`;
  }).join('') + `<div class="day-illus" id="dayIllus"></div>`;
  $$('.date-btn', el).forEach(b => b.onclick = () => selectDay(b.dataset.d, true));
  placeIllus(false);
}
function placeIllus(animate) {
  const el = $('#dayIllus'); if (!el) return;
  const btn = $(`.date-btn[data-d="${S.day}"]`); if (!btn) return;
  const key = pickIllus(S.day);
  el.innerHTML = illusSVG(key);
  const x = btn.offsetLeft + btn.offsetWidth / 2 - 20;
  const doAnim = animate && !reduced();
  if (!doAnim) el.style.transition = 'none';
  el.style.left = x + 'px';
  if (!doAnim) { void el.offsetWidth; el.style.transition = ''; }
  else { el.classList.remove('hop'); void el.offsetWidth; el.classList.add('hop'); }
}
function selectDay(d, animate) {
  if (d === S.day) return;
  const prev = S.day; S.day = d;
  $$('.date-btn').forEach(b => { b.classList.toggle('active', b.dataset.d === d); b.setAttribute('aria-pressed', b.dataset.d === d); });
  const nb = $(`.date-btn[data-d="${d}"]`);
  if (nb && !reduced()) { nb.classList.remove('pop'); void nb.offsetWidth; nb.classList.add('pop'); setTimeout(() => nb.classList.remove('pop'), 340); }
  placeIllus(animate);
  S.view === 'week' ? markWeekSel() : renderDay();
  const [y, mo] = d.split('-'); $('#monthLabel').textContent = `${y} 年 ${+mo} 月`;
  renderMap(); renderRoute();
}

/* --- 週視圖 --- */
function layoutLanes(items) {
  const out = []; let cluster = [], cEnd = -1;
  const flush = () => { if (!cluster.length) return; const lanes = []; cluster.forEach(it => { let l = lanes.findIndex(e => e <= t2m(it.start)); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = endMin(it); it._l = l; }); cluster.forEach(it => out.push({ it, l: it._l, n: lanes.length })); cluster = []; };
  items.forEach(it => { if (cluster.length && t2m(it.start) >= cEnd) { flush(); cEnd = -1; } cluster.push(it); cEnd = Math.max(cEnd, endMin(it)); });
  flush(); return out;
}
function renderWeek() {
  const ds = days(), W = allWarnings();
  const h0 = 6, h1 = 24, el = $('#calendar');
  el.style.setProperty('--cols', ds.length); el.style.setProperty('--hh', HH + 'px');
  let h = `<div class="week" style="--cols:${ds.length};--hh:${HH}px"><div class="week-head"><div class="hcell corner"></div>`;
  ds.forEach(d => { const wn = dayItems(d).some(i => W[i.id]); h += `<div class="hcell ${d === S.day ? 'sel' : ''}" data-d="${d}">${md(d)} 週${wday(d)}${wn ? ' <span class="warn-dot" style="color:#A33C32" title="有重疊或可能遲到">⚠</span>' : ''}</div>`; });
  h += `</div><div class="hours">`;
  for (let i = h0; i < h1; i++) h += `<div>${String(i).padStart(2, '0')}:00</div>`;
  h += `</div>`;
  ds.forEach(d => {
    h += `<div class="daycol ${d === S.day ? 'sel' : ''}" data-d="${d}" style="height:${(h1 - h0) * HH}px">`;
    layoutLanes(dayItems(d)).forEach(({ it, l, n }) => {
      const top = (t2m(it.start) - h0 * 60) / 60 * HH, hgt = Math.max(18, it.duration / 60 * HH - 2);
      h += `<div class="ev cat-${it.category} ${it.locked ? 'locked' : ''} ${W[it.id] ? 'warn' : ''}" data-id="${it.id}" tabindex="0" style="top:${top}px;height:${hgt}px;left:calc(${l * 100 / n}% + 1px);width:calc(${100 / n}% - 3px)" title="${esc(W[it.id]?.join('；') || '')}"><span class="t">${it.localTimes ? it.localTimes.dep + "→" + it.localTimes.arr : it.start + "–" + m2t(endMin(it))}</span><span class="nm">${it.mode && it.category === 'transport' ? MODES[it.mode][0] + ' ' : ''}${esc(it.name)}</span>${it.locked ? '' : '<span class="rz" data-rz="1"></span>'}<button class="edit-btn" data-edit="1" aria-label="編輯">✎</button></div>`;
    });
    h += `</div>`;
  });
  el.innerHTML = h + '</div>';
  $$('.hcell[data-d]', el).forEach(c => c.onclick = () => selectDay(c.dataset.d, true));
  $$('.ev', el).forEach(bindEvent);
  if (!el.dataset.scrolled) { el.scrollTop = (8 - h0) * HH - 10; el.dataset.scrolled = '1'; }
}
function markWeekSel() { $$('.hcell[data-d],.daycol').forEach(c => c.classList.toggle('sel', c.dataset.d === S.day)); $$('.hcell.sel').forEach(c => c.classList.add('sel')); }

let clickT;
function bindEvent(el) {
  const id = el.dataset.id;
  el.ondblclick = e => { clearTimeout(clickT); const it = byId(id); openEdit(id); };
  el.onclick = e => { if (el._dragged) { el._dragged = false; return; } if (e.target.dataset.edit) return openEdit(id); clearTimeout(clickT); clickT = setTimeout(() => openPreview(id), 260); };
  el.onkeydown = e => { if (e.key === 'Enter') openPreview(id); if (e.key === 'e') openEdit(id); };
  $('.edit-btn', el).onclick = e => { e.stopPropagation(); openEdit(id); };
  el.addEventListener('pointerdown', e => {
    if (e.button > 0 || e.target.dataset.edit) return;
    const it = byId(id), sx = e.clientX, sy = e.clientY, resize = !!e.target.dataset.rz;
    const cols = $$('.daycol'), o = { start: t2m(it.start), dur: it.duration, date: it.date };
    let ready = false, moved = false, timer = null, tgtDate = it.date, tgtStart = o.start, tgtDur = o.dur;
    const cleanup = () => { clearTimeout(timer); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('touchmove', tm); };
    const tm = ev => { if (ready || resize) ev.preventDefault(); };
    const mv = ev => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (resize) {
        moved = true; tgtDur = Math.max(15, snap(o.dur + dy / HH * 60));
        el.style.height = Math.max(18, tgtDur / 60 * HH - 2) + 'px'; return;
      }
      if (!ready) { if (Math.hypot(dx, dy) > 8) { clearTimeout(timer); cleanup(); } return; }
      moved = true;
      tgtStart = clamp(snap(o.start + dy / HH * 60), 6 * 60, 24 * 60 - 15);
      const c = cols.find(c => { const r = c.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX < r.right; }); if (c) tgtDate = c.dataset.d;
      const cr = (cols.find(c => c.dataset.d === tgtDate) || cols[0]).getBoundingClientRect(), er = el.parentElement.getBoundingClientRect();
      el.style.transform = `translate(${cr.left - er.left}px,${(tgtStart - o.start) / 60 * HH}px)`;
    };
    const up = () => {
      cleanup(); el.classList.remove('drag-ready'); el.style.transform = '';
      if (resize) { if (moved && tgtDur !== o.dur) { el._dragged = true; commit(() => { byId(id).duration = tgtDur; }, `時長改為 ${fmtDur(tgtDur)}`); afterMove(it.date); } else renderWeek(); return; }
      if (ready && moved && (tgtDate !== o.date || tgtStart !== o.start)) {
        el._dragged = true;
        commit(() => { const x = byId(id); x.date = tgtDate; x.start = m2t(tgtStart); }, `已移到 ${md(tgtDate)} ${m2t(tgtStart)}`); afterMove(tgtDate);
      } else if (ready) { el._dragged = true; }
    };
    if (resize) { if (it.locked) return; e.stopPropagation(); e.preventDefault(); }
    else timer = setTimeout(() => {
      if (it.locked) { el.classList.add('shake'); setTimeout(() => el.classList.remove('shake'), 350); toast('這個行程已鎖定，無法拖移'); cleanup(); return; }
      ready = true; el.classList.add('drag-ready'); navigator.vibrate?.(25);
    }, 3000);
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    addEventListener('touchmove', tm, { passive: false });
  });
}
function afterMove(date) {
  const W = warnings(date), n = Object.keys(W).length;
  if (n) toast('⚠ ' + Object.values(W)[0][0] + (n > 1 ? `（共 ${n} 處）` : ''));
}

/* --- 單日視圖 --- */
function renderDay() {
  const el = $('#calendar'), its = dayItems(S.day), W = warnings(S.day);
  const di = days().indexOf(S.day) + 1;
  let h = `<div class="timeline-intro"><h3>第 ${di} 天・${md(S.day)} 週${wday(S.day)}</h3><span class="sum">${its.length ? `${its[0].start}–${m2t(Math.max(...its.map(endMin)))}・${its.length} 項` : '尚未安排'}</span>`;
  const wl = Object.entries(W); if (wl.length) h += `<ul class="warn-list">${wl.flatMap(([id, ms]) => ms.map(m => `<li>${esc(byId(id).name)}：${esc(m)}</li>`)).join('')}</ul>`;
  h += `</div>`;
  if (!its.length) { el.innerHTML = h + `<div class="empty-day">這天還沒有行程。按「新增行程」或對 Claude 說「第 ${di} 天…」就會更新。</div>`; return; }
  h += `<div class="timeline-list"><div class="day-time-scale" id="timeScale"></div><div class="timeline-cards" id="tlCards" tabindex="-1">`;
  its.forEach(it => {
    const segs = (it.segments || []);
    const walkOnly = isWalkOnly(it);
    h += `<div class="timeline-time-row" data-id="${it.id}"><div class="timeline-card cat-${it.category} ${walkOnly ? 'walkonly' : ''} ${W[it.id] ? 'warn' : ''}" tabindex="0">
      <div class="tl-actions"><button data-edit="1" aria-label="編輯 ${esc(it.name)}">編輯</button></div>
      <div class="tl-top"><span class="tl-time">${tr(it)}</span><span class="tag cat-${it.category}">${CATS[it.category].label}${it.locked ? ' 🔒' : ''}</span><span class="tl-sub">${walkOnly ? '步行 ' : ''}${fmtDur(it.duration)}</span>${W[it.id] ? `<span class="badge-warn" title="${esc(W[it.id].join('；'))}">⚠ ${esc(W[it.id][0])}</span>` : ''}</div>
      <div class="tl-name">${esc(it.name)}</div>
      ${it.address ? `<div class="tl-sub">📍 ${esc(it.address)}</div>` : ''}
      ${segs.length && !walkOnly ? `<div class="tl-seg">${segs.map(s => `<span>${MODES[s.mode]?.[0] || ''} ${s.min}分</span>`).join('')}</div>` : ''}
      <div class="tl-sub">${costText(it)}</div>
      ${it.note ? `<div class="tl-sub">📝 ${esc(it.note)}</div>` : ''}
    </div></div>`;
  });
  el.innerHTML = h + `</div></div>`;
  const cards = $('#tlCards');
  $$('.timeline-time-row', cards).forEach(r => {
    const id = r.dataset.id;
    r.onclick = e => { if (e.target.dataset.edit) return openEdit(id); if (e.detail > 1) return; focusRow(r); };
    r.ondblclick = () => openEdit(id);
    r.onkeydown = e => { if (e.key === 'Enter') openPreview(id); };
  });
  cards.addEventListener('wheel', e => { e.preventDefault(); cards.scrollTop += clamp(e.deltaY, -32, 32); }, { passive: false });
  cards.addEventListener('scroll', () => requestAnimationFrame(updateFocus), { passive: true });
  cards.style.scrollBehavior = reduced() ? 'auto' : '';
  buildScale(its);
  cards.scrollTop = 0; updateFocus(); updateNow();
}
function costText(it) {
  const c = it.cost || {}; const u = { person: '每人', group: '全團', vehicle: '每車' }[c.unit] || '';
  if (c.amount == null || c.amount === '') return '💴 金額未填';
  const tot = c.amount * (c.unit === 'person' ? nTrav() : 1);
  return `💴 ${u} ${fmtMoney(c.amount, c.currency)}${c.unit === 'person' ? `（${nTrav()} 人共 ${fmtMoney(tot, c.currency)}）` : ''}${c.status === 'confirmed' ? '' : ' <span class="est">（估）</span>'}`;
}
let scaleInfo = null;
function buildScale(its) {
  const s = Math.min(...its.map(i => t2m(i.start))), e = Math.max(...its.map(endMin));
  scaleInfo = { s, e: Math.max(e, s + 30) };
  const el = $('#timeScale'); let h = `<div class="axis"></div>`;
  const pos = m => ((m - scaleInfo.s) / (scaleInfo.e - scaleInfo.s) * 100).toFixed(2) + '%';
  const marks = new Set([scaleInfo.s, scaleInfo.e]); its.forEach(i => marks.add(t2m(i.start)));
  [...marks].sort((a, b) => a - b).forEach((m, k, arr) => {
    const edge = m === scaleInfo.s || m === scaleInfo.e;
    const tooClose = !edge && arr.some(o => (o === scaleInfo.s || o === scaleInfo.e) && Math.abs(o - m) < (scaleInfo.e - scaleInfo.s) * .06);
    h += `<span class="tick-mark" style="top:${pos(m)}"></span>` + (tooClose ? '' : `<span class="tick ${edge ? 'edge' : ''}" style="top:${pos(m)}">${m2t(m)}</span>`);
  });
  h += `<div class="now-line" id="nowLine" hidden><span class="now-time" id="nowTime"></span></div><div class="scroll-dot" id="scrollDot" style="top:0"></div>`;
  el.innerHTML = h;
}
function focusRow(r) { const c = $('#tlCards'); const cr = c.getBoundingClientRect(), rr = r.getBoundingClientRect(); c.scrollTo({ top: c.scrollTop + (rr.top + rr.height / 2) - (cr.top + cr.height / 2), behavior: reduced() ? 'auto' : 'smooth' }); }
function updateFocus() {
  const c = $('#tlCards'); if (!c || S.view !== 'day') return;
  const rows = $$('.timeline-time-row', c); if (!rows.length) return;
  const cr = c.getBoundingClientRect(), mid = cr.top + cr.height / 2, center = r => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; };
  let bi = 0, atTop = c.scrollTop <= 1, atBot = c.scrollTop + c.clientHeight >= c.scrollHeight - 1;
  if (atTop) bi = 0; else if (atBot) bi = rows.length - 1; else { let bd = 1e9; rows.forEach((r, i) => { const d = Math.abs(center(r) - mid); if (d < bd) { bd = d; bi = i; } }); }
  const fc = center(rows[bi]);
  rows.forEach((r, i) => {
    const d = Math.min(1, Math.abs(center(r) - fc) / (cr.height * .55));
    r.style.setProperty('--d', d.toFixed(3));
    r.classList.toggle('timeline-current', i === bi); r.classList.toggle('above', i < bi); r.classList.toggle('below', i > bi);
  });
  S.focusId = rows[bi].dataset.id;
  const sc = $('#timeScale'), dot = $('#scrollDot'); if (!sc || !dot) return;
  const H = sc.clientHeight, it = byId(S.focusId);
  let y; if (atTop) y = 0; else if (atBot) y = H; else y = clamp(((t2m(it.start) + it.duration / 2 - scaleInfo.s) / (scaleInfo.e - scaleInfo.s)) * H, 0, H);
  dot.style.top = y + 'px';
}
function updateNow() {
  const line = $('#nowLine'); if (!line || !scaleInfo) return;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: meta().tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).reduce((o, p) => (o[p.type] = p.value, o), {});
  const date = `${parts.year}-${parts.month}-${parts.day}`, m = +parts.hour * 60 + +parts.minute;
  if (date !== S.day || m < scaleInfo.s || m > scaleInfo.e) { line.hidden = true; return; }
  line.hidden = false; line.style.top = ((m - scaleInfo.s) / (scaleInfo.e - scaleInfo.s) * 100) + '%'; $('#nowTime').textContent = m2t(m);
}

/* ===== 地圖 ===== */
let map = null, layer = null, tilesFailed = 0;
function initMap() {
  if (window.__noLeaflet || !window.L) { map = null; return; }
  map = L.map('map', { zoomControl: true, attributionControl: true }).setView([35.0, 136.8], 9);
  const tl = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
  tl.on('tileerror', () => { if (++tilesFailed > 6) showFallback(true); });
  layer = L.layerGroup().addTo(map);
}
function dayStops(date) { return dayItems(date).filter(i => i.category !== 'transport' && i.lat != null).filter((it, k, a) => k === 0 || it.lat !== a[k - 1].lat || it.lng !== a[k - 1].lng); }
function segMode(a, b, date) {
  const t = dayItems(date).find(x => x.category === 'transport' && t2m(x.start) >= t2m(a.start) && t2m(x.start) < t2m(b.start));
  return t?.mode || 'walk';
}
function renderMap() {
  $('#previewroute').classList.toggle('active', S.mapMode === 'route'); $('#overview').classList.toggle('active', S.mapMode === 'overview');
  const stops = dayStops(S.day);
  const links = $('#mapLinks');
  if (stops.length) {
    const q = s => `${s.lat},${s.lng}`; const o = stops[0], d = stops[stops.length - 1], w = stops.slice(1, -1).map(q).join('|');
    links.innerHTML = `<a href="https://www.google.com/maps/dir/?api=1&origin=${q(o)}&destination=${q(d)}${w ? '&waypoints=' + encodeURIComponent(w) : ''}&travelmode=transit" target="_blank" rel="noopener">在 Google 地圖開啟當天路線 ↗</a>` + stops.map((s, i) => `<a href="https://www.google.com/maps/search/?api=1&query=${q(s)}" target="_blank" rel="noopener">${i + 1}. ${esc(s.name.slice(0, 14))}</a>`).join('');
  } else links.innerHTML = '<span class="note">這天沒有帶座標的地點。</span>';
  if (!map) return showFallback(true, stops);
  showFallback(false);
  layer.clearLayers();
  stops.forEach((s, i) => {
    const m = L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: `<div class="pin" style="border-color:#555">${i + 1}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(layer);
    m.bindTooltip(`${i + 1}. ${s.name}`, { permanent: S.mapMode === 'overview', direction: 'top', offset: [0, -12] });
    m.on('click', () => openPreview(s.id));
  });
  for (let i = 0; i < stops.length - 1; i++) {
    const md_ = segMode(stops[i], stops[i + 1], S.day);
    L.polyline([[stops[i].lat, stops[i].lng], [stops[i + 1].lat, stops[i + 1].lng]], { color: MODES[md_][2], weight: S.mapMode === 'route' ? 5 : 2.5, opacity: S.mapMode === 'route' ? .9 : .5, dashArray: md_ === 'walk' ? '2 8' : null, lineCap: 'round' }).addTo(layer);
  }
  fitMap();
}
function fitMap() {
  if (!map) return; const stops = dayStops(S.day);
  if (!stops.length) return; const b = L.latLngBounds(stops.map(s => [s.lat, s.lng]));
  map.invalidateSize(); stops.length === 1 ? map.setView(b.getCenter(), 14) : map.fitBounds(b, { padding: [40, 40], maxZoom: 14 });
}
function showFallback(on, stops) {
  const fb = $('#mapFallback'); fb.hidden = !on; $('#map').style.visibility = on ? 'hidden' : '';
  if (!on) return;
  stops = stops || dayStops(S.day);
  if (!stops.length) { fb.innerHTML = '<p>這天沒有帶座標的地點。</p>'; return; }
  // 備用示意圖：底圖載入不了時，用座標畫出站點與路段（不是真實線形）
  const la = stops.map(s => s.lat), lo = stops.map(s => s.lng);
  const W = 400, Hh = 300, pad = 46, mnLo = Math.min(...lo), mxLo = Math.max(...lo), mnLa = Math.min(...la), mxLa = Math.max(...la);
  const kx = (mxLo - mnLo) || 1e-6, ky = (mxLa - mnLa) || 1e-6, sc = Math.min((W - 2 * pad) / (kx * Math.cos(mnLa * Math.PI / 180)), (Hh - 2 * pad) / ky);
  const X = s => W / 2 + (s.lng - (mnLo + mxLo) / 2) * Math.cos(mnLa * Math.PI / 180) * sc, Y = s => Hh / 2 - (s.lat - (mnLa + mxLa) / 2) * sc;
  let g = '';
  for (let i = 0; i < stops.length - 1; i++) { const md_ = segMode(stops[i], stops[i + 1], S.day); g += `<line x1="${X(stops[i])}" y1="${Y(stops[i])}" x2="${X(stops[i + 1])}" y2="${Y(stops[i + 1])}" stroke="${MODES[md_][2]}" stroke-width="5" stroke-linecap="round" ${md_ === 'walk' ? 'stroke-dasharray="2 9"' : ''}/>`; }
  const used = [];
  stops.forEach((s, i) => { const k = X(s).toFixed(0) + ',' + Y(s).toFixed(0); const dup = used.filter(u => u === k).length; used.push(k); const dx = dup * 24; g += `<g><circle cx="${X(s) + dx}" cy="${Y(s)}" r="12" fill="#fff" stroke="#555" stroke-width="2"/><text x="${X(s) + dx}" y="${Y(s) + 4}" text-anchor="middle" font-size="12" font-weight="700" fill="#555">${i + 1}</text></g>`; });
  fb.innerHTML = `<svg viewBox="0 0 ${W} ${Hh}" style="flex:1;width:100%;background:#eef3f5" role="img" aria-label="當日地點示意圖（非真實地圖）">${g}</svg><p>目前無法載入底圖，這是依座標畫的示意圖，路段為直線。請用下方連結開啟 Google 地圖。</p>`;
}
function renderRoute() {
  const ts = dayItems(S.day).filter(i => i.category === 'transport' || i.category === 'flight');
  $('#routeList').innerHTML = ts.length ? ts.map(t => `<button class="route-item" data-id="${t.id}" style="border-left-color:${MODES[t.mode || 'walk'][2]}"><span style="font-size:20px">${(t.segments?.length ? t.segments : [{ mode: t.mode || 'walk' }]).map(s => MODES[s.mode]?.[0] || '').join('')}</span><span class="r-main"><b>${tr(t)}・${esc(t.name)}</b><small>${esc(t.address || '')}・${fmtDur(t.duration)}・${costText(t).replace(/<[^>]+>/g, '')}</small></span></button>`).join('') : '<p class="empty-hint">這天沒有交通項目。</p>';
  $$('#routeList .route-item').forEach(b => { b.onclick = () => openPreview(b.dataset.id); b.ondblclick = () => openEdit(b.dataset.id); });
}

/* ===== 預覽與編輯 ===== */
function openPreview(id) {
  const it = byId(id); if (!it) return; const W = warnings(it.date)[id];
  const d = $('#previewDialog');
  d.innerHTML = `<div class="dlg-head"><span>${esc(it.name)}</span><button class="btn" id="pvClose" aria-label="關閉">✕</button></div><div class="dlg-body">
    <div class="prev-line"><b>時間</b><span>${md(it.date)} 週${wday(it.date)} ${tr(it)}（${fmtDur(it.duration)}）</span></div>
    <div class="prev-line"><b>類別</b><span>${CATS[it.category].label}${it.locked ? '・已鎖定' : ''}</span></div>
    ${it.address ? `<div class="prev-line"><b>地點</b><span>${esc(it.address)}</span></div>` : ''}
    <div class="prev-line"><b>費用</b><span>${costText(it)}</span></div>
    ${it.note ? `<div class="prev-line"><b>備註</b><span>${esc(it.note)}</span></div>` : ''}
    ${W ? `<div class="prev-line badge-warn"><b>警示</b><span>${esc(W.join('；'))}</span></div>` : ''}
  </div><div class="dlg-foot"><button class="btn btn-primary" id="pvEdit">編輯</button></div>`;
  d.showModal(); $('#pvClose').onclick = () => d.close(); $('#pvEdit').onclick = () => { d.close(); openEdit(id); };
}
function openEdit(id) {
  const it = id ? byId(id) : { id: null, date: S.day, start: '10:00', duration: 60, category: 'spot', name: '', address: '', note: '', locked: false, cost: { amount: null, currency: meta().currency, unit: 'person', status: 'estimate' } };
  const c = it.cost || {};
  const d = $('#editDialog');
  const opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');
  d.innerHTML = `<form method="dialog" id="editForm"><div class="dlg-head"><span>${id ? '編輯行程' : '新增行程'}</span><button type="button" class="btn" id="edClose" aria-label="關閉">✕</button></div>
  <div class="dlg-body"><div class="form-grid">
    <label class="full">名稱<input class="input" name="name" required value="${esc(it.name)}"></label>
    <label>日期<select class="input" name="date">${days().map(x => `<option value="${x}" ${x === it.date ? 'selected' : ''}>${md(x)} 週${wday(x)}</option>`).join('')}</select></label>
    <label>開始時間<input class="input" type="time" name="start" required value="${it.start}"></label>
    <label>時長（分鐘）<input class="input" type="number" name="duration" min="5" step="5" required value="${it.duration}"></label>
    <label>類別<select class="input" name="category">${opt(Object.fromEntries(Object.entries(CATS).map(([k, v]) => [k, v.label])), it.category)}</select></label>
    <label>交通方式（交通／航班）<select class="input" name="mode"><option value="">—</option>${opt(Object.fromEntries(Object.entries(MODES).map(([k, v]) => [k, v[1]])), it.mode)}</select></label>
    <label class="full">地址<input class="input" name="address" value="${esc(it.address)}"></label>
    <label>緯度（選填）<input class="input" name="lat" type="number" step="any" value="${it.lat ?? ''}"></label>
    <label>經度（選填）<input class="input" name="lng" type="number" step="any" value="${it.lng ?? ''}"></label>
    <label>金額（留空＝未填）<input class="input" name="amount" type="number" min="0" step="any" value="${c.amount ?? ''}"></label>
    <label>幣別<select class="input" name="currency">${opt({ JPY: 'JPY 日圓', TWD: 'TWD 台幣' }, c.currency)}</select></label>
    <label>計價單位<select class="input" name="unit">${opt({ person: '每人', group: '全團', vehicle: '每車' }, c.unit)}</select></label>
    <label>狀態<select class="input" name="status">${opt({ confirmed: '已確認', estimate: '估算', tbd: '待確認' }, c.status)}</select></label>
    <label class="full">備註<textarea class="input" name="note" rows="2">${esc(it.note)}</textarea></label>
    <label class="chk full"><input type="checkbox" name="locked" ${it.locked ? 'checked' : ''}> 鎖定（已預約，不可拖移或調整時長）</label>
  </div></div>
  <div class="dlg-foot">${id ? '<button type="button" class="btn btn-danger" id="edDel">刪除</button>' : ''}<button type="button" class="btn" id="edCancel">取消</button><button class="btn btn-primary" value="ok">儲存</button></div></form>`;
  d.showModal();
  const close = () => d.close(); $('#edClose').onclick = close; $('#edCancel').onclick = close;
  if (id) $('#edDel').onclick = e => { const b = e.target; if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = '再按一次確認刪除'; return; } d.close(); commit(() => { S.trip.items = S.trip.items.filter(x => x.id !== id); }, '已刪除（可復原）'); };
  $('#editForm').onsubmit = e => {
    const f = Object.fromEntries(new FormData(e.target)); const nid = id || uid();
    const next = {
      id: nid, date: f.date, start: f.start, duration: Math.max(5, +f.duration || 60), category: f.category, name: f.name.trim(), address: f.address.trim(), note: f.note.trim(), locked: !!f.locked,
      cost: { amount: f.amount === '' ? null : +f.amount, currency: f.currency, unit: f.unit, status: f.amount === '' ? 'tbd' : f.status }
    };
    if (f.mode) next.mode = f.mode; if (f.lat !== '' && f.lng !== '') { next.lat = +f.lat; next.lng = +f.lng; }
    if (it.segments) next.segments = it.segments;
    commit(() => { if (id) S.trip.items[S.trip.items.findIndex(x => x.id === id)] = next; else S.trip.items.push(next); S.day = next.date; }, id ? '已儲存' : '已新增');
    afterMove(next.date);
  };
}

/* ===== 費用 ===== */
function renderExpenses() {
  const m = meta(), T = totals(), P = $('#expensespage'), sc = m.settleCurrency;
  const cats = ['transport', 'spot', 'lodging', 'food'], total = cats.reduce((a, k) => a + (T.byCat[k] || 0), 0);
  let a = 0; const cx = 95, cy = 95, r = 85, arcs = cats.filter(k => T.byCat[k] > 0).map(k => {
    const v = T.byCat[k] / total, a0 = a * 2 * Math.PI - Math.PI / 2; a += v; const a1 = a * 2 * Math.PI - Math.PI / 2;
    if (v > .9999) return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${CATS[k].color}" stroke="#3E3A39" stroke-width="3"/>`;
    return `<path d="M${cx} ${cy}L${cx + r * Math.cos(a0)} ${cy + r * Math.sin(a0)}A${r} ${r} 0 ${v > .5 ? 1 : 0} 1 ${cx + r * Math.cos(a1)} ${cy + r * Math.sin(a1)}Z" fill="${CATS[k].color}" stroke="#3E3A39" stroke-width="3" stroke-linejoin="round"/>`;
  });
  const t = m.travelers;
  P.innerHTML = `<div class="exp-grid"><div class="card"><h3>合計</h3>
    ${Object.entries(T.byCur).map(([c, v]) => `<div class="sum-row"><span>${c} 合計</span><b>${fmtMoney(v, c)}</b></div>`).join('') || '<div class="sum-row"><span>外幣合計</span><b>尚無金額</b></div>'}
    <div class="sum-row big"><span>${sc} 換算總額</span><b>${T.conv ? fmtMoney(T.conv, sc) : '—'}</b></div>
    ${T.pend ? `<p class="note warn">另有 ${T.pend} 項尚未填金額，不在總額內。</p>` : ''}
    ${T.est ? `<p class="note warn">其中 ${T.est} 項為估算或待確認。</p>` : ''}
    <p class="note">計算方式：每項先依幣別與匯率換算，再加總，最後取整。每人計價以 ${nTrav()} 人計（小孩票價規則未知，請依實際調整）。${m.rateAssumed ? '<br>匯率 JPY→TWD 為暫定假設值，請更新。' : ''}</p>
    <div class="controls">
      <label>JPY→${sc} 匯率<input class="input" id="rateIn" type="number" step="0.0001" min="0" value="${m.rates.JPY}"></label>
      <label>大人<input class="input" id="adIn" type="number" min="0" value="${t.adults}"></label>
      <label>小孩<input class="input" id="chIn" type="number" min="0" value="${t.children}"></label>
    </div></div>
    <div class="card"><h3>支出組成（${sc}）</h3><div class="pie-wrap">
      <svg viewBox="0 0 190 190" role="img" aria-label="支出圓餅圖">${arcs.join('') || `<circle cx="95" cy="95" r="85" fill="#f1ede4" stroke="#3E3A39" stroke-width="3" stroke-dasharray="6 6"/><text x="95" y="100" text-anchor="middle" font-size="14" fill="#6b6564">尚無金額</text>`}</svg>
      <ul class="legend">${cats.map(k => `<li><span class="sw" style="background:${CATS[k].color}"></span>${CATS[k].label}<b style="margin-left:auto">${T.byCat[k] ? fmtMoney(T.byCat[k], sc) + '・' + Math.round(T.byCat[k] / total * 100) + '%' : '—'}</b></li>`).join('')}</ul></div>
      <p class="note">預算：尚未提供，因此不顯示超支提示。</p></div></div>
    <div class="card exp-wide"><h3>明細（可直接填金額）</h3><table class="exp-table"><thead><tr><th>項目</th><th>日期</th><th>單位</th><th>金額</th><th>小計</th><th>狀態</th></tr></thead><tbody>
    ${T.rows.sort((x, y) => (x.it.date + x.it.start).localeCompare(y.it.date + y.it.start)).map(({ it, sub }) => { const c = it.cost || {}; return `<tr class="${it.category}" style="--c:${CATS[it.category].color}"><td>${esc(it.name)}</td><td>${md(it.date)}</td><td>${{ person: '每人', group: '全團', vehicle: '每車' }[c.unit]}</td><td><input class="input amt" data-id="${it.id}" type="number" min="0" step="any" value="${c.amount ?? ''}" placeholder="${c.currency}" aria-label="${esc(it.name)} 金額"></td><td>${sub == null ? '待填' : fmtMoney(sub, c.currency)}</td><td>${c.status === 'confirmed' ? '已確認' : c.status === 'estimate' ? '<span class="est">估算</span>' : '<span class="est">待確認</span>'}</td></tr>`; }).join('')}
    </tbody></table></div>`;
  $('#rateIn').onchange = e => commit(() => { m.rates.JPY = +e.target.value || m.rates.JPY; m.rateAssumed = false; }, '匯率已更新');
  $('#adIn').onchange = e => commit(() => { t.adults = Math.max(0, +e.target.value || 0); });
  $('#chIn').onchange = e => commit(() => { t.children = Math.max(0, +e.target.value || 0); });
  $$('.amt', P).forEach(i => i.onchange = () => commit(() => { const x = byId(i.dataset.id); x.cost.amount = i.value === '' ? null : +i.value; x.cost.status = i.value === '' ? 'tbd' : (x.cost.status === 'tbd' ? 'estimate' : x.cost.status); }, '費用已更新'));
}

/* ===== 攜帶用品 ===== */
const PACK_COLORS = ['#F6D27A', '#A8D3E6', '#F2A497', '#B9DAA5', '#DED2ED', '#F4C7AA'];
function renderPacking() {
  const P = $('#packingpage'), cats = S.trip.packing || [], q = S.pack.q.trim().toLowerCase(), f = S.pack.f;
  const all = cats.flatMap(c => c.items), done = all.filter(i => i.done).length, pct = all.length ? Math.round(done / all.length * 100) : 0;
  if (!$('#packList')) P.innerHTML = `<div class="pack-top"><input class="input" id="packQ" type="search" placeholder="搜尋用品或備註" aria-label="搜尋"><div class="seg" id="packF"><button data-f="all">全部</button><button data-f="todo">未完成</button><button data-f="done">已完成</button></div><div class="progress" id="packProg"></div></div><div class="pack-grid" id="packList"></div>`;
  const qi = $('#packQ'); if (qi.value !== S.pack.q) qi.value = S.pack.q;
  qi.oninput = () => { S.pack.q = qi.value; renderPacking(); };
  $$('#packF button').forEach(b => { b.classList.toggle('active', b.dataset.f === f); b.onclick = () => { S.pack.f = b.dataset.f; renderPacking(); }; });
  $('#packProg').innerHTML = `<span>已完成 ${done} / ${all.length}（${pct}%）</span><div class="bar"><i style="width:${pct}%"></i></div>`;
  $('#packList').innerHTML = cats.map((c, ci) => {
    const items = c.items.filter(i => (f === 'all' || (f === 'done') === i.done) && (!q || (i.name + i.note).toLowerCase().includes(q)));
    const cd = c.items.filter(i => i.done).length;
    if ((q || f !== 'all') && !items.length) return '';
    return `<section class="pack-card"><h3 style="background:${PACK_COLORS[ci % 6]}"><span>${esc(c.title)}</span><span>${cd}/${c.items.length}</span></h3>${items.map(i => `<div class="pack-row ${i.done ? 'done' : ''}"><input type="checkbox" data-c="${c.id}" data-i="${i.id}" ${i.done ? 'checked' : ''} aria-label="${esc(i.name)}"><span class="pn">${esc(i.name)}</span><input class="input qty" type="number" min="0" value="${i.qty}" data-c="${c.id}" data-i="${i.id}" aria-label="數量" style="padding:2px 4px"><button class="x" data-c="${c.id}" data-i="${i.id}" data-del="1" aria-label="刪除">✕</button><input class="pnote" data-c="${c.id}" data-i="${i.id}" value="${esc(i.note)}" placeholder="備註" aria-label="備註"></div>`).join('')}<div class="pack-add"><input class="input add-name" data-c="${c.id}" placeholder="新增用品" aria-label="新增用品到${esc(c.title)}"><button class="btn add-go" data-c="${c.id}">加入</button></div></section>`;
  }).join('') || '<p class="empty-hint">沒有符合的用品。</p>';
  const find = el => { const c = cats.find(x => x.id === el.dataset.c); return [c, c?.items.find(i => i.id === el.dataset.i)]; };
  $$('#packList input[type=checkbox]').forEach(el => el.onchange = () => { const [, i] = find(el); i.done = el.checked; save(); renderPacking(); });
  $$('#packList .qty').forEach(el => el.onchange = () => { const [, i] = find(el); i.qty = Math.max(0, +el.value || 0); save(); });
  $$('#packList .pnote').forEach(el => el.onchange = () => { const [, i] = find(el); i.note = el.value; save(); });
  $$('#packList .x').forEach(el => el.onclick = () => { const [c, i] = find(el); c.items = c.items.filter(x => x !== i); save(); renderPacking(); });
  const add = btn => { const c = cats.find(x => x.id === btn.dataset.c), inp = btn.parentElement.querySelector('.add-name'); if (!inp.value.trim()) return; c.items.push({ id: 'p-' + Math.random().toString(36).slice(2, 7), name: inp.value.trim(), qty: 1, note: '', done: false }); save(); renderPacking(); };
  $$('#packList .add-go').forEach(b => b.onclick = () => add(b));
  $$('#packList .add-name').forEach(inp => inp.onkeydown = e => { if (e.key === 'Enter') add(inp.parentElement.querySelector('.add-go')); });
}

/* ===== ICS ===== */
function buildICS() {
  const tz = meta().tz, esc2 = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const dt = (date, min) => { let d = date, m = min; if (m >= 1440) { d = new Date(new Date(date + 'T00:00:00Z').getTime() + 864e5 * Math.floor(m / 1440)).toISOString().slice(0, 10); m %= 1440; } return d.replace(/-/g, '') + 'T' + m2t(m).replace(':', '') + '00'; };
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//trip-planner//zh-Hant//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc2(meta().name)}`, `X-WR-TIMEZONE:${tz}`];
  if (tz === 'Asia/Tokyo') L.push('BEGIN:VTIMEZONE', 'TZID:Asia/Tokyo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:JST', 'END:STANDARD', 'END:VTIMEZONE');
  S.trip.items.slice().sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).forEach(it => {
    L.push('BEGIN:VEVENT', `UID:${it.id}@trip-planner`, `DTSTAMP:${stamp}Z`, `DTSTART;TZID=${tz}:${dt(it.date, t2m(it.start))}`, `DTEND;TZID=${tz}:${dt(it.date, endMin(it))}`, `SUMMARY:${esc2(it.name)}`);
    if (it.address) L.push(`LOCATION:${esc2(it.address)}`);
    L.push(`DESCRIPTION:${esc2([CATS[it.category].label, it.note].filter(Boolean).join('｜'))}`, `CATEGORIES:${CATS[it.category].label}`, 'END:VEVENT');
  });
  L.push('END:VCALENDAR');
  return L.map(l => { const b = []; let s = l; while (new TextEncoder().encode(s).length > 73) { let n = 70; while (new TextEncoder().encode(s.slice(0, n)).length > 73) n--; b.push(s.slice(0, n)); s = ' ' + s.slice(n); } b.push(s); return b.join('\r\n'); }).join('\r\n') + '\r\n';
}

init().catch(e => { console.error(e); document.body.insertAdjacentHTML('afterbegin', `<p style="padding:20px;color:#A33C32">載入 trip.json 失敗：${esc(e.message)}。請用 localhost 啟動（見 README）。</p>`); });
