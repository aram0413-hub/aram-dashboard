/* =========================================================
   일일 납품 관리 · app.js
   - 거래처 · 품목을 한 번 등록하면 버튼/드롭다운으로 빠르게 입력
   - 날짜별 주문 수량 · 출고 수량 · 배송 상태 기록
   - 이 기기 localStorage 자동 저장 + (로그인 시) 실시간 클라우드 동기화
   - 개인정보·실제 거래처/금액은 코드에 없습니다. (사용자가 직접 등록)
   ========================================================= */

/* ====== 0. 유틸 ====== */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const pad2 = (n) => String(n).padStart(2, '0');
const EPS = 1e-9;
const uid = () => (window.crypto && crypto.randomUUID)
  ? crypto.randomUUID()
  : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number(n) || 0));

function fmtNum(n) {
  const v = Number(n) || 0;
  const isInt = Math.abs(v - Math.round(v)) < 1e-9;
  return isInt
    ? Math.round(v).toLocaleString('ko-KR')
    : v.toLocaleString('ko-KR', { maximumFractionDigits: 3 });
}
const fmtInput = (n) => String(round3(n));
const fmtWon = (n) => (Number(n) || 0).toLocaleString('ko-KR') + '원';

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const fmtDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayStr = () => fmtDate(new Date());
function dateObj(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}
function addDays(dateStr, n) {
  const d = dateObj(dateStr);
  d.setDate(d.getDate() + n);
  return fmtDate(d);
}
function relLabel(dateStr) {
  const t = todayStr();
  if (dateStr === t) return '오늘';
  if (dateStr === addDays(t, -1)) return '어제';
  if (dateStr === addDays(t, 1)) return '내일';
  const diff = Math.round((dateObj(dateStr) - dateObj(t)) / 86400000);
  if (diff < 0) return `${-diff}일 전`;
  return `${diff}일 후`;
}
function longDate(dateStr) {
  const d = dateObj(dateStr);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`;
}

/* ====== 1. 상태 · 저장 ====== */
const LS_KEY = 'delivery-mgmt-v1';
const LS_BACKUP = 'delivery-mgmt-backup';
const STATUS_LABEL = { none: '미배송', partial: '부분배송', done: '배송완료' };

function emptyState() {
  return { version: 1, partners: [], items: [], orders: [], updatedAt: new Date().toISOString() };
}

function normalize(s) {
  const out = emptyState();
  if (!s || typeof s !== 'object') return out;
  out.partners = Array.isArray(s.partners)
    ? s.partners.filter((p) => p && p.id && p.name).map((p) => ({
      id: String(p.id), name: String(p.name), memo: p.memo ? String(p.memo) : '',
      createdAt: p.createdAt || ''
    }))
    : [];
  out.items = Array.isArray(s.items)
    ? s.items.filter((i) => i && i.id && i.name).map((i) => ({
      id: String(i.id), name: String(i.name), unit: i.unit ? String(i.unit) : '개',
      price: (i.price === null || i.price === undefined || i.price === '') ? null : Number(i.price),
      createdAt: i.createdAt || ''
    }))
    : [];
  out.orders = Array.isArray(s.orders)
    ? s.orders.filter((o) => o && o.id && o.date).map((o) => ({
      id: String(o.id), date: String(o.date).slice(0, 10),
      partnerId: o.partnerId ? String(o.partnerId) : '', partnerName: o.partnerName ? String(o.partnerName) : '',
      itemId: o.itemId ? String(o.itemId) : '', itemName: o.itemName ? String(o.itemName) : '',
      unit: o.unit ? String(o.unit) : '',
      qty: round3(o.qty), shipped: round3(o.shipped),
      memo: o.memo ? String(o.memo) : '',
      createdAt: o.createdAt || '', updatedAt: o.updatedAt || ''
    }))
    : [];
  out.updatedAt = s.updatedAt || new Date().toISOString();
  return out;
}

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return emptyState();
    return normalize(JSON.parse(raw));
  } catch (err) {
    console.warn('저장된 기록을 읽지 못했어요', err);
    return emptyState();
  }
}

let state = loadState();
let selectedDate = todayStr();
let view = 'list';
let query = '';
let onlyPending = false;
let editingId = null;
let manageEdit = null;

const hasData = (s) => s.partners.length + s.items.length + s.orders.length > 0;

function writeLocal() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
  catch (err) { console.warn('저장 실패', err); }
}

function saveState(opts = {}) {
  if (opts.touch !== false) state.updatedAt = new Date().toISOString();
  writeLocal();
  if (!opts.silent) schedulePush();
}

/* ====== 2. 조회 도우미 ====== */
const partnerOf = (o) => state.partners.find((p) => p.id === o.partnerId) || null;
const itemOf = (o) => state.items.find((i) => i.id === o.itemId) || null;
const partnerNameOf = (o) => { const p = partnerOf(o); return p ? p.name : (o.partnerName || '(삭제된 거래처)'); };
const itemNameOf = (o) => { const i = itemOf(o); return i ? i.name : (o.itemName || '(삭제된 품목)'); };
const itemUnitOf = (o) => { const i = itemOf(o); return i ? (i.unit || '') : (o.unit || ''); };
const effShipped = (o) => clamp(o.shipped, 0, Math.max(0, o.qty));
function statusOf(o) {
  const q = Number(o.qty) || 0;
  const s = effShipped(o);
  if (q <= 0) return 'none';
  if (s <= EPS) return 'none';
  if (s >= q - EPS) return 'done';
  return 'partial';
}
const isDone = (o) => statusOf(o) === 'done';
const isPending = (o) => !isDone(o);
const dayOrders = (date) => state.orders.filter((o) => o.date === date);
function sortRows(rows) {
  return rows.slice().sort((a, b) => {
    const pa = isPending(a) ? 0 : 1;
    const pb = isPending(b) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const pn = partnerNameOf(a).localeCompare(partnerNameOf(b), 'ko');
    if (pn !== 0) return pn;
    return itemNameOf(a).localeCompare(itemNameOf(b), 'ko');
  });
}

/* ====== 3. 토스트 · 확인 창 ====== */
let toastTimer = null;
function toast(msg, tone = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast show' + (tone ? ' ' + tone : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast' + (tone ? ' ' + tone : ''); }, 2400);
}

let choiceResolve = null;
function askChoice({ title, message, actions }) {
  return new Promise((resolve) => {
    choiceResolve = resolve;
    $('#confirmTitle').textContent = title || '확인';
    $('#confirmMessage').textContent = message || '';
    const box = $('#confirmActions');
    box.innerHTML = '';
    (actions || [{ label: '확인', value: 'ok', style: 'primary' }]).forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = a.style === 'primary' ? 'primary-btn sm'
        : a.style === 'danger' ? 'ghost-btn danger' : 'ghost-btn';
      b.textContent = a.label;
      b.addEventListener('click', () => closeChoice(a.value));
      box.appendChild(b);
    });
    $('#confirmModal').hidden = false;
  });
}
function closeChoice(value) {
  $('#confirmModal').hidden = true;
  const r = choiceResolve;
  choiceResolve = null;
  if (r) r(value);
}

/* ====== 4. 클라우드 동기화 ====== */
const cloud = {
  wired: false, user: null, saving: false, dirty: false,
  lastSync: '', error: '', applying: false, pushTimer: null, startedFor: '', retries: 0
};

function cloudApi() { return window.DeliveryCloud || null; }

function linkFlagKey() {
  return 'delivery-cloud-linked:' + (cloud.user ? cloud.user.uid : 'none');
}

function wireCloud() {
  const api = cloudApi();
  if (!api || cloud.wired) return;
  cloud.wired = true;
  api.onAuth((user) => {
    cloud.user = user || null;
    if (user) {
      startCloud();
    } else {
      if (api.unwatch) api.unwatch();
      cloud.lastSync = '';
      cloud.error = '';
      cloud.startedFor = '';
    }
    renderCloudButton();
    renderCloudPanel();
  });
  if (api.error) cloud.error = api.error;
  renderCloudButton();
  renderCloudPanel();
}

function backupLocal() {
  try { localStorage.setItem(LS_BACKUP, JSON.stringify(state)); } catch (err) { /* 무시 */ }
}

function applyRemote(remote, message) {
  cloud.applying = true;
  state = normalize(remote);
  writeLocal();
  editingId = null;
  resetForm();
  renderAll();
  cloud.applying = false;
  cloud.lastSync = state.updatedAt;
  cloud.dirty = false;
  if (message) toast(message, 'ok');
  renderCloudButton();
  renderCloudPanel();
}

async function startCloud() {
  const api = cloudApi();
  if (!api || !cloud.user) return;
  const key = linkFlagKey();
  if (cloud.startedFor === key) return;
  cloud.startedFor = key;
  renderCloudButton();
  renderCloudPanel();
  try {
    const data = await api.read();
    const remote = data && data.state ? normalize(data.state) : null;
    const localHas = hasData(state);
    let decided = true;

    if (!remote) {
      if (localHas) await pushCloud();
    } else if (!localHas) {
      applyRemote(remote, '☁️ 클라우드 기록을 이 기기로 불러왔어요');
    } else if (!localStorage.getItem(key)) {
      const answer = await askChoice({
        title: '☁️ 클라우드에 저장된 기록이 있어요',
        message: '이 기기 기록과 클라우드 기록이 모두 있습니다.\n어느 쪽으로 맞출까요? (맞추기 전에 이 기기 기록은 자동으로 백업해 둡니다.)',
        actions: [
          { label: '⬇️ 클라우드 내용으로 맞추기', value: 'pull', style: 'primary' },
          { label: '⬆️ 이 기기 내용 올리기', value: 'push' },
          { label: '나중에', value: null }
        ]
      });
      if (answer === 'pull') { backupLocal(); applyRemote(remote, '☁️ 클라우드 내용으로 맞췄어요'); }
      else if (answer === 'push') { await pushCloud(); }
      else decided = false;
    } else if (remote.updatedAt && remote.updatedAt > state.updatedAt) {
      applyRemote(remote, '☁️ 다른 기기의 기록을 불러왔어요');
    } else if (state.updatedAt > (remote.updatedAt || '')) {
      await pushCloud();
    }

    if (decided) { try { localStorage.setItem(key, '1'); } catch (err) { /* 무시 */ } }
    cloud.retries = 0;
    cloud.error = '';
    if (!cloud.lastSync) cloud.lastSync = state.updatedAt;
    renderCloudButton();
    renderCloudPanel();

    if (cloud.user) {
      api.watch((data2) => {
        if (cloud.applying || !data2 || !data2.state) return;
        const r = normalize(data2.state);
        if (!r.updatedAt || r.updatedAt === state.updatedAt) return;
        if (r.updatedAt > state.updatedAt) applyRemote(r, '☁️ 다른 기기의 변경을 불러왔어요');
      });
    }
  } catch (err) {
    cloud.error = (err && err.code) || 'read_error';
    cloud.startedFor = '';
    renderCloudButton();
    renderCloudPanel();
    if (cloud.retries < 3) {
      cloud.retries += 1;
      setTimeout(() => { if (cloud.user) startCloud(); }, 4000 * cloud.retries);
    }
  }
}

async function pushCloud() {
  const api = cloudApi();
  if (!api || !cloud.user) return;
  clearTimeout(cloud.pushTimer);
  cloud.saving = true;
  renderCloudButton();
  try {
    await api.write(state);
    cloud.lastSync = state.updatedAt;
    cloud.error = '';
    cloud.dirty = false;
  } catch (err) {
    cloud.error = (err && err.code) || 'write_error';
  }
  cloud.saving = false;
  renderCloudButton();
  renderCloudPanel();
}

function schedulePush() {
  if (!cloud.user) return;
  cloud.dirty = true;
  renderCloudButton();
  clearTimeout(cloud.pushTimer);
  cloud.pushTimer = setTimeout(() => { pushCloud(); }, 1200);
}

function renderCloudButton() {
  const btn = $('#cloudBtn');
  if (!btn) return;
  const label = $('.cloud-label', btn);
  const ico = $('.cloud-ico', btn);
  const dot = $('.cloud-dot', btn);
  let cls = 'is-idle';
  let text = '로그인';
  let icon = '🔐';
  if (cloud.user) {
    icon = '☁️';
    text = '동기화';
    if (cloud.error) cls = 'is-warn';
    else if (cloud.saving || cloud.dirty) cls = 'is-saving';
    else cls = 'is-ok';
  }
  if (ico) ico.textContent = icon;
  if (label) label.textContent = text;
  if (dot) dot.className = 'cloud-dot ' + cls;
  btn.title = cloud.user
    ? (cloud.error ? '동기화 오류: ' + cloud.error : 'Google 로그인으로 실시간 동기화 중')
    : 'Google 로그인으로 폰·PC 실시간 동기화';
}

function renderCloudPanel() {
  const box = $('#cloudPanel');
  if (!box) return;
  const api = cloudApi();
  if (!cloud.user) {
    box.innerHTML = `
      <p style="margin:0 0 8px">Google 로그인하면 이 폰·PC·노트북의 납품 기록이 실시간으로 같아져요.<br>
      기록은 본인 계정에서만 열립니다.</p>
      <div class="btn-row">
        <button class="primary-btn sm" type="button" data-cloud="signin">🔐 Google 로그인</button>
      </div>
      ${api && api.error ? `<p class="hint">연결 오류: ${esc(api.error)}</p>` : ''}`;
    return;
  }
  const name = (cloud.user.displayName || 'Google 계정');
  const last = cloud.lastSync ? new Date(cloud.lastSync) : null;
  const lastTxt = last ? `${last.getFullYear()}. ${last.getMonth() + 1}. ${last.getDate()}. ${pad2(last.getHours())}:${pad2(last.getMinutes())}` : '아직 없음';
  box.innerHTML = `
    <div class="cloud-status">
      <span class="who">${esc(name)}</span>
      <span class="badge done">연결됨</span>
      ${cloud.error ? `<span class="badge none">오류 ${esc(cloud.error)}</span>` : ''}
    </div>
    <p style="margin:0 0 8px">마지막 동기화: ${esc(lastTxt)}<br>
    이 기기의 바뀐 내용은 자동으로 올라가고, 다른 기기의 변경도 자동으로 받아요.</p>
    <div class="btn-row">
      <button class="ghost-btn" type="button" data-cloud="push">⬆️ 지금 올리기</button>
      <button class="ghost-btn" type="button" data-cloud="pull">⬇️ 클라우드에서 가져오기</button>
      <button class="ghost-btn" type="button" data-cloud="signout">로그아웃</button>
    </div>`;
}

function bindCloudPanel() {
  $('#cloudPanel').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cloud]');
    if (!btn) return;
    const api = cloudApi();
    const act = btn.dataset.cloud;
    if (act === 'signin') {
      if (!api) { toast('동기화를 준비하는 중이에요. 잠시 후 다시 눌러 주세요.', 'warn'); return; }
      try { await api.signIn(); }
      catch (err) { toast('로그인을 마치지 못했어요 (' + ((err && err.code) || 'error') + ')', 'warn'); }
    } else if (act === 'push') {
      await pushCloud();
      toast(cloud.error ? '올리지 못했어요 (' + cloud.error + ')' : '☁️ 클라우드에 올렸어요', cloud.error ? 'warn' : 'ok');
    } else if (act === 'pull') {
      if (!api) return;
      const answer = await askChoice({
        title: '⬇️ 클라우드에서 가져오기',
        message: '클라우드에 저장된 기록으로 이 기기를 맞출까요?\n지금 이 기기 기록은 백업해 둡니다.',
        actions: [{ label: '가져오기', value: 'ok', style: 'primary' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      try {
        const data = await api.read();
        if (!data || !data.state) { toast('클라우드에 아직 기록이 없어요.', 'warn'); return; }
        backupLocal();
        applyRemote(normalize(data.state), '☁️ 클라우드 내용으로 맞췄어요');
      } catch (err) {
        toast('가져오지 못했어요 (' + ((err && err.code) || 'error') + ')', 'warn');
      }
    } else if (act === 'signout') {
      if (!api) return;
      const answer = await askChoice({
        title: '로그아웃할까요?',
        message: '이 기기에 저장된 납품 기록은 그대로 남습니다.',
        actions: [{ label: '로그아웃', value: 'ok', style: 'danger' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      try { await api.signOutNow(); } catch (err) { /* 무시 */ }
      toast('로그아웃했어요');
    }
  });
}

/* ====== 5. 렌더 ====== */
function renderDate() {
  const picker = $('#datePicker');
  if (picker.value !== selectedDate) picker.value = selectedDate;
  const rel = relLabel(selectedDate);
  $('#dateLabel').innerHTML = `${esc(longDate(selectedDate))} · <span class="rel">${esc(rel)}</span>`;
  $('#todayBtn').hidden = selectedDate === todayStr();
}

function renderStats() {
  const rows = dayOrders(selectedDate);
  const count = rows.length;
  const qty = rows.reduce((a, o) => a + Math.max(0, Number(o.qty) || 0), 0);
  const shipped = rows.reduce((a, o) => a + effShipped(o), 0);
  const pending = rows.filter(isPending).length;
  const partial = rows.filter((o) => statusOf(o) === 'partial').length;
  const done = rows.filter(isDone).length;
  const partners = new Set(rows.map((o) => partnerNameOf(o))).size;
  const rate = qty > 0 ? Math.round((shipped / qty) * 100) : 0;

  const cards = [
    {
      k: '📋 주문 건수', v: `${fmtNum(count)}<small>건</small>`,
      s: `배송완료 ${fmtNum(done)}건 · 미완료 ${fmtNum(pending)}건`, cls: ''
    },
    {
      k: '🧾 총 주문수량', v: fmtNum(qty), s: `거래처 ${fmtNum(partners)}곳`, cls: ''
    },
    {
      k: '🚚 총 배송수량', v: fmtNum(shipped),
      s: `배송률 ${rate}%`,
      cls: rate >= 100 && qty > 0 ? 'is-good' : '',
      bar: qty > 0 ? Math.min(100, Math.round((shipped / qty) * 100)) : 0
    },
    {
      k: '⏳ 미배송', v: `${fmtNum(pending)}<small>건</small>`,
      s: !count ? '등록된 주문 없음'
        : pending === 0 ? '모두 배송완료'
        : partial ? `그중 부분배송 ${fmtNum(partial)}건` : '아직 출고 전',
      cls: pending > 0 ? 'is-warn' : ''
    }
  ];

  $('#stats').innerHTML = cards.map((c) => `
    <div class="stat ${c.cls}">
      <p class="k">${c.k}</p>
      <p class="v">${c.v}</p>
      <p class="s">${esc(c.s)}</p>
      ${c.bar !== undefined ? `<div class="bar"><i style="width:${c.bar}%"></i></div>` : ''}
    </div>`).join('');
}

function renderCarry() {
  const bar = $('#carryBar');
  const prev = state.orders.filter((o) => o.date < selectedDate && isPending(o));
  if (!prev.length) { bar.hidden = true; return; }
  const dates = new Set(prev.map((o) => o.date)).size;
  bar.hidden = false;
  bar.innerHTML = `
    <span>🔁 이전 날짜 미배송 <strong>${fmtNum(prev.length)}건</strong>이 남아 있어요${dates > 1 ? ` (${dates}일치)` : ''}</span>
    <button type="button" id="carryViewBtn">${view === 'carry' ? '← 목록으로' : '보기'}</button>`;
}

function renderView() {
  const body = $('#viewBody');
  if (view === 'list') body.innerHTML = renderList();
  else if (view === 'partner') body.innerHTML = renderAggregate('partner');
  else if (view === 'item') body.innerHTML = renderAggregate('item');
  else body.innerHTML = renderCarryList();
}

function emptyBlock(icon, title, sub, btn) {
  return `<div class="empty"><span class="big">${icon}</span><p><strong>${esc(title)}</strong></p>
    ${sub ? `<p>${esc(sub)}</p>` : ''}
    ${btn ? `<button type="button" class="primary-btn" id="emptyAction">${esc(btn)}</button>` : ''}</div>`;
}

function renderList() {
  let rows = dayOrders(selectedDate);
  const total = rows.length;
  if (query) {
    const q = norm(query);
    rows = rows.filter((o) => norm(partnerNameOf(o)).includes(q)
      || norm(itemNameOf(o)).includes(q) || norm(o.memo).includes(q));
  }
  if (onlyPending) rows = rows.filter(isPending);
  rows = sortRows(rows);

  if (!state.partners.length && !state.items.length) {
    return emptyBlock('🚚', '먼저 거래처와 품목을 등록해 주세요',
      '한 번만 등록해 두면 다음부터는 버튼으로 빠르게 입력할 수 있어요.', '⚙️ 거래처·품목 등록');
  }
  if (!total) {
    return emptyBlock('📭', '이 날짜에 등록된 납품이 없어요',
      '왼쪽 입력칸에서 거래처·품목·수량을 골라 추가해 보세요.', null);
  }
  if (!rows.length) {
    return emptyBlock('🔍', onlyPending ? '미완료 납품이 없어요 (모두 배송완료)' : '검색 결과가 없어요',
      onlyPending ? '이 날짜는 전부 배송완료 상태예요.' : '다른 검색어로 찾아보세요.', null);
  }
  return rows.map((o) => orderRowHtml(o)).join('')
    + `<p class="agg-note">표시 ${fmtNum(rows.length)}건 / 전체 ${fmtNum(total)}건 · 수량 칸을 직접 고치거나 − ＋ 로 출고 수량을 조절할 수 있어요.</p>`;
}

function orderRowHtml(o, opts = {}) {
  const st = statusOf(o);
  const unit = itemUnitOf(o);
  const remain = Math.max(0, round3(o.qty - effShipped(o)));
  const remainBit = st === 'partial' ? ` · 남은 ${fmtNum(remain)}${unit ? ' ' + esc(unit) : ''}` : '';
  const dateBit = opts.showDate
    ? `<p class="order-meta">📅 ${esc(o.date)} (${WD[dateObj(o.date).getDay()]})</p>` : '';
  return `
  <article class="order ${st === 'done' ? 'is-done' : ''} ${o.id === editingId ? 'is-editing' : ''}" data-id="${esc(o.id)}">
    <div class="order-info">
      <div class="order-top">
        <span class="order-partner">${esc(partnerNameOf(o))}</span>
        <span class="badge ${st}">${STATUS_LABEL[st]}</span>
      </div>
      <div class="order-item"><b>${esc(itemNameOf(o))}</b> · 주문 ${fmtNum(o.qty)}${unit ? ' ' + esc(unit) : ''}${remainBit}</div>
      ${o.memo ? `<p class="order-memo">💬 ${esc(o.memo)}</p>` : ''}
      ${dateBit}
    </div>
    <div class="order-actions">
      <div class="stepper">
        <button class="step-btn" type="button" data-act="dec" aria-label="출고 수량 1 줄이기">−</button>
        <input type="number" step="any" min="0" value="${esc(fmtInput(effShipped(o)))}" data-act="ship" aria-label="출고 수량">
        <span class="of">/ ${fmtNum(o.qty)}${unit ? ' ' + esc(unit) : ''}</span>
        <button class="step-btn" type="button" data-act="inc" aria-label="출고 수량 1 늘리기">＋</button>
      </div>
      <button class="mini-btn ${st === 'done' ? 'undo' : 'primary'}" type="button" data-act="full">${st === 'done' ? '↩️ 되돌리기' : '✅ 배송완료'}</button>
      ${opts.carry ? '<button class="mini-btn" type="button" data-act="move">↪ 이 날짜로</button>' : ''}
      <button class="mini-btn" type="button" data-act="edit">수정</button>
      <button class="mini-btn danger" type="button" data-act="del">삭제</button>
    </div>
  </article>`;
}

function renderAggregate(kind) {
  const rows = dayOrders(selectedDate);
  if (!rows.length) {
    return emptyBlock('📊', '집계할 납품이 없어요', '이 날짜에 납품을 등록하면 거래처별·품목별로 모아 보여 드려요.', null);
  }
  const map = new Map();
  rows.forEach((o) => {
    const name = kind === 'partner' ? partnerNameOf(o) : itemNameOf(o);
    const unit = kind === 'item' ? itemUnitOf(o) : '';
    const key = name + '|' + unit;
    if (!map.has(key)) map.set(key, { name, unit, count: 0, qty: 0, shipped: 0, pending: 0 });
    const g = map.get(key);
    g.count += 1;
    g.qty += Math.max(0, Number(o.qty) || 0);
    g.shipped += effShipped(o);
    if (isPending(o)) g.pending += 1;
  });
  const list = [...map.values()].sort((a, b) => b.qty - a.qty);
  const tQty = list.reduce((a, g) => a + g.qty, 0);
  const tShip = list.reduce((a, g) => a + g.shipped, 0);
  const tCount = list.reduce((a, g) => a + g.count, 0);
  const tPend = list.reduce((a, g) => a + g.pending, 0);

  const head = kind === 'partner'
    ? '<tr><th>거래처</th><th>건수</th><th>주문수량</th><th>배송수량</th><th>미완료</th></tr>'
    : '<tr><th>품목</th><th>단위</th><th>건수</th><th>주문수량</th><th>배송수량</th><th>미완료</th></tr>';

  const bodyRows = list.map((g) => {
    const pendCell = g.pending
      ? `<td class="num pending-cell">${fmtNum(g.pending)}</td>`
      : '<td class="num zero">0</td>';
    if (kind === 'partner') {
      return `<tr><td class="name">${esc(g.name)}</td><td class="num">${fmtNum(g.count)}</td>
        <td class="num">${fmtNum(g.qty)}</td><td class="num">${fmtNum(g.shipped)}</td>${pendCell}</tr>`;
    }
    return `<tr><td class="name">${esc(g.name)}</td><td>${esc(g.unit || '-')}</td><td class="num">${fmtNum(g.count)}</td>
      <td class="num">${fmtNum(g.qty)}</td><td class="num">${fmtNum(g.shipped)}</td>${pendCell}</tr>`;
  }).join('');

  const foot = kind === 'partner'
    ? `<tr><td>합계</td><td class="num">${fmtNum(tCount)}</td><td class="num">${fmtNum(tQty)}</td>
       <td class="num">${fmtNum(tShip)}</td><td class="num">${fmtNum(tPend)}</td></tr>`
    : `<tr><td>합계</td><td></td><td class="num">${fmtNum(tCount)}</td><td class="num">${fmtNum(tQty)}</td>
       <td class="num">${fmtNum(tShip)}</td><td class="num">${fmtNum(tPend)}</td></tr>`;

  return `<div class="agg-wrap"><table class="agg-table"><thead>${head}</thead><tbody>${bodyRows}</tbody><tfoot>${foot}</tfoot></table></div>
    <p class="agg-note">${kind === 'partner' ? '거래처' : '품목'}별 · ${esc(longDate(selectedDate))} 기준 · 수량이 많은 순</p>`;
}

function renderCarryList() {
  const rows = state.orders.filter((o) => o.date < selectedDate && isPending(o))
    .sort((a, b) => a.date.localeCompare(b.date) || partnerNameOf(a).localeCompare(partnerNameOf(b), 'ko'));
  if (!rows.length) return emptyBlock('✅', '밀린 미배송이 없어요', '이 날짜 이전 기록은 모두 배송완료 상태예요.', null);
  let html = '';
  let lastDate = '';
  rows.forEach((o) => {
    if (o.date !== lastDate) {
      lastDate = o.date;
      html += `<span class="group-date">📅 ${esc(o.date)} (${WD[dateObj(o.date).getDay()]})</span>`;
    }
    html += orderRowHtml(o, { carry: true, showDate: false });
  });
  return html + `<p class="agg-note">이전 날짜의 미배송·부분배송만 모았어요. '↪ 이 날짜로'를 누르면 선택한 날짜로 옮겨요.</p>`;
}

function renderChips() {
  const since = addDays(todayStr(), -60);
  const countOf = (kind, id) => state.orders.filter((o) => o.date >= since
    && (kind === 'partner' ? o.partnerId === id : o.itemId === id)).length;

  const pSel = $('#partnerSelect').value;
  const partners = state.partners.slice()
    .sort((a, b) => countOf('partner', b.id) - countOf('partner', a.id) || a.name.localeCompare(b.name, 'ko'))
    .slice(0, 8);
  $('#partnerChips').innerHTML = partners.map((p) => `
    <button type="button" class="chip ${p.id === pSel ? 'is-active' : ''}" data-partner="${esc(p.id)}">${esc(p.name)}</button>`).join('');

  const iSel = $('#itemSelect').value;
  const items = state.items.slice()
    .sort((a, b) => countOf('item', b.id) - countOf('item', a.id) || a.name.localeCompare(b.name, 'ko'))
    .slice(0, 8);
  $('#itemChips').innerHTML = items.map((i) => `
    <button type="button" class="chip ${i.id === iSel ? 'is-active' : ''}" data-item="${esc(i.id)}">${esc(i.name)}</button>`).join('');
}

function renderForm() {
  const pSel = $('#partnerSelect');
  const iSel = $('#itemSelect');
  const pPrev = pSel.value;
  const iPrev = iSel.value;
  pSel.innerHTML = '<option value="">거래처 선택</option>'
    + state.partners.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  iSel.innerHTML = '<option value="">품목 선택</option>'
    + state.items.map((i) => `<option value="${esc(i.id)}">${esc(i.name)}${i.unit ? ' (' + esc(i.unit) + ')' : ''}</option>`).join('');
  if (pPrev && state.partners.some((p) => p.id === pPrev)) pSel.value = pPrev;
  if (iPrev && state.items.some((i) => i.id === iPrev)) iSel.value = iPrev;

  $('#setupHint').hidden = !(state.partners.length === 0 || state.items.length === 0);
  renderChips();
  syncFormUnits();
}

function renderAll() {
  renderDate();
  renderStats();
  renderCarry();
  renderForm();
  renderView();
  renderCloudButton();
  renderCloudPanel();
  renderManage();
}

/* ====== 6. 입력 폼 ====== */
function syncFormUnits() {
  const it = state.items.find((i) => i.id === $('#itemSelect').value);
  const unit = it && it.unit ? it.unit : '—';
  $('#orderUnitLine').textContent = '단위: ' + unit;
  $('#shipUnitLine').textContent = '단위: ' + unit;
  const hint = $('#priceHint');
  if (it && it.price !== null && it.price !== undefined && Number(it.price) > 0) {
    const qty = Number($('#qtyOrdered').value) || 0;
    hint.hidden = false;
    hint.textContent = `단가 ${fmtWon(it.price)} · 예상 ${fmtWon(Number(it.price) * qty)}`;
  } else {
    hint.hidden = true;
  }
  syncStatusSeg();
}

function syncStatusSeg() {
  const qty = Number($('#qtyOrdered').value) || 0;
  const s = Number($('#qtyShipped').value) || 0;
  const st = (() => {
    if (qty <= 0) return 'none';
    if (s <= EPS) return 'none';
    if (s >= qty - EPS) return 'done';
    return 'partial';
  })();
  $$('#statusSeg button').forEach((b) => b.classList.toggle('is-active', b.dataset.status === st));
}

function clampShipToQty() {
  const qty = Number($('#qtyOrdered').value) || 0;
  const sIn = $('#qtyShipped');
  let s = Number(sIn.value) || 0;
  if (s > qty) sIn.value = fmtInput(qty);
}

function resetForm(opts = {}) {
  const keep = opts.keep !== false;
  if (!keep) {
    $('#partnerSelect').value = '';
    $('#itemSelect').value = '';
  }
  $('#qtyOrdered').value = '1';
  $('#qtyShipped').value = '0';
  $('#memoInput').value = '';
  editingId = null;
  $('#editBanner').hidden = true;
  $('#submitBtn').textContent = '추가하기';
  $('#formTitle').textContent = '➕ 납품 등록';
  syncFormUnits();
}

function loadForm(id) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) return;
  editingId = id;
  $('#partnerSelect').value = o.partnerId;
  if (!$('#partnerSelect').value && o.partnerName) {
    // 삭제된 거래처: 목록에 없으므로 안내만
    toast('삭제된 거래처예요. 다시 골라 주세요.', 'warn');
  }
  $('#itemSelect').value = o.itemId;
  $('#qtyOrdered').value = fmtInput(o.qty);
  $('#qtyShipped').value = fmtInput(effShipped(o));
  $('#memoInput').value = o.memo || '';
  $('#editBanner').hidden = false;
  $('#editBanner').firstChild.textContent = `✏️ ${o.date} 기록 수정 중 `;
  $('#submitBtn').textContent = '변경 저장';
  $('#formTitle').textContent = '✏️ 납품 수정';
  expandForm(true);
  syncFormUnits();
  renderView();
  $('#entryCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function expandForm(open) {
  const form = $('#entryForm');
  const btn = $('#formToggle');
  if (open) { form.hidden = false; btn.textContent = '접기'; btn.setAttribute('aria-expanded', 'true'); }
  else { form.hidden = true; btn.textContent = '펼치기'; btn.setAttribute('aria-expanded', 'false'); }
}

/* ====== 7. 목록 조작 ====== */
function setShipped(id, value) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) return;
  o.shipped = clamp(round3(value), 0, Math.max(0, o.qty));
  o.updatedAt = new Date().toISOString();
  saveState();
  renderAll();
}

function bindListActions() {
  const body = $('#viewBody');

  body.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const row = btn.closest('[data-id]');
    if (!row) return;
    const id = row.dataset.id;
    const act = btn.dataset.act;
    const o = state.orders.find((x) => x.id === id);
    if (!o) return;

    if (act === 'dec') setShipped(id, effShipped(o) - 1);
    else if (act === 'inc') setShipped(id, effShipped(o) + 1);
    else if (act === 'full') setShipped(id, isDone(o) ? 0 : o.qty);
    else if (act === 'edit') loadForm(id);
    else if (act === 'move') {
      o.date = selectedDate;
      o.updatedAt = new Date().toISOString();
      saveState();
      renderAll();
      toast('이 날짜로 옮겼어요', 'ok');
    } else if (act === 'del') {
      const answer = await askChoice({
        title: '이 납품을 삭제할까요?',
        message: `${partnerNameOf(o)} · ${itemNameOf(o)} · ${fmtNum(o.qty)}${itemUnitOf(o) ? ' ' + itemUnitOf(o) : ''}\n삭제하면 되돌릴 수 없어요.`,
        actions: [{ label: '삭제', value: 'ok', style: 'danger' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      state.orders = state.orders.filter((x) => x.id !== id);
      if (editingId === id) resetForm();
      saveState();
      renderAll();
      toast('삭제했어요');
    }
  });

  body.addEventListener('change', (e) => {
    const input = e.target.closest('input[data-act="ship"]');
    if (!input) return;
    const row = input.closest('[data-id]');
    if (!row) return;
    setShipped(row.dataset.id, Number(input.value) || 0);
  });

  body.addEventListener('click', (e) => {
    if (e.target.id === 'emptyAction') { openManage(); }
  });
}

/* ====== 8. 관리 모달 ====== */
function openManage(section) {
  $('#manageModal').hidden = false;
  renderManage();
  if (section === 'cloud') {
    setTimeout(() => {
      const el = $('#cloudPanel');
      if (el) el.scrollIntoView({ block: 'center' });
    }, 30);
  }
  if (section !== 'cloud') {
    setTimeout(() => { const el = $('#partnerName'); if (el) el.focus(); }, 30);
  }
}
function closeManage() { $('#manageModal').hidden = true; manageEdit = null; }

function renderManage() {
  if ($('#manageModal').hidden) return;
  $('#partnerCount').textContent = state.partners.length;
  $('#itemCount').textContent = state.items.length;
  renderPartnerList();
  renderItemList();
  renderCloudPanel();
}

function renderPartnerList() {
  const box = $('#partnerList');
  if (!state.partners.length) { box.innerHTML = '<li class="empty-line">아직 등록된 거래처가 없어요.</li>'; return; }
  const list = state.partners.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  box.innerHTML = list.map((p) => {
    const editing = manageEdit && manageEdit.type === 'partner' && manageEdit.id === p.id;
    if (editing) {
      return `<li class="manage-row editing" data-id="${esc(p.id)}">
        <div class="mrow-main">
          <input class="e-name" type="text" maxlength="30" value="${esc(p.name)}" aria-label="거래처 이름">
          <input class="e-memo" type="text" maxlength="60" value="${esc(p.memo)}" placeholder="메모" aria-label="거래처 메모">
        </div>
        <div class="mrow-actions">
          <button type="button" data-mact="save-partner">저장</button>
          <button type="button" data-mact="cancel">취소</button>
        </div>
      </li>`;
    }
    return `<li class="manage-row" data-id="${esc(p.id)}">
      <div class="mrow-main"><strong>${esc(p.name)}</strong>${p.memo ? `<span class="mrow-memo">${esc(p.memo)}</span>` : ''}</div>
      <div class="mrow-actions">
        <button type="button" data-mact="edit">수정</button>
        <button type="button" class="del" data-mact="del-partner">삭제</button>
      </div>
    </li>`;
  }).join('');
}

function renderItemList() {
  const box = $('#itemList');
  if (!state.items.length) { box.innerHTML = '<li class="empty-line">아직 등록된 품목이 없어요.</li>'; return; }
  const list = state.items.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  box.innerHTML = list.map((i) => {
    const editing = manageEdit && manageEdit.type === 'item' && manageEdit.id === i.id;
    if (editing) {
      return `<li class="manage-row editing" data-id="${esc(i.id)}">
        <div class="mrow-main">
          <input class="e-name" type="text" maxlength="30" value="${esc(i.name)}" placeholder="품목 이름" aria-label="품목 이름">
          <input class="e-unit" type="text" maxlength="8" value="${esc(i.unit)}" placeholder="단위" aria-label="품목 단위">
          <input class="e-price" type="number" min="0" step="10" value="${i.price === null ? '' : esc(i.price)}" placeholder="단가" aria-label="품목 단가">
        </div>
        <div class="mrow-actions">
          <button type="button" data-mact="save-item">저장</button>
          <button type="button" data-mact="cancel">취소</button>
        </div>
      </li>`;
    }
    const used = state.orders.filter((o) => o.itemId === i.id).length;
    return `<li class="manage-row" data-id="${esc(i.id)}">
      <div class="mrow-main"><strong>${esc(i.name)}</strong>
        <span class="mrow-memo">${esc(i.unit || '개')}${i.price ? ' · ' + esc(fmtWon(i.price)) : ''}${used ? ' · ' + fmtNum(used) + '건 사용' : ''}</span>
      </div>
      <div class="mrow-actions">
        <button type="button" data-mact="edit">수정</button>
        <button type="button" class="del" data-mact="del-item">삭제</button>
      </div>
    </li>`;
  }).join('');
}

function bindManage() {
  $('#manageBtn').addEventListener('click', () => openManage());
  $('#closeManage').addEventListener('click', closeManage);
  $('#openSetup').addEventListener('click', () => openManage());
  $('#manageModal').addEventListener('click', (e) => { if (e.target === $('#manageModal')) closeManage(); });

  $('#partnerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#partnerName').value.trim();
    if (!name) { toast('거래처 이름을 입력해 주세요', 'warn'); return; }
    if (state.partners.some((p) => norm(p.name) === norm(name))) {
      toast('이미 등록된 거래처예요', 'warn'); return;
    }
    state.partners.push({ id: uid(), name, memo: $('#partnerMemo').value.trim(), createdAt: new Date().toISOString() });
    saveState();
    $('#partnerName').value = '';
    $('#partnerMemo').value = '';
    renderAll();
    $('#partnerName').focus();
    toast('거래처를 추가했어요', 'ok');
  });

  $('#itemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#itemName').value.trim();
    if (!name) { toast('품목 이름을 입력해 주세요', 'warn'); return; }
    if (state.items.some((i) => norm(i.name) === norm(name))) {
      toast('이미 등록된 품목이에요', 'warn'); return;
    }
    const priceRaw = $('#itemPrice').value;
    state.items.push({
      id: uid(), name,
      unit: $('#itemUnit').value.trim() || '개',
      price: priceRaw === '' ? null : Number(priceRaw),
      createdAt: new Date().toISOString()
    });
    saveState();
    $('#itemName').value = '';
    $('#itemUnit').value = '개';
    $('#itemPrice').value = '';
    renderAll();
    $('#itemName').focus();
    toast('품목을 추가했어요', 'ok');
  });

  $('#partnerList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-mact]');
    if (!btn) return;
    const li = btn.closest('[data-id]');
    const id = li && li.dataset.id;
    const act = btn.dataset.mact;
    const p = state.partners.find((x) => x.id === id);
    if (!p) return;

    if (act === 'edit') { manageEdit = { type: 'partner', id }; renderPartnerList(); setTimeout(() => { const el = $('.manage-row.editing .e-name'); if (el) el.focus(); }, 20); }
    else if (act === 'cancel') { manageEdit = null; renderPartnerList(); }
    else if (act === 'save-partner') {
      const name = $('.e-name', li).value.trim();
      if (!name) { toast('이름을 입력해 주세요', 'warn'); return; }
      if (state.partners.some((x) => x.id !== id && norm(x.name) === norm(name))) { toast('같은 이름의 거래처가 있어요', 'warn'); return; }
      p.name = name;
      p.memo = $('.e-memo', li).value.trim();
      manageEdit = null;
      saveState();
      renderAll();
      toast('거래처를 수정했어요', 'ok');
    } else if (act === 'del-partner') {
      const used = state.orders.filter((o) => o.partnerId === id).length;
      const answer = await askChoice({
        title: '거래처를 삭제할까요?',
        message: `"${p.name}"${used ? `\n이 거래처로 저장된 납품 ${used}건은 목록에 이름만 남고 그대로 보존됩니다.` : ''}`,
        actions: [{ label: '삭제', value: 'ok', style: 'danger' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      state.partners = state.partners.filter((x) => x.id !== id);
      manageEdit = null;
      saveState();
      renderAll();
      toast('거래처를 삭제했어요');
    }
  });

  $('#itemList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-mact]');
    if (!btn) return;
    const li = btn.closest('[data-id]');
    const id = li && li.dataset.id;
    const act = btn.dataset.mact;
    const it = state.items.find((x) => x.id === id);
    if (!it) return;

    if (act === 'edit') { manageEdit = { type: 'item', id }; renderItemList(); setTimeout(() => { const el = $('.manage-row.editing .e-name'); if (el) el.focus(); }, 20); }
    else if (act === 'cancel') { manageEdit = null; renderItemList(); }
    else if (act === 'save-item') {
      const name = $('.e-name', li).value.trim();
      if (!name) { toast('품목 이름을 입력해 주세요', 'warn'); return; }
      if (state.items.some((x) => x.id !== id && norm(x.name) === norm(name))) { toast('같은 이름의 품목이 있어요', 'warn'); return; }
      const priceRaw = $('.e-price', li).value;
      it.name = name;
      it.unit = $('.e-unit', li).value.trim() || '개';
      it.price = priceRaw === '' ? null : Number(priceRaw);
      manageEdit = null;
      saveState();
      renderAll();
      toast('품목을 수정했어요', 'ok');
    } else if (act === 'del-item') {
      const used = state.orders.filter((o) => o.itemId === id).length;
      const answer = await askChoice({
        title: '품목을 삭제할까요?',
        message: `"${it.name}"${used ? `\n이 품목으로 저장된 납품 ${used}건은 목록에 이름만 남고 그대로 보존됩니다.` : ''}`,
        actions: [{ label: '삭제', value: 'ok', style: 'danger' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      state.items = state.items.filter((x) => x.id !== id);
      manageEdit = null;
      saveState();
      renderAll();
      toast('품목을 삭제했어요');
    }
  });
}

/* ====== 9. 내보내기 · 복원 ====== */
function download(filename, text, mime) {
  const blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

const csvCell = (v) => {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

function toCsv(rows) {
  const head = ['날짜', '거래처', '품목', '단위', '주문수량', '출고수량', '상태', '메모'];
  const lines = [head.join(',')];
  rows.forEach((o) => {
    lines.push([
      o.date, partnerNameOf(o), itemNameOf(o), itemUnitOf(o),
      fmtInput(o.qty), fmtInput(effShipped(o)), STATUS_LABEL[statusOf(o)], o.memo || ''
    ].map(csvCell).join(','));
  });
  return '\ufeff' + lines.join('\r\n');
}

function bindExport() {
  $('#exportJson').addEventListener('click', () => {
    const payload = { app: 'delivery-mgmt', version: 1, exportedAt: new Date().toISOString(), state };
    download(`납품관리-백업-${todayStr()}.json`, JSON.stringify(payload, null, 2), 'application/json');
    toast('JSON 백업 파일을 내려받았어요', 'ok');
  });

  $('#exportCsvAll').addEventListener('click', () => {
    if (!state.orders.length) { toast('내보낼 기록이 없어요', 'warn'); return; }
    const rows = state.orders.slice().sort((a, b) => a.date.localeCompare(b.date));
    download(`납품관리-전체-${todayStr()}.csv`, toCsv(rows), 'text/csv');
    toast('전체 CSV를 내려받았어요', 'ok');
  });

  $('#exportCsvDay').addEventListener('click', () => {
    const rows = sortRows(dayOrders(selectedDate));
    if (!rows.length) { toast('이 날짜에 기록이 없어요', 'warn'); return; }
    download(`납품-${selectedDate}.csv`, toCsv(rows), 'text/csv');
    toast('이 날짜 CSV를 내려받았어요', 'ok');
  });

  $('#importBtn').addEventListener('click', () => $('#importFile').click());

  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let incoming = null;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const raw = data && data.state ? data.state : data;
      if (!raw || !Array.isArray(raw.partners) || !Array.isArray(raw.items) || !Array.isArray(raw.orders)) {
        throw new Error('shape');
      }
      incoming = normalize(raw);
    } catch (err) {
      toast('백업 파일을 읽지 못했어요 (JSON 형식 확인)', 'warn');
      return;
    }
    const answer = await askChoice({
      title: '⬆️ 백업 복원',
      message: `거래처 ${incoming.partners.length} · 품목 ${incoming.items.length} · 납품 ${incoming.orders.length}건\n현재 기록과 합칠까요, 아니면 백업 내용으로 바꿀까요?`,
      actions: [
        { label: '합치기', value: 'merge', style: 'primary' },
        { label: '덮어쓰기', value: 'replace', style: 'danger' },
        { label: '취소', value: null }
      ]
    });
    if (!answer) return;
    backupLocal();
    if (answer === 'replace') {
      state = incoming;
    } else {
      state = mergeStates(state, incoming);
    }
    saveState();
    editingId = null;
    resetForm();
    renderAll();
    toast(answer === 'replace' ? '백업 내용으로 바꿨어요' : '백업 내용을 합쳤어요', 'ok');
  });

  $('#resetBtn').addEventListener('click', async () => {
    const answer = await askChoice({
      title: '전체 초기화할까요?',
      message: `거래처·품목·납품 기록 ${state.orders.length}건이 모두 지워집니다.\n지우기 전에 JSON 백업을 받아 두는 것을 권해요.`,
      actions: [
        { label: 'JSON 백업 먼저', value: 'backup', style: 'primary' },
        { label: '그래도 초기화', value: 'ok', style: 'danger' },
        { label: '취소', value: null }
      ]
    });
    if (!answer) return;
    if (answer === 'backup') {
      const payload = { app: 'delivery-mgmt', version: 1, exportedAt: new Date().toISOString(), state };
      download(`납품관리-백업-${todayStr()}.json`, JSON.stringify(payload, null, 2), 'application/json');
      toast('백업을 내려받았어요. 초기화는 다시 눌러 주세요.');
      return;
    }
    backupLocal();
    state = emptyState();
    saveState();
    editingId = null;
    resetForm({ keep: false });
    renderAll();
    toast('초기화했어요');
  });
}

function mergeStates(base, inc) {
  const out = normalize(JSON.parse(JSON.stringify(base)));
  const pIndex = new Map(out.partners.map((p) => [norm(p.name), p]));
  const pMap = new Map();
  inc.partners.forEach((p) => {
    const key = norm(p.name);
    if (pIndex.has(key)) pMap.set(p.id, pIndex.get(key).id);
    else { out.partners.push(p); pIndex.set(key, p); pMap.set(p.id, p.id); }
  });
  const iIndex = new Map(out.items.map((i) => [norm(i.name), i]));
  const iMap = new Map();
  inc.items.forEach((i) => {
    const key = norm(i.name);
    if (iIndex.has(key)) iMap.set(i.id, iIndex.get(key).id);
    else { out.items.push(i); iIndex.set(key, i); iMap.set(i.id, i.id); }
  });
  const oIndex = new Map(out.orders.map((o) => [o.id, o]));
  inc.orders.forEach((o) => {
    if (oIndex.has(o.id)) return;
    const copy = { ...o };
    copy.partnerId = pMap.get(o.partnerId) || o.partnerId;
    copy.itemId = iMap.get(o.itemId) || o.itemId;
    out.orders.push(copy);
  });
  out.updatedAt = new Date().toISOString();
  return out;
}

/* ====== 10. 이벤트 연결 ====== */
function bindMain() {
  $('#datePicker').addEventListener('change', (e) => {
    const v = e.target.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    selectedDate = v;
    if (view === 'carry' && !state.orders.some((o) => o.date < selectedDate && isPending(o))) view = 'list';
    renderAll();
  });
  $('#prevDay').addEventListener('click', () => { selectedDate = addDays(selectedDate, -1); renderAll(); });
  $('#nextDay').addEventListener('click', () => { selectedDate = addDays(selectedDate, 1); renderAll(); });
  $('#todayBtn').addEventListener('click', () => { selectedDate = todayStr(); renderAll(); });

  $$('.view-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      view = tab.dataset.view;
      $$('.view-tab').forEach((t) => {
        const on = t.dataset.view === view;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      renderView();
      renderCarry();
    });
  });

  $('#searchInput').addEventListener('input', (e) => {
    query = e.target.value;
    if (view !== 'list') { view = 'list'; $$('.view-tab').forEach((t) => { const on = t.dataset.view === 'list'; t.classList.toggle('is-active', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); }); }
    renderView();
  });
  $('#onlyPending').addEventListener('change', (e) => { onlyPending = e.target.checked; renderView(); });
  $('#printBtn').addEventListener('click', () => { window.print(); });

  $('#carryBar').addEventListener('click', (e) => {
    if (e.target.id !== 'carryViewBtn') return;
    view = view === 'carry' ? 'list' : 'carry';
    $$('.view-tab').forEach((t) => {
      const on = t.dataset.view === view;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    renderView();
    renderCarry();
  });

  $('#formToggle').addEventListener('click', () => {
    expandForm($('#entryForm').hidden);
    $('#formToggle').blur();
  });

  $('#partnerSelect').addEventListener('change', () => { renderChips(); syncFormUnits(); });
  $('#itemSelect').addEventListener('change', () => { renderChips(); syncFormUnits(); });

  $('#partnerChips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-partner]');
    if (!chip) return;
    $('#partnerSelect').value = chip.dataset.partner;
    renderChips();
    syncFormUnits();
    $('#itemSelect').focus();
  });
  $('#itemChips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-item]');
    if (!chip) return;
    $('#itemSelect').value = chip.dataset.item;
    renderChips();
    syncFormUnits();
    $('#qtyOrdered').focus();
  });

  $$('[data-qty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $('#' + btn.dataset.qty);
      let v = (Number(input.value) || 0) + Number(btn.dataset.step);
      if (v < 0) v = 0;
      input.value = fmtInput(v);
      if (btn.dataset.qty === 'qtyOrdered') clampShipToQty();
      syncFormUnits();
    });
  });

  $('#qtyOrdered').addEventListener('input', () => { syncFormUnits(); });
  $('#qtyOrdered').addEventListener('change', () => { clampShipToQty(); syncFormUnits(); });
  $('#qtyShipped').addEventListener('input', syncStatusSeg);
  $('#qtyShipped').addEventListener('change', () => { clampShipToQty(); syncFormUnits(); });

  $('#statusSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-status]');
    if (!btn) return;
    const qty = Number($('#qtyOrdered').value) || 0;
    let s = Number($('#qtyShipped').value) || 0;
    const st = btn.dataset.status;
    if (st === 'none') s = 0;
    else if (st === 'done') s = qty;
    else {
      if (qty < 2) { toast('부분배송은 주문 수량이 2 이상일 때 쓸 수 있어요', 'warn'); return; }
      if (s <= 0 || s >= qty - EPS) s = Math.max(1, Math.floor(qty / 2));
    }
    $('#qtyShipped').value = fmtInput(s);
    syncStatusSeg();
  });

  $('#entryForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const partnerId = $('#partnerSelect').value;
    const itemId = $('#itemSelect').value;
    const qty = round3(Number($('#qtyOrdered').value));
    const shippedIn = round3(Number($('#qtyShipped').value));
    const memo = $('#memoInput').value.trim();

    if (!partnerId) { toast('거래처를 선택해 주세요', 'warn'); $('#partnerSelect').focus(); return; }
    if (!itemId) { toast('품목을 선택해 주세요', 'warn'); $('#itemSelect').focus(); return; }
    if (!(qty > 0)) { toast('주문 수량을 1 이상 입력해 주세요', 'warn'); $('#qtyOrdered').focus(); return; }

    const p = state.partners.find((x) => x.id === partnerId);
    const it = state.items.find((x) => x.id === itemId);
    const shipped = clamp(shippedIn || 0, 0, qty);
    const now = new Date().toISOString();

    if (editingId) {
      const o = state.orders.find((x) => x.id === editingId);
      if (!o) { editingId = null; return; }
      Object.assign(o, {
        partnerId, partnerName: p ? p.name : '', itemId, itemName: it ? it.name : '',
        unit: it ? (it.unit || '') : '', qty, shipped, memo, updatedAt: now
      });
      editingId = null;
      $('#editBanner').hidden = true;
      $('#submitBtn').textContent = '추가하기';
      $('#formTitle').textContent = '➕ 납품 등록';
      saveState();
      $('#qtyOrdered').value = '1';
      $('#qtyShipped').value = '0';
      $('#memoInput').value = '';
      renderAll();
      toast('수정했어요', 'ok');
    } else {
      state.orders.push({
        id: uid(), date: selectedDate,
        partnerId, partnerName: p ? p.name : '', itemId, itemName: it ? it.name : '',
        unit: it ? (it.unit || '') : '', qty, shipped, memo,
        createdAt: now, updatedAt: now
      });
      saveState();
      $('#qtyOrdered').value = '1';
      $('#qtyShipped').value = '0';
      $('#memoInput').value = '';
      renderAll();
      toast('추가했어요', 'ok');
    }
    syncFormUnits();
  });

  $('#cancelEdit').addEventListener('click', () => { resetForm(); renderAll(); });

  $('#quickPartner').addEventListener('click', () => openManage());
  $('#quickItem').addEventListener('click', () => openManage());

  $('#cloudBtn').addEventListener('click', async () => {
    const api = cloudApi();
    if (cloud.user) { openManage('cloud'); return; }
    if (!api) { toast('동기화를 준비하는 중이에요. 잠시 후 다시 눌러 주세요.', 'warn'); return; }
    try { await api.signIn(); }
    catch (err) { toast('로그인을 마치지 못했어요 (' + ((err && err.code) || 'error') + ')', 'warn'); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#confirmModal').hidden) { closeChoice(null); return; }
    if (!$('#manageModal').hidden) closeManage();
  });

  $('#confirmModal').addEventListener('click', (e) => {
    if (e.target === $('#confirmModal')) closeChoice(null);
  });

  window.addEventListener('online', () => { if (cloud.user) pushCloud(); });
}

/* ====== 11. 시작 ====== */
function init() {
  $('#datePicker').max = '2099-12-31';
  $('#datePicker').min = '2000-01-01';
  bindMain();
  bindListActions();
  bindManage();
  bindExport();
  bindCloudPanel();
  // 모바일은 목록이 먼저 보이도록 입력칸을 접어 두고, 가로 화면은 펼쳐 둔다
  expandForm(window.innerWidth >= 720);
  renderAll();

  window.addEventListener('delivery-cloud-ready', wireCloud);
  window.addEventListener('delivery-cloud-failed', () => {
    cloud.error = 'cloud_unavailable';
    renderCloudButton();
    renderCloudPanel();
  });
  window.addEventListener('delivery-cloud-error', (e) => {
    cloud.error = (e && e.detail) || 'sync_error';
    renderCloudButton();
    renderCloudPanel();
  });

  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (window.DeliveryCloud) { clearInterval(timer); wireCloud(); }
    else if (tries > 20) clearInterval(timer);
  }, 500);

  setInterval(() => {
    // 날짜가 바뀌면(자정) '오늘' 표시가 어긋나지 않게
    if (selectedDate === todayStr()) renderDate();
  }, 60000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && cloud.user && cloud.dirty) pushCloud();
  });
  window.addEventListener('beforeunload', () => {
    if (cloud.user && cloud.dirty && !cloud.saving) {
      // 탭을 닫기 직전: best-effort 동기 저장
      try { cloudApi().write(state); } catch (err) { /* 무시 */ }
    }
  });
}

init();
