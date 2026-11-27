/* =========================================================
   Google Sheets 수신 코드 (Apps Script)
   프로토타입이 보낸 기록을 받아 시트에 한 줄씩 추가한다.
   붙여넣는 곳: 구글 시트 → 확장 프로그램 → Apps Script
   ========================================================= */

function doPost(e) {
  // 여러 참가자가 동시에 보내도 줄이 섞이지 않게 잠금
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    const data = JSON.parse(e.postData.contents);
    const rows = data.rows || [];
    if (rows.length === 0) return ContentService.createTextOutput("empty");

    // 시트가 비어 있으면 첫 줄에 제목(열 이름)을 만든다
    const headers = ["받은시각"].concat(Object.keys(rows[0]));
    if (sheet.getLastRow() === 0) sheet.appendRow(headers);

    const receivedAt = new Date();
    rows.forEach(function (r) {
      sheet.appendRow([receivedAt].concat(headers.slice(1).map(function (h) { return r[h]; })));
    });
    return ContentService.createTextOutput("ok");
  } finally {
    lock.releaseLock();
  }
}
