// 로컬 시험용 모의 서버: apps-script/Code.gs를 Node에서 실행하고, 화면(index.html)도 함께 띄웁니다.
// 사용: node tools/dev-server.js --toc tools/sample-toc.json --folder E1=./samples/pdf --port 8787
// 구글 시트·드라이브 대신 메모리와 로컬 폴더를 씁니다. Apps Script로 옮기는 파일이 아닙니다.
const vm = require('vm'), fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(arg('port', 8787));
const FOLDERS = {}; // 폴더ID → 로컬 경로
args.forEach((a, i) => { if (a === '--folder') { const [id, p] = args[i + 1].split('='); FOLDERS[id] = path.resolve(p); } });

// ── 시트 흉내 ──
function makeSheet(name) {
  const data = [];
  const sh = {
    data, getName: () => name,
    getLastRow: () => { for (let r = data.length; r > 0; r--) if ((data[r - 1] || []).some(v => v !== '' && v !== undefined && v !== null)) return r; return 0; },
    getRange: (r, c, nr = 1, nc = 1) => {
      const rg = {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const v = (data[r - 1 + i] || [])[c - 1 + j]; return v === undefined || v === null ? '' : v; })),
        setValues: vals => { vals.forEach((row, i) => row.forEach((v, j) => { data[r - 1 + i] = data[r - 1 + i] || []; data[r - 1 + i][c - 1 + j] = cellIn(v); })); return rg; },
        setValue: v => { data[r - 1] = data[r - 1] || []; data[r - 1][c - 1] = cellIn(v); return rg; },
        clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (data[r - 1 + i]) data[r - 1 + i][c - 1 + j] = ''; return rg; },
        setFontWeight: () => rg, setBackground: () => rg
      };
      return rg;
    },
    appendRow: row => { data[sh.getLastRow()] = row.map(cellIn); },
    setFrozenRows: () => {}
  };
  return sh;
}
// 시트처럼: 수식 방지용 ' 는 떼고, 숫자처럼 보이는 글자는 숫자로
const cellIn = v => {
  if (typeof v === 'string' && v.startsWith("'")) return v.slice(1);
  if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
};
const sheets = [makeSheet('시트1')];
const ss = {
  getSheetByName: n => sheets.find(s => s.getName() === n) || null,
  insertSheet: n => { const s = makeSheet(n); sheets.push(s); return s; },
  getSheets: () => sheets
};

// ── 드라이브 흉내 ──
const fileIndex = {}; // id → 지금 경로
const idByPath = {};  // 경로 → id (이름을 바꿔도 id는 그대로)
const fid = p => idByPath[p] || (idByPath[p] = 'F' + crypto.createHash('md5').update(p).digest('hex').slice(0, 20));
function fileObj(p0) {
  const id = fid(p0); fileIndex[id] = p0;
  const cur = () => fileIndex[id];
  const ext = () => path.extname(cur()).toLowerCase();
  return {
    getId: () => id, getName: () => path.basename(cur()), getSize: () => fs.statSync(cur()).size, getLastUpdated: () => fs.statSync(cur()).mtime,
    getMimeType: () => ext() === '.pdf' ? 'application/pdf' : ext() === '.hwpx' ? 'application/hwp+zip' : 'application/octet-stream',
    getBlob: () => ({ getBytes: () => Array.from(fs.readFileSync(cur())) }),
    setName: n => {
      if (process.env.NO_RENAME) throw new Error('권한 없음');
      const np = path.join(path.dirname(cur()), n);
      const t = fs.statSync(cur()).mtime;
      fs.renameSync(cur(), np); fs.utimesSync(np, t, t);
      delete idByPath[cur()]; idByPath[np] = id; fileIndex[id] = np;
    }
  };
}
const DriveApp = {
  getFolderById: id => {
    const dir = FOLDERS[id];
    if (!dir || !fs.existsSync(dir)) throw new Error('폴더 없음 ' + id);
    return {
      getName: () => path.basename(dir),
      getFiles: () => { const fl = fs.readdirSync(dir).filter(f => fs.statSync(path.join(dir, f)).isFile()).map(f => fileObj(path.join(dir, f))); let i = 0; return { hasNext: () => i < fl.length, next: () => fl[i++] }; }
    };
  },
  getFileById: id => { if (!fileIndex[id]) throw new Error('파일 없음'); return fileObj(fileIndex[id]); }
};

const props = {};
const fmt = (d, tz, f) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .formatToParts(d).map(x => [x.type, x.value]));
  return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour === '24' ? '00' : p.hour).replace('mm', p.minute).replace('ss', p.second);
};
const ctx = {
  console, Date, JSON, Math, Number, String, Array, Object, isFinite, parseInt, isNaN, Error, encodeURIComponent,
  SpreadsheetApp: { getActiveSpreadsheet: () => ss, getUi: () => ({ alert: (...a) => console.log('[alert]', ...a), ButtonSet: { OK: 1 }, createMenu: () => { const m = { addItem: () => m, addSeparator: () => m, addToUi: () => m }; return m; } }) },
  PropertiesService: { getScriptProperties: () => ({
    getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; },
    getProperties: () => Object.assign({}, props),
    setProperties: o => { Object.entries(o).forEach(([k, v]) => { if (Buffer.byteLength(String(v)) > 9216) throw new Error('속성 값이 9KB를 넘습니다: ' + k); props[k] = String(v); }); }
  }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
  Utilities: { formatDate: fmt, getUuid: () => crypto.randomUUID(), base64Encode: b => Buffer.from(b).toString('base64') },
  ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  DriveApp,
  ScriptApp: { getOAuthToken: () => 'x', getProjectTriggers: () => [], newTrigger: () => { const t = { timeBased: () => t, everyHours: () => t, create: () => t }; return t; } },
  UrlFetchApp: {
    fetch: (url, o) => { // Drive API 범위 읽기 흉내
      const id = decodeURIComponent(url.match(/files\/([^?]+)/)[1]);
      const buf = fs.readFileSync(fileIndex[id]);
      const [a, b] = o.headers.Range.replace('bytes=', '').split('-').map(Number);
      return { getResponseCode: () => 206, getContent: () => Array.from(buf.subarray(a, b + 1)) };
    }
  }
};
vm.createContext(ctx);
let code = fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8');
if (process.env.SMALL_CHUNK) code = code.replace('4 * 1024 * 1024', process.env.SMALL_CHUNK); // 분할 전송 시험용
vm.runInContext(code, ctx, { filename: 'Code.gs' });
ctx.setup();

// 목차 넣기
const tocPath = arg('toc');
if (tocPath) {
  const rows = JSON.parse(fs.readFileSync(tocPath, 'utf8'));
  ss.getSheetByName('원고').getRange(2, 1, rows.length, rows[0].length).setValues(rows);
}
const adminTok = ss.getSheetByName('링크').data[1][0];
module.exports = { ctx, ss, props, adminTok };

// ── HTTP ──
if (require.main === module) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json' };
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/exec') {
      const send = out => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(out.s); };
      if (req.method === 'POST') {
        let body = ''; req.on('data', c => { body += c; }); req.on('end', () => send(ctx.doPost({ postData: { contents: body } })));
      } else send(ctx.doGet({ parameter: Object.fromEntries(u.searchParams) }));
      return;
    }
    if (u.pathname === '/assets/config.js') {
      res.writeHead(200, { 'Content-Type': types['.js'] });
      return res.end(`window.DH_CONFIG = { API_URL: 'http://localhost:${PORT}/exec' };`);
    }
    if (u.pathname === '/__sheet') { // 시험용: 시트 내용 보기
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(Object.fromEntries(sheets.map(s => [s.getName(), s.data])), null, 1));
    }
    let p = path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  }).listen(PORT, () => {
    console.log(`검토실 모의 서버: http://localhost:${PORT}/?k=${adminTok}  (관리자)`);
  });
}
