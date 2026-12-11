// 서버(Code.gs) 자동 시험: node tools/test-api.js tools/sample-toc.json <E1 폴더> <E2 폴더>
// E1 폴더: 17_*.pdf 두 개(중복), 청05_*.pdf, 기획1_*.pdf, 권두2_*.pdf, 50_*.pdf, 2026_*.pdf, 99_*.pdf, *.hwpx
// E2 폴더: 17_*.pdf 하나
// 시험은 폴더를 복사해 씁니다(자동 연결이 파일 이름을 바꾸므로 원본 폴더는 건드리지 않음).
const fs = require('fs'), path = require('path'), os = require('os');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-test-'));
const copyDir = (src, name) => { const d = path.join(TMP, name); fs.mkdirSync(d); fs.readdirSync(src).forEach(f => { const s = path.join(src, f), t = path.join(d, f); fs.copyFileSync(s, t); const st = fs.statSync(s); fs.utimesSync(t, st.atime, st.mtime); }); return d; };
const E1 = copyDir(process.argv[3], 'E1'), E2 = copyDir(process.argv[4], 'E2');
// E3: 번호 없는 PDF들
const E3 = path.join(TMP, 'E3'); fs.mkdirSync(E3);
const anyPdf = path.join(E1, fs.readdirSync(E1).find(f => f.endsWith('.pdf')));
['홍길동_원고.pdf', '가상동부교육지원청.pdf', '최종본(2).pdf', '스캔0001.pdf', '목차.pdf', '1차_수정본.pdf'].forEach(f => fs.copyFileSync(anyPdf, path.join(E3, f)));
process.argv.push('--toc', process.argv[2], '--folder', 'FOLDER_E1_xxxxxxxx=' + E1, '--folder', 'FOLDER_E2_xxxxxxxx=' + E2, '--folder', 'FOLDER_E3_xxxxxxxx=' + E3);
process.env.SMALL_CHUNK = process.env.SMALL_CHUNK || '7000';
const { ctx, ss, adminTok } = require('./dev-server.js');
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
ok(iss.includes('형식') && iss.includes('연결 필요') && iss.includes('목차에 없음') && iss.includes('중복') && iss.includes('미등록'), '점검: ' + iss.join(','));
ok(r.data.unlinked.length === 1 && r.data.unlinked[0].name === '2026_목차.pdf', '번호·단서 없는 2026_목차.pdf는 연결 필요');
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
const newest = fs.readdirSync(E1).filter(f => /^17_.*\.pdf$/.test(f)).map(f => path.join(E1, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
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
const cases = { '17_홍길동.pdf': '17', '08_김교사.pdf': '8', '청5-광양.pdf': '청05', '청05 광양.pdf': '청05', '기획 1_인터뷰.pdf': '기획1', '00-기획2.pdf': '기획2', '권두2_발간사.pdf': '권두2', '2026_목차.pdf': '', '[최종] 21_이름.pdf': '21', '권두_발간사.pdf': '',
  '1차_수정본.pdf': '', '17번_홍길동.pdf': '17', '17.홍길동.pdf': '17', '17홍길동.pdf': '', '(최종) 21 이름.pdf': '21', '기획1.pdf': '기획1', '3월호.pdf': '',
  '001_권두01_창간호소개_편집위원회.pdf': '권두1', '003_권두03_격려사.pdf': '권두3', '009_17_정책리포트.pdf': '17', '057_청01_목포.pdf': '청01', '012_기획1_인터뷰.pdf': '기획1', '010-1_54_카메라.pdf': '54', '000_24개교육지원청_인포그래픽.pdf': '' };
Object.entries(cases).forEach(([f, want]) => ok(ctx.parseCode_(f) === want, `${f} → '${ctx.parseCode_(f)}'`));

console.log('11. 번호 없는 PDF 자동 연결');
const idx = ctx.matchIndex_(ctx.toc_());
const gc = (t, isName) => ctx.guessCode_(t, idx, isName);
ok(gc('홍길동_원고.pdf', true).code === '18', '파일명 집필자 이름 → 18');
ok(gc('17홍길동.pdf', true).code === '' && gc('17홍길동.pdf', true).cands.join() === '18,17', '앞 숫자(17)와 이름(18)이 다르면 연결 안 함');
ok(gc('18홍길동.pdf', true).code === '18', '앞 숫자와 이름이 같으면 연결');
ok(gc('바다 위 별빛.pdf', true).code === '18', '파일명 제목 조각 → 18');
ok(gc('홍길동_성춘향.pdf', true).code === '' && gc('홍길동_성춘향.pdf', true).cands.join() === '18,19', '두 사람이면 연결 안 하고 후보만');
ok(gc('최종본(2).pdf', true).code === '', '단서 없으면 연결 안 함');
ok(gc('2026_전남광주교육_동행_창간호_목차.pdf', true).code === '', '잡지 이름만 있는 목차 파일은 연결 안 함');
ok(gc('전남광주교육 동행 창간호 | 숲속 작은 도서관에서 만난 친구들 다라중 성춘향 본문', false).code === '19', 'PDF 글 → 19');
ok(gc('전남광주교육 동행 창간호 성춘향 본문', false).code === '', 'PDF 글에 이름 하나뿐이면 연결 안 함');
r = P({ action: 'admin.edAdd', k: A, name: '시험 판', folder: 'FOLDER_E3_xxxxxxxx', deadline: '2026-12-30' });
ok(r.ok && r.data.id === 'E3', '판 E3 생성');
let names = fs.readdirSync(E3).sort();
ok(names.includes('18_홍길동_원고.pdf') && names.includes('청06_가상동부교육지원청.pdf'), '파일명으로 찾은 2개는 이름 앞에 번호: ' + names.join(', '));
r = G({ action: 'init', k: A });
ok(r.data.ed === 'E3' && r.data.rows.find(x => x.id === '18').hasFile && r.data.rows.find(x => x.id === '청06').hasFile, '18·청06 연결');
ok(r.data.issues.filter(i => i.kind === '자동 연결').length === 2, '점검에 자동 연결 2건');
ok(r.data.unlinked.map(u => u.name).sort().join() === '1차_수정본.pdf,목차.pdf,스캔0001.pdf,최종본(2).pdf', '연결 필요 4개: ' + r.data.unlinked.map(u => u.name).join(','));
const U = n => r.data.unlinked.find(u => u.name === n).file;
const fFinal = U('최종본(2).pdf'), fScan = U('스캔0001.pdf'), fToc = U('목차.pdf');
// 화면이 PDF를 조각으로 받아 읽기
const pc = G({ action: 'admin.pdfFile', k: A, ed: 'E3', file: fFinal, part: 0 });
ok(pc.ok && pc.data.parts > 1 && pc.data.chunk === 7000, 'admin.pdfFile 조각 받기');
ok(!G({ action: 'admin.pdfFile', k: A, ed: 'E3', file: 'Fnotmine', part: 0 }).ok, '연결 필요 목록에 없는 파일은 거부');
ok(!G({ action: 'admin.pdfFile', k: T17, ed: 'E3', file: fFinal, part: 0 }).ok, '관리자 아니면 거부');
r = P({ action: 'admin.matchFile', k: A, ed: 'E3', file: fFinal, text: '전남광주교육 동행 창간호\n숲속 작은 도서관에서\n만난 친구들\n다라중 성춘향' });
ok(r.ok && r.data.code === '19', 'PDF 글로 19 찾음: ' + JSON.stringify(r.data));
r = P({ action: 'admin.matchFile', k: A, ed: 'E3', file: fScan, text: '' });
ok(r.ok && r.data.code === '' && r.data.empty, '글자 없는 PDF는 못 찾음');
r = G({ action: 'init', k: A });
ok(r.data.unlinked.find(u => u.file === fScan).tried && !r.data.unlinked.some(u => u.file === fFinal), '읽어 본 파일은 다시 읽지 않게 표시');
r = P({ action: 'admin.linkFile', k: A, ed: 'E3', file: fScan, code: '20' });
ok(r.ok && r.data.files === 4 && r.data.autoLinked === 3, '직접 골라 20번 연결: ' + JSON.stringify(r.data));
ok(!P({ action: 'admin.linkFile', k: A, ed: 'E3', file: fToc, code: '777' }).ok, '목차에 없는 번호는 거부');
r = P({ action: 'admin.linkFile', k: A, ed: 'E3', file: fToc, code: '' });
ok(r.ok && r.data.unlinked === 1, '목차.pdf는 원고 아님으로 빼기');
names = fs.readdirSync(E3).sort();
ok(names.includes('19_최종본(2).pdf') && names.includes('20_스캔0001.pdf') && names.includes('목차.pdf'), '이름 바뀜: ' + names.join(', '));
r = G({ action: 'init', k: A });
ok(['18', '19', '20', '청06'].every(id => r.data.rows.find(x => x.id === id).hasFile), '18·19·20·청06 모두 연결');
ok(r.data.linked.length === 5 && r.data.linked.find(l => l.file === fToc).code === '', '연결 기록 5건(원고 아님 1건 포함)');
ok(r.data.issues.filter(i => i.kind === '직접 연결').length === 1 && r.data.issues.filter(i => i.kind === '자동 연결').length === 3, '점검: 자동 3, 직접 1');
// 잘못 연결된 것을 바로잡기: 20 → 22
r = P({ action: 'admin.linkFile', k: A, ed: 'E3', file: fScan, code: '22' });
ok(r.ok && fs.existsSync(path.join(E3, '22_스캔0001.pdf')), '20번을 22번으로 바로잡으면 이름 앞 번호도 바뀜');
r = G({ action: 'init', k: A });
ok(!r.data.rows.find(x => x.id === '20').hasFile && r.data.rows.find(x => x.id === '22').hasFile, '22번에 연결, 20번은 미등록');
// 사람이 드라이브에서 번호를 직접 고치면 그 번호를 따름
fs.renameSync(path.join(E3, '18_홍길동_원고.pdf'), path.join(E3, '30_홍길동_원고.pdf'));
P({ action: 'admin.sync', k: A, ed: 'E3' });
r = G({ action: 'init', k: A });
ok(!r.data.rows.find(x => x.id === '18').hasFile && r.data.rows.find(x => x.id === '30').hasFile && r.data.linked.length === 4, '드라이브에서 30으로 고치면 30번에 연결');
// 이름을 못 바꾸는 파일(권한)도 연결은 유지
fs.copyFileSync(anyPdf, path.join(E3, '임꺽정.pdf'));
process.env.NO_RENAME = '1';
P({ action: 'admin.sync', k: A, ed: 'E3' });
P({ action: 'admin.sync', k: A, ed: 'E3' });
delete process.env.NO_RENAME;
r = G({ action: 'init', k: A });
ok(fs.existsSync(path.join(E3, '임꺽정.pdf')) && r.data.rows.find(x => x.id === '21').hasFile, '이름을 못 바꿔도 21번 연결 유지');
ok(r.data.issues.some(i => i.kind === '자동 연결' && i.id === '21' && i.text.includes('붙이지는 못했습니다')), '점검에 이름 못 바꾼 사실 표시');
// 인포그래픽보다 본문 PDF, 사진·PPT는 한 줄로
fs.copyFileSync(anyPdf, path.join(E3, '064_청09_본문.pdf'));
fs.copyFileSync(anyPdf, path.join(E3, '064_청09_인포그래픽.pdf'));
const later = new Date(Date.now() + 60000); fs.utimesSync(path.join(E3, '064_청09_인포그래픽.pdf'), later, later);
['사진1.png', '사진2.jpg', '사진3.png', '사진4.png', '안내.pptx'].forEach(f => fs.writeFileSync(path.join(E3, f), 'x'));
P({ action: 'admin.sync', k: A, ed: 'E3' });
r = G({ action: 'init', k: A });
ok(r.data.rows.find(x => x.id === '청09').hasFile && ss.getSheetByName('파일').data.some(row => row[1] === '청09' && row[3] === '064_청09_본문.pdf'), '인포그래픽이 더 새것이어도 본문 PDF를 씀');
ok(r.data.issues.filter(i => i.kind === '형식').length === 1 && r.data.issues.find(i => i.kind === '형식').text.includes('5개'), 'PDF 아닌 파일 5개는 점검 한 줄');
// 큰 값 나눠 저장
const big = { s: '가'.repeat(9000) + '😀' + 'x'.repeat(3000) };
ctx.bigSet_('T', big); ok(JSON.stringify(ctx.bigGet_('T')) === JSON.stringify(big), '큰 기록 나눠 저장·읽기');
ctx.bigSet_('T', { s: 'a' }); ok(ctx.bigGet_('T').s === 'a' && ctx.PropertiesService.getScriptProperties().getProperty('T#3') === null, '줄어들면 남은 칸 지움');

fs.rmSync(TMP, { recursive: true, force: true });

console.log(fails ? `\n실패 ${fails}건` : '\n모두 통과');
process.exit(fails ? 1 : 0);
