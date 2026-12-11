/**
 * 『전남광주교육 동행』 창간호 원고 검토실 — 데이터 창구(API)
 *
 * '동행 원고 검토실 기록' 시트 > 확장 프로그램 > Apps Script 의 Code.gs 에
 * 이 파일 전체를 붙여 넣습니다. 화면(index.html)은 GitHub Pages에 있고,
 * 이 스크립트는 JSON만 돌려줍니다.
 *
 * 처음 한 번: 함수 목록에서 setup 을 골라 [실행] → 권한 승인.
 * 배포: 배포 → 새 배포 → 웹 앱 (실행: 나 / 액세스: 모든 사용자)
 * 코드를 고친 뒤: 배포 → 배포 관리 → 연필 → 버전: 새 버전 → 배포 (주소 유지)
 */

const TZ = 'Asia/Seoul';
const CHUNK_BYTES = 4 * 1024 * 1024; // PDF를 4MB씩 나눠 보냅니다.
const SYNC_EVERY_MIN = 5;             // 화면을 열 때 폴더를 다시 확인하는 최소 간격(분)

const TAB = {
  BOOK: '원고', ED: '판', FILE: '파일', MEMO: '메모', REPLY: '답글',
  CHECK: '확인', LINK: '링크', CONF: '설정', ISSUE: '점검'
};

const HEAD = {
  '원고': ['순번', '대단원', '코너', '세부', '원고번호', '제목', '집필자', '소속', '승인 방식', '링크 받는 사람', '비고'],
  '판': ['판ID', '판 이름', 'PDF 폴더', '마감일', '상태', '만든 시각'],
  '파일': ['판ID', '원고번호', '파일ID', '파일명', '크기(MB)', '수정 시각', '연결 시각'],
  '메모': ['메모ID', '판ID', '원고번호', '쪽', '위치', '앵커', '수정 전', '수정 후', '의견', '유형', '담당', '상태',
    '작성자', '역할', '기기ID', '작성 시각', '처리 의견', '처리자', '처리 시각', '이월 원본'],
  '답글': ['답글ID', '메모ID', '내용', '작성자', '역할', '기기ID', '작성 시각'],
  '확인': ['기록ID', '판ID', '원고번호', '종류', '이름', '역할', '체크리스트', '의견', '미처리 메모', '시각', '기기ID'],
  '링크': ['토큰', '종류', '대상 원고', '표시 이름', '상태', '발급 시각', '최근 열람', '열람 수'],
  '설정': ['항목', '값', '설명'],
  '점검': ['시각', '판ID', '종류', '원고번호', '파일명', '내용']
};

const CONF_DEFAULTS = [
  ['검토실 이름', '『전남광주교육 동행』 창간호 원고 검토실', '화면 맨 위에 보이는 이름'],
  ['사이트 주소', '', 'GitHub Pages 주소 (예: https://kuro095-gif.github.io/donghaeng-review/). 시트 메뉴에서 관리자 링크를 보여 줄 때 씁니다.'],
  ['용량 경고(MB)', 30, '이보다 큰 PDF는 점검 탭에 표시합니다.'],
  ['문의', '', '화면 아래에 보이는 문의처 (예: 교육연구정보원 ○○○)']
];

const ROLE = { ADMIN: '관리자', EDITOR: '편집위원', AUTHOR: '집필자', GUEST: '일반' };
const MEMO_TYPES = ['오탈자', '표기', '사실 확인', '사진·캡션', '내용', '디자인'];
const MEMO_STATES = ['접수', '반영', '미반영', '보류'];
const MEMO_OWNERS = ['업체', '집필자', '편집위원회'];
const MEMO_POS = ['문구', '영역', '쪽', '전체'];
const CHECK_KINDS = {
  '관리자': ['대리 승인', '승인 취소', '인쇄 확정', '인쇄 확정 취소'],
  '편집위원': ['편집위원 검토 완료'],
  '집필자': ['집필자 승인', '확인'],
  '일반': ['확인']
};
const CHECKLIST_KEYS = ['title', 'byline', 'caption', 'portrait', 'content'];

// ───────────────────────── 요청 처리 ─────────────────────────

function doGet(e) {
  return respond_(handle_((e && e.parameter) || {}, false));
}

function doPost(e) {
  let p;
  try {
    p = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return respond_({ ok: false, message: '요청 형식이 잘못되었습니다.' });
  }
  return respond_(handle_(p, true));
}

function respond_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

const ROUTES_ = {
  'init': { fn: apiInit_ },
  'doc': { fn: apiDoc_ },
  'pdf': { fn: apiPdf_ },
  'memo.add': { fn: apiMemoAdd_, post: true },
  'memo.edit': { fn: apiMemoEdit_, post: true },
  'memo.delete': { fn: apiMemoDelete_, post: true },
  'reply.add': { fn: apiReplyAdd_, post: true },
  'check.add': { fn: apiCheckAdd_, post: true },
  'memo.process': { fn: apiMemoProcess_, post: true, admin: true },
  'admin.memos': { fn: apiAdminMemos_, admin: true },
  'admin.links': { fn: apiAdminLinks_, admin: true },
  'admin.issueLinks': { fn: apiAdminIssueLinks_, post: true, admin: true },
  'admin.addLink': { fn: apiAdminAddLink_, post: true, admin: true },
  'admin.linkState': { fn: apiAdminLinkState_, post: true, admin: true },
  'admin.reissue': { fn: apiAdminReissue_, post: true, admin: true },
  'admin.edAdd': { fn: apiAdminEdAdd_, post: true, admin: true },
  'admin.edUpdate': { fn: apiAdminEdUpdate_, post: true, admin: true },
  'admin.sync': { fn: apiAdminSync_, post: true, admin: true },
  'admin.pdfFile': { fn: apiAdminPdfFile_, admin: true },
  'admin.matchFile': { fn: apiAdminMatchFile_, post: true, admin: true },
  'admin.linkFile': { fn: apiAdminLinkFile_, post: true, admin: true }
};

function handle_(p, isPost) {
  try {
    const route = ROUTES_[p.action];
    if (!route) return { ok: false, message: '알 수 없는 요청입니다.' };
    if (route.post && !isPost) return { ok: false, message: '잘못된 요청 방식입니다.' };
    const me = auth_(p.k);
    if (!me) {
      return { ok: false, code: 'NO_TOKEN', message: '링크가 올바르지 않거나 사용이 중지되었습니다. 받은 링크를 다시 확인해 주세요.' };
    }
    if (route.admin && me.role !== ROLE.ADMIN) return { ok: false, message: '관리자만 할 수 있습니다.' };
    return { ok: true, data: route.fn(p, me) };
  } catch (err) {
    if (err && err.userMessage) return { ok: false, message: err.userMessage };
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, message: '서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' };
  }
}

function fail_(msg) {
  const e = new Error(msg);
  e.userMessage = msg;
  throw e;
}

// ───────────────────────── 화면용 API ─────────────────────────

/** 첫 화면: 내 역할, 판 목록, 원고 목록과 진행 상태 */
function apiInit_(p, me) {
  touchLink_(me);
  const eds = editions_();
  const cur = currentEd_(eds);
  const ed = eds.filter(e => e.id === String(p.ed || ''))[0] || cur || eds[eds.length - 1] || null;
  if (ed && cur && ed.id === cur.id) maybeSync_(ed);

  const toc = toc_().filter(r => canSee_(me, r.id));
  const st = ed ? statusMap_(ed.id) : {};
  const out = {
    me: { role: me.role, name: me.name, targets: me.targets },
    title: String(conf_('검토실 이름') || '원고 검토실'),
    contact: String(conf_('문의') || ''),
    editions: eds.map(pubEd_),
    current: cur ? cur.id : '',
    ed: ed ? ed.id : '',
    rows: toc.map(r => Object.assign(pubRow_(r), st[r.id] || emptyStatus_()))
  };
  if (me.role === ROLE.ADMIN && ed) {
    out.issues = read_(TAB.ISSUE).filter(i => String(i['판ID']) === ed.id).map(i => ({
      time: time_(i['시각']), kind: str_(i['종류']), id: str_(i['원고번호']), file: str_(i['파일명']), text: str_(i['내용'])
    }));
    out.lastSync = lastSync_(ed.id);
    const fm = fmGet_(ed.id);
    const fileName = {};
    read_(TAB.FILE).filter(f => String(f['판ID']) === ed.id).forEach(f => { fileName[str_(f['파일ID'])] = str_(f['파일명']); });
    out.unlinked = fm.unlinked.map(u => {
      const t = fm.tried[u.i];
      const tried = !!(t && t.u === u.u);
      return { file: u.i, name: u.n, mb: u.mb, tried: tried, cands: tried ? t.c : [] };
    });
    out.linked = Object.keys(fm.links).map(fid => {
      const l = fm.links[fid];
      return { file: fid, code: l.c, name: fileName[fid] || l.f, from: l.f, by: l.b, why: l.w };
    });
    const opened = {};
    read_(TAB.LINK).forEach(l => {
      if (l['종류'] !== ROLE.AUTHOR || l['상태'] === '중지') return;
      splitIds_(l['대상 원고']).forEach(id => {
        opened[id] = opened[id] || Number(l['열람 수']) > 0;
      });
    });
    out.rows.forEach(r => {
      r.linkOpened = r.proxy ? null : (r.id in opened ? opened[r.id] : undefined);
    });
  }
  return out;
}

/** 원고 1편: 파일 정보, 이 판의 메모·답글·확인 기록, 다른 판 메모 */
function apiDoc_(p, me) {
  const id = String(p.id || '');
  if (!canSee_(me, id)) fail_('이 링크로는 볼 수 없는 원고입니다.');
  const ed = editions_().filter(e => e.id === String(p.ed || ''))[0];
  if (!ed) fail_('판을 찾지 못했습니다. 화면을 새로 고쳐 주세요.');
  const row = toc_().filter(r => r.id === id)[0];
  if (!row) fail_('목차에 없는 원고입니다.');

  const file = read_(TAB.FILE).filter(f => String(f['판ID']) === ed.id && idOf_(f['원고번호']) === id)[0];
  const replies = read_(TAB.REPLY);
  const memos = read_(TAB.MEMO).filter(m => idOf_(m['원고번호']) === id && m['상태'] !== '삭제');
  const eds = editions_();
  const edName = {};
  eds.forEach(e => { edName[e.id] = e.name; });
  const device = String(p.device || '');

  const checks = read_(TAB.CHECK).filter(c => String(c['판ID']) === ed.id && idOf_(c['원고번호']) === id);
  return {
    row: pubRow_(row),
    ed: pubEd_(ed),
    editable: ed.state === '진행 중',
    file: file ? { name: str_(file['파일명']), sizeMB: Number(file['크기(MB)']) || 0, updated: time_(file['수정 시각']), key: str_(file['파일ID']).slice(-6) + '_' + time_(file['수정 시각']) } : null,
    memos: memos.filter(m => String(m['판ID']) === ed.id).map(m => pubMemo_(m, replies, device, me)),
    prev: memos.filter(m => String(m['판ID']) !== ed.id).map(m => {
      const o = pubMemo_(m, replies, device, me);
      o.edName = edName[String(m['판ID'])] || String(m['판ID']);
      return o;
    }),
    checks: checks.map(pubCheck_),
    status: statusFrom_(file, memos.filter(m => String(m['판ID']) === ed.id), checks)
  };
}

/** PDF를 나눠서 보냅니다 (base64). part=0부터 parts-1까지 */
function apiPdf_(p, me) {
  const id = String(p.id || '');
  if (!canSee_(me, id)) fail_('이 링크로는 볼 수 없는 원고입니다.');
  const edId = String(p.ed || '');
  const f = read_(TAB.FILE).filter(x => String(x['판ID']) === edId && idOf_(x['원고번호']) === id)[0];
  if (!f) fail_('이 원고의 PDF가 아직 등록되지 않았습니다.');
  return pdfChunk_(str_(f['파일ID']), p.part);
}

/** 드라이브 파일을 CHUNK_BYTES씩 잘라 part번째 조각을 base64로 돌려줍니다. */
function pdfChunk_(fid, partRaw) {
  const size = DriveApp.getFileById(fid).getSize();
  const parts = Math.max(1, Math.ceil(size / CHUNK_BYTES));
  const part = Math.max(0, parseInt(partRaw, 10) || 0);
  if (part >= parts) fail_('잘못된 요청입니다.');
  const start = part * CHUNK_BYTES;
  const end = Math.min(size, start + CHUNK_BYTES) - 1;
  let bytes = null;
  try {
    const res = UrlFetchApp.fetch(
      'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fid) + '?alt=media&supportsAllDrives=true',
      { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + start + '-' + end }, muteHttpExceptions: true });
    const code = res.getResponseCode();
    if (code === 206) bytes = res.getContent();
    else if (code === 200) bytes = res.getContent().slice(start, end + 1);
  } catch (err) {
    console.warn('Drive API 범위 읽기 실패, 전체 읽기로 바꿉니다: ' + err);
  }
  if (!bytes) bytes = DriveApp.getFileById(fid).getBlob().getBytes().slice(start, end + 1);
  return { part: part, parts: parts, size: size, chunk: CHUNK_BYTES, data: Utilities.base64Encode(bytes) };
}

function apiMemoAdd_(p, me) {
  const ctx = writable_(p, me, true);
  const type = String(p.type || '');
  if (MEMO_TYPES.indexOf(type) < 0) fail_('메모 유형을 골라 주세요.');
  const pos = MEMO_POS.indexOf(String(p.pos)) >= 0 ? String(p.pos) : '쪽';
  const page = pos === '전체' ? '' : int_(p.page, 1, 5000);
  if (pos !== '전체' && !page) fail_('쪽 번호가 올바르지 않습니다.');
  const anchor = (pos === '문구' || pos === '영역') ? anchor_(p.anchor) : '';
  if ((pos === '문구' || pos === '영역') && !anchor) fail_('메모 위치를 다시 지정해 주세요.');
  const before = clip_(p.before, 500);
  const after = clip_(p.after, 500);
  const note = clip_(p.note, 2000);
  if (!before && !after && !note) fail_('메모 내용을 적어 주세요.');
  const name = nameOf_(p, me);
  const id = newId_('M');
  withLock_(() => {
    append_(TAB.MEMO, {
      '메모ID': id, '판ID': ctx.ed.id, '원고번호': ctx.id, '쪽': page, '위치': pos, '앵커': anchor,
      '수정 전': before, '수정 후': after, '의견': note, '유형': type, '담당': defaultOwner_(type), '상태': '접수',
      '작성자': name, '역할': me.role, '기기ID': clip_(p.device, 60), '작성 시각': new Date()
    });
  });
  return { id: id };
}

function apiMemoEdit_(p, me) {
  return withLock_(() => {
    const m = memoById_(p.memoId);
    const ctx = writable_({ ed: m['판ID'], id: idOf_(m['원고번호']) }, me, false);
    if (!ctx) fail_('수정할 수 없습니다.');
    if (me.role !== ROLE.ADMIN && !(isMine_(m, p) && m['상태'] === '접수')) {
      fail_('내가 쓴 메모 가운데 아직 처리되지 않은 것만 고칠 수 있습니다.');
    }
    const type = String(p.type || m['유형']);
    if (MEMO_TYPES.indexOf(type) < 0) fail_('메모 유형을 골라 주세요.');
    const upd = { '유형': type, '수정 전': clip_(p.before, 500), '수정 후': clip_(p.after, 500), '의견': clip_(p.note, 2000) };
    if (!upd['수정 전'] && !upd['수정 후'] && !upd['의견']) fail_('메모 내용을 적어 주세요.');
    if (type !== m['유형'] && m['상태'] === '접수') upd['담당'] = defaultOwner_(type);
    setCells_(TAB.MEMO, m._row, upd);
    return { id: str_(m['메모ID']) };
  });
}

function apiMemoDelete_(p, me) {
  return withLock_(() => {
    const m = memoById_(p.memoId);
    writable_({ ed: m['판ID'], id: idOf_(m['원고번호']) }, me, false);
    if (me.role !== ROLE.ADMIN) {
      const hasReply = read_(TAB.REPLY).some(r => str_(r['메모ID']) === str_(m['메모ID']));
      if (!isMine_(m, p) || m['상태'] !== '접수' || hasReply) {
        fail_('내가 쓴 메모 가운데 답글이 없고 아직 처리되지 않은 것만 지울 수 있습니다.');
      }
    }
    setCells_(TAB.MEMO, m._row, { '상태': '삭제', '처리자': nameOf_(p, me), '처리 시각': new Date() });
    return { id: str_(m['메모ID']) };
  });
}

function apiReplyAdd_(p, me) {
  const text = clip_(p.text, 1000);
  if (!text) fail_('답글 내용을 적어 주세요.');
  const name = nameOf_(p, me);
  const id = newId_('R');
  withLock_(() => {
    const m = memoById_(p.memoId);
    writable_({ ed: m['판ID'], id: idOf_(m['원고번호']) }, me, false);
    append_(TAB.REPLY, {
      '답글ID': id, '메모ID': str_(m['메모ID']), '내용': text, '작성자': name, '역할': me.role,
      '기기ID': clip_(p.device, 60), '작성 시각': new Date()
    });
  });
  return { id: id };
}

/** 확인 OK, 편집위원 검토 완료, 집필자 승인, 대리 승인, 승인 취소, 인쇄 확정(취소) */
function apiCheckAdd_(p, me) {
  const kind = String(p.kind || '');
  if ((CHECK_KINDS[me.role] || []).indexOf(kind) < 0) fail_('이 링크로는 할 수 없는 일입니다.');
  const ctx = writable_(p, me, true);
  let checklist = '';
  if (kind === '집필자 승인' || kind === '대리 승인') {
    const c = (p.checklist && typeof p.checklist === 'object') ? p.checklist : {};
    const clean = {};
    CHECKLIST_KEYS.forEach(k => {
      const v = String(c[k] || '');
      const allowNA = (k === 'caption' || k === 'portrait');
      if (!(v === 'ok' || (allowNA && v === 'na'))) fail_('확인 항목을 모두 체크해 주세요.');
      clean[k] = v;
    });
    checklist = JSON.stringify(clean);
  }
  const name = nameOf_(p, me);
  const open = read_(TAB.MEMO).filter(m => String(m['판ID']) === ctx.ed.id && idOf_(m['원고번호']) === ctx.id &&
    (m['상태'] === '접수' || m['상태'] === '보류')).length;
  withLock_(() => {
    append_(TAB.CHECK, {
      '기록ID': newId_('C'), '판ID': ctx.ed.id, '원고번호': ctx.id, '종류': kind, '이름': name, '역할': me.role,
      '체크리스트': checklist, '의견': clip_(p.note, 500), '미처리 메모': open, '시각': new Date(), '기기ID': clip_(p.device, 60)
    });
  });
  return { openMemos: open };
}

// ───────────────────────── 관리자 API ─────────────────────────

/** 메모 처리: 상태·담당·처리 의견 */
function apiMemoProcess_(p, me) {
  return withLock_(() => {
    const m = memoById_(p.memoId);
    const upd = {};
    if (p.state !== undefined) {
      if (MEMO_STATES.indexOf(String(p.state)) < 0) fail_('처리 상태가 올바르지 않습니다.');
      upd['상태'] = String(p.state);
    }
    if (p.owner !== undefined) {
      if (MEMO_OWNERS.indexOf(String(p.owner)) < 0) fail_('담당이 올바르지 않습니다.');
      upd['담당'] = String(p.owner);
    }
    if (p.reason !== undefined) upd['처리 의견'] = clip_(p.reason, 1000);
    const state = upd['상태'] || m['상태'];
    const reason = upd['처리 의견'] !== undefined ? upd['처리 의견'] : str_(m['처리 의견']);
    if (state === '미반영' && !reason) fail_('미반영 사유를 처리 의견에 적어 주세요.');
    upd['처리자'] = nameOf_(p, me);
    upd['처리 시각'] = new Date();
    setCells_(TAB.MEMO, m._row, upd);
    return { id: str_(m['메모ID']) };
  });
}

/** 한 판의 메모 전체 (메모 관리·수정 지시서용) */
function apiAdminMemos_(p, me) {
  const edId = String(p.ed || '');
  const replies = read_(TAB.REPLY);
  return read_(TAB.MEMO)
    .filter(m => String(m['판ID']) === edId && m['상태'] !== '삭제')
    .map(m => {
      const o = pubMemo_(m, replies, '', me);
      o.docId = idOf_(m['원고번호']);
      return o;
    });
}

function apiAdminLinks_(p, me) {
  return read_(TAB.LINK).map(l => ({
    token: str_(l['토큰']), kind: str_(l['종류']), targets: splitIds_(l['대상 원고']), name: str_(l['표시 이름']),
    state: str_(l['상태']) || '사용', issued: time_(l['발급 시각']), lastOpen: time_(l['최근 열람']), opens: Number(l['열람 수']) || 0
  }));
}

/** 집필자 링크 일괄 발급: 아직 링크가 없는 원고를 '링크 받는 사람'(없으면 집필자)별로 묶어 발급 */
function apiAdminIssueLinks_(p, me) {
  return withLock_(() => {
    const links = read_(TAB.LINK);
    const active = links.filter(l => l['상태'] !== '중지');
    const covered = {};
    active.filter(l => l['종류'] === ROLE.AUTHOR).forEach(l => splitIds_(l['대상 원고']).forEach(id => { covered[id] = true; }));
    const groups = {};
    const order = [];
    const skipped = [];
    toc_().forEach(r => {
      if (r.proxy || covered[r.id]) return;
      const who = (r.linkTo || r.author || '').trim();
      if (!who || /입력\s*필요/.test(who)) { skipped.push(r.id); return; }
      if (!groups[who]) { groups[who] = []; order.push(who); }
      groups[who].push(r.id);
    });
    let created = 0, extended = 0;
    order.forEach(who => {
      const same = active.filter(l => l['종류'] === ROLE.AUTHOR && str_(l['표시 이름']) === who)[0];
      if (same) {
        const ids = splitIds_(same['대상 원고']).concat(groups[who]);
        setCells_(TAB.LINK, same._row, { '대상 원고': ids.join(', ') });
        extended++;
      } else {
        append_(TAB.LINK, newLink_(ROLE.AUTHOR, groups[who], who));
        created++;
      }
    });
    const hasKind = k => active.some(l => l['종류'] === k);
    if (!hasKind(ROLE.EDITOR)) { append_(TAB.LINK, newLink_(ROLE.EDITOR, [], '편집위원 공통')); created++; }
    if (!hasKind(ROLE.GUEST)) { append_(TAB.LINK, newLink_(ROLE.GUEST, [], '일반 공통')); created++; }
    return { created: created, extended: extended, skipped: skipped };
  });
}

/** 링크 하나 직접 추가 (관리자 추가, 편집위원 개인 링크 등) */
function apiAdminAddLink_(p, me) {
  const kind = String(p.kind || '');
  if ([ROLE.ADMIN, ROLE.EDITOR, ROLE.AUTHOR, ROLE.GUEST].indexOf(kind) < 0) fail_('링크 종류가 올바르지 않습니다.');
  const name = clip_(p.name, 40);
  if (!name) fail_('받는 사람(표시 이름)을 적어 주세요.');
  let ids = [];
  if (kind === ROLE.AUTHOR) {
    const known = {};
    toc_().forEach(r => { known[r.id] = true; });
    ids = splitIds_(p.targets).map(normId_).filter(Boolean);
    if (!ids.length) fail_('집필자 링크는 대상 원고 번호가 필요합니다. 예) 17, 청05');
    const bad = ids.filter(id => !known[id]);
    if (bad.length) fail_('목차에 없는 원고 번호: ' + bad.join(', '));
  }
  return withLock_(() => {
    const link = newLink_(kind, ids, name);
    append_(TAB.LINK, link);
    return { token: link['토큰'] };
  });
}

function apiAdminLinkState_(p, me) {
  return withLock_(() => {
    const l = linkByToken_(p.token);
    const state = String(p.state) === '중지' ? '중지' : '사용';
    if (state === '중지' && l['종류'] === ROLE.ADMIN && activeAdminCount_() <= 1) fail_('마지막 관리자 링크는 중지할 수 없습니다.');
    setCells_(TAB.LINK, l._row, { '상태': state });
    return { token: str_(l['토큰']), state: state };
  });
}

/** 재발급: 예전 링크는 중지하고 같은 대상으로 새 링크를 만듭니다. */
function apiAdminReissue_(p, me) {
  return withLock_(() => {
    const l = linkByToken_(p.token);
    const link = newLink_(str_(l['종류']), splitIds_(l['대상 원고']), str_(l['표시 이름']));
    append_(TAB.LINK, link);
    setCells_(TAB.LINK, l._row, { '상태': '중지' });
    return { token: link['토큰'], self: str_(l['토큰']) === me.token };
  });
}

/** 새 판 만들기: 지금 진행 중인 판은 종료하고, 원하면 미처리 메모를 이월합니다. */
function apiAdminEdAdd_(p, me) {
  const name = clip_(p.name, 40);
  if (!name) fail_('판 이름을 적어 주세요. 예) 1차 교정지');
  const folder = folderId_(p.folder);
  if (!folder) fail_('PDF 폴더 링크가 올바르지 않습니다. 구글 드라이브 폴더 주소를 붙여 넣어 주세요.');
  checkFolder_(folder);
  const deadline = deadline_(p.deadline);
  let carried = 0;
  const newId = withLock_(() => {
    const eds = editions_();
    const prev = currentEd_(eds);
    let n = 0;
    eds.forEach(e => { const m = e.id.match(/^E(\d+)$/); if (m) n = Math.max(n, +m[1]); });
    const id = 'E' + (n + 1);
    eds.forEach(e => { if (e.state === '진행 중') setCells_(TAB.ED, e.row, { '상태': '종료' }); });
    append_(TAB.ED, { '판ID': id, '판 이름': name, 'PDF 폴더': 'https://drive.google.com/drive/folders/' + folder, '마감일': deadline, '상태': '진행 중', '만든 시각': new Date() });
    if (prev && p.carry) {
      read_(TAB.MEMO).filter(m => String(m['판ID']) === prev.id && (m['상태'] === '접수' || m['상태'] === '보류')).forEach(m => {
        const o = {};
        HEAD['메모'].forEach(h => { o[h] = m[h]; });
        o['메모ID'] = newId_('M');
        o['판ID'] = id;
        o['상태'] = '접수';
        o['처리 의견'] = ''; o['처리자'] = ''; o['처리 시각'] = '';
        o['이월 원본'] = str_(m['메모ID']);
        append_(TAB.MEMO, o);
        carried++;
      });
    }
    return id;
  });
  const ed = editions_().filter(e => e.id === newId)[0];
  const r = sync_(ed);
  return { id: newId, carried: carried, files: r.files, issues: r.issues.filter(i => INFO_KINDS.indexOf(i[0]) < 0).length };
}

function apiAdminEdUpdate_(p, me) {
  return withLock_(() => {
    const eds = editions_();
    const ed = eds.filter(e => e.id === String(p.ed || ''))[0];
    if (!ed) fail_('판을 찾지 못했습니다.');
    const upd = {};
    if (p.name !== undefined) {
      const name = clip_(p.name, 40);
      if (!name) fail_('판 이름을 적어 주세요.');
      upd['판 이름'] = name;
    }
    if (p.folder !== undefined) {
      const f = folderId_(p.folder);
      if (!f) fail_('PDF 폴더 링크가 올바르지 않습니다.');
      checkFolder_(f);
      upd['PDF 폴더'] = 'https://drive.google.com/drive/folders/' + f;
    }
    if (p.deadline !== undefined) upd['마감일'] = deadline_(p.deadline);
    if (p.state !== undefined) {
      const s = String(p.state) === '진행 중' ? '진행 중' : '종료';
      if (s === '진행 중') eds.forEach(e => { if (e.id !== ed.id && e.state === '진행 중') setCells_(TAB.ED, e.row, { '상태': '종료' }); });
      upd['상태'] = s;
    }
    setCells_(TAB.ED, ed.row, upd);
    if (upd['PDF 폴더']) PropertiesService.getScriptProperties().deleteProperty('SYNC_' + ed.id);
    return { id: ed.id };
  });
}

function apiAdminSync_(p, me) {
  const ed = editions_().filter(e => e.id === String(p.ed || ''))[0];
  if (!ed) fail_('판을 찾지 못했습니다.');
  const r = sync_(ed);
  return syncResult_(ed, r);
}

/** 번호를 못 찾은 PDF를 관리자 화면이 읽을 수 있게 조각으로 보냅니다. */
function apiAdminPdfFile_(p, me) {
  const ed = editions_().filter(e => e.id === String(p.ed || ''))[0];
  if (!ed) fail_('판을 찾지 못했습니다.');
  const fid = String(p.file || '');
  if (!fmGet_(ed.id).unlinked.some(u => u.i === fid)) fail_('이미 연결됐거나 폴더에 없는 파일입니다. 화면을 새로 고쳐 주세요.');
  return pdfChunk_(fid, p.part);
}

/** 관리자 화면이 읽어 온 PDF 첫 쪽 글로 원고를 찾고, 확실하면 연결합니다. */
function apiAdminMatchFile_(p, me) {
  const ed = editions_().filter(e => e.id === String(p.ed || ''))[0];
  if (!ed) fail_('판을 찾지 못했습니다.');
  const fid = String(p.file || '');
  const text = String(p.text || '').slice(0, 8000);
  const toc = toc_();
  const g = guessCode_(text, matchIndex_(toc), false);
  let out = null;
  withLock_(() => {
    const fm = fmGet_(ed.id);
    const u = fm.unlinked.filter(x => x.i === fid)[0];
    if (!u) { out = { code: '', gone: true }; return; }
    if (g.code) {
      const f = DriveApp.getFileById(fid);
      const nn = renameWithCode_(f, f.getName(), g.code);
      fm.links[fid] = { c: g.code, f: clip_(u.n, 80), w: g.why, b: '내용', a: Date.now() };
      fm.unlinked = fm.unlinked.filter(x => x.i !== fid);
      delete fm.tried[fid];
      out = { code: g.code, why: g.why, name: nn || u.n };
    } else {
      fm.tried[fid] = { u: u.u, c: g.cands };
      out = { code: '', cands: g.cands, empty: !text.replace(/\s/g, '') };
    }
    fmSet_(ed.id, fm);
  });
  return out;
}

/** 관리자가 고른 원고로 연결합니다. code가 비어 있으면 '원고 아님'으로 점검에서 뺍니다. */
function apiAdminLinkFile_(p, me) {
  const ed = editions_().filter(e => e.id === String(p.ed || ''))[0];
  if (!ed) fail_('판을 찾지 못했습니다.');
  const fid = String(p.file || '');
  const code = normId_(p.code);
  if (code && !toc_().some(r => r.id === code)) fail_('원고 탭에 없는 번호입니다.');
  withLock_(() => {
    const fm = fmGet_(ed.id);
    const u = fm.unlinked.filter(x => x.i === fid)[0];
    const l = fm.links[fid];
    if (!u && !l) fail_('이 판 폴더에서 찾지 못한 파일입니다. 화면을 새로 고쳐 주세요.');
    const f = DriveApp.getFileById(fid);
    if (code) renameWithCode_(f, f.getName(), code);
    fm.links[fid] = { c: code, f: l ? l.f : clip_(u.n, 80), w: code ? '관리자가 직접 고름' : '관리자가 원고 아님으로 정함', b: '직접', a: Date.now() };
    fm.unlinked = fm.unlinked.filter(x => x.i !== fid);
    delete fm.tried[fid];
    fmSet_(ed.id, fm);
  });
  const r = sync_(ed);
  return syncResult_(ed, r);
}

// ───────────────────────── 폴더 점검(동기화) ─────────────────────────

/** 점검 탭에 적지만 '문제'로 세지 않는 종류 */
const INFO_KINDS = ['자동 연결', '직접 연결', '연결 필요'];

function syncResult_(ed, r) {
  return {
    files: r.files,
    issues: r.issues.filter(i => INFO_KINDS.indexOf(i[0]) < 0).length,
    unlinked: r.issues.filter(i => i[0] === '연결 필요').length,
    autoLinked: r.issues.filter(i => i[0] === '자동 연결').length,
    lastSync: lastSync_(ed.id)
  };
}

/**
 * 판의 PDF 폴더를 읽어 '파일' 탭을 새로 맞추고, 문제는 '점검' 탭에 적습니다.
 * 파일명이 원고 번호로 시작하지 않으면 파일명(집필자·소속·제목)으로 원고를 찾아
 * 이름 앞에 번호를 붙여 연결합니다. 못 찾으면 '연결 필요'로 남깁니다.
 */
function sync_(ed) {
  const issues = [];
  const now = new Date();
  const found = {};
  const toc = toc_();
  const known = {};
  toc.forEach(r => { known[r.id] = true; });
  const limit = Number(conf_('용량 경고(MB)')) || 30;
  const fm0 = fmGet_(ed.id);
  const links = {};
  const unlinked = [];
  let idx = null;
  const other = {}, otherNames = [];

  let folder = null;
  if (!ed.folder) {
    issues.push(['폴더', '', '', 'PDF 폴더가 지정되지 않았습니다. 판 관리에서 폴더 링크를 넣어 주세요.']);
  } else {
    try { folder = DriveApp.getFolderById(ed.folder); } catch (err) {
      issues.push(['폴더', '', '', 'PDF 폴더를 열 수 없습니다. 링크와 권한을 확인해 주세요.']);
    }
  }
  if (folder) {
    const it = folder.getFiles();
    while (it.hasNext()) {
      const f = it.next();
      let name = f.getName();
      const mime = f.getMimeType();
      if (mime === 'application/vnd.google-apps.shortcut') continue;
      if (mime !== 'application/pdf') {
        const ext = ((name.match(/\.([A-Za-z0-9]+)$/) || [, '기타'])[1]).toLowerCase();
        other[ext] = (other[ext] || 0) + 1;
        if (other[ext] <= 3) otherNames.push(name);
        continue;
      }
      const fid = f.getId();
      const mb = Math.round(f.getSize() / 1048576 * 10) / 10;
      const updated = f.getLastUpdated();
      let code = parseCode_(name);
      let link = fm0.links[fid] || null;
      // 사람이 드라이브에서 번호를 직접 고쳤으면 그 번호를 따릅니다.
      if (link && link.c && code && code !== link.c) link = null;
      if (link && !link.c) { links[fid] = link; continue; } // 관리자가 '원고 아님'으로 정한 파일
      if (!code && link) code = link.c;                     // 이름을 못 바꿨어도 연결은 유지
      if (!code) {
        idx = idx || matchIndex_(toc);
        const g = guessCode_(name, idx, true);
        if (g.code) {
          const nn = renameWithCode_(f, name, g.code);
          link = { c: g.code, f: clip_(name, 80), w: g.why, b: '파일명', a: now.getTime() };
          if (nn) name = nn;
          code = g.code;
        } else {
          unlinked.push({ i: fid, n: clip_(name, 80), mb: mb, u: updated.getTime() });
          issues.push(['연결 필요', '', name, '파일명으로 원고를 찾지 못했습니다. 관리자 화면 현황판을 열면 PDF 첫 쪽을 읽어 다시 찾고, 그래도 못 찾으면 원고를 직접 고를 수 있습니다.']);
          continue;
        }
      }
      if (link) {
        links[fid] = link;
        const how = link.b === '직접' ? '관리자가 직접 골라 연결했습니다.'
          : (link.b === '내용' ? 'PDF 첫 쪽' : '파일명') + '에서 ' + link.w + '을(를) 찾아 연결했습니다.';
        const named = parseCode_(name) === code ? '' : ' 파일 이름 앞에 번호를 붙이지는 못했습니다(파일 권한).';
        issues.push([link.b === '직접' ? '직접 연결' : '자동 연결', code, name, '원래 이름 「' + link.f + '」 — ' + how + named]);
      }
      if (!known[code]) { issues.push(['목차에 없음', code, name, '원고 탭에 없는 번호입니다.']); continue; }
      if (mb > limit) issues.push(['용량', code, name, mb + 'MB — ' + limit + 'MB를 넘어 열리는 데 오래 걸릴 수 있습니다. 화면용(저용량)으로 다시 저장해 주세요.']);
      const rec = { id: fid, name: name, mb: mb, updated: updated };
      if (found[code]) {
        // 인포그래픽·첨부·사진설명 같은 딸린 파일보다 본문 PDF를 먼저, 그다음 최근 파일을 씁니다.
        const side = n => /인포그래픽|첨부|사진설명|사진/.test(n) ? 1 : 0;
        const a = found[code];
        const win = side(rec.name) !== side(a.name) ? (side(rec.name) < side(a.name) ? rec : a) : (rec.updated > a.updated ? rec : a);
        const lose = win === rec ? a : rec;
        issues.push(['중복', code, lose.name, '같은 번호의 PDF가 여러 개입니다. 「' + win.name + '」을(를) 쓰고 이 파일은 쓰지 않습니다. 한 원고는 PDF 하나로 합쳐 주세요.']);
        found[code] = win;
      } else {
        found[code] = rec;
      }
    }
    const kinds = Object.keys(other);
    if (kinds.length) {
      const n = kinds.reduce((a, k) => a + other[k], 0);
      issues.push(['형식', '', otherNames.join(', ') + (n > otherNames.length ? ' 등' : ''),
        'PDF가 아닌 파일 ' + n + '개(' + kinds.map(k => k + ' ' + other[k]).join(', ') + ')는 읽지 않습니다. 사진·PPT는 원고 PDF 안에 넣어 주세요. 따로 두려면 폴더 안에 하위 폴더를 만들어 옮기면 점검에서 빠집니다.']);
    }
    const missing = toc.filter(r => !found[r.id]).map(r => r.id);
    if (missing.length) issues.push(['미등록', '', '', 'PDF 미등록 ' + missing.length + '편: ' + missing.join(', ')]);
  }

  withLock_(() => {
    const old = {};
    read_(TAB.FILE).filter(f => String(f['판ID']) === ed.id).forEach(f => { old[str_(f['파일ID'])] = f['연결 시각']; });
    const add = Object.keys(found).map(code => {
      const r = found[code];
      return { '판ID': ed.id, '원고번호': code, '파일ID': r.id, '파일명': r.name, '크기(MB)': r.mb, '수정 시각': r.updated, '연결 시각': old[r.id] || now };
    });
    replaceRows_(TAB.FILE, f => String(f['판ID']) !== ed.id, add);
    replaceRows_(TAB.ISSUE, i => String(i['판ID']) !== ed.id, issues.map(x => ({
      '시각': now, '판ID': ed.id, '종류': x[0], '원고번호': x[1], '파일명': x[2], '내용': x[3]
    })));
    // 이 점검 도중 관리자 화면이 새로 연결한 파일은 살립니다.
    const fresh = fmGet_(ed.id);
    Object.keys(fresh.links).forEach(fid => { if (!(fid in fm0.links) && !(fid in links)) links[fid] = fresh.links[fid]; });
    const ul = unlinked.filter(u => !links[u.i]);
    const tried = {};
    ul.forEach(u => { if (fresh.tried[u.i]) tried[u.i] = fresh.tried[u.i]; });
    fmSet_(ed.id, { links: links, unlinked: ul, tried: tried });
  });
  PropertiesService.getScriptProperties().setProperty('SYNC_' + ed.id, String(now.getTime()));
  return { files: Object.keys(found).length, issues: issues };
}

function maybeSync_(ed) {
  const last = Number(PropertiesService.getScriptProperties().getProperty('SYNC_' + ed.id)) || 0;
  if (Date.now() - last < SYNC_EVERY_MIN * 60000) return;
  try { sync_(ed); } catch (err) { console.warn('자동 폴더 확인 건너뜀: ' + err); }
}

function lastSync_(edId) {
  const v = Number(PropertiesService.getScriptProperties().getProperty('SYNC_' + edId)) || 0;
  return v ? Utilities.formatDate(new Date(v), TZ, 'yyyy-MM-dd HH:mm') : '';
}

/**
 * 파일명 → 원고 번호. 17_홍길동.pdf → '17', 청5-광양 → '청05', 기획 1 → '기획1', 권두2 → '권두2'
 * 번호 뒤에는 구분 기호(_ - . 공백)나 '번'이 와야 합니다. '1차_수정본'을 1번으로 읽지 않게 합니다.
 */
function parseCode_(name) {
  let s = String(name || '').replace(/\.[A-Za-z0-9]+$/, '').trim();
  // 앞의 [최종]·(수정) 같은 꼬리표와, 001_처럼 세 자리 이상 순번(목차 순번)은 떼고 읽습니다.
  s = s.replace(/^[\[(][^\])]*[\])]\s*/, '').replace(/^\d{3,}(-\d+)?[-_\s]+/, '').replace(/^0+[-_\s]+(?=기획|권두|권말|청)/, '');
  const END = '(?=$|번|[\\s_\\-.,·()\\[\\]~])';
  let m;
  if ((m = s.match(new RegExp('^청\\s*[-_]?\\s*0*(\\d{1,2})' + END)))) return '청' + ('0' + m[1]).slice(-2);
  if ((m = s.match(new RegExp('^(기획|권두|권말)\\s*[-_]?\\s*0*(\\d{1,2})' + END)))) return m[1] + Number(m[2]);
  if ((m = s.match(new RegExp('^0*(\\d{1,2})' + END)))) return String(Number(m[1]));
  return '';
}

/** 파일 이름 앞의 원고 번호를 바꿔 붙입니다. 바꾼 이름을 돌려주고, 권한이 없어 못 바꾸면 ''. */
function renameWithCode_(f, name, code) {
  const ext = (String(name).match(/\.[A-Za-z0-9]+$/) || [''])[0];
  let base = String(name).slice(0, String(name).length - ext.length).trim();
  if (parseCode_(base)) {
    base = base.replace(/^([\[(][^\])]*[\])]\s*)?(\d{3,}(-\d+)?[-_\s]+|0+[-_\s]+)?(청|기획|권두|권말)?\s*[-_]?\s*0*\d{1,2}\s*번?[\s_\-.,·~]*/, (m0, br) => br || '');
  }
  const nn = code + '_' + (base || '원고') + (ext || '.pdf');
  if (nn === name) return nn;
  try { f.setName(nn); return nn; } catch (err) {
    console.warn('파일 이름 바꾸기 실패: ' + name + ' → ' + nn + ' / ' + err);
    return '';
  }
}

// ───────────────────────── 원고 자동 찾기 ─────────────────────────

/** 집필자·소속 칸에 있어도 단서로 쓰지 않는 낱말(직함, 여러 원고에 흔한 말) */
const MATCH_STOP = ['장학관', '장학사', '교사', '박사', '학부모', '주무관', '학생', '교육감', '학생기자단', '편집위원회',
  '교육연구정보원', '교육연구정보원장', '교육청', '교육지원청', '광주', '전남', '전남광주', '과학커뮤니케이터',
  '교장', '교감', '연구사', '연구관', '수석교사', '지도교사', '기자', '원장', '외'];

function norm_(s) {
  return String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
}

/** 목차로 단서 목록을 만듭니다. 두 원고 이상에 나오는 단서는 뺍니다. */
function matchIndex_(toc) {
  const stop = {};
  MATCH_STOP.forEach(w => { stop[w] = true; });
  const keys = [];
  const add = (k, id, w, kind) => {
    k = norm_(k);
    if (k.length >= 2 && !stop[k] && !/^\d+$/.test(k)) keys.push({ k: k, id: id, w: w, kind: kind });
  };
  const split = v => String(v || '').split(/[\s·,()\[\]\/&]+/);
  toc.forEach(r => {
    split(r.author).forEach(t => {
      const n = norm_(t);
      const m = n.match(/^(.{2,})교육지원청$/);
      if (m) { add(n, r.id, 4, '지원청'); add(m[1], r.id, 2, '지역'); }
      else add(n, r.id, 3, '집필자');
    });
    split(r.org).forEach(t => add(t, r.id, 2, '소속'));
  });
  const owners = {};
  keys.forEach(x => { (owners[x.k] = owners[x.k] || {})[x.id] = true; });
  const seen = {};
  // 쪽마다 되풀이되는 머리말(잡지 이름, 대단원·코너 이름)은 PDF 글에서 지우고 셉니다.
  const boiler = ['전남광주교육동행', '창간호'];
  toc.forEach(r => [r.part, r.corner, r.sub].forEach(v => { const n = norm_(v); if (n.length >= 4 && boiler.indexOf(n) < 0) boiler.push(n); }));
  return {
    keys: keys.filter(x => {
      const dup = seen[x.k + '|' + x.id];
      seen[x.k + '|' + x.id] = true;
      return !dup && Object.keys(owners[x.k]).length === 1;
    }),
    all: Object.keys(owners),
    boiler: boiler.sort((a, b) => b.length - a.length),
    titles: toc.map(r => ({ id: r.id, t: norm_(r.title) })).filter(x => x.t.length >= 2),
    ids: toc.reduce((o, r) => { o[r.id] = true; return o; }, {})
  };
}

/**
 * 글(파일명, 또는 PDF 첫 쪽들)에서 원고를 찾습니다. 확실할 때만 code를 채웁니다.
 * 단서 점수: 집필자 이름 3, 교육지원청 이름 4, 소속·지역 2, 다른 제목에 없는 제목 조각 3~6.
 * 파일명은 3점 이상이면서 2등보다 2점 앞서야, PDF 내용은 6점 이상이면서 3점 앞서야 연결합니다.
 */
function guessCode_(raw, idx, isName) {
  let text = norm_(raw);
  const none = { code: '', why: '', cands: [] };
  idx.boiler.forEach(b => { text = text.split(b).join('|'); }); // 잡지 이름·코너 이름은 단서로 쓰지 않음
  if (text.replace(/\|/g, '').length < 2) return none;
  const hits = [];
  idx.keys.forEach(x => { if (text.indexOf(x.k) >= 0) hits.push(x); });
  idx.titles.forEach(x => {
    const s = uniqueTitlePart_(x, text, idx.titles);
    const L = s.length;
    let w = L >= 12 ? 6 : L >= 8 ? 4 : L >= 5 ? 3 : (L >= 4 && L === x.t.length) ? 3 : 0;
    // 짧은 제목(편집 후기 등)이 PDF 첫머리에 통째로 있으면 그것만으로 충분합니다.
    if (!isName && L >= 4 && L === x.t.length && text.indexOf(s) < 400) w = Math.max(w, 6);
    if (w) hits.push({ k: s, id: x.id, w: w, kind: '제목' });
  });
  // 다른 원고의 더 긴 단서 안에 들어 있는 짧은 단서는 셈하지 않습니다(예: 학교 이름 안에 든 지역 이름).
  const longer = hits.map(h => ({ k: h.k, id: h.id })).concat(idx.all.filter(k => text.indexOf(k) >= 0).map(k => ({ k: k, id: '' })));
  const kept = hits.filter(h => !longer.some(o => o.id !== h.id && o.k.length > h.k.length && o.k.indexOf(h.k) >= 0));
  if (isName) { // 파일명 맨 앞 숫자가 원고 번호와 같으면 조금 더 믿습니다(예: 17홍길동.pdf).
    const m = text.match(/^0*(\d{1,2})(?!\d)/);
    if (m && idx.ids[String(Number(m[1]))]) kept.push({ k: m[1], id: String(Number(m[1])), w: 2, kind: '번호' });
  }
  const score = {}, why = {};
  kept.forEach(h => { score[h.id] = (score[h.id] || 0) + h.w; (why[h.id] = why[h.id] || []).push(h); });
  const ranked = Object.keys(score).sort((a, b) => score[b] - score[a]);
  if (!ranked.length) return none;
  const top = score[ranked[0]], second = ranked[1] ? score[ranked[1]] : 0;
  const ok = isName ? (top >= 3 && top - second >= 2) : (top >= 6 && top - second >= 3);
  const whyText = why[ranked[0]].sort((a, b) => b.w - a.w).slice(0, 2)
    .map(h => '「' + (h.k.length > 14 ? h.k.slice(0, 14) + '…' : h.k) + '」(' + h.kind + ')').join('·');
  return { code: ok ? ranked[0] : '', why: ok ? whyText : '', cands: ranked.slice(0, 5) };
}

/** 제목 x.t 가운데 글에 들어 있고 다른 제목에는 없는 가장 긴 조각 */
function uniqueTitlePart_(x, text, titles) {
  const t = x.t;
  let best = '';
  for (let i = 0; i + best.length < t.length; i++) {
    let j = i + best.length + 1;
    if (text.indexOf(t.slice(i, j)) < 0) continue;
    while (j < t.length && text.indexOf(t.slice(i, j + 1)) >= 0) j++;
    const s = t.slice(i, j);
    if (!titles.some(o => o !== x && o.t.indexOf(s) >= 0)) best = s;
  }
  return best;
}

/** 판별 파일 연결 기록: { links: {파일ID: {c 번호, f 원래 이름, w 근거, b 방법, a 시각}}, unlinked: [{i, n, mb, u}], tried: {파일ID: {u, c}} } */
function fmGet_(edId) {
  const v = bigGet_('FM_' + edId) || {};
  return { links: v.links || {}, unlinked: v.unlinked || [], tried: v.tried || {} };
}

function fmSet_(edId, v) {
  bigSet_('FM_' + edId, v);
}

/** 스크립트 속성 한 칸(9KB)보다 큰 값을 여러 칸에 나눠 저장합니다. */
function bigGet_(key) {
  const all = PropertiesService.getScriptProperties().getProperties();
  const n = Number(all[key + '#n']) || 0;
  if (!n) return null;
  let s = '';
  for (let i = 0; i < n; i++) s += all[key + '#' + i] || '';
  try { return JSON.parse(s); } catch (err) { return null; }
}

function bigSet_(key, obj) {
  const sp = PropertiesService.getScriptProperties();
  const s = JSON.stringify(obj).replace(/[\ud800-\udfff]/g, c => '\\u' + c.charCodeAt(0).toString(16));
  const size = 2000; // 한글 한 자가 3바이트여도 6KB 안쪽
  const n = Math.max(1, Math.ceil(s.length / size));
  const out = {};
  for (let i = 0; i < n; i++) out[key + '#' + i] = s.slice(i * size, (i + 1) * size);
  out[key + '#n'] = String(n);
  const oldN = Number(sp.getProperty(key + '#n')) || 0;
  sp.setProperties(out);
  for (let i = n; i < oldN; i++) sp.deleteProperty(key + '#' + i);
}

/** 매시간 자동 점검 (setup이 트리거를 만듭니다) */
function hourlySync() {
  const cur = currentEd_(editions_());
  if (cur) sync_(cur);
}

// ───────────────────────── 상태 계산 ─────────────────────────

function emptyStatus_() {
  return { stage: '미등록', hasFile: false, memos: 0, open: 0, confirms: [], editors: [], approval: null, final: null, last: '' };
}

function statusMap_(edId) {
  const files = {}, memos = {}, checks = {};
  read_(TAB.FILE).forEach(f => { if (String(f['판ID']) === edId) files[idOf_(f['원고번호'])] = f; });
  read_(TAB.MEMO).forEach(m => {
    if (String(m['판ID']) !== edId || m['상태'] === '삭제') return;
    const id = idOf_(m['원고번호']);
    (memos[id] = memos[id] || []).push(m);
  });
  read_(TAB.CHECK).forEach(c => {
    if (String(c['판ID']) !== edId) return;
    const id = idOf_(c['원고번호']);
    (checks[id] = checks[id] || []).push(c);
  });
  const out = {};
  Object.keys(files).concat(Object.keys(memos), Object.keys(checks)).forEach(id => {
    if (!out[id]) out[id] = statusFrom_(files[id], memos[id] || [], checks[id] || []);
  });
  return out;
}

/**
 * 단계: 미등록 → 검토 중 → 수정 요청(미처리 메모 있음) → 반영 완료(메모 모두 처리) → 승인 → 인쇄 확정
 */
function statusFrom_(file, memos, checks) {
  const live = memos.filter(m => m['상태'] !== '삭제');
  const open = live.filter(m => m['상태'] === '접수' || m['상태'] === '보류').length;
  const confirms = uniq_(checks.filter(c => c['종류'] === '확인').map(c => str_(c['이름'])));
  const editors = uniq_(checks.filter(c => c['종류'] === '편집위원 검토 완료').map(c => str_(c['이름'])));
  const sorted = checks.slice().sort((a, b) => tms_(a['시각']) - tms_(b['시각']));
  let approval = null, final = null;
  sorted.forEach(c => {
    const k = c['종류'];
    if (k === '집필자 승인' || k === '대리 승인') approval = { kind: k, name: str_(c['이름']), time: time_(c['시각']) };
    else if (k === '승인 취소') approval = null;
    else if (k === '인쇄 확정') final = { name: str_(c['이름']), time: time_(c['시각']) };
    else if (k === '인쇄 확정 취소') final = null;
  });
  let last = 0;
  live.forEach(m => { last = Math.max(last, tms_(m['작성 시각']), tms_(m['처리 시각'])); });
  checks.forEach(c => { last = Math.max(last, tms_(c['시각'])); });
  let stage;
  if (final) stage = '인쇄 확정';
  else if (approval) stage = '승인';
  else if (!file) stage = '미등록';
  else if (open > 0) stage = '수정 요청';
  else if (live.length > 0) stage = '반영 완료';
  else stage = '검토 중';
  return {
    stage: stage, hasFile: !!file, memos: live.length, open: open, confirms: confirms, editors: editors,
    approval: approval, final: final, last: last ? Utilities.formatDate(new Date(last), TZ, 'yyyy-MM-dd HH:mm') : '',
    linked: file ? time_(file['연결 시각']) : ''
  };
}

// ───────────────────────── 공개용 변환 ─────────────────────────

function pubRow_(r) {
  return { seq: r.seq, part: r.part, corner: r.corner, sub: r.sub, id: r.id, title: r.title, author: r.author, org: r.org, proxy: r.proxy };
}

function pubEd_(e) {
  return { id: e.id, name: e.name, deadline: e.deadline, state: e.state, folder: e.folderRaw };
}

function pubMemo_(m, replies, device, me) {
  let anchor = null;
  try { anchor = m['앵커'] ? JSON.parse(m['앵커']) : null; } catch (err) { anchor = null; }
  const id = str_(m['메모ID']);
  const mine = !!device && str_(m['기기ID']) === device;
  return {
    id: id, page: Number(m['쪽']) || 0, pos: str_(m['위치']), anchor: anchor,
    before: str_(m['수정 전']), after: str_(m['수정 후']), note: str_(m['의견']),
    type: str_(m['유형']), owner: str_(m['담당']), state: str_(m['상태']),
    author: str_(m['작성자']), role: str_(m['역할']), time: time_(m['작성 시각']),
    reason: str_(m['처리 의견']), handler: str_(m['처리자']), handled: time_(m['처리 시각']),
    carried: !!str_(m['이월 원본']), mine: mine,
    canEdit: me.role === ROLE.ADMIN || (mine && m['상태'] === '접수'),
    replies: replies.filter(r => str_(r['메모ID']) === id).map(r => ({
      text: str_(r['내용']), author: str_(r['작성자']), role: str_(r['역할']), time: time_(r['작성 시각'])
    }))
  };
}

function pubCheck_(c) {
  let list = null;
  try { list = c['체크리스트'] ? JSON.parse(c['체크리스트']) : null; } catch (err) { list = null; }
  return {
    kind: str_(c['종류']), name: str_(c['이름']), role: str_(c['역할']), checklist: list,
    note: str_(c['의견']), open: Number(c['미처리 메모']) || 0, time: time_(c['시각'])
  };
}

// ───────────────────────── 권한·검증 ─────────────────────────

function auth_(k) {
  k = String(k || '').trim();
  if (!k || k.length < 12) return null;
  const l = read_(TAB.LINK).filter(x => str_(x['토큰']) === k && x['상태'] !== '중지')[0];
  if (!l) return null;
  const role = str_(l['종류']);
  if (!CHECK_KINDS[role]) return null;
  return { token: k, role: role, name: str_(l['표시 이름']), targets: splitIds_(l['대상 원고']), row: l._row, link: l };
}

function canSee_(me, id) {
  return me.role !== ROLE.AUTHOR || me.targets.indexOf(String(id)) >= 0;
}

/** 쓰기 가능한지 확인: 진행 중인 판, 볼 수 있는 원고, (필요하면) PDF 등록 */
function writable_(p, me, needFile) {
  const id = String(p.id || '');
  if (!canSee_(me, id)) fail_('이 링크로는 볼 수 없는 원고입니다.');
  const ed = editions_().filter(e => e.id === String(p.ed || ''))[0];
  if (!ed) fail_('판을 찾지 못했습니다.');
  if (ed.state !== '진행 중') fail_('검토가 끝난 판입니다. 지금 진행 중인 판에서 남겨 주세요.');
  if (!toc_().some(r => r.id === id)) fail_('목차에 없는 원고입니다.');
  if (needFile && !read_(TAB.FILE).some(f => String(f['판ID']) === ed.id && idOf_(f['원고번호']) === id)) {
    fail_('이 원고의 PDF가 아직 등록되지 않았습니다.');
  }
  return { ed: ed, id: id };
}

function nameOf_(p, me) {
  const n = clip_(p.name, 30);
  if (n) return n;
  if (me.name && me.role === ROLE.AUTHOR) return me.name;
  fail_('이름이나 별명을 적어 주세요.');
}

function isMine_(m, p) {
  return !!p.device && str_(m['기기ID']) === String(p.device);
}

function memoById_(id) {
  const m = read_(TAB.MEMO).filter(x => str_(x['메모ID']) === String(id || ''))[0];
  if (!m || m['상태'] === '삭제') fail_('메모를 찾지 못했습니다. 화면을 새로 고쳐 주세요.');
  return m;
}

function linkByToken_(t) {
  const l = read_(TAB.LINK).filter(x => str_(x['토큰']) === String(t || ''))[0];
  if (!l) fail_('링크를 찾지 못했습니다.');
  return l;
}

function activeAdminCount_() {
  return read_(TAB.LINK).filter(l => l['종류'] === ROLE.ADMIN && l['상태'] !== '중지').length;
}

function anchor_(a) {
  if (!Array.isArray(a) || !a.length) return '';
  const rects = a.slice(0, 60).map(r => Array.isArray(r) && r.length === 4 ? r.map(Number) : null)
    .filter(r => r && r.every(v => isFinite(v)) && r[2] > 0 && r[3] > 0)
    .map(r => r.map(v => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000));
  return rects.length ? JSON.stringify(rects) : '';
}

function defaultOwner_(type) {
  return (type === '내용' || type === '사실 확인') ? '집필자' : '업체';
}

function checkFolder_(id) {
  try { DriveApp.getFolderById(id).getName(); } catch (err) {
    fail_('그 폴더를 열 수 없습니다. 이 스크립트를 만든 계정의 드라이브 폴더인지 확인해 주세요.');
  }
}

function deadline_(v) {
  v = String(v || '').trim();
  if (!v) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) fail_('마감일은 2026-12-15 형식으로 적어 주세요.');
  return v;
}

function touchLink_(me) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return;
  try {
    setCells_(TAB.LINK, me.row, { '최근 열람': new Date(), '열람 수': (Number(me.link['열람 수']) || 0) + 1 });
  } catch (err) {
    console.warn(err);
  } finally {
    lock.releaseLock();
  }
}

function newLink_(kind, ids, name) {
  return {
    '토큰': newToken_(), '종류': kind, '대상 원고': ids.join(', '), '표시 이름': name,
    '상태': '사용', '발급 시각': new Date(), '최근 열람': '', '열람 수': 0
  };
}

// ───────────────────────── 시트 읽기·쓰기 ─────────────────────────

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) fail_('기록 시트에 「' + name + '」 탭이 없습니다. 편집기에서 setup을 실행해 주세요.');
  return sh;
}

function read_(name) {
  const sh = sheet_(name);
  const head = HEAD[name];
  const last = sh.getLastRow();
  if (last < 2) return [];
  const vals = sh.getRange(2, 1, last - 1, head.length).getValues();
  const out = [];
  vals.forEach((r, i) => {
    if (r.every(v => v === '' || v === null)) return;
    const o = { _row: i + 2 };
    head.forEach((h, j) => { o[h] = r[j]; });
    out.push(o);
  });
  return out;
}

function append_(name, obj) {
  sheet_(name).appendRow(HEAD[name].map(h => cell_(obj[h])));
}

function setCells_(name, row, obj) {
  const head = HEAD[name];
  const sh = sheet_(name);
  Object.keys(obj).forEach(k => {
    const c = head.indexOf(k);
    if (c < 0) throw new Error('열 없음: ' + name + '.' + k);
    sh.getRange(row, c + 1).setValue(cell_(obj[k]));
  });
}

function replaceRows_(name, keep, add) {
  const head = HEAD[name];
  const sh = sheet_(name);
  const rows = read_(name).filter(keep).map(o => head.map(h => cell_(o[h])))
    .concat(add.map(o => head.map(h => cell_(o[h]))));
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, head.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
}

/** 사용자가 쓴 글이 수식(=, +, -, @)으로 해석되지 않게 막습니다. */
function cell_(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) fail_('사용자가 많아 잠시 기다려야 합니다. 조금 뒤 다시 눌러 주세요.');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function toc_() {
  return read_(TAB.BOOK).map(r => ({
    seq: Number(r['순번']) || 0, part: str_(r['대단원']), corner: str_(r['코너']), sub: str_(r['세부']),
    id: idOf_(r['원고번호']), title: str_(r['제목']), author: str_(r['집필자']), org: str_(r['소속']),
    proxy: str_(r['승인 방식']) === '대리', linkTo: str_(r['링크 받는 사람']), note: str_(r['비고'])
  })).filter(r => r.id).sort((a, b) => a.seq - b.seq);
}

function editions_() {
  return read_(TAB.ED).map(e => ({
    id: str_(e['판ID']), name: str_(e['판 이름']), folder: folderId_(e['PDF 폴더']), folderRaw: str_(e['PDF 폴더']),
    deadline: e['마감일'] instanceof Date ? Utilities.formatDate(e['마감일'], TZ, 'yyyy-MM-dd') : str_(e['마감일']),
    state: str_(e['상태']), row: e._row
  })).filter(e => e.id);
}

function currentEd_(eds) {
  const live = eds.filter(e => e.state === '진행 중');
  return live.length ? live[live.length - 1] : null;
}

function conf_(key) {
  const r = read_(TAB.CONF).filter(x => str_(x['항목']) === key)[0];
  return r ? r['값'] : '';
}

// ───────────────────────── 작은 도구 ─────────────────────────

function str_(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm');
  return String(v).trim();
}

function time_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm');
  return str_(v);
}

function tms_(v) {
  if (v instanceof Date) return v.getTime();
  const t = Date.parse(String(v || '').replace(' ', 'T'));
  return isNaN(t) ? 0 : t;
}

/** 원고번호 정규화: 숫자 17 → '17', '청5' → '청05' */
function idOf_(v) {
  if (typeof v === 'number') return String(v);
  return normId_(v);
}

function normId_(v) {
  const s = String(v || '').replace(/\s+/g, '');
  if (!s) return '';
  const code = parseCode_(s);
  return code || s;
}

function splitIds_(v) {
  if (Array.isArray(v)) return v.map(x => normId_(x)).filter(Boolean);
  return String(v || '').split(/[,，、\s]+/).map(x => normId_(x)).filter(Boolean);
}

function folderId_(v) {
  v = String(v || '').trim();
  const m = v.match(/folders\/([A-Za-z0-9_-]{10,})/) || v.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(v) ? v : '';
}

function clip_(v, n) {
  return String(v === undefined || v === null ? '' : v).replace(/\u0000/g, '').trim().slice(0, n);
}

function int_(v, min, max) {
  const n = parseInt(v, 10);
  return (isFinite(n) && n >= min && n <= max) ? n : 0;
}

function uniq_(a) {
  return a.filter((v, i) => v && a.indexOf(v) === i);
}

function newId_(prefix) {
  return prefix + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
}

function newToken_() {
  // 맨 앞을 영문자로 두어 시트가 숫자로 바꾸지 않게 합니다.
  return 'd' + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 23);
}

// ───────────────────────── 편집기에서 실행하는 함수 ─────────────────────────

/** 처음 한 번 실행: 탭 만들기, 기본 설정, 관리자 링크, 매시간 점검 트리거 */
function setup() {
  const ss = ss_();
  Object.keys(HEAD).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const head = HEAD[name];
    const cur = sh.getRange(1, 1, 1, head.length).getValues()[0];
    if (cur.join('') === '') {
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#e8eef6');
      sh.setFrozenRows(1);
    } else if (cur.join('|') !== head.join('|')) {
      console.warn('「' + name + '」 탭 머리글이 설계와 다릅니다. 기대: ' + head.join(' | '));
    }
  });
  const confKeys = read_(TAB.CONF).map(r => str_(r['항목']));
  CONF_DEFAULTS.forEach(c => { if (confKeys.indexOf(c[0]) < 0) append_(TAB.CONF, { '항목': c[0], '값': c[1], '설명': c[2] }); });

  if (activeAdminCount_() === 0) append_(TAB.LINK, newLink_(ROLE.ADMIN, [], '관리자'));

  const has = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'hourlySync');
  if (!has) ScriptApp.newTrigger('hourlySync').timeBased().everyHours(1).create();

  console.log('준비 완료. 원고 ' + toc_().length + '편, 판 ' + editions_().length + '개');
  console.log('관리자 링크: ' + adminLinkText_());
}

/** 시트 메뉴 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('검토실')
    .addItem('관리자 링크 보기', 'showAdminLink')
    .addItem('지금 PDF 폴더 확인', 'syncNow')
    .addSeparator()
    .addItem('처음 설정 (setup)', 'setup')
    .addToUi();
}

function showAdminLink() {
  SpreadsheetApp.getUi().alert('관리자 링크', adminLinkText_() + '\n\n이 링크를 가진 사람은 모든 기록을 보고 고칠 수 있습니다. 공유하지 마세요.', SpreadsheetApp.getUi().ButtonSet.OK);
}

function syncNow() {
  const cur = currentEd_(editions_());
  const ui = SpreadsheetApp.getUi();
  if (!cur) { ui.alert('진행 중인 판이 없습니다. 관리자 화면의 판 관리에서 먼저 판을 만들어 주세요.'); return; }
  const r = syncResult_(cur, sync_(cur));
  ui.alert('「' + cur.name + '」 폴더 확인: PDF ' + r.files + '개 연결, 점검 ' + r.issues + '건' +
    (r.autoLinked ? ', 자동 연결 ' + r.autoLinked + '개' : '') +
    (r.unlinked ? ', 번호를 못 찾은 PDF ' + r.unlinked + '개(관리자 화면 현황판을 열면 PDF 내용으로 다시 찾습니다)' : '') + ' — 점검 탭 참고');
}

function adminLinkText_() {
  const l = read_(TAB.LINK).filter(x => x['종류'] === ROLE.ADMIN && x['상태'] !== '중지')[0];
  if (!l) return '(관리자 링크 없음 — setup을 실행해 주세요)';
  const site = str_(conf_('사이트 주소'));
  const tok = str_(l['토큰']);
  return site ? site.replace(/\/?$/, '/') + '?k=' + tok : '토큰 ' + tok + '  (설정 탭에 사이트 주소를 넣으면 전체 주소로 보여 드려요)';
}

/** 배포 전 점검: 실행 로그에 결과가 나옵니다. */
function testApi() {
  const l = read_(TAB.LINK).filter(x => x['종류'] === ROLE.ADMIN && x['상태'] !== '중지')[0];
  const r = handle_({ action: 'init', k: l ? str_(l['토큰']) : '' }, false);
  console.log(r.ok ? ('정상: 원고 ' + r.data.rows.length + '편, 판 ' + r.data.editions.length + '개') : ('오류: ' + r.message));
}
