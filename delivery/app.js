/* =========================================================
   납품 관리 · app.js (v2)
   화면 3개
     1) 📝 일일 입력   — 지점을 고르고 품목 수량만 입력 (수량 중심, 금액 없음)
     2) 💰 금액·내역서 — 지점별 단가로 금액 자동 계산 · 월간 달력 · 월말 납품내역서(인쇄/CSV)
     3) ⚙️ 단가·관리   — 거래처·지점·품목·지점별 단가, 백업, 클라우드 동기화
   - ?mode=simple 이면 1번 화면만 보이는 간편 입력 모드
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
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function fmtNum(n) {
  const v = Number(n) || 0;
  const isInt = Math.abs(v - Math.round(v)) < 1e-9;
  return isInt ? Math.round(v).toLocaleString('ko-KR')
    : v.toLocaleString('ko-KR', { maximumFractionDigits: 3 });
}
const fmtInput = (n) => String(round3(n));
const fmtWon = (n) => (Math.round(Number(n) || 0)).toLocaleString('ko-KR') + '원';
// 달력 칸처럼 좁은 곳에서 쓰는 축약 금액: 2,024,000 → 202만 / 202,400,000 → 2억
const fmtWonShort = (n) => {
  const v = Math.round(Number(n) || 0);
  const trim = (x) => String(Math.round(x * 10) / 10).replace(/\.0$/, '');
  if (v >= 100000000) return trim(v / 100000000) + '억';
  if (v >= 10000) return trim(v / 10000) + '만';
  return v.toLocaleString('ko-KR');
};

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const fmtDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayStr = () => fmtDate(new Date());
const monthOf = (dateStr) => String(dateStr).slice(0, 7);
function dateObj(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}
function addDays(dateStr, n) {
  const d = dateObj(dateStr); d.setDate(d.getDate() + n); return fmtDate(d);
}
function addMonths(month, n) {
  const [y, m] = String(month).split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1, 12, 0, 0);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}
function monthLabel(month) {
  const [y, m] = String(month).split('-').map(Number);
  return `${y}년 ${m}월`;
}
function longDate(dateStr) {
  const d = dateObj(dateStr);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`;
}
function relLabel(dateStr) {
  const t = todayStr();
  if (dateStr === t) return '오늘';
  if (dateStr === addDays(t, -1)) return '어제';
  if (dateStr === addDays(t, 1)) return '내일';
  const diff = Math.round((dateObj(dateStr) - dateObj(t)) / 86400000);
  return diff < 0 ? `${-diff}일 전` : `${diff}일 후`;
}

/* ====== 1. 상태 · 저장 ====== */
const LS_KEY = 'delivery-mgmt-v2';
const LS_V1 = 'delivery-mgmt-v1';
const LS_BACKUP = 'delivery-mgmt-backup';

const SIMPLE = new URLSearchParams(location.search).get('mode') === 'simple';

function emptyState() {
  return {
    version: 2,
    clients: [], branches: [], items: [], prices: [], entries: [],
    org: { name: '', owner: '', bizNo: '', tel: '', addr: '' },
    updatedAt: new Date().toISOString()
  };
}

const str = (v) => (v == null ? '' : String(v));
const numOrNull = (v) => (v === null || v === undefined || v === '') ? null : (Number(v) || 0);

function normalize(s) {
  const out = emptyState();
  if (!s || typeof s !== 'object') return out;

  const legacyPartners = Array.isArray(s.partners) ? s.partners : null;
  const legacyOrders = Array.isArray(s.orders) ? s.orders : null;

  /* 거래처 */
  out.clients = Array.isArray(s.clients)
    ? s.clients.filter((c) => c && c.id && c.name).map((c) => ({
      id: str(c.id), name: str(c.name), memo: str(c.memo), createdAt: str(c.createdAt)
    }))
    : [];
  if (!out.clients.length) {
    out.clients.push({ id: 'client-default', name: '내 거래처', memo: '', createdAt: new Date().toISOString() });
  }

  /* 지점 (구버전 partners 포함) */
  out.branches = Array.isArray(s.branches)
    ? s.branches.filter((b) => b && b.id && b.name).map((b) => ({
      id: str(b.id), clientId: str(b.clientId) || out.clients[0].id,
      name: str(b.name), memo: str(b.memo), createdAt: str(b.createdAt)
    }))
    : [];
  if (legacyPartners) {
    legacyPartners.forEach((p) => {
      if (!p || !p.id || !p.name) return;
      if (out.branches.some((b) => b.id === str(p.id))) return;
      out.branches.push({
        id: str(p.id), clientId: out.clients[0].id,
        name: str(p.name), memo: str(p.memo), createdAt: str(p.createdAt)
      });
    });
  }

  /* 품목 */
  out.items = Array.isArray(s.items)
    ? s.items.filter((i) => i && i.id && i.name).map((i) => ({
      id: str(i.id), name: str(i.name), unit: str(i.unit) || '개',
      price: numOrNull(i.price), memo: str(i.memo), createdAt: str(i.createdAt)
    }))
    : [];

  /* 지점별 단가 */
  out.prices = Array.isArray(s.prices)
    ? s.prices.filter((p) => p && p.branchId && p.itemId).map((p) => ({
      branchId: str(p.branchId), itemId: str(p.itemId), price: Number(p.price) || 0
    }))
    : [];

  /* 납품 기록 (구버전 orders → entries) */
  out.entries = Array.isArray(s.entries)
    ? s.entries.filter((e) => e && e.date && e.branchId && e.itemId && Number(e.qty) > 0).map((e) => ({
      id: str(e.id) || uid(), date: str(e.date).slice(0, 10),
      branchId: str(e.branchId), itemId: str(e.itemId),
      qty: round3(e.qty), memo: str(e.memo), done: !!e.done,
      createdAt: str(e.createdAt), updatedAt: str(e.updatedAt)
    }))
    : [];
  if (legacyOrders) {
    legacyOrders.forEach((o) => {
      if (!o || !o.date) return;
      const partnerId = str(o.partnerId);
      const itemId = str(o.itemId);
      if (!partnerId || !itemId) return;
      const qty = Math.max(0, Number(o.qty) || 0);
      if (!qty) return;
      const shipped = Math.max(0, Number(o.shipped) || 0);
      out.entries.push({
        id: str(o.id) || uid(), date: str(o.date).slice(0, 10),
        branchId: partnerId, itemId, qty,
        memo: str(o.memo), done: shipped >= qty - EPS,
        createdAt: str(o.createdAt), updatedAt: str(o.updatedAt)
      });
    });
  }

  if (s.org && typeof s.org === 'object') {
    out.org = {
      name: str(s.org.name), owner: str(s.org.owner), bizNo: str(s.org.bizNo),
      tel: str(s.org.tel), addr: str(s.org.addr)
    };
  }

  out.updatedAt = s.updatedAt || new Date().toISOString();
  return out;
}

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return normalize(JSON.parse(raw));
    const v1 = localStorage.getItem(LS_V1);
    if (v1) {
      const migrated = normalize(JSON.parse(v1));
      try { localStorage.setItem(LS_KEY, JSON.stringify(migrated)); } catch (err) { /* 무시 */ }
      return migrated;
    }
  } catch (err) {
    console.warn('저장된 기록을 읽지 못했어요', err);
  }
  return emptyState();
}

let state = loadState();
let selectedDate = todayStr();
let moneyMonth = monthOf(selectedDate);
let moneyView = 'calendar';
let activeTab = 'input';

const hasData = (s) => s.branches.length + s.items.length + s.entries.length > 0;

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
const clientById = (id) => state.clients.find((c) => c.id === id) || null;
const branchById = (id) => state.branches.find((b) => b.id === id) || null;
const itemById = (id) => state.items.find((i) => i.id === id) || null;
const branchName = (id) => { const b = branchById(id); return b ? b.name : '(삭제된 지점)'; };
const clientNameOfBranch = (branchId) => {
  const b = branchById(branchId);
  const c = b && clientById(b.clientId);
  return c ? c.name : '';
};
const itemName = (id) => { const i = itemById(id); return i ? i.name : '(삭제된 품목)'; };
const itemUnit = (id) => { const i = itemById(id); return i ? (i.unit || '개') : '개'; };

function priceOf(branchId, itemId) {
  const ov = state.prices.find((p) => p.branchId === branchId && p.itemId === itemId);
  if (ov && ov.price !== null && ov.price !== undefined) return Number(ov.price) || 0;
  const it = itemById(itemId);
  return it && it.price !== null && it.price !== undefined ? (Number(it.price) || 0) : 0;
}
function setPrice(branchId, itemId, price) {
  const idx = state.prices.findIndex((p) => p.branchId === branchId && p.itemId === itemId);
  if (price === null || price === '' || !(Number(price) >= 0)) {
    if (idx >= 0) state.prices.splice(idx, 1);
    return;
  }
  if (idx >= 0) state.prices[idx].price = Number(price);
  else state.prices.push({ branchId, itemId, price: Number(price) });
}

const entriesOn = (date) => state.entries.filter((e) => e.date === date);
const entriesOnDay = (date, branchId) => state.entries.filter((e) => e.date === date && e.branchId === branchId);
const monthEntries = (month) => state.entries.filter((e) => e.date.startsWith(month));
function branchOrder(a, b) {
  const ca = clientNameOfBranch(a), cb = clientNameOfBranch(b);
  if (ca !== cb) return ca.localeCompare(cb, 'ko');
  return branchName(a).localeCompare(branchName(b), 'ko');
}
function itemOrder(a, b) {
  return itemName(a).localeCompare(itemName(b), 'ko');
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

function askChoice({ title, message, actions }) {
  return new Promise((resolve) => {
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
    $('#confirmModal').dataset.resolve = '1';
    choiceResolve = resolve;
  });
}
let choiceResolve = null;
function closeChoice(value) {
  $('#confirmModal').hidden = true;
  const r = choiceResolve;
  choiceResolve = null;
  if (r) r(value);
}

function askText({ title, message, value = '' }) {
  return new Promise((resolve) => {
    $('#promptTitle').textContent = title || '입력';
    $('#promptMessage').textContent = message || '';
    const input = $('#promptInput');
    input.value = value;
    $('#promptModal').hidden = false;
    setTimeout(() => { input.focus(); input.select(); }, 30);
    promptResolve = resolve;
  });
}
let promptResolve = null;
function closePrompt(value) {
  $('#promptModal').hidden = true;
  const r = promptResolve;
  promptResolve = null;
  if (r) r(value);
}

/* ====== 4. 클라우드 동기화 ====== */
const cloud = {
  wired: false, user: null, saving: false, dirty: false,
  lastSync: '', error: '', applying: false, pushTimer: null, startedFor: '', retries: 0
};
const cloudApi = () => window.DeliveryCloud || null;
const linkFlagKey = () => 'delivery-cloud-linked:' + (cloud.user ? cloud.user.uid : 'none');

function wireCloud() {
  const api = cloudApi();
  if (!api || cloud.wired) return;
  cloud.wired = true;
  api.onAuth((user) => {
    cloud.user = user || null;
    if (user) startCloud();
    else {
      if (api.unwatch) api.unwatch();
      cloud.lastSync = ''; cloud.error = ''; cloud.startedFor = '';
    }
    renderCloudButton(); renderCloudPanel();
  });
  if (api.error) cloud.error = api.error;
  renderCloudButton(); renderCloudPanel();
}

function backupLocal() {
  try { localStorage.setItem(LS_BACKUP, JSON.stringify(state)); } catch (err) { /* 무시 */ }
}

function applyRemote(remote, message) {
  cloud.applying = true;
  state = normalize(remote);
  writeLocal();
  renderAll();
  cloud.applying = false;
  cloud.lastSync = state.updatedAt;
  cloud.dirty = false;
  if (message) toast(message, 'ok');
  renderCloudButton(); renderCloudPanel();
}

async function startCloud() {
  const api = cloudApi();
  if (!api || !cloud.user) return;
  const key = linkFlagKey();
  if (cloud.startedFor === key) return;
  cloud.startedFor = key;
  renderCloudButton(); renderCloudPanel();
  try {
    const data = await api.read();
    const remote = data && data.state ? normalize(data.state) : null;
    const localHas = hasData(state);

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
      else if (answer === 'push') await pushCloud();
    } else if (remote.updatedAt && remote.updatedAt > state.updatedAt) {
      applyRemote(remote, '☁️ 다른 기기의 기록을 불러왔어요');
    } else if (state.updatedAt > (remote.updatedAt || '')) {
      await pushCloud();
    }

    if (localHas) { try { localStorage.setItem(key, '1'); } catch (err) { /* 무시 */ } }
    cloud.retries = 0; cloud.error = '';
    if (!cloud.lastSync) cloud.lastSync = state.updatedAt;
    renderCloudButton(); renderCloudPanel();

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
    renderCloudButton(); renderCloudPanel();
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
    cloud.error = ''; cloud.dirty = false;
  } catch (err) {
    cloud.error = (err && err.code) || 'write_error';
  }
  cloud.saving = false;
  renderCloudButton(); renderCloudPanel();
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
  const label = $('.cloud-label', btn), ico = $('.cloud-ico', btn), dot = $('.cloud-dot', btn);
  let cls = 'is-idle', text = '로그인', icon = '🔐';
  if (cloud.user) {
    icon = '☁️'; text = '동기화';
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
      <div class="btn-row"><button class="primary-btn sm" type="button" data-cloud="signin">🔐 Google 로그인</button></div>
      ${api && api.error ? `<p class="hint">연결 오류: ${esc(api.error)}</p>` : ''}`;
    return;
  }
  const name = cloud.user.displayName || 'Google 계정';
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

/* ====== 5. 탭 전환 ====== */
function setTab(tab) {
  if (SIMPLE && tab !== 'input') tab = 'input';
  activeTab = tab;
  $$('.tab').forEach((t) => {
    const on = t.dataset.tab === tab;
    t.classList.toggle('is-active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.tab-panel').forEach((p) => p.classList.toggle('is-active', p.id === 'panel-' + tab));
  if (tab === 'money') renderMoney();
  if (tab === 'settings') renderSettings();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ====== 6. 1번 화면 · 일일 입력 ====== */
function renderDateRow() {
  const picker = $('#datePicker');
  if (picker.value !== selectedDate) picker.value = selectedDate;
  $('#dateLabel').innerHTML = `${esc(longDate(selectedDate))} · <span class="rel">${esc(relLabel(selectedDate))}</span>`;
  $('#todayBtn').hidden = selectedDate === todayStr();

  const dates = new Set(monthEntries(monthOf(selectedDate)).map((e) => e.date));
  $('#monthDoneHint').textContent = dates.size ? `이번 달 ${dates.size}일 입력됨` : '';
}

function renderBranchControls() {
  const sel = $('#branchSelect');
  const prev = sel.value;
  const groups = {};
  state.branches.forEach((b) => {
    const c = clientNameOfBranch(b.id) || '거래처';
    (groups[c] = groups[c] || []).push(b);
  });
  sel.innerHTML = '<option value="">지점 선택</option>'
    + Object.keys(groups).sort((a, b) => a.localeCompare(b, 'ko')).map((c) => {
      const opts = groups[c].sort((x, y) => x.name.localeCompare(y.name, 'ko'))
        .map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
      return `<optgroup label="${esc(c)}">${opts}</optgroup>`;
    }).join('');
  if (prev && state.branches.some((b) => b.id === prev)) sel.value = prev;

  // 최근 사용 순 지점 칩
  const since = addDays(todayStr(), -45);
  const countOf = (id) => state.entries.filter((e) => e.date >= since && e.branchId === id).length;
  const chips = state.branches.slice()
    .sort((a, b) => countOf(b.id) - countOf(a.id) || a.name.localeCompare(b.name, 'ko'))
    .slice(0, 8);
  $('#branchChips').innerHTML = chips.map((b) => `
    <button type="button" class="chip ${b.id === sel.value ? 'is-active' : ''}" data-branch="${esc(b.id)}">${esc(b.name)}</button>`).join('');

  $('#setupHint').hidden = !(state.branches.length === 0 || state.items.length === 0);
}

function renderBulkGrid() {
  const branchId = $('#branchSelect').value;
  const box = $('#bulkGrid');
  if (!state.items.length) {
    box.innerHTML = '<p class="empty-line">등록된 품목이 없어요. ⚙️ 단가·관리에서 품목을 먼저 등록해 주세요.</p>';
    $('#bulkTotalQty').textContent = '0';
    return;
  }
  const items = state.items.slice().sort(itemOrder);
  const day = entriesOnDay(selectedDate, branchId);
  const qtyMap = new Map();
  day.forEach((e) => qtyMap.set(e.itemId, (Number(e.qty) || 0) + (qtyMap.get(e.itemId) || 0)));

  box.innerHTML = items.map((it) => {
    const q = qtyMap.get(it.id) || 0;
    return `<label class="gi-row ${q > 0 ? 'is-filled' : ''}">
      <span class="gi-name">${esc(it.name)}${it.unit && it.unit !== '개' ? `<small>${esc(it.unit)}</small>` : ''}</span>
      <input type="number" min="0" step="1" inputmode="numeric" placeholder="0"
        data-item="${esc(it.id)}" aria-label="${esc(it.name)} 수량" value="${q > 0 ? fmtInput(q) : ''}">
    </label>`;
  }).join('');
  updateBulkTotal();
  // 메모·완료 상태 (그 날짜·지점 공통)
  const anyEntry = day[0];
  $('#dayMemo').value = anyEntry ? (anyEntry.memo || '') : '';
  $('#dayDone').checked = anyEntry ? !!anyEntry.done : false;
}

function updateBulkTotal() {
  let total = 0;
  $$('#bulkGrid input[data-item]').forEach((inp) => {
    const v = Number(inp.value) || 0;
    total += v;
    inp.closest('.gi-row').classList.toggle('is-filled', v > 0);
  });
  $('#bulkTotalQty').textContent = fmtNum(total);
}

function renderDayList() {
  const rows = entriesOn(selectedDate);
  const box = $('#dayList');
  $('#dayListHint').textContent = rows.length
    ? `${new Set(rows.map((r) => r.branchId)).size}개 지점 · ${fmtNum(rows.reduce((a, r) => a + (Number(r.qty) || 0), 0))}개`
    : '';
  if (!rows.length) {
    box.innerHTML = `<div class="empty"><span class="big">📭</span>
      <p><strong>이 날짜에 입력된 수량이 없어요</strong></p>
      <p>위에서 지점을 고르고 품목 수량만 입력해 주세요.</p></div>`;
    return;
  }
  const byBranch = new Map();
  rows.forEach((r) => {
    if (!byBranch.has(r.branchId)) byBranch.set(r.branchId, []);
    byBranch.get(r.branchId).push(r);
  });
  const ids = [...byBranch.keys()].sort(branchOrder);
  box.innerHTML = ids.map((bid) => {
    const list = byBranch.get(bid).sort((a, b) => itemName(a.itemId).localeCompare(itemName(b.itemId), 'ko'));
    const qty = list.reduce((a, r) => a + (Number(r.qty) || 0), 0);
    const done = list.every((r) => r.done);
    const memo = list.find((r) => r.memo) ? list.find((r) => r.memo).memo : '';
    return `<div class="dl-branch" data-branch="${esc(bid)}">
      <div class="dl-head">
        <span class="dl-name">${esc(branchName(bid))}</span>
        <span class="dl-meta">${done ? '✅ 배송완료' : '🚚 미완료'} · ${fmtNum(qty)}개</span>
      </div>
      <div class="dl-items">${list.map((r) => `<span class="dl-item">${esc(itemName(r.itemId))} <b>${fmtNum(r.qty)}</b>${esc(itemUnit(r.itemId) === '개' ? '' : itemUnit(r.itemId))}</span>`).join('')}</div>
      ${memo ? `<p class="dl-memo">💬 ${esc(memo)}</p>` : ''}
      <div class="dl-actions no-print">
        <button class="mini-btn" type="button" data-act="edit" data-branch="${esc(bid)}">✏️ 불러와 고치기</button>
        <button class="mini-btn primary" type="button" data-act="done" data-branch="${esc(bid)}">${done ? '↩️ 완료 취소' : '✅ 배송완료'}</button>
        <button class="mini-btn danger" type="button" data-act="del" data-branch="${esc(bid)}">삭제</button>
      </div>
    </div>`;
  }).join('');
}

function bindDayList() {
  $('#dayList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const bid = btn.dataset.branch;
    const act = btn.dataset.act;
    const list = entriesOnDay(selectedDate, bid);
    if (!list.length) return;

    if (act === 'edit') {
      $('#branchSelect').value = bid;
      renderBranchControls();
      renderBulkGrid();
      $('#entryCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (act === 'done') {
      const done = !list.every((r) => r.done);
      list.forEach((r) => { r.done = done; r.updatedAt = new Date().toISOString(); });
      saveState();
      renderDayList();
      toast(done ? '배송완료로 표시했어요' : '완료를 취소했어요', 'ok');
      return;
    }
    if (act === 'del') {
      const answer = await askChoice({
        title: '이 지점 입력을 지울까요?',
        message: `${branchName(bid)} · ${list.length}개 품목\n${selectedDate} 기록을 지웁니다. 되돌릴 수 없어요.`,
        actions: [{ label: '삭제', value: 'ok', style: 'danger' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      state.entries = state.entries.filter((r) => !(r.date === selectedDate && r.branchId === bid));
      saveState();
      renderInputTab();
      toast('삭제했어요');
    }
  });
}

function saveDayEntry() {
  const branchId = $('#branchSelect').value;
  if (!branchId) { toast('지점을 먼저 골라 주세요', 'warn'); $('#branchSelect').focus(); return; }
  const memo = $('#dayMemo').value.trim().slice(0, 60);
  const done = $('#dayDone').checked;
  const now = new Date().toISOString();

  const wanted = [];
  $$('#bulkGrid input[data-item]').forEach((inp) => {
    const qty = round3(Number(inp.value) || 0);
    if (qty > 0) wanted.push({ itemId: inp.dataset.item, qty });
  });

  const before = state.entries.length;
  state.entries = state.entries.filter((e) => !(e.date === selectedDate && e.branchId === branchId));
  const removed = before - state.entries.length;

  if (!wanted.length) {
    if (removed) { saveState(); renderInputTab(); toast('수량이 없어 이 날 기록을 지웠어요'); }
    else toast('저장할 수량이 없어요', 'warn');
    return;
  }
  wanted.forEach((w) => {
    state.entries.push({
      id: uid(), date: selectedDate, branchId, itemId: w.itemId,
      qty: w.qty, memo, done, createdAt: now, updatedAt: now
    });
  });
  saveState();
  renderInputTab();
  toast(`${branchName(branchId)} · ${fmtNum(wanted.reduce((a, w) => a + w.qty, 0))}개 저장했어요`, 'ok');
}

function renderInputTab() {
  renderDateRow();
  renderBranchControls();
  renderBulkGrid();
  renderDayList();
}

function bindInput() {
  $('#datePicker').addEventListener('change', (e) => {
    const v = e.target.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    selectedDate = v;
    moneyMonth = monthOf(v);
    renderInputTab();
  });
  $('#prevDay').addEventListener('click', () => { selectedDate = addDays(selectedDate, -1); moneyMonth = monthOf(selectedDate); renderInputTab(); });
  $('#nextDay').addEventListener('click', () => { selectedDate = addDays(selectedDate, 1); moneyMonth = monthOf(selectedDate); renderInputTab(); });
  $('#todayBtn').addEventListener('click', () => { selectedDate = todayStr(); moneyMonth = monthOf(selectedDate); renderInputTab(); });

  $('#branchSelect').addEventListener('change', () => { renderBranchControls(); renderBulkGrid(); });
  $('#branchChips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-branch]');
    if (!chip) return;
    $('#branchSelect').value = chip.dataset.branch;
    renderBranchControls();
    renderBulkGrid();
    const first = $('#bulkGrid input[data-item]');
    if (first) first.focus();
  });

  $('#bulkGrid').addEventListener('input', updateBulkTotal);
  $('#clearGrid').addEventListener('click', () => {
    $$('#bulkGrid input[data-item]').forEach((i) => { i.value = ''; });
    updateBulkTotal();
  });
  $('#saveEntry').addEventListener('click', saveDayEntry);

  $('#entryCard').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input[data-item], #dayMemo')) {
      e.preventDefault();
      saveDayEntry();
    }
  });

  $('#openSetup').addEventListener('click', () => {
    if (SIMPLE) { toast('관리 화면은 전체 보기에서 열 수 있어요'); return; }
    setTab('settings');
  });
  $('#quickBranch').addEventListener('click', async () => {
    if (!SIMPLE) { setTab('settings'); setTimeout(() => $('#branchName').focus(), 60); return; }
    await quickAddBranch();
  });
}

async function quickAddBranch() {
  const name = await askText({ title: '지점 추가', message: '지점(거래처) 이름을 적어 주세요', value: '' });
  if (!name || !name.trim()) return;
  const clientId = state.clients[0] ? state.clients[0].id : (() => {
    const c = { id: uid(), name: '내 거래처', memo: '', createdAt: new Date().toISOString() };
    state.clients.push(c); return c.id;
  })();
  state.branches.push({ id: uid(), clientId, name: name.trim(), memo: '', createdAt: new Date().toISOString() });
  saveState();
  renderInputTab();
  toast('지점을 추가했어요', 'ok');
}

/* ====== 7. 2번 화면 · 금액·내역서 ====== */
function renderMoneySum() {
  const list = monthEntries(moneyMonth);
  const qty = list.reduce((a, e) => a + (Number(e.qty) || 0), 0);
  const amount = list.reduce((a, e) => a + (Number(e.qty) || 0) * priceOf(e.branchId, e.itemId), 0);
  const days = new Set(list.map((e) => e.date)).size;
  const branches = new Set(list.map((e) => e.branchId)).size;
  $('#moneySum').innerHTML = `
    <div class="ms-cell"><p>입력한 날</p><p>${fmtNum(days)}일</p></div>
    <div class="ms-cell"><p>총 수량</p><p>${fmtNum(qty)}개</p></div>
    <div class="ms-cell hl"><p>총 수수료(합계)</p><p>${fmtWon(amount)}</p></div>`;
  $('#calendarTitle').textContent = `📅 ${monthLabel(moneyMonth)} 달력`;
}

function renderCalendar() {
  const [y, m] = moneyMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1, 12, 0, 0);
  const start = new Date(y, m - 1, 1 - first.getDay(), 12, 0, 0);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12, 0, 0);
    cells.push({ date: fmtDate(d), day: d.getDate(), dow: d.getDay(), inMonth: d.getMonth() === m - 1 });
  }
  while (cells.length > 35 && cells.slice(-7).every((c) => !c.inMonth)) cells.splice(-7, 7);

  const byDate = new Map();
  monthEntries(moneyMonth).forEach((e) => {
    if (!byDate.has(e.date)) byDate.set(e.date, new Map());
    const bm = byDate.get(e.date);
    if (!bm.has(e.branchId)) bm.set(e.branchId, { qty: 0, amount: 0 });
    const g = bm.get(e.branchId);
    g.qty += Number(e.qty) || 0;
    g.amount += (Number(e.qty) || 0) * priceOf(e.branchId, e.itemId);
  });

  const today = todayStr();
  $('#calGrid').innerHTML = cells.map((c) => {
    const bm = byDate.get(c.date);
    const groups = bm ? [...bm.entries()].sort((a, b) => b[1].qty - a[1].qty) : [];
    const totalQty = groups.reduce((a, g) => a + g[1].qty, 0);
    const totalAmt = groups.reduce((a, g) => a + g[1].amount, 0);
    const chips = groups.slice(0, 2).map(([bid, g]) =>
      `<span class="cal-b">${esc(branchName(bid))} <em>${fmtNum(g.qty)}</em></span>`).join('');
    const more = groups.length > 2 ? `<span class="cal-b">+${groups.length - 2}곳</span>` : '';
    const cls = ['cal-cell'];
    if (!c.inMonth) cls.push('is-out');
    if (c.dow === 0) cls.push('sun');
    if (c.dow === 6) cls.push('sat');
    if (c.date === today) cls.push('is-today');
    if (groups.length) cls.push('has-data');
    const label = groups.length
      ? `${c.day}일 · ${groups.map(([bid, g]) => `${branchName(bid)} ${fmtNum(g.qty)}개`).join(', ')}` + (totalAmt ? ` · ${fmtWon(totalAmt)}` : '')
      : `${c.day}일`;
    return `<button type="button" class="${cls.join(' ')}" data-date="${c.date}" title="${esc(label)}" aria-label="${esc(label)}" ${c.inMonth ? '' : 'tabindex="-1"'}>
      <span class="cal-d"><b>${c.day}</b>${totalQty ? `<span class="cal-q">${fmtNum(totalQty)}</span>` : ''}</span>
      ${chips}${more}
      ${totalAmt ? `<span class="cal-tot"><span class="full">${fmtWon(totalAmt)}</span><span class="short">${fmtWonShort(totalAmt)}</span></span>` : ''}
    </button>`;
  }).join('');
}

function statementData() {
  const list = monthEntries(moneyMonth);
  const branchIds = [...new Set(list.map((e) => e.branchId))].sort(branchOrder);
  const groups = branchIds.map((bid) => {
    const rows = list.filter((e) => e.branchId === bid);
    const itemIds = [...new Set(rows.map((e) => e.itemId))];
    const items = itemIds.map((iid) => {
      const qty = rows.filter((e) => e.itemId === iid).reduce((a, e) => a + (Number(e.qty) || 0), 0);
      const price = priceOf(bid, iid);
      return { id: iid, name: itemName(iid), unit: itemUnit(iid), qty, price, amount: qty * price };
    }).filter((r) => r.qty > 0).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const memos = [...new Set(rows.map((e) => (e.memo || '').trim()).filter(Boolean))];
    return {
      branchId: bid, name: branchName(bid), client: clientNameOfBranch(bid),
      items, memo: memos.join(' / '),
      qty: items.reduce((a, r) => a + r.qty, 0),
      amount: items.reduce((a, r) => a + r.amount, 0)
    };
  }).filter((g) => g.items.length);
  const total = groups.reduce((a, g) => a + g.amount, 0);
  const supply = Math.round(total / 1.1);
  return { groups, total, supply, vat: total - supply };
}

function renderStatement() {
  const box = $('#statement');
  const { groups, total, supply, vat } = statementData();
  const org = state.org || {};
  const clients = [...new Set(groups.map((g) => g.client).filter(Boolean))];

  if (!groups.length) {
    box.innerHTML = `<div class="empty"><span class="big">📄</span>
      <p><strong>${esc(monthLabel(moneyMonth))} 내역이 없어요</strong></p>
      <p>1번 화면에서 수량을 입력하면 여기에 자동으로 모여요.</p></div>`;
    return;
  }

  const orgLines = [
    org.name ? esc(org.name) : '',
    org.owner ? `대표 ${esc(org.owner)}` : '',
    org.bizNo ? `사업자 ${esc(org.bizNo)}` : '',
    org.tel ? `☎ ${esc(org.tel)}` : '',
    org.addr ? esc(org.addr) : ''
  ].filter(Boolean).join(' · ');

  const rows = groups.map((g) => {
    const head = `<tr class="grp"><td colspan="6" class="g-name"><strong>${esc(g.name)}</strong>
      ${g.client ? `<span class="mrow-memo">(${esc(g.client)})</span>` : ''}</td></tr>`;
    const lines = g.items.map((r) => `<tr>
      <td></td>
      <td>${esc(r.name)}</td>
      <td class="num">${fmtNum(r.qty)}</td>
      <td class="num">${fmtNum(r.price)}</td>
      <td class="num">${fmtNum(r.amount)}</td>
      <td>${esc(g.memo)}</td>
    </tr>`).join('');
    const sub = `<tr class="sub">
      <td colspan="2">${esc(g.name)} 소계</td>
      <td class="num">${fmtNum(g.qty)}</td>
      <td class="num"></td>
      <td class="num">${fmtNum(g.amount)}</td>
      <td></td></tr>`;
    return `<tbody class="grp-body">${head}${lines}${sub}</tbody>`;
  }).join('');

  box.innerHTML = `
    <div class="stmt-title">
      <h3>거래처별 납품내역서</h3>
      <p>${esc(monthLabel(moneyMonth))} · 출력일 ${esc(todayStr())}</p>
    </div>
    <table class="stmt-info">
      <tr><th>공급자</th><td>${orgLines || '—'}</td></tr>
      <tr><th>공급받는자</th><td>${esc(clients.join(' · ') || '—')}</td></tr>
    </table>
    <table class="stmt-table">
      <thead><tr>
        <th style="width:16%">지점</th><th>품목</th><th class="num" style="width:11%">수량</th>
        <th class="num" style="width:14%">단가</th><th class="num" style="width:16%">수수료</th><th style="width:18%">비고</th>
      </tr></thead>
      ${rows}
    </table>
    <div class="stmt-sum">
      <table>
        <tr class="total"><th>총합계액</th><td>${fmtWon(total)}</td></tr>
        <tr><th>공급가액</th><td>${fmtWon(supply)}</td></tr>
        <tr><th>부가세액</th><td>${fmtWon(vat)}</td></tr>
      </table>
    </div>
    <p class="stmt-note">공급가액 = 총합계액 ÷ 1.1 (반올림) · 부가세액 = 총합계액 − 공급가액</p>`;
}

function renderMoney() {
  if ($('#monthPicker').value !== moneyMonth) $('#monthPicker').value = moneyMonth;
  $$('.view-tab').forEach((t) => {
    const on = t.dataset.mview === moneyView;
    t.classList.toggle('is-active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('#calendarCard').hidden = moneyView !== 'calendar';
  $('#statementCard').hidden = moneyView !== 'statement';
  renderMoneySum();
  renderCalendar();
  renderStatement();
}

function bindMoney() {
  $('#monthPicker').addEventListener('change', (e) => {
    if (!/^\d{4}-\d{2}$/.test(e.target.value)) return;
    moneyMonth = e.target.value;
    renderMoney();
  });
  $('#prevMonth').addEventListener('click', () => { moneyMonth = addMonths(moneyMonth, -1); renderMoney(); });
  $('#nextMonth').addEventListener('click', () => { moneyMonth = addMonths(moneyMonth, 1); renderMoney(); });

  $$('.view-tab').forEach((tab) => {
    tab.addEventListener('click', () => { moneyView = tab.dataset.mview; renderMoney(); });
  });

  $('#calGrid').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-date]');
    if (!cell) return;
    selectedDate = cell.dataset.date;
    moneyMonth = monthOf(selectedDate);
    setTab('input');
    renderInputTab();
  });

  $('#printStatement').addEventListener('click', () => {
    moneyView = 'statement';
    renderMoney();
    setTimeout(() => window.print(), 60);
  });
  $('#csvStatement').addEventListener('click', () => exportStatementCsv());
}

/* ====== 8. 3번 화면 · 단가·관리 ====== */
function renderSettings() {
  renderClientList();
  renderBranchList();
  renderItemList();
  renderPricePanel();
  renderOrgFields();
  renderCloudPanel();
}

function renderClientList() {
  const box = $('#clientList');
  if (!state.clients.length) { box.innerHTML = '<li class="empty-line">아직 등록된 거래처가 없어요.</li>'; return; }
  box.innerHTML = state.clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((c) => {
    const used = state.branches.filter((b) => b.clientId === c.id).length;
    return `<li class="manage-row" data-id="${esc(c.id)}">
      <div class="mrow-main"><strong>${esc(c.name)}</strong>
        <span class="mrow-memo">${used ? `지점 ${used}곳` : '지점 없음'}</span></div>
      <div class="mrow-actions">
        <button type="button" data-cact="edit">수정</button>
        <button type="button" class="del" data-cact="del">삭제</button>
      </div></li>`;
  }).join('');
}

function renderBranchList() {
  const box = $('#branchList');
  const sel = $('#branchClient');
  sel.innerHTML = state.clients.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  if (!state.branches.length) { box.innerHTML = '<li class="empty-line">아직 등록된 지점이 없어요.</li>'; return; }
  box.innerHTML = state.branches.slice().sort(branchOrder).map((b) => {
    const used = state.entries.filter((e) => e.branchId === b.id).length;
    const priceCnt = state.prices.filter((p) => p.branchId === b.id).length;
    return `<li class="manage-row" data-id="${esc(b.id)}">
      <div class="mrow-main"><strong>${esc(b.name)}</strong>
        <span class="mrow-memo">${esc(clientNameOfBranch(b.id) || '')}${used ? ` · 기록 ${fmtNum(used)}건` : ''}${priceCnt ? ` · 단가 ${priceCnt}개 지정` : ''}</span></div>
      <div class="mrow-actions">
        <button type="button" data-bact="edit">수정</button>
        <button type="button" class="del" data-bact="del">삭제</button>
      </div></li>`;
  }).join('');
}

function renderItemList() {
  const box = $('#itemList');
  if (!state.items.length) { box.innerHTML = '<li class="empty-line">아직 등록된 품목이 없어요.</li>'; return; }
  box.innerHTML = state.items.slice().sort(itemOrder).map((it) => {
    const editing = manageEdit && manageEdit.type === 'item' && manageEdit.id === it.id;
    if (editing) {
      return `<li class="manage-row editing" data-id="${esc(it.id)}">
        <div class="mrow-main">
          <input class="e-name" type="text" maxlength="30" value="${esc(it.name)}" aria-label="품목 이름">
          <input class="e-unit" type="text" maxlength="6" value="${esc(it.unit)}" aria-label="단위">
          <input class="e-price" type="number" min="0" step="100" value="${it.price === null ? '' : esc(it.price)}" placeholder="기본 단가" aria-label="기본 단가">
        </div>
        <div class="mrow-actions">
          <button type="button" data-iact="save">저장</button>
          <button type="button" data-iact="cancel">취소</button>
        </div></li>`;
    }
    return `<li class="manage-row" data-id="${esc(it.id)}">
      <div class="mrow-main"><strong>${esc(it.name)}</strong>
        <span class="mrow-memo">${esc(it.unit || '개')}${it.price ? ' · ' + esc(fmtWon(it.price)) : ' · 단가 미정'}</span></div>
      <div class="mrow-actions">
        <button type="button" data-iact="edit">수정</button>
        <button type="button" class="del" data-iact="del">삭제</button>
      </div></li>`;
  }).join('');
}

function renderPricePanel() {
  const sel = $('#priceBranch');
  const prev = sel.value;
  sel.innerHTML = state.branches.slice().sort(branchOrder)
    .map((b) => `<option value="${esc(b.id)}">${esc(b.name)}${clientNameOfBranch(b.id) ? ` (${esc(clientNameOfBranch(b.id))})` : ''}</option>`).join('');
  if (prev && state.branches.some((b) => b.id === prev)) sel.value = prev;

  const box = $('#priceGrid');
  const bid = sel.value;
  if (!bid) { box.innerHTML = '<p class="empty-line">지점을 먼저 등록해 주세요.</p>'; return; }
  if (!state.items.length) { box.innerHTML = '<p class="empty-line">품목을 먼저 등록해 주세요.</p>'; return; }
  box.innerHTML = state.items.slice().sort(itemOrder).map((it) => {
    const ov = state.prices.find((p) => p.branchId === bid && p.itemId === it.id);
    const val = ov ? ov.price : '';
    const base = it.price === null ? '기본 단가 없음' : `기본 ${fmtNum(it.price)}원`;
    return `<label class="pg-row">
      <span class="pg-name">${esc(it.name)} <small>${esc(base)}</small></span>
      <input type="number" min="0" step="100" inputmode="numeric" placeholder="${it.price === null ? '0' : esc(it.price)}"
        value="${val === '' ? '' : esc(val)}" data-item="${esc(it.id)}" aria-label="${esc(it.name)} 단가">
    </label>`;
  }).join('');
}

function renderOrgFields() {
  const o = state.org || {};
  $('#orgName').value = o.name || '';
  $('#orgOwner').value = o.owner || '';
  $('#orgBiz').value = o.bizNo || '';
  $('#orgTel').value = o.tel || '';
  $('#orgAddr').value = o.addr || '';
}

let manageEdit = null;

function bindSettings() {
  $('#clientForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#clientName').value.trim();
    if (!name) { toast('거래처 이름을 입력해 주세요', 'warn'); return; }
    if (state.clients.some((c) => norm(c.name) === norm(name))) { toast('이미 있는 거래처예요', 'warn'); return; }
    state.clients.push({ id: uid(), name, memo: '', createdAt: new Date().toISOString() });
    saveState();
    $('#clientName').value = '';
    renderSettings(); renderInputTab();
    toast('거래처를 추가했어요', 'ok');
  });

  $('#clientList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-cact]');
    if (!btn) return;
    const id = btn.closest('[data-id]').dataset.id;
    const c = state.clients.find((x) => x.id === id);
    if (!c) return;
    if (btn.dataset.cact === 'edit') {
      const name = await askText({ title: '거래처 이름 수정', message: '새 이름을 적어 주세요', value: c.name });
      if (!name || !name.trim()) return;
      if (state.clients.some((x) => x.id !== id && norm(x.name) === norm(name))) { toast('같은 이름이 있어요', 'warn'); return; }
      c.name = name.trim(); saveState(); renderSettings(); renderInputTab();
      toast('수정했어요', 'ok');
    } else if (btn.dataset.cact === 'del') {
      const used = state.branches.filter((b) => b.clientId === id).length;
      if (state.clients.length === 1) { toast('거래처는 하나 이상 있어야 해요', 'warn'); return; }
      const answer = await askChoice({
        title: '거래처를 삭제할까요?',
        message: `${c.name}${used ? `\n지점 ${used}곳도 함께 지워집니다.` : ''}\n지점 기록은 남지만 표시가 어색해질 수 있어요.`,
        actions: [{ label: '삭제', value: 'ok', style: 'danger' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      state.clients = state.clients.filter((x) => x.id !== id);
      const moved = state.branches.filter((b) => b.clientId === id).map((b) => b.id);
      state.branches = state.branches.filter((b) => b.clientId !== id);
      state.entries = state.entries.filter((en) => !moved.includes(en.branchId));
      state.prices = state.prices.filter((p) => !moved.includes(p.branchId));
      saveState(); renderSettings(); renderInputTab(); renderMoney();
      toast('삭제했어요');
    }
  });

  $('#branchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#branchName').value.trim();
    const clientId = $('#branchClient').value || (state.clients[0] && state.clients[0].id);
    if (!name) { toast('지점 이름을 입력해 주세요', 'warn'); return; }
    if (!clientId) { toast('거래처를 먼저 등록해 주세요', 'warn'); return; }
    if (state.branches.some((b) => norm(b.name) === norm(name))) { toast('이미 있는 지점이에요', 'warn'); return; }
    state.branches.push({ id: uid(), clientId, name, memo: '', createdAt: new Date().toISOString() });
    saveState();
    $('#branchName').value = '';
    renderSettings(); renderInputTab();
    toast('지점을 추가했어요', 'ok');
  });

  $('#branchList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-bact]');
    if (!btn) return;
    const id = btn.closest('[data-id]').dataset.id;
    const b = state.branches.find((x) => x.id === id);
    if (!b) return;
    if (btn.dataset.bact === 'edit') {
      const name = await askText({ title: '지점 이름 수정', message: '새 이름을 적어 주세요', value: b.name });
      if (!name || !name.trim()) return;
      b.name = name.trim(); saveState(); renderSettings(); renderInputTab(); renderMoney();
      toast('수정했어요', 'ok');
    } else if (btn.dataset.bact === 'del') {
      const used = state.entries.filter((en) => en.branchId === id).length;
      const answer = await askChoice({
        title: '지점을 삭제할까요?',
        message: `${b.name}${used ? `\n이 지점의 납품 기록 ${used}건도 함께 지워집니다.` : ''}`,
        actions: [{ label: '삭제', value: 'ok', style: 'danger' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      state.branches = state.branches.filter((x) => x.id !== id);
      state.entries = state.entries.filter((en) => en.branchId !== id);
      state.prices = state.prices.filter((p) => p.branchId !== id);
      saveState(); renderSettings(); renderInputTab(); renderMoney();
      toast('삭제했어요');
    }
  });

  $('#itemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#itemName').value.trim();
    if (!name) { toast('품목 이름을 입력해 주세요', 'warn'); return; }
    if (state.items.some((i) => norm(i.name) === norm(name))) { toast('이미 있는 품목이에요', 'warn'); return; }
    const priceRaw = $('#itemPrice').value;
    state.items.push({
      id: uid(), name, unit: $('#itemUnit').value.trim() || '개',
      price: priceRaw === '' ? null : Number(priceRaw), memo: '', createdAt: new Date().toISOString()
    });
    saveState();
    $('#itemName').value = ''; $('#itemUnit').value = '개'; $('#itemPrice').value = '';
    renderSettings(); renderInputTab(); renderMoney();
    toast('품목을 추가했어요', 'ok');
  });

  $('#itemList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-iact]');
    if (!btn) return;
    const li = btn.closest('[data-id]');
    const id = li.dataset.id;
    const it = state.items.find((x) => x.id === id);
    if (!it) return;
    if (btn.dataset.iact === 'edit') {
      manageEdit = { type: 'item', id }; renderItemList();
      setTimeout(() => { const el = $('.manage-row.editing .e-name'); if (el) el.focus(); }, 20);
    } else if (btn.dataset.iact === 'cancel') {
      manageEdit = null; renderItemList();
    } else if (btn.dataset.iact === 'save') {
      const name = $('.e-name', li).value.trim();
      if (!name) { toast('품목 이름을 입력해 주세요', 'warn'); return; }
      if (state.items.some((x) => x.id !== id && norm(x.name) === norm(name))) { toast('같은 이름의 품목이 있어요', 'warn'); return; }
      const priceRaw = $('.e-price', li).value;
      it.name = name;
      it.unit = $('.e-unit', li).value.trim() || '개';
      it.price = priceRaw === '' ? null : Number(priceRaw);
      manageEdit = null;
      saveState(); renderSettings(); renderInputTab(); renderMoney();
      toast('수정했어요', 'ok');
    } else if (btn.dataset.iact === 'del') {
      const used = state.entries.filter((en) => en.itemId === id).length;
      const answer = await askChoice({
        title: '품목을 삭제할까요?',
        message: `"${it.name}"${used ? `\n이 품목의 납품 기록 ${used}건도 함께 지워집니다.` : ''}`,
        actions: [{ label: '삭제', value: 'ok', style: 'danger' }, { label: '취소', value: null }]
      });
      if (answer !== 'ok') return;
      state.items = state.items.filter((x) => x.id !== id);
      state.entries = state.entries.filter((en) => en.itemId !== id);
      state.prices = state.prices.filter((p) => p.itemId !== id);
      saveState(); renderSettings(); renderInputTab(); renderMoney();
      toast('삭제했어요');
    }
  });

  $('#priceBranch').addEventListener('change', renderPricePanel);
  $('#priceGrid').addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-item]');
    if (!inp) return;
    const bid = $('#priceBranch').value;
    if (!bid) return;
    const raw = inp.value.trim();
    setPrice(bid, inp.dataset.item, raw === '' ? null : Number(raw));
    saveState();
    renderBranchList();
    renderMoney();
    toast('단가를 저장했어요', 'ok');
  });

  ['orgName', 'orgOwner', 'orgBiz', 'orgTel', 'orgAddr'].forEach((id) => {
    $('#' + id).addEventListener('change', () => {
      state.org = state.org || {};
      state.org.name = $('#orgName').value.trim();
      state.org.owner = $('#orgOwner').value.trim();
      state.org.bizNo = $('#orgBiz').value.trim();
      state.org.tel = $('#orgTel').value.trim();
      state.org.addr = $('#orgAddr').value.trim();
      saveState();
      if (activeTab === 'money' && moneyView === 'statement') renderStatement();
    });
  });

  $('#copySimpleLink').addEventListener('click', async () => {
    const url = location.origin + location.pathname + '?mode=simple';
    try {
      await navigator.clipboard.writeText(url);
      toast('간편 입력 링크를 복사했어요', 'ok');
    } catch (err) {
      await askText({ title: '간편 입력 링크', message: '이 주소를 복사해 쓰세요', value: url });
    }
  });
  $('#openSimple').addEventListener('click', () => { location.href = location.pathname + '?mode=simple'; });
}

/* ====== 9. 내보내기 · 복원 · 인쇄 ====== */
function download(filename, text, mime) {
  const blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}
const csvCell = (v) => {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

function toCsvEntries(rows) {
  const head = ['날짜', '거래처', '지점', '품목', '단위', '수량', '단가', '수수료', '배송', '메모'];
  const lines = [head.join(',')];
  rows.slice().sort((a, b) => a.date.localeCompare(b.date) || branchOrder(a.branchId, b.branchId))
    .forEach((e) => {
      const p = priceOf(e.branchId, e.itemId);
      lines.push([
        e.date, clientNameOfBranch(e.branchId), branchName(e.branchId), itemName(e.itemId),
        itemUnit(e.itemId), fmtInput(e.qty), fmtInput(p), fmtInput((Number(e.qty) || 0) * p),
        e.done ? '완료' : '', e.memo || ''
      ].map(csvCell).join(','));
    });
  return '\ufeff' + lines.join('\r\n');
}

function exportStatementCsv() {
  const { groups, total, supply, vat } = statementData();
  if (!groups.length) { toast('내보낼 내역이 없어요', 'warn'); return; }
  const lines = [['지점', '품목', '수량', '단가', '수수료', '비고'].join(',')];
  groups.forEach((g) => {
    g.items.forEach((r) => lines.push([g.name, r.name, fmtInput(r.qty), fmtInput(r.price), fmtInput(r.amount), g.memo].map(csvCell).join(',')));
    lines.push([g.name + ' 소계', '', fmtInput(g.qty), '', fmtInput(g.amount), ''].map(csvCell).join(','));
  });
  lines.push('');
  lines.push(['총합계액', fmtInput(total)].map(csvCell).join(','));
  lines.push(['공급가액', fmtInput(supply)].map(csvCell).join(','));
  lines.push(['부가세액', fmtInput(vat)].map(csvCell).join(','));
  download(`납품내역서-${moneyMonth}.csv`, '\ufeff' + lines.join('\r\n'), 'text/csv');
  toast('납품내역서 CSV를 내려받았어요', 'ok');
}

function mergeStates(base, inc) {
  const out = normalize(JSON.parse(JSON.stringify(base)));
  const clientKey = new Map(out.clients.map((c) => [norm(c.name), c.id]));
  const clientMap = new Map();
  inc.clients.forEach((c) => {
    const k = norm(c.name);
    if (clientKey.has(k)) clientMap.set(c.id, clientKey.get(k));
    else {
      const id = uid();
      out.clients.push({ ...c, id });
      clientKey.set(k, id); clientMap.set(c.id, id);
    }
  });
  const branchKey = new Map(out.branches.map((b) => [norm(b.name), b.id]));
  const branchMap = new Map();
  inc.branches.forEach((b) => {
    const k = norm(b.name);
    if (branchKey.has(k)) branchMap.set(b.id, branchKey.get(k));
    else {
      const id = uid();
      out.branches.push({ ...b, id, clientId: clientMap.get(b.clientId) || out.clients[0].id });
      branchKey.set(k, id); branchMap.set(b.id, id);
    }
  });
  const itemKey = new Map(out.items.map((i) => [norm(i.name), i.id]));
  const itemMap = new Map();
  inc.items.forEach((i) => {
    const k = norm(i.name);
    if (itemKey.has(k)) itemMap.set(i.id, itemKey.get(k));
    else {
      const id = uid();
      out.items.push({ ...i, id });
      itemKey.set(k, id); itemMap.set(i.id, id);
    }
  });
  inc.prices.forEach((p) => {
    const bid = branchMap.get(p.branchId) || p.branchId;
    const iid = itemMap.get(p.itemId) || p.itemId;
    if (!out.prices.some((x) => x.branchId === bid && x.itemId === iid)) {
      out.prices.push({ branchId: bid, itemId: iid, price: p.price });
    }
  });
  const seen = new Set(out.entries.map((e) => `${e.date}|${e.branchId}|${e.itemId}`));
  inc.entries.forEach((e) => {
    const bid = branchMap.get(e.branchId) || e.branchId;
    const iid = itemMap.get(e.itemId) || e.itemId;
    const k = `${e.date}|${bid}|${iid}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.entries.push({ ...e, branchId: bid, itemId: iid });
  });
  if (inc.org && inc.org.name && !out.org.name) out.org = { ...inc.org };
  out.updatedAt = new Date().toISOString();
  return out;
}

function bindExport() {
  $('#exportJson').addEventListener('click', () => {
    const payload = { app: 'delivery-mgmt', version: 2, exportedAt: new Date().toISOString(), state };
    download(`납품관리-백업-${todayStr()}.json`, JSON.stringify(payload, null, 2), 'application/json');
    toast('JSON 백업 파일을 내려받았어요', 'ok');
  });

  $('#exportCsvAll').addEventListener('click', () => {
    if (!state.entries.length) { toast('내보낼 기록이 없어요', 'warn'); return; }
    download(`납품관리-전체-${todayStr()}.csv`, toCsvEntries(state.entries), 'text/csv');
    toast('전체 CSV를 내려받았어요', 'ok');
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
      const looksOk = raw && (
        Array.isArray(raw.entries) || Array.isArray(raw.branches) || Array.isArray(raw.orders)
      );
      if (!looksOk) throw new Error('shape');
      incoming = normalize(raw);
    } catch (err) {
      toast('백업 파일을 읽지 못했어요 (JSON 형식 확인)', 'warn');
      return;
    }
    const answer = await askChoice({
      title: '⬆️ 불러오기',
      message: `거래처 ${incoming.clients.length} · 지점 ${incoming.branches.length} · 품목 ${incoming.items.length} · 납품 ${incoming.entries.length}건\n현재 기록과 합칠까요, 아니면 파일 내용으로 바꿀까요?`,
      actions: [
        { label: '합치기', value: 'merge', style: 'primary' },
        { label: '덮어쓰기', value: 'replace', style: 'danger' },
        { label: '취소', value: null }
      ]
    });
    if (!answer) return;
    backupLocal();
    state = answer === 'replace' ? incoming : mergeStates(state, incoming);
    if (state.entries.length) {
      const latest = state.entries.map((e) => e.date).sort().slice(-1)[0];
      moneyMonth = monthOf(latest);
    }
    saveState();
    renderAll();
    if (activeTab === 'money') renderMoney();
    toast(answer === 'replace' ? '파일 내용으로 바꿨어요' : '파일 내용을 합쳤어요', 'ok');
  });

  $('#resetBtn').addEventListener('click', async () => {
    const answer = await askChoice({
      title: '전체 초기화할까요?',
      message: `지점·품목·납품 기록 ${state.entries.length}건이 모두 지워집니다.\n지우기 전에 JSON 백업을 받아 두는 것을 권해요.`,
      actions: [
        { label: 'JSON 백업 먼저', value: 'backup', style: 'primary' },
        { label: '그래도 초기화', value: 'ok', style: 'danger' },
        { label: '취소', value: null }
      ]
    });
    if (!answer) return;
    if (answer === 'backup') {
      download(`납품관리-백업-${todayStr()}.json`,
        JSON.stringify({ app: 'delivery-mgmt', version: 2, exportedAt: new Date().toISOString(), state }, null, 2),
        'application/json');
      toast('백업을 내려받았어요. 초기화는 다시 눌러 주세요.');
      return;
    }
    backupLocal();
    state = emptyState();
    saveState();
    renderAll();
    toast('초기화했어요');
  });
}

/* ====== 10. 전체 렌더 · 시작 ====== */
function renderAll() {
  renderInputTab();
  if (activeTab === 'money') renderMoney();
  if (activeTab === 'settings') renderSettings();
  renderCloudButton();
  renderCloudPanel();
}

function init() {
  $('#datePicker').max = '2099-12-31';
  $('#datePicker').min = '2000-01-01';

  if (SIMPLE) {
    $$('[data-full-only]').forEach((el) => { el.hidden = true; el.style.display = 'none'; });
    $('#footNote').textContent = '수량만 입력하는 간편 모드예요. 기록은 이 기기에 자동 저장되고, 로그인하면 다른 기기와 같아져요.';
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'link-btn';
    back.textContent = '전체 화면 보기';
    back.style.fontSize = '12px';
    back.addEventListener('click', () => { location.href = location.pathname; });
    $('#footNote').append(' · ');
    $('#footNote').appendChild(back);
    activeTab = 'input';
  }

  $$('.tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));

  bindInput();
  bindDayList();
  bindMoney();
  bindSettings();
  bindExport();
  bindCloudPanel();

  $('#cloudBtn').addEventListener('click', async () => {
    if (SIMPLE) { toast('동기화는 전체 보기에서 설정할 수 있어요'); return; }
    const api = cloudApi();
    if (cloud.user) { setTab('settings'); return; }
    if (!api) { toast('동기화를 준비하는 중이에요. 잠시 후 다시 눌러 주세요.', 'warn'); return; }
    try { await api.signIn(); }
    catch (err) { toast('로그인을 마치지 못했어요 (' + ((err && err.code) || 'error') + ')', 'warn'); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#confirmModal').hidden) { closeChoice(null); return; }
    if (!$('#promptModal').hidden) { closePrompt(null); return; }
  });
  $('#confirmModal').addEventListener('click', (e) => { if (e.target === $('#confirmModal')) closeChoice(null); });
  $('#promptModal').addEventListener('click', (e) => { if (e.target === $('#promptModal')) closePrompt(null); });
  $('#promptOk').addEventListener('click', () => closePrompt($('#promptInput').value));
  $('#promptCancel').addEventListener('click', () => closePrompt(null));
  $('#promptInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); closePrompt($('#promptInput').value); }
  });

  setTab(activeTab);
  renderAll();

  window.addEventListener('delivery-cloud-ready', wireCloud);
  window.addEventListener('delivery-cloud-failed', () => {
    cloud.error = 'cloud_unavailable'; renderCloudButton(); renderCloudPanel();
  });
  window.addEventListener('delivery-cloud-error', (e) => {
    cloud.error = (e && e.detail) || 'sync_error'; renderCloudButton(); renderCloudPanel();
  });

  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (window.DeliveryCloud) { clearInterval(timer); wireCloud(); }
    else if (tries > 20) clearInterval(timer);
  }, 500);

  setInterval(() => {
    if (selectedDate === todayStr()) renderDateRow();
  }, 60000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && cloud.user && cloud.dirty) pushCloud();
  });
  window.addEventListener('beforeunload', () => {
    if (cloud.user && cloud.dirty && !cloud.saving) {
      try { cloudApi().write(state); } catch (err) { /* 무시 */ }
    }
  });
}

init();
