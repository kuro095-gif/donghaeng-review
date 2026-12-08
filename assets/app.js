// 동행 원고 검토실 — 화면 (GitHub Pages)
// 데이터는 모두 Apps Script(Code.gs)를 거쳐 구글 시트에 저장됩니다. 이 파일에는 개인정보가 없습니다.

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';
const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
const API = ((window.DH_CONFIG || {}).API_URL || '').trim();
const K = (new URLSearchParams(location.search).get('k') || '').trim();

const STAGES = ['미등록', '검토 중', '수정 요청', '반영 완료', '승인', '인쇄 확정'];
const STAGE_SYM = { '미등록': '○', '검토 중': '●', '수정 요청': '▲', '반영 완료': '◆', '승인': '✔', '인쇄 확정': '■' };
const STAGE_LABEL = { '미등록': 'PDF 미등록' };
const STAGE_COLOR = { '미등록': '#c9c5bb', '검토 중': '#8fb0d0', '수정 요청': '#e08a80', '반영 완료': '#e8c071', '승인': '#5fae80', '인쇄 확정': '#2b2f36' };
const TYPES = ['오탈자', '표기', '사실 확인', '사진·캡션', '내용', '디자인'];
const STATES = ['접수', '반영', '미반영', '보류'];
const OWNERS = ['업체', '집필자', '편집위원회'];
const STATE_TAG = { '접수': 'tag', '반영': 'tag ok', '미반영': 'tag gray', '보류': 'tag warn' };

const S = { me: null, rows: [], editions: [], ed: '', current: '', title: '', contact: '', issues: [], unlinked: [], linked: [], lastSync: '', dirty: false, autoOpened: false };
const DEVICE = (() => {
  let d = localStorage.getItem('dh_device');
  if (!d) {
    d = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, '');
    localStorage.setItem('dh_device', d);
  }
  return d;
})();

// ───────────── 작은 도구 ─────────────

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else if (k === 'disabled') e.disabled = !!v;
      else if (k === 'selected') e.selected = !!v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}
const $ = (sel, root = document) => root.querySelector(sel);
const app = () => document.getElementById('app');
function opt(value, label, sel) { return el('option', { value, selected: value === sel }, label === undefined ? value : label); }
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function toast(msg, err) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = el('div', { class: 'toast' + (err ? ' err' : ''), role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), err ? 5000 : 2600);
}
function getName() { return localStorage.getItem('dh_name') || (S.me && S.me.role === '집필자' ? S.me.name : '') || ''; }
function setName(n) { localStorage.setItem('dh_name', n.trim()); }
function roleLabel(r) { return r === '관리자' ? '관리자' : r; }
function today() { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; }
function dday(deadline) {
  if (!deadline) return '';
  const [y, m, d] = deadline.split('-').map(Number);
  if (!y) return '';
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(y, m - 1, d) - t) / 86400000);
  return diff > 0 ? `검토 마감 D-${diff}` : diff === 0 ? '검토 마감 D-day' : '검토 마감 지남';
}
function stageBadge(r) {
  const s = r.stage || '미등록';
  let text = `${STAGE_SYM[s] || ''} ${STAGE_LABEL[s] || s}`;
  if (s === '승인' && r.open) text += ` · 미처리 ${r.open}`;
  return el('span', { class: 'stage s-' + s.replace(/\s/g, '') }, text);
}
function rowById(id) { return S.rows.find(r => r.id === id); }
function edById(id) { return S.editions.find(e => e.id === id); }
function cornerLabel(r) { return r.sub ? `${r.corner} › ${r.sub}` : r.corner; }
function short(s, n = 26) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }

// ───────────── 서버 호출 ─────────────

class ApiError extends Error { constructor(m, code) { super(m); this.code = code; } }

async function call(res) {
  let j;
  try { j = await res.json(); } catch (e) { throw new ApiError('서버 응답을 읽지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  if (!j.ok) throw new ApiError(j.message || '오류가 발생했습니다.', j.code);
  return j.data;
}
async function get(action, params = {}) {
  const q = new URLSearchParams({ action, k: K, ...params });
  let res;
  try { res = await fetch(API + '?' + q.toString(), { redirect: 'follow' }); } catch (e) { throw new ApiError('인터넷 연결을 확인해 주세요.'); }
  return call(res);
}
async function post(action, body = {}) {
  let res;
  try {
    res = await fetch(API, {
      method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, k: K, device: DEVICE, name: getName(), ...body })
    });
  } catch (e) { throw new ApiError('인터넷 연결을 확인해 주세요.'); }
  S.dirty = true;
  return call(res);
}
async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message, true); throw e; }
  finally { if (btn) btn.disabled = false; }
}

// ───────────── 시작 ─────────────

async function start() {
  if (!API) return notice('설정이 필요합니다', 'assets/config.js에 Apps Script 웹 앱 주소(API_URL)를 넣어 주세요.');
  if (!K) return notice('받은 링크로 들어와 주세요', '이 검토실은 개인별·역할별 링크로만 열립니다. 메시지로 받은 링크를 그대로 눌러 주세요.');
  try {
    await loadInit();
  } catch (e) {
    if (e.code === 'NO_TOKEN') return notice('링크를 확인해 주세요', e.message);
    return notice('불러오지 못했습니다', e.message);
  }
  window.addEventListener('hashchange', route);
  route();
  if (!getName()) nameModal(true);
}

async function loadInit(ed) {
  const d = await get('init', ed ? { ed } : (S.ed ? { ed: S.ed } : {}));
  Object.assign(S, { me: d.me, rows: d.rows, editions: d.editions, ed: d.ed, current: d.current, title: d.title, contact: d.contact, issues: d.issues || [], unlinked: d.unlinked || [], linked: d.linked || [], lastSync: d.lastSync || '' });
  S.dirty = false;
  renderTop();
}

function notice(title, text) {
  renderTop(true);
  app().replaceChildren(el('main', null, el('div', { class: 'card notice' }, el('h2', null, title), el('p', { class: 'muted' }, text))));
}

function renderTop(bare) {
  const bar = document.getElementById('topbar');
  const ed = edById(S.ed);
  const kids = [el('div', { class: 'title' }, S.title || '동행 원고 검토실',
    el('small', null, bare ? '' : ed ? `${ed.name}${ed.state === '진행 중' ? '' : ' (검토 종료 · 읽기 전용)'}` : '아직 검토할 판이 없습니다'))];
  if (!bare && S.editions.length > 1) {
    kids.push(el('select', {
      'aria-label': '판 고르기', onchange: async e => {
        try { await loadInit(e.target.value); route(); } catch (err) { toast(err.message, true); }
      }
    }, S.editions.map(x => opt(x.id, x.name + (x.state === '진행 중' ? '' : ' (종료)'), S.ed))));
  }
  if (!bare && ed && ed.state === '진행 중' && dday(ed.deadline)) kids.push(el('span', { class: 'dday' }, dday(ed.deadline)));
  if (!bare && S.me) kids.push(el('button', { class: 'who', onclick: () => nameModal(false), title: '이름 바꾸기' }, `${getName() || '이름 입력'} · ${roleLabel(S.me.role)}`));
  bar.replaceChildren(...kids);
  const nav = document.getElementById('adminnav');
  const isAdmin = !bare && S.me && S.me.role === '관리자';
  nav.classList.toggle('hidden', !isAdmin);
  document.body.classList.toggle('has-admin', !!isAdmin);
  if (isAdmin) renderAdminNav();
}

function renderAdminNav() {
  const h = location.hash || '#/';
  const items = [['#/', '원고 목록'], ['#/admin', '현황판'], ['#/admin/memos', '메모 관리'], ['#/admin/export', '수정 지시서'], ['#/admin/editions', '판 관리'], ['#/admin/links', '링크 관리']];
  document.getElementById('adminnav').replaceChildren(...items.map(([href, label]) => {
    const on = href === '#/' ? (h === '#/' || h === '' || h === '#') : h.split('?')[0] === href;
    return el('a', { href, class: on ? 'on' : '' }, label);
  }));
}

function parseHash() {
  const raw = (location.hash || '#/').slice(1);
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), q: new URLSearchParams(qs || '') };
}

async function route() {
  stopPolling();
  hideSelBtn();
  const { parts, q } = parseHash();
  document.body.classList.toggle('docmode', parts[0] === 'doc');
  if (S.me && S.me.role === '관리자') renderAdminNav();
  window.scrollTo(0, 0);
  try {
    if (parts[0] === 'doc' && parts[1]) return await viewDoc(parts[1], q.get('m'));
    if (S.dirty) await loadInit();
    if (parts[0] === 'admin') {
      if (S.me.role !== '관리자') { location.hash = '#/'; return; }
      const sub = parts[1] || '';
      if (sub === 'memos') return await viewAdminMemos();
      if (sub === 'export') return await viewExport();
      if (sub === 'editions') return viewEditions();
      if (sub === 'links') return await viewLinks();
      return viewDashboard();
    }
    return viewList();
  } catch (e) {
    app().replaceChildren(el('main', null, el('div', { class: 'card errbox' }, e.message)));
  }
}

// ───────────── 이름 ─────────────

function nameModal(first) {
  const input = el('input', { type: 'text', value: getName(), maxlength: 30, placeholder: '예) 김○○, 국어교사 A' });
  const save = () => {
    const v = input.value.trim();
    if (!v) { input.focus(); return; }
    setName(v);
    close();
    renderTop();
    toast('이름을 저장했습니다.');
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
  const close = modal(el('div', null,
    el('h2', null, first ? '반갑습니다!' : '이름 바꾸기'),
    el('p', { class: 'muted' }, '메모·확인·승인에 이 이름이 함께 남습니다. 실명이나 알아볼 수 있는 별명을 적어 주세요.',
      S.me && S.me.role === '집필자' ? ' (공동 집필이라면 본인 이름으로 바꿔 쓰셔도 됩니다.)' : ''),
    el('label', { class: 'f' }, '이름 또는 별명'), input,
    el('div', { class: 'row' }, first ? null : el('button', { class: 'btn', onclick: () => close() }, '취소'), el('button', { class: 'btn primary', onclick: save }, '저장'))
  ), !first);
  setTimeout(() => input.focus(), 50);
}

function needName() {
  if (getName()) return true;
  nameModal(true);
  return false;
}

function modal(content, closable = true) {
  const back = el('div', { class: 'modal-back' });
  const box = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, content);
  back.append(box);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape' && closable) close(); };
  if (closable) back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(back);
  return close;
}

// ───────────── 원고 목록 ─────────────

const LF = { part: '', stage: '', q: '' };

function viewList() {
  if (!S.editions.length) {
    return app().replaceChildren(el('main', null, el('div', { class: 'card notice' },
      el('h2', null, '아직 검토할 판이 없습니다'),
      el('p', { class: 'muted' }, S.me.role === '관리자' ? '판 관리에서 첫 판(예: 최종고)을 만들고 PDF 폴더를 연결해 주세요.' : '검토가 시작되면 이 링크에서 원고를 볼 수 있습니다.'),
      S.me.role === '관리자' ? el('a', { class: 'btn primary', href: '#/admin/editions' }, '판 관리로 가기') : null)));
  }
  if (S.me.role === '집필자' && S.rows.length === 1 && !S.autoOpened) {
    S.autoOpened = true;
    location.hash = '#/doc/' + encodeURIComponent(S.rows[0].id);
    return;
  }
  const parts = [...new Set(S.rows.map(r => r.part))];
  const listBox = el('div');
  const draw = () => {
    const q = LF.q.trim().toLowerCase();
    const rows = S.rows.filter(r => (!LF.part || r.part === LF.part) && (!LF.stage || r.stage === LF.stage) &&
      (!q || [r.id, r.title, r.author, r.org].join(' ').toLowerCase().includes(q)));
    if (!rows.length) return listBox.replaceChildren(el('div', { class: 'card empty' }, '조건에 맞는 원고가 없습니다.'));
    const out = [];
    let part = null, corner = null, box = null;
    rows.forEach(r => {
      if (r.part !== part) { part = r.part; corner = null; out.push(el('div', { class: 'part' }, part)); }
      const c = cornerLabel(r);
      if (c !== corner) { corner = c; if (c) out.push(el('div', { class: 'corner' }, c)); box = el('div', { class: 'doclist' }); out.push(box); }
      if (!box) { box = el('div', { class: 'doclist' }); out.push(box); }
      box.append(docRow(r));
    });
    listBox.replaceChildren(...out);
  };
  const intro = S.me.role === '집필자'
    ? el('div', { class: 'card' }, el('b', null, `${S.me.name} 님의 원고입니다.`), el('div', { class: 'muted' }, '원고를 눌러 PDF를 확인하고, 고칠 곳에는 메모를 남긴 뒤 마지막에 [최종 승인 OK]를 눌러 주세요.'))
    : el('div', { class: 'card' }, el('b', null, '원고를 눌러 PDF를 열어 보세요.'), el('div', { class: 'muted' }, '고칠 문구를 드래그하면 그 자리에 메모를 달 수 있습니다. 다 본 원고에는 아래쪽 확인 버튼을 눌러 주세요.'));
  app().replaceChildren(el('main', null, intro,
    el('div', { class: 'filters' },
      el('select', { onchange: e => { LF.part = e.target.value; draw(); } }, opt('', '대단원 전체', LF.part), parts.map(p => opt(p, p, LF.part))),
      el('select', { onchange: e => { LF.stage = e.target.value; draw(); } }, opt('', '단계 전체', LF.stage), STAGES.map(s => opt(s, STAGE_LABEL[s] || s, LF.stage))),
      el('input', { type: 'text', placeholder: '번호·제목·집필자 검색', value: LF.q, oninput: debounce(e => { LF.q = e.target.value; draw(); }, 200) })),
    listBox,
    el('div', { class: 'legend' }, STAGES.map(s => stageBadge({ stage: s }))),
    S.contact ? el('p', { class: 'muted', style: 'margin-top:16px' }, '문의: ' + S.contact) : null));
  draw();
}

function docRow(r) {
  const tags = [stageBadge(r)];
  if (r.memos) tags.push(el('span', { class: r.open ? 'tag bad' : 'tag' }, `메모 ${r.memos}${r.open ? ` (미처리 ${r.open})` : ''}`));
  if (r.confirms && r.confirms.length) tags.push(el('span', { class: 'tag' }, `확인 ${r.confirms.length}`));
  if (r.editors && r.editors.length) tags.push(el('span', { class: 'tag ok' }, `편집위원 ${r.editors.length}`));
  return el('div', { class: 'docrow', tabindex: 0, onclick: () => { location.hash = '#/doc/' + encodeURIComponent(r.id); }, onkeydown: e => { if (e.key === 'Enter') location.hash = '#/doc/' + encodeURIComponent(r.id); } },
    el('div', { class: 'no' }, r.id),
    el('div', null, el('div', { class: 't' }, r.title), el('div', { class: 'a' }, [r.org, r.author].filter(Boolean).join(' · '))),
    el('div', { class: 'tags' }, tags));
}

// ───────────── PDF 불러오기 ─────────────

let pdfjs = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import(PDFJS + 'build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'build/pdf.worker.min.mjs';
  return pdfjs;
}

const idb = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('dh-review', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('pdf');
      r.onsuccess = () => { this.db = r.result; res(r.result); };
      r.onerror = () => rej(r.error);
    });
  },
  async get(key) {
    try {
      const db = await this.open();
      return await new Promise(res => {
        const q = db.transaction('pdf').objectStore('pdf').get(key);
        q.onsuccess = () => res(q.result ? q.result.v : null);
        q.onerror = () => res(null);
      });
    } catch (e) { return null; }
  },
  async put(key, v) {
    try {
      const db = await this.open();
      const store = db.transaction('pdf', 'readwrite').objectStore('pdf');
      store.put({ t: Date.now(), v }, key);
      const all = [];
      store.openCursor().onsuccess = ev => {
        const c = ev.target.result;
        if (c) { all.push([c.key, c.value.t]); c.continue(); return; }
        all.sort((a, b) => b[1] - a[1]).slice(12).forEach(([k]) => store.delete(k));
      };
    } catch (e) { /* 저장 공간이 없으면 건너뜀 */ }
  }
};

function b64ToBytes(b64) {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

async function fetchPdf(ed, id, key, onProgress) {
  const cacheKey = `${ed}|${id}|${key}`;
  const hit = await idb.get(cacheKey);
  if (hit) return hit;
  const first = await get('pdf', { ed, id, part: 0 });
  const chunks = new Array(first.parts);
  chunks[0] = b64ToBytes(first.data);
  let done = 1;
  onProgress(done / first.parts);
  const queue = [];
  for (let i = 1; i < first.parts; i++) queue.push(i);
  const worker = async () => {
    while (queue.length) {
      const i = queue.shift();
      const d = await get('pdf', { ed, id, part: i });
      chunks[i] = b64ToBytes(d.data);
      onProgress(++done / first.parts);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const bytes = new Uint8Array(total);
  let off = 0;
  chunks.forEach(c => { bytes.set(c, off); off += c.length; });
  idb.put(cacheKey, bytes);
  return bytes;
}

// ───────────── 원고 보기 ─────────────

const V = { doc: null, pdf: null, pageDivs: [], zoom: 1, observer: null, curPage: 1, filterType: '', filterState: '', focus: null, areaMode: false, timer: null, renderToken: 0, numbers: {} };

function stopPolling() { if (V.timer) { clearInterval(V.timer); V.timer = null; } }

async function viewDoc(id, focusMemo) {
  const row = rowById(id);
  if (!row) throw new Error('이 링크로는 볼 수 없는 원고이거나 목록에 없는 원고입니다.');
  if (!S.ed) throw new Error('아직 검토할 판이 없습니다.');
  V.doc = null; V.pdf = null; V.pageDivs = []; V.focus = focusMemo || null; V.areaMode = false;
  const pages = el('div', { class: 'pages', id: 'pages' }, el('div', { class: 'loading' }, '원고 정보를 불러오는 중…'));
  const vbar = el('div', { class: 'vbar', id: 'vbar' });
  const side = el('div', { class: 'side', id: 'side' });
  app().replaceChildren(el('div', { class: 'docview' }, el('div', { class: 'viewer' }, vbar, pages), side));
  V.doc = await get('doc', { ed: S.ed, id, device: DEVICE });
  renderVbar();
  renderSide();
  pages.addEventListener('scroll', debounce(trackPage, 80));
  setupArea(pages);
  V.timer = setInterval(pollDoc, 60000);
  if (!V.doc.file) {
    pages.replaceChildren(el('div', { class: 'loading' }, 'PDF가 아직 등록되지 않았습니다. 등록되면 이 화면에 나타납니다.'));
    return;
  }
  const bar = el('i');
  pages.replaceChildren(el('div', { class: 'loading' }, `PDF 불러오는 중… (${V.doc.file.sizeMB}MB)`, el('div', { class: 'progress' }, bar)));
  try {
    const [lib, bytes] = await Promise.all([loadPdfjs(), fetchPdf(S.ed, id, V.doc.file.key, p => { bar.style.width = Math.round(p * 100) + '%'; })]);
    if (!V.doc || V.doc.row.id !== id) return;
    V.pdf = await lib.getDocument({ data: bytes.slice(), cMapUrl: PDFJS + 'cmaps/', cMapPacked: true, standardFontDataUrl: PDFJS + 'standard_fonts/' }).promise;
    await layoutPages();
    if (V.focus) setTimeout(() => focusMemo(V.focus, true), 300);
  } catch (e) {
    pages.replaceChildren(el('div', { class: 'loading' }, 'PDF를 열지 못했습니다: ' + (e.message || e), el('br'), el('button', { class: 'btn small', onclick: () => route() }, '다시 시도')));
  }
}

function renderVbar() {
  const d = V.doc, r = d.row;
  const vbar = $('#vbar');
  if (!vbar) return;
  const canWrite = d.editable && d.file;
  vbar.replaceChildren(
    el('div', { class: 'doctitle' }, `${r.id}. ${r.title} `, el('small', null, [r.org, r.author].filter(Boolean).join(' · '))),
    el('button', { class: 'btn small', onclick: () => { location.hash = '#/'; } }, '◀ 목록'),
    el('span', { class: 'muted', id: 'pageinfo' }, V.pdf ? `${V.curPage} / ${V.pdf.numPages}쪽` : ''),
    el('button', { class: 'btn small', title: '축소', onclick: () => setZoom(V.zoom - 0.2) }, '－'),
    el('button', { class: 'btn small', title: '확대', onclick: () => setZoom(V.zoom + 0.2) }, '＋'),
    el('span', { class: 'sp' }),
    canWrite ? el('button', { class: 'btn small', onclick: () => openMemoModal({ pos: '쪽', page: V.curPage }) }, '이 쪽에 메모') : null,
    canWrite ? el('button', { class: 'btn small' + (V.areaMode ? ' on' : ''), id: 'areaBtn', onclick: toggleArea }, '□ 영역 메모') : null
  );
}

function toggleArea() {
  V.areaMode = !V.areaMode;
  $('#pages').classList.toggle('area-mode', V.areaMode);
  $('#areaBtn').classList.toggle('on', V.areaMode);
  if (V.areaMode) toast('메모할 영역(사진·표 등)을 끌어서 네모로 표시하세요.');
}

function setZoom(z) {
  z = Math.max(0.5, Math.min(3, Math.round(z * 10) / 10));
  if (z === V.zoom || !V.pdf) return;
  const pages = $('#pages');
  const ratio = pages.scrollTop / Math.max(1, pages.scrollHeight);
  V.zoom = z;
  layoutPages().then(() => { pages.scrollTop = ratio * pages.scrollHeight; });
}

async function layoutPages() {
  const pages = $('#pages');
  const token = ++V.renderToken;
  if (V.observer) V.observer.disconnect();
  const width = Math.max(280, pages.clientWidth - 32);
  const divs = [];
  const frag = document.createDocumentFragment();
  for (let i = 1; i <= V.pdf.numPages; i++) {
    const page = await V.pdf.getPage(i);
    if (token !== V.renderToken) return;
    const base = page.getViewport({ scale: 1 });
    const scale = (width / base.width) * V.zoom;
    const vp = page.getViewport({ scale });
    const div = el('div', { class: 'page', 'data-page': i, style: `width:${Math.floor(vp.width)}px;height:${Math.floor(vp.height)}px` },
      el('span', { class: 'pno' }, i + '쪽'), el('div', { class: 'marks' }));
    div.style.setProperty('--scale-factor', scale);
    div._page = page; div._vp = vp;
    divs.push(div);
    frag.append(div);
  }
  pages.replaceChildren(frag);
  V.pageDivs = divs;
  V.observer = new IntersectionObserver(entries => {
    entries.forEach(en => { if (en.isIntersecting) renderPage(en.target, token); });
  }, { root: pages, rootMargin: '600px 0px' });
  divs.forEach(d => V.observer.observe(d));
  drawMarks();
  trackPage();
}

async function renderPage(div, token) {
  if (div._rendered === token) return;
  div._rendered = token;
  const vp = div._vp;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const canvas = el('canvas', { width: Math.floor(vp.width * ratio), height: Math.floor(vp.height * ratio) });
  try {
    await div._page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null }).promise;
    if (token !== V.renderToken) return;
    div.querySelector('canvas')?.remove();
    div.prepend(canvas);
    const tl = el('div', { class: 'textLayer' });
    div.querySelector('.textLayer')?.remove();
    div.insertBefore(tl, div.querySelector('.marks'));
    await new pdfjs.TextLayer({ textContentSource: div._page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }), container: tl, viewport: vp }).render();
  } catch (e) {
    console.warn('쪽 그리기 실패', e);
  }
}

function trackPage() {
  const pages = $('#pages');
  if (!pages || !V.pageDivs.length) return;
  const top = pages.scrollTop, bottom = top + pages.clientHeight;
  let best = 1, bestVis = -1;
  V.pageDivs.forEach((d, i) => {
    const vis = Math.min(bottom, d.offsetTop + d.offsetHeight) - Math.max(top, d.offsetTop);
    if (vis > bestVis) { bestVis = vis; best = i + 1; }
  });
  V.curPage = best;
  const info = $('#pageinfo');
  if (info && V.pdf) info.textContent = `${best} / ${V.pdf.numPages}쪽`;
}

window.addEventListener('resize', debounce(() => {
  if (V.pdf && $('#pages')) {
    const w = $('#pages').clientWidth;
    if (Math.abs((V._lastW || 0) - w) > 40) { V._lastW = w; layoutPages(); }
  }
}, 300));

// 메모 번호: 원고 전체 → 쪽 → 위에서 아래 순서
function numberMemos(list) {
  const key = m => [m.pos === '전체' ? 0 : 1, m.page || 0, m.anchor && m.anchor[0] ? m.anchor[0][1] : (m.pos === '쪽' ? -1 : 2), m.time];
  const sorted = list.slice().sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i++) { if (ka[i] < kb[i]) return -1; if (ka[i] > kb[i]) return 1; }
    return 0;
  });
  V.numbers = {};
  sorted.forEach((m, i) => { V.numbers[m.id] = i + 1; });
  return sorted;
}

function drawMarks() {
  if (!V.doc) return;
  V.pageDivs.forEach(d => d.querySelector('.marks').replaceChildren());
  const pagePins = {};
  V.doc.memos.forEach(m => {
    const div = V.pageDivs[m.page - 1];
    if (!div) return;
    const layer = div.querySelector('.marks');
    const done = m.state === '반영' || m.state === '미반영';
    const n = V.numbers[m.id];
    if ((m.pos === '문구' || m.pos === '영역') && Array.isArray(m.anchor)) {
      m.anchor.forEach(([x, y, w, h], i) => {
        layer.append(el('div', { class: `mark${m.pos === '영역' ? ' area' : ''}${m.carried ? ' carried' : ''}${done ? ' done' : ''}`, 'data-mid': m.id, style: `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%` }));
        if (i === 0) layer.append(el('button', { class: 'pin' + (done ? ' done' : ''), style: `left:${x * 100}%;top:${y * 100}%`, title: `메모 ${n}`, onclick: () => focusMemo(m.id) }, n));
      });
    } else if (m.pos === '쪽') {
      (pagePins[m.page] = pagePins[m.page] || []).push(m);
    }
  });
  Object.entries(pagePins).forEach(([p, list]) => {
    const layer = V.pageDivs[p - 1].querySelector('.marks');
    list.forEach((m, i) => {
      const done = m.state === '반영' || m.state === '미반영';
      layer.append(el('button', { class: 'pin page-pin' + (done ? ' done' : ''), style: `top:${6 + i * 24}px`, title: `쪽 메모 ${V.numbers[m.id]}`, onclick: () => focusMemo(m.id) }, V.numbers[m.id]));
    });
  });
}

function focusMemo(id, scrollPdf = true) {
  const m = V.doc && V.doc.memos.find(x => x.id === id);
  if (!m) return;
  document.querySelectorAll('.memo.focus').forEach(c => c.classList.remove('focus'));
  const card = document.querySelector(`.memo[data-mid="${CSS.escape(id)}"]`);
  if (card) { card.classList.add('focus'); card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  if (scrollPdf && m.page && V.pageDivs[m.page - 1]) {
    const pages = $('#pages');
    const div = V.pageDivs[m.page - 1];
    const y = m.anchor && m.anchor[0] ? m.anchor[0][1] * div.offsetHeight : 0;
    pages.scrollTo({ top: Math.max(0, div.offsetTop + y - 80), behavior: 'smooth' });
    document.querySelectorAll(`.mark[data-mid="${CSS.escape(id)}"]`).forEach(mk => { mk.classList.remove('flash'); void mk.offsetWidth; mk.classList.add('flash'); });
  }
}

// ── 글자 드래그 → 메모 ──
let pendingSel = null;
const selBtn = el('button', { class: 'btn accent small selbtn hidden', type: 'button' }, '✎ 이 문구에 메모');
document.body.append(selBtn);
selBtn.addEventListener('pointerdown', e => e.preventDefault());
selBtn.addEventListener('click', () => {
  if (!pendingSel) return;
  const s = pendingSel;
  hideSelBtn();
  window.getSelection().removeAllRanges();
  openMemoModal({ pos: '문구', page: s.page, anchor: s.rects, before: s.text });
});
function hideSelBtn() { selBtn.classList.add('hidden'); pendingSel = null; }

document.addEventListener('selectionchange', debounce(() => {
  const sel = window.getSelection();
  if (!V.doc || !V.doc.editable || V.areaMode || !sel || !sel.rangeCount || sel.isCollapsed) return hideSelBtn();
  const range = sel.getRangeAt(0);
  const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const pageDiv = node && node.closest ? node.closest('.page') : null;
  if (!pageDiv || !$('#pages') || !$('#pages').contains(pageDiv)) return hideSelBtn();
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  if (!text) return hideSelBtn();
  const pr = pageDiv.getBoundingClientRect();
  const raw = [...range.getClientRects()].filter(r => r.width > 0.5 && r.height > 0.5 &&
    r.bottom > pr.top && r.top < pr.bottom && r.right > pr.left && r.left < pr.right);
  if (!raw.length) return hideSelBtn();
  const rects = mergeRects(raw.map(r => {
    const left = Math.max(r.left, pr.left), top = Math.max(r.top, pr.top);
    const right = Math.min(r.right, pr.right), bottom = Math.min(r.bottom, pr.bottom);
    return { left, top, right, bottom };
  })).slice(0, 50).map(r => [(r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height, (r.right - r.left) / pr.width, (r.bottom - r.top) / pr.height]);
  pendingSel = { page: Number(pageDiv.dataset.page), rects, text: text.slice(0, 500) };
  const last = raw[raw.length - 1];
  selBtn.style.top = Math.min(window.innerHeight - 48, last.bottom + 8) + 'px';
  selBtn.style.left = Math.max(8, Math.min(window.innerWidth - 170, last.right - 120)) + 'px';
  selBtn.classList.remove('hidden');
}, 180));

function mergeRects(list) {
  const rs = list.slice().sort((a, b) => a.top - b.top || a.left - b.left);
  const out = [];
  rs.forEach(r => {
    const h = r.bottom - r.top;
    const last = out[out.length - 1];
    if (last && Math.abs(last.top - r.top) < h * 0.6 && r.left <= last.right + h * 1.2) {
      last.left = Math.min(last.left, r.left); last.right = Math.max(last.right, r.right);
      last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom);
    } else if (!out.some(o => r.left >= o.left - 1 && r.right <= o.right + 1 && r.top >= o.top - 1 && r.bottom <= o.bottom + 1)) {
      out.push({ ...r });
    }
  });
  return out;
}

// ── 영역 그리기 ──
function setupArea(pages) {
  let start = null, box = null, div = null;
  pages.addEventListener('pointerdown', e => {
    if (!V.areaMode || e.button > 0) return;
    div = e.target.closest('.page');
    if (!div) return;
    e.preventDefault();
    const r = div.getBoundingClientRect();
    start = { x: e.clientX - r.left, y: e.clientY - r.top };
    box = el('div', { class: 'drawbox', style: `left:${start.x}px;top:${start.y}px;width:0;height:0` });
    div.append(box);
    pages.setPointerCapture(e.pointerId);
  });
  pages.addEventListener('pointermove', e => {
    if (!start) return;
    const r = div.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, e.clientX - r.left)), y = Math.max(0, Math.min(r.height, e.clientY - r.top));
    box.style.left = Math.min(x, start.x) + 'px'; box.style.top = Math.min(y, start.y) + 'px';
    box.style.width = Math.abs(x - start.x) + 'px'; box.style.height = Math.abs(y - start.y) + 'px';
  });
  const end = () => {
    if (!start) return;
    const r = div.getBoundingClientRect();
    const x = parseFloat(box.style.left), y = parseFloat(box.style.top), w = parseFloat(box.style.width), h = parseFloat(box.style.height);
    box.remove();
    const page = Number(div.dataset.page);
    start = null; box = null;
    if (w < 8 || h < 8) return;
    V.areaMode = false;
    pages.classList.remove('area-mode');
    $('#areaBtn')?.classList.remove('on');
    openMemoModal({ pos: '영역', page, anchor: [[x / r.width, y / r.height, w / r.width, h / r.height]] });
  };
  pages.addEventListener('pointerup', end);
  pages.addEventListener('pointercancel', () => { if (box) box.remove(); start = null; box = null; });
}

// ── 메모 입력 창 ──
function openMemoModal({ pos, page, anchor, before, memo, type }) {
  if (!needName()) return;
  const editing = !!memo;
  const posText = (p, pg) => p === '전체' ? '원고 전체' : p === '쪽' ? `${pg}쪽 전체` : p === '영역' ? `${pg}쪽 · 표시한 영역` : `${pg}쪽 · 드래그한 문구`;
  let curType = memo ? memo.type : (type || '');
  const typeBox = el('div', { class: 'types' }, TYPES.map(t => el('label', null,
    el('input', { type: 'radio', name: 'mtype', value: t, checked: t === curType, onchange: () => { curType = t; } }), t)));
  const fBefore = el('input', { type: 'text', value: memo ? memo.before : (before || ''), maxlength: 500, placeholder: '고칠 문구 (드래그하면 자동으로 들어갑니다)' });
  const fAfter = el('input', { type: 'text', value: memo ? memo.after : '', maxlength: 500, placeholder: '이렇게 고쳐 주세요' });
  const fNote = el('textarea', { maxlength: 2000, placeholder: '설명이 필요하면 적어 주세요 (사진 교체, 문단 보강 등)' }, memo ? memo.note : '');
  const err = el('div', { class: 'errbox hidden' });
  const save = el('button', { class: 'btn primary' }, editing ? '고치기' : '메모 저장');
  save.addEventListener('click', () => busy(save, async () => {
    err.classList.add('hidden');
    if (!curType) { err.textContent = '메모 유형을 골라 주세요.'; err.classList.remove('hidden'); return; }
    const body = { type: curType, before: fBefore.value, after: fAfter.value, note: fNote.value };
    if (!body.before.trim() && !body.after.trim() && !body.note.trim()) { err.textContent = '수정 후 또는 의견을 적어 주세요.'; err.classList.remove('hidden'); return; }
    if (editing) await post('memo.edit', { memoId: memo.id, ...body });
    else await post('memo.add', { ed: S.ed, id: V.doc.row.id, page, pos, anchor, ...body });
    close();
    toast(editing ? '메모를 고쳤습니다.' : '메모를 남겼습니다.');
    await refreshDoc();
  }).catch(() => { }));
  const close = modal(el('div', null,
    el('h2', null, editing ? '메모 고치기' : '메모 남기기'),
    el('div', { class: 'muted' }, '위치: ', editing ? posText(memo.pos, memo.page) : posText(pos, page)),
    el('label', { class: 'f' }, '유형'), typeBox,
    el('label', { class: 'f' }, '수정 전'), fBefore,
    el('label', { class: 'f' }, '수정 후'), fAfter,
    el('label', { class: 'f' }, '의견'), fNote,
    el('div', { class: 'muted', style: 'margin-top:8px' }, `작성자: ${getName()} (${roleLabel(S.me.role)}) `, el('button', { class: 'linkbtn', onclick: () => nameModal(false) }, '이름 바꾸기')),
    err,
    el('div', { class: 'row' }, el('button', { class: 'btn', onclick: () => close() }, '취소'), save)));
  setTimeout(() => (pos === '문구' ? fAfter : fBefore).focus(), 50);
}

// ── 메모 패널 ──
function renderSide() {
  const d = V.doc;
  const side = $('#side');
  if (!side) return;
  const sorted = numberMemos(d.memos);
  const list = sorted.filter(m => (!V.filterType || m.type === V.filterType) &&
    (!V.filterState || (V.filterState === '미처리' ? (m.state === '접수' || m.state === '보류') : m.state === V.filterState)));
  const canWrite = d.editable && d.file;
  const open = d.memos.filter(m => m.state === '접수' || m.state === '보류').length;
  side.replaceChildren(
    el('div', { class: 'head' },
      el('b', null, `메모 ${d.memos.length}건`, open ? el('span', { class: 'tag bad', style: 'margin-left:6px' }, `미처리 ${open}`) : null),
      el('select', { 'aria-label': '유형', onchange: e => { V.filterType = e.target.value; renderSide(); } }, opt('', '유형 전체', V.filterType), TYPES.map(t => opt(t, t, V.filterType))),
      el('select', { 'aria-label': '상태', onchange: e => { V.filterState = e.target.value; renderSide(); } }, opt('', '상태 전체', V.filterState), opt('미처리', '미처리', V.filterState), STATES.map(s => opt(s, s, V.filterState))),
      canWrite ? el('button', { class: 'btn small', onclick: () => openMemoModal({ pos: '전체' }) }, '원고 전체 메모') : null),
    el('div', { class: 'memolist', id: 'memolist' },
      list.length ? list.map(m => memoCard(m, canWrite)) : el('div', { class: 'empty' }, d.memos.length ? '조건에 맞는 메모가 없습니다.' : (canWrite ? '아직 메모가 없습니다. 고칠 문구를 드래그해 보세요.' : '메모가 없습니다.')),
      d.prev && d.prev.length ? el('details', { class: 'prevbox' }, el('summary', null, `이전 판 메모 ${d.prev.length}건 (반영 확인용)`),
        d.prev.map(m => el('div', { class: 'memo s-' + m.state },
          el('div', { class: 'mh' }, el('span', { class: 'tag gray' }, m.edName), el('span', null, m.pos === '전체' ? '원고 전체' : `${m.page}쪽`), el('span', { class: 'tag' }, m.type), el('span', { class: STATE_TAG[m.state] || 'tag' }, m.state)),
          fixLine(m), m.note ? el('div', { class: 'note' }, m.note) : null,
          m.reason ? el('div', { class: 'reason' }, '처리 의견: ' + m.reason) : null))) : null),
    actionBar());
  if (V.focus) {
    const c = side.querySelector(`.memo[data-mid="${CSS.escape(V.focus)}"]`);
    if (c) c.classList.add('focus');
  }
}

function fixLine(m) {
  if (!m.before && !m.after) return null;
  if (m.before && m.after) return el('div', { class: 'fix' }, el('del', null, m.before), ' → ', el('ins', null, m.after));
  if (m.before) return el('div', { class: 'fix' }, el('del', null, m.before), m.pos === '문구' && !m.note ? ' (삭제)' : '');
  return el('div', { class: 'fix' }, '추가: ', el('ins', null, m.after));
}

function memoCard(m, canWrite) {
  const isAdmin = S.me.role === '관리자';
  const done = m.state === '반영' || m.state === '미반영';
  const loc = m.pos === '전체' ? '원고 전체' : m.pos === '쪽' ? `${m.page}쪽 전체` : `${m.page}쪽 · ${m.pos}`;
  const card = el('div', { class: `memo s-${m.state}`, 'data-mid': m.id },
    el('div', { class: 'mh' },
      el('span', { class: 'num' + (done ? ' done' : ''), onclick: () => focusMemo(m.id) }, V.numbers[m.id]),
      el('span', { class: 'loc', onclick: () => focusMemo(m.id) }, loc),
      m.carried ? el('span', { class: 'tag warn' }, '이전 판에서 이월') : null,
      el('span', { class: 'tag' }, m.type),
      el('span', { class: STATE_TAG[m.state] || 'tag' }, m.state),
      el('span', { class: 'tag gray' }, '담당 ' + m.owner)),
    fixLine(m),
    m.note ? el('div', { class: 'note' }, m.note) : null,
    el('div', { class: 'by' }, `${m.author} (${roleLabel(m.role)}) · ${m.time}`),
    (m.reason || m.state !== '접수') ? el('div', { class: 'reason' }, `${m.state}${m.handler ? ' · ' + m.handler : ''}${m.handled ? ' · ' + m.handled : ''}`, m.reason ? el('div', null, m.reason) : null) : null,
    m.replies.length ? el('div', { class: 'replies' }, m.replies.map(r => el('div', { class: 'reply' }, el('b', null, `${r.author}(${roleLabel(r.role)})`), ` ${r.text} `, el('span', { class: 'muted' }, r.time)))) : null);
  if (canWrite) {
    const acts = el('div', { class: 'acts' });
    const replyBox = el('div', { class: 'hidden', style: 'width:100%' });
    const rInput = el('textarea', { maxlength: 1000, placeholder: '답글', style: 'min-height:44px' });
    const rBtn = el('button', { class: 'btn small primary' }, '답글 저장');
    rBtn.addEventListener('click', () => busy(rBtn, async () => {
      if (!needName()) return;
      if (!rInput.value.trim()) return;
      await post('reply.add', { memoId: m.id, text: rInput.value });
      toast('답글을 남겼습니다.');
      await refreshDoc();
    }).catch(() => { }));
    replyBox.append(rInput, el('div', { style: 'margin-top:4px' }, rBtn));
    acts.append(el('button', { class: 'linkbtn', onclick: () => { replyBox.classList.toggle('hidden'); rInput.focus(); } }, '답글'));
    if (m.canEdit) {
      acts.append(el('button', { class: 'linkbtn', onclick: () => openMemoModal({ memo: m }) }, '고치기'));
      const del = el('button', { class: 'linkbtn', style: 'color:var(--bad)' }, '지우기');
      del.addEventListener('click', () => {
        if (!confirm('이 메모를 지울까요?')) return;
        busy(del, async () => { await post('memo.delete', { memoId: m.id }); toast('메모를 지웠습니다.'); await refreshDoc(); }).catch(() => { });
      });
      acts.append(del);
    }
    card.append(acts, replyBox);
    if (isAdmin) card.append(adminMemoControls(m, refreshDoc));
  }
  return card;
}

function adminMemoControls(m, after) {
  const st = el('select', { 'aria-label': '처리 상태' }, STATES.map(s => opt(s, s, m.state)));
  const ow = el('select', { 'aria-label': '담당' }, OWNERS.map(s => opt(s, '담당: ' + s, m.owner)));
  const rs = el('input', { type: 'text', value: m.reason, maxlength: 1000, placeholder: '처리 의견 (미반영이면 사유 필수)' });
  const save = el('button', { class: 'btn small primary' }, '처리 저장');
  save.addEventListener('click', () => busy(save, async () => {
    if (!needName()) return;
    await post('memo.process', { memoId: m.id, state: st.value, owner: ow.value, reason: rs.value });
    toast('처리 상태를 저장했습니다.');
    await after();
  }).catch(() => { }));
  return el('div', { class: 'admin' }, st, ow, el('div', { class: 'wide' }, rs), el('div', { class: 'wide' }, save));
}

function actionBar() {
  const d = V.doc, st = d.status, role = S.me.role;
  const info = [];
  if (st.confirms.length) info.push(`확인 ${st.confirms.length}명: ${st.confirms.join(', ')}`);
  if (st.editors.length) info.push(`편집위원 검토 완료: ${st.editors.join(', ')}`);
  if (st.approval) info.push(`${st.approval.kind}: ${st.approval.name} (${st.approval.time})`);
  if (st.final) info.push(`인쇄 확정: ${st.final.name} (${st.final.time})`);
  const bar = el('div', { class: 'actionbar' }, el('div', { class: 'info' }, stageBadge(st), ' ', info.join(' · ') || '아직 확인 기록이 없습니다.'));
  if (!d.file) { bar.append(el('div', { class: 'muted' }, 'PDF가 등록되면 확인할 수 있습니다.')); return bar; }
  if (!d.editable) { bar.append(el('div', { class: 'muted' }, '검토가 끝난 판입니다 (읽기 전용).')); return bar; }
  const btn = (label, cls, fn) => { const b = el('button', { class: 'btn ' + cls }, label); b.addEventListener('click', () => busy(b, fn).catch(() => { })); return b; };
  const check = async (kind, msg) => {
    if (!needName()) return;
    await post('check.add', { ed: S.ed, id: d.row.id, kind });
    toast(msg);
    await refreshDoc();
  };
  if (role === '일반') bar.append(btn('확인 완료 OK', 'ok', () => check('확인', '확인을 기록했습니다. 고맙습니다!')));
  if (role === '편집위원') bar.append(btn('편집위원 검토 완료', 'ok', () => check('편집위원 검토 완료', '편집위원 검토 완료를 기록했습니다.')));
  if (role === '집필자') {
    bar.append(el('button', { class: 'btn', onclick: () => openMemoModal({ pos: '전체', type: '내용' }) }, '수정 요청하기'));
    if (st.approval && st.approval.kind === '집필자 승인') bar.append(el('span', { class: 'tag ok' }, '✔ 승인하셨습니다'));
    else bar.append(el('button', { class: 'btn ok', onclick: () => approveModal('집필자 승인') }, '최종 승인 OK'));
  }
  if (role === '관리자') {
    if (!st.approval) bar.append(el('button', { class: 'btn ok', onclick: () => approveModal('대리 승인') }, '대리 승인'));
    else bar.append(btn('승인 취소', 'danger', async () => { if (confirm('승인을 취소할까요?')) await check('승인 취소', '승인을 취소했습니다.'); }));
    if (!st.final) bar.append(btn('인쇄 확정', 'primary', async () => { if (confirm('이 원고를 인쇄 확정할까요?')) await check('인쇄 확정', '인쇄 확정했습니다.'); }));
    else bar.append(btn('인쇄 확정 취소', 'danger', async () => { if (confirm('인쇄 확정을 취소할까요?')) await check('인쇄 확정 취소', '인쇄 확정을 취소했습니다.'); }));
  }
  return bar;
}

function approveModal(kind) {
  if (!needName()) return;
  const d = V.doc, r = d.row;
  const open = d.memos.filter(m => m.state === '접수' || m.state === '보류').length;
  const items = [
    ['title', '① 제목·부제가 맞습니다', `목차 표기: ${r.title}`],
    ['byline', '② 이름·소속·직위가 맞습니다', `목차 표기: ${[r.org, r.author].filter(Boolean).join(' ') || '—'}`],
    ['caption', '③ 사진 캡션이 맞습니다', '', '사진 없음'],
    ['portrait', '④ 사진 속 학생 초상권 동의를 받았습니다', '', '해당 없음'],
    ['content', '⑤ 내용을 최종 확인했습니다', '']
  ];
  const state = {};
  const ok = el('button', { class: 'btn ok', disabled: true }, kind === '대리 승인' ? '대리 승인' : '최종 승인 OK');
  const refresh = () => { ok.disabled = !items.every(([k]) => state[k]); };
  const list = el('div', { class: 'checklist' }, items.map(([k, label, hint, na]) => {
    const cb = el('input', { type: 'checkbox' });
    const naCb = na ? el('input', { type: 'checkbox' }) : null;
    cb.addEventListener('change', () => { if (cb.checked && naCb) naCb.checked = false; state[k] = cb.checked ? 'ok' : (naCb && naCb.checked ? 'na' : ''); refresh(); });
    if (naCb) naCb.addEventListener('change', () => { if (naCb.checked) cb.checked = false; state[k] = naCb.checked ? 'na' : (cb.checked ? 'ok' : ''); refresh(); });
    return el('label', null, cb, el('span', null, label, hint ? el('span', { class: 'hint' }, hint) : null),
      naCb ? el('span', { class: 'na', onclick: e => e.stopPropagation() }, naCb, na) : null);
  }));
  ok.addEventListener('click', () => busy(ok, async () => {
    await post('check.add', { ed: S.ed, id: r.id, kind, checklist: state });
    close();
    toast(kind === '대리 승인' ? '대리 승인했습니다.' : '승인했습니다. 고맙습니다!');
    await refreshDoc();
  }).catch(() => { }));
  const close = modal(el('div', null,
    el('h2', null, kind === '대리 승인' ? '대리 승인' : '집필자 최종 승인'),
    el('div', { class: 'muted' }, `${r.id}. ${r.title} · ${edById(S.ed)?.name || ''}`),
    el('p', null, kind === '대리 승인' ? '집필자를 대신해 아래 항목을 확인했습니다.' : `${getName()} 선생님, 아래 항목을 확인해 주세요.`),
    list,
    open ? el('div', { class: 'warnbox' }, `아직 처리되지 않은 메모가 ${open}건 있습니다. 승인은 할 수 있지만, 관리자 현황판에 '미처리 메모 ${open}건'으로 함께 표시됩니다.`) : null,
    el('div', { class: 'row' }, el('button', { class: 'btn', onclick: () => close() }, '취소'), ok)));
}

async function refreshDoc() {
  if (!V.doc) return;
  const id = V.doc.row.id;
  const d = await get('doc', { ed: S.ed, id, device: DEVICE });
  if (!V.doc || V.doc.row.id !== id) return;
  const keyChanged = (d.file && d.file.key) !== (V.doc.file && V.doc.file.key);
  V.doc = d;
  if (keyChanged) { route(); return; }
  renderSide();
  drawMarks();
}

async function pollDoc() {
  if (document.visibilityState !== 'visible' || document.querySelector('.modal-back')) return;
  const side = $('#side');
  if (side && [...side.querySelectorAll('textarea, input[type=text]')].some(i => i.value.trim() || document.activeElement === i)) return;
  try { await refreshDoc(); } catch (e) { /* 다음 번에 다시 */ }
}

// ───────────── 관리자: 현황판 ─────────────

function viewDashboard() {
  const rows = S.rows;
  const total = rows.length;
  const count = s => rows.filter(r => r.stage === s).length;
  const doneCount = count('승인') + count('인쇄 확정');
  const now = Date.now();
  const stale = rows.filter(r => r.hasFile && r.stage !== '승인' && r.stage !== '인쇄 확정' &&
    now - Date.parse(((r.last || r.linked || '').replace(' ', 'T')) || 0) > 3 * 86400000);
  const unopened = rows.filter(r => r.linkOpened === false);
  const noLink = rows.filter(r => r.linkOpened === undefined && !r.proxy);
  const tableBox = el('div');
  let filter = '';
  const drawTable = () => {
    const list = filter === '편집위원' ? rows.filter(r => r.editors.length) : filter === '정체' ? stale : filter === '미열람' ? unopened : filter ? rows.filter(r => r.stage === filter) : rows;
    tableBox.replaceChildren(el('div', { class: 'tblwrap' }, el('table', { class: 'tbl' },
      el('thead', null, el('tr', null, ['번호', '제목', '집필자', '단계', '메모(미처리)', '확인', '편집위원', '최근 활동', '집필자 링크'].map(h => el('th', null, h)))),
      el('tbody', null, list.map(r => el('tr', { class: 'click', onclick: () => { location.hash = '#/doc/' + encodeURIComponent(r.id); } },
        el('td', { class: 'num' }, r.id), el('td', null, short(r.title, 34)), el('td', null, r.author),
        el('td', null, stageBadge(r)), el('td', null, r.memos ? `${r.memos} (${r.open})` : '—'),
        el('td', null, r.confirms.length || '—'), el('td', null, r.editors.length ? r.editors.join(', ') : '—'),
        el('td', { class: 'nowrap' }, r.last || '—'),
        el('td', null, r.proxy ? el('span', { class: 'tag gray' }, '대리 승인') : r.linkOpened === true ? el('span', { class: 'tag ok' }, '열람') : r.linkOpened === false ? el('span', { class: 'tag bad' }, '미열람') : el('span', { class: 'tag gray' }, '링크 없음'))))))));
  };
  const tile = (label, n, key, color) => el('div', { class: 'stat', style: color ? `border-left:4px solid ${color}` : '', onclick: () => { filter = filter === key ? '' : key; drawTable(); } }, el('b', null, n), el('span', null, label));
  const parts = [...new Set(rows.map(r => r.part))];
  const probs = S.issues.filter(i => !['자동 연결', '직접 연결', '연결 필요'].includes(i.kind));
  const syncBtn = el('button', { class: 'btn small' }, '지금 폴더 확인');
  syncBtn.addEventListener('click', () => busy(syncBtn, async () => {
    const r = await post('admin.sync', { ed: S.ed });
    toast(syncMsg(r));
    await loadInit(); viewDashboard();
  }).catch(() => { }));
  const ed = edById(S.ed);
  app().replaceChildren(el('main', null,
    el('div', { class: 'card' },
      el('h2', null, `현황판 · ${ed ? ed.name : ''}`, ed && dday(ed.deadline) ? el('span', { class: 'dday', style: 'margin-left:8px;font-size:12px' }, dday(ed.deadline)) : null),
      el('div', { class: 'stats' }, el('div', { class: 'stat' }, el('b', null, total), el('span', null, '전체 원고')),
        STAGES.slice().reverse().map(s => tile(STAGE_LABEL[s] || s, count(s), s, STAGE_COLOR[s])),
        tile('편집위원 검토 완료', rows.filter(r => r.editors.length).length, '편집위원', '#5f7fa8')),
      el('div', { class: 'bar' }, STAGES.slice().reverse().map(s => el('i', { style: `width:${total ? count(s) / total * 100 : 0}%;background:${STAGE_COLOR[s]}`, title: `${s} ${count(s)}` }))),
      el('div', { class: 'muted', style: 'margin-top:4px' }, `승인·인쇄 확정 ${doneCount} / ${total} (${total ? Math.round(doneCount / total * 100) : 0}%)`),
      el('div', { class: 'partbars' }, parts.map(p => {
        const pr = rows.filter(r => r.part === p);
        const ok = pr.filter(r => r.stage === '승인' || r.stage === '인쇄 확정').length;
        return [el('div', null, p), el('div', { class: 'bar' }, el('i', { style: `width:${pr.length ? ok / pr.length * 100 : 0}%;background:${STAGE_COLOR['승인']}` })), el('div', { class: 'muted' }, `${ok}/${pr.length}`)];
      }))),
    (stale.length || unopened.length || noLink.length) ? el('div', { class: 'card warnbox', style: 'margin-top:0' },
      stale.length ? el('div', null, `⚠ 3일 이상 활동 없는 원고 ${stale.length}편 `, el('button', { class: 'linkbtn', onclick: () => { filter = '정체'; drawTable(); } }, '보기')) : null,
      unopened.length ? el('div', null, `⚠ 집필자 링크를 아직 열어 보지 않은 원고 ${unopened.length}편 `, el('button', { class: 'linkbtn', onclick: () => { filter = '미열람'; drawTable(); } }, '보기')) : null,
      noLink.length ? el('div', null, `⚠ 집필자 링크가 없는 원고 ${noLink.length}편 — 링크 관리에서 발급하세요.`) : null) : null,
    unlinkedCard(),
    el('div', { class: 'card' },
      el('h2', null, 'PDF 폴더 점검'),
      el('div', { class: 'muted' }, `마지막 확인: ${S.lastSync || '아직 없음'} · 매시간 자동으로 확인하고, 화면을 열 때도 5분마다 다시 확인합니다. `, syncBtn),
      probs.length ? el('div', { class: 'tblwrap', style: 'margin-top:8px;max-height:260px' }, el('table', { class: 'tbl' },
        el('thead', null, el('tr', null, ['종류', '원고', '파일명', '내용'].map(h => el('th', null, h)))),
        el('tbody', null, probs.map(i => el('tr', null, el('td', null, el('span', { class: i.kind === '미등록' ? 'tag gray' : 'tag bad' }, i.kind)), el('td', null, i.id || '—'), el('td', null, i.file || '—'), el('td', null, i.text))))))
        : el('p', { class: 'muted' }, '점검에서 찾은 문제가 없습니다.'),
      linkedBox()),
    el('div', { class: 'card' }, el('h2', null, '원고별 현황'), el('div', { class: 'muted', style: 'margin-bottom:8px' }, '위 숫자 상자를 누르면 그 단계만 모아 봅니다. 줄을 누르면 원고가 열립니다.'), tableBox)));
  drawTable();
  autoMatch();
}

function syncMsg(r) {
  return `PDF ${r.files}개 연결, 점검 ${r.issues}건` + (r.autoLinked ? ` · 자동 연결 ${r.autoLinked}개` : '') + (r.unlinked ? ` · 번호 못 찾은 PDF ${r.unlinked}개` : '');
}

// ───────────── 관리자: 번호 없는 PDF 연결 ─────────────
// 파일명이 번호로 시작하지 않는 PDF는 서버가 파일명(집필자·소속·제목)으로 먼저 찾고,
// 못 찾은 것은 이 화면이 PDF 첫 쪽 글을 읽어 서버에 보내 다시 찾습니다. 그래도 못 찾으면 관리자가 고릅니다.

const AM = { running: false, line: '', failed: new Set() };

function codeOptions(cands, sel) {
  const label = r => `${r.id} · ${short(r.title, 22)} · ${short(r.author, 10)}`;
  const c = (cands || []).map(rowById).filter(Boolean);
  return [opt('', '— 원고 고르기 —', sel),
    c.length ? el('optgroup', { label: '찾은 후보' }, c.map(r => opt(r.id, label(r), sel))) : null,
    el('optgroup', { label: '전체 원고' }, S.rows.map(r => opt(r.id, label(r), c.some(x => x.id === sel) ? null : sel))),
    el('optgroup', { label: '그 밖' }, opt('__none', '원고가 아님 (점검에서 빼기)', sel))];
}

function linkControls(item, isLinked) {
  const ed = edById(S.ed);
  if (!ed || ed.state !== '진행 중') return el('span', { class: 'muted' }, '끝난 판');
  const sel = el('select', { 'aria-label': '연결할 원고' }, codeOptions(item.cands, isLinked ? (item.code || '__none') : ((item.cands || [])[0] || '')));
  const btn = el('button', { class: 'btn small' }, isLinked ? '바꾸기' : '연결');
  btn.addEventListener('click', () => busy(btn, async () => {
    if (!sel.value) throw new ApiError('연결할 원고를 골라 주세요.');
    const code = sel.value === '__none' ? '' : sel.value;
    if (isLinked && code === (item.code || '')) throw new ApiError('지금 연결과 같습니다.');
    await post('admin.linkFile', { ed: S.ed, file: item.file, code });
    toast(code ? `${code}번에 연결하고 파일 이름 앞에 번호를 붙였습니다.` : '원고가 아닌 파일로 정해 점검에서 뺐습니다.');
    await loadInit(); viewDashboard();
  }).catch(() => { }));
  return el('div', { class: 'linkpick' }, sel, btn);
}

function driveLink(item) {
  return el('a', { href: 'https://drive.google.com/file/d/' + encodeURIComponent(item.file) + '/view', target: '_blank', rel: 'noopener', title: '드라이브에서 열어 보기' }, item.name);
}

function unlinkedCard() {
  const ul = S.unlinked || [];
  if (!ul.length) return null;
  const waiting = ul.filter(u => !u.tried && !AM.failed.has(u.file)).length;
  return el('div', { class: 'card warnbox', style: 'margin-top:0' },
    el('h2', null, `번호를 찾지 못한 PDF ${ul.length}개`),
    el('div', null, '파일 이름이 원고 번호로 시작하지 않고, 이름만으로는 어느 원고인지 확실하지 않은 PDF입니다. ',
      waiting ? '이 화면이 PDF 첫 쪽을 읽어 제목·집필자로 찾는 중입니다. 찾으면 파일 이름 앞에 번호를 붙여 바로 연결합니다.' : '아래에서 원고를 골라 [연결]을 눌러 주세요. 파일 이름 앞에 번호가 자동으로 붙습니다.'),
    el('div', { id: 'amline', class: 'muted', style: 'margin:6px 0' }, AM.running ? AM.line : ''),
    el('div', { class: 'tblwrap', style: 'max-height:320px' }, el('table', { class: 'tbl' },
      el('thead', null, el('tr', null, ['파일', '자동 찾기', '연결할 원고'].map(h => el('th', null, h)))),
      el('tbody', null, ul.map(u => el('tr', null,
        el('td', null, driveLink(u), el('div', { class: 'muted' }, `${u.mb}MB`)),
        el('td', { class: 'nowrap' }, u.tried ? el('span', { class: 'tag gray' }, (u.cands || []).length ? '후보만 찾음' : '못 찾음') : AM.failed.has(u.file) ? el('span', { class: 'tag bad' }, '읽기 실패') : el('span', { class: 'tag' }, '읽는 중')),
        el('td', null, linkControls(u, false))))))));
}

function linkedBox() {
  const ln = S.linked || [];
  if (!ln.length) return null;
  const how = l => l.by === '직접' ? '직접 고름' : l.by === '내용' ? 'PDF 내용' : '파일명';
  return el('details', { class: 'prevbox' },
    el('summary', null, `자동·직접 연결한 PDF ${ln.length}개 — 잘못 연결됐으면 여기서 바꿉니다`),
    el('div', { class: 'tblwrap', style: 'margin-top:8px;max-height:320px' }, el('table', { class: 'tbl' },
      el('thead', null, el('tr', null, ['지금 파일 이름', '원래 이름', '찾은 방법', '연결 원고'].map(h => el('th', null, h)))),
      el('tbody', null, ln.map(l => el('tr', null,
        el('td', null, driveLink(l)), el('td', { class: 'muted' }, l.from),
        el('td', null, el('span', { class: l.by === '직접' ? 'tag' : 'tag ok' }, how(l)), el('div', { class: 'muted' }, l.by === '직접' ? '' : l.why)),
        el('td', null, linkControls(l, true))))))));
}

/** 번호 없는 PDF를 엽니다. 큰 파일도 읽는 쪽에 필요한 조각만 받습니다. */
async function openUnlinkedPdf(fileId) {
  const lib = await loadPdfjs();
  const ed = S.ed;
  const first = await get('admin.pdfFile', { ed, file: fileId, part: 0 });
  const CH = first.chunk;
  const parts = new Map([[0, Promise.resolve(b64ToBytes(first.data))]]);
  const part = i => {
    if (!parts.has(i)) parts.set(i, get('admin.pdfFile', { ed, file: fileId, part: i }).then(d => b64ToBytes(d.data)));
    return parts.get(i);
  };
  const opts = { cMapUrl: PDFJS + 'cmaps/', cMapPacked: true, standardFontDataUrl: PDFJS + 'standard_fonts/' };
  if (first.parts === 1) return lib.getDocument({ data: (await part(0)).slice(), ...opts });
  const tr = new lib.PDFDataRangeTransport(first.size, (await part(0)).slice());
  tr.requestDataRange = (begin, end) => {
    (async () => {
      const out = new Uint8Array(end - begin);
      for (let i = Math.floor(begin / CH); i * CH < end; i++) {
        const c = await part(i);
        const a = Math.max(begin, i * CH), b = Math.min(end, i * CH + c.length);
        out.set(c.subarray(a - i * CH, b - i * CH), a - begin);
      }
      tr.onDataRange(begin, out);
    })().catch(e => console.warn('PDF 조각 받기 실패', e));
  };
  return lib.getDocument({ range: tr, disableAutoFetch: true, disableStream: true, rangeChunkSize: 65536, ...opts });
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('시간 초과')), ms); })]).finally(() => clearTimeout(t));
}

/** 한 쪽씩 읽어 서버에 보내고, 원고를 찾으면 멈춥니다(최대 3쪽). 찾은 번호를 돌려줍니다. */
async function matchByContent(ed, u) {
  const task = await openUnlinkedPdf(u.file);
  try {
    const pdf = await withTimeout(task.promise, 120000);
    const last = Math.min(3, pdf.numPages);
    let text = '';
    for (let p = 1; p <= last; p++) {
      const tc = await withTimeout(pdf.getPage(p).then(pg => pg.getTextContent()), 120000);
      text += tc.items.map(i => i.str).join(' ') + '\n';
      if (p < last && text.replace(/\s/g, '').length < 20) continue; // 거의 빈 쪽(표지 사진 등)이면 다음 쪽까지 읽고 묻습니다.
      const r = await post('admin.matchFile', { ed, file: u.file, text: text.slice(0, 6000) });
      if (r.code || r.gone) return r.code || '';
    }
    return '';
  } finally {
    task.destroy();
  }
}

async function autoMatch() {
  if (AM.running || !S.me || S.me.role !== '관리자') return;
  const ed = edById(S.ed);
  if (!ed || ed.state !== '진행 중') return;
  const todo = (S.unlinked || []).filter(u => !u.tried && !AM.failed.has(u.file));
  if (!todo.length) return;
  AM.running = true;
  const show = t => { AM.line = t; const n = document.getElementById('amline'); if (n) n.textContent = t; };
  let linked = 0;
  try {
    for (let i = 0; i < todo.length; i++) {
      const u = todo[i];
      show(`PDF 첫 쪽을 읽는 중… (${i + 1}/${todo.length}) ${u.name}`);
      try { if (await matchByContent(ed.id, u)) linked++; } catch (e) { console.warn(e); AM.failed.add(u.file); }
    }
    if (linked) await post('admin.sync', { ed: ed.id });
  } finally {
    AM.running = false; show('');
  }
  try { await loadInit(); } catch (e) { return; }
  if (parseHash().parts.join('/') === 'admin') viewDashboard();
  if (linked) toast(`PDF 내용으로 ${linked}개를 찾아 연결했습니다.`);
}

// ───────────── 관리자: 메모 관리 ─────────────

const MF = { id: '', type: '', state: '미처리', owner: '', q: '' };
let adminMemos = [];

async function viewAdminMemos() {
  app().replaceChildren(el('main', null, el('div', { class: 'card empty' }, '메모를 불러오는 중…')));
  adminMemos = await get('admin.memos', { ed: S.ed });
  const box = el('div');
  const draw = () => {
    const q = MF.q.trim().toLowerCase();
    const list = sortMemos(adminMemos).filter(m => (!MF.id || m.docId === MF.id) && (!MF.type || m.type === MF.type) && (!MF.owner || m.owner === MF.owner) &&
      (!MF.state || (MF.state === '미처리' ? (m.state === '접수' || m.state === '보류') : m.state === MF.state)) &&
      (!q || [m.before, m.after, m.note, m.author, m.reason].join(' ').toLowerCase().includes(q)));
    box.replaceChildren(el('div', { class: 'muted', style: 'margin:6px 0' }, `${list.length}건 / 전체 ${adminMemos.length}건`),
      list.length ? el('div', { class: 'tblwrap' }, el('table', { class: 'tbl' },
        el('thead', null, el('tr', null, ['원고', '위치', '유형', '수정 전 → 수정 후 / 의견', '작성', '답글', '상태', '담당', '처리 의견', ''].map(h => el('th', null, h)))),
        el('tbody', null, list.map(m => memoRow(m, draw))))) : el('div', { class: 'empty' }, '조건에 맞는 메모가 없습니다.'));
  };
  const ids = [...new Set(adminMemos.map(m => m.docId))].sort((a, b) => (rowById(a)?.seq || 0) - (rowById(b)?.seq || 0));
  app().replaceChildren(el('main', null, el('div', { class: 'card' },
    el('h2', null, `메모 관리 · ${edById(S.ed)?.name || ''}`),
    el('div', { class: 'filters' },
      el('select', { onchange: e => { MF.id = e.target.value; draw(); } }, opt('', '원고 전체', MF.id), ids.map(id => opt(id, `${id}. ${short(rowById(id)?.title, 18)}`, MF.id))),
      el('select', { onchange: e => { MF.type = e.target.value; draw(); } }, opt('', '유형 전체', MF.type), TYPES.map(t => opt(t, t, MF.type))),
      el('select', { onchange: e => { MF.state = e.target.value; draw(); } }, opt('', '상태 전체', MF.state), opt('미처리', '미처리(접수·보류)', MF.state), STATES.map(s => opt(s, s, MF.state))),
      el('select', { onchange: e => { MF.owner = e.target.value; draw(); } }, opt('', '담당 전체', MF.owner), OWNERS.map(o => opt(o, o, MF.owner))),
      el('input', { type: 'text', placeholder: '내용 검색', value: MF.q, oninput: debounce(e => { MF.q = e.target.value; draw(); }, 200) })),
    el('div', { class: 'muted' }, '상태·담당·처리 의견을 고친 뒤 [저장]을 누르세요. 미반영은 사유가 필요합니다.'),
    box)));
  draw();
}

function sortMemos(list) {
  return list.slice().sort((a, b) => (rowById(a.docId)?.seq || 0) - (rowById(b.docId)?.seq || 0) || (a.page || 0) - (b.page || 0) ||
    ((a.anchor && a.anchor[0] ? a.anchor[0][1] : 0) - (b.anchor && b.anchor[0] ? b.anchor[0][1] : 0)));
}

function memoRow(m, redraw) {
  const st = el('select', null, STATES.map(s => opt(s, s, m.state)));
  const ow = el('select', null, OWNERS.map(s => opt(s, s, m.owner)));
  const rs = el('input', { type: 'text', value: m.reason, maxlength: 1000, placeholder: '미반영이면 사유' });
  const save = el('button', { class: 'btn small primary' }, '저장');
  save.addEventListener('click', () => busy(save, async () => {
    if (!needName()) return;
    await post('memo.process', { memoId: m.id, state: st.value, owner: ow.value, reason: rs.value });
    Object.assign(m, { state: st.value, owner: ow.value, reason: rs.value });
    toast('저장했습니다.');
    redraw();
  }).catch(() => { }));
  const r = rowById(m.docId);
  return el('tr', null,
    el('td', { class: 'num' }, m.docId, el('div', { class: 'muted', style: 'font-weight:400' }, short(r?.title, 14))),
    el('td', { class: 'nowrap' }, m.pos === '전체' ? '전체' : `${m.page}쪽`, el('div', { class: 'muted' }, m.pos === '전체' ? '' : m.pos), m.carried ? el('span', { class: 'tag warn' }, '이월') : null),
    el('td', null, el('span', { class: 'tag' }, m.type)),
    el('td', { style: 'min-width:220px' }, fixLine(m), m.note ? el('div', { class: 'note', style: 'white-space:pre-wrap' }, m.note) : null),
    el('td', { class: 'muted' }, `${m.author}(${roleLabel(m.role)})`, el('br'), m.time),
    el('td', null, m.replies.length ? el('span', { title: m.replies.map(x => `${x.author}: ${x.text}`).join('\n') }, m.replies.length) : '—'),
    el('td', null, st), el('td', null, ow), el('td', { style: 'min-width:160px' }, rs),
    el('td', { class: 'nowrap' }, save, ' ', el('a', { class: 'btn small', href: `#/doc/${encodeURIComponent(m.docId)}?m=${encodeURIComponent(m.id)}` }, '보기')));
}

// ───────────── 관리자: 수정 지시서 ─────────────

const XF = { target: '업체', states: { '접수': true, '보류': true, '반영': false, '미반영': false }, sort: '목차' };

async function viewExport() {
  app().replaceChildren(el('main', null, el('div', { class: 'card empty' }, '메모를 불러오는 중…')));
  adminMemos = await get('admin.memos', { ed: S.ed });
  const ed = edById(S.ed);
  const preview = el('div');
  const pick = () => {
    let list = adminMemos.filter(m => XF.states[m.state]);
    if (XF.target === '업체') list = list.filter(m => m.owner === '업체');
    if (XF.target === '집필자') list = list.filter(m => m.owner === '집필자');
    list = sortMemos(list);
    if (XF.sort === '유형') list.sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || (rowById(a.docId)?.seq || 0) - (rowById(b.docId)?.seq || 0));
    return list;
  };
  const toRows = list => list.map((m, i) => {
    const r = rowById(m.docId) || {};
    return { '순번': i + 1, '원고': m.docId, '제목': r.title || '', '집필자': r.author || '', '쪽': m.pos === '전체' ? '전체' : m.page, '위치': m.pos,
      '유형': m.type, '수정 전': m.before, '수정 후': m.after, '의견': m.note, '담당': m.owner, '상태': m.state, '처리 의견': m.reason, '작성자': m.author, '작성 시각': m.time };
  });
  const cols = ['순번', '원고', '쪽', '유형', '수정 전', '수정 후', '의견', '담당', '상태'];
  const draw = () => {
    const rows = toRows(pick());
    const head = el('div', null, el('h2', null, `『전남광주교육 동행』 수정 지시서 · ${ed ? ed.name : ''}`),
      el('div', { class: 'muted' }, `대상: ${XF.target === '업체' ? '디자인 업체' : XF.target === '집필자' ? '집필자별' : '전체'} · ${rows.length}건 · ${new Date().toLocaleDateString('ko-KR')}`));
    if (!rows.length) return preview.replaceChildren(head, el('div', { class: 'empty' }, '내보낼 메모가 없습니다.'));
    let body;
    if (XF.target === '집필자') {
      const groups = {};
      rows.forEach(r => { (groups[r['원고']] = groups[r['원고']] || []).push(r); });
      body = Object.keys(groups).map(id => {
        const r = rowById(id) || {};
        return el('div', { style: 'margin-top:14px;break-inside:avoid' }, el('h3', null, `${id}. ${r.title || ''} — ${[r.org, r.author].filter(Boolean).join(' ')}`), table(groups[id]));
      });
    } else body = table(rows);
    preview.replaceChildren(head, body);
  };
  const table = rows => el('div', { class: 'tblwrap' }, el('table', { class: 'tbl' },
    el('thead', null, el('tr', null, cols.map(c => el('th', null, c)))),
    el('tbody', null, rows.map(r => el('tr', null, cols.map(c => el('td', { style: c === '수정 전' ? 'color:var(--bad)' : c === '수정 후' ? 'color:var(--ok);font-weight:500' : '' }, r[c]))))))) ;
  const xlsxBtn = el('button', { class: 'btn primary' }, '엑셀 내려받기');
  xlsxBtn.addEventListener('click', () => busy(xlsxBtn, async () => {
    const rows = toRows(pick());
    if (!rows.length) { toast('내보낼 메모가 없습니다.', true); return; }
    await loadScript(XLSX_URL);
    const ws = window.XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [6, 7, 30, 10, 6, 6, 10, 30, 30, 36, 9, 7, 24, 10, 16].map(w => ({ wch: w }));
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '수정 지시서');
    saveXlsx(wb, `동행_수정지시서_${ed ? ed.name : ''}_${XF.target}_${today()}.xlsx`.replace(/\s+/g, ''));
  }).catch(() => { }));
  app().replaceChildren(el('main', null,
    el('div', { class: 'card noprint' },
      el('h2', null, '수정 지시서 내보내기'),
      el('div', { class: 'formgrid' },
        el('div', null, el('label', { class: 'f' }, '대상'), el('div', { class: 'types' },
          [['업체', '디자인 업체용 (오탈자·표기·사진·디자인)'], ['집필자', '집필자별 (내용·사실 확인)'], ['전체', '전체']].map(([v, l]) =>
            el('label', null, el('input', { type: 'radio', name: 'xt', value: v, checked: XF.target === v, onchange: () => { XF.target = v; draw(); } }), l)))),
        el('div', null, el('label', { class: 'f' }, '포함할 상태'), el('div', { class: 'types' },
          STATES.map(s => el('label', null, el('input', { type: 'checkbox', checked: XF.states[s], onchange: e => { XF.states[s] = e.target.checked; draw(); } }), s)))),
        el('div', null, el('label', { class: 'f' }, '정렬'), el('div', { class: 'types' },
          ['목차', '유형'].map(v => el('label', null, el('input', { type: 'radio', name: 'xs', value: v, checked: XF.sort === v, onchange: () => { XF.sort = v; draw(); } }), v + ' 순서'))))),
      el('div', { style: 'margin-top:12px;display:flex;gap:8px;flex-wrap:wrap' }, xlsxBtn, el('button', { class: 'btn', onclick: () => window.print() }, '인쇄 · PDF로 저장')),
      el('div', { class: 'muted', style: 'margin-top:6px' }, '담당은 메모 유형에 따라 자동으로 정해지고, 메모 관리에서 바꿀 수 있습니다. PDF는 인쇄 창에서 "PDF로 저장"을 고르세요.')),
    el('div', { class: 'card' }, preview)));
  draw();
}

function saveXlsx(wb, filename) {
  const data = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = el('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function loadScript(src) {
  return new Promise((res, rej) => {
    if ([...document.scripts].some(s => s.src === src)) return res();
    const s = el('script', { src });
    s.onload = res; s.onerror = () => rej(new Error('엑셀 도구를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
    document.head.append(s);
  });
}

// ───────────── 관리자: 판 관리 ─────────────

function viewEditions() {
  const eds = S.editions.slice().reverse();
  const fName = el('input', { type: 'text', placeholder: '예) 최종고, 1차 교정지', maxlength: 40 });
  const fFolder = el('input', { type: 'text', placeholder: 'https://drive.google.com/drive/folders/…' });
  const fDeadline = el('input', { type: 'date' });
  const fCarry = el('input', { type: 'checkbox', checked: true });
  const create = el('button', { class: 'btn primary' }, '새 판 만들기');
  create.addEventListener('click', () => busy(create, async () => {
    if (S.current && !confirm('새 판을 만들면 지금 진행 중인 판은 종료(읽기 전용)됩니다. 계속할까요?')) return;
    const r = await post('admin.edAdd', { name: fName.value, folder: fFolder.value, deadline: fDeadline.value, carry: fCarry.checked });
    toast(`「${fName.value}」 판을 만들었습니다. PDF ${r.files}개 연결${r.carried ? `, 메모 ${r.carried}건 이월` : ''}`);
    await loadInit(r.id);
    viewEditions();
  }).catch(() => { }));
  app().replaceChildren(el('main', null,
    el('div', { class: 'card' },
      el('h2', null, '판 목록'),
      el('p', { class: 'muted' }, '판은 검토 단계입니다 (최종고 → 1차 교정지 → 2차 교정지 …). 진행 중인 판은 하나뿐이고, 끝난 판은 기록으로 남아 위쪽 판 선택에서 볼 수 있습니다. 집필자 링크는 판이 바뀌어도 그대로입니다.'),
      eds.length ? el('div', { class: 'tblwrap' }, el('table', { class: 'tbl' },
        el('thead', null, el('tr', null, ['판', '이름', 'PDF 폴더', '마감일', '상태', ''].map(h => el('th', null, h)))),
        el('tbody', null, eds.map(edRow)))) : el('div', { class: 'empty' }, '아직 판이 없습니다. 아래에서 첫 판을 만드세요.')),
    el('div', { class: 'card' },
      el('h2', null, '새 판 만들기'),
      el('div', { class: 'formgrid' },
        el('div', null, el('label', { class: 'f' }, '판 이름'), fName),
        el('div', null, el('label', { class: 'f' }, 'PDF 폴더 링크 (선생님 드라이브)'), fFolder),
        el('div', null, el('label', { class: 'f' }, '검토 마감일'), fDeadline)),
      el('label', { style: 'display:flex;gap:6px;align-items:center;margin-top:10px' }, fCarry, '지금 판의 미처리 메모(접수·보류)를 새 판으로 이월'),
      el('div', { class: 'muted', style: 'margin:6px 0 10px' }, 'PDF는 이름을 바꾸지 않고 올려도 됩니다. 이름이 원고 번호로 시작하면(예: 17_홍길동.pdf · 청05_광양.pdf · 기획1_인터뷰.pdf) 바로 연결하고, 아니면 파일 이름·PDF 첫 쪽으로 원고를 찾아 이름 앞에 번호를 붙입니다.'),
      create)));
}

function edRow(e) {
  const name = el('input', { type: 'text', value: e.name, maxlength: 40 });
  const folder = el('input', { type: 'text', value: e.folder });
  const deadline = el('input', { type: 'date', value: e.deadline });
  const state = el('select', null, opt('진행 중', '진행 중', e.state), opt('종료', '종료', e.state));
  const save = el('button', { class: 'btn small primary' }, '저장');
  save.addEventListener('click', () => busy(save, async () => {
    await post('admin.edUpdate', { ed: e.id, name: name.value, folder: folder.value, deadline: deadline.value, state: state.value });
    toast('저장했습니다.');
    await loadInit(); viewEditions();
  }).catch(() => { }));
  const sync = el('button', { class: 'btn small' }, '폴더 확인');
  sync.addEventListener('click', () => busy(sync, async () => {
    const r = await post('admin.sync', { ed: e.id });
    toast(syncMsg(r));
    S.dirty = true;
  }).catch(() => { }));
  return el('tr', null, el('td', { class: 'num' }, e.id), el('td', null, name), el('td', { style: 'min-width:220px' }, folder, e.folder ? el('a', { href: e.folder, target: '_blank', rel: 'noopener', class: 'muted' }, '폴더 열기') : null),
    el('td', null, deadline), el('td', null, state), el('td', { class: 'nowrap' }, save, ' ', sync));
}

// ───────────── 관리자: 링크 관리 ─────────────

const LKF = { kind: '', q: '' };

async function viewLinks() {
  app().replaceChildren(el('main', null, el('div', { class: 'card empty' }, '링크를 불러오는 중…')));
  let links = await get('admin.links');
  const base = location.origin + location.pathname;
  const url = t => `${base}?k=${t}`;
  const box = el('div');
  const draw = () => {
    const q = LKF.q.trim().toLowerCase();
    const list = links.filter(l => (!LKF.kind || l.kind === LKF.kind) && (!q || [l.name, l.targets.join(' ')].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => (a.state === '중지') - (b.state === '중지') || ['관리자', '편집위원', '일반', '집필자'].indexOf(a.kind) - ['관리자', '편집위원', '일반', '집필자'].indexOf(b.kind) ||
        (rowById(a.targets[0])?.seq || 0) - (rowById(b.targets[0])?.seq || 0));
    box.replaceChildren(el('div', { class: 'tblwrap' }, el('table', { class: 'tbl' },
      el('thead', null, el('tr', null, ['종류', '받는 사람', '대상 원고', '링크', '열람', '승인', '상태', ''].map(h => el('th', null, h)))),
      el('tbody', null, list.map(l => {
        const approved = l.targets.filter(id => ['승인', '인쇄 확정'].includes(rowById(id)?.stage)).length;
        const copy = el('button', { class: 'btn small', onclick: async () => { await copyText(url(l.token)); toast('링크를 복사했습니다.'); } }, '복사');
        const stop = el('button', { class: 'btn small' + (l.state === '중지' ? '' : ' danger') }, l.state === '중지' ? '다시 사용' : '중지');
        stop.addEventListener('click', () => busy(stop, async () => {
          await post('admin.linkState', { token: l.token, state: l.state === '중지' ? '사용' : '중지' });
          links = await get('admin.links'); draw();
        }).catch(() => { }));
        const re = el('button', { class: 'btn small' }, '재발급');
        re.addEventListener('click', () => {
          if (!confirm('새 링크를 만들고 지금 링크는 중지합니다. 받는 사람에게 새 링크를 다시 보내야 합니다. 계속할까요?')) return;
          busy(re, async () => {
            const r = await post('admin.reissue', { token: l.token });
            if (r.self) { alert('관리자 링크가 바뀌었습니다. 새 링크로 이동합니다. 새 주소를 즐겨찾기에 저장하세요.'); location.href = url(r.token); return; }
            links = await get('admin.links'); draw(); toast('재발급했습니다.');
          }).catch(() => { });
        });
        return el('tr', { style: l.state === '중지' ? 'opacity:.5' : '' },
          el('td', null, el('span', { class: l.kind === '관리자' ? 'tag bad' : l.kind === '집필자' ? 'tag' : 'tag ok' }, l.kind)),
          el('td', null, l.name),
          el('td', null, l.targets.length ? l.targets.map(id => el('div', { class: 'nowrap' }, `${id}. ${short(rowById(id)?.title, 16)}`)) : '전체'),
          el('td', { style: 'min-width:200px' }, el('div', { class: 'linkcell' }, url(l.token)), copy),
          el('td', { class: 'nowrap' }, l.opens ? `${l.opens}회` : el('span', { class: 'tag bad' }, '미열람'), el('div', { class: 'muted' }, l.lastOpen)),
          el('td', null, l.kind === '집필자' ? `${approved}/${l.targets.length}` : '—'),
          el('td', null, l.state),
          el('td', { class: 'nowrap' }, stop, ' ', l.state === '중지' ? null : re));
      })))));
  };
  const issue = el('button', { class: 'btn primary' }, '집필자 링크 일괄 발급');
  issue.addEventListener('click', () => busy(issue, async () => {
    const r = await post('admin.issueLinks');
    toast(`새 링크 ${r.created}개, 추가 연결 ${r.extended}개` + (r.skipped && r.skipped.length ? ` · 받는 사람 미입력으로 건너뜀: ${r.skipped.join(', ')}` : ''));
    links = await get('admin.links'); draw();
  }).catch(() => { }));
  const xlsx = el('button', { class: 'btn' }, '링크 엑셀 내려받기');
  xlsx.addEventListener('click', () => busy(xlsx, async () => {
    await loadScript(XLSX_URL);
    const rows = links.filter(l => l.state !== '중지').map(l => ({
      '종류': l.kind, '받는 사람': l.name, '대상 원고': l.targets.join(', '),
      '원고 제목': l.targets.map(id => rowById(id)?.title || '').join(' / '), '링크': url(l.token), '열람 수': l.opens
    }));
    const ws = window.XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [8, 16, 14, 50, 70, 8].map(w => ({ wch: w }));
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '링크');
    saveXlsx(wb, `동행_검토실_링크_${today()}.xlsx`);
  }).catch(() => { }));
  const aKind = el('select', null, ['집필자', '편집위원', '일반', '관리자'].map(k => opt(k, k, '집필자')));
  const aName = el('input', { type: 'text', placeholder: '받는 사람 (예: 지도교사 ○○○)', maxlength: 40 });
  const aTargets = el('input', { type: 'text', placeholder: '대상 원고 번호 (집필자만, 예: 50, 43)' });
  const add = el('button', { class: 'btn small' }, '링크 추가');
  add.addEventListener('click', () => busy(add, async () => {
    await post('admin.addLink', { kind: aKind.value, name: aName.value, targets: aTargets.value });
    aName.value = ''; aTargets.value = '';
    links = await get('admin.links'); draw(); toast('링크를 추가했습니다.');
  }).catch(() => { }));
  app().replaceChildren(el('main', null,
    el('div', { class: 'card' },
      el('h2', null, '링크 관리'),
      el('p', { class: 'muted' }, '집필자 링크는 원고 탭의 "링크 받는 사람"(비어 있으면 집필자)별로 하나씩 만들어집니다. 학생 원고는 먼저 원고 탭에 지도교사 이름을 적은 뒤 발급하세요. 권두·권말처럼 승인 방식이 "대리"인 원고는 링크 없이 관리자가 대리 승인합니다.'),
      el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, issue, xlsx),
      el('div', { class: 'warnbox' }, '관리자 링크를 가진 사람은 모든 기록을 보고 고칠 수 있습니다. 관리자 링크는 공유하지 마세요.')),
    el('div', { class: 'card' },
      el('div', { class: 'filters' },
        el('select', { onchange: e => { LKF.kind = e.target.value; draw(); } }, opt('', '종류 전체', LKF.kind), ['관리자', '편집위원', '일반', '집필자'].map(k => opt(k, k, LKF.kind))),
        el('input', { type: 'text', placeholder: '받는 사람·원고 번호 검색', value: LKF.q, oninput: debounce(e => { LKF.q = e.target.value; draw(); }, 200) })),
      box),
    el('div', { class: 'card' },
      el('h2', null, '링크 하나 추가'),
      el('div', { class: 'formgrid' }, el('div', null, el('label', { class: 'f' }, '종류'), aKind), el('div', null, el('label', { class: 'f' }, '받는 사람'), aName), el('div', null, el('label', { class: 'f' }, '대상 원고'), aTargets)),
      el('div', { style: 'margin-top:10px' }, add))));
  draw();
}

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); }
  catch (e) {
    const ta = el('textarea', { style: 'position:fixed;left:-9999px' }, t);
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
}

start();
