// 서버(Code.gs) 자동 시험: node tools/test-api.js tools/sample-toc.json <E1 폴더> <E2 폴더>
// E1 폴더: 17_*.pdf 두 개(중복), 청05_*.pdf, 기획1_*.pdf, 권두2_*.pdf, 50_*.pdf, 2026_*.pdf, 99_*.pdf, *.hwpx
// E2 폴더: 17_*.pdf 하나
process.argv.push('--toc', process.argv[2], '--folder', 'FOLDER_E1_xxxxxxxx=' + process.argv[3], '--folder', 'FOLDER_E2_xxxxxxxx=' + process.argv[4]);
process.env.SMALL_CHUNK = process.env.SMALL_CHUNK || '7000';
const { ctx, ss, adminTok } = require('./dev-server.js');
const fs = require('fs'), path = require('path');
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const G = (p) => JSON.parse(ctx.doGet({ parameter: p }).s);
const P = (p) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(p) } }).s);
const A = adminTok;

console.log('1. 토큰·첫 화면');
ok(!G({ action: 'init', k: 'nope-nope-nope' }).ok, '잘못된 토큰은 거부');
let r = G({ action: 'init', k: A });
ok(r.ok && r.data.rows.length === 90 && r.data.me.role === '관리자', '관리자 init: 원고 90편');
ok(r.data.editions.length === 0, '판 없음');
ok(!P({ action: 'admin.edAdd', k: A, name: '최종고', folder: 'bad' }).ok, '잘못된 폴더 거부');

console.log('2. 판 만들기와 폴더 점검');
r = P({ action: 'admin.edAdd', k: A, name: '최종고', folder: 'https://drive.google.com/drive/folders/FOLDER_E1_xxxxxxxx', deadline: '2026-12-15' });
ok(r.ok && r.data.id === 'E1', '판 E1 생성: ' + JSON.stringify(r.data || r.message));
r = G({ action: 'init', k: A });
const iss = r.data.issues.map(i => i.kind);
ok(iss.includes('형식') && iss.includes('파일명') && iss.includes('목차에 없음') && iss.includes('중복') && iss.includes('미등록'), '점검: ' + iss.join(','));
const row17 = r.data.rows.find(x => x.id === '17');
ok(row17.hasFile && row17.stage === '검토 중', '17번 PDF 연결, 검토 중');
ok(r.data.rows.find(x => x.id === '청05').hasFile && r.data.rows.find(x => x.id === '권두2').hasFile && r.data.rows.find(x => x.id === '기획1').hasFile, '청05·권두2·기획1 연결');
ok(r.data.rows.find(x => x.id === '18').stage === '미등록', '18번 미등록');

console.log('3. 링크 발급');
r = P({ action: 'admin.issueLinks', k: A });
ok(r.ok && r.data.created > 50, '일괄 발급: ' + JSON.stringify(r.data));
ok(r.data.skipped.includes('50') && r.data.skipped.length === 5, '학생 원고 5편 건너뜀');
const links = G({ action: 'admin.links', k: A }).data;
const byT = ids => links.find(l => l.kind === '집필자' && l.targets.join() === ids);
ok(!!byT('기획3,기획2'), '같은 사람(편집위원회)의 기획3·기획2는 링크 하나');
ok(!!byT('청05'), '지원청별 링크');
ok(!links.some(l => l.targets.includes('권두2')), '권두는 링크 없음(대리)');
const T17 = byT('17').token, N17 = byT('17').name, TED = links.find(l => l.kind === '편집위원').token, TGU = links.find(l => l.kind === '일반').token;
r = P({ action: 'admin.issueLinks', k: A });
ok(r.data.created === 0, '두 번 눌러도 중복 발급 없음');
// 학생 원고: 지도교사 입력 후 발급
const sh = ss.getSheetByName('원고');
sh.data.forEach((row, i) => { if (row[4] === 50 || row[4] === '50') row[9] = '지도교사 김선생'; });
r = P({ action: 'admin.issueLinks', k: A });
ok(r.data.created === 1 && !r.data.skipped.includes('50'), '지도교사 입력 후 50번 발급');

console.log('4. 집필자 권한');
r = G({ action: 'init', k: T17 });
ok(r.ok && r.data.rows.length === 1 && r.data.rows[0].id === '17' && r.data.me.name === N17, '집필자는 자기 원고만');
ok(!G({ action: 'doc', k: T17, ed: 'E1', id: '18' }).ok, '남의 원고 doc 거부');
ok(!G({ action: 'pdf', k: T17, ed: 'E1', id: '청05', part: 0 }).ok, '남의 원고 PDF 거부');
ok(!G({ action: 'admin.links', k: T17 }).ok, '관리자 기능 거부');

console.log('5. PDF 분할 전송');
let first = G({ action: 'pdf', k: T17, ed: 'E1', id: '17', part: 0 }).data;
let bufs = [Buffer.from(first.data, 'base64')];
for (let i = 1; i < first.parts; i++) bufs.push(Buffer.from(G({ action: 'pdf', k: T17, ed: 'E1', id: '17', part: i }).data.data, 'base64'));
const got = Buffer.concat(bufs);
const newest = fs.readdirSync(process.argv[3]).filter(f => /^17_.*\.pdf$/.test(f)).map(f => path.join(process.argv[3], f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
ok(first.parts > 1 && got.equals(fs.readFileSync(newest)), `${first.parts}조각을 이어 붙이면 원본과 같음`);

console.log('6. 메모');
const D = 'dev-A', D2 = 'dev-B';
ok(!P({ action: 'memo.add', k: TGU, ed: 'E1', id: '17', pos: '문구', page: 1, anchor: [[0.1, 0.2, 0.3, 0.02]], before: '통합특별시교육청', after: '', note: '', type: '오탈자', device: D }).ok, '일반: 이름 없으면 거부');
r = P({ action: 'memo.add', k: TGU, name: '김검토', ed: 'E1', id: '17', pos: '문구', page: 1, anchor: [[0.1, 0.2, 0.3, 0.02]], before: '통합특별시교육청', after: '전남광주통합특별시교육청', type: '오탈자', device: D });
ok(r.ok, '문구 메모 저장');
const m1 = r.data.id;
ok(P({ action: 'memo.add', k: TED, name: '이편집', ed: 'E1', id: '17', pos: '영역', page: 2, anchor: [[0.1, 0.5, 0.4, 0.2]], note: '사진 해상도 낮음', type: '사진·캡션', device: D2 }).ok, '영역 메모');
ok(P({ action: 'memo.add', k: T17, ed: 'E1', id: '17', pos: '전체', note: '=SUM(A1) 2문단 보강', type: '내용', device: 'dev-C' }).ok, '집필자 원고 전체 메모(이름 자동)');
ok(!P({ action: 'memo.add', k: TGU, name: 'x', ed: 'E1', id: '18', pos: '쪽', page: 1, note: 'a', type: '표기', device: D }).ok, 'PDF 없는 원고엔 메모 거부');
ok(!P({ action: 'memo.add', k: TGU, name: 'x', ed: 'E1', id: '17', pos: '쪽', page: 1, note: 'a', type: '이상한유형', device: D }).ok, '유형 검증');
let doc = G({ action: 'doc', k: TGU, ed: 'E1', id: '17', device: D }).data;
ok(doc.memos.length === 3, '메모 3건');
const mm = doc.memos.find(m => m.id === m1);
ok(mm.canEdit && mm.mine && mm.owner === '업체' && mm.anchor[0][0] === 0.1, '내 메모: 고치기 가능, 담당 업체');
ok(doc.memos.find(m => m.type === '내용').owner === '집필자', '내용 → 담당 집필자');
ok(doc.memos.find(m => m.type === '내용').note.startsWith('=SUM'), '수식처럼 보이는 글도 그대로 저장');
ok(!P({ action: 'memo.edit', k: TED, name: '이편집', memoId: m1, type: '표기', before: 'a', after: 'b', note: '', device: D2 }).ok, '남의 메모 고치기 거부');
ok(P({ action: 'memo.edit', k: TGU, name: '김검토', memoId: m1, type: '표기', before: '통합특별시교육청', after: '전남광주통합특별시교육청', note: '기관명 통일', device: D }).ok, '내 메모 고치기');
ok(P({ action: 'reply.add', k: T17, memoId: m1, text: '네 반영하겠습니다', device: 'dev-C' }).ok, '답글');
ok(!P({ action: 'memo.delete', k: TGU, name: '김검토', memoId: m1, device: D }).ok, '답글 달린 메모는 작성자도 못 지움');
ok(!P({ action: 'memo.process', k: TGU, name: 'x', memoId: m1, state: '반영' }).ok, '일반은 처리 불가');
ok(!P({ action: 'memo.process', k: A, name: '관리자A', memoId: m1, state: '미반영', reason: '' }).ok, '미반영은 사유 필수');
ok(P({ action: 'memo.process', k: A, name: '관리자A', memoId: m1, state: '반영', owner: '업체', reason: '1차 교정지에 반영' }).ok, '관리자 처리');
r = G({ action: 'init', k: A });
let s17 = r.data.rows.find(x => x.id === '17');
ok(s17.stage === '수정 요청' && s17.open === 2 && s17.memos === 3, '단계: 수정 요청 (미처리 2)');

console.log('7. 확인·승인');
ok(P({ action: 'check.add', k: TGU, name: '김검토', ed: 'E1', id: '17', kind: '확인', device: D }).ok, '일반 확인 OK');
ok(!P({ action: 'check.add', k: TGU, name: '김검토', ed: 'E1', id: '17', kind: '집필자 승인', device: D }).ok, '일반은 승인 불가');
ok(P({ action: 'check.add', k: TED, name: '이편집', ed: 'E1', id: '17', kind: '편집위원 검토 완료', device: D2 }).ok, '편집위원 검토 완료');
ok(!P({ action: 'check.add', k: T17, ed: 'E1', id: '17', kind: '집필자 승인', checklist: { title: 'ok' }, device: 'dev-C' }).ok, '체크리스트 덜 채우면 거부');
r = P({ action: 'check.add', k: T17, ed: 'E1', id: '17', kind: '집필자 승인', checklist: { title: 'ok', byline: 'ok', caption: 'na', portrait: 'na', content: 'ok' }, device: 'dev-C' });
ok(r.ok && r.data.openMemos === 2, '집필자 승인 (미처리 2건 경고 기록)');
r = G({ action: 'init', k: A }); s17 = r.data.rows.find(x => x.id === '17');
ok(s17.stage === '승인' && s17.open === 2 && s17.editors[0] === '이편집' && s17.confirms[0] === '김검토', '단계: 승인 · 미처리 2');
ok(r.data.rows.find(x => x.id === '17').linkOpened === true, '집필자 링크 열람 표시');
ok(r.data.rows.find(x => x.id === '18').linkOpened === false, '18번 미열람 표시');
ok(P({ action: 'check.add', k: A, name: '관리자A', ed: 'E1', id: '권두2', kind: '대리 승인', checklist: { title: 'ok', byline: 'ok', caption: 'ok', portrait: 'na', content: 'ok' } }).ok, '권두2 대리 승인');
ok(P({ action: 'check.add', k: A, name: '관리자A', ed: 'E1', id: '권두2', kind: '인쇄 확정' }).ok, '인쇄 확정');
r = G({ action: 'init', k: A });
ok(r.data.rows.find(x => x.id === '권두2').stage === '인쇄 확정', '권두2 인쇄 확정');

console.log('8. 새 판(1차 교정지)과 이월');
r = P({ action: 'admin.edAdd', k: A, name: '1차 교정지', folder: 'FOLDER_E2_xxxxxxxx', deadline: '2026-12-20', carry: true });
ok(r.ok && r.data.id === 'E2' && r.data.carried === 2, '판 E2, 미처리 메모 2건 이월: ' + JSON.stringify(r.data || r.message));
r = G({ action: 'init', k: T17 });
ok(r.data.ed === 'E2' && r.data.current === 'E2' && r.data.rows[0].stage === '수정 요청', '집필자 같은 링크로 E2, 이월 메모로 수정 요청');
doc = G({ action: 'doc', k: T17, ed: 'E2', id: '17', device: 'dev-C' }).data;
ok(doc.memos.length === 2 && doc.memos.every(m => m.carried) && doc.prev.length === 3, 'E2 메모 2건(이월), 이전 판 메모 3건');
ok(!P({ action: 'memo.add', k: TGU, name: 'x', ed: 'E1', id: '17', pos: '쪽', page: 1, note: 'a', type: '표기', device: D }).ok, '끝난 판에는 쓰기 거부');
ok(G({ action: 'doc', k: TGU, ed: 'E1', id: '17', device: D }).data.editable === false, '끝난 판은 읽기 전용');

console.log('9. 링크 재발급·중지');
r = P({ action: 'admin.reissue', k: A, token: T17 });
ok(r.ok && !G({ action: 'init', k: T17 }).ok && G({ action: 'init', k: r.data.token }).ok, '재발급하면 옛 링크는 막힘');
ok(!P({ action: 'admin.linkState', k: A, token: A, state: '중지' }).ok, '마지막 관리자 링크는 중지 불가');
ok(P({ action: 'admin.addLink', k: A, kind: '집필자', name: '지도교사 박선생', targets: '43, 44' }).ok, '링크 직접 추가');
ok(!P({ action: 'admin.addLink', k: A, kind: '집필자', name: 'x', targets: '777' }).ok, '목차에 없는 번호 거부');

console.log('10. 파일명 해석');
const cases = { '17_홍길동.pdf': '17', '08_김교사.pdf': '8', '청5-광양.pdf': '청05', '청05 광양.pdf': '청05', '기획 1_인터뷰.pdf': '기획1', '00-기획2.pdf': '기획2', '권두2_발간사.pdf': '권두2', '2026_목차.pdf': '', '[최종] 21_이름.pdf': '21', '권두_발간사.pdf': '' };
Object.entries(cases).forEach(([f, want]) => ok(ctx.parseCode_(f) === want, `${f} → '${ctx.parseCode_(f)}'`));

console.log(fails ? `\n실패 ${fails}건` : '\n모두 통과');
process.exit(fails ? 1 : 0);
