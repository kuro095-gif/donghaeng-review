# 동행 원고 검토실

『전남광주교육 동행』 창간호 최종 원고(PDF)를 집필자·편집위원회에게 보여 주고, PDF 위에 바로 메모를 받고, 원고별로 누가 언제 확인(OK)했는지 기록하는 페이지입니다.

- 화면: 이 저장소(`index.html`, `assets/`)를 GitHub Pages로 배포합니다.
- 데이터 창구: `apps-script/Code.gs`를 기록 시트의 Apps Script에 붙여 넣어 웹 앱으로 배포합니다.
- 데이터: 구글 시트 「동행 원고 검토실 기록」과 드라이브 PDF 폴더. 목차·이름·메모·확인 기록은 시트에만 있고 이 저장소에는 없습니다.

받은 링크(`?k=…`)로만 열립니다. 링크 종류에 따라 할 수 있는 일이 다릅니다.

| 링크 | 볼 수 있는 원고 | 할 수 있는 일 |
|---|---|---|
| 관리자 | 전체 | 메모 처리(반영·미반영·보류), 대시보드, 수정 지시서 내보내기, 판·링크 관리, 대리 승인, 인쇄 확정 |
| 편집위원 | 전체 | 메모, 답글, 편집위원 검토 완료 |
| 집필자 | 내 원고 | 메모, 답글, 체크리스트 승인 |
| 일반 | 전체 | 메모, 답글, 확인 |

## 파일

| 경로 | 내용 |
|---|---|
| `index.html`, `assets/app.js`, `assets/style.css` | 화면 (PDF.js로 PDF 표시, 메모 패널, 관리자 화면) |
| `assets/config.js` | Apps Script 웹 앱 주소(`API_URL`) |
| `apps-script/Code.gs` | 서버 전체. Apps Script 편집기의 `Code.gs`에 통째로 붙여 넣는 파일 |
| `docs/배포안내.md` | 배포 순서와 운영 방법 |
| `tools/` | 로컬 시험 도구 (Apps Script로 옮기지 않음) |

## 로컬 시험

Apps Script와 시트·드라이브를 흉내 내는 모의 서버로 `Code.gs`를 그대로 돌려 봅니다.

```bash
node tools/dev-server.js --toc tools/sample-toc.json --folder E1=<PDF 폴더> --port 8787
```

```bash
node tools/test-api.js tools/sample-toc.json <1판 PDF 폴더> <2판 PDF 폴더>
```

`tools/sample-toc.json`은 가짜 제목·이름으로 만든 시험용 목차입니다.
