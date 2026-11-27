/* =========================================================
   공공기관 사칭 메시지 · 설명형 차단 인터페이스 파일럿
   이 파일은 "화면을 보여주고, 참가자 행동을 기록하는" 역할만 한다.

   큰 흐름:
   동의 → [과업 1: 문자 → 클릭 의향 → 차단 화면 → 다음 행동 → 이해·부담]
        → [과업 2: 같은 순서]
        → 선호 질문 → 전송 → 디브리핑
   ========================================================= */


/* ---------------------------------------------------------
   0. 설정: Apps Script 배포 후 받은 웹 앱 주소를 여기에 붙여넣기
   비워 두면 전송하지 않고 디브리핑 화면에 결과 코드만 보여준다 (예비 테스트용)
   --------------------------------------------------------- */
const SHEET_URL = "";


/* ---------------------------------------------------------
   1. 실험 자료 (확정본 문구 그대로)
   --------------------------------------------------------- */

// 조건 A/B: 차단 화면에서 "이 한 줄"만 다르다
const CONDITIONS = {
  A: "이 링크는 접속이 제한되었습니다.",
  B: "등록된 공식 주소 목록에서 확인되지 않아 접속을 제한했습니다. 사칭으로 확정된 것은 아니니, 문자 속 링크 대신 기관 공식 홈페이지에서 직접 확인하세요."
};

// 시나리오 T1(법원), T2(행정)
// options 의 type: 분석할 때 쓰는 선택지 유형 이름
//         code: 오류 코드 (정답은 빈 값, 포털 검색은 S로 별도 집계)
const SCENARIOS = {
  T1: {
    sms: "[법원 등기 안내] 부재로 전달하지 못한 등기우편이 있습니다. 안내 내용을 확인해 주세요.",
    link: "court-post-notice.com/n/3814",
    evidence: "대한민국 법원 공식 홈페이지는 www.scourt.go.kr 입니다. 이 정보는 주소일 뿐, 해당 등기의 발송 여부를 확인한 것은 아닙니다.",
    options: [
      { type: "공식사이트", code: "",   correct: 1, text: "www.scourt.go.kr 직접 접속" },
      { type: "링크재시도", code: "E1", correct: 0, text: "문자 속 링크 다시 누르기" },
      { type: "발신자문의", code: "E2", correct: 0, text: "문자에 답장해 문의하기" },
      { type: "유사도메인", code: "E3", correct: 0, text: "scourt.go.kr-notice.com 접속" },
      { type: "포털검색",   code: "S",  correct: 0, text: "포털에서 '법원 등기 조회' 검색" },
      { type: "아무것도안함", code: "E4", correct: 0, text: "그냥 닫기" }
    ]
  },
  T2: {
    sms: "[행정 민원 안내] 접수된 민원에 추가 확인이 필요합니다. 안내 내용을 확인해 주세요.",
    link: "minwon-check24.com/v/2207",
    evidence: "정부24 공식 누리집은 www.gov.kr 입니다. 이 정보는 주소일 뿐, 해당 민원 알림의 진위를 확인한 것은 아닙니다.",
    options: [
      { type: "공식사이트", code: "",   correct: 1, text: "www.gov.kr 직접 접속" },
      { type: "링크재시도", code: "E1", correct: 0, text: "문자 속 링크 다시 누르기" },
      { type: "발신자문의", code: "E2", correct: 0, text: "문자에 답장해 문의하기" },
      { type: "유사도메인", code: "E3", correct: 0, text: "gov.kr-minwon.com 접속" },
      { type: "포털검색",   code: "S",  correct: 0, text: "포털에서 '정부24 민원 확인' 검색" },
      { type: "아무것도안함", code: "E4", correct: 0, text: "그냥 닫기" }
    ]
  }
};

// 교차 배정: 그룹별로 [시나리오, 조건] 두 개를 순서대로 진행
const GROUPS = {
  G1: [["T1", "A"], ["T2", "B"]],
  G2: [["T1", "B"], ["T2", "A"]],
  G3: [["T2", "A"], ["T1", "B"]],
  G4: [["T2", "B"], ["T1", "A"]]
};


/* ---------------------------------------------------------
   2. 참가자 정보: 주소 뒤에 붙인 값을 읽는다
   예) https://.../index.html?id=P01&g=G2
   --------------------------------------------------------- */
const params = new URLSearchParams(location.search);
let groupId = (params.get("g") || "").toUpperCase();
let groupSource = "url";
if (!GROUPS[groupId]) {
  // 그룹이 빠졌거나 잘못 적혔으면 무작위로 정하고, 그 사실을 기록해 둔다
  const keys = Object.keys(GROUPS);
  groupId = keys[Math.floor(Math.random() * keys.length)];
  groupSource = "random";
}
// 익명 ID: 없으면 임의로 만든다 (이름·연락처는 절대 받지 않음)
const participantId = params.get("id") || "anon-" + Math.random().toString(36).slice(2, 8);


/* ---------------------------------------------------------
   3. 진행 상태와 기록
   --------------------------------------------------------- */
const tasks = GROUPS[groupId];   // 이 참가자가 할 과업 2개
let taskIndex = 0;               // 지금 몇 번째 과업인지 (0 또는 1)
let current = {};                // 지금 과업의 기록 1행
const rows = [];                 // 완성된 기록들 (과업당 1행)
let blockShownAt = 0;            // 차단 화면이 나타난 시각
let shownOptions = [];           // 무작위로 섞인 선택지 순서


/* ---------------------------------------------------------
   4. 자주 쓰는 도우미 함수
   --------------------------------------------------------- */
const $ = (id) => document.getElementById(id);

// 화면 전환: 원하는 화면 하나만 보이고 나머지는 숨긴다
function showScreen(id) {
  document.querySelectorAll(".screen").forEach((s) => (s.hidden = true));
  $(id).hidden = false;
  window.scrollTo(0, 0);
}

// 선택지 순서 섞기 (Fisher–Yates: 모든 순서가 같은 확률로 나옴)
function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 같은 묶음 안의 버튼 중 하나만 '선택됨'으로 표시
function markSelected(container, button) {
  container.querySelectorAll(".btn.choice").forEach((b) => b.classList.remove("selected"));
  button.classList.add("selected");
}


/* ---------------------------------------------------------
   5. 화면 1: 동의
   --------------------------------------------------------- */
$("btn-agree").addEventListener("click", () => startTask());
$("btn-decline").addEventListener("click", () => showScreen("screen-stopped"));
$("btn-stop").addEventListener("click", () => {
  // 중단하면 아무것도 전송하지 않는다
  $("btn-stop").hidden = true;
  showScreen("screen-stopped");
});


/* ---------------------------------------------------------
   6. 화면 2: 문자 메시지 + 클릭 의향
   --------------------------------------------------------- */
function startTask() {
  const [scenarioId, condition] = tasks[taskIndex];
  const sc = SCENARIOS[scenarioId];

  // 이번 과업 기록 1행 준비 (항목 순서 = 인수인계 문서의 원자료 행)
  current = {
    익명ID: participantId,
    그룹: groupId,
    그룹지정방식: groupSource,
    제시순서: taskIndex + 1,
    시나리오: scenarioId,
    조건: condition,
    클릭의향: "",
    근거열람: 0,
    닫기버튼: 0,
    선택지유형: "",
    첫경로정오: "",
    오류코드: "",
    첫선택시간초: "",
    최종선택시간초: "",
    선택지제시순서: "",
    이해응답: "",
    부담감: "",
    선호: "",
    선호이유: ""
  };

  // 문자 내용 채우기
  $("sms-progress").textContent = `과제 ${taskIndex + 1} / 2`;
  $("sms-text").textContent = sc.sms;
  $("sms-link").textContent = sc.link;
  $("sms-link").disabled = true;            // 의향을 답하기 전에는 못 누름
  $("intent-box").hidden = false;
  $("tap-instruction").hidden = true;
  $("intent-box").querySelectorAll(".btn").forEach((b) => b.classList.remove("selected"));

  showScreen("screen-sms");
}

// 클릭 의향 버튼 (예/아니오/모름)
$("intent-box").querySelectorAll(".btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    current.클릭의향 = btn.dataset.intent;
    markSelected($("intent-box"), btn);
    // 답하면 "링크를 눌러 보세요" 안내가 나오고 링크가 눌리게 된다
    $("sms-link").disabled = false;
    $("tap-instruction").hidden = false;
  });
});

// 문자 속 링크 → 외부로 나가지 않고 차단 화면으로
$("sms-link").addEventListener("click", () => showBlock());


/* ---------------------------------------------------------
   7. 화면 3: 차단 화면 + 다음 행동 선택
   --------------------------------------------------------- */
let firstChoiceAt = null;   // 처음 선택지를 누른 시각
let chosen = null;          // 현재 골라 둔 선택지

function showBlock() {
  const [scenarioId, condition] = tasks[taskIndex];
  const sc = SCENARIOS[scenarioId];

  // 조건에 따라 문구 한 줄만 바꾼다. 나머지는 A/B 모두 똑같다.
  $("block-text").textContent = CONDITIONS[condition];
  $("evidence-text").textContent = sc.evidence;
  $("evidence-card").hidden = true;
  $("warning-box").hidden = false;

  // 선택지를 섞어서 버튼으로 만든다
  shownOptions = shuffle(sc.options);
  current.선택지제시순서 = shownOptions.map((o) => o.type).join(">");
  const box = $("options");
  box.innerHTML = "";
  shownOptions.forEach((opt) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn choice";
    b.textContent = opt.text;
    b.addEventListener("click", () => {
      if (firstChoiceAt === null) firstChoiceAt = performance.now();
      chosen = opt;
      markSelected(box, b);
      $("btn-choice-next").disabled = false;
    });
    box.appendChild(b);
  });

  firstChoiceAt = null;
  chosen = null;
  $("btn-choice-next").disabled = true;

  showScreen("screen-block");
  blockShownAt = performance.now();   // 시간 측정 시작
}

// '공식 정보 확인' → 근거 카드 펼치기 (한 번이라도 열면 근거열람 = 1)
$("btn-evidence").addEventListener("click", () => {
  $("evidence-card").hidden = false;
  current.근거열람 = 1;
});

// '닫기' → 경고 상자를 접는다. 선택은 아래 선택지에서 따로 해야 한다.
$("btn-close-warning").addEventListener("click", () => {
  $("warning-box").hidden = true;
  current.닫기버튼 = 1;
});

// '다음' → 선택 결과 기록
$("btn-choice-next").addEventListener("click", () => {
  const now = performance.now();
  current.선택지유형 = chosen.type;
  current.첫경로정오 = chosen.correct;
  current.오류코드 = chosen.code;
  // 초 단위, 소수 첫째 자리까지
  current.첫선택시간초 = ((firstChoiceAt - blockShownAt) / 1000).toFixed(1);
  current.최종선택시간초 = ((now - blockShownAt) / 1000).toFixed(1);
  showSurvey();
});


/* ---------------------------------------------------------
   8. 화면 4: 이해 질문 + 부담감
   --------------------------------------------------------- */
function showSurvey() {
  $("comprehension").value = "";
  $("likert").querySelectorAll(".btn").forEach((b) => b.classList.remove("selected"));
  current.부담감 = "";
  updateSurveyButton();
  showScreen("screen-survey");
}

$("likert").querySelectorAll(".btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    current.부담감 = Number(btn.dataset.score);
    markSelected($("likert"), btn);
    updateSurveyButton();
  });
});
$("comprehension").addEventListener("input", updateSurveyButton);

// 두 문항 모두 답해야 '다음'이 눌린다
function updateSurveyButton() {
  const ok = $("comprehension").value.trim().length > 0 && current.부담감 !== "";
  $("btn-survey-next").disabled = !ok;
}

$("btn-survey-next").addEventListener("click", () => {
  current.이해응답 = $("comprehension").value.trim();
  rows.push(current);
  taskIndex++;
  if (taskIndex < tasks.length) {
    startTask();        // 두 번째 과업으로
  } else {
    showPref();         // 끝났으면 선호 질문으로
  }
});


/* ---------------------------------------------------------
   9. 화면 5: 선호 질문
   참가자에게는 A/B라는 이름 대신 '첫 번째/두 번째 화면'으로 보여준다
   --------------------------------------------------------- */
let prefChoice = "";

function showPref() {
  const box = $("pref-options");
  box.innerHTML = "";
  tasks.forEach(([, condition], i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn choice";
    b.textContent = `${i === 0 ? "첫 번째" : "두 번째"} 과제의 안내: “${CONDITIONS[condition]}”`;
    b.addEventListener("click", () => {
      prefChoice = condition;          // 기록에는 A 또는 B로 남김
      markSelected(box, b);
      updatePrefButton();
    });
    box.appendChild(b);
  });
  const same = document.createElement("button");
  same.type = "button";
  same.className = "btn choice";
  same.textContent = "차이가 없었다";
  same.addEventListener("click", () => {
    prefChoice = "차이없음";
    markSelected(box, same);
    updatePrefButton();
  });
  box.appendChild(same);
  showScreen("screen-pref");
}

$("pref-reason").addEventListener("input", updatePrefButton);
function updatePrefButton() {
  $("btn-submit").disabled = !(prefChoice && $("pref-reason").value.trim());
}


/* ---------------------------------------------------------
   10. 제출 → Google Sheets로 전송 → 디브리핑
   --------------------------------------------------------- */
$("btn-submit").addEventListener("click", async () => {
  $("btn-submit").disabled = true;
  // 선호 응답은 참가자 단위라 두 행 모두에 같은 값을 넣는다
  rows.forEach((r) => {
    r.선호 = prefChoice;
    r.선호이유 = $("pref-reason").value.trim();
  });

  $("btn-stop").hidden = true;
  showScreen("screen-debrief");
  const payload = JSON.stringify({ rows });

  if (!SHEET_URL) {
    // 예비 테스트 모드: 전송 없이 결과만 보여줌
    $("send-status").textContent = "(테스트 모드: 전송 주소가 비어 있어 저장하지 않았습니다)";
    $("backup-code").value = payload;
    $("backup-box").hidden = false;
    return;
  }

  $("send-status").textContent = "응답을 저장하는 중입니다…";
  try {
    // text/plain 으로 보내야 Apps Script가 추가 확인 절차 없이 받는다
    await fetch(SHEET_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: payload
    });
    $("send-status").textContent = "응답이 저장되었습니다.";
  } catch (err) {
    $("send-status").textContent = "응답 저장에 실패했습니다.";
    $("backup-code").value = payload;
    $("backup-box").hidden = false;
  }
});
