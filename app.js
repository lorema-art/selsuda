/* 셀러들의 수다 — 모바일(PWA)
 * PC 프로그램과 같은 두뇌(구글 앱스크립트)를 그대로 씁니다.
 * 담는 기능: 홈(공지·라이브) / 컨설팅 / 질문 / 재고·배송요청
 * PC 전용(여기 없음): 내장 브라우저, 스마트스토어 자동연동, 운송장 자동입력, 화면캡처 첨부
 */
'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl2br = (s) => esc(s).replace(/\n/g, '<br>');

let session = null;
let cur = 'home';

// ── 통신 ─────────────────────────────────────────────
// 구글 앱스크립트는 한동안 안 쓰면 잠들어서, 처음 깨울 때 20~30초가 걸린다.
// 넉넉히 기다리고(60초), 실패하면 한 번 더 시도한다. (두 번째는 깨어 있어서 대부분 빠름)
const CALL_TIMEOUT = 60000;
async function call(url, action, extra, _retry) {
  if (!url) throw new Error('연결 주소가 없어요');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CALL_TIMEOUT);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({
        action,
        userId: session ? session.userId : '',
        nickname: session ? session.nickname : '',
        cohort: session ? session.cohort : '',
        name: myName()
      }, extra || {}))
    });
    return await res.json();
  } catch (e) {
    // 다시 보내기는 조회(get·check)만 — 저장 요청을 다시 보내면 두 번 등록될 수 있다(10-15)
    if (!_retry && /^(get|check)/.test(String(action))) return call(url, action, extra, true);
    throw e;
  } finally { clearTimeout(timer); }
}
// 앱을 열자마자 두뇌들을 미리 깨워둔다(결과는 안 씀) → 실제로 누를 땐 빠르게 응답
function warmUp() {
  ['questionsUrl', 'coachingUrl', 'deliveryUrl', 'apiUrl'].forEach(k => {
    const u = BRAIN[k];
    if (u) { try { fetch(u, { method: 'GET', mode: 'no-cors', cache: 'no-store' }).catch(() => {}); } catch (_) {} }
  });
}
const api = (a, e) => call(BRAIN.apiUrl, a, e);

// 저장된 세션의 기수는 낡을 수 있다 (강사가 메인시트에서 기수를 고쳐도 폰은 모름).
//  앱을 열 때 현재 기수를 다시 물어보고 달라졌으면 갱신한다.
async function refreshSessionCohort() {
  if (!session || !session.userId) return false;
  try {
    const d = await api('whoami', { userId: session.userId });
    if (d && d.blocked) {   // 🚫 강사가 전체명단에서 '아님' 표시(11-12) → 로그아웃
      store.del('session');
      alert('🚫 수강생 확인이 되지 않은 계정이라 로그인할 수 없어요.\n\n담당 강사님께 연락해 주세요.');
      location.reload(); return false;
    }
    if (!d || !d.ok || !d.cohort) return false;
    if (String(d.cohort) === String(session.cohort || '') &&
        (!d.nickname || d.nickname === session.nickname)) return false;
    session.cohort = d.cohort;
    if (d.nickname) session.nickname = d.nickname;
    store.set('session', session);
    return true;
  } catch (_) { return false; }   // 서버가 옛 버전이면 조용히 넘어간다
}

const qApi = (a, e) => call(BRAIN.questionsUrl, a, e);
// 컨설팅은 기수마다 담당 강사 시트가 다르다.
//  ⚠ 예전에는 기수와 무관하게 BRAIN.coachingUrl(= 뷰셀 시트) 하나만 불러서,
//    다른 기수 학생도 뷰셀 코치 자리를 예약할 수 있었다. 이제 기수로 갈라 부른다.
// 기수 이름 비교용 키 — 공백·괄호 무시 ('뷰셀 1기' == '뷰셀1기'). PC·서버와 같은 규칙.
function cohortKey(s) { return String(s == null ? '' : s).replace(/[\s()（）]/g, '').toLowerCase(); }
function coachingUrlFor(cohort) {
  const k = cohortKey(cohort);
  if (!k) return '';
  const list = (window.COACHING || []);
  for (const ins of list) if ((ins.cohorts || []).some(c => cohortKey(c) === k)) return ins.url || '';
  return '';                                  // 목록에 없는 기수 = 연결 안 함
}
const coApi = (a, e) => {
  const url = coachingUrlFor(session && session.cohort);
  if (!url) return Promise.reject(new Error('NO_COACHING'));
  return call(url, a, e);
};
const dlApi = (a, e) => call(BRAIN.deliveryUrl, a, e).then(d => { if (d && d.suspended) { try { showSuspendLock(d.suspend); } catch (_) {} } return d; });   // 🚫 서버가 이용정지로 막으면 잠금

// ── 저장 ─────────────────────────────────────────────
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
  del(k) { try { localStorage.removeItem(k); } catch (_) {} }
};
const myName = () => String(store.get('realName', '') || '').trim();

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2400);
}
let _sheetLocked = false;                 // true면 배경을 눌러도 안 닫힘(확인 버튼만)
function sheet(html, lock) { $('sheetCard').innerHTML = html; _sheetLocked = !!lock; $('sheet').classList.remove('hidden'); }
function closeSheet(force) {
  if (_sheetLocked && !force) return;      // 잠긴 팝업은 확인 눌러야 닫힘
  _sheetLocked = false; $('sheet').classList.add('hidden');
}
window.closeSheet = closeSheet;
$('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

// ── 로그인 ───────────────────────────────────────────
function fmtPhone(v) {
  const d = String(v || '').replace(/[^0-9]/g, '').slice(0, 11);
  if (d.length < 4) return d;
  if (d.length < 8) return d.slice(0, 3) + '-' + d.slice(3);
  return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
}
$('lgId').addEventListener('input', e => { e.target.value = fmtPhone(e.target.value); });

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const userId = $('lgId').value.trim(), userPw = $('lgPw').value;
  const msg = (t, k) => { const m = $('lgMsg'); m.textContent = t || ''; m.className = 'msg' + (k ? ' ' + k : ''); };
  if (!/^010-\d{4}-\d{4}$/.test(userId)) { msg('전화번호를 010-0000-0000 형식으로 입력해주세요.', 'err'); return; }
  $('lgBtn').disabled = true; $('lgBtn').textContent = '확인 중…'; msg('');
  const slow = setTimeout(() => { msg('서버를 깨우는 중이에요. 처음엔 20~30초 걸릴 수 있어요 🙂'); }, 4000);
  try {
    const d = await api('login', { userId, userPw });
    if (d && d.ok) {
      session = { userId, nickname: d.nickname || '', cohort: d.cohort || '' };
      store.set('session', session);
      enterMain();
      setTimeout(mPatchPopup, 1200);
      setTimeout(askPushOnOpen, 2500);   // 🔔 폰 알림 꺼져 있으면 켤지 묻기(11-16)
    } else { msg((d && d.error) || '로그인에 실패했어요.', 'err'); }
  } catch (_) { msg('연결이 오래 걸리고 있어요. 잠시 후 [로그인]을 한 번 더 눌러주세요.', 'err'); }
  clearTimeout(slow);
  $('lgBtn').disabled = false; $('lgBtn').textContent = '로그인';
});

// 🔠 글자 크기(12-24 뷰셀): 누를 때마다 100 → 115 → 130 → 150 → 100%. 모든 화면(본문·아래서 올라오는 창)에 같이 적용, 폰에 기억
const M_FONT_STEPS = [1, 1.15, 1.3, 1.5];
function mFontApply(z) {
  z = M_FONT_STEPS.indexOf(z) >= 0 ? z : 1;
  ['pane', 'sheetCard'].forEach(id => { const el = $(id); if (el) el.style.zoom = z === 1 ? '' : String(z); });
  const lv = $('fontLv'); if (lv) lv.textContent = Math.round(z * 100) + '%';
}
function mFontGet() { const v = Number(localStorage.getItem('mFontZoom')); return M_FONT_STEPS.indexOf(v) >= 0 ? v : 1; }
$('btnFont').addEventListener('click', () => {
  const cur = mFontGet(), next = M_FONT_STEPS[(M_FONT_STEPS.indexOf(cur) + 1) % M_FONT_STEPS.length];
  localStorage.setItem('mFontZoom', String(next)); mFontApply(next);
  toast('글자 크기 ' + Math.round(next * 100) + '%');
});
mFontApply(mFontGet());

$('btnLogout').addEventListener('click', () => {
  if (!confirm('로그아웃할까요?')) return;
  store.del('session'); location.reload();
});

function enterMain() {
  $('meNick').textContent = session.nickname || session.userId;
  $('meCohort').textContent = session.cohort || '';
  $('loginView').classList.add('hidden');
  $('mainView').classList.remove('hidden');
  go('home');
  applyTabConfig();                    // 기수별로 숨긴/잠근 탭 반영 (PC 앱과 같은 시트 설정)
  try { showInstallBar(); } catch (_) {}
  setTimeout(() => { try { checkLogisticsMessages(); } catch (_) {} }, 1200);
  setTimeout(() => { try { checkBuyinsM(); } catch (_) {} }, 4000);   // 💸 매입가 제안 팝업(11-21)
  setTimeout(() => { try { checkPriceAlertsM(); } catch (_) {} }, 6000);   // 📈 새 가격 알림
  startOfficeWatchM();                 // 🏢 온라인 사무실 열리면 입장 팝업
}

// ── 기수별 탭 설정 (숨김 / 잠금) ──────────────────────
//  메인시트 '탭설정' 에서 기수마다 정한다. PC 앱과 똑같은 설정을 그대로 따른다.
//    N · X · 숨김 · OFF  → 아예 안 보임
//    잠금 · LOCK · 준비중 → 보이긴 하는데 누르면 안내만 뜸
//  기수 칸을 '전체' 로 하면 모든 기수에 적용된다.
let TABCFG = { hidden: new Set(), locked: new Set(), msg: null };
// 시트의 탭 이름 → 폰 앱의 탭
const TAB_MAP = {
  '1:1컨설팅': 'coach', '질문하기': 'ask', '오늘의할인': 'deals', '마진계산기': 'margin', '구매대행': 'buy', '공동구매': 'gb', '매입요청': 'br', '건의사항': 'sg', '판매장부': 'ld', '가격추이': 'pt', '사입계산기': 'bc', '뜨는상품': 'tr', '온라인사무실': 'office', '소싱주의': 'warn', '주소지확인': 'addr'
};
function tabKeyOf(tab) {                     // 폰 탭 → 시트 이름(되찾기)
  for (const k in TAB_MAP) if (TAB_MAP[k] === tab) return k;
  return null;
}
async function applyTabConfig() {
  let d = null;
  try { d = await api('getTabConfig', { cohort: session && session.cohort }); } catch (_) { return; }
  if (!d || !d.ok) return;
  const H = new Set(d.hidden || []), L = new Set(d.locked || []);
  TABCFG = { hidden: new Set(), locked: new Set(), msg: d.lockMsg || null };
  Object.keys(TAB_MAP).forEach(k => {
    if (H.has(k)) TABCFG.hidden.add(TAB_MAP[k]);
    else if (L.has(k)) TABCFG.locked.add(TAB_MAP[k]);
  });
  // 11-03 메뉴 분리: 재고(inv) · 배송(ship) 따로. '택배관리'(옛 키) = 둘 다
  if (H.has('택배관리') || H.has('재고관리')) TABCFG.hidden.add('inv'); else if (L.has('택배관리') || L.has('재고관리')) TABCFG.locked.add('inv');
  if (H.has('택배관리') || H.has('배송요청')) TABCFG.hidden.add('ship'); else if (L.has('택배관리') || L.has('배송요청')) TABCFG.locked.add('ship');
  document.querySelectorAll('.tab').forEach(b => {
    b.style.display = TABCFG.hidden.has(b.dataset.tab) ? 'none' : '';
  });
  if (TABCFG.hidden.has(cur)) go('home');    // 보고 있던 탭이 숨겨졌으면 홈으로
}
// 잠긴 탭을 눌렀을 때 — 문구는 시트('잠금안내')에서 온다
function showLockedTab() {
  const m = TABCFG.msg || {};
  const title = m.title || '준비 중이에요';
  const body = m.body || ('이 기능은 아직 열리지 않았어요.' + String.fromCharCode(10) + '담당자에게 문의해주세요.');
  const btn = (m.btnText && m.btnUrl)
    ? `<a class="btn" href="${esc(m.btnUrl)}" target="_blank" rel="noopener">${esc(m.btnText)}</a>` : '';
  sheet(`<h3>🔒 ${esc(title)}</h3>
    <p class="muted" style="line-height:1.75;margin:8px 0 14px">${nl2br(esc(body))}</p>
    ${btn}<button class="btn ghost" onclick="closeSheet()" style="margin-top:8px">닫기</button>`);
}

// ── 탭 ───────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
function go(tab) {
  if (TABCFG.hidden.has(tab)) return;                     // 숨긴 탭은 아예 안 열린다
  if (TABCFG.locked.has(tab)) { showLockedTab(); return; }  // 잠긴 탭은 안내만
  cur = tab;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('pane').scrollTop = 0;
  ({ home: viewHome, coach: viewCoach, ask: viewAsk, ship: () => { DL.tab = 'ship'; viewShip(); }, inv: () => { DL.tab = 'inv'; viewShip(); }, buy: viewBuy, gb: viewGroupBuy, br: viewBuyin, sg: viewSuggest, ld: () => viewLedger(), pt: viewPriceTrend, bc: viewBuyCalc, tr: viewTrend, office: viewOffice, warn: viewSWarn, addr: viewAddr, faq: viewFaq, margin: viewMargin, deals: viewDeals }[tab] || viewHome)();
}
window.go = go;
const loading = (t) => {
  $('pane').innerHTML = `<div class="spin">${t || '불러오는 중…'}<br><span style="font-size:12px">처음엔 조금 오래 걸릴 수 있어요</span></div>`;
};

// ── 홈 ───────────────────────────────────────────────
async function viewHome() {
  loading();
  let notice = [], live = [];
  try { const d = await api('getAnnouncements'); if (d && d.ok) notice = d.items || []; } catch (_) {}
  try { const d = await api('getLiveSchedule'); if (d && d.ok) live = d.items || []; } catch (_) {}
  let h = `<div class="hero">
      <h2>${esc(session.nickname || '반가워요')} 님, 오늘도 화이팅!</h2>
      <p>${esc(session.cohort || '')}</p>
    </div>
    <div class="quick">
      <button onclick="go('office')"><i>🏢</i>온라인 사무실</button>
      <button onclick="go('coach')"><i>💎</i>컨설팅 신청</button>
      <button onclick="go('ask')"><i>💬</i>질문하기</button>
      <button onclick="go('faq')" data-faq="1"><i>❓</i>자주 묻는 질문</button>
      <button onclick="go('inv')"><i>📦</i>재고관리</button>
      <button onclick="go('ship')"><i>🚚</i>배송요청</button>
      <button onclick="mpInquiry()"><i>📮</i>물류 문의</button>
      <button onclick="go('buy')"><i>🛒</i>구매대행</button>
      <button onclick="go('gb')"><i>🤝</i>공동구매</button>
      <button onclick="go('br')"><i>💸</i>매입요청</button>
      <button onclick="go('ld')"><i>📒</i>판매장부</button>
      <button onclick="go('pt')"><i>📈</i>가격추이</button>
      <button onclick="go('bc')"><i>🧮</i>사입 계산기</button>
      <button onclick="go('tr')"><i>🚀</i>뜨는 상품</button>
      <button onclick="go('addr')"><i>🏠</i>주소지 확인</button>
      <button onclick="go('warn')"><i>🚫</i>소싱주의</button>
      <button onclick="go('sg')"><i>💡</i>건의사항</button>
      <button onclick="go('deals')"><i>🏷️</i>오늘의 할인</button>
      <button onclick="go('margin')"><i>💰</i>마진 계산기</button>
      <button onclick="openRecharge()"><i>💳</i>선불 충전</button>
    </div><button class="navEditLink guideLink" onclick="mGuide()">📖 사용법</button><button class="navEditLink" onclick="mNavEdit()">✏️ 메뉴 편집</button><button class="navEditLink" onclick="mPushFix()">🔔 폰 알림 확인</button><div id="mMbBanner"></div><div id="mGbBanner"></div>`;
  if (notice.length) {
    h += `<div class="sec">📢 공지사항</div>`;
    h += notice.map(n => `<div class="card"><b>${esc(n.title || '')}</b><div class="noticeBox" style="margin-top:8px">${nl2br(n.body || '')}</div></div>`).join('');
  }
  const today = new Date().toISOString().slice(0, 10);
  const up = live.filter(x => !x.date || x.date >= today).slice(0, 6);
  if (up.length) {
    h += `<div class="sec">📺 라이브 방송</div><div class="card">` + up.map(x => `
      <div class="liveRow">
        <span class="liveD">${esc((x.date || '').slice(5))}</span>
        <span class="liveT">${esc(x.time || '')}</span>
        <span>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title || '')}</a>` : esc(x.title || '')}</span>
      </div>`).join('') + `</div>`;
  }
  const inst = installRowHtml();
  if (inst) h += `<div class="sec">📱 설치</div>` + inst;
  h += `<div class="sec">ℹ️ 안내</div><div class="card muted" style="font-size:13px;line-height:1.8">
      상품등록·소싱처럼 <b>직접 작업하는 기능</b>은 PC 프로그램에서 이용해주세요.<br>
      여기서는 컨설팅 신청, 질문, 재고·배송요청을 편하게 하실 수 있어요.
    </div>`;
  h += `<div style="margin:18px 6px 8px;font-size:11px;color:#999;line-height:1.5">ℹ️ 오늘의 할인에 나오는 일부 상품 링크는 쿠팡 파트너스 등 제휴 활동의 일환으로, 이를 통해 구매하시면 셀러들의 수다가 일정액의 수수료를 제공받을 수 있습니다. (구매하시는 가격은 똑같아요)</div>`;   // 12-09 루크: 제휴(쿠팡파트너스 등) 안내 — 모바일엔 설정 화면이 없어 홈 맨 아래
  $('pane').innerHTML = h;
  document.querySelectorAll('.quick button').forEach(b => { b.dataset.q = quickLabel(b); });   // ✏️ 버튼 이름 = 숨김 키
  applyQuickHideM();
  loadFaqM();
  homeGbBanner();   // 🤝 자리 남은 공동구매 공지(화면은 먼저 그리고 뒤에 채움)
  homeMbBanner();   // 📮 내 사서함번호 공지(10-15)
  mGuideFirst();    // 📖 처음 한 번 사용법(11-24)
}
// ── 🏢 온라인 사무실 (11-02 루크) ─────────────────────
//  강사가 메인시트 '온라인사무실' 탭에 넣은 줌 회의. 열려 있으면 입장 팝업(회의마다 하루 한 번) — PC와 같은 규칙.
let OFFICE = [];
async function fetchOfficeM() {
  try { const d = await api('getOffice', { cohort: session && session.cohort }); return (d && d.ok) ? d : null; }
  catch (_) { return null; }
}
const officeKeyM = (it) => [it.date, it.meetingId, it.url].join('|');
function officeCardM(it, i) {
  const badge = `<span class="ofBadge on">● 지금 열려 있어요</span>`;
  const line = (label, v) => v ? `<div class="ofLine"><span class="ofLbl">${label}</span><b class="ofVal">${esc(v)}</b>
      <button class="btn sm ghost" data-v="${esc(v)}" onclick="officeCopyM(this)">복사</button></div>` : '';
  return `<div class="card ofCard">
    <div class="ofHead"><b>${esc(it.title)}</b>${badge}</div>
    ${line('회의 ID', it.meetingId)}${line('비밀번호', it.password)}
    ${it.notice ? `<div class="ofNotice">${nl2br(it.notice)}</div>` : ''}
    ${it.url ? `<button class="btn" style="margin-top:12px" onclick="officeEnterM(${i})">🚪 온라인 사무실 입장하기</button>` : ''}
  </div>`;
}
// 입장 전 주의사항(11-03 루크) — 줌 화면에 띄우는 안내와 같은 내용, PC와 동일
const OFFICE_RULES = `<div class="ofRules"><b>📌 입장 전 꼭 읽어주세요</b><ul>
    <li>질문은 <b>프로그램 → 질문하기 → 온라인 사무실</b> 댓글로 남겨주세요 (순서대로 확인해서 안내드려요)</li>
    <li>친목보다 <b>함께 일하며 배우고 나누는 공간</b>이에요. 예의는 필수입니다</li>
    <li class="ofRuleWarn">감정싸움·분쟁이 생기면 누가 옳고 그른지와 관계없이 <b>두 분 모두 제재</b>합니다</li>
    <li>🙏 누군가 도움을 주었다면 꼭 짧게라도 <b>감사 인사</b>를 남겨주세요</li>
  </ul></div>`;
const OFFICE_TIP_ZOOM = `<p class="muted" style="font-size:12px;line-height:1.7">💡 줌 앱이 없으면 처음 한 번 설치 화면이 나와요. 비밀번호를 물어보면 [복사]해 둔 걸 붙여넣으세요.</p>`;
// 🐳 12-04 루크 "온라인 사무실을 줌 대신 웨일온으로 — 설치링크와 입장 방법 안내"
const WHALE_PLAY = 'https://play.google.com/store/apps/details?id=com.naver.whale', WHALE_IOS = 'https://apps.apple.com/app/id1374073304';
const isZoomUrlM = (u) => /zoom\.us\//i.test(String(u || ''));
const whaleStore = () => isIOS() ? WHALE_IOS : WHALE_PLAY;
const OFFICE_HOWTO = () => `<div class="ofRules" style="background:#eef6ff;border-color:#c5dcf5"><b>🐳 웨일온으로 입장하는 방법</b><ol style="margin:6px 0 0 18px;padding:0;line-height:1.8;font-size:13px">
    <li><b>처음 한 번만</b> <b>네이버 웨일</b> 앱을 설치해 주세요. 웨일온은 웨일에서만 열려요.<br>
      <a class="btn sm ghost" style="display:inline-block;margin-top:4px;text-decoration:none" href="${whaleStore()}" target="_blank" rel="noopener">⬇ 웨일 앱 설치하기</a></li>
    ${isIOS()
      ? `<li><b>[🚪 입장하기]</b>를 누르면 입장 주소가 복사돼요. <b>웨일 앱</b>을 열고 주소창을 길게 눌러 <b>붙여넣기</b> → 이동하세요.</li>`
      : `<li><b>[🚪 입장하기]</b>를 누르면 웨일 앱이 열리면서 회의실로 가요. (웨일이 없으면 설치 화면이 나와요)</li>`}
    <li>이름 칸에 <b>닉네임(이름)</b>을 넣고 <b>[회의 입장]</b>을 누르면 끝!</li>
    <li>'대기 중'이라고 나오면 강사님이 들여보내 주실 때까지 잠깐 기다려 주세요.</li>
  </ol></div>`;
const officeExtras = (items) => items.every(it => isZoomUrlM(it.url)) ? ['', OFFICE_TIP_ZOOM] : [OFFICE_HOWTO(), ''];
async function viewOffice() {
  loading();
  const d = await fetchOfficeM();
  if (cur !== 'office') return;
  if (!d) { $('pane').innerHTML = `<div class="empty">불러오지 못했어요.<br><br><button class="btn mini" onclick="viewOffice()">다시 시도</button></div>`; return; }
  OFFICE = d.items || [];
  let h = `<div class="sec">🏢 온라인 사무실</div><p class="muted" style="font-size:13px;margin:0 2px 8px">강사님이 연 <b>웨일온</b>(네이버 화상회의) 회의실이에요. <b>입장하기</b>를 누르면 웨일이 열려요.</p>`;
  const ex = officeExtras(OFFICE);
  h += OFFICE.length ? OFFICE_RULES + ex[0] + OFFICE.map(officeCardM).join('') + ex[1]
    : `<div class="empty">지금은 열린 온라인 사무실이 없어요.<br>사무실이 열리면 앱을 켤 때 알려드릴게요.</div>`;
  $('pane').innerHTML = h;
}
window.officeCopyM = async (btn) => {
  const v = btn && btn.dataset ? btn.dataset.v : ''; if (!v) return;
  try { await navigator.clipboard.writeText(v); toast('복사했어요 · ' + v); } catch (_) { toast('복사하지 못했어요. 직접 입력해주세요.'); }
};
window.officeEnterM = async (i) => {
  const it = OFFICE[i]; if (!it || !it.url) return;
  if (isZoomUrlM(it.url)) {                                  // 예전 줌 링크
    if (it.password) { try { await navigator.clipboard.writeText(it.password); toast('비밀번호를 복사해 두었어요'); } catch (_) {} }
    closeSheet(true);
    window.open(it.url, '_blank', 'noopener'); return;
  }
  // 🐳 웨일온: 웨일 앱에서만 열린다
  try { await navigator.clipboard.writeText(it.url); } catch (_) {}
  closeSheet(true);
  if (isIOS()) {                                             // 아이폰은 다른 앱으로 바로 넘길 방법이 없어 복사+안내
    sheet(`<h3>🐳 웨일 앱에서 열어 주세요</h3>
      <ol style="line-height:1.9;margin:6px 0 0 18px;padding:0;font-size:14px">
        <li>입장 주소를 <b>복사</b>해 두었어요.</li>
        <li><b>네이버 웨일</b> 앱을 열고 맨 위 주소창을 길게 눌러 <b>붙여넣기</b> → 이동</li>
        <li>이름 넣고 <b>[회의 입장]</b></li></ol>
      <a class="btn" style="display:block;text-align:center;text-decoration:none;margin-top:10px" href="${WHALE_IOS}" target="_blank" rel="noopener">⬇ 웨일 앱이 없으면 → 설치하기</a>
      <button class="btn ghost" style="margin-top:6px" onclick="closeSheet(true)">닫기</button>`);
    return;
  }
  // 안드로이드: 웨일 앱으로 바로 연다(없으면 플레이스토어 웨일 설치 화면)
  const u = String(it.url).replace(/^https?:\/\//i, '');
  toast('웨일 앱으로 여는 중… 이름 넣고 [회의 입장]을 누르세요');
  location.href = 'intent://' + u + '#Intent;scheme=https;package=com.naver.whale;end';
};
async function checkOfficeM() {
  if (!session || TABCFG.hidden.has('office') || TABCFG.locked.has('office')) return;
  if (!$('sheet').classList.contains('hidden')) return;        // 다른 팝업 보는 중이면 다음에
  const d = await fetchOfficeM(); if (!d) return;
  const open = (d.items || []).filter(it => it.status === 'open' && it.url);
  if (!open.length) return;
  const seen = store.get('officeSeen', {}) || {};
  Object.keys(seen).forEach(k => { if (k.split('|')[0] < (d.today || '')) delete seen[k]; });
  const fresh = open.filter(it => !seen[officeKeyM(it)]);
  if (!fresh.length || !$('sheet').classList.contains('hidden')) return;
  fresh.forEach(it => { seen[officeKeyM(it)] = 1; });
  store.set('officeSeen', seen);
  OFFICE = open;
  sheet(`<h3>🏢 온라인 사무실이 열렸어요!</h3>
    <p class="muted" style="font-size:13px;margin:4px 0 6px">강사님과 동기들이 함께 일하고 있어요. 들어와서 같이 작업해요 😊</p>
    ${OFFICE_RULES}${officeExtras(open)[0]}${open.map(officeCardM).join('')}${officeExtras(open)[1]}
    <button class="btn ghost" onclick="closeSheet(true)" style="margin-top:4px">나중에 할게요</button>`);
}
let _officeTimerM = null;
function startOfficeWatchM() {
  if (_officeTimerM) return;
  setTimeout(() => { try { checkOfficeM(); } catch (_) {} }, 4000);       // 사서함 팝업 다음
  _officeTimerM = setInterval(() => { if (!document.hidden) { try { checkOfficeM(); } catch (_) {} } }, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { try { checkOfficeM(); } catch (_) {} try { checkBuyinsM(); } catch (_) {} } });   // 폰에서 앱으로 돌아올 때
}
// ── 🚫 소싱주의 (11-02 루크) ─────────────────────
//  강사가 메인시트 '소싱주의' 탭에 적은 위수탁 신고 브랜드·제품. 보기전용 + 검색 — PC와 같은 규칙.
let SWARN = [];
// ══════════ 🚀 뜨는 상품 (모바일, 12-08) — PC와 같은 데이터(두뇌 getTrends) ══════════
const TR = { d: null, sec: 'now', cat: 'all', dealOnly: false, cats: [], list: [] };
const TR_KIND = { new: ['🆕', '새로 진입', 'new'], steady: ['📈', '2주 연속 상승', 'steady'], up: ['⬆️', '급상승', 'up'], season: ['🗓️', '작년 이맘때 뜸', 'season'] };
const trRankTxt = (n) => n ? `${n}위` : '200위 밖';
async function viewTrend() {
  if (!TR.d) loading();
  let d = null;
  try { d = await api('getTrends', {}); } catch (_) {}
  if (cur !== 'tr') return;
  if (!d || !d.ok) {
    if (TR.d) return trRenderM();
    $('pane').innerHTML = `<div class="empty">${d && /unknown action/i.test(String(d.error || '')) ? '아직 준비 중이에요. 강사가 업데이트하면 열려요.' : '불러오지 못했어요.'}<br><br><button class="btn mini" onclick="viewTrend()">다시 시도</button></div>`;
    return;
  }
  TR.d = d; trRenderM();
}
window.trSetM = (k, v) => { if (k === 'sec') { TR.sec = v; TR.cat = 'all'; } if (k === 'cat') TR.cat = TR.cats[v] || 'all'; if (k === 'deal') TR.dealOnly = !TR.dealOnly; trRenderM(); };
window.trNaverM = (i) => { const t = TR.list[i]; if (t) window.open('https://msearch.shopping.naver.com/search/all?query=' + encodeURIComponent(t.kw), '_blank', 'noopener'); };
window.trOpenM = (i, j) => { const o = ((((TR.list[i] || {}).deals) || {}).open || [])[j]; if (o && o.url) window.open(o.url, '_blank', 'noopener'); };
window.trDealsM = () => { DEALS.filter = 'trend'; go('deals'); };
function trRenderM() {
  const d = TR.d || {}, all = d.items || [];
  const sec = all.filter(t => t.sec === TR.sec), cats = {};
  sec.forEach(t => { cats[t.cat] = (cats[t.cat] || 0) + 1; }); TR.cats = Object.keys(cats);
  const dn = t => ((t.deals || {}).openN || 0) + ((t.deals || {}).locked || 0);
  let list = sec.filter(t => TR.cat === 'all' || t.cat === TR.cat);
  if (TR.dealOnly) list = list.filter(dn);
  list = list.slice().sort((a, b) => b.score - a.score); TR.list = list;
  const chip = (on, js, t) => `<button class="chip ${on ? 'on' : ''}" onclick="${js}">${t}</button>`;
  let h = `<div class="sec">🚀 뜨는 상품${d.updatedAt ? ` <span class="muted" style="font-weight:400;font-size:12px">· ${esc(d.updatedAt)}</span>` : ''}</div>
    <p class="muted" style="font-size:13px;margin:0 2px 8px">네이버 데이터랩 <b>분야별 인기 검색어 순위</b>를 지난주·2주 전과 견줘, <b>요즘 검색이 갑자기 늘어난 키워드</b>를 모았어요.${d.range ? ` (기간 ${esc(d.range)})` : ''}</p>`;
  if (!all.length) { $('pane').innerHTML = h + `<div class="empty">아직 모은 키워드가 없어요. 강사 PC가 하루 한 번 채워요.</div>`; return; }
  const nDeal = sec.filter(dn).length;
  h += `<div class="chips" style="margin:6px 0">${chip(TR.sec === 'now', "trSetM('sec','now')", `🔥 지금 뜨는 ${all.filter(t => t.sec === 'now').length}`)}${chip(TR.sec === 'season', "trSetM('sec','season')", `🗓️ 곧 뜰 것 ${all.filter(t => t.sec === 'season').length}`)}${nDeal ? chip(TR.dealOnly, "trSetM('deal')", `🏷️ 특가 있는 것 ${nDeal}`) : ''}</div>`;
  h += `<div class="chips" style="margin:0 0 8px">${chip(TR.cat === 'all', "trSetM('cat',-1)", '전체')}${TR.cats.map((c, i) => chip(TR.cat === c, `trSetM('cat',${i})`, `${esc(c)} ${cats[c]}`)).join('')}</div>`;
  h += TR.sec === 'season'
    ? `<div class="trTip">🗓️ 작년 이맘때 <b>다음 2주 동안</b> 검색이 크게 늘었던 키워드예요${d.lyRange ? ` (작년 ${esc(d.lyRange)})` : ''}. 계절 상품은 뜨기 전에 미리 사 두면 좋아요.</div>`
    : `<div class="trTip">💡 검색이 느는 키워드는 <b>파는 사람이 늘기 전</b>에 들어가야 남아요. 오래 갈 유행인지(📈 2주 연속), 반짝인지(🆕) 보고 수량을 정하세요.</div>`;
  h += list.length ? list.map((t, i) => {
    const k = TR_KIND[t.kind] || TR_KIND.up, dd = t.deals || {}, n = dn(t);
    const rank = t.sec === 'season'
      ? `작년 다음 2주 <b>${trRankTxt(t.r1)}</b> ← 그 전 주 ${trRankTxt(t.r2)} · 올해 지금 ${trRankTxt(t.r0)}`
      : `이번 주 <b>${trRankTxt(t.r0)}</b> ← 지난주 ${trRankTxt(t.r1)} ← 2주 전 ${trRankTxt(t.r2)}`;
    let deals = '';
    if (n) {
      deals = `<div class="trDeals"><b>🏷️ 오늘의 할인 특가 ${n}개</b>` + (dd.open || []).map((o, j) => `<a href="#" onclick="trOpenM(${i},${j});return false">${esc(o.market || '')} · ${esc(String(o.name).slice(0, 26))} <em>${(Number(o.cardPrice || o.price) || 0).toLocaleString()}원</em></a>`).join('')
        + ((dd.openN || 0) > (dd.open || []).length ? `<span class="muted">외 ${dd.openN - dd.open.length}개</span>` : '')
        + (dd.locked ? `<span class="trLock">🔒 마진 남는 특가 ${dd.locked}개 — 찜하면 상품명이 열려요</span>` : '')
        + `<button class="btn mini ghost" onclick="trDealsM()">오늘의 할인에서 보기</button></div>`;
    }
    return `<div class="card trRow"><div class="trTop"><b class="trKw">${esc(t.kw)}</b><span class="trCat">${esc(t.cat)}</span><span class="trBadge ${k[2]}">${k[0]} ${k[1]}</span></div>
      <div class="trRank">${rank}</div>${deals}<button class="btn mini ghost trNv" onclick="trNaverM(${i})">네이버에서 보기 ↗</button></div>`;
  }).join('') : `<div class="empty">조건에 맞는 키워드가 없어요.</div>`;
  $('pane').innerHTML = h;
}
async function viewSWarn() {
  loading();
  let d = null;
  try { d = await api('getSourcingWarn', { cohort: session && session.cohort }); } catch (_) {}
  if (cur !== 'warn') return;
  if (!d || !d.ok) { $('pane').innerHTML = `<div class="empty">불러오지 못했어요.<br><br><button class="btn mini" onclick="viewSWarn()">다시 시도</button></div>`; return; }
  SWARN = (d.items || []).slice().sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1)
    || String(b.date).localeCompare(String(a.date)) || String(a.brand).localeCompare(String(b.brand), 'ko'));
  $('pane').innerHTML = `<div class="sec">🚫 소싱주의</div>
    <p class="muted" style="font-size:13px;margin:0 2px 8px">위수탁 신고가 들어오는 브랜드·제품이에요. <b>위탁으로 소싱하기 전에 꼭 확인</b>하세요.</p>
    <input type="text" id="swQ" placeholder="브랜드나 제품명으로 찾기" oninput="swarnRenderM()" autocomplete="off">
    <p class="muted swCount" id="swCount"></p><div id="swList"></div>`;
  swarnRenderM();
}
const swarnNormM = (s) => String(s || '').toLowerCase().replace(/\s/g, '');
window.swarnRenderM = () => {
  const qv = $('swQ') ? $('swQ').value : '', q = swarnNormM(qv);
  const list = q ? SWARN.filter(it => swarnNormM(it.brand + it.product + it.reason).includes(q)) : SWARN;
  $('swCount').textContent = q ? `${list.length}개 찾음 (전체 ${SWARN.length}개)` : `전체 ${SWARN.length}개`;
  if (!SWARN.length) { $('swList').innerHTML = `<div class="empty">아직 등록된 소싱주의 브랜드가 없어요.</div>`; return; }
  if (!list.length) { $('swList').innerHTML = `<div class="empty">'${esc(qv)}'은(는) 목록에 없어요.<br>그래도 처음 보는 브랜드라면 위탁 전에 한 번 더 확인하세요.</div>`; return; }
  $('swList').innerHTML = list.map(it => `<div class="card swCard ${it.level}">
    <div class="swHead"><span class="swBadge ${it.level}">${it.level === 'high' ? '⛔ 위험' : '⚠️ 주의'}</span>
      <b>${esc(it.brand)}</b>${it.date ? `<span class="swDate">${esc(it.date)}</span>` : ''}</div>
    <div class="swProd">${it.product ? esc(it.product) : '브랜드 전체'}</div>
    ${it.reason ? `<div class="swReason">${nl2br(it.reason)}</div>` : ''}
  </div>`).join('');
};
// 📮 홈 공지: 내 사서함번호(PC와 같은 문구). 저장해 둔 번호 먼저, 두뇌에 가볍게 물어 갱신.
function mMbHtml(mb) {
  return mb ? `<div class="card" style="background:#eef4ff;border:1.5px solid #b9cdf5;color:#1d3a73">
    <b>📮 내 사서함번호 <span style="font-size:19px;letter-spacing:1px">${esc(mb)}</span></b>
    <div style="font-size:13px;margin-top:6px;line-height:1.65">앞으로 상품을 <b>주문할 때, 배송지 주소 맨 뒤에 '${esc(mb)}'</b>를 꼭 적어주세요.<br>예) 경기도 구리시 갈매순환로 154, 현대테라타워 제4층 제에이408호 힐링디어스(주) <b>${esc(mb)}</b></div></div>` : '';
}
async function homeMbBanner() {
  if (!BRAIN.deliveryUrl || (TABCFG.hidden.has('ship') && TABCFG.hidden.has('inv'))) return;
  const k = 'mbCode_' + ((session && session.userId) || '');
  const put = (mb) => { const b = $('mMbBanner'); if (b && cur === 'home') b.innerHTML = mMbHtml(mb); };
  const saved = store.get(k, ''); if (saved) { put(saved); mMbPopup(saved); }
  try { const d = await dlApi('getMailbox'); if (d && d.ok && d.mailbox) { store.set(k, d.mailbox); put(d.mailbox); mMbPopup(d.mailbox); } } catch (_) {}
}
// 📮 사서함 안내 팝업 — 번호마다 한 번, [확인했어요] 누르면 다시 안 뜸
function mMbPopup(mb) {
  const k = 'mbAck_' + ((session && session.userId) || '');
  if (!mb || store.get(k, '') === mb || !$('sheet').classList.contains('hidden')) return;
  sheet(`<h3>📮 내 사서함번호가 생겼어요</h3>${mMbHtml(mb)}
    <p class="muted" style="font-size:12.5px">창고에서 사서함번호로 물건을 찾아 보관하고 발송해요.</p>
    <div class="row"><button class="btn" onclick="mMbAck('${esc(mb)}')">확인했어요</button></div>`, true);
}
window.mMbAck = (mb) => { store.set('mbAck_' + ((session && session.userId) || ''), mb); closeSheet(true);
}
// 🤝 공동구매 홈 배너 — 모집중·자리 남음·아직 신청 안 한 공구만 (PC와 같은 규칙, 루크 10-08)
async function homeGbBanner() {
  if (!BRAIN.deliveryUrl || TABCFG.hidden.has('gb') || TABCFG.locked.has('gb')) return;
  let d = null;
  try { d = await dlApi('getGroupBuys'); } catch (_) { return; }
  const list = ((d && d.ok && d.items) || []).filter(x => x.open && !x.joined && (x.left == null || x.left > 0));
  mGbPopup(list);
  const box = $('mGbBanner'); if (!box || cur !== 'home') return;
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="sec">🤝 진행 중인 공동구매</div>` + list.slice(0, 3).map(x => `
    <div class="card gbBanner" onclick="go('gb')">
      <b>${esc(x.category || '새 공동구매')}</b> <span class="purBadge ing">선착순 모집 중</span>
      <div class="m" style="margin-top:6px">개당 ${Number(x.price || 0).toLocaleString()}원 · ${(() => { const g = gbQ(x); return g.min === g.max ? `${g.max}개` : `${g.min}~${g.max}개 원하는 만큼`; })()}<br>
        ${x.leftQ != null ? `<b>남은 수량 ${x.leftQ}개</b>` : (x.left != null ? `<b>${x.left}자리 남음</b>` : '모집 중')}${x.until ? ` · ⏰ ${esc(x.until)}까지` : ''}</div>
      <div class="m" style="margin-top:4px;color:#8a3a5c;font-weight:700">👉 눌러서 보기 (제품은 신청 후 공개)</div>
    </div>`).join('');
}
// 🤝 새 공동구매 메인 팝업(11-03 루크) — PC와 같은 규칙: 공구마다 한 번, 다른 창이 떠 있으면 잠시 뒤
function mGbPopup(list, tries) {
  const k = 'gbPopSeen_' + ((session && session.userId) || '');
  const seen = store.get(k, []) || [];
  const fresh = list.filter(x => !seen.includes(String(x.id)));
  if (!fresh.length) return;
  if (!$('sheet').classList.contains('hidden')) { if ((tries || 0) < 8) setTimeout(() => mGbPopup(list, (tries || 0) + 1), 5000); return; }
  store.set(k, seen.concat(fresh.map(x => String(x.id))).slice(-200));
  const won = (n) => Math.round(Number(n) || 0).toLocaleString() + '원';
  const c = (v) => v < 0 ? '#c0392b' : '#1f6b3a';
  sheet(`<h3>🤝 새 공동구매가 열렸어요!</h3>
    <p class="muted" style="font-size:12.5px;margin:2px 0 8px">선착순이에요. 제품명은 신청한 분께만 공개돼요.</p>
    ${fresh.slice(0, 3).map(x => { const sm = x.shipMargin != null ? x.shipMargin : x.unitMargin; return `<div class="card" style="font-size:13px;line-height:1.6">
      <b>${esc(x.category || '새 공동구매')}</b>${x.leftQ != null ? ` <span class="purBadge ing">남은 수량 ${x.leftQ}개</span>` : (x.left != null ? ` <span class="purBadge ing">${x.left}자리 남음</span>` : '')}<br>
      개당 <b>${won(x.price)}</b> · ${(() => { const g = gbQ(x); return g.min === g.max ? `${g.max}개 = <b>${won(x.need)}</b>` : `<b>${g.min}~${g.max}개 원하는 만큼</b> (${g.min}개면 ${won(gbCalc(x, g.min).need)})`; })()}
      ${x.sell > 0 ? `<br>예상 마진 1건 발송 <b style="color:${c(sm)}">${won(sm)}</b> · 총 <b style="color:${c(x.totalMargin)}">${won(x.totalMargin)}</b>` : ''}
      ${x.until ? `<br><span class="muted">⏰ ${esc(x.until)}까지</span>` : ''}</div>`; }).join('')}
    <div class="row"><button class="btn" onclick="closeSheet(true);go('gb')">공동구매 보러 가기</button>
      <button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`);
}
// 📒 입출금 내역(10-22) — PC와 같은 내용, 입금/출금 따로 보기
let MBH = { d: null, tab: 'all' };
window.mBalHist = async function () {
  MBH.tab = 'all';
  sheet(`<h3>📒 입출금 내역</h3><div class="muted" style="font-size:13px">불러오는 중…</div>`);
  try { const d = await dlApi('getBalanceHistory'); MBH.d = d && d.ok ? d : null; } catch (_) { MBH.d = null; }
  mBalHistRender();
};
window.mBalHistTab = (t) => { MBH.tab = t; mBalHistRender(); };
// 10-30: 300건씩 '더 보기'로 이어 받는다 — 본인 내역 전부
window.mBalHistMore = async function () {
  const btn = document.getElementById('mBalMore'); if (btn) { btn.disabled = true; btn.textContent = '불러오는 중…'; }
  try {
    const d = await dlApi('getBalanceHistory', { offset: (MBH.d.items || []).length });
    if (!d || !d.ok) throw 0;
    MBH.d.items = (MBH.d.items || []).concat(d.items || []);
    Object.assign(MBH.d, { balance: d.balance, sumIn: d.sumIn, sumOut: d.sumOut, total: d.total });
    const box = document.getElementById('mBalList'), top = box ? box.scrollTop : 0;
    mBalHistRender();
    const nb = document.getElementById('mBalList'); if (nb) nb.scrollTop = top;
  } catch (_) { if (btn) { btn.disabled = false; btn.textContent = '⬇ 다시 시도'; } toast('불러오지 못했어요. 다시 눌러주세요.'); }
};
function mBalHistRender() {
  const d = MBH.d;
  if (!d) { sheet(`<h3>📒 입출금 내역</h3><div class="empty">불러오지 못했어요. 잠시 후 다시 시도해주세요.</div><div class="row"><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`); return; }
  const won = (n) => Math.abs(Math.round(Number(n) || 0)).toLocaleString() + '원';
  const list = (d.items || []).filter(x => MBH.tab === 'all' ? true : (MBH.tab === 'in' ? x.amount > 0 : x.amount < 0));
  const b = Number(d.balance || 0);
  const tb = (k, l) => `<button class="btn mini ${MBH.tab === k ? '' : 'ghost'}" onclick="mBalHistTab('${k}')">${l}</button>`;
  sheet(`<h3>📒 입출금 내역</h3>
    <div class="card" style="font-size:13.5px;line-height:1.8">현재 잔액 <b style="color:${b < 0 ? '#c0392b' : '#1f4d38'}">${b < 0 ? '-' : ''}${won(b)}${b < 0 ? ' (미수금)' : ''}</b><br>
      <span class="muted">입금 합계 <b style="color:#1f6b3a">+${won(d.sumIn)}</b> · 출금 합계 <b style="color:#c0392b">-${won(d.sumOut)}</b></span></div>
    <div class="row" style="gap:6px;margin:8px 0">${tb('all', '전체')}${tb('in', '💰 입금')}${tb('out', '📦 출금')}</div>
    <div id="mBalList" style="max-height:52vh;overflow:auto">${list.length ? list.map(x => {
      const inn = x.amount > 0;
      return `<div class="item"><div class="h"><span class="t" style="font-size:13px">${esc(x.reason || x.gubun || '')}</span>
        <b style="color:${inn ? '#1f6b3a' : '#c0392b'};white-space:nowrap">${inn ? '+' : '-'}${won(x.amount)}</b></div>
        <div class="m">${esc(fmtDT(x.at))} · ${esc(x.gubun || '')}${x.detail ? ' · ' + esc(x.detail) : ''}</div></div>`;
    }).join('') : `<div class="empty">내역이 없어요.</div>`}</div>
    ${d.total > (d.items || []).length ? `<p class="muted" style="font-size:12px;text-align:center">${(d.items || []).length}건 / 전체 ${d.total}건</p>
      <button class="btn ghost" id="mBalMore" style="width:100%" onclick="mBalHistMore()">⬇ 이전 내역 ${Math.min(300, d.total - (d.items || []).length)}건 더 보기</button>` : ''}
    <div class="row"><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`);
}
window.openRecharge = () => {
  if (!BRAIN.rechargeUrl) { toast('충전 페이지가 아직 설정되지 않았어요.'); return; }
  toast('매일 밤 10시에 입금 확인 후 잔액에 반영돼요');
  window.open(BRAIN.rechargeUrl, '_blank', 'noopener');
};

// ── 컨설팅 ───────────────────────────────────────────
let CO = { sections: [], slotRoles: {}, pick: null, topic: null, weekQuota: 1, myWeeks: {} };
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
function dayLabel(d) {
  const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return esc(d);
  const w = DOW[new Date(d + 'T00:00:00').getDay()] || '';
  return `${Number(m[2])}월 ${Number(m[3])}일 (${w})`;
}
// 그 날짜가 속한 주의 월요일
function monOf(dateStr) {
  const s = String(dateStr || '');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00') : null;
  if (!d || isNaN(d)) return '';
  const wd = d.getDay();
  d.setDate(d.getDate() + (wd === 0 ? -6 : 1 - wd));
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function weekFull(dateStr) {
  if (!(CO.weekQuota > 0)) return false;
  return (CO.myWeeks[monOf(dateStr)] || 0) >= CO.weekQuota;
}
// 코치별 받을 방식(온라인/오프라인, 11-09) — 그 시간·분야에 자리가 없는 방식은 못 고르게 막는다.
function coApplyModes() {
  if (!CO.pick) return;
  const mf = (CO.slotMode || {})[CO.pick.date + ' ' + CO.pick.time];
  const av = mf ? mf[CO.topic ? CO.topic.name : '*'] : null;
  const radios = Array.from(document.querySelectorAll('input[name=coMode]'));
  radios.forEach(r => {
    const n = av ? Number(av[r.value] || 0) : null;
    r.disabled = n === 0;
    const lab = r.closest('label'); if (!lab) return;
    lab.style.opacity = n === 0 ? '.45' : '';
    let tag = lab.querySelector('.coModeNo');
    if (n === 0 && !tag) { tag = document.createElement('span'); tag.className = 'coModeNo'; tag.textContent = ' (자리 없음)'; tag.style.fontSize = '12px'; lab.appendChild(tag); }
    if (n !== 0 && tag) tag.remove();
  });
  const cur = radios.find(r => r.checked);
  if (cur && cur.disabled) { const ok = radios.find(r => !r.disabled); if (ok) ok.checked = true; }
}
function freeForOwner(date, time, owner, secName) {
  const sf = (CO.slotSec || {})[date + ' ' + time];   // 분야별 남은 자리(코치별 받을 분야 반영, 11-06)
  if (sf && secName && sf[secName] != null) return Number(sf[secName]) || 0;
  const r = CO.slotRoles[date + ' ' + time];
  if (!r) return null;
  const want = String(owner || '').trim();
  if (!want) return Object.keys(r).reduce((a, k) => a + Number(r[k] || 0), 0);
  return Number(r[''] || 0) + Number(r[want] || 0);
}

async function viewCoach() {
  loading();
  let d;
  try { d = await coApi('getSlots'); }
  catch (e) {
    $('pane').innerHTML = String(e && e.message) === 'NO_COACHING'
      ? `<div class="empty">컨설팅은 준비 중이에요.<br>담당 강사가 코칭 시트를 연결하면 이용할 수 있어요.</div>`
      : `<div class="empty">연결에 실패했어요.</div>`;
    return;
  }
  if (d && !d.ok && d.error) { $('pane').innerHTML = `<div class="empty">${esc(d.error)}</div>`; return; }
  if (!d || !d.ok) { $('pane').innerHTML = `<div class="empty">불러오지 못했어요.</div>`; return; }
  CO.sections = d.sections || []; CO.slotRoles = {}; CO.slotSec = {}; CO.slotMode = {};
  const mine = d.myBookings || [];
  // 주당 신청 제한 — 이미 신청한 주는 미리 회색으로
  CO.weekQuota = Number(d.weekQuota != null ? d.weekQuota : 1);
  CO.myWeeks = {};
  mine.forEach(b => { const mo = monOf(b.date); if (mo) CO.myWeeks[mo] = (CO.myWeeks[mo] || 0) + 1; });
  let h = d.remainInst != null
    ? `<div class="card bal"><span>코치 컨설팅 남은 횟수</span><b>${d.remaining}회</b></div><div class="card bal"><span>강사 컨설팅 남은 횟수</span><b>${d.remainInst}회</b></div>`
    : `<div class="card bal"><span>남은 신청 횟수</span><b>${d.remaining}회</b></div>`;
  if (mine.length) {
    h += `<div class="sec">📌 내가 신청한 자리</div>` + mine.map(b => `
      <div class="item"><div class="h">
        <span class="t">${dayLabel(b.date)} ${esc(b.time)}</span>
        <button class="btn mini ghost" onclick="coCancel('${b.date}','${b.time}')">취소</button>
      </div><div class="m">${[b.mode, b.topic, b.coach].filter(Boolean).map(esc).join(' · ')}</div></div>`).join('');
  }
  const weeks = d.weeks || [];
  let any = false;
  let body = '';
  weeks.forEach(w => (w.days || []).forEach(day => {
    const slots = (day.slots || []).filter(s => s.state === 'open' || s.state === 'mine');
    slots.forEach(s => { if (s.roles) CO.slotRoles[day.date + ' ' + s.time] = s.roles; if (s.secFree) CO.slotSec[day.date + ' ' + s.time] = s.secFree; if (s.modeFree) CO.slotMode[day.date + ' ' + s.time] = s.modeFree; });
    if (!slots.length) return;
    any = true;
    body += `<div class="coDay"><div class="coDayHd">${dayLabel(day.date)}</div><div class="chips">` +
      slots.map(s => s.state === 'mine'
        ? `<span class="chip mine">${esc(s.time)} ✓</span>`
        : (weekFull(day.date)
            ? `<span class="chip full">${esc(s.time)}</span>`
            : `<button class="chip" onclick="coApply('${day.date}','${s.time}')">${esc(s.time)}${Number(s.free) > 1 ? `<span class="seat">${s.free}</span>` : ''}</button>`)
      ).join('') + `</div></div>`;
  }));
  h += `<div class="sec">🗓️ 신청 가능한 자리</div>`;
  if (CO.weekQuota > 0) h += `<p class="muted" style="margin:0 2px 8px;font-size:12.5px">컨설팅은 <b>일주일에 ${CO.weekQuota}번</b>까지 신청할 수 있어요. 이미 신청한 주는 회색으로 보여요.</p>`;
  if (d.nextOpenAt) h += `<p class="muted" style="margin:0 2px 8px;font-size:12.5px">🔒 다음 주 일정은 <b>${dayLabel(String(d.nextOpenAt).slice(0, 10))} 저녁 6시</b>에 공개되고, 그때부터 예약할 수 있어요.</p>`;
  h += any ? body : `<div class="empty">지금 열린 자리가 없어요.<br>자리가 열리면 여기에 표시됩니다.${d.leadDays ? `<br><span class="muted">(당일 신청은 받지 않아요)</span>` : ''}</div>`;
  $('pane').innerHTML = h;
}

window.coApply = function (date, time) {
  CO.pick = { date, time }; CO.topic = null;
  const secs = CO.sections || [];
  let h = `<h3>💎 이 자리에 신청할까요?</h3><p class="muted" style="margin:0 0 10px">${dayLabel(date)} ${esc(time)}</p>`;
  if (secs.length) {
    h += `<label class="lbl">어떤 상담인가요?</label><div class="topics">` + secs.map((s, i) =>
      `<button type="button" class="topic" onclick="coPick(${i})">
         <b>${esc(s.name)}</b><em class="${String(s.owner).indexOf('강사') >= 0 ? 't' : ''}">${esc(s.owner)}</em>
       </button>`).join('') + `</div><div id="coBox"></div>`;
  }
  h += `<label class="lbl">어떤 부분이 어려운지 알려주세요</label>
    <textarea id="coDiff" placeholder="예) 상품 소싱 기준이 헷갈려요"></textarea>
    <label class="lbl">어떻게 받고 싶으세요?</label>
    <div class="modes">
      <label><input type="radio" name="coMode" value="온라인" checked> 💻 온라인</label>
      <label><input type="radio" name="coMode" value="오프라인"> 🤝 오프라인</label>
    </div>
    <div class="row"><button class="btn ghost" onclick="closeSheet()">닫기</button>
      <button class="btn" id="coSend" onclick="coSubmit()">신청하기</button></div>`;
  sheet(h);
  coApplyModes();
};
window.coPick = function (i) {
  const s = (CO.sections || [])[i]; if (!s) return;
  CO.topic = s;
  document.querySelectorAll('.topic').forEach((el, k) => el.classList.toggle('on', k === i));
  let h = '';
  if (s.notice) h += `<div class="notice">${nl2br(s.notice)}</div>`;
  const list = s.checklist || [];
  if (list.length) {
    h += `<div class="checks"><h4>신청 전에 확인해주세요${s.required ? ' <span class="muted">(모두 체크해야 신청돼요)</span>' : ''}</h4>` +
      list.map(c => `<label><input type="checkbox" class="chk"><span>${esc(c)}</span></label>`).join('') + `</div>`;
  }
  const av = CO.pick ? freeForOwner(CO.pick.date, CO.pick.time, s.owner, s.name) : null;
  if (av !== null && av <= 0) {
    h += `<div class="noSeat">이 시간에는 <b>${esc(s.name)}</b> 상담 자리가 없어요.<br>다른 시간을 고르시거나, 다른 상담을 선택해주세요.</div>`;
    CO.topic = null;
  }
  $('coBox').innerHTML = h;
  coApplyModes();
};
window.coSubmit = async function () {
  const btn = $('coSend'); if (btn.disabled) return;
  if ((CO.sections || []).length && !CO.topic) {
    alert(document.querySelector('.noSeat')
      ? '이 시간에는 그 상담의 자리가 없어요.\n\n다른 시간을 고르시거나, 다른 상담을 선택해주세요.'
      : '어떤 상담인지 분야를 먼저 선택해주세요.');
    return;
  }
  if (CO.topic && CO.topic.required && (CO.topic.checklist || []).length) {
    const boxes = Array.prototype.slice.call(document.querySelectorAll('.chk'));
    if (boxes.some(b => !b.checked)) { alert('체크리스트를 모두 확인하고 체크해주세요.'); return; }
  }
  const diff = ($('coDiff').value || '').trim();
  if (!diff) { alert('어려운 부분을 한 줄이라도 적어주세요.'); return; }
  const mode = (document.querySelector('input[name=coMode]:checked') || {}).value || '온라인';
  btn.disabled = true; btn.textContent = '신청 중…';
  try {
    const d = await coApi('book', {
      date: CO.pick.date, time: CO.pick.time, difficulty: diff, mode,
      topic: CO.topic ? CO.topic.name : '', owner: CO.topic ? CO.topic.owner : ''
    });
    if (d && d.ok) { closeSheet(); toast('신청 완료' + (d.coach ? ` · 담당 ${d.coach}` : '') + (d.remainKind ? ` · 남은 ${d.remainKind} ${d.remaining}회` : '')); viewCoach(); }
    else { alert((d && d.error) || '신청에 실패했어요.'); btn.disabled = false; btn.textContent = '신청하기'; }
  } catch (_) { alert('연결 오류로 신청하지 못했어요.'); btn.disabled = false; btn.textContent = '신청하기'; }
};
window.coCancel = async function (date, time) {
  if (!confirm(`${dayLabel(date)} ${time} 신청을 취소할까요?\n취소하면 횟수가 다시 돌아와요.`)) return;
  try {
    const d = await coApi('cancel', { date, time });
    if (d && d.ok) { toast(d.refunded ? '취소했어요 (횟수 복구)' : '취소했어요'); viewCoach(); }
    else alert((d && d.error) || '취소하지 못했어요.');
  } catch (_) { alert('연결 오류로 취소하지 못했어요.'); }
};

// ── 질문 ─────────────────────────────────────────────
// 질문 시각 → 정렬용 숫자 + 보기 좋은 글자.
//  시트가 시각을 날짜값으로 저장하면 'Wed Jul 08 2026 …' 로 오는데,
//  그대로 정렬하면 요일 이름 알파벳순으로 섞인다. 두 형식 모두 알아듣게 한다.
function qTime(v) {
  const s = String(v == null ? '' : v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const t = Date.parse(s);                       // 'Wed Jul 08 2026 …' 형식
  return isNaN(t) ? 0 : t;
}
function qDateLabel(v) {
  const t = qTime(v);
  if (!t) return String(v || '').slice(0, 16);
  const d = new Date(t), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
let QH = [];
const qNorm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, '');
async function viewAsk() {
  loading();
  let items = [];
  try { const d = await qApi('getMyHistory'); if (d && d.ok) items = d.items || []; } catch (_) {}
  // 최신순 보장 (서버가 옛 버전이어도 화면은 항상 최신순)
  items = items.slice().sort((a, b) => qTime(b.when || b.date) - qTime(a.when || a.date));
  QH = items;
  let h = `<div class="card">
      <label class="lbl">궁금한 점을 남겨주세요</label>
      <textarea id="qText" placeholder="예) 상세페이지 구성이 막막해요"></textarea>
      <div id="qPhotoBox"></div>
      <div class="row" style="margin-top:8px">
        <label class="btn mini ghost" for="qPhotoInput">📷 사진 첨부</label>
        <input id="qPhotoInput" type="file" accept="image/*" style="display:none" onchange="askPickPhoto(this)">
        <button class="btn" id="qBtn" onclick="askSend()">질문 보내기</button>
      </div>
      <p class="muted" style="font-size:12px;margin:10px 0 0">답변이 달리면 이 화면에 표시돼요.<br>화면을 캡쳐해서 붙이시면 훨씬 빨리 해결돼요.</p>
    </div>`;
  h += `<div class="sec">📜 내 질문 내역</div>`;
  if (items.length) {
    h += `<div class="invSrch">
        <input id="qQ" type="search" inputmode="search" placeholder="🔍 질문·답변 내용 검색" oninput="qFilter()">
        <div class="invSrchInfo"><span id="qCnt" class="muted"></span>
          <button type="button" id="qClr" class="btn mini ghost" style="display:none" onclick="qClear()">✕ 지우기</button></div>
      </div><div id="qList">`;
  }
  h += items.length ? items.map(q => {
    const answered = !!(q.answer || '').trim();
    return `<div class="item" data-s="${esc(qNorm((q.question || '') + ' ' + (q.answer || '') + ' ' + qDateLabel(q.date)))}">
      <div class="h"><span class="t">${esc(qDateLabel(q.date))}</span>
        <span class="pill ${answered ? 'done' : 'wait'}">${answered ? '답변완료' : '대기중'}</span></div>
      <div class="qa">${nl2br(q.question || '')}</div>
      ${answered ? `<div class="qa" style="background:var(--bloom-soft2)"><b>답변</b><br>${nl2br(q.answer)}</div>` : ''}
    </div>`;
  }).join('') + `<div id="qNone" class="empty" style="display:none">검색과 일치하는 질문이 없어요.</div></div>`
    : `<div class="empty">아직 질문이 없어요.</div>`;
  $('pane').innerHTML = h;
}
window.qFilter = function () {
  const box = $('qQ'); if (!box) return;
  const q = qNorm(box.value);
  let n = 0;
  document.querySelectorAll('#qList .item[data-s]').forEach(el => {
    const hit = !q || el.dataset.s.indexOf(q) >= 0;
    el.style.display = hit ? '' : 'none'; if (hit) n++;
  });
  const none = $('qNone'); if (none) none.style.display = (q && !n) ? '' : 'none';
  const c = $('qCnt'); if (c) c.textContent = q ? `${n}건 / 전체 ${QH.length}건` : `전체 ${QH.length}건`;
  const x = $('qClr'); if (x) x.style.display = q ? '' : 'none';
};
window.qClear = function () { const b = $('qQ'); if (b) { b.value = ''; b.focus(); } qFilter(); };
// ── 📷 사진 첨부 ─────────────────────────────────────────
//   폰 사진은 4~8MB나 돼서 그대로 보내면 전송이 실패한다.
//   브라우저에서 긴 변 1280px · JPEG 75% 로 줄여서 보낸다(보통 200KB 안팎).
const PHOTO_MAX_PX = 1280;
const PHOTO_QUALITY = 0.75;
let ASK_PHOTO = null;      // 질문에 붙일 사진 (data:image/jpeg;base64,...)

function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('파일이 없어요'));
    if (!/^image\//.test(file.type)) return reject(new Error('이미지 파일만 붙일 수 있어요'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('사진을 읽지 못했어요'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('사진을 열지 못했어요'));
      img.onload = () => {
        let { width: w, height: h } = img;
        const scale = Math.min(1, PHOTO_MAX_PX / Math.max(w, h));
        w = Math.round(w * scale); h = Math.round(h * scale);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);   // 투명 png → 검은 배경 방지
        ctx.drawImage(img, 0, 0, w, h);
        try { resolve(c.toDataURL('image/jpeg', PHOTO_QUALITY)); }
        catch (e) { reject(new Error('사진을 변환하지 못했어요')); }
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

window.askPickPhoto = async function (input) {
  const f = input && input.files && input.files[0];
  if (!f) return;
  const box = $('qPhotoBox');
  if (box) box.innerHTML = `<p class="muted" style="font-size:12px">사진을 줄이는 중…</p>`;
  try {
    ASK_PHOTO = await shrinkImage(f);
    const kb = Math.round(ASK_PHOTO.length * 0.75 / 1024);
    if (box) box.innerHTML =
      `<div class="photoChip"><img src="${ASK_PHOTO}" alt="첨부한 사진">
         <span>사진 1장 (${kb}KB)</span>
         <button type="button" onclick="askClearPhoto()">✕</button></div>`;
  } catch (e) {
    ASK_PHOTO = null;
    if (box) box.innerHTML = '';
    alert(e.message || '사진을 붙이지 못했어요.');
  }
  if (input) input.value = '';        // 같은 사진을 다시 고를 수 있게
};
window.askClearPhoto = function () {
  ASK_PHOTO = null;
  const box = $('qPhotoBox'); if (box) box.innerHTML = '';
};

window.askSend = async function () {
  const btn = $('qBtn'), text = ($('qText').value || '').trim();
  if (!text) { alert('질문 내용을 입력해주세요.'); return; }
  if (!myName()) {
    const n = (prompt('강사님이 알아볼 수 있게 이름을 알려주세요. (한 번만 여쭤봐요)') || '').trim();
    if (n) store.set('realName', n);
  }
  btn.disabled = true; btn.textContent = '보내는 중…';
  try {
    if (ASK_PHOTO) btn.textContent = '사진 올리는 중…';
    const d = await qApi('ask', { question: text, photo: ASK_PHOTO || '' });
    if (d && d.ok) {
      $('qText').value = ''; ASK_PHOTO = null;
      toast(d.photoErr ? '질문은 보냈어요 (사진은 실패)' : '질문을 보냈어요 📨');
      viewAsk();
    }
    else alert((d && d.error) || '전송에 실패했어요.');
  } catch (_) { alert('연결 오류로 보내지 못했어요.'); }
  btn.disabled = false; btn.textContent = '질문 보내기';
};

// ── 재고 · 배송요청 ──────────────────────────────────
let DL = { inv: [], ship: [], bal: null, tab: 'inv', shipTab: 'all' };
const plainName = (n) => String(n || '').replace(/[\s,·]*\d+\s*개입?\s*$/, '').trim() || String(n || '');
const packOf = (n) => { const m = String(n || '').match(/(\d+)\s*개입?\s*$/); return m ? Math.max(1, Number(m[1])) : 1; };
// 재고를 카탈로그명 오름차순으로 — 재고가 늘면 찾기 힘들다는 수강생 요청(뷰셀 1기).
//  받아올 때 한 번 정렬해두면 재고표와 배송요청 목록이 같은 순서가 된다.
const dlSortByName = (arr) => (arr || []).slice().sort((a, b) =>
  (plainName(a.product) + ' ' + (a.option || '')).trim()
    .localeCompare((plainName(b.product) + ' ' + (b.option || '')).trim(), 'ko'));
// 유통기한 파싱 → 시각(ms). 없으면 Infinity(맨 아래).
const dlExpTs = (s) => { const m = String(s || '').match(/(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/);
  return m ? new Date(+m[1], +m[2] - 1, +(m[3] || 1)).getTime() : Infinity; };
// 재고를 유통기한 임박순으로(없는 건 맨 아래). 같은 날짜면 이름순(안정 정렬로 유지). 루크 요청 09-29.
const dlSortByExpiry = (arr) => dlSortByName(arr).sort((a, b) => (exNoExp(a) ? Infinity : dlExpTs(a.expiry)) - (exNoExp(b) ? Infinity : dlExpTs(b.expiry)));
const fmtDT = (s) => String(s || '').replace('T', ' ').slice(0, 16);

// 빨리 열기(10-15): 마지막으로 본 내용을 먼저 보여주고 뒤에서 최신으로 바꾼다(PC와 같은 방식).
//  입력 칸에 적는 중이면 덮어쓰지 않고 [새로 보기]만 띄운다.
let _mDlDirty = false;
document.addEventListener('input', (e) => { try { if (isDlTab() && e.target.closest && e.target.closest('#pane')) _mDlDirty = true; } catch (_) {} }, true);
const mDlCacheKey = () => 'dlCache_ship_' + ((session && session.userId) || '');
function mDlApply(inv, ship, bal) {
  DL.inv = dlSortByName((inv && inv.items) || []);
  DL.hist = (inv && inv.history) || [];
  DL.srets = (inv && inv.stockReturns) || [];
  DL.notice = (inv && inv.notice) || '';
  DL.mb = (inv && inv.mailbox) || '';
  DL.ship = dlSortNewest(((ship && ship.items) || []).concat(window._mDlOld || []))   /* 취소건도 회색 '취소됨'으로 보여줌(11-11) · 12-07 예전 내역 합침 */;
  DL.bal = bal && bal.ok ? bal : null;
}
function mDlBar(html) {
  let b = $('mDlStale'); const pane = $('pane'); if (!pane) return;
  if (!b) { pane.insertAdjacentHTML('afterbegin', '<div id="mDlStale" class="card" style="font-size:12.5px;background:#fff8dc;border:1px solid #f0e2a8;padding:8px 12px;margin-bottom:10px"></div>'); b = $('mDlStale'); }
  b.innerHTML = html;
}
async function viewShip() {
  const cached = store.get(mDlCacheKey(), null);
  _mDlDirty = false;
  if (cached) { mDlApply(cached.inv, cached.ship, cached.bal); renderShip(); mDlBar('🔄 최신 정보 불러오는 중…'); }
  else loading();
  try {
    // ⚡ 12-08 루크 "시트엔 접수됐는데 앱엔 안 보여": 재고 조회가 40초 넘으면(A000 66초) 셋 다 실패로 보고 옛 목록 그대로였다
    //  → 배송 목록(3초)이 오면 지난 재고로 바로 그리고, 재고·잔액은 오는 대로 다시. 재고가 실패해도 목록은 최신.
    const pInv = dlApi('getInventory').catch(() => null), pBal = dlApi('getBalance').catch(() => null);
    const ship = await dlApi('getMyShipments').catch(() => null);
    let shown = false;
    if (cached && ship && ship.ok && isDlTab() && !_mDlDirty) {
      mDlApply(cached.inv, ship, cached.bal); renderShip(); shown = true;
      store.set(mDlCacheKey(), { inv: cached.inv, ship, bal: cached.bal });
    }
    const [inv0, bal] = await Promise.all([pInv, pBal]);
    const inv = (inv0 && inv0.ok) ? inv0 : (cached ? cached.inv : inv0);
    if (cached) {
      if (!isDlTab()) return;
      if (shown && (!inv0 || !inv0.ok)) return;   // 목록은 이미 최신 — 재고만 실패: 지난 재고 그대로
      if (!inv || !inv.ok || !ship || !ship.ok) { const _sb = $('mDlStale'); if (_sb) _sb.remove(); return; }   // 12-07: '서버가 바빠' 문구 안 띄움(지난 내용 그대로)
      store.set(mDlCacheKey(), { inv, ship, bal });
      if (_mDlDirty) { mDlBar('🆕 새 정보가 있어요 <button class="btn mini" onclick="mDlFresh()">새로 보기</button>'); window._mDlNext = { inv, ship, bal }; return; }
      mDlApply(inv, ship, bal); renderShip(); return;
    }
    if (inv && inv.ok && ship && ship.ok) store.set(mDlCacheKey(), { inv, ship, bal });
    DL.inv = dlSortByName((inv && inv.items) || []);   // 이름 오름차순(드롭다운·인덱스 조회 기준)
    DL.hist = (inv && inv.history) || [];
    DL.srets = (inv && inv.stockReturns) || [];
    DL.notice = (inv && inv.notice) || '';
    DL.mb = (inv && inv.mailbox) || '';
    DL.ship = dlSortNewest(((ship && ship.items) || []).concat(window._mDlOld || []))   /* 취소건도 회색 '취소됨'으로 보여줌(11-11) · 12-07 예전 내역 합침 */;
    DL.bal = bal && bal.ok ? bal : null;
  } catch (_) { $('pane').innerHTML = `<div class="empty">연결에 실패했어요.</div>`; return; }
  if (!isDlTab()) return;   // 기다리는 사이 다른 탭으로 옮겼으면 덮어쓰지 않음
  renderShip();
}
function renderShip() {
  let h = '';
  if (DL.bal) {
    const b = Number(DL.bal.balance || 0);
    h += `<div class="card bal ${b < 0 ? 'neg' : ''}">
        <span>${b < 0 ? '미수금' : '선불 잔액'}</span>
        <span><b>${Math.abs(b).toLocaleString()}원</b>
        <button class="btn mini ghost" style="margin-left:8px" onclick="mBalHist()">내역</button><button class="btn mini" style="margin-left:6px" onclick="openRecharge()">충전</button></span></div>`;
  }
  // ⚡ 12-03 루크: 당일 검수 요청은 배송요청 맨 위(잔액 바로 아래)
  if (DL.tab !== 'inv') h += `<button class="btn" style="width:100%;margin:0 0 12px;background:#e65100" onclick="mRush()">⚡ 당일 검수 요청 <span style="font-weight:400;font-size:12px;opacity:.9">(1건 5,000원 · 오후 3시 마감)</span></button>`;
  h += mFee27Box(DL.tab === 'inv' ? 'inv' : 'ship');   // 💰 27-01 요금 개편 안내
  if (DL.notice) h += `<div class="noticeBox" style="margin-bottom:12px">${nl2br(DL.notice)}</div>`;
  h += `<button class="btn ghost" style="width:100%;margin:0 0 12px" onclick="mpInquiry()">💬 물류담당자에게 문의</button>`;
  h = `<div class="sec" style="margin-top:2px">${DL.tab === 'inv' ? '📦 재고관리' : '🚚 배송요청'}</div>` + h;   // 11-03 메뉴 분리: 토글 대신 제목
  if (DL.tab !== 'inv') h += `<div id="mAsToday">${_mAs ? mAsHtml(_mAs.items) : ''}</div>`;   // 🤖 12-25 오늘 스토어 주문 자동 배송요청
  h += DL.tab === 'inv' ? paneInv() : paneShip();
  $('pane').innerHTML = h;
  if (DL.tab === 'ship') { try { dlInfo(); } catch (_) {} mAsLoad(); }
}
// 🤖 12-25 자동 배송요청(PC 셀러들의수다·가격관리가 스토어 주문을 보고 넣음) — 폰은 '오늘 무엇이 요청됐나' 보기만
let _mAs = null;
async function mAsLoad() {
  try {
    if (!_mAs || Date.now() - _mAs.t > 120000) { const d = await dlApi('autoShipLog', { days: 1 }); if (!d || !d.ok) return; _mAs = { t: Date.now(), items: d.items || [], off: !!d.off }; }
    const box = $('mAsToday'); if (box) box.innerHTML = mAsHtml(_mAs.items, _mAs.off);
  } catch (_) {}
}
// 🤖 12-30 폰에서도 켜고 끔(택배두뇌가 학생별로 기억 → PC 앱·가격관리·사무실 PC 모두 따름)
window.mAsToggle = async function (off) {
  const d = await dlApi('autoShipPref', { off: !!off }).catch(() => null);
  if (!d || !d.ok) { toast('바꾸지 못했어요. 다시 눌러주세요.'); return; }
  toast(d.off ? '자동 배송요청을 껐어요' : '자동 배송요청을 켰어요');
  if (_mAs) _mAs.off = !!d.off; const box = $('mAsToday'); if (box && _mAs) box.innerHTML = mAsHtml(_mAs.items, _mAs.off);
};
function mAsHtml(items, off) {
  const sw = `<div class="muted" style="font-size:12px;margin:4px 0">자동 배송요청 지금 <b>${off ? '꺼짐' : '켜짐'}</b> · <a href="#" onclick="mAsToggle(${off ? 'false' : 'true'});return false">${off ? '켜기' : '끄기'}</a></div>`;
  if (!items || !items.length) return off ? `<div class="card" style="margin:0 0 12px">🤖 ${sw}</div>` : '';
  const nm = s => String(s || '').replace(/^\s*(?:\[[^\]]*\]\s*)+/, '').trim();
  const col = r => (r === '요청됨' || r === '이미 요청') ? '#2bb673' : (r === '주문취소' || r === '켜기 전 주문' ? '#8a90a0' : '#e0457e');
  const ok = items.filter(x => x.res === '요청됨' || x.res === '이미 요청').length;
  return `<details class="card" style="margin:0 0 12px" ${ok < items.length ? 'open' : ''}><summary style="font-weight:700">🤖 오늘 스토어 주문 자동 배송요청 <span class="muted" style="font-weight:400">(요청 ${ok} / 주문 ${items.length})</span></summary>
    <div class="muted" style="font-size:12px;margin:6px 0">창고에 있는 상품(이름이 똑같은 것, 옵션 상품은 창고에서 그 옵션을 찾은 것)은 PC 프로그램이 알아서 배송요청·발주확인해요. 자동으로 들어간 주문은 직접 또 넣지 마세요.</div>${sw}`
    + (items.some(x => x.res === '확인 필요' || x.res === '재고 부족') ? `<div style="background:#fff0f5;border-radius:8px;padding:7px 9px;margin:4px 0;font-size:12.5px;color:#c2185b">⚠ <b>확인 필요 ${items.filter(x => x.res === '확인 필요' || x.res === '재고 부족').length}건</b> — 창고에서 맞는 옵션을 못 찾았거나 재고가 모자라 자동 요청하지 않았어요. 창고 재고를 확인하고 직접 배송요청해 주세요.</div>` : '')
    + items.map(x => `<div style="border-top:1px solid #eee;padding:7px 0;font-size:13px"><b style="color:${col(x.res)}">${esc(x.res)}</b> · ${esc(String(x.paid || '').slice(11, 16))} · ${esc(x.receiver)} · ${esc(nm(x.name))}${x.option ? ' / ' + esc(x.option) : ''} × ${x.qty}`
      + (x.invoice ? `<div style="font-size:12px;color:#777">🚚 ${esc(x.courier || '')} ${esc(x.invoice)}</div>` : '')
      + (x.why ? `<div style="font-size:12px;color:${col(x.res)}">${esc(x.why)}</div>` : '') + `</div>`).join('') + `</details>`;
}
window.dlTab = (t) => { go(t === 'inv' ? 'inv' : 'ship'); };
// 🗂 12-07 예전 내역 보기: 30일 지난 완료건(보관 탭)은 눌렀을 때만 받아 목록에 합침(PC와 같은 getOldShipments)
window.mDlLoadOld = async (btn) => {
  if (btn) { btn.disabled = true; btn.textContent = '예전 내역 불러오는 중…'; }
  try {
    const d = await dlApi('getOldShipments');
    if (!d || !d.ok) throw new Error('fail');
    if (!(d.items || []).length) { if (btn) btn.textContent = '30일 지난 예전 내역이 없어요'; return; }
    window._mDlOld = d.items;
    DL.ship = dlSortNewest(DL.ship.filter(s => !s.archived).concat(d.items));
    renderShip();
  } catch (_) { if (btn) { btn.disabled = false; btn.textContent = '🗂 예전 내역 다시 불러오기 (연결이 불안정해요)'; } }
};
// ⚡ 당일 검수 요청(12-02 루크) — PC와 같은 두뇌·규칙: 입고 1건당 5,000원 즉시 차감, 오후 3시 마감, 검수 전 취소 시 환불
let _mRush = null;
// 속도(12-03 루크 "켜지는데 너무 느려"): 배송 화면이 이미 받아 둔 입고 기록(DL.hist)·잔액으로 바로 그리고,
//  두뇌엔 '내 신청 목록'만 가볍게 물어 뒤에서 채운다(신청 때 두뇌가 다시 검사하므로 안전).
const mRushKey = (x) => [String(x.inAt || '').trim(), String(x.product || '').replace(/\s+/g, ''), String(x.option || '').replace(/\s+/g, '')].join('|');
function mRushLocal() {
  const items = (DL.hist || []).filter(h => h.product && String(h.gubun || '').indexOf('출') < 0 && !/반품|취소/.test(String(h.gubun || '')) && !String(h.inspect || '').trim())
    .map(h => ({ inAt: h.at, product: h.product, option: h.option || '', qty: h.packs != null && h.packs !== '' ? h.packs : h.qty, site: h.site || '', ret: String(h.memo || '').indexOf('반품 회수(') === 0, requested: '' }));
  items.sort((a, b) => String(b.inAt).localeCompare(String(a.inAt)));
  const kstH = new Date(Date.now() + 9 * 3600e3).getUTCHours();
  return { ok: true, fee: 5000, cutoffH: 15, open: kstH < 15, items, reqs: null, balance: DL.bal ? Number(DL.bal.balance || 0) : null, local: true };
}
let _mRushSeq = 0;
window.mRush = async () => {
  const seq = ++_mRushSeq, loc = mRushLocal();
  if (loc.items.length || loc.balance != null) { _mRush = loc; mRushDraw(loc); }
  else { _mRush = null; sheet(`<h3 id="mRushLoad">⚡ 당일 검수 요청</h3><div class="muted">불러오는 중…</div>`); }
  let d = null;
  try { d = await dlApi('rushList', { lite: 1 }); } catch (_) {}
  if (seq !== _mRushSeq || $('sheet').classList.contains('hidden') || !($('mRushHead') || $('mRushLoad'))) return;   // 창을 닫았으면 그만
  if (!d || !d.ok) {
    if (_mRush && _mRush.local) { const w = $('mRushWait'); if (w) w.textContent = '⚠ 신청 내역을 못 불러왔어요. 잠시 뒤 다시 열어주세요.'; return; }
    sheet(`<h3>⚡ 당일 검수 요청</h3><div class="empty">${esc((d && d.error) || '불러오지 못했어요.')}</div><div class="row"><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`); return;
  }
  if (d.lite) {
    const st = {}; (d.reqKeys || []).forEach(k => { st[mRushKey(k)] = k.status; });
    d.items = loc.items.map(x => Object.assign({}, x, { requested: st[mRushKey(x)] || '' }));
    if (d.balance == null) d.balance = loc.balance;
  }
  const keep = new Set(Array.from(document.querySelectorAll('.mRushChk:checked')).map(c => _mRush && _mRush.items[Number(c.value)] ? mRushKey(_mRush.items[Number(c.value)]) : ''));
  _mRush = d; mRushDraw(d, keep);
};
function mRushDraw(d, keep) {
  const fee = Number(d.fee || 5000), cut = Number(d.cutoffH || 15) - 12, items = d.items || [];
  let h = `<h3 id="mRushHead">⚡ 당일 검수 요청</h3>
    <div class="noticeBox" style="margin-bottom:10px">오늘 꼭 검수가 필요한 입고를 고르면 <b>오늘 안에 먼저 검수</b>해 드려요.<br>
    · 수수료 <b>입고 1건(박스)당 ${fee.toLocaleString()}원</b> — 신청 때 선불 잔액에서 바로 빠져요<br>
    · <b>오후 ${cut}시 마감</b> (이후엔 내일 0시부터 신청)<br>· 검수 전 취소하면 바로 환불돼요</div>
    <div class="muted" style="margin-bottom:8px">${d.balance != null ? `선불 잔액 <b>${Number(d.balance || 0).toLocaleString()}원</b>` : ''}${d.open ? '' : ' · <b style="color:#c62828">오늘 신청은 마감됐어요</b>'}</div>
    <div class="sec">📦 검수 전 입고 (${items.length}건)</div>`;
  h += items.length ? items.map((x, i) => `<label class="card" style="display:flex;gap:10px;align-items:flex-start;margin-bottom:8px;${x.requested ? 'opacity:.6' : ''}">
      <input type="checkbox" class="mRushChk" value="${i}" ${x.requested || !d.open ? 'disabled' : ''} onchange="mRushSum()" style="width:20px;height:20px;margin-top:2px;flex:none">
      <div><b>${esc(x.product)}</b>${x.option ? ' · ' + esc(x.option) : ''} <span class="muted">${x.qty}개</span>${x.ret ? ' <span class="muted">(반품 회수)</span>' : ''}
      ${x.requested ? `<b style="color:#e65100"> · ⚡ ${esc(x.requested)}</b>` : ''}
      <div class="muted" style="font-size:12px">입고 등록 ${esc(fmtDT(x.inAt))}${x.site ? ' · ' + esc(x.site) : ''}</div></div></label>`).join('')
    : `<div class="empty">검수 기다리는 입고가 없어요.</div>`;
  if (d.open && items.some(x => !x.requested)) h += `<div class="row"><button class="btn" id="mRushBtn" onclick="mRushSend()" disabled>⚡ 당일 검수 신청</button></div>`;
  if (!d.reqs) h += `<div id="mRushWait" class="muted" style="margin:8px 0">🔄 내 신청 내역 확인 중… (먼저 골라 두셔도 돼요)</div>`;
  if ((d.reqs || []).length) {
    h += `<div class="sec">📋 내 당일 검수 신청 (최근 30일)</div>` + d.reqs.map(x => `<div class="card" style="margin-bottom:8px">
      <b>${esc(x.product)}</b>${x.option ? ' · ' + esc(x.option) : ''} <span class="muted">${x.qty}개</span>
      · <b style="color:${x.status === '신청' ? '#e65100' : x.status === '검수완료' ? '#2e7d32' : '#888'}">${esc(x.status)}</b>
      <div class="muted" style="font-size:12px">신청 ${esc(fmtDT(x.at))} · ${Number(x.fee || 0).toLocaleString()}원${x.doneAt ? ' · 처리 ' + esc(fmtDT(x.doneAt)) : ''}</div>
      ${x.canCancel ? `<div class="row" style="margin-top:6px"><button class="btn mini ghost" onclick="mRushCancel('${esc(x.id)}')">신청 취소 (환불)</button></div>` : ''}</div>`).join('');
  }
  h += `<div class="row"><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`;
  sheet(h, true);
  if (keep && keep.size) { document.querySelectorAll('.mRushChk').forEach(c => { const x = d.items[Number(c.value)]; if (x && !c.disabled && keep.has(mRushKey(x))) c.checked = true; }); mRushSum(); }
}
window.mRushSum = () => {
  const n = document.querySelectorAll('.mRushChk:checked').length, fee = Number((_mRush && _mRush.fee) || 5000), b = $('mRushBtn');
  if (b) { b.disabled = !n; b.textContent = n ? `⚡ ${n}건 신청 (${(n * fee).toLocaleString()}원)` : '⚡ 당일 검수 신청'; }
};
window.mRushSend = async () => {
  const picks = Array.from(document.querySelectorAll('.mRushChk:checked')).map(c => _mRush.items[Number(c.value)]).filter(Boolean);
  if (!picks.length) return;
  const fee = Number(_mRush.fee || 5000), total = picks.length * fee;
  if (!confirm(`⚡ 당일 검수 신청\n\n${picks.map(x => '· ' + x.product + (x.option ? ' · ' + x.option : '') + ' ' + x.qty + '개').join('\n')}\n\n수수료 ${picks.length}건 × ${fee.toLocaleString()}원 = ${total.toLocaleString()}원이 선불 잔액에서 바로 빠져요.\n신청할까요?`)) return;
  const b = $('mRushBtn'); if (b) { b.disabled = true; b.textContent = '신청 중…'; }
  let d = null;
  try { d = await dlApi('rushApply', { items: picks.map(x => ({ inAt: x.inAt, product: x.product, option: x.option })) }); } catch (_) {}
  if (d && d.ok) { toast(`당일 검수 ${d.n}건 신청 (${Number(d.fee).toLocaleString()}원 차감)`); if (DL.bal && d.balance != null) DL.bal.balance = d.balance; mRush(); return; }
  alert((d && d.error) || '신청하지 못했어요. 잠시 후 다시 해주세요.');
  if (d && d.lowBalance) { closeSheet(true); try { openRecharge(); } catch (_) {} return; }
  mRush();
};
window.mRushCancel = async (id) => {
  if (!confirm('이 당일 검수 신청을 취소할까요?\n수수료는 바로 환불돼요.')) return;
  let d = null;
  try { d = await dlApi('rushCancel', { id }); } catch (_) {}
  if (d && d.ok) { toast(`취소했어요 (${Number(d.refund || 0).toLocaleString()}원 환불)`); if (DL.bal) DL.bal.balance = Number(DL.bal.balance || 0) + Number(d.refund || 0); }
  else alert((d && d.error) || '취소하지 못했어요.');
  mRush();
};
function isDlTab() { return cur === 'ship' || cur === 'inv'; }   // 재고·배송은 같은 화면 코드(DL)를 같이 쓴다
window.mDlFresh = () => { const n = window._mDlNext; if (!n) return; _mDlDirty = false; mDlApply(n.inv, n.ship, n.bal); renderShip(); };

// ── 현금영수증용 사업자등록번호 (구매대행·공동구매 공용, 한 번 적으면 기억) — PC·서버와 같은 검증 규칙 ──
function bizNoFmt(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length !== 10) return null;
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0; for (let i = 0; i < 9; i++) sum += Number(d[i]) * w[i];
  sum += Math.floor(Number(d[8]) * 5 / 10);
  if ((10 - sum % 10) % 10 !== Number(d[9])) return null;
  return d.slice(0, 3) + '-' + d.slice(3, 5) + '-' + d.slice(5);
}
function bizNoTake(id) {
  const el = $(id); if (!el) return '';
  const f = bizNoFmt(el.value);
  if (f === null) { alert('사업자등록번호가 올바르지 않아요.\n10자리 숫자를 다시 확인해주세요. (예: 123-45-67890)\n현금영수증이 필요 없으면 비워두세요.'); el.focus(); return undefined; }
  el.value = f; if (f) store.set('bizNo', f); else store.del('bizNo'); return f;
}
const bizNoField = (id) => `<label class="lbl">🧾 사업자등록번호 <span class="muted" style="font-weight:400">(현금영수증용 · 선택)</span></label>
  <input id="${id}" type="text" inputmode="numeric" maxlength="12" placeholder="000-00-00000" value="${esc(store.get('bizNo', '') || '')}">`;
// ══════════ 🛒 구매대행 (모바일) — PC와 같은 규칙 ══════════
//  신청 때 '구매요청 상한가 + 수수료(실제 구매가의 2%)' 만큼 쓸 수 있는 잔액 필요. 실제 차감은 코치 구매 후.
//  용어: 구매가 = 코치가 산 금액 / 판매가 = 내가 네이버에서 파는 가격(마진 계산용)
const M_PUR_DIRECT = '고객에게 바로 배송', M_PUR_INV = '내 재고로 입고';
let PUR = { data: null, form: { product: '', link: '', option: '', qty: 1, max: '', method: M_PUR_INV, receiver: '', phone: '', addr: '', memo: '', sell: '', npct: '' } };
async function loadPurchases() {
  try { const d = await dlApi('getPurchases'); PUR.data = d && d.ok ? d : { error: (d && d.error) || '' }; }
  catch (_) { PUR.data = { error: 'net' }; }
}
const purRate = () => ((PUR.data && PUR.data.feeRate) || 0.02);
const purNeed = (max) => Math.ceil((Number(max) || 0) * (1 + purRate()));
const mWon = (n) => Math.round(n).toLocaleString() + '원';
// 개당 마진 = 판매가 − 구매가 − 판매가×네이버수수료 − 구매가×구매대행수수료
function mpMargin(sell, cost, npct) {
  const naver = sell * npct / 100, agent = cost * purRate();
  const m = sell - cost - naver - agent;
  return { naver, agent, m, rate: sell > 0 ? m / sell * 100 : 0 };
}
function purGrab() {
  const g = (id) => String(($(id) || {}).value || '').trim();
  if (!$('mpProduct')) return;
  const f = PUR.form;
  f.product = g('mpProduct'); f.link = g('mpLink'); f.option = g('mpOption');
  f.qty = Number(g('mpQty')) || 0; f.max = g('mpMax').replace(/[^\d]/g, ''); f.memo = g('mpMemo');
  f.sell = g('mpSell').replace(/[^\d]/g, ''); f.npct = g('mpNpct');
  const m = document.querySelector('input[name="mpMethod"]:checked'); if (m) f.method = m.value;
  if ($('mpRecv')) { f.receiver = g('mpRecv'); f.phone = g('mpPhone'); f.addr = g('mpAddr'); }
}
// 🛒 구매대행 = 재고·배송과 별도 탭(루크 10-07)
async function viewBuy() {
  loading();
  await loadPurchases();
  if (cur === 'buy') renderBuy();
}
function renderBuy() {
  const d = PUR.data;
  let h = '';
  if (d && !d.error) {
    const b = Number(d.balance || 0);
    h += `<div class="card bal ${b < 0 ? 'neg' : ''}"><span>${b < 0 ? '미수금' : '선불 잔액'}</span>
        <span><b>${Math.abs(b).toLocaleString()}원</b><button class="btn mini ghost" style="margin-left:8px" onclick="mBalHist()">내역</button><button class="btn mini" style="margin-left:6px" onclick="openRecharge()">충전</button></span></div>`;
  }
  $('pane').innerHTML = h + panePur();
  try { mpNeedHint(); } catch (_) {}
}
function mpItemMargin(x) {
  const sell = Number(x.sellPrice || 0), qty = Number(x.qty || 0);
  if (!(sell > 0) || !(qty > 0)) return '';
  const npct = Number(x.naverPct || 0) || dealFeePct();
  const done = x.charged > 0 && !x.deposit;
  const cost = done ? (x.price + x.shipFee) / qty : x.max / qty;
  const r = mpMargin(sell, cost, npct);
  if (done) { r.m = sell - cost - r.naver - x.fee / qty; r.rate = r.m / sell * 100; }
  return `<div class="m" style="color:${r.m < 0 ? '#c0392b' : '#1f6b3a'}">💰 ${done ? '실제' : '예상(상한가 기준)'} 마진 개당 <b>${mWon(r.m)}</b> (${r.rate.toFixed(1)}%) · 판매가 ${mWon(sell)}</div>`;
}
function panePur() {
  const d = PUR.data;
  if (!d) return `<div class="empty">불러오는 중…</div>`;
  if (d.error) return `<div class="empty">${/unknown action/.test(d.error) ? '구매대행 기능이 아직 준비 중이에요.' : '불러오지 못했어요.'}</div>`;
  const f = PUR.form, pct = Math.round(purRate() * 100), held = Number(d.held || 0);
  const npct = f.npct !== '' ? f.npct : String(dealFeePct());
  let h = `<div class="card purIntro">🛒 <b>코치가 대신 구매해드려요.</b><br>
    · 수수료: <b>실제 구매가의 ${pct}%</b> · 결제: 선불잔액 차감<br>
    · 신청하면 <b>구매요청 상한가 + 수수료</b>가 잔액에서 바로 빠져요(선결제). 잔액이 모자라면 신청할 수 없어요.<br>
    · 코치가 산 뒤 <b>실제 금액으로 정산</b>하고 남는 돈은 잔액으로 돌려드려요.
    ${held > 0 ? `<br>· 진행 중 구매대행에 ${held.toLocaleString()}원 잡혀 있어요 → 쓸 수 있는 잔액 <b>${Number(d.available || 0).toLocaleString()}원</b>` : ''}</div>`;
  h += `<div class="sec">✏️ 새 구매대행 신청</div><div class="card">
    <label class="lbl">카탈로그명</label><input id="mpProduct" type="text" placeholder="예) 시카플라스트 B5 100ml" value="${esc(f.product)}">
    <label class="lbl">구매처 링크 (있으면)</label><input id="mpLink" type="url" placeholder="https://..." value="${esc(f.link)}">
    <label class="lbl">옵션 (선택)</label><input id="mpOption" type="text" value="${esc(f.option)}">
    <label class="lbl">수량</label><input id="mpQty" type="number" inputmode="numeric" min="1" value="${f.qty || 1}" oninput="mpNeedHint()">
    <label class="lbl">구매요청 상한가 (배송비 포함 · 수량 전체 · 원)</label>
    <input id="mpMax" type="text" inputmode="numeric" placeholder="이 금액을 넘으면 사지 않아요" value="${esc(f.max)}" oninput="mpNeedHint()">
    <div id="mpNeed" class="muted" style="font-size:12.5px;margin-top:6px"></div>
    <label class="lbl">받는 방법</label>
    <label style="display:block;margin:4px 0"><input type="radio" name="mpMethod" value="${M_PUR_INV}" ${f.method !== M_PUR_DIRECT ? 'checked' : ''} onchange="mpMethod()"> 📦 내 재고로 입고</label>
    <label style="display:block;margin:4px 0"><input type="radio" name="mpMethod" value="${M_PUR_DIRECT}" ${f.method === M_PUR_DIRECT ? 'checked' : ''} onchange="mpMethod()"> 🚚 고객에게 바로 배송</label>
    ${f.method === M_PUR_DIRECT ? `
      <label class="lbl">받는사람</label><input id="mpRecv" type="text" value="${esc(f.receiver)}">
      <label class="lbl">연락처</label><input id="mpPhone" type="tel" value="${esc(f.phone)}">
      <label class="lbl">주소</label><input id="mpAddr" type="text" value="${esc(f.addr)}">` : ''}
    <label class="lbl">요청 메모 (선택)</label><input id="mpMemo" type="text" placeholder="코치에게 전할 말" value="${esc(f.memo)}">
    ${bizNoField('mpBiz')}
    <div class="purCalc">
      <b>💰 마진 미리 보기</b> <span class="muted" style="font-size:12px">(개당 · 선택)</span>
      <label class="lbl">내 판매가 (개당 · 원)</label><input id="mpSell" type="text" inputmode="numeric" placeholder="네이버에 올릴 가격" value="${esc(f.sell)}" oninput="mpNeedHint()">
      <label class="lbl">네이버 수수료 (%)</label><input id="mpNpct" type="number" inputmode="decimal" step="0.1" value="${esc(npct)}" oninput="mpNeedHint()">
      <div id="mpCalcOut" style="margin-top:8px;font-size:13px"></div>
    </div>
    <div class="row" style="margin-top:12px"><button class="btn" id="mpBtn" onclick="mpSubmit()">🛒 구매대행 신청</button></div></div>`;
  const items = d.items || [];
  h += `<div class="sec">📋 내 구매대행 (${items.length})</div>`;
  if (!items.length) h += `<div class="empty">아직 신청한 구매대행이 없어요.</div>`;
  h += items.map(x => {
    const money = x.deposit
      ? `선결제 ${x.charged.toLocaleString()}원 (상한가+수수료 · 구매 후 실제 금액으로 정산)`
      : x.charged > 0
      ? `결제 ${x.charged.toLocaleString()}원 (구매가 ${x.price.toLocaleString()} + 배송비 ${x.shipFee.toLocaleString()} + 수수료 ${x.fee.toLocaleString()})`
      : `상한가 ${x.max.toLocaleString()}원`;
    const st = String(x.status || '접수');
    const cls = /취소|품절/.test(st) ? 'cancel' : (/완료/.test(st) ? 'done' : (st === '구매중' ? 'ing' : 'wait'));
    return `<div class="item"><div class="h"><b>${esc(x.product || x.link)}${x.option ? ' · ' + esc(x.option) : ''}</b><span class="purBadge ${cls}">${esc(st)}</span></div>
      <div class="m">${esc(fmtDT(x.at))} · 수량 ${x.qty} · ${esc(x.method || '')}<br>${money}${x.order ? `<br>주문/송장 ${esc(x.order)}` : ''}</div>
      ${mpItemMargin(x)}
      ${x.bizNo ? `<div class="m">🧾 현금영수증 ${esc(x.bizNo)}</div>` : ''}
      ${x.note ? `<div class="m" style="color:#4a3d7a">💬 코치: ${esc(x.note)}</div>` : ''}
      ${x.canCancel ? `<div class="row" style="margin-top:8px"><button class="btn mini ghost" onclick="mpCancel('${esc(x.id)}')">신청 취소</button></div>` : ''}</div>`;
  }).join('');
  return h;
}
window.mpNeedHint = function () {
  const el = $('mpNeed'), mx = $('mpMax'); if (!el || !mx) return;
  const max = Number(String(mx.value || '').replace(/[^\d]/g, '')) || 0;
  const qty = Math.max(1, Number(($('mpQty') || {}).value) || 1);
  if (!max) el.textContent = '';
  else {
    const need = purNeed(max), avail = Number((PUR.data && PUR.data.available) || 0);
    el.innerHTML = `필요 잔액 <b>${need.toLocaleString()}원</b>` + (need > avail ? ` · <span style="color:#c0392b">${(need - avail).toLocaleString()}원 부족</span>` : ' · ✅ 신청 가능');
  }
  const out = $('mpCalcOut'); if (!out) return;
  const sell = Number(String(($('mpSell') || {}).value || '').replace(/[^\d]/g, '')) || 0;
  const npct = Number(($('mpNpct') || {}).value) || 0;
  if (!sell || !max) { out.innerHTML = `<span class="muted">판매가와 구매요청 상한가를 넣으면 개당 마진이 계산돼요.</span>`; return; }
  const cost = max / qty, r = mpMargin(sell, cost, npct);
  const row = (a, b, st) => `<div style="display:flex;justify-content:space-between;padding:2px 0;${st || ''}"><span>${a}</span><span>${b}</span></div>`;
  out.innerHTML = row('판매가', mWon(sell)) + row(`− 구매가 (상한가 ÷ ${qty}개)`, mWon(cost)) +
    row(`− 네이버 수수료 ${npct}%`, mWon(r.naver)) + row(`− 구매대행 수수료 ${Math.round(purRate() * 100)}%`, mWon(r.agent)) +
    row('= 개당 마진', `${mWon(r.m)} (${r.rate.toFixed(1)}%)`, `border-top:1px solid #e3dcc0;margin-top:4px;padding-top:6px;font-weight:800;color:${r.m < 0 ? '#c0392b' : '#1f6b3a'}`) +
    `<div class="muted" style="font-size:11.5px;margin-top:4px">상한가로 계산한 '최소' 마진이에요. 더 싸게 사면 늘어나요. (택배비 등 제외)</div>`;
};
window.mpMethod = function () { purGrab(); renderBuy(); };
function mpShort(r) {
  sheet(`<h3>💳 잔액을 먼저 충전해주세요</h3>
    <p>구매대행은 <b>구매요청 상한가 + 수수료</b>만큼 잔액이 있어야 신청할 수 있어요.</p>
    <div class="msgBox">필요 금액 <b>${Number(r.need || 0).toLocaleString()}원</b><br>현재 잔액 ${Number(r.balance || 0).toLocaleString()}원${Number(r.held || 0) > 0 ? ` (진행 중 ${Number(r.held).toLocaleString()}원 잡혀 있음)` : ''}<br>
    <b style="color:#c0392b">${Number(r.short || 0).toLocaleString()}원 이상 충전</b> 후 다시 신청해주세요.</div>
    <p class="muted" style="font-size:12.5px">매일 밤 10시에 입금 확인 후 잔액에 반영돼요. 입력한 내용은 남아 있어요.</p>
    <div class="row">${BRAIN.rechargeUrl ? `<button class="btn" onclick="closeSheet(true);openRecharge()">💳 충전하기</button>` : ''}<button class="btn ghost" onclick="closeSheet(true)">돌아가기</button></div>`);
}
window.mpSubmit = async function () {
  purGrab();
  const f = PUR.form;
  if (!f.product && !f.link) { alert('카탈로그명이나 구매처 링크를 적어주세요.'); return; }
  if (!(f.qty >= 1)) { alert('수량을 확인해주세요.'); return; }
  if (!(Number(f.max) >= 1000)) { alert('구매요청 상한가(배송비 포함, 수량 전체)를 적어주세요.'); return; }
  if (f.method === M_PUR_DIRECT && (!f.receiver || !f.phone || !f.addr)) { alert('바로 배송은 받는사람·연락처·주소가 필요해요.'); return; }
  const bizNo = bizNoTake('mpBiz'); if (bizNo === undefined) return;
  const need = purNeed(f.max), avail = Number((PUR.data && PUR.data.available) || 0);
  if (need > avail) { mpShort({ need, balance: PUR.data && PUR.data.balance, held: PUR.data && PUR.data.held, short: need - avail }); return; }
  if (!confirm(`구매대행을 신청할까요?\n\n${f.product || f.link} × ${f.qty}\n구매요청 상한가 ${Number(f.max).toLocaleString()}원 (배송비 포함)\n수수료: 실제 구매가의 ${Math.round(purRate() * 100)}%\n\n신청하면 ${need.toLocaleString()}원(상한가+수수료)이 잔액에서 바로 빠져요.\n구매 후 실제 금액으로 정산하고 남는 돈은 돌려드려요.`)) return;
  const btn = $('mpBtn'); if (btn) { btn.disabled = true; btn.textContent = '신청 중…'; }
  try {
    const d = await dlApi('submitPurchase', { product: f.product, link: f.link, option: f.option, qty: f.qty, max: Number(f.max),
      method: f.method, receiver: f.receiver, phone: f.phone, addr: f.addr, memo: f.memo,
      sellPrice: Number(f.sell) || 0, naverPct: Number(f.npct) || 0, bizNo });
    if (d && d.ok) {
      PUR.form = { product: '', link: '', option: '', qty: 1, max: '', method: f.method, receiver: '', phone: '', addr: '', memo: '', sell: '', npct: f.npct };
      toast(`구매대행 신청 완료 · ${need.toLocaleString()}원 선결제 🛒`);
      await loadPurchases(); renderBuy();
    } else if (d && d.blocked === '잔액부족') { if (btn) { btn.disabled = false; btn.textContent = '🛒 구매대행 신청'; } mpShort(d); }
    else { if (btn) { btn.disabled = false; btn.textContent = '🛒 구매대행 신청'; } alert((d && d.error) || '신청하지 못했어요.'); }
  } catch (_) { if (btn) { btn.disabled = false; btn.textContent = '🛒 구매대행 신청'; } alert('연결 오류로 신청하지 못했어요.'); }
};
window.mpCancel = async function (id) {
  if (!confirm('이 구매대행 신청을 취소할까요?\n선결제한 금액은 잔액으로 바로 돌려드려요.')) return;
  try {
    const d = await dlApi('cancelPurchase', { id });
    if (d && d.ok) { toast(d.refunded > 0 ? `취소하고 ${Number(d.refunded).toLocaleString()}원 돌려드렸어요` : '신청을 취소했어요'); await loadPurchases(); renderBuy(); }
    else alert((d && d.error) || '취소하지 못했어요.');
  } catch (_) { alert('연결 오류로 취소하지 못했어요.'); }
};

// ══════════ 💸 매입요청 (모바일, 11-21) — PC와 같은 규칙 ══════════
//  2주 넘게 출고 없는 재고 → 매입요청 → 강사 제안 → 팝업 수락/거절 → 수락 시 잔액 충전 + 현금영수증 승인번호 입력
let BR = { data: null, reqs: [], rcShown: false };
const brWon = (n) => Math.round(Number(n) || 0).toLocaleString() + '원';
function brBadge(s) {
  const t = s === '신청' ? '⏳ 강사 검토 중' : (s === '제안' ? '💬 제안 도착' : (s === '역제안' ? '📣 강사가 매입하고 싶대요' : (/수락/.test(s) ? '🧾 영수증 입력 필요' : (s === '완료' ? '✅ 매입 완료' : (s === '거절(역제안)' ? '거절함' : s)))));
  return `<span class="purBadge">${esc(t)}</span>`;
}
async function viewBuyin() {
  loading('내 재고를 확인하는 중… (10초쯤 걸려요)');
  try { const d = await dlApi('getBuyins'); BR.data = d && d.ok ? d : { error: (d && d.error) || '' }; if (d && d.ok) BR.reqs = d.reqs || []; }
  catch (_) { BR.data = { error: 'net' }; }
  if (cur === 'br') renderBuyinM();
}
const brOpen = (s) => s === '역제안' || s === '신청' || s === '제안' || /수락/.test(s);
function renderBuyinM() {
  const d = BR.data || {};
  if (d.error) { $('pane').innerHTML = `<div class="empty">${/unknown action/.test(d.error) ? '매입요청 기능이 아직 준비 중이에요.' : '불러오지 못했어요.'}<br><br><button class="btn mini" onclick="viewBuyin()">다시 시도</button></div>`; return; }
  const stale = d.stale || [], reqs = d.reqs || [];
  let h = `<div class="card purIntro">💸 <b>${d.days || 14}일 넘게 출고가 없는 내 재고</b>를 강사에게 매입요청할 수 있어요.<br>
    · 강사가 검토 후 <b>개당 매입가를 제안</b>하면 팝업으로 알려드려요.<br>
    · <b>수락</b>하면 재고가 강사 계정으로 옮겨지고 <b>매입대금은 선불잔액에 바로 충전</b>돼요.<br>
    · 수락 후 강사(사업자)에게 <b>현금영수증(지출증빙)</b>을 발행하고 승인번호를 적어주세요.</div>`;
  const act = reqs.filter(x => brOpen(x.status));
  if (act.length) h += `<h3 style="margin:12px 0 6px">📋 진행 중</h3>` + act.map(x => `<div class="card">
      <b>${esc(x.product)}${x.option ? ' · ' + esc(x.option) : ''}</b> ${brBadge(x.status)}
      <div class="muted" style="font-size:13px;margin:4px 0">${x.qty}개${x.cost ? ` · 산 가격 개당 ${brWon(x.cost)}` : ''}${x.offer ? ` · <b style="color:#b45309">제안 개당 ${brWon(x.offer)} (합계 ${brWon(x.offer * x.qty)})</b>` : ''}${x.amt ? ` · 충전 ${brWon(x.amt)}` : ''}</div>
      ${x.status === '역제안' ? `<button class="btn" onclick="brRevM('${esc(x.id)}')">📣 제안 확인하기</button>` : ''}
      ${x.status === '신청' ? `<button class="btn mini ghost" onclick="brCancelM('${esc(x.id)}')">신청 취소</button>` : ''}
      ${x.status === '제안' ? `<button class="btn" onclick="brOfferM('${esc(x.id)}')">제안 확인하기</button>` : ''}
      ${/수락/.test(x.status) ? `<button class="btn" onclick="brReceiptM('${esc(x.id)}')">🧾 승인번호 입력</button>` : ''}</div>`).join('');
  h += `<h3 style="margin:12px 0 6px">📦 매입요청할 수 있는 재고 (${stale.length}개)</h3>`;
  if (!stale.length) h += `<div class="empty">지금은 ${d.days || 14}일 넘게 출고가 없는 재고가 없어요.<br><span style="font-size:12px">(검수가 끝났고 배송요청이 걸려 있지 않은 재고만 보여요)</span></div>`;
  else h += stale.map((s, i) => `<div class="card">
      <b>${esc(s.product)}${s.option ? ' · ' + esc(s.option) : ''}</b>
      <div class="muted" style="font-size:13px;margin:4px 0">⏳ ${s.days}일째 출고 없음 · 남은 재고 ${s.maxQty}개 · 마지막 ${esc(s.last)}</div>
      ${s.pending ? `<div class="muted">이미 매입요청 진행 중 (${esc(s.pending)})</div>` : `
      <label class="muted" style="font-size:13px">수량</label><input type="number" id="brQ${i}" min="1" max="${s.maxQty}" value="${s.maxQty}" style="width:100%">
      <label class="muted" style="font-size:13px">내가 산 가격(개당, 원)</label><input type="number" id="brC${i}" min="1" value="${s.cost || ''}" placeholder="${s.cost ? '' : '꼭 적어주세요'}" style="width:100%${s.cost ? '' : ';border-color:#e67e22;background:#fff7ec'}">
      ${s.cost ? '' : '<div style="color:#c0392b;font-size:12px">공급가(산 가격)가 기록돼 있지 않아요 — 영수증 보고 개당 가격을 적어주세요.</div>'}
      <button class="btn" style="margin-top:8px" onclick="brApplyM(${i})">💸 매입요청</button>`}</div>`).join('');
  const done = reqs.filter(x => !brOpen(x.status)).slice(0, 10);
  if (done.length) h += `<details class="card"><summary class="muted">지난 매입요청 ${done.length}건</summary>${done.map(x => `<div class="muted" style="font-size:13px;margin:4px 0">${esc(String(x.at).slice(0, 10))} · ${esc(x.product)} ${x.qty}개 · ${esc(x.status)}${x.amt ? ' · ' + brWon(x.amt) : ''}</div>`).join('')}</details>`;
  $('pane').innerHTML = h;
}
window.brApplyM = async function (i) {
  const s = ((BR.data && BR.data.stale) || [])[i]; if (!s) return;
  const q = Math.floor(Number(($('brQ' + i) || {}).value) || 0), c = Math.round(Number(($('brC' + i) || {}).value) || 0);
  if (!(q > 0) || q > s.maxQty) { alert(`수량은 1~${s.maxQty}개로 넣어주세요.`); return; }
  if (!(c > 0)) { alert('내가 산 가격(개당 공급가)을 적어주세요.'); return; }
  if (!confirm(`💸 매입요청\n\n${s.product}${s.option ? ' · ' + s.option : ''}\n${q}개 · 산 가격 개당 ${brWon(c)}\n\n강사가 검토 후 매입가를 제안하면 팝업으로 알려드려요. 신청할까요?`)) return;
  try {
    const d = await dlApi('buyinApply', { product: s.product, option: s.option, qty: q, cost: c });
    if (d && d.ok) { toast('매입요청을 보냈어요 💸'); viewBuyin(); } else alert((d && d.error) || '신청하지 못했어요.');
  } catch (_) { alert('연결 오류로 신청하지 못했어요. 목록에서 확인해주세요.'); viewBuyin(); }
};
window.brCancelM = async function (id) {
  if (!confirm('이 매입요청을 취소할까요?')) return;
  try { const d = await dlApi('buyinCancel', { id }); if (!(d && d.ok)) alert((d && d.error) || '취소하지 못했어요.'); } catch (_) { alert('연결 오류'); }
  viewBuyin();
};
async function checkBuyinsM() {
  if (!session || !BRAIN.deliveryUrl) return;   // 12-05: 매입요청 메뉴를 숨겨도 강사 역제안 팝업은 떠야 함
  let d = null;
  try { d = await dlApi('getBuyins', { lite: true }); } catch (_) { return; }
  if (!d || !d.ok) return;
  BR.reqs = d.reqs || [];
  if (TABCFG.hidden.has('br')) BR.reqs = BR.reqs.filter(x => x.status === '역제안'); BR.data = Object.assign(BR.data && !BR.data.error ? BR.data : {}, { biz: d.biz });
  brNextM();
}
function brNextM() {
  if (!$('sheet').classList.contains('hidden')) { setTimeout(brNextM, 6000); return; }   // 다른 팝업이 떠 있으면 닫힌 뒤
  const rv = BR.reqs.find(x => x.status === '역제안');   // 📣 12-05 강사 역제안
  if (rv) { brRevM(rv.id); return; }
  const o = BR.reqs.find(x => x.status === '제안');
  if (o) { brOfferM(o.id); return; }
  const rc = BR.reqs.find(x => /수락/.test(x.status));
  if (rc && !BR.rcShown) { BR.rcShown = true; brReceiptM(rc.id); }
}
const brFindM = (id) => (BR.reqs || []).concat((BR.data && BR.data.reqs) || []).find(x => x.id === id);
window.brOfferM = function (id) {
  const x = brFindM(id); if (!x) return;
  sheet(`<h3>💸 매입가 제안이 왔어요</h3>
    <div class="msgBox"><b>${esc(x.product)}${x.option ? ' · ' + esc(x.option) : ''}</b><br>수량 ${x.qty}개 · 산 가격 개당 ${brWon(x.cost)}<br>
    강사 제안: 개당 <b style="color:#b45309">${brWon(x.offer)}</b> → 합계 <b>${brWon(x.offer * x.qty)}</b></div>
    <p style="font-size:13.5px;line-height:1.7">· <b>수락</b>하면 재고 ${x.qty}개가 강사 계정으로 옮겨지고 <b>${brWon(x.offer * x.qty)}이 선불잔액에 바로 충전</b>돼요.<br>
    · 수락 후 강사에게 <b>현금영수증(지출증빙)</b>을 발행하고 승인번호를 적어주세요. (다음 화면에서 안내)<br>
    · <b>거절</b>하면 재고는 그대로 남아요.</p>
    <div class="row"><button class="btn" id="brYes" onclick="brAnswerM('${esc(x.id)}',true)">✅ 수락하기</button>
    <button class="btn ghost" id="brNo" onclick="brAnswerM('${esc(x.id)}',false)">거절</button></div>`, true);
};
window.brAnswerM = async function (id, accept) {
  const x = brFindM(id); if (!x) return;
  if (!confirm(accept ? `수락할까요?\n\n${x.product} ${x.qty}개 → 강사 계정으로 이동\n선불잔액 +${brWon(x.offer * x.qty)}` : '이 제안을 거절할까요? (재고는 그대로 남아요)')) return;
  ['brYes', 'brNo'].forEach(k => { const b = $(k); if (b) b.disabled = true; });
  let d = null;
  try { d = await dlApi('buyinAnswer', { id, accept: !!accept }); } catch (_) {}
  if (!(d && d.ok)) { alert((d && d.error) || '연결 오류로 처리하지 못했어요. 잠시 후 다시 해주세요.'); ['brYes', 'brNo'].forEach(k => { const b = $(k); if (b) b.disabled = false; }); return; }
  BR.reqs = BR.reqs.map(y => y.id === id ? Object.assign({}, y, { status: d.status, amt: d.amt || 0 }) : y);
  if (accept) { BR.rcShown = true; toast(`매입 완료! 잔액 +${brWon(d.amt)}`); brReceiptM(id); }
  else { closeSheet(true); setTimeout(brNextM, 300); if (cur === 'br') viewBuyin(); }
};
// ── 📣 역제안(12-05): 강사가 먼저 매입 제안 → 팔게요(구매가) / 거절(사유) ──
window.brRevM = function (id) {
  const x = brFindM(id); if (!x) return;
  sheet(`<h3>📣 강사님이 내 재고 매입을 제안했어요</h3>
    <div class="msgBox"><b>${esc(x.product)}${x.option ? ' · ' + esc(x.option) : ''}</b><br>수량 <b>${x.qty}개</b>
    ${x.note ? `<div style="margin-top:8px;padding:8px;background:#fff;border-radius:6px">💬 ${esc(String(x.note).replace(/^📣\s*/, ''))}</div>` : ''}</div>
    <div id="brRevA">
    <p style="font-size:13.5px;line-height:1.7">· <b>팔게요</b>: 이 상품을 <b>산 가격(개당)</b>을 적어 보내주세요. 강사님이 확인하고 그 가격으로 매입하면 재고가 옮겨지고 <b>잔액에 바로 충전</b>돼요.<br>
    · 강사님이 다른 가격을 제안하면 다시 창이 떠요. 그때 수락/거절하면 돼요.<br>
    · <b>거절</b>: 재고는 그대로 남아요. 사유를 적어주세요.</p>
    <label style="display:block;margin:6px 0 4px"><b>내가 산 가격 (개당, 원)</b></label>
    <input id="brAsk" type="number" min="1" inputmode="numeric" placeholder="예: 12000" value="${x.cost || ''}" style="width:100%;font-size:16px">
    <div class="row"><button class="btn" id="brRevYes" onclick="brRevAnsM('${esc(x.id)}',true)">✅ 팔게요</button>
    <button class="btn ghost" id="brRevNo" onclick="brRevRejM()">거절</button></div></div>
    <div id="brRevR" style="display:none">
    <label style="display:block;margin:6px 0 4px"><b>거절 사유</b></label>
    <textarea id="brRej" rows="3" maxlength="300" placeholder="예: 다음 달 행사 때 팔 예정이에요" style="width:100%;font-size:15px"></textarea>
    <div class="row"><button class="btn" id="brRevNo2" onclick="brRevAnsM('${esc(x.id)}',false)">거절 보내기</button>
    <button class="btn ghost" onclick="brRevBackM()">← 돌아가기</button></div></div>`, true);
};
window.brRevRejM = function () { const a = $('brRevA'), r = $('brRevR'); if (a) a.style.display = 'none'; if (r) r.style.display = ''; };
window.brRevBackM = function () { const a = $('brRevA'), r = $('brRevR'); if (a) a.style.display = ''; if (r) r.style.display = 'none'; };
window.brRevAnsM = async function (id, accept) {
  const x = brFindM(id); if (!x) return;
  const price = Math.round(Number(($('brAsk') || {}).value) || 0), reason = String(($('brRej') || {}).value || '').trim();
  if (accept && !(price > 0)) { alert('이 상품을 산 가격(개당)을 적어주세요.'); return; }
  if (!accept && reason.length < 2) { alert('거절 사유를 적어주세요.'); return; }
  if (!confirm(accept ? `구매가를 보낼까요?\n\n${x.product} ${x.qty}개\n산 가격 개당 ${brWon(price)} (합계 ${brWon(price * x.qty)})\n\n강사님이 이 가격으로 매입하면 잔액에 바로 충전되고, 다른 가격을 제안하면 다시 알려드려요.` : `거절할까요?\n\n사유: ${reason}`)) return;
  ['brRevYes', 'brRevNo', 'brRevNo2'].forEach(k => { const b = $(k); if (b) b.disabled = true; });
  let d = null;
  try { d = await dlApi('buyinRevAnswer', { id, accept: !!accept, price, reason }); } catch (_) {}
  if (!(d && d.ok)) { alert((d && d.error) || '연결 오류로 보내지 못했어요. 잠시 후 다시 해주세요.'); ['brRevYes', 'brRevNo', 'brRevNo2'].forEach(k => { const b = $(k); if (b) b.disabled = false; }); return; }
  BR.reqs = BR.reqs.map(y => y.id === id ? Object.assign({}, y, { status: d.status, ask: accept ? price : y.ask }) : y);
  toast(accept ? '구매가를 보냈어요. 강사님 확인을 기다려 주세요 💸' : '거절했어요. 재고는 그대로 남아요');
  closeSheet(true); setTimeout(brNextM, 300); if (cur === 'br') viewBuyin();
};
function brGuideM(x) {
  const b = (BR.data && BR.data.biz) || {}, amt = x.amt || (x.offer * x.qty);
  const no = b.no ? `<b>${esc(b.no)}</b>${b.name ? ` (${esc(b.name)})` : ''}` : '<b>강사에게 사업자번호를 물어봐 주세요</b>';
  return `<div class="msgBox" style="line-height:1.8;font-size:13.5px"><b>🧾 현금영수증 발행 정보</b><br>
    · 받는 곳(사업자번호): ${no}<br>· 용도: <b>지출증빙(사업자)</b><br>
    · 금액: <b>${brWon(amt)}</b> (합계 그대로 — 과세 상품은 공급가액·부가세 자동 계산)<br>· 거래일자: 수락한 날 / 품목: ${esc(x.product)}</div>
  <details open style="margin:8px 0;font-size:13.5px"><summary><b>📱 휴대폰(손택스 앱)으로 발행</b></summary><ol style="line-height:1.8;margin:6px 0;padding-left:20px">
    <li>'손택스' 앱 → <b>사업자</b>로 로그인</li><li>검색에서 <b>'현금영수증 발급'</b> → [현금영수증 발급]</li>
    <li>용도 <b>지출증빙</b> → 발급수단 <b>사업자등록번호</b>에 위 번호</li><li>금액 <b>${brWon(amt)}</b> · 품목 입력 → 발급</li>
    <li>완료 화면의 <b>승인번호</b>(보통 숫자 9자리)를 아래 칸에 적기</li></ol></details>
  <details style="margin:8px 0;font-size:13.5px"><summary><b>💻 PC 홈택스로 발행</b></summary><ol style="line-height:1.8;margin:6px 0;padding-left:20px">
    <li>hometax.go.kr → 사업자 로그인</li><li>검색창 <b>'현금영수증 발급'</b> → [현금영수증 발급]<br><span class="muted">(메뉴: 계산서·영수증·카드 → 현금영수증 → 현금영수증 발급 — 개편에 따라 이름이 조금 다를 수 있어요)</span></li>
    <li>지출증빙 · 사업자등록번호 · 금액 · 품목 입력 → 발급</li><li>완료 화면의 <b>승인번호</b>를 아래 칸에</li></ol></details>
  <details style="margin:8px 0;font-size:13.5px"><summary><b>🔎 승인번호를 못 적어뒀다면</b></summary><div style="line-height:1.8;margin:6px 0">
    홈택스·손택스 검색 <b>'현금영수증 발급내역'</b>(사업자 매출 조회) → 기간 넣고 조회 → 해당 건의 <b>승인번호</b>.<br>
    <span class="muted">'가맹점이 아니다'라고 나오면 가맹점 가입을 먼저 하거나 강사에게 문의해주세요.</span></div></details>`;
}
window.brReceiptM = function (id) {
  const x = brFindM(id); if (!x) return;
  sheet(`<h3>🧾 현금영수증 승인번호를 적어주세요</h3>
    <div class="msgBox"><b>${esc(x.product)}</b> ${x.qty}개 매입 완료 — 잔액 +${brWon(x.amt || x.offer * x.qty)} 충전됨</div>
    ${brGuideM(x)}
    <label style="display:block;margin:10px 0 4px"><b>현금영수증 승인번호</b></label>
    <input id="brRcpt" inputmode="numeric" placeholder="예: 123456789" style="width:100%;font-size:16px">
    <div class="row"><button class="btn" onclick="brRcptSaveM('${esc(x.id)}',false)">승인번호 저장</button>
    <button class="btn ghost" onclick="closeSheet(true)">나중에</button></div>
    <button class="btn mini ghost" style="margin-top:8px" onclick="brRcptSaveM('${esc(x.id)}',true)">사업자가 아니라 발행할 수 없어요</button>
    <p class="muted" style="font-size:12px">나중에 하려면 홈의 [💸 매입요청]에서 다시 적을 수 있어요.</p>`, true);
};
window.brRcptSaveM = async function (id, nonBiz) {
  const no = String(($('brRcpt') || {}).value || '').replace(/[^0-9]/g, '');
  if (!nonBiz && (no.length < 8 || no.length > 12)) { alert('승인번호(숫자 9자리 정도)를 정확히 적어주세요.'); return; }
  if (nonBiz && !confirm('사업자가 아니라서 현금영수증을 발행할 수 없다고 강사에게 알릴까요?')) return;
  let d = null;
  try { d = await dlApi('buyinReceipt', { id, no, nonBiz: !!nonBiz }); } catch (_) {}
  if (!(d && d.ok)) { alert((d && d.error) || '연결 오류로 저장하지 못했어요.'); return; }
  BR.reqs = BR.reqs.map(y => y.id === id ? Object.assign({}, y, { status: '완료' }) : y);
  toast('저장했어요. 감사합니다 🙏'); closeSheet(true);
  if (cur === 'br') viewBuyin();
};
// ══════════ 🤝 공동구매 (모바일) — PC와 같은 규칙 ══════════
//  신청 즉시 선불잔액 차감 → 신청자에게만 제품 공개(서버가 신청자에게만 내려줌) → 내 재고로 입고.
let GB = { data: null };
async function viewGroupBuy() {
  loading();
  try { const d = await dlApi('getGroupBuys'); GB.data = d && d.ok ? d : { error: (d && d.error) || '' }; }
  catch (_) { GB.data = { error: 'net' }; }
  if (cur === 'gb') renderGroupBuy();
}
function renderGroupBuy() {
  const d = GB.data || {};
  if (d.error) { $('pane').innerHTML = `<div class="empty">${/unknown action/.test(d.error) ? '공동구매 기능이 아직 준비 중이에요.' : '불러오지 못했어요.'}<br><br><button class="btn mini" onclick="viewGroupBuy()">다시 시도</button></div>`; return; }
  const b = Number(d.balance || 0);
  let h = `<div class="card bal ${b < 0 ? 'neg' : ''}"><span>${b < 0 ? '미수금' : '선불 잔액'}</span>
      <span><b>${Math.abs(b).toLocaleString()}원</b><button class="btn mini ghost" style="margin-left:8px" onclick="mBalHist()">내역</button><button class="btn mini" style="margin-left:6px" onclick="openRecharge()">충전</button></span></div>`;
  h += `<div class="card purIntro">🤝 <b>강사가 직접 소싱한 상품을 선착순으로 나눠드려요.</b><br>
    · 신청하면 <b>필요 금액(상품 금액 + 공동구매 수수료)이 잔액에서 바로 차감</b>되고, 그때 제품이 공개돼요.<br>
    · 잔액이 모자라면 신청할 수 없어요. 먼저 충전해주세요.<br>
    · 산 물건은 <b>내 재고로 바로 들어와요</b> (바로 배송요청 가능).<br>
    · 결제 후 취소는 강사에게 문의해주세요.</div>`;
  h += `<div class="card">${bizNoField('gbBiz')}</div>`;
  h += `<button class="btn mini ghost" id="dealPushBtn" style="margin:0 0 10px" onclick="toggleDealPush()">🔔 알림 받기</button>
    <p class="muted" style="font-size:11.5px;margin:-6px 0 10px">켜 두면 새 공동구매가 열릴 때 폰으로 알려드려요 (할인 알림과 같은 스위치).</p>`;
  const items = d.items || [];
  if (!items.length) h += `<div class="empty">지금 진행 중인 공동구매가 없어요.</div>`;
  h += items.map(x => {
    const won = (n) => Math.round(Number(n) || 0).toLocaleString() + '원';
    const sm = x.shipMargin != null ? x.shipMargin : x.unitMargin, col = sm < 0 ? '#c0392b' : '#1f6b3a', colT = x.totalMargin < 0 ? '#c0392b' : '#1f6b3a';
    const row = (a, v, st) => `<div style="display:flex;justify-content:space-between;padding:2px 0;${st || ''}"><span>${a}</span><span>${v}</span></div>`;
    const g = gbQ(x), choose = !x.joined && x.open && g.cap > g.min, q = x.joined ? (Number(x.qty) || x.per) : gbCurQ(x), cc = gbCalc(x, q);
    const rangeTxt = g.min === g.max ? `${g.max}개` : `${g.min}개 ~ ${g.max}개${g.step > 1 ? ` (${g.step}개 단위)` : ''}`;
    const badge = x.joined ? '<span class="purBadge done">✅ 참여 완료</span>' : (x.open ? '<span class="purBadge ing">모집중</span>' : `<span class="purBadge cancel">${esc(x.closedWhy || '마감')}</span>`);
    let c = `<div class="item gbCard ${!x.open && !x.joined ? 'closed' : ''}"><div class="h"><b>${esc(x.category || '카테고리 미정')}</b>${badge}</div>
      <div style="font-size:13px;margin-top:6px">
        ${row('개당 공구가', `<b>${won(x.price)}</b>`)}${row(x.joined ? '내가 산 수량' : '1인 구매 수량', x.joined ? `${q}개` : rangeTxt)}
        ${choose ? `<div class="gbQRow"><b>몇 개 살까요?</b><span class="gbQBox">
          <button type="button" class="gbQBtn" onclick="gbSetQ('${esc(x.id)}',-1)">−</button>
          <input type="number" inputmode="numeric" class="gbQIn" id="gbQIn_${esc(x.id)}" value="${q}" min="${g.min}" max="${g.cap}" step="${g.step}" onchange="gbSetQ('${esc(x.id)}',0,this.value)">
          <button type="button" class="gbQBtn" onclick="gbSetQ('${esc(x.id)}',1)">＋</button>
          <button type="button" class="gbQMax" onclick="gbSetQ('${esc(x.id)}',0,${g.cap})">최대</button></span></div>` : ''}
        ${x.expiry ? row('유통기한', `<b>${esc(x.expiry)}</b>`) : ''}
        ${row('예상 판매가 (개당)', won(x.sell))}
        ${row(`예상 마진 (1건 발송 · ${x.set || 1}개 구성 · 네이버 ${x.npct}%${x.fee > 0 || x.feeRate > 0 ? ` · 공구 수수료 ${gbFeePct(x)}%` : ''}${x.shipFee ? ` · 택배비 ${won(x.shipFee)}` : ''})`, won(sm), `color:${col};border-top:1px solid #eee;margin-top:4px;padding-top:5px`)}
        <div id="gbCalc_${esc(x.id)}">${x.joined ? row('결제한 금액', `<b>${won(x.paid)}</b>`) : gbCalcHtml(x, cc)}</div>
      </div>
      <div class="m" style="margin-top:6px">${g.total > 0 ? `📦 남은 수량 ${g.left}/${g.total}개 · ` : ''}👥 ${x.used}명 신청${x.until ? ` · ⏰ ${esc(x.until)}까지` : ''}</div>`;
    if (x.joined) {
      c += `<div class="gbReveal"><b>🎁 공개된 제품</b>
        ${x.img ? `<img class="gbImg" src="${esc(x.img)}" alt="" onerror="this.remove()">` : ''}
        <div style="font-weight:800;margin-top:4px">${esc(x.name)}${x.option ? ' · ' + esc(x.option) : ''}</div>
        ${x.desc ? `<div class="m" style="margin-top:4px">${nl2br(x.desc).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')}</div>` : ''}
        <div class="m" style="margin-top:6px">결제 ${won(x.paid)} · 내 재고에 ${x.qty}개 입고됨${x.bizNo ? `<br>🧾 현금영수증 ${esc(x.bizNo)}` : ''}</div></div>`;
    } else {
      c += `<div class="gbLock">🔒 어떤 제품인지는 신청한 분께만 공개돼요.</div>`;
      if (x.open) c += `<div class="row" style="margin-top:8px"><button class="btn gbJoin" id="gbJoin_${esc(x.id)}" onclick="gbJoin('${esc(x.id)}')">🤝 ${q}개 선착순 신청 (${won(cc.need)} 차감)</button></div>`;
    }
    return c + `</div>`;
  }).join('');
  $('pane').innerHTML = h;
  try { refreshPushBtn(); } catch (_) {}
}
function gbFeePct(x) { return Math.round((Number(x && x.feeRate) || 0) * 1000) / 10; }
// 12-24 뷰셀: 원하는 수량만큼 사기(PC와 같은 계산). 옛 두뇌면 1인 수량 고정
function gbQ(x) {
  const max = Number(x.maxQ || x.per) || 1, min = Math.min(max, Number(x.minQ || max) || 1), step = Number(x.stepQ || 1) || 1;
  const left = x.leftQ == null ? null : Number(x.leftQ);
  let cap = left == null ? max : Math.min(max, left);
  if (step > 1) cap = Math.floor(cap / step) * step;
  return { min, max, step, cap: Math.max(cap, 0), left, total: Number(x.totalQ || 0) };
}
function gbCalc(x, q) {
  const goods = (Number(x.price) || 0) * q, fee = Math.round(goods * (Number(x.feeRate) || 0)), set = Number(x.set) || 1;
  const unit = x.rawUnitMargin != null ? Number(x.rawUnitMargin) : null, ship = Number(x.shipFee) || 0, ships = Math.ceil(q / set);
  return { q, goods, fee, need: goods + fee, ships, margin: unit == null ? Number(x.totalMargin) || 0 : unit * q - ship * ships };
}
const GBQ = {};
function gbCurQ(x) { const g = gbQ(x); let q = Number(GBQ[x.id]) || g.min; q = Math.max(g.min, Math.min(g.cap || g.min, q)); if (g.step > 1) q = Math.round(q / g.step) * g.step; return q; }
function gbCalcHtml(x, c) {
  const won = (n) => Math.round(Number(n) || 0).toLocaleString() + '원';
  const row = (a, v, st) => `<div style="display:flex;justify-content:space-between;padding:2px 0;${st || ''}"><span>${a}</span><span>${v}</span></div>`;
  return (c.fee > 0 ? row(`상품 금액 (${c.q}개)`, won(c.goods)) + row(`공동구매 수수료 ${gbFeePct(x)}%`, won(c.fee)) : '') + row('필요 금액', `<b>${won(c.need)}</b>`)
    + row(`<b>총 예상 마진 (${c.q}개${c.ships ? ` · ${c.ships}건 발송` : ''})</b>`, `<b>${won(c.margin)}</b>`, `color:${c.margin < 0 ? '#c0392b' : '#1f6b3a'}`);
}
window.gbSetQ = function (id, delta, abs) {
  const x = ((GB.data && GB.data.items) || []).find(i => i.id === id); if (!x) return;
  const g = gbQ(x); let q = abs != null ? Number(abs) : gbCurQ(x) + delta * g.step;
  if (!(q > 0)) q = g.min;
  if (g.step > 1) q = Math.round(q / g.step) * g.step;
  q = Math.max(g.min, Math.min(g.cap || g.min, q));
  GBQ[id] = q;
  const c = gbCalc(x, q);
  const inp = $('gbQIn_' + id); if (inp) inp.value = q;
  const box = $('gbCalc_' + id); if (box) box.innerHTML = gbCalcHtml(x, c);
  const btn = $('gbJoin_' + id); if (btn) btn.textContent = `🤝 ${q}개 선착순 신청 (${c.need.toLocaleString()}원 차감)`;
};
function gbShort(r) {
  const won = (n) => Math.round(Number(n) || 0).toLocaleString() + '원';
  sheet(`<h3>💳 잔액을 먼저 충전해주세요</h3>
    <p>공동구매는 신청할 때 필요 금액이 선불잔액에서 바로 빠져요.</p>
    <div class="msgBox">필요 금액 <b>${won(r.need)}</b><br>쓸 수 있는 잔액 ${won((r.balance || 0) - (r.held || 0))}<br>
    <b style="color:#c0392b">${won(r.short)} 이상 충전</b> 후 신청해주세요.</div>
    <p class="muted" style="font-size:12.5px">선착순이라 충전하는 동안 마감될 수 있어요. 매일 밤 10시에 입금 확인 후 반영돼요.</p>
    <div class="row">${BRAIN.rechargeUrl ? `<button class="btn" onclick="closeSheet(true);openRecharge()">💳 충전하기</button>` : ''}<button class="btn ghost" onclick="closeSheet(true)">돌아가기</button></div>`);
}
window.gbJoin = async function (id) {
  const x = ((GB.data && GB.data.items) || []).find(i => i.id === id); if (!x) return;
  const bizNo = bizNoTake('gbBiz'); if (bizNo === undefined) return;
  const avail = Number((GB.data && GB.data.available) || 0);
  const q = gbCurQ(x), cc = gbCalc(x, q);
  if (cc.need > avail) { gbShort({ need: cc.need, balance: GB.data.balance, held: (GB.data.balance || 0) - avail, short: cc.need - avail }); return; }
  if (!confirm(`🤝 공동구매 신청\n\n${x.category}\n${q}개 × ${x.price.toLocaleString()}원${cc.fee > 0 ? ` + 수수료 ${gbFeePct(x)}% ${cc.fee.toLocaleString()}원` : ''} = ${cc.need.toLocaleString()}원\n\n신청하면 잔액에서 바로 차감되고 제품이 공개돼요.\n결제 후 취소는 강사 문의로만 가능해요.`)) return;
  document.querySelectorAll('.gbJoin').forEach(b => { b.disabled = true; });
  try {
    const d = await dlApi('joinGroupBuy', { id, bizNo, qty: q });
    if (d && d.ok) { toast('신청 완료! 제품이 공개됐어요 🎁'); viewGroupBuy(); }
    else if (d && d.blocked === '잔액부족') { gbShort(d); renderGroupBuy(); }
    else { alert((d && d.error) || '신청하지 못했어요.'); viewGroupBuy(); }
  } catch (_) { alert('연결 오류로 신청하지 못했어요. 목록에서 다시 확인해주세요.'); viewGroupBuy(); }
};

// 💬 물류담당자 문의 (모바일) — PC '물류 문의'와 같은 두뇌(sendInquiry/getInquiries). 10-08 민원: 모바일에 문의 창이 없었다.
let INQ = { sending: false, draft: '' };
window.mpInquiry = async function () {
  sheet(`<h3>💬 물류담당자 문의</h3><div class="muted" style="font-size:13px">불러오는 중…</div>`);
  let list = [];
  try { const d = await dlApi('getInquiries'); if (d && d.ok) list = d.items || []; } catch (_) {}
  const thread = list.length ? list.slice().reverse().map(q => {
    const done = String(q.reply || '').trim();
    return `<div class="item"><div class="m" style="color:#333"><b>Q.</b> ${nl2br(q.message || '')}${mMsgImgs({ images: q.qImages })}</div>
      <div class="m">${esc(fmtDT(q.when || q.at))} · ${done ? '✅ 답변완료' : '⏳ 답변 대기'}</div>
      ${done ? `<div class="msgBox" style="margin-top:6px"><b>답변</b><br>${nl2br(q.reply)}${mMsgImgs(q)}</div>` : ''}
      ${q.canCancel ? `<div class="row" style="margin-top:8px"><button class="btn mini ghost" onclick="mpInqCancel(${Number(q.row) || 0}, '${esc(q.at)}')">문의 취소</button></div>` : ''}</div>`;
  }).join('') : `<div class="empty">아직 남긴 문의가 없어요.</div>`;
  sheet(`<h3>💬 물류담당자 문의</h3>
    <p class="muted" style="font-size:12.5px;margin:4px 0 10px">배송·재고 관련 문의를 남기면 물류담당자가 확인 후 답변드려요.<br>(오전 11시 이전 문의는 당일 오전 / 오후에는 2~3시간 이내 답변)</p>
    <textarea id="mpInqMsg" rows="3" style="width:100%;box-sizing:border-box" placeholder="예) 김수지님 배송요청 취소 부탁드려요">${esc(INQ.draft)}</textarea>
    <div style="display:flex;align-items:center;gap:8px;margin-top:6px"><label class="btn mini ghost" style="cursor:pointer">📷 사진 첨부<input type="file" accept="image/*" multiple style="display:none" onchange="mpInqAddImgs(this)"></label>
      <span class="muted" style="font-size:12px">최대 5장</span></div>
    <div id="mpInqImgs" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"></div>
    <div class="row" style="margin:8px 0 12px"><button class="btn" id="mpInqBtn" onclick="mpInquirySend()">문의 남기기</button><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>
    <div style="max-height:45vh;overflow:auto">${thread}</div>`);
  mpInqDraw();
};
// 📷 12-06: 문의에 사진 첨부(최대 5장)
function mpInqDraw() {
  const w = $('mpInqImgs'); if (!w) return;
  w.innerHTML = (INQ.imgs || []).map((d, i) => `<div style="position:relative"><img src="${d}" style="width:64px;height:64px;object-fit:cover;border-radius:6px;border:1px solid #ddd">
    <button onclick="mpInqDelImg(${i})" style="position:absolute;top:-6px;right:-6px;padding:0 6px;border-radius:50%;font-size:11px;line-height:18px;border:1px solid #ccc;background:#fff">✕</button></div>`).join('');
}
window.mpInqAddImgs = async function (inp) {
  const fs = [...((inp && inp.files) || [])]; if (inp) inp.value = '';
  INQ.imgs = INQ.imgs || [];
  const el = $('mpInqMsg'); if (el) INQ.draft = el.value;
  for (const f of fs) { if (INQ.imgs.length >= 5) { alert('사진은 5장까지 넣을 수 있어요.'); break; } const d = await sgmShrink(f); if (d) INQ.imgs.push(d); }
  mpInqDraw();
};
window.mpInqDelImg = function (i) { INQ.imgs.splice(i, 1); mpInqDraw(); };
window.mpInqCancel = async function (row, at) {   // 답변 전 문의 본인 취소 (10-12)
  if (!confirm('이 문의를 취소할까요?\n(답변이 달리기 전에만 취소할 수 있어요)')) return;
  try {
    const d = await dlApi('cancelInquiry', { row, at });
    if (d && d.ok) { toast('문의를 취소했어요'); mpInquiry(); }
    else alert((d && d.error) || '취소하지 못했어요.');
  } catch (_) { alert('연결 오류로 취소하지 못했어요.'); }
};
window.mpInquirySend = async function () {
  if (INQ.sending) return;
  const el = $('mpInqMsg'); const msg = String((el && el.value) || '').trim();
  if (!msg && !(INQ.imgs || []).length) { alert('문의 내용을 입력해주세요.'); return; }
  INQ.sending = true; INQ.draft = msg;
  const b = $('mpInqBtn'); if (b) { b.disabled = true; b.textContent = '보내는 중…'; }
  try {
    const d = await dlApi('sendInquiry', { message: msg, photos: INQ.imgs || [] });
    if (d && d.ok) { INQ.draft = ''; INQ.imgs = []; toast('문의를 남겼어요. 답변이 오면 알려드려요'); INQ.sending = false; mpInquiry(); return; }
    alert((d && d.error) || '보내지 못했어요. 잠시 후 다시 시도해주세요.');
  } catch (_) { alert('연결 오류로 보내지 못했어요.'); }
  INQ.sending = false; if (b) { b.disabled = false; b.textContent = '문의 남기기'; }
};

// ══════════ 💡 건의사항 게시판 (모바일) — PC와 같은 두뇌·규칙 ══════════
const sgApi = (a, e) => call(BRAIN.suggestUrl || BRAIN.apiUrl, a, e);   // 10-22: 메인 두뇌가 처리
let SGM = { items: [], cats: [], cat: 'all', sort: 'new', mine: false, post: null, imgs: [] };
async function viewSuggest() {
  if (!(BRAIN.suggestUrl || BRAIN.apiUrl)) { $('pane').innerHTML = `<div class="empty">건의사항 기능이 아직 준비 중이에요.</div>`; return; }
  loading();
  try { const d = await sgApi('sgList'); if (d && d.ok) { SGM.items = d.items || []; SGM.cats = d.cats || []; }
    else if (d && /unknown action/.test(d.error || '')) { if (cur === 'sg') $('pane').innerHTML = `<div class="empty">건의사항 기능이 곧 열려요. 조금만 기다려주세요!</div>`; return; }
    else throw 0; }
  catch (_) { if (cur === 'sg') $('pane').innerHTML = `<div class="empty">불러오지 못했어요.<br><br><button class="btn mini" onclick="viewSuggest()">다시 시도</button></div>`; return; }
  if (cur === 'sg') renderSuggestM();
}
window.sgmSet = (k, v) => { SGM[k] = v; renderSuggestM(); };
function sgmBadge(st) {
  const s = String(st || '접수');
  const cls = s === '반영완료' ? 'done' : (s === '보류' ? 'cancel' : (s === '개발중' || s === '검토중' ? 'ing' : 'wait'));
  return `<span class="purBadge ${cls}">${esc(s)}</span>`;
}
function renderSuggestM() {
  let list = SGM.items.slice();
  if (SGM.cat !== 'all') list = list.filter(x => x.cat === SGM.cat);
  if (SGM.mine) list = list.filter(x => x.mine);
  if (SGM.sort === 'like') list.sort((a, b) => (b.likes - a.likes) || (b.at > a.at ? 1 : -1));
  const chip = (k, v, l) => `<button class="btn mini ${SGM[k] === v ? '' : 'ghost'}" onclick="sgmSet('${k}', ${typeof v === 'string' ? `'${v}'` : v})">${l}</button>`;
  let h = `<div class="sec">💡 프로그램 건의사항</div>
    <div class="card muted" style="font-size:12.5px;line-height:1.7">바라는 점을 남겨주세요. 다른 분 건의에 👍 공감·댓글을 달 수 있어요. 공감 많은 건의부터 우선 검토해요.</div>
    <button class="btn" style="width:100%;margin-bottom:10px" onclick="sgmWrite()">✏️ 건의하기</button>
    <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:6px">${chip('cat', 'all', '전체')}${SGM.cats.map(c => chip('cat', c, esc(c))).join('')}</div>
    <div class="row" style="gap:6px;margin-bottom:10px">${chip('sort', 'new', '🕒 최신')}${chip('sort', 'like', '👍 공감순')}${chip('mine', !SGM.mine, SGM.mine ? '✅ 내 글만' : '내 글만')}</div>`;
  h += list.length ? list.map(x => `<div class="item" onclick="sgmOpen('${esc(x.id)}')">
      <div class="h"><span class="t">${esc(x.title)}</span>${sgmBadge(x.status)}</div>
      <div class="m">${esc(x.preview || '')}</div>
      <div class="m">${esc(x.cat)} · ${esc(x.nick)}${x.mine ? ' (나)' : ''} · ${esc(fmtDT(x.at))} · ${x.liked ? '💙' : '👍'} ${x.likes} · 💬 ${x.cmts}${x.reply ? ' · <b>강사 답변</b>' : ''}</div></div>`).join('')
    : `<div class="empty">아직 건의가 없어요. 첫 건의를 남겨주세요!</div>`;
  $('pane').innerHTML = h;
}
window.sgmOpen = async function (id) {
  sheet(`<h3>💡 건의</h3><div class="muted" style="font-size:13px">불러오는 중…</div>`);
  try { const d = await sgApi('sgGet', { id }); if (!d || !d.ok) { sheet(`<h3>💡 건의</h3><div class="empty">${esc((d && d.error) || '불러오지 못했어요.')}</div>`); return; } SGM.post = d.post; }
  catch (_) { sheet(`<h3>💡 건의</h3><div class="empty">연결 오류</div>`); return; }
  sgmRenderPost();
};
function sgmRenderPost() {
  const p = SGM.post; if (!p) return;
  const imgs = (p.images || []).length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">` + p.images.map(u => `<a href="${esc(String(u).replace(/&sz=w\d+/, '&sz=w3000'))}" target="_blank" rel="noopener"><img src="${esc(u)}" style="max-width:100%;max-height:220px;border-radius:8px" onerror="this.style.display='none'"></a>`).join('') + `</div>` : '';
  sheet(`<h3>${esc(p.title)}</h3>
    <div class="m" style="font-size:12.5px;color:#888">${sgmBadge(p.status)} ${esc(p.cat)} · ${esc(p.nick)}${p.mine ? ' (나)' : ''} · ${esc(fmtDT(p.at))}</div>
    <div style="margin:10px 0;line-height:1.7;font-size:14px">${nl2br(p.body || '')}</div>${imgs}
    ${p.reply ? `<div class="msgBox" style="margin-top:10px"><b>👩‍🏫 강사 답변</b><br>${nl2br(p.reply)}</div>` : ''}
    <div class="row" style="gap:8px;margin:10px 0"><button class="btn mini ${p.liked ? '' : 'ghost'}" onclick="sgmLike('${esc(p.id)}')">${p.liked ? '💙 공감함' : '👍 공감'} ${p.likes}</button>
      ${p.mine ? `<button class="btn mini ghost" onclick="sgmDel('${esc(p.id)}','')">🗑 삭제</button>` : ''}</div>
    <b style="font-size:13px">💬 댓글 ${(p.comments || []).length}</b>
    <div style="max-height:30vh;overflow:auto;margin:6px 0">${(p.comments || []).map(c => `<div class="item" style="${c.staff ? 'background:#fff7e6' : ''}"><div class="m" style="color:#333"><b>${esc(c.nick)}${c.mine ? ' (나)' : ''}</b> · ${esc(fmtDT(c.at))}${c.mine ? ` · <a href="#" onclick="sgmDel('${esc(p.id)}','${esc(c.id)}');return false">삭제</a>` : ''}<br>${nl2br(c.body)}</div></div>`).join('') || '<div class="m">첫 댓글을 남겨보세요.</div>'}</div>
    <textarea id="sgmCmt" rows="2" style="width:100%;box-sizing:border-box" placeholder="댓글을 입력하세요"></textarea>
    <div class="row" style="margin-top:8px"><button class="btn" id="sgmCmtBtn" onclick="sgmComment('${esc(p.id)}')">댓글 달기</button><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`);
}
window.sgmLike = async function (id) {
  try { const d = await sgApi('sgLike', { id }); if (d && d.ok && SGM.post) { SGM.post.liked = d.liked; SGM.post.likes = d.likes; sgmRenderPost(); const it = SGM.items.find(x => x.id === id); if (it) { it.liked = d.liked; it.likes = d.likes; } } else alert((d && d.error) || '실패했어요.'); }
  catch (_) { alert('연결 오류'); }
};
window.sgmComment = async function (id) {
  const t = String(($('sgmCmt') || {}).value || '').trim(); if (!t) { alert('댓글 내용을 입력해주세요.'); return; }
  const b = $('sgmCmtBtn'); if (b) { b.disabled = true; b.textContent = '올리는 중…'; }
  try { const d = await sgApi('sgComment', { id, body: t }); if (d && d.ok) { sgmOpen(id); viewSuggestQuiet(); } else { alert((d && d.error) || '실패했어요.'); if (b) { b.disabled = false; b.textContent = '댓글 달기'; } } }
  catch (_) { alert('연결 오류'); if (b) { b.disabled = false; b.textContent = '댓글 달기'; } }
};
window.sgmDel = async function (id, cid) {
  if (!confirm(cid ? '이 댓글을 삭제할까요?' : '이 건의를 삭제할까요?')) return;
  try { const d = await sgApi('sgDelete', { id, cid }); if (d && d.ok) { toast('삭제했어요'); if (cid) sgmOpen(id); else { closeSheet(true); viewSuggest(); } } else alert((d && d.error) || '삭제하지 못했어요.'); }
  catch (_) { alert('연결 오류'); }
};
async function viewSuggestQuiet() { try { const d = await sgApi('sgList'); if (d && d.ok) { SGM.items = d.items || []; if (cur === 'sg') renderSuggestM(); } } catch (_) {} }
function sgmShrink(file) {
  return new Promise((ok) => { const r = new FileReader(); r.onload = () => { const im = new Image(); im.onload = () => {
    const M = 1600, s = Math.min(1, M / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.85)); };
    im.onerror = () => ok(''); im.src = r.result; }; r.onerror = () => ok(''); r.readAsDataURL(file); });
}
window.sgmWrite = function () {
  SGM.imgs = [];
  sheet(`<h3>✏️ 건의하기</h3>
    <label class="lbl">카테고리</label><select id="sgmCat" style="width:100%">${SGM.cats.map(c => `<option>${esc(c)}</option>`).join('')}</select>
    <label class="lbl">제목</label><input id="sgmTitle" type="text" maxlength="80" placeholder="예: 배송요청 목록에 날짜 검색이 있으면 좋겠어요">
    <label class="lbl">내용</label><textarea id="sgmBody" rows="5" style="width:100%;box-sizing:border-box" placeholder="어떤 점이 불편했는지, 어떻게 바뀌면 좋을지 적어주세요."></textarea>
    <label class="lbl">사진 (선택 · 최대 3장)</label><input id="sgmFiles" type="file" accept="image/*" multiple onchange="sgmPick(this)">
    <div id="sgmPrev" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"></div>
    <p class="muted" style="font-size:12px">다른 수강생에게는 닉네임 첫 글자만 보여요.</p>
    <div class="row"><button class="btn" id="sgmSend" onclick="sgmSubmit()">건의 올리기</button><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`, true);
};
window.sgmPick = async function (inp) {
  const files = Array.from(inp.files || []).slice(0, 3);
  if ((inp.files || []).length > 3) alert('사진은 최대 3장까지예요. 앞의 3장만 올릴게요.');
  SGM.imgs = (await Promise.all(files.map(sgmShrink))).filter(x => x);
  const pv = $('sgmPrev'); if (pv) pv.innerHTML = SGM.imgs.map(u => `<img src="${u}" style="height:70px;border-radius:6px">`).join('');
};
window.sgmSubmit = async function () {
  const title = String(($('sgmTitle') || {}).value || '').trim(), body = String(($('sgmBody') || {}).value || '').trim(), cat = ($('sgmCat') || {}).value || '';
  if (!title) { alert('제목을 적어주세요.'); return; }
  if (!body) { alert('내용을 적어주세요.'); return; }
  const b = $('sgmSend'); if (b) { b.disabled = true; b.textContent = '올리는 중…'; }
  try { const d = await sgApi('sgCreate', { title, body, cat, images: SGM.imgs }); if (d && d.ok) { toast('건의를 올렸어요. 고마워요! 💡'); closeSheet(true); viewSuggest(); } else { alert((d && d.error) || '올리지 못했어요.'); if (b) { b.disabled = false; b.textContent = '건의 올리기'; } } }
  catch (_) { alert('연결 오류로 올리지 못했어요. 목록에서 올라갔는지 확인해주세요.'); if (b) { b.disabled = false; b.textContent = '건의 올리기'; } }
};

// ══════════ 🧮 사입 계산기 (모바일, 12-05) — PC와 같은 계산 ══════════
function bcCore(p, v) {
  const fee = Math.round(p * v.fee / 100), cost = v.cost * v.sellQty, profit = p - cost - v.ship - v.pack - fee;
  const orders = v.sellQty > 0 ? Math.floor(v.qty / v.sellQty) : 0;
  return { p, profit, rate: p > 0 ? profit / p * 100 : 0, total: orders * profit };
}
function bcSafeCost(p, v) { const x = (p * (1 - v.fee / 100 - v.target / 100) - v.ship - v.pack) / v.sellQty; return x > 0 ? Math.floor(x / 10) * 10 : 0; }
function bcBreakEven(v) { const den = 1 - v.fee / 100; return den > 0 ? Math.ceil((v.cost * v.sellQty + v.ship + v.pack) / den / 10) * 10 : 0; }
function bcScenarios(it, manual) {
  const out = [];
  if (it && it.stats) {
    const st = it.stats, h = it.hist || [], min6 = h.length ? Math.min(...h.map(x => x[1])) : 0;
    out.push(['지금 최저가', st.cur], ['3개월 평균', st.avg3], ['3개월 최저', st.min3]);
    if (min6 && min6 < st.min3) out.push(['6개월 최저', min6]);
  }
  if (manual > 0) out.unshift(['내가 팔 가격', manual]);
  return out.filter(x => x[1] > 0);
}
function bcVerdict(it, v, manual) {
  if (!(v.cost > 0)) return { c: 'mid', t: '매입 단가를 넣어 주세요.' };
  if (!bcScenarios(it, manual).length) return { c: 'mid', t: '상품을 고르거나 팔 가격을 넣어 주세요.' };
  const st = it && it.stats;
  if (!st) { const r = bcCore(manual, v); return r.profit <= 0 ? { c: 'bad', t: '❌ 이 가격이면 손해예요.' } : r.rate >= v.target ? { c: 'good', t: '👍 목표 마진이 남아요.' } : { c: 'warn', t: '⚠ 남긴 하지만 목표 마진보다 적어요.' }; }
  const lo = bcCore(st.min3, v), av = bcCore(st.avg3, v), now = bcCore(st.cur, v);
  if (lo.rate >= v.target) return { c: 'good', t: '👍 사도 좋아요 — 3개월 최저가까지 떨어져도 목표 마진이 남아요.' };
  if (av.rate >= v.target && lo.profit > 0) return { c: 'ok', t: '🙂 평소 가격이면 충분히 남아요. 최저가까지 떨어지면 마진이 얇아져요.' };
  if (now.profit > 0) return { c: 'warn', t: '😥 지금 가격에서만 남아요 — 최근 3개월 중 더 싸진 적이 있어 위험해요.' };
  return { c: 'bad', t: '❌ 지금 가격으로도 손해예요. 더 싸게 살 곳을 찾아보세요.' };
}
let BCM = { items: [], sel: -1 };
function bcmPrefs() {
  const p = { ship: 3000, fee: 6.7, pack: 0, target: 10, sellQty: 1, qty: 10 };
  try { const m = mgPrefs(); if (m.ship != null) p.ship = Number(m.ship) || 0; if (m.feeRate != null) p.fee = Number(m.feeRate) || 0; } catch (_) {}
  try { Object.assign(p, JSON.parse(localStorage.getItem('bcPrefs') || 'null') || {}); } catch (_) {}
  return p;
}
function bcmRead() {
  const n = (id, d) => { const el = $(id); if (!el || el.value === '') return d; const x = Number(String(el.value).replace(/[^0-9.]/g, '')); return isNaN(x) ? d : x; };
  const v = { cost: n('bcCost', 0), qty: Math.max(1, n('bcQty', 1)), sellQty: Math.max(1, n('bcSellQty', 1)), ship: n('bcShip', 0), pack: n('bcPack', 0), fee: n('bcFee', 0), target: n('bcTarget', 0) };
  try { localStorage.setItem('bcPrefs', JSON.stringify({ ship: v.ship, fee: v.fee, pack: v.pack, target: v.target, sellQty: v.sellQty, qty: v.qty })); } catch (_) {}
  return v;
}
window.bcmRun = function () {
  const el = $('bcResult'); if (!el) return;
  const v = bcmRead(), it = BCM.items[BCM.sel], manual = Number(String(($('bcPrice') || {}).value || '').replace(/[^0-9]/g, '')) || 0;
  const vd = bcVerdict(it, v, manual), sc = bcScenarios(it, manual);
  let h = `<div class="bcVerdict ${vd.c}">${vd.t}</div>`;
  if (v.cost > 0 && sc.length) {
    h += sc.map(([t, p]) => { const r = bcCore(p, v), c = r.profit <= 0 ? 'bad' : (r.rate >= v.target ? 'good' : 'warn');
      return `<div class="bcRow"><div><b>${t}</b><span>${ptmWon(p)}에 팔면</span></div><div class="${c}"><b>${ptmWon(r.profit)}</b><span>${r.rate.toFixed(1)}% · ${v.qty}개 ${ptmWon(r.total)}</span></div></div>`; }).join('');
    const base = it && it.stats ? it.stats.min3 : manual, safe = bcSafeCost(base, v);
    h += `<div class="bcFact"><span>🛡️ 안전 매입가 (1개)</span><b>${safe ? ptmWon(safe) : '-'}</b><small>${it && it.stats ? '3개월 최저가' : '팔 가격'}로 팔아도 마진 ${v.target}% 남는 최대 매입가${safe && v.cost > safe ? ` · <em class="bad">지금 ${ptmWon(v.cost - safe)} 비싸요</em>` : ''}</small></div>
      <div class="bcFact"><span>📉 손익분기 판매가</span><b>${ptmWon(bcBreakEven(v))}</b><small>이 값 아래로 팔면 손해</small></div>
      <div class="bcFact"><span>💰 총 매입금액</span><b>${ptmWon(v.cost * v.qty)}</b><small>${v.qty}개 × ${ptmWon(v.cost)}</small></div>`;
  }
  el.innerHTML = h;
};
window.bcmPick = function (i) {
  BCM.sel = Number(i);
  const it = BCM.items[BCM.sel], box = $('bcInfo');
  if (box) box.innerHTML = it && it.stats ? `<div class="bcInfo">지금 <b>${ptmWon(it.stats.cur)}</b> · 3개월 평균 <b>${ptmWon(it.stats.avg3)}</b><br>3개월 최저 <b>${ptmWon(it.stats.min3)}</b> · 최고 <b>${ptmWon(it.stats.max3)}</b></div>${ptmChart(it.hist, 90, 0)}`
    : (it ? '<div class="muted" style="font-size:12.5px;margin-top:6px">⏳ 가격 기록을 아직 가져오는 중이에요. 팔 가격을 직접 넣어 보세요.</div>' : '');
  bcmRun();
};
async function viewBuyCalc() {
  const p = bcmPrefs();
  const draw = () => {
    $('pane').innerHTML = `<div class="sec">🧮 사입 계산기</div>
    <div class="card">
      <p class="muted" style="margin:0 0 8px;font-size:12.5px">사 오기 전에 <b>최근 가격이 떨어져도 남는지</b> 계산해요. <b>📈 가격추이</b>에 등록한 상품을 고르면 6개월 최저가 기록으로 계산해요.</p>
      <label class="lbl">상품 (가격추이 등록 상품)</label>
      <select id="bcItem" onchange="bcmPick(this.value)"><option value="-1">— 직접 입력 —</option>${BCM.items.map((it, i) => `<option value="${i}">${esc(it.label)}${it.stats ? ' · ' + ptmWon(it.stats.cur) : ' · (기록 가져오는 중)'}</option>`).join('')}</select>
      <div class="muted" style="font-size:12px;margin-top:4px">목록에 없으면 <a href="#" onclick="go('pt');return false">📈 가격추이</a>에서 카탈로그 링크를 등록하세요.</div>
      <div id="bcInfo"></div>
    </div>
    <div class="card">
      <label class="lbl">팔 가격 (선택, 원)</label><input id="bcPrice" type="text" inputmode="numeric" placeholder="비우면 카탈로그 가격으로" oninput="bcmRun()">
      <label class="lbl">매입 단가 — 1개 (원)</label><input id="bcCost" type="text" inputmode="numeric" placeholder="사 오는 배송비까지 나눠 넣기" oninput="bcmRun()">
      <label class="lbl">사 올 수량 (개)</label><input id="bcQty" type="text" inputmode="numeric" value="${p.qty}" oninput="bcmRun()">
      <label class="lbl">한 주문에 보내는 개수</label><input id="bcSellQty" type="text" inputmode="numeric" value="${p.sellQty}" oninput="bcmRun()">
      <label class="lbl">택배비 (원)</label><input id="bcShip" type="text" inputmode="numeric" value="${p.ship}" oninput="bcmRun()">
      <label class="lbl">포장·기타 (원)</label><input id="bcPack" type="text" inputmode="numeric" value="${p.pack}" oninput="bcmRun()">
      <label class="lbl">수수료 (%)</label><input id="bcFee" type="text" inputmode="decimal" value="${p.fee}" oninput="bcmRun()">
      <label class="lbl">목표 마진 (%)</label><input id="bcTarget" type="text" inputmode="decimal" value="${p.target}" oninput="bcmRun()">
    </div>
    <div id="bcResult"></div>
    <div class="card muted" style="font-size:11.5px;line-height:1.8">· 수수료는 결제수수료 + 매출연동수수료 합계예요(스마트스토어 보통 6.7%).<br>· 카탈로그 가격은 네이버 가격비교 하루 최저가예요.</div>`;
    bcmRun();
  };
  BCM.sel = -1; draw();
  try {
    const d = await api('ptList');
    if (d && d.ok && cur === 'bc') {
      BCM.items = d.items || [];
      const keep = { c: ($('bcCost') || {}).value, pr: ($('bcPrice') || {}).value };
      draw(); if ($('bcCost')) $('bcCost').value = keep.c || ''; if ($('bcPrice')) $('bcPrice').value = keep.pr || ''; bcmRun();
    }
  } catch (_) {}
}

// ══════════ 📈 가격추이 (모바일) — PC와 같은 메인 두뇌 pt* ══════════
let PTM = { items: [], max: 20, days: {} };
const ptmWon = (n) => (Number(n) || 0).toLocaleString() + '원';
const ptmDate = (d) => { const s = String(d || ''); return s.length === 8 ? (Number(s.slice(4, 6)) + '.' + Number(s.slice(6, 8)) + '.') : s; };
function ptmVerdict(st) {
  if (!st) return null;
  if (st.max3 === st.min3) return { c: '#4a5260', b: '#f1f3f6', t: '3개월간 변동 없음' };
  if (st.cur <= st.min3) return { c: '#1e7d3c', b: '#e6f6ec', t: '🔥 3개월 최저가' };
  const pos = (st.cur - st.min3) / (st.max3 - st.min3);
  if (pos <= 0.25) return { c: '#1e7d3c', b: '#e6f6ec', t: '👍 싼 편' };
  if (pos >= 0.75) return { c: '#b3261e', b: '#fdecea', t: '😥 비싼 편' };
  return { c: '#4a5260', b: '#f1f3f6', t: '보통' };
}
function ptmChart(hist, days, target) {
  const h = (hist || []).slice(-days); if (h.length < 2) return '<div class="muted" style="font-size:12.5px;margin-top:6px">그래프를 그릴 기록이 아직 없어요.</div>';
  const W = 340, H = 130, L = 52, R = 6, T = 10, B = 18;
  const vals = h.map(x => x[1]).concat(target > 0 ? [target] : []);
  let mn = Math.min(...vals), mx = Math.max(...vals); if (mx === mn) { mx += 1; mn -= 1; }
  const pad = (mx - mn) * 0.12; mn -= pad; mx += pad;
  const X = i => L + (W - L - R) * (i / (h.length - 1)), Y = v => T + (H - T - B) * (1 - (v - mn) / (mx - mn));
  const pts = h.map((x, i) => X(i).toFixed(1) + ',' + Y(x[1]).toFixed(1)).join(' ');
  const lo = Math.min(...h.map(x => x[1])), hi = Math.max(...h.map(x => x[1])), loI = h.findIndex(x => x[1] === lo), last = h[h.length - 1];
  const tgt = target > 0 ? `<line x1="${L}" x2="${W - R}" y1="${Y(target).toFixed(1)}" y2="${Y(target).toFixed(1)}" stroke="#e8630a" stroke-dasharray="5 4"/><text x="${W - R}" y="${(Y(target) - 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#e8630a" font-weight="700">목표 ${ptmWon(target)}</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;margin-top:6px">
    <line x1="${L}" x2="${W - R}" y1="${Y(hi).toFixed(1)}" y2="${Y(hi).toFixed(1)}" stroke="#e6e9ee" stroke-dasharray="3 3"/><line x1="${L}" x2="${W - R}" y1="${Y(lo).toFixed(1)}" y2="${Y(lo).toFixed(1)}" stroke="#e6e9ee" stroke-dasharray="3 3"/>
    <text x="${L - 4}" y="${(Y(hi) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#8a8fa0">${ptmWon(hi)}</text><text x="${L - 4}" y="${(Y(lo) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#8a8fa0">${ptmWon(lo)}</text>
    ${tgt}<polyline points="${L},${H - B} ${pts} ${W - R},${H - B}" fill="rgba(107,78,168,.08)" stroke="none"/><polyline points="${pts}" fill="none" stroke="#6b4ea8" stroke-width="2"/>
    <circle cx="${X(loI).toFixed(1)}" cy="${Y(lo).toFixed(1)}" r="3" fill="#1e7d3c"/><circle cx="${X(h.length - 1).toFixed(1)}" cy="${Y(last[1]).toFixed(1)}" r="3.5" fill="#6b4ea8"/>
    <text x="${L}" y="${H - 4}" font-size="9" fill="#8a8fa0">${ptmDate(h[0][0])}</text><text x="${W - R}" y="${H - 4}" text-anchor="end" font-size="9" fill="#8a8fa0">${ptmDate(last[0])}</text>
  </svg>`;
}
async function viewPriceTrend() {
  loading();
  try { const d = await api('ptList'); if (d && d.ok) { PTM.items = d.items || []; PTM.max = d.max || 20; } else throw new Error((d && d.error) || ''); }
  catch (e) { if (cur === 'pt') $('pane').innerHTML = `<div class="empty">불러오지 못했어요.<br>${esc(e.message || '')}<br><br><button class="btn mini" onclick="viewPriceTrend()">다시 시도</button></div>`; return; }
  ptmMarkSeen();
  if (cur === 'pt') renderPriceTrendM();
}
function renderPriceTrendM() {
  let h = `<div class="sec">📈 가격추이</div>
    <div class="card muted" style="font-size:12.5px;line-height:1.7">네이버 가격비교 <b>카탈로그 링크</b>를 등록하면 최근 6개월 최저가 흐름을 보여드려요. 목표가를 정하면 그 아래로 떨어질 때 알려드려요. (최대 ${PTM.max}개)</div>
    <div class="card">
      <label class="lbl">카탈로그 링크</label><input id="ptmUrl" type="text" placeholder="https://search.shopping.naver.com/catalog/…">
      <label class="lbl">상품 이름 (알아보기 쉽게)</label><input id="ptmLabel" type="text" placeholder="예) 냉감 데오시트 15매 4개">
      <label class="lbl">목표가 (선택)</label><input id="ptmTarget" type="number" inputmode="numeric" placeholder="예) 10000">
      <button class="btn" id="ptmAddBtn" style="width:100%;margin-top:10px" onclick="ptmAdd()">➕ 등록</button>
      <p class="muted" style="font-size:12px;margin:8px 0 0">네이버 쇼핑에서 '가격비교' 상품을 열고 주소(…/catalog/숫자)를 복사해 붙여넣으세요.</p>
      <button class="btn mini ghost" id="dealPushBtn" style="margin-top:8px" onclick="toggleDealPush()">🔔 알림 받기</button>
      <p class="muted" style="font-size:11.5px;margin:4px 0 0">폰 알림은 '할인 알림'과 같은 스위치예요.</p>
    </div>`;
  h += PTM.items.length ? PTM.items.map((it, i) => {
    const st = it.stats, v = ptmVerdict(st), days = PTM.days[it.id] || 90;
    const top = `<div class="h"><span class="t">${esc(it.label)}</span><span><button class="btn mini ghost" onclick="ptmOpen(${i})">🔗</button> <button class="btn mini ghost" onclick="ptmDel(${i})">삭제</button></span></div>
      ${it.name ? `<div class="m" style="font-size:11.5px">${esc(it.name)}</div>` : ''}`;
    if (!st) return `<div class="item">${top}<div class="m" style="margin-top:6px">${it.err ? '⚠ ' + esc(it.err) : '⏳ 가격 기록을 가져오는 중이에요. 보통 30분 안에, 늦어도 다음 날 아침에 보여요.'}</div></div>`;
    return `<div class="item">${top}
      <div style="display:flex;align-items:center;gap:8px;margin:6px 0 2px;flex-wrap:wrap"><b style="font-size:20px">${ptmWon(st.cur)}</b><span style="font-size:11.5px;font-weight:700;border-radius:999px;padding:2px 9px;color:${v.c};background:${v.b}">${v.t}</span></div>
      <div class="m">3개월 최저 <b>${ptmWon(st.min3)}</b> · 평균 ${ptmWon(st.avg3)} · 최고 ${ptmWon(st.max3)}</div>
      <div class="row" style="gap:4px;margin-top:6px">${[[14, '2주'], [30, '1개월'], [90, '3개월'], [180, '6개월']].map(([d, t]) => `<button class="btn mini ${days === d ? '' : 'ghost'}" onclick="ptmDays('${esc(it.id)}',${d})">${t}</button>`).join('')}</div>
      ${ptmChart(it.hist, days, it.target)}
      <div class="row" style="gap:6px;margin-top:8px;align-items:center"><span style="font-size:13px">🎯</span><input id="ptmT_${i}" type="number" inputmode="numeric" value="${it.target || ''}" placeholder="목표가" style="flex:1"><button class="btn mini" onclick="ptmSaveTarget(${i})">저장</button></div>
      ${it.alertText ? `<div class="msgBox" style="margin-top:8px;font-size:12.5px">${esc(it.alertText)}</div>` : ''}
    </div>`;
  }).join('') : `<div class="empty">아직 등록한 상품이 없어요.</div>`;
  $('pane').innerHTML = h;
  try { refreshPushBtn(); } catch (_) {}
}
window.ptmDays = (id, d) => { PTM.days[id] = d; renderPriceTrendM(); };
window.ptmOpen = (i) => { const it = PTM.items[i]; if (it) window.open(it.url, '_blank', 'noopener'); };
window.ptmAdd = async function () {
  const url = String(($('ptmUrl') || {}).value || '').trim(), label = String(($('ptmLabel') || {}).value || '').trim(), target = Number(($('ptmTarget') || {}).value) || 0;
  if (!url) { alert('카탈로그 링크를 넣어주세요.'); return; }
  if (!label) { alert('상품 이름을 적어주세요.'); return; }
  const b = $('ptmAddBtn'); if (b) { b.disabled = true; b.textContent = '등록 중…'; }
  try {
    const d = await api('ptAdd', { url, label, target });
    if (d && d.ok) { toast(d.ready ? '등록했어요' : '등록했어요. 기록은 곧 채워져요'); viewPriceTrend(); return; }
    alert((d && d.error) || '등록하지 못했어요.');
  } catch (_) { alert('연결 오류로 등록하지 못했어요.'); }
  if (b) { b.disabled = false; b.textContent = '➕ 등록'; }
};
window.ptmSaveTarget = async function (i) {
  const it = PTM.items[i]; if (!it) return;
  const t = Number(($('ptmT_' + i) || {}).value) || 0;
  try { const d = await api('ptTarget', { id: it.id, target: t }); if (d && d.ok) { it.target = d.target; it.alertText = ''; toast(t ? '목표가를 저장했어요' : '목표가를 지웠어요'); renderPriceTrendM(); } else alert((d && d.error) || '저장하지 못했어요.'); }
  catch (_) { alert('연결 오류'); }
};
window.ptmDel = async function (i) {
  const it = PTM.items[i]; if (!it) return;
  if (!confirm(`'${it.label}'을(를) 지울까요?`)) return;
  try { const d = await api('ptDel', { id: it.id }); if (d && d.ok) { PTM.items.splice(i, 1); renderPriceTrendM(); } else alert((d && d.error) || '지우지 못했어요.'); }
  catch (_) { alert('연결 오류'); }
};
function ptmMarkSeen() { try { const s = {}; PTM.items.forEach(x => { if (x.alertAt) s[x.id] = x.alertAt; }); store.set('ptSeen_' + session.userId, s); } catch (_) {} }
// 앱 열 때 새 가격 알림이 있으면 토스트
async function checkPriceAlertsM() {
  try {
    const d = await api('ptList'); if (!d || !d.ok) return;
    const seen = store.get('ptSeen_' + session.userId, {}) || {};
    const fresh = (d.items || []).filter(x => x.alertAt && seen[x.id] !== x.alertAt);
    PTM.items = d.items || []; ptmMarkSeen();
    if (fresh.length) toast(fresh[0].alertText + (fresh.length > 1 ? ` 외 ${fresh.length - 1}건` : ''));
  } catch (_) {}
}

// ➕ 입고 등록 (모바일) — 화면을 다시 그려도 입력값이 날아가지 않게 따로 들고 있는다
let INB = { open: false, product: '', option: '', qty: 1, price: '', site: '', memo: '' };
function inbCollect() {
  const g = (id) => String(($(id) || {}).value || '').trim();
  if ($('inbProduct')) {
    INB.product = g('inbProduct'); INB.option = g('inbOption');
    INB.qty = Number(g('inbQty')) || 0; INB.price = g('inbPrice');
    INB.site = g('inbSite'); INB.memo = g('inbMemo');
  }
}
window.inbToggle = function () { inbCollect(); INB.open = !INB.open; renderShip(); };
window.inbSubmit = async function () {
  inbCollect();
  if (!INB.product) { alert('카탈로그명을 입력해주세요.'); return; }
  if (!(INB.qty >= 1)) { alert('수량을 확인해주세요.'); return; }
  const btn = $('inbBtn'); if (btn) { btn.disabled = true; btn.textContent = '등록 중…'; }
  try {
    const d = await dlApi('addInbound', { product: INB.product, option: INB.option, qty: INB.qty,
                                          price: INB.price, site: INB.site, memo: INB.memo });
    if (d && d.ok) {
      INB = { open: false, product: '', option: '', qty: 1, price: '', site: '', memo: '' };
      toast('입고 등록했어요 📦');
      viewShip();                       // 재고 목록까지 새로 불러온다
      if (d.warn === 'dup' && d.dupMsg) setTimeout(() => alert('⚠ 중복 입고 확인\n\n' + d.dupMsg), 300);   // 같은 상품 7일 내 재등록(10-14)
    } else {
      if (btn) { btn.disabled = false; btn.textContent = '➕ 입고 등록'; }
      alert((d && d.error) || '등록에 실패했어요.');
    }
  } catch (_) {
    if (btn) { btn.disabled = false; btn.textContent = '➕ 입고 등록'; }
    alert('연결 오류로 등록하지 못했어요.');
  }
};


// 재고 검색 — 띄어쓰기·대소문자 무시. 현재 재고와 입출고 내역을 한 번에 거른다.
const invNorm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, '');
const invKey = function () { return esc(invNorm(Array.prototype.join.call(arguments, ' '))); };
// 구매처 열기 — 학생이 직접 넣은 주소면 새 탭으로 연다 (주소 형태가 아니면 글자만 보여줌)
function siteUrlOf(v) {
  const t = String(v || '').trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[\w.-]+\.[a-z]{2,}([/?#]|$)/i.test(t)) return 'https://' + t;
  return '';
}
window.openBuySite = function (v) {
  const url = siteUrlOf(v);
  if (!url) { toast('구매처가 주소 형태가 아니라서 열 수 없어요.'); return; }
  window.open(url, '_blank', 'noopener');
};

window.invFilter = function () {
  const box = $('invQ'); if (!box) return;
  const q = invNorm(box.value);
  let n1 = 0, n2 = 0;
  document.querySelectorAll('#invRows tr[data-s]').forEach(tr => {
    const hit = !q || tr.dataset.s.indexOf(q) >= 0;
    tr.style.display = hit ? '' : 'none'; if (hit) n1++;
  });
  document.querySelectorAll('#invHist [data-s]').forEach(el => {
    const hit = !q || el.dataset.s.indexOf(q) >= 0;
    el.style.display = hit ? '' : 'none'; if (hit) n2++;
  });
  const e1 = $('invNone1'); if (e1) e1.style.display = (q && !n1) ? '' : 'none';
  const e2 = $('invNone2'); if (e2) e2.style.display = (q && !n2) ? '' : 'none';
  const c = $('invCnt'); if (c) c.textContent = q ? `재고 ${n1}건 · 내역 ${n2}건` : '';
  const x = $('invClr'); if (x) x.style.display = q ? '' : 'none';
};
window.invClear = function () { const b = $('invQ'); if (b) { b.value = ''; b.focus(); } invFilter(); };
// 📮 내 사서함번호(10-15) — 주문할 때 배송지 주소 맨 뒤에 적게
function mbBox() {
  if (!DL.mb) return '';
  return `<div class="card" style="background:#eef4ff;border:1.5px solid #b9cdf5;color:#1d3a73;margin-bottom:12px">
    📮 내 사서함번호 <b style="font-size:20px;letter-spacing:1px;margin:0 6px">${esc(DL.mb)}</b>
    <button class="btn mini ghost" onclick="try{navigator.clipboard.writeText('${esc(DL.mb)}');toast('복사했어요')}catch(_){}">복사</button>
    <div style="font-size:12.5px;margin-top:6px;line-height:1.6">상품을 <b>주문할 때 배송지 주소 맨 뒤에 '${esc(DL.mb)}'</b>를 꼭 적어주세요.<br>예) 경기도 구리시 갈매순환로 154, 현대테라타워 제4층 제에이408호 힐링디어스(주) <b>${esc(DL.mb)}</b></div></div>`;
}
// ══════════ 🛒 재주문 시점 (12-08) — 최근 출고 속도로 '며칠 뒤 떨어지나' 계산. PC·모바일 같은 코드 ══════════
const RO_DEF = { lead: 7, safety: 3, cover: 30 };   // 주문~입고(검수)까지 걸리는 날 · 여유 날 · 한 번에 주문할 날 수
function roPrefs() { try { return Object.assign({}, RO_DEF, JSON.parse(localStorage.getItem('roPrefs') || 'null') || {}); } catch (_) { return Object.assign({}, RO_DEF); } }
function roSavePrefs(p) { try { localStorage.setItem('roPrefs', JSON.stringify(p)); } catch (_) {} }
function roKey(product, option) {
  const n = (s) => String(s || '').replace(/[\s]*\d+[\s]*개입?[\s]*$/, '').replace(/[^0-9A-Za-z가-힣]/g, '').toLowerCase();
  let pn = n(product); const on = n(option);
  if (on && pn.indexOf(on) < 0) pn += on;
  const m = String(product || '').match(/(\d+)\s*개입?\s*$/); if (m && +m[1] > 1) pn += '@' + m[1];
  return pn;
}
function roDate(s) {
  const m = String(s || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : NaN;
}
// items: getInventory.items / hist: getInventory.history → [{it, sold, days, rate, stock, left, level, order}] (판매 기록 있는 것만)
function roCalc(items, hist, pf, now) {
  pf = pf || roPrefs(); now = now || Date.now();
  const DAY = 864e5, W = 30, since = now - W * DAY, g = {};
  (hist || []).forEach(h => {
    const gb = String(h.gubun || ''); if (/반품|취소/.test(gb)) return;
    const k = roKey(h.product, h.option), x = g[k] || (g[k] = { sold: 0, first: Infinity });
    const t = roDate(h.at) || roDate(h.shipDate); if (!(t > 0)) return;
    if (gb.indexOf('출') >= 0) { if (t >= since) x.sold += Number(h.qty) || 0; }
    else if (t < x.first) x.first = t;
  });
  const out = [];
  (items || []).forEach(it => {
    const x = g[roKey(it.product, it.option)]; if (!x || !(x.sold > 0)) return;
    const days = Math.max(7, Math.min(W, Math.ceil((now - (isFinite(x.first) ? Math.max(x.first, since) : since)) / DAY)));   // 들어온 지 30일 안 됐으면 그 기간으로(최소 7일)
    const rate = x.sold / days, stock = Math.max(0, Number(it.qty) || 0);                       // qty = 검수대기 포함·배송대기 뺀 수량
    const left = rate > 0 ? stock / rate : Infinity;
    const need = Number(pf.lead) + Number(pf.safety);
    const level = stock <= 0 ? 'out' : left <= Number(pf.lead) ? 'late' : left <= need ? 'now' : left <= need + 7 ? 'soon' : 'ok';
    const order = Math.max(0, Math.ceil(rate * (Number(pf.lead) + Number(pf.cover)) - stock));
    out.push({ it, sold: x.sold, days, rate, stock, left, level, order });
  });
  return out.sort((a, b) => a.left - b.left);
}
const RO_LV = { out: ['🔴', '재고 없음'], late: ['🔴', '지금 주문해도 늦어요'], now: ['🟠', '지금 주문하세요'], soon: ['🟡', '곧 주문'], ok: ['🟢', '넉넉해요'] };
function roLeftTxt(r) { return r.stock <= 0 ? '0일' : r.left > 365 ? '1년+' : (r.left < 1 ? '1일 안에' : Math.floor(r.left) + '일'); }
// 재주문 알림 상자 — E=글자 감싸기 함수, NM=상품 표시이름 함수(PC·모바일 이름이 달라서 받음)
function roBoxHtml(items, hist, E, NM) {
  const pf = roPrefs(), rs = roCalc(items, hist, pf), hot = rs.filter(r => r.level !== 'ok');
  window._roMap = {}; rs.forEach(r => { window._roMap[roKey(r.it.product, r.it.option)] = r; });
  if (!rs.length) return '';
  const row = r => { const lv = RO_LV[r.level];
    return `<div class="roRow ${r.level}"><div class="roName">${lv[0]} <b>${E(NM(r.it.product))}</b>${r.it.option ? ` · ${E(r.it.option)}` : ''}
      <div class="roSub">${lv[1]} · 남은 ${r.stock}개 → 약 <b>${roLeftTxt(r)}</b> · 하루 평균 ${r.rate < 1 ? r.rate.toFixed(1) : Math.round(r.rate * 10) / 10}개 팔림(최근 ${r.days}일 ${r.sold}개)</div></div>
      <div class="roOrd">${r.order > 0 ? `추천 주문<b>${r.order}개</b>` : ''}</div></div>`; };
  return `<div class="roBox">
    <div class="roHead">🛒 재주문 알림 ${hot.length ? `— <b>${hot.length}개</b> 상품을 챙겨 주세요` : '— 곧 떨어질 상품 없어요 ✅'}</div>
    ${hot.length ? hot.map(row).join('') : `<div class="roSub">최근 30일 출고가 있는 ${rs.length}개 상품 모두 ${pf.lead + pf.safety + 7}일 넘게 버텨요.</div>`}
    <details class="roSet"><summary>⚙ 계산 기준 (사 오는 데 걸리는 날 ${pf.lead}일 · 여유 ${pf.safety}일 · ${pf.cover}일치 주문)</summary>
      <div class="roSetRow"><label>주문 → 창고 검수까지<input id="roLead" type="number" min="1" value="${pf.lead}" onchange="roSet()">일</label>
      <label>여유<input id="roSafety" type="number" min="0" value="${pf.safety}" onchange="roSet()">일</label>
      <label>한 번에<input id="roCover" type="number" min="1" value="${pf.cover}" onchange="roSet()">일치 주문</label></div>
      <div class="roSub">최근 30일(들어온 지 얼마 안 된 상품은 그 기간) 출고량으로 하루 평균을 내요. 입고전(검수 전) 물건도 남은 수량에 넣어요.<br>
      남은 날이 '걸리는 날' 이하면 🔴, '걸리는 날+여유' 이하면 🟠, 그보다 7일 안이면 🟡.</div></details></div>`;
}
function roBadge(it) {
  const r = (window._roMap || {})[roKey(it.product, it.option)];
  return r && r.level !== 'ok' ? `<span class="roBadge ${r.level}" title="${RO_LV[r.level][1]}">${RO_LV[r.level][0]} ${roLeftTxt(r)}</span>` : '';
}
window.roSet = function () {
  const n = (id, d) => { const v = Number((document.getElementById(id) || {}).value); return isFinite(v) && v >= 0 ? v : d; };
  roSavePrefs({ lead: Math.max(1, n('roLead', RO_DEF.lead)), safety: n('roSafety', RO_DEF.safety), cover: Math.max(1, n('roCover', RO_DEF.cover)) });
  roRerender();
};
// 🏷️ 유통기한 무시 대상(12-08 루크): 생활용품·가전은 유통기한 칸에 '제조일자'가 들어갈 수 있다.
//  → 상품명으로 자동 분류해 ⏰ 유통기한 알림·임박순 정렬·빨간 표시에서 뺀다. 칸에 '제조'라고 적힌 날짜도 같은 취급.
function exNoExp(it) {
  const e = String((it && it.expiry) || ''), n = String((it && it.product) || '') + ' ' + String((it && it.option) || '');
  if (/제조|MFG|MFD/i.test(e)) return '제조일';
  if (/가전|충전기|충전|케이블|어댑터|보조배터리|배터리|무선|블루투스|이어폰|헤드폰|헤드셋|스피커|마우스|키보드|USB|드라이기|드라이어|고데기|매직기|면도기|제모기|전동|전기|선풍기|서큘레이터|가습기|제습기|공기청정기|청소기|세척기|건조기|히터|온풍기|전기요|전기장판|믹서|블렌더|에어프라이어|밥솥|커피머신|전기포트|토스터|전자레인지|다리미|스타일러|마사지기|안마기|체중계|체온계|혈압계|조명|램프|LED|무드등|스탠드|리모컨|카메라|태블릿|모니터|미용기기|갈바닉|초음파/i.test(n)) return '가전';
  if (/세제|섬유유연제|유연제|표백제|탈취제|방향제|제습제|디퓨저|사쉐|향초|캔들|화장지|휴지|키친타[올월]|물티슈|수세미|고무장갑|행주|지퍼백|위생백|위생랩|크린랩|쿠킹호일|쓰레기봉투|종량제|밀폐용기|수납|정리함|옷걸이|행거|선반|바구니|발매트|욕실매트|매트리스|러그|커튼|이불|베개|수건|타월|슬리퍼|욕실화|우산|칫솔|치실|면봉|젖꼭지|젖병|노리개|기저귀|샤워기|샤워헤드|샤워필터|정수필터|텀블러|머그컵|접시|그릇|냄비|프라이팬|도마|국자|주걱|테이프|건전지|전구|청소포|청소솔|청소용|걸레|밀대|빗자루|먼지떨이|돌돌이|세탁망|세탁|빨래|건조대|배수구|변기|살충|모기|방충|해충|장난감|볼펜|노트|양말|옷걸이|거치대|홀더|보관함|가방/.test(n)) return '생활용품';
  return '';
}
function exNote() { return '생활용품·가전은 유통기한 칸에 제조일자가 들어가 있을 수 있어요. 이 상품들은 자동으로 분류해 유통기한 알림에서 뺐으니, 날짜는 무시해 주세요.'; }
// ══════════ ⏰ 유통기한 알림 (12-08) — 남은 날 + 지금 판매 속도로 '유통기한 전에 다 팔 수 있나' ══════════
const EX_DEF = { warn: 180, stop: 60 };   // 알림 기준(유통기한 N일 이내) · 판매 마감(유통기한 N일 전까지는 팔아야 함)
function exPrefs() { try { return Object.assign({}, EX_DEF, JSON.parse(localStorage.getItem('exPrefs') || 'null') || {}); } catch (_) { return Object.assign({}, EX_DEF); } }
function exDate(s) {
  const m = String(s || '').match(/(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/);
  if (m) return new Date(+m[1], +m[2] - 1, +(m[3] || 1)).getTime();
  return NaN;
}
// → [{it, dte(유통기한까지 남은 날), sellDays(판매 마감까지), stock, rate, sellable, left, level}] 알림 대상만, 급한 순
function exCalc(items, hist, pf, now) {
  pf = pf || exPrefs(); now = now || Date.now();
  const DAY = 864e5, t0 = new Date(now); t0.setHours(0, 0, 0, 0);
  const rates = {}; roCalc(items, hist, roPrefs(), now).forEach(r => { rates[roKey(r.it.product, r.it.option)] = r.rate; });
  const out = [];
  (items || []).forEach(it => {
    const stock = Math.max(0, Number(it.qty) || 0), e = exDate(it.expiry); if (!stock || !(e > 0)) return;
    if (exNoExp(it)) return;   // 생활용품·가전·제조일자 = 알림 안 함(12-08)
    const dte = Math.round((e - t0.getTime()) / DAY), sellDays = dte - Number(pf.stop);
    const rate = rates[roKey(it.product, it.option)] || 0;
    const sellable = Math.max(0, Math.floor(rate * Math.max(0, sellDays))), left = Math.max(0, stock - sellable);
    let level = '';
    if (dte < 0) level = 'gone';
    else if (sellDays <= 0) level = 'stop';
    else if (dte <= Number(pf.warn)) level = left > 0 ? 'risk' : 'watch';
    else if (dte <= 365 && left > 0) level = 'slow';
    if (level) out.push({ it, dte, sellDays, stock, rate, sellable, left, level });
  });
  const ord = { gone: 0, stop: 1, risk: 2, slow: 3, watch: 4 };
  return out.sort((a, b) => ord[a.level] - ord[b.level] || a.dte - b.dte);
}
const EX_LV = { gone: ['⛔', '유통기한 지남 — 팔면 안 돼요'], stop: ['🔴', '판매 마감 지남'], risk: ['🟠', '유통기한 전에 다 못 팔 것 같아요'],
  slow: ['🟡', '이 속도면 남아요'], watch: ['🟢', '유통기한 가깝지만 다 팔 수 있어요'] };
function exBoxHtml(items, hist, E, NM) {
  const pf = exPrefs(), rs = exCalc(items, hist, pf);
  window._exMap = {}; rs.forEach(r => { window._exMap[roKey(r.it.product, r.it.option)] = r; });
  if (!(items || []).some(it => exDate(it.expiry) > 0 && Number(it.qty) > 0)) return '';
  const hot = rs.filter(r => r.level !== 'watch');
  const row = r => { const lv = EX_LV[r.level];
    const tip = r.level === 'gone' ? '폐기하거나 물류담당자에게 문의하세요'
      : r.level === 'stop' ? `유통기한 ${r.dte}일 남아 손님이 받기엔 짧아요 — 할인 처분·구매처 반품을 알아보세요`
      : r.rate > 0 ? `하루 ${r.rate < 1 ? r.rate.toFixed(1) : Math.round(r.rate * 10) / 10}개 팔림 → 판매 마감까지 약 ${r.sellable}개 팔고 <b>${r.left}개 남아요</b>`
      : `최근 30일 판매가 없어요 → <b>${r.left}개 그대로 남을 수 있어요</b>`;
    return `<div class="roRow ex ${r.level}"><div class="roName">${lv[0]} <b>${E(NM(r.it.product))}</b>${r.it.option ? ` · ${E(r.it.option)}` : ''}
      <div class="roSub">${lv[1]} · 유통기한 ${E(r.it.expiry)} (${r.dte < 0 ? -r.dte + '일 지남' : r.dte + '일 남음'}) · 재고 ${r.stock}개<br>${tip}</div></div></div>`; };
  return `<div class="roBox exBox">
    <div class="roHead">⏰ 유통기한 알림 ${hot.length ? `— <b>${hot.length}개</b> 상품을 챙겨 주세요` : '— 걱정할 상품 없어요 ✅'}</div>
    ${hot.length ? hot.map(row).join('') : `<div class="roSub">유통기한 ${pf.warn}일 안에 드는 상품이 없거나, 지금 속도로 다 팔 수 있어요.</div>`}
    ${hot.some(r => r.left > 0 && r.level !== 'gone') ? `<div class="roSub" style="margin-top:6px">💡 남을 것 같은 상품은 유통기한이 더 가까워지기 전에 가격을 조금 내려 먼저 팔아 보세요.</div>` : ''}
    <details class="roSet"><summary>⚙ 알림 기준 (유통기한 ${pf.warn}일 안 · 유통기한 ${pf.stop}일 전 판매 마감)</summary>
      <div class="roSetRow"><label>유통기한<input id="exWarn" type="number" min="1" value="${pf.warn}" onchange="exSet()">일 안이면 알림</label>
      <label>유통기한<input id="exStop" type="number" min="0" value="${pf.stop}" onchange="exSet()">일 전까지 팔기</label></div>
      <div class="roSub">손님이 받았을 때 유통기한이 너무 짧으면 클레임이 나요. '판매 마감'이 지나면 🔴로 알려요.<br>
      판매 속도는 🛒 재주문 알림과 같은 최근 30일 출고량이에요. 유통기한은 들어온 물건 중 가장 빠른 날짜예요.</div></details>
    <div class="roSub" style="margin-top:6px;color:#5b6570">🏷️ ${exNote()}</div></div>`;
}
function exBadge(it) {
  const nx = exNoExp(it);
  if (nx) return `<span class="roBadge" style="background:#eef1f4;color:#5b6570" title="${exNote()}">🏷️ ${nx === '제조일' ? '제조일자' : nx} — 무시</span>`;
  const r = (window._exMap || {})[roKey(it.product, it.option)];
  return r && r.level !== 'watch' ? `<span class="roBadge ${r.level === 'slow' ? '' : 'late'}" title="${EX_LV[r.level][1]}">${EX_LV[r.level][0]}${r.left > 0 && r.level !== 'gone' ? ' ' + r.left + '개 남을 듯' : ''}</span>` : '';
}
window.exSet = function () {
  const n = (id, d) => { const v = Number((document.getElementById(id) || {}).value); return isFinite(v) && v >= 0 ? v : d; };
  try { localStorage.setItem('exPrefs', JSON.stringify({ warn: Math.max(1, n('exWarn', EX_DEF.warn)), stop: n('exStop', EX_DEF.stop) })); } catch (_) {}
  roRerender();
};
function roRerender() { if (DL.tab === 'inv') renderShip(); }
function paneInv() {
  let h = mbBox();
  if (DL.inv.length || (DL.hist || []).length) {
    h += `<div class="invSrch">
        <input id="invQ" type="search" inputmode="search" placeholder="🔍 상품·옵션·메모 검색" oninput="invFilter()">
        <div class="invSrchInfo"><span id="invCnt" class="muted"></span>
          <button type="button" id="invClr" class="btn mini ghost" style="display:none" onclick="invClear()">✕ 지우기</button></div>
      </div>`;
  }
  // ➕ 입고 등록 — PC에서만 되던 걸 폰에서도 (접었다 펼 수 있게)
  h += `<div class="sec">➕ 입고 등록 (사무실로 보낼 물건)</div>
    <div class="card">
      ${INB.open ? `
        <label class="lbl">카탈로그명</label>
        <input id="inbProduct" type="text" placeholder="예) 포레스트 샴푸" value="${esc(INB.product)}">
        <label class="lbl">옵션 (선택)</label>
        <input id="inbOption" type="text" placeholder="예) 블랙 (색상만 · 용량은 카탈로그명에)" value="${esc(INB.option)}">
        <label class="lbl">수량</label>
        <input id="inbQty" type="number" inputmode="numeric" min="1" value="${INB.qty || 1}">
        <label class="lbl">개당 공급가 (1개 가격 · 선택)</label>
        <input id="inbPrice" type="text" inputmode="numeric" placeholder="1개 가격 예) 12000 — 합계 금액 X" value="${esc(INB.price)}">
        <div style="color:#888;font-size:12px;margin:-4px 0 6px">10개를 12만원에 샀으면 120000 말고 <b>12000</b></div>
        <label class="lbl">구매사이트 (선택)</label>
        <input id="inbSite" type="text" placeholder="예) 도매처 링크" value="${esc(INB.site)}">
        <label class="lbl">메모 (선택)</label>
        <input id="inbMemo" type="text" placeholder="예) 택배 3박스로 발송" value="${esc(INB.memo)}">
        <div class="row" style="margin-top:10px">
          <button class="btn" id="inbBtn" onclick="inbSubmit()">➕ 입고 등록</button>
          <button class="btn mini ghost" onclick="inbToggle()">접기</button>
        </div>`
      : `<p class="muted" style="margin:0 0 8px;font-size:12.5px">사무실로 보낼 물건을 등록하면 강사가 검수 후 보관해요.</p>
         <button class="btn" onclick="inbToggle()">➕ 입고 등록하기</button>`}
    </div>`;
  h += roBoxHtml(DL.inv, DL.hist, esc, plainName);   // 🛒 재주문 알림(12-08)
  h += exBoxHtml(DL.inv, DL.hist, esc, plainName);   // ⏰ 유통기한 알림(12-08)
  h += `<div class="sec">📦 현재 재고</div>`;
  h += DL.inv.length
    ? `<div class="card" style="padding:6px 12px"><table class="tbl">
        <thead><tr><th>상품</th><th style="text-align:right">수량</th></tr></thead><tbody id="invRows">` +
      dlSortByExpiry(DL.inv).map(it => {   // 표는 유통기한 임박순(원본 DL.inv는 이름순 유지)
        const p = packOf(it.product);
        const send = Math.max(0, (Number(it.qty) || 0) - (Number(it.pending) || 0));   // 검수완료 보낼수있음
        return `<tr data-s="${invKey(it.product, it.option, it.price, it.expiry, it.memo, it.site)}"><td>${esc(plainName(it.product))}${p > 1 ? `<span class="pack">${p}개입</span>` : ''}
          ${it.option ? `<div class="muted" style="font-size:11.5px">${esc(it.option)}</div>` : ''}
          ${it.memo ? `<div class="invMemo">📝 ${esc(it.memo)}</div>` : ''}
          ${it.site ? (siteUrlOf(it.site)
            ? `<div class="invSite"><a href="#" data-site="${esc(it.site)}" onclick="openBuySite(this.dataset.site);return false;">🔗 ${esc(it.site)}</a></div>`
            : `<div class="invSite">🔗 ${esc(it.site)}</div>`) : ''}${it.expiry ? `<div class="muted" style="font-size:11.5px">📅 유통기한 ${esc(it.expiry)}${exBadge(it)}</div>` : ''}
          ${retCanOf(it) > 0 ? `<div style="margin-top:4px"><button class="btn mini ghost" onclick="srOpen(${DL.inv.indexOf(it)})">↩️ 구매처 반품</button></div>` : ''}</td>
          <td class="n ${send <= 0 ? 'zero' : ''}">${send}${roBadge(it)}${Number(it.reserved) > 0 ? `<div class="rsv">발송대기 ${it.reserved}</div>` : ''}${Number(it.retHold) > 0 ? `<div class="rsv">반품대기 ${it.retHold}</div>` : ''}${Number(it.pending) > 0 ? `<div class="pend">입고전 ${it.pending}</div>` : ''}${Number(it.dmg) > 0 ? `<div class="dmg">반품제품 훼손수량 ${it.dmg}</div>` : ''}</td></tr>`;
      }).join('') + `<tr id="invNone1" style="display:none"><td colspan="2" class="muted">검색과 일치하는 재고가 없어요.</td></tr>`
      + `</tbody></table></div>`
    : `<div class="empty">아직 등록된 재고가 없어요.<br>위에서 입고 등록을 하면 강사 검수 후 반영돼요.</div>`;
  if ((DL.srets || []).length) {   // ↩️ 구매처 반품 접수 현황
    h += `<div class="sec">↩️ 구매처 반품 접수</div>` + DL.srets.map(x => `<div class="item"><div class="h"><span class="t">${esc(plainName(x.product))}${x.option ? ' · ' + esc(x.option) : ''} × ${x.qty}</span>
      <span class="pill ${x.done ? 'done' : 'wait'}">${esc(x.done ? (x.status.indexOf('재고X') >= 0 ? '처리완료' : '구매처로 넘김') : x.status)}</span></div>
      <div class="m">→ ${esc(x.to)} · ${esc(x.reason)} · ${esc(fmtDT(x.at))}${x.invoice ? `<br>🚚 ${esc(x.courier || '')} ${esc(x.invoice)}` : ''}</div>
      ${x.canCancel ? `<div class="act"><button class="btn ghost sm" onclick="srCancel('${esc(x.id)}')">접수 취소</button></div>` : ''}</div>`).join('');
  }
  const hist = (DL.hist || []).slice(0, 15);
  if (hist.length) {
    h += `<div class="sec">🧾 최근 입출고</div><div id="invHist">` + hist.map((x, hi) => {
      const out = String(x.gubun || '').indexOf('출') >= 0;
      const ret = /반품|취소/.test(String(x.gubun || ''));   // 반품·취소 = 재고에서 빠진 줄
      const pk = Number(x.pack) || packOf(x.product), pks = Number(x.packs) || 0;
      // 검수 전 입고는 스스로 물릴 수 있다(서버가 canCancel 로 판정)
      const cancel = (!out && !ret)
        ? (x.canCancel
            ? `<button class="btn ghost sm" onclick="cancelInb(${hi})">입고 취소</button>`
            : (x.cancelWhy ? `<span class="lock">🔒 ${esc(String(x.cancelWhy).split('\n')[0])}</span>` : ''))
        : '';
      return `<div class="item" data-s="${invKey(x.product, x.option, x.gubun, x.memo, x.site, x.price, x.expiry, x.at, x.waybill)}"><div class="h">
          <span class="t">${esc(plainName(x.product))}</span>
          <span class="pill ${ret ? 'ret' : (out ? 'wait' : 'done')}">${esc(x.gubun || '')} ${ret ? '' : (out ? '-' : '+')}${x.qty}</span>
        </div><div class="m">${esc(fmtDT(x.at))}${pk > 1 && pks ? ` · 📦 ${pk}개입 × ${pks} = ${pk * pks}개` : ''}${x.waybill ? ` · 🚚 입고송장 ${esc(x.waybill)}` : ''}</div>${cancel ? `<div class="act">${cancel}</div>` : ''}</div>`;
    }).join('') + `<div id="invNone2" class="empty" style="display:none">검색과 일치하는 내역이 없어요.</div></div>`;
  }
  // 🗂 12-08 예전 입고·출고 내역(보관 탭) — 눌렀을 때만 받음, 보기 전용(PC와 같은 getOldInventory)
  const old = window._mInvOld;
  if (!old) h += `<button class="btn ghost" style="width:100%;margin:10px 0 0" onclick="mInvLoadOld(this)">🗂 예전 입고·출고 내역 보기 (오래돼서 정리된 내역)</button>`;
  else if (!old.length) h += `<p class="muted" style="margin:8px 2px 0;font-size:12px">🗂 정리된 예전 내역이 없어요</p>`;
  else h += `<div class="sec">🗂 예전 입고·출고 <span style="font-weight:400;font-size:12px">(${old.length}건 · 보기 전용)</span></div>` + old.map(x => {
      const out = String(x.gubun || '').indexOf('출') >= 0, ret = /반품|취소/.test(String(x.gubun || ''));
      return `<div class="item" style="opacity:.85"><div class="h"><span class="t">${esc(plainName(x.product))}${x.option ? ' · ' + esc(x.option) : ''}</span>
        <span class="pill ${ret ? 'ret' : (out ? 'wait' : 'done')}">${esc(x.gubun || '')} ${ret ? '' : (out ? '-' : '+')}${esc(String(x.qty))}</span></div>
        <div class="m">${esc(fmtDT(x.at))}${x.shipDate ? ` · 출고일 ${esc(x.shipDate)}` : ''}${x.inspect && !out ? ` · ✔ 검수 ${esc(x.inspect)}` : ''}${x.memo ? ` · 📝 ${esc(x.memo)}` : ''}</div></div>`;
    }).join('');
  return h;
}
window.mInvLoadOld = async (btn) => {
  if (btn) { btn.disabled = true; btn.textContent = '예전 내역 불러오는 중…'; }
  try {
    const d = await dlApi('getOldInventory');
    if (!d || !d.ok) throw new Error('fail');
    window._mInvOld = d.items || [];
    renderShip();
  } catch (_) { if (btn) { btn.disabled = false; btn.textContent = '🗂 예전 내역 다시 불러오기 (연결이 불안정해요)'; } }
};

// 💰 2027-01-01 택배 요금 개편(뷰셀 12-31) — PC 앱 dlFee27Box 와 같은 내용
const FEE27M = { supRet: 1000, icebox: 1500, icepack: 400, island: 3000, jeju: 6000 };
function mFee27Box(kind) {
  const w = (n) => n.toLocaleString() + '원';
  const rows = [
    ['📦 공급처(구매처) 반품', w(FEE27M.supRet) + ' (포장 인건비)', kind === 'inv'],
    ['🧊 아이스박스 포장', w(FEE27M.icebox) + ' (신청 시)', kind === 'ship'],
    ['❄️ 아이스팩 포장', '1개 ' + w(FEE27M.icepack) + ' (신청 시)', kind === 'ship'],
    ['🏝 도서산간', '+' + w(FEE27M.island) + ' (무게·크기 따라 추가)', false],
    ['🍊 제주도', '+' + w(FEE27M.jeju) + ' (무게·크기 따라 추가)', false],
  ];
  return `<details class="card" style="margin:0 0 12px;background:#eef8ff;border:1px solid #bfe0ff"${Date.now() < Date.parse('2027-01-15T00:00:00+09:00') ? ' open' : ''}>
    <summary style="font-weight:700;color:#1f5fa8;cursor:pointer">📢 1월 1일부터 택배 요금이 바뀌어요</summary>
    <div style="font-size:12.5px;margin-top:6px">${rows.map(r => `<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px dashed #d6e8fb${r[2] ? ';font-weight:700;color:#b0410b' : ''}"><span>${r[0]}</span><span style="text-align:right">${r[1]}</span></div>`).join('')}
    <p class="muted" style="font-size:12px;margin:6px 0 0">· 모두 택배비(선불 잔액)에서 빠져요 · 1월 1일 이후 접수분부터<br>· 아이스박스·아이스팩은 배송요청 때 골라야 넣어 드려요(<b>안 고르면 미포함</b>)<br>· 제주도 주소는 발송될 때 자동으로 추가배송비가 빠져요</p></div>
  </details>`;
}
window.mFeeHint = function () {
  const el = $('mFeeHint'); if (!el) return;
  const box = $('dlIceBox') && $('dlIceBox').checked, pk = Number(($('dlIcePack') || {}).value || 0);
  const addr = String(($('dlAddr') || {}).value || '').replace(/^\s*[\[(]?\d{5}[\])]?\s*/, '').trim();
  const jeju = /^제주/.test(addr) || /제주특별자치도|서귀포시/.test(addr);
  const parts = [];
  if (box) parts.push('아이스박스 ' + FEE27M.icebox.toLocaleString() + '원');
  if (pk > 0) parts.push('아이스팩 ' + pk + '개 ' + (FEE27M.icepack * pk).toLocaleString() + '원');
  if (jeju) parts.push('제주 추가배송비 ' + FEE27M.jeju.toLocaleString() + '원');
  el.innerHTML = parts.length ? `<div style="font-size:12.5px;color:#8a4b00;background:#fff6e5;border:1px solid #ffd99a;border-radius:8px;padding:6px 10px;margin:6px 0">💰 기본 택배비에 더해서 빠져요: ${parts.join(' + ')}</div>` : '';
};
function paneShip() {
  const inStock = DL.inv.map((it, i) => ({ it, i })).filter(x => Number(x.it.qty) > 0);
  let h = `<div class="sec">✏️ 새 배송요청</div>`;
  if (inStock.length) {
    h += `<div class="card">
      <label class="lbl">보낼 상품 (재고 있는 것만)</label>
      <select id="dlProd" onchange="dlInfo()">${inStock.map(x => {
        const p = packOf(x.it.product);
        return `<option value="${x.i}">${esc(plainName(x.it.product))}${p > 1 ? ` [${p}개입]` : ''}${x.it.option ? ' · ' + esc(x.it.option) : ''} (재고 ${x.it.qty}개)</option>`;
      }).join('')}</select>
      <div id="dlInfoBox"></div>
      <label class="lbl">수량</label><input id="dlQty" type="number" min="1" value="1">
      <label class="lbl">받는사람</label><input id="dlRcv" type="text" placeholder="예) 홍길동">
      <label class="lbl">연락처</label><input id="dlPh" type="tel" inputmode="numeric" placeholder="010-0000-0000">
      <label class="lbl">주소</label><textarea id="dlAddr" style="min-height:64px" placeholder="도로명 주소 + 상세주소" oninput="mFeeHint()"></textarea>
      <label class="lbl">배송메시지 (선택)</label><input id="dlMemo" type="text" placeholder="예) 부재 시 문 앞">
      <label class="lbl">포장 추가 (선택 · 안 고르면 미포함)</label>
      <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;font-size:14px">
        <label style="display:inline-flex;align-items:center;gap:6px"><input type="checkbox" id="dlIceBox" onchange="mFeeHint()" style="width:auto"> 🧊 아이스박스 <span class="muted">+1,500원</span></label>
        <label style="display:inline-flex;align-items:center;gap:6px">❄️ 아이스팩 <select id="dlIcePack" onchange="mFeeHint()" style="width:auto">${[0,1,2,3,4,5,6].map(n => `<option value="${n}">${n}개</option>`).join('')}</select> <span class="muted">1개 400원</span></label>
      </div>
      <div id="mFeeHint"></div>
      <div class="row"><button class="btn" id="dlBtn" onclick="dlSend()">배송요청 보내기</button></div>
    </div>`;
  } else {
    h += `<div class="empty">배송요청할 수 있는 재고가 없어요.</div>`;
  }
  h += `<div class="sec">📋 내 배송요청</div>`;
  if (DL.ship.length) {
    const cnt = (st) => DL.ship.filter(s => dlShipIs(s, st)).length;
    h += `<div class="chips shipChips">
      ${[['all','전체'],['wait','접수'],['done','발송완료'],['return','반품']].concat(cnt('cancel') ? [['cancel','취소']] : []).map(([k, t]) =>
        `<button type="button" class="chip ${DL.shipTab === k ? 'on' : ''}" onclick="dlShipTab('${k}')">${t}<span class="cnt">${cnt(k)}</span></button>`).join('')}
    </div>
    <button class="btn ghost" style="width:100%;margin:0 0 10px" onclick="dlExportXlsx()">📥 엑셀 다운로드 (운송장번호 포함)</button>`;
  }
  const shown = DL.ship.filter(s => dlShipIs(s, DL.shipTab || 'all'));
  h += shown.length ? shown.map(s => {
    const st = String(s.status || '');
    const isC = st.indexOf('취소') >= 0;
    const k = isC ? 'cancel' : st.indexOf('발송완료') >= 0 ? 'done' : (st.indexOf('반품') >= 0 ? 'ret' : 'wait');
    return `<div class="item"${isC ? ' style="opacity:.6;background:#f5f5f7"' : ''}>
      <div class="h"><span class="t"${isC ? ' style="text-decoration:line-through"' : ''}>${esc(plainName(s.product))}${s.option ? ' · ' + esc(s.option) : ''} × ${s.qty}</span>
        <span class="pill ${k}"${isC ? ' style="background:#eceef2;color:#7b8090"' : ''}>${isC ? '❌ 취소됨' : esc(st)}</span></div>
      <div class="m">${esc(s.receiver || '')} · ${esc(fmtDT(s.at))}
        ${s.invoice ? `<br>송장 ${esc(s.invoice)} ${esc(s.courier || '')}` : ''}${s.pack ? `<br>🧊 포장 추가: ${esc(s.pack)}` : ''}</div>
      ${s.canCancel
        ? `<div class="row" style="margin-top:9px"><button class="btn mini ghost" onclick="this.disabled=true;this.textContent='⏳ 취소 중...';dlCancel('${esc(s.at)}').finally(()=>{this.disabled=false;this.textContent='요청 취소'})">요청 취소</button></div>`
        : (!isC && st.indexOf('접수') >= 0 ? `<div class="locked">🔒 ${esc(dlOneLine(s.cancelWhy) || '변경은 물류담당자에게 문의해주세요')}</div>` : '')}
      ${dlRetBoxM(s)}
      ${s.canReturn ? `<div class="row" style="margin-top:9px"><button class="btn mini ghost" onclick="dlReturn('${esc(s.at)}')">↩️ 반품접수</button></div>` : ''}
    </div>`;
  }).join('') : `<div class="empty">${DL.ship.length ? '조건에 맞는 배송요청이 없어요.' : '아직 배송요청이 없어요.'}</div>`;
  if (DL.ship.length) h += `<p class="muted" style="margin:8px 2px 0;font-size:12px">${shown.length}건 표시 중 (전체 ${DL.ship.length}건)</p>`;
  h += window._mDlOld ? `<p class="muted" style="margin:8px 2px 0;font-size:12px">🗂 30일 지난 예전 내역 ${window._mDlOld.length}건 포함</p>`
    : `<button class="btn ghost" style="width:100%;margin:10px 0 0" onclick="mDlLoadOld(this)">🗂 예전 내역 보기 (30일 지난 발송완료·취소 건)</button>`;
  return h;
}
// 배송 목록 정렬용 시각 — 서버가 옛 버전이면 'Wed Aug 26 2026…' 로 올 수 있어 앱에서도 정규화한다
function dlWhen(v) {
  const t = String(v == null ? '' : v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t;
  const d = new Date(t);
  return isNaN(d.getTime()) ? t : (d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' +
    String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' +
    String(d.getSeconds()).padStart(2, '0'));
}
// 최근 배송이 위로 (수강생 요청)
function dlSortNewest(list) {
  return (list || []).map((s, i) => ({ s, i, k: dlWhen(s.at) }))
    .sort((a, b) => (a.k === b.k ? b.i - a.i : (a.k < b.k ? 1 : -1)))
    .map(x => x.s);
}
window.dlShipTab = (k) => { DL.shipTab = k; renderShip(); };

// 📥 11-14 루크: 배송요청을 운송장번호까지 엑셀로(지금 고른 상태칩 기준). PC 앱과 같은 칸.
//  엑셀 라이브러리는 누를 때만 불러온다(평소 앱 무게 그대로). 못 불러오면 CSV 로 대신.
function mLoadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((ok, no) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    sc.onload = () => window.XLSX ? ok(window.XLSX) : no(new Error('xlsx'));
    sc.onerror = () => no(new Error('xlsx'));
    document.head.appendChild(sc);
  });
}
window.dlExportXlsx = async function () {
  const rows = (DL.ship || []).filter(s => dlShipIs(s, DL.shipTab || 'all'));
  if (!rows.length) { toast('내려받을 배송요청이 없어요.'); return; }
  const head = ['요청일시', '상태', '상품명', '옵션', '수량', '받는사람', '전화번호', '주소', '배송메모', '택배사', '운송장번호', '출고일', '반품 운송장'];
  const aoa = [head].concat(rows.map(s => [
    fmtDT(s.at), String(s.status || ''), String(s.product || ''), String(s.option || ''), Number(s.qty) || 0,
    String(s.receiver || ''), String(s.phone || ''), String(s.addr || ''), String(s.memo || ''),
    String(s.courier || ''), String(s.invoice || ''), String(s.shipDate || ''), String((s.ret && s.ret.invoice) || '')
  ]));
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const base = `배송요청_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  try {
    const X = await mLoadXlsx();
    const ws = X.utils.aoa_to_sheet(aoa);
    for (let r = 1; r < aoa.length; r++) for (const c of [6, 10, 12]) {   // 전화·운송장 = 글자(앞자리 0 보존)
      const ref = X.utils.encode_cell({ r, c }); if (ws[ref]) { ws[ref].t = 's'; ws[ref].z = '@'; }
    }
    ws['!cols'] = [17, 9, 34, 14, 6, 10, 14, 44, 20, 10, 16, 11, 14].map(w => ({ wch: w }));
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, ws, '배송요청');
    X.writeFile(wb, base + '.xlsx');
  } catch (_) {   // 라이브러리 못 받으면 CSV(엑셀로 열림). 전화·운송장은 ="…" 로 감싸 0 보존
    const cell = (v, i) => { const t = String(v == null ? '' : v); return (i === 6 || i === 10 || i === 12) && t ? `="${t}"` : '"' + t.replace(/"/g, '""') + '"'; };
    const csv = '﻿' + aoa.map((r, ri) => r.map((v, i) => ri ? cell(v, i) : '"' + v + '"').join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = base + '.csv'; document.body.appendChild(a); a.click(); a.remove();
  }
  toast(`📥 ${rows.length}건 내려받기`);
};

// 선택한 상품의 구매처·구매가격·입고메모 표시
window.dlInfo = function () {
  const box = $('dlInfoBox'); if (!box) return;
  const sel = $('dlProd'); if (!sel) { box.innerHTML = ''; return; }
  const it = DL.inv[Number(sel.value)];
  if (!it) { box.innerHTML = ''; return; }
  const rows = [];
  if (it.price) rows.push(['💰 구매가격', esc(String(it.price)) + '원']);
  if (it.site)  rows.push(['🔗 구매처', /^https?:\/\//i.test(it.site)
      ? `<a href="${esc(it.site)}" target="_blank" rel="noopener">${esc(it.site)}</a>`
      : esc(it.site)]);
  if (it.memo)  rows.push(['📝 입고메모', esc(it.memo)]);
  if (it.expiry) rows.push(['📅 유통기한', esc(it.expiry) + (exNoExp(it) ? ' ' + exBadge(it) : '')]);
  box.innerHTML = rows.length
    ? `<div class="infoBox">${rows.map(r => `<div><b>${r[0]}</b><span>${r[1]}</span></div>`).join('')}</div>`
    : `<div class="infoBox muted">구매처·가격·메모가 입력되지 않은 상품이에요.</div>`;
};
window.dlSend = async function () {
  const btn = $('dlBtn'); if (btn.disabled) return;
  const it = DL.inv[Number($('dlProd').value)];
  if (!it) { alert('상품을 선택해주세요.'); return; }
  const qty = Number($('dlQty').value) || 0;
  const receiver = $('dlRcv').value.trim(), phone = $('dlPh').value.trim();
  const addr = $('dlAddr').value.trim(), memo = $('dlMemo').value.trim();
  const icebox = !!($('dlIceBox') && $('dlIceBox').checked), icepack = Number(($('dlIcePack') || {}).value || 0);
  if (qty < 1) { alert('수량을 확인해주세요.'); return; }
  if (!receiver) { alert('받는사람을 입력해주세요.'); return; }
  if (!addr) { alert('주소를 입력해주세요.'); return; }
  const pack = packOf(it.product), need = qty * pack;
  if (need > it.qty) {
    const detail = pack > 1 ? `요청 ${qty}묶음 × ${pack}개입 = ${need}개` : `요청 ${need}개`;
    if (!confirm(`현재 재고 ${it.qty}개보다 많아요.\n(${detail})\n\n그래도 요청할까요?`)) return;
  }
  // 12-04 루크: 예전 문구("배송 확인을 위해 이름을")를 받는 고객 이름으로 알아듣고 고객 이름을 적은 학생이 있었다
  //  → '수강생 본인' 이름인 걸 분명히 하고, 저장된 이름이 받는사람과 같으면 한 번 더 묻는다.
  const askMine = (why) => {
    const n = (prompt(why + '수강생님 "본인" 이름(본명)을 적어주세요.\n※ 받는 고객 이름이 아니에요! (한 번만 여쭤봐요)', '') || '').trim();
    if (n) store.set('realName', n);
  };
  if (!myName()) askMine('');
  else if (myName().replace(/\s+/g, '') === receiver.replace(/\s+/g, '')
           && !confirm(`저장된 수강생님 이름이 받는 분과 같아요 (${myName()}).\n\n본인에게 보내는 게 맞나요?\n[확인] = 맞아요  [취소] = 내 이름 다시 적기`)) askMine('');
  btn.disabled = true; btn.textContent = '보내는 중…';
  try {
    const d = await dlApi('submitShipping', {
      product: it.product, option: it.option || '', qty, receiver, phone, addr, memo, icebox, icepack
    });
    if (d && d.ok) {
      if (d.queued && !d.dup) dlApi('sqKick', {}).catch(() => {});   // ⚡ 12-08 시트에도 바로 기록(답은 안 기다림)
      toast(d.warn ? '접수했어요 (잔액 확인 필요)' : '배송요청을 보냈어요 🚚');
      viewShip();
    } else { alert((d && d.error) || '접수에 실패했어요.'); btn.disabled = false; btn.textContent = '배송요청 보내기'; }
  } catch (_) { alert('연결 오류로 보내지 못했어요.'); btn.disabled = false; btn.textContent = '배송요청 보내기'; }
};
// 배송요청 상태 분류 (취소건은 다른 칩에 안 섞이게) — 11-11
function dlShipIs(s, st) {
  const x = String(s.status || ''), c = x.indexOf('취소') >= 0;
  return st === 'cancel' ? c
       : st === 'wait' ? (!c && x.indexOf('접수') >= 0)
       : st === 'done' ? (!c && x.indexOf('발송') >= 0)
       : st === 'return' ? (!c && (x.indexOf('반품') >= 0 || !!s.ret)) : true;
}
// 서버 안내문은 줄바꿈이 있어 카드에 그대로 못 쓴다 → 첫 줄만
function dlOneLine(t){ return String(t == null ? '' : t).split('\n')[0].trim(); }
window.dlCancel = async function (at) {
  if (!confirm('이 배송요청을 취소할까요?\n\n차감된 배송비가 있으면 함께 환불돼요.')) return;
  // ⚠ 줄 번호(row)도 같이 보낸다 — 시각만 보내면 서버 시트의 날짜 형식과 달라 못 찾았다(10-08 민원). PC와 동일.
  const s = (DL.ship || []).find(x => x.at === at) || {};
  try {
    const d = await dlApi('cancelShipping', { row: s.row, at });
    if (d && d.ok) {
      // 11-14: 캐시를 버리면 전부 다시 받느라 오래 걸렸다 → 취소한 건만 '취소'로 바꿔 바로 보여주고 뒤에서 갱신
      try {
        s.status = '취소'; s.canCancel = false;
        const c = store.get(mDlCacheKey(), null);
        const t = c && c.ship && (c.ship.items || []).find(x => x.at === at);
        if (t) { t.status = '취소'; t.canCancel = false; store.set(mDlCacheKey(), c); } else store.set(mDlCacheKey(), null);
      } catch (_) {}
      alert('✅ 배송요청이 취소됐어요.\n\n' + plainName(s.product || '') + (s.qty ? ' × ' + s.qty : '') + (s.receiver ? ' → ' + s.receiver : '') + '\n\n목록에는 회색 [❌ 취소됨]으로 남아요.');
      viewShip();
    }
    else alert((d && d.error) || '취소하지 못했어요.');
  } catch (_) { alert('연결 오류로 취소하지 못했어요.'); }
};

// ↩️ 반품접수(10-23) — PC와 같은 두뇌·규칙
const RET_REASONS_M = ['단순변심', '상품 불량·파손', '오배송', '기타'];
function dlRetBoxM(s) {
  const r = s.ret; if (!r) return '';
  return `<div class="msgBox" style="margin-top:8px;font-size:12.5px"><b>↩️ ${esc(r.status)}</b> · ${esc(r.reason)} · ${esc(fmtDT(r.at))}
    ${r.invoice ? `<br>반품송장 <b>${esc(r.invoice)}</b> ${esc(r.courier || '')} <button class="btn mini ghost" onclick="navigator.clipboard&&navigator.clipboard.writeText('${esc(r.invoice)}').then(()=>toast('복사했어요'))">📋 복사</button>`
      : '<br><span class="muted">반품송장은 보통 접수 다음 날 등록돼요. 등록되면 여기에 보여요.</span>'}
    ${r.canCancel ? `<div class="row" style="margin-top:6px"><button class="btn mini ghost" onclick="dlReturnCancel('${esc(s.at)}')">반품접수 취소</button></div>` : ''}</div>`;
}
window.dlReturn = function (at) {
  const s = (DL.ship || []).find(x => x.at === at); if (!s) return;
  sheet(`<h3>↩️ 반품접수</h3>
    <div class="m" style="font-size:13px">${esc(plainName(s.product))}${s.option ? ' · ' + esc(s.option) : ''} × ${s.qty}<br>→ ${esc(s.receiver || '')} · 송장 ${esc(s.invoice || '')}</div>
    <label class="lbl">반품 사유</label><select id="retReasonM" style="width:100%">${RET_REASONS_M.map(x => `<option>${x}</option>`).join('')}</select>
    <label class="lbl">반품 수량</label><input id="retQtyM" type="number" min="1" max="${s.qty}" value="${s.qty}">
    <label class="lbl">회수할 분 (고객)</label><input id="retRecvM" type="text" value="${esc(s.receiver || '')}">
    <label class="lbl">연락처</label><input id="retPhoneM" type="text" value="${esc(s.phone || '')}">
    <label class="lbl">회수 주소</label><textarea id="retAddrM" rows="2" style="width:100%;box-sizing:border-box">${esc(s.addr || '')}</textarea>
    <label class="lbl">물류담당자에게 남길 말 (선택)</label><input id="retMemoM" type="text" placeholder="예) 고객이 박스 개봉만 함">
    <p class="muted" style="font-size:12px">접수하면 보통 다음 날 반품송장이 이 배송건에 표시돼요.</p>
    <div class="row"><button class="btn" id="retSendM" onclick="dlReturnSend('${esc(s.at)}')">↩️ 반품접수 보내기</button><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`, true);
};
window.dlReturnSend = async function (at) {
  const s = (DL.ship || []).find(x => x.at === at); if (!s) return;
  const qty = Number(($('retQtyM') || {}).value) || 0, receiver = String(($('retRecvM') || {}).value || '').trim(), addr = String(($('retAddrM') || {}).value || '').trim();
  if (qty < 1 || qty > Number(s.qty)) { alert(`반품 수량은 1~${s.qty}개로 적어주세요.`); return; }
  if (!receiver || !addr) { alert('회수할 분과 회수 주소를 적어주세요.'); return; }
  const b = $('retSendM'); if (b) { b.disabled = true; b.textContent = '보내는 중…'; }
  try {
    const d = await dlApi('requestReturn', { row: s.row, at, qty, receiver, addr, phone: String(($('retPhoneM') || {}).value || '').trim(),
      reason: ($('retReasonM') || {}).value || '', memo: String(($('retMemoM') || {}).value || '').trim() });
    if (d && d.ok) { toast('반품접수를 보냈어요'); closeSheet(true); viewShip(); return; }
    alert((d && d.error) || '반품접수에 실패했어요.');
  } catch (_) { alert('연결 오류로 보내지 못했어요. 목록에서 접수됐는지 확인해주세요.'); }
  if (b) { b.disabled = false; b.textContent = '↩️ 반품접수 보내기'; }
};
window.dlReturnCancel = async function (at) {
  const s = (DL.ship || []).find(x => x.at === at); if (!s || !s.ret) return;
  if (!confirm('이 반품접수를 취소할까요?')) return;
  try {
    const d = await dlApi('cancelReturn', { id: s.ret.id });
    if (d && d.ok) { toast('반품접수를 취소했어요'); viewShip(); }
    else alert((d && d.error) || '취소하지 못했어요.');
  } catch (_) { alert('연결 오류로 취소하지 못했어요.'); }
};

// ↩️ 구매처 반품(재고 → 구매처로 돌려보내기) — PC와 같은 두뇌·규칙
// 반품 가능 = 두뇌 5.03+ retCan(검수된 재고 + 반품 권장 안내 보낸 검수 전 물건)
function retCanOf(it) { return it.retCan != null ? Math.max(0, Number(it.retCan) || 0) : Math.max(0, (Number(it.qty) || 0) - (Number(it.pending) || 0)); }
window.srOpen = function (idx) {
  const it = (DL.inv || [])[idx]; if (!it) return;
  const can = retCanOf(it);
  window._srIt = it;
  sheet(`<h3>↩️ 구매처 반품</h3>
    <p class="muted" style="font-size:12.5px">창고의 내 재고를 구매처로 돌려보내요. 구매처에 반품 신청은 <b>직접</b> 먼저 해주세요.</p>
    <div style="font-size:12.5px;color:#8a4b00;background:#fff6e5;border:1px solid #ffd99a;border-radius:8px;padding:6px 10px;margin:6px 0">💰 1월 1일 접수분부터 <b>포장 인건비 1,000원</b>이 택배비 잔액에서 빠져요 (반품 처리될 때 한 번).</div>
    <div class="m" style="font-size:13px"><b>${esc(plainName(it.product))}${it.option ? ' · ' + esc(it.option) : ''}</b> · 반품 가능 ${can}개</div>
    <label class="lbl">반품 수량 (낱개)</label><input id="srQtyM" type="number" inputmode="numeric" min="1" max="${can}" value="${can}">
    <label class="lbl">반품 사유</label><select id="srReasonM" style="width:100%">${RET_REASONS_M.map(x => `<option>${x}</option>`).join('')}</select>
    <label class="lbl">구매처</label><input id="srToM" type="text" value="${esc(it.site || '')}" placeholder="예) G마켓 ○○상점">
    <label class="lbl">어떻게 돌려보내나요?</label>
    <select id="srMethodM" style="width:100%" onchange="$('srSendM').style.display=this.value==='send'?'':'none';$('srPickM').style.display=this.value==='send'?'none':''">
      <option value="pickup">구매처 택배기사가 가지러 와요 (회수)</option><option value="send">사무실에서 구매처 주소로 보내주세요</option></select>
    <div id="srPickM"><label class="lbl">회수 택배사 · 송장번호 (알면)</label>
      <input id="srCourierM" type="text" placeholder="예) 롯데택배"><input id="srInvM" type="text" placeholder="나중에 나오면 비워두세요" style="margin-top:6px"></div>
    <div id="srSendM" style="display:none"><label class="lbl">받는 분 · 연락처</label>
      <input id="srRecvM" type="text" placeholder="받는 분"><input id="srPhoneM" type="text" placeholder="연락처" style="margin-top:6px">
      <label class="lbl">구매처 반품 주소</label><textarea id="srAddrM" rows="2" style="width:100%;box-sizing:border-box"></textarea>
      <p class="muted" style="font-size:12px">보내는 택배비는 잔액에서 차감될 수 있어요.</p></div>
    <label class="lbl">물류담당자에게 남길 말 (선택)</label><input id="srMemoM" type="text">
    <div class="row"><button class="btn" id="srBtnM" onclick="srSend()">↩️ 반품 접수</button><button class="btn ghost" onclick="closeSheet(true)">닫기</button></div>`, true);
};
window.srSend = async function () {
  const it = window._srIt; if (!it) return;
  const can = retCanOf(it);
  const v = (id) => String(($(id) || {}).value || '').trim();
  const qty = Number(v('srQtyM')) || 0, to = v('srToM'), method = v('srMethodM') || 'pickup';
  if (qty < 1 || qty > can) { alert(`반품 수량은 1~${can}개로 적어주세요.`); return; }
  if (!to) { alert('반품할 구매처를 적어주세요.'); return; }
  const req = { product: it.product, option: it.option || '', qty, to, method, reason: v('srReasonM'), memo: v('srMemoM') };
  if (method === 'send') { Object.assign(req, { receiver: v('srRecvM'), phone: v('srPhoneM'), addr: v('srAddrM') }); if (!req.receiver || !req.addr) { alert('보낼 곳(받는 분·주소)을 적어주세요.'); return; } }
  else Object.assign(req, { courier: v('srCourierM'), invoice: v('srInvM') });
  const b = $('srBtnM'); if (b) { b.disabled = true; b.textContent = '보내는 중…'; }
  try {
    const d = await dlApi('requestStockReturn', req);
    if (d && d.ok) { toast('구매처 반품을 접수했어요'); closeSheet(true); viewShip(); return; }
    alert((d && d.error) || '접수에 실패했어요.');
  } catch (_) { alert('연결 오류로 보내지 못했어요. 재고에서 접수됐는지 확인해주세요.'); }
  if (b) { b.disabled = false; b.textContent = '↩️ 반품 접수'; }
};
window.srCancel = async function (id) {
  if (!confirm('이 구매처 반품 접수를 취소할까요?')) return;
  try {
    const d = await dlApi('cancelReturn', { id });
    if (d && d.ok) { toast('반품 접수를 취소했어요'); viewShip(); }
    else alert((d && d.error) || '취소하지 못했어요.');
  } catch (_) { alert('연결 오류로 취소하지 못했어요.'); }
};

// 검수 전 입고 자체취소 — 잘못 넣은 입고를 수강생이 스스로 물린다(루크 요청 09-10)
window.cancelInb = async function (hi) {
  const x = (DL.hist || [])[hi]; if (!x) return;
  const n = (Number(x.pack) || 1) * (Number(x.packs) || 0);
  if (!confirm(`이 입고를 취소할까요?\n\n${plainName(x.product)}${x.option ? ' · ' + x.option : ''}`
    + `\n${n ? n + '개' : ''}\n\n재고에서 빠집니다. (기록은 남아요)`)) return;
  try {
    const d = await dlApi('cancelInbound', { row: x.row, at: x.at });
    if (d && d.ok) { toast('입고를 취소했어요'); viewShip(); }
    else alert((d && d.error) || '취소하지 못했어요.');
  } catch (_) { alert('연결 오류로 취소하지 못했어요.'); }
};


// ── 앱으로 설치하기 안내 ─────────────────────────────
//   안드로이드: 브라우저가 주는 설치 이벤트를 잡아 [설치] 버튼 한 번으로 끝냄
//   아이폰    : 설치 이벤트가 없어서, 공유버튼 위치를 그림으로 안내
let deferredPrompt = null;
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  showInstallBar();
});
window.addEventListener('appinstalled', () => {
  store.set('installed', true);
  const b = $('installBar'); if (b) b.remove();
  toast('앱으로 설치됐어요 🎉');
});

function showInstallBar() {
  if (isStandalone() || store.get('installed', false)) return;   // 이미 설치됨
  if (store.get('installHideUntil', 0) > Date.now()) return;      // "나중에" 누른 경우
  if ($('installBar')) return;
  const bar = document.createElement('div');
  bar.id = 'installBar';
  bar.className = 'installBar';
  bar.innerHTML = `
    <img src="icon.png" alt="">
    <div class="t"><b>앱으로 설치하기</b><span>홈 화면에서 바로 열 수 있어요</span></div>
    <button class="btn mini" id="instGo">설치</button>
    <button class="x" id="instNo" aria-label="닫기">✕</button>`;
  document.body.appendChild(bar);
  $('instNo').onclick = () => {
    store.set('installHideUntil', Date.now() + 7 * 24 * 3600 * 1000);   // 일주일 뒤 다시
    bar.remove();
  };
  $('instGo').onclick = doInstall;
}

async function doInstall() {
  if (deferredPrompt) {                       // 안드로이드 — 원클릭
    deferredPrompt.prompt();
    try { await deferredPrompt.userChoice; } catch (_) {}
    deferredPrompt = null;
    const b = $('installBar'); if (b) b.remove();
    return;
  }
  guideInstall();                             // 아이폰 등 — 그림 안내
}
window.doInstall = doInstall;

function guideInstall() {
  const ios = isIOS();
  sheet(`<h3>📱 홈 화면에 추가하기</h3>
    <p class="muted" style="margin:0 0 12px">한 번만 하면 앱처럼 아이콘으로 열 수 있어요.</p>
    ${ios ? `
      <ol class="guide">
        <li>화면 <b>아래쪽 가운데</b>의 공유 버튼 <span class="key">⬆️</span> 를 누르세요</li>
        <li>메뉴를 <b>아래로 내려서</b> <span class="key">홈 화면에 추가</span> 를 누르세요</li>
        <li>오른쪽 위 <span class="key">추가</span> 를 누르면 끝!</li>
      </ol>
      <p class="muted" style="font-size:12.5px">※ 사파리(Safari)에서 열어야 추가할 수 있어요.</p>`
    : `
      <ol class="guide">
        <li>오른쪽 위 <span class="key">⋮</span> 를 누르세요</li>
        <li><span class="key">홈 화면에 추가</span> 또는 <span class="key">앱 설치</span> 를 누르세요</li>
        <li><span class="key">설치</span> 를 누르면 끝!</li>
      </ol>`}
    <div class="row"><button class="btn" onclick="closeSheet()">확인</button></div>`);
}

// 설치 안내 버튼은 홈 화면에도 항상 두기(배너를 닫았어도 찾을 수 있게)
function installRowHtml() {
  if (isStandalone() || store.get('installed', false)) return '';
  return `<div class="card" style="display:flex;align-items:center;gap:12px">
      <span style="font-size:26px">📱</span>
      <div style="flex:1"><b style="font-size:13.5px">앱으로 설치하기</b>
        <div class="muted" style="font-size:12px">홈 화면 아이콘으로 바로 열 수 있어요</div></div>
      <button class="btn mini" onclick="doInstall()">설치</button>
    </div>`;
}


// ── 물류담당자 메시지: 확인 눌러야 닫히는 팝업 ──────────
let MSG = { queue: [], showing: false };
const msgAck = () => store.get('dlMsgAck', {}) || {};
// '읽음' 비교값 = 답변 + 사진 장수 (PC와 같은 규칙) / 담당자 사진(누르면 새 창으로 크게) — 10-12
const mMsgSig = (q) => { const r = String(q.reply || '').trim(); const n = (q.images || []).length; return n ? r + '#img' + n : r; };
const mMsgImgs = (q) => (q.images || []).length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">` +
  q.images.map(u => `<a href="${esc(String(u).replace(/&sz=w\d+/, '&sz=w3000'))}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="답변 사진" style="max-width:100%;max-height:240px;border-radius:8px;border:1px solid #eee" onerror="this.style.display='none'"></a>`).join('') + `</div>` : '';
const msgAckSave = (m) => store.set('dlMsgAck', m);

async function checkLogisticsMessages() {
  if (!session || !BRAIN.deliveryUrl) return;
  let d;
  try { d = await dlApi('getDeliveryAlerts'); } catch (_) { return; }
  if (!d || !d.ok) return;
  const list = d.inquiries || [];
  const ack = msgAck();
  if (!store.get('dlMsgInit', false)) {          // 처음 켠 기기: 기존 메시지는 읽음 처리
    list.forEach(q => { const t = String(q.reply || '').trim(); if (t) ack[q.at] = mMsgSig(q); });
    msgAckSave(ack); store.set('dlMsgInit', true);
    return;
  }
  list.forEach(q => {
    const t = String(q.reply || '').trim();
    if (t && ack[q.at] !== mMsgSig(q) && !MSG.queue.some(x => x.at === q.at)) MSG.queue.push(q);
  });
  showNextMsg();
}

function showNextMsg() {
  if (MSG.showing || !MSG.queue.length) return;
  const q = MSG.queue[0];
  MSG.showing = true;
  const more = MSG.queue.length > 1 ? `<p class="muted" style="margin-top:10px">읽지 않은 메시지가 ${MSG.queue.length - 1}개 더 있어요. <a href="#" onclick="ackAllMsg();return false">남은 메시지 모두 확인</a></p>` : '';
  const qMsg = String(q.message || '').trim();   // 어떤 문의에 대한 답변인지 원래 질문도 보여줌
  const qBox = qMsg ? `<div class="msgQ"><b>내 문의</b><br>${nl2br(qMsg)}</div>` : '';
  const notice = !qMsg;   // 📢 물류팀이 먼저 보낸 메시지(미등록 입고 사진·재알림 등) = 중요 공지로(11-09)
  sheet(`<h3>${notice ? '📢 물류팀 중요 안내' : '💬 물류담당자 답변'}</h3>
    ${qBox}<div class="msgBox${notice ? ' msgNotice' : ''}"><b>${notice ? '꼭 확인해 주세요' : '답변'}</b><br>${nl2br(q.reply || '')}${mMsgImgs(q)}</div>${more}
    <div class="row"><button class="btn" onclick="ackMsg()">확인했어요</button></div>`, true);
}
// 👀 [확인했어요] 시각 → 두뇌 '학생 확인' 칸(대표가 봤는지 확인, 11-09). 실패해도 화면은 그대로.
const mAckServer = (ats) => { try { if (ats && ats.length) dlApi('inqAck', { ats }).catch(() => {}); } catch (_) {} };
window.ackAllMsg = function () {   // 남은 메시지 한 번에 읽음 처리
  const m = msgAck();
  MSG.queue.forEach(q => { m[q.at] = mMsgSig(q); });
  msgAckSave(m);
  mAckServer(MSG.queue.map(q => q.at));
  MSG.queue = []; MSG.showing = false;
  closeSheet(true);
};
window.ackMsg = function () {
  const q = MSG.queue.shift();
  if (q) { const m = msgAck(); m[q.at] = mMsgSig(q); msgAckSave(m); mAckServer([q.at]); }
  MSG.showing = false;
  closeSheet(true);
  if (MSG.queue.length) setTimeout(showNextMsg, 250);
};

// ══════════ 💰 마진 계산기 (묶음 → 낱개 분할 판매) ══════════
//  여러 개 들어있는 묶음을 사와서 1개(또는 몇 개)씩 나눠 파는 방식에 맞춰져 있다.
//   · bundlePrice 묶음 하나를 사는 데 실제로 나간 돈 (배송비까지 포함한 결제금액)
//   · bundleQty   그 묶음 안에 들어있는 개수
//   · sellQty     한 번 주문에 몇 개씩 보내는지 (보통 1)
//   · price       그 한 건의 판매가
//   · ship        내가 보낼 때 드는 택배비
//   · feeRate     판매 수수료 % (결제수수료 + 매출연동수수료)
function marginCalc(inp) {
  const bundlePrice = Math.max(0, Number(inp.bundlePrice) || 0);
  // 공급가에서 빠지는 포인트·할인 — 금액(원) 또는 %(12-04 루크 "포인트를 %로도"): % 면 묶음 구매가 × %
  const pointPct    = Math.min(100, Math.max(0, Number(inp.pointPct) || 0));
  const point       = pointPct ? Math.round(bundlePrice * pointPct / 100) : Math.max(0, Number(inp.point) || 0);
  const cardPct     = Math.min(100, Math.max(0, Number(inp.cardPct) || 0));   // 카드 할인 % (10-27)
  const card        = Math.round(Math.max(0, bundlePrice - point) * cardPct / 100);   // 포인트·할인 뺀 결제금액에서 카드할인
  const netBundle   = Math.max(0, bundlePrice - point - card);    // 실제로 나간 돈
  const bundleQty   = Math.max(0, Number(inp.bundleQty) || 0);
  const sellQty     = Math.max(1, Number(inp.sellQty) || 1);
  const price = Math.max(0, Number(inp.price) || 0);
  const ship  = Math.max(0, Number(inp.ship) || 0);
  const feeR  = Math.max(0, Number(inp.feeRate) || 0) / 100;

  const unitCost = bundleQty > 0 ? netBundle / bundleQty : 0;    // 개당 원가 (포인트 뺀 뒤)
  const cost = unitCost * sellQty;                               // 한 건에 나가는 원가
  const fee  = Math.round(price * feeR);                         // 판매 수수료
  const profit = price - cost - ship - fee;                      // 한 건 순이익
  const rate = price > 0 ? (profit / price) * 100 : 0;           // 마진율(판매가 대비)
  const roi  = cost  > 0 ? (profit / cost) * 100 : 0;            // 원가 대비 수익률

  const sets = sellQty > 0 ? Math.floor(bundleQty / sellQty) : 0; // 묶음 하나로 몇 건 팔 수 있나
  const leftover = bundleQty - sets * sellQty;                    // 팔고 남는 개수
  const totalProfit = sets * profit;                              // 다 팔았을 때 총 이익
  const totalRoi = netBundle > 0 ? (totalProfit / netBundle) * 100 : 0;
  return { price, bundlePrice, point, pointPct, cardPct, card, netBundle, bundleQty, sellQty, unitCost, cost, ship, fee,
           profit, rate, roi, sets, leftover, totalProfit, totalRoi };
}

// 목표 마진율(%)을 남기려면 얼마에 팔아야 하나 → 권장 판매가
//   순이익 = 판매가 − 원가 − 택배비 − 판매가×수수료율 = 판매가 × 목표율
//   → 판매가 × (1 − 수수료율 − 목표율) = 원가 + 택배비
function marginTargetPrice(inp, targetRate) {
  const bundleQty = Math.max(0, Number(inp.bundleQty) || 0);
  const sellQty   = Math.max(1, Number(inp.sellQty) || 1);
  const net = marginCalc(Object.assign({}, inp, { price: 0 })).netBundle;   // 포인트·카드할인 뺀 실제 지출
  const unitCost  = bundleQty > 0 ? (net / bundleQty) : 0;
  const cost = unitCost * sellQty;
  const ship = Math.max(0, Number(inp.ship) || 0);
  const feeR = Math.max(0, Number(inp.feeRate) || 0) / 100;
  const m    = (Number(targetRate) || 0) / 100;
  const den  = 1 - feeR - m;
  if (den <= 0) return null;                     // 수수료 + 목표마진이 100% 이상 → 불가능
  return Math.ceil(((cost + ship) / den) / 10) * 10;   // 10원 단위 올림
}
const wonFmt = (n) => (Math.round(Number(n) || 0)).toLocaleString('ko-KR');

const MG_DEF = { ship: 3000, feeRate: 6.7 };
function mgPrefs() { return Object.assign({}, MG_DEF, store.get('marginPrefs2', {}) || {}); }

function viewMargin() {
  const p = mgPrefs();
  const _mz = mgZoomGet();
  $('pane').innerHTML = `<div id="mgMWrap" style="zoom:${_mz}">
    <div class="sec" style="display:flex;align-items:center;gap:6px">💰 마진 계산기
      <span style="margin-left:auto;display:flex;align-items:center;gap:4px;font-size:12px;font-weight:600">
        <button type="button" class="btn ghost sm" onclick="mgZoomStep(-0.1)" title="작게 — 한 화면에 더 많이">－</button>
        <span id="mgZv" style="min-width:38px;text-align:center">${Math.round(_mz * 100)}%</span>
        <button type="button" class="btn ghost sm" onclick="mgZoomStep(0.1)" title="크게">＋</button></span></div>
    <div id="mgFrom" class="card mgFrom" style="display:none"></div>
    <div class="card">
      <p class="muted" style="margin:0 0 8px;font-size:12.5px"><b>여러 개 묶음으로 사와서 1개씩 나눠 파는</b> 방식에 맞춘 계산기예요.</p>
      <div class="mgSec">1️⃣ 얼마에 사오나요?</div>
      <label class="lbl">묶음 구매가 (원)</label><input id="mgBundlePrice" type="text" inputmode="numeric" placeholder="24000" oninput="mgRun()">
      <label class="lbl">묶음 수량 (개)</label><input id="mgBundleQty" type="text" inputmode="numeric" placeholder="10" oninput="mgRun()">
      <label class="lbl">포인트 · 할인 (원 또는 %)</label><div style="display:flex;gap:6px"><input id="mgPoint" type="text" inputmode="numeric" placeholder="공급가에서 빠지는 금액" oninput="mgRun()" style="flex:1;min-width:0">
        <button type="button" id="mgPointU" data-u="원" onclick="mgPointUnit(this.dataset.u === '%' ? '원' : '%'); mgRun()" style="flex:none;min-width:48px;padding:0 10px;border:1px solid #e6e8ef;border-radius:10px;background:#fff7fb;color:#c2185b;font-weight:800;cursor:pointer">원</button></div>
      <label class="lbl">카드 할인 (%)</label><input id="mgCard" type="text" inputmode="decimal" placeholder="예) 7 (없으면 비움)" oninput="mgRun()">
      <div id="mgUnit"></div>
    </div>
    <div class="card">
      <div class="mgSec">2️⃣ 얼마에 파나요?</div>
      <label class="lbl">한 번에 보낼 개수</label><input id="mgSellQty" type="text" inputmode="numeric" value="1" oninput="mgRun()">
      <label class="lbl">판매가 (원)</label><input id="mgPrice" type="text" inputmode="numeric" placeholder="6900" oninput="mgRun()">
      <label class="lbl">택배비 (원)</label><input id="mgShip" type="text" inputmode="numeric" value="${p.ship}" oninput="mgRun()">
      <label class="lbl">수수료 (%)</label><input id="mgFee" type="text" inputmode="decimal" value="${p.feeRate}" oninput="mgRun()">
    </div>
    <div id="mgOut"></div>
    <div class="sec">🎯 목표 마진율로 판매가 계산</div>
    <div class="mgTargets">${[10,15,20,25,30,40].map(t => `<button type="button" class="mgT" onclick="mgTarget(${t})">${t}%</button>`).join('')}</div>
    <div id="mgTargetOut"></div>
    <div class="card muted" style="font-size:11.5px;line-height:1.8;margin-top:12px">
      · <b>묶음 구매가</b>는 그 묶음을 받기까지 실제로 나간 돈이에요. 사올 때 낸 배송비도 넣어주세요.<br>
      · 수수료는 결제수수료 + 매출연동수수료 합계예요. 스마트스토어는 보통 <b>6.7%</b> 예요.
    </div></div>`;
  mgPointUnit(p.pointUnit === '%' ? '%' : '원');
  applyMgPrefill();
  mgRun();
}

// 🔍 계산기 크기(12-12 건의: 내리지 않고 한 화면에서 보이게) — 작게 하면 한 화면에 더 많이 들어온다. 폰마다 기억
function mgZoomGet() { const z = parseFloat(localStorage.getItem('mgZoom') || '1'); return (z >= 0.5 && z <= 1.5) ? z : 1; }
window.mgZoomStep = function (d) {
  const z = Math.max(0.5, Math.min(1.5, Math.round((mgZoomGet() + d) * 100) / 100));
  try { localStorage.setItem('mgZoom', String(z)); } catch (_) {}
  const w = $('mgMWrap'); if (w) w.style.zoom = z;
  const v = $('mgZv'); if (v) v.textContent = Math.round(z * 100) + '%';
};
// '오늘의 할인'에서 넘어온 값 채우기 (사온 값=딜 가격, 팔 값=카탈로그 최저가보다 10원 싸게)
let MG_PREFILL = null;
function applyMgPrefill() {
  if (!MG_PREFILL) return;
  const p = MG_PREFILL; MG_PREFILL = null;
  const set = (id, v) => { if (v && $(id)) $(id).value = v; };
  set('mgBundlePrice', p.bundlePrice); set('mgBundleQty', p.bundleQty || 1);
  if (p.point) mgPointUnit('원');        // 할인 탭에서 오는 포인트는 금액
  set('mgPoint', p.point); set('mgCard', p.cardPct); set('mgSellQty', p.sellQty || 1); set('mgPrice', p.price);
  set('mgFee', p.feeRate);              // 할인 탭에서 정한 수수료
  if (p.ship !== undefined && $('mgShip')) $('mgShip').value = p.ship;   // 구성 같으면 0원
  const box = $('mgFrom');
  if (box && p.name) {
    box.style.display = '';
    box.innerHTML = `🏷️ <b>오늘의 할인</b>에서 가져왔어요<div class="muted" style="margin-top:4px;font-size:12px">${esc(p.name)}</div>`
      + (p.price ? `<div class="muted" style="margin-top:4px;font-size:11.5px">팔 값은 네이버 최저가보다 10원 싸게 잡은 값이에요. 고쳐도 돼요.</div>` : '');
  }
}
// ── 내 적립 설정 (수강생마다 다름) ──────────────────
//  G마켓 '최대 적립'에는 현대카드 7% 같은 1회성 혜택이 섞여 있어서 그대로 쓰면
//  매입가가 실제보다 싸게 잡히고 마진이 부풀려진다. 각자 받는 것만 켜서 쓴다.
//  적립 제도는 마켓마다 다르다 — G마켓·옥션은 한 회사(스마일클럽)라 같이 쓰고,
//  화해는 기본 적립 5% 하나뿐이다(루크 확인 09-08). 그래서 마켓별로 따로 켠다.
const DEAL_PT = [
  { key: 'member',  rate: 5,   label: '꼭멤버 5%',      def: true,  mkt: 'ebay'   },
  { key: 'smile',   rate: 2,   label: '스마일카드 2%',   def: false, mkt: 'ebay'   },
  { key: 'hyundai', rate: 0.7, label: '꼭현대카드 0.7%', def: false, mkt: 'ebay'   },
  { key: 'hwbase',  rate: 5,   label: '기본적립 5%',     def: true,  mkt: 'hwahae' },
  // 11번가가 목록에 보여주는 '11pay 최대 N P' 는 카드 혜택까지 섞인 값이라 쓰지 않는다.
  //  루크가 정한 기준(09-09): 기본적립 0.5% 는 누구나, 11번가카드 2% 는 카드 있는 사람만.
  { key: 'st11base', rate: 0.5, label: '기본적립 0.5%',  def: true,  mkt: 'st11' },
  { key: 'st11card', rate: 2,   label: '11번가카드 2%', def: false, mkt: 'st11' },
  // 네이버+스토어 — 루크가 정한 기준(09-10): 기본적립 1% 는 누구나, 멤버십 4% 는 가입자만
  { key: 'npbase',   rate: 1,   label: '기본적립 1%',    def: true,  mkt: 'nplus' },
  { key: 'npmember', rate: 4,   label: '멤버십 적립 4%',  def: false, mkt: 'nplus' },
  // SSG — SSG머니 적립. 기준을 루크가 정할 때까지 꺼둔다(꺼짐=적립 0=보수적)
  { key: 'ssgmoney', rate: 1,   label: 'SSG머니 적립 1%', def: false, mkt: 'ssg' },
  // 쿠팡 — 로켓와우는 무료배송 혜택뿐, 표준 적립이 없다. 목록가가 곧 매입가라 적립 0(보수적).
  // 컬리(뷰티컬리) — 컬리페이/카드혜택가 없음. 목록가가 곧 매입가라 적립 0(보수적).
];
const DEAL_PT_GRP = [
  { id: 'ebay',    name: 'G마켓·옥션' },
  { id: 'hwahae',  name: '화해' },
  { id: 'st11',    name: '11번가' },
  { id: 'nplus',   name: '네이버+스토어' },
  { id: 'ssg',     name: 'SSG' },
  { id: 'coupang', name: '쿠팡' },
  { id: 'kurly',   name: '컬리' },
];
function dealPtGrpOf(market) {
  const m = String(market || '');
  if (m === '화해') return 'hwahae';
  if (m === '11번가') return 'st11';
  if (m === '네이버+스토어') return 'nplus';
  if (m === '네이버 가격비교') return 'nplus';   // 가격비교 묶음소싱(10-29) — 네이버에서 사니 적립도 네이버 기준
  if (m === 'SSG') return 'ssg';
  if (m === '쿠팡') return 'coupang';
  if (m === '컬리') return 'kurly';
  return 'ebay';
}
const DEAL_FEE_DEF = 6.7, DEAL_SHIP = 3000;
function dealFeePct() {
  const v = Number(store.get('dealFeePct', NaN));
  return (isFinite(v) && v > 0 && v < 30) ? v : DEAL_FEE_DEF;
}
window.setDealFee = function (val) {
  let v = Number(String(val).replace(/[^0-9.]/g, ''));
  if (!isFinite(v) || v <= 0 || v >= 30) v = DEAL_FEE_DEF;
  store.set('dealFeePct', v);
  renderDeals();
};
function dealPtCfg() {
  const saved = store.get('dealPointCfg', null);
  const out = {};
  DEAL_PT.forEach(p => { out[p.key] = saved && (p.key in saved) ? !!saved[p.key] : p.def; });
  return out;
}
window.toggleDealPt = function (key) {
  const c = dealPtCfg(); c[key] = !c[key];
  store.set('dealPointCfg', c);
  renderDeals();
};
function dealPtRateOf(gid) {
  const c = dealPtCfg();
  return DEAL_PT.reduce((s, p) => s + (p.mkt === gid && c[p.key] ? p.rate : 0), 0) / 100;
}
function dealPtRate(market) { return dealPtRateOf(dealPtGrpOf(market)); }
function dealPtBar() {
  const c = dealPtCfg();
  const grp = DEAL_PT_GRP.map(g => {
    const pct = (dealPtRateOf(g.id) * 100).toFixed(1).replace(/\.0$/, '');
    return `<span class="dealPtGrp"><i>${g.name} <b>${pct}%</b></i>${
      DEAL_PT.filter(p => p.mkt === g.id).map(p => `<label class="dealPtChk">
        <input type="checkbox" ${c[p.key] ? 'checked' : ''}
          onchange="toggleDealPt('${p.key}')"> ${p.label}</label>`).join('')}</span>`;
  }).join('');
  return `<div class="card dealPtBar">💳 내 적립
    ${grp}
    <span class="dealFeeBox">판매수수료
      <input type="text" inputmode="decimal" value="${dealFeePct()}"
        onchange="setDealFee(this.value)">%</span>
    <span class="dealPtNote">내가 실제로 받는 적립만 켜고, 수수료는 내 스토어 기준으로 고쳐주세요 · 이 값으로 마진을 계산해요</span></div>`;
}
function dealBuy(it) {
  const price = Number(it.price) || 0, cp = Number(it.cardPrice) || 0;
  return (cp > 0 && cp < price && cp >= price * 0.5) ? cp : price;
}
// 네이버 슈퍼적립처럼 '그 상품만 적립이 큰' 것은 목록에 적힌 적립금을 그대로 쓴다(루크 09-10).
//  판매페이지(상세) 적립금은 리뷰 적립까지 섞여 있어 쓰면 안 된다 → 수집기가 목록 값만 담아 온다.
function dealPoint(it) {
  const p = Number(it.point) || 0;
  // 네이버 가격비교 묶음소싱도 수집기가 본사 슈퍼적립을 원 단위로 담아 온다(10-30 루크)
  if ((String(it.market || '') === '네이버+스토어' || String(it.market || '') === '네이버 가격비교') && p > 0) return p;
  return Math.round(dealBuy(it) * dealPtRate(it.market));
}
// 카드 결제할인가·적립 — 상세페이지에서 못 가져왔으면 아무것도 안 보인다
function dealCardLine(it) {
  const cp = Number(it.cardPrice) || 0, pt = dealPoint(it), price = Number(it.price) || 0;
  let out = '';
  if (cp > 0 && price > 0 && cp < price) {
    const why = String(it.cardDesc || '').replace(/결제할인.*$/, '').trim();   // '스마일카드 10%' 만
    out += `<span class="dealCard2">→ ${cp.toLocaleString()}원 <i>${esc(why || '카드할인')}</i></span>`;
  }
  if (pt > 0) out += `<span class="dealPoint2">적립 ${pt.toLocaleString()}원</span>`;
  return out;
}
// 판매가는 카탈로그 최저가보다 10원 싸게 — 최저가 자리를 잡아야 실제로 팔린다
function dealSellPrice(base, it) {
  return Math.max(0, (Number(base) || 0) - (Number(it.naverUndercut) || 0));
}
// 마진은 앱에서 다시 계산한다 — 적립 설정이 사람마다 달라서 서버 값을 그대로 쓸 수 없다
// 택배비 — 사입 기준(루크 10-28: 위탁이 위험해 무조건 사무실로 받아 사입 후 발송)이라 판매 1건마다 항상 든다.
//  아래 위탁 셈법(DEAL_WITAK=true 일 때만)은 예전 기준(09-07)으로 남겨둔다.
const DEAL_WITAK = false;
// (위탁 셈법) 위탁으로 보낼 수 있으면 안 든다.
//  배수 1   → 딜 1개 그대로 위탁 → 0원
//  배수 0.5 → 딜 2개를 주문해 손님에게 바로 위탁 → 0원 (내가 받아서 합치는 게 아니다)
//  배수 4   → 4개들이를 받아 1개씩 쪼개 보내야 함 → 3,000원
//  즉, 딜을 정수 개 주문해 카탈로그 구성과 딱 맞출 수 있으면 위탁이다.
function dealShipFor(ratio) {
  const r = Number(ratio) || 0;
  if (!DEAL_WITAK || !r) return DEAL_SHIP;
  const k = 1 / r;                        // 카탈로그 1건을 채우는 데 필요한 딜 개수
  return (Math.abs(k - Math.round(k)) < 0.01 && Math.round(k) >= 1) ? 0 : DEAL_SHIP;
}
function dealMarginOf(it, base, ratio) {
  const r = Number(ratio) || 0;
  const b = Number(base) || 0;
  if (!r || b <= 0) return null;
  const sell = Math.max(0, b - (Number(it.naverUndercut) || 0));
  const net = Math.max(0, dealBuy(it) - dealPoint(it));
  return Math.round(sell - net / r - dealShipFor(r) - sell * (dealFeePct() / 100));
}
function dealMargins(it) {
  return { rep: dealMarginOf(it, it.naverRepPrice, it.ratioRep),
           unit: dealMarginOf(it, it.naverUnitPrice, it.ratioUnit) };
}
function dealBestMargin(it) {
  const m = dealMargins(it);
  const xs = [m.rep, m.unit].filter(v => v !== null);
  return xs.length ? Math.max.apply(null, xs) : null;
}
// 11-16 루크(수강생 질문 "80매 8개 사서 80매 1개로 올리는 건가요?"): 마진이 어떤 판매 방법 기준인지 풀어서 보여준다.
//  낱개 마진이 더 좋으면 = 묶음을 사서 네이버 '1개' 구성으로 나눠 판다 / 묶음 마진이 더 좋으면 = 네이버 같은 묶음 구성으로 그대로.
function dealHowSell(it) {
  const mm = dealMargins(it);
  if (mm.unit === null && mm.rep === null) return null;
  const useUnit = mm.unit !== null && (mm.rep === null || mm.unit >= mm.rep);
  const r = Number(useUnit ? it.ratioUnit : it.ratioRep) || 0;
  const repQ = Number(it.naverRepQty) || 0;
  const base = useUnit ? (Number(it.naverUnitPrice) || 0) : (Number(it.naverRepPrice) || 0);
  const mk = it.market || '오픈마켓';
  let txt;
  if (useUnit && r > 1) txt = `${mk}에서 1번 사면 네이버 <b>1개짜리 ${r}개</b>가 들어 있어요 → 네이버에 <b>1개 구성으로 올려 ${r}번</b> 나눠 파는 기준 마진이에요.`;
  else if (useUnit) txt = `${mk}에서 산 그대로 <b>1개씩</b> 파는 기준 마진이에요.`;
  else if (r > 1) txt = `${mk}에서 1번 사면 네이버 <b>${repQ || '?'}개 묶음</b> ${r}건이 나와요 → <b>${repQ || '?'}개 묶음으로 ${r}번</b> 파는 기준 마진이에요.`;
  else txt = `${mk}에서 산 그대로 <b>네이버 ${repQ || '?'}개 묶음 구성</b>으로 파는 기준 마진이에요.`;
  return { useUnit, base, txt };
}
// 11-03 루크: 마진이 마이너스(어떻게 팔아도 손해)인 상품은 목록에서 아예 뺀다 — PC와 같은 규칙
function dealIsLoss(it) { const b = dealBestMargin(it); return b !== null && b < 0; }
function dealToMargin(code) {
  const it = (DEALS.items || []).find(x => String(x.goodscode) === String(code));
  if (!it) return;
  const price = Number(it.price) || 0, cp = Number(it.cardPrice) || 0;
  const unit = Number(it.naverUnitPrice) || 0, rep = Number(it.naverRepPrice) || 0;
  MG_PREFILL = {
    name: it.name,
    bundlePrice: dealBuy(it),
    bundleQty: Number(it.dealQty) || 1,   // 딜 하나에 '네이버 1건'이 몇 개 들어있나
    point: dealPoint(it),                 // 내 적립 설정 기준
    feeRate: dealFeePct(),                // 할인 탭에서 정한 수수료 그대로
    ship: dealShipFor(Number(it.ratioUnit) || Number(it.ratioRep) || 0),
    sellQty: 1,                           // 한 번에 그 1건씩 판다
    price: dealSellPrice(unit > 0 ? unit : rep, it)
  };
  go('margin');
}
// 네이버 가격비교와 견준 줄 — 먼저 뜨는 수량과 1개 단위 딱 둘만 본다
function dealNaverLine(it) {
  const rep = Number(it.naverRepPrice) || 0, repQ = Number(it.naverRepQty) || 0;
  const unit = Number(it.naverUnitPrice) || 0;
  if (rep <= 0 && unit <= 0) return '';
  const m = dealMargins(it);
  const money = (v) => (v > 0 ? '+' : '') + v.toLocaleString() + '원';
  const row = (label, base, margin, qtyTxt) => {
    let h = `<span class="dealNvPrice">${qtyTxt} 최저 <b>${base.toLocaleString()}원</b></span>`;
    if (margin !== null && margin >= 0) h += `<span class="${margin > 0 ? 'dealWin' : 'dealLose'}">${label} ${money(margin)}</span>`;
    return `<div class="dealNvRow">${h}</div>`;
  };
  let out = '';
  if (repQ === 1 || (rep > 0 && unit === rep)) {
    out += row('낱개', rep, m.unit !== null ? m.unit : m.rep, '네이버 1개');
  } else {
    if (rep > 0) out += row('묶음', rep, m.rep, `네이버 ${repQ || '?'}개`);
    if (unit > 0) out += row('낱개', unit, m.unit, '네이버 1개');
  }
  return `<div class="dealNaver">${out}</div>`;
}


// 포인트 칸: [원]/[%] 버튼으로 고르거나 숫자 뒤에 % 를 직접 쳐도 된다(12-04)
function mgPointRead() {
  const el = document.getElementById('mgPoint'), u = document.getElementById('mgPointU');
  const raw = el ? String(el.value) : '', n = Number(raw.replace(/[^0-9.]/g, '')) || 0;
  const pct = /%/.test(raw) || (u && u.dataset.u === '%');
  return pct ? { point: 0, pointPct: n } : { point: n, pointPct: 0 };
}
window.mgPointUnit = function (u) {
  const b = document.getElementById('mgPointU'), el = document.getElementById('mgPoint'); if (!b) return;
  b.dataset.u = u; b.textContent = u === '%' ? '%' : '원';
  if (el) { el.placeholder = u === '%' ? '예) 5 → 묶음 구매가의 5%' : '빠지는 금액 (없으면 비움)'; el.inputMode = u === '%' ? 'decimal' : 'numeric'; }
};
function mgNum(id) { const el = $(id); return el ? Number(String(el.value).replace(/[^0-9.]/g, '')) || 0 : 0; }
function mgInput() {
  return Object.assign({ bundlePrice: mgNum('mgBundlePrice'), cardPct: mgNum('mgCard'), bundleQty: mgNum('mgBundleQty'),
           sellQty: mgNum('mgSellQty'), price: mgNum('mgPrice'),
           ship: mgNum('mgShip'), feeRate: mgNum('mgFee') }, mgPointRead());
}

window.mgRun = function () {
  const v = mgInput();
  store.set('marginPrefs2', { ship: v.ship, feeRate: v.feeRate, pointUnit: $('mgPointU') ? $('mgPointU').dataset.u : '원' });
  const r = marginCalc(v);
  const u = $('mgUnit');
  if (u) u.innerHTML = (v.bundlePrice && v.bundleQty)
    ? `<div class="mgUnit">개당 원가 <b>${wonFmt(r.unitCost)}원</b>
         <span class="muted">${(r.point || r.card) ? `(${wonFmt(r.bundlePrice)}${r.point ? ` − 포인트 ${r.pointPct ? r.pointPct + '% ' : ''}${wonFmt(r.point)}` : ''}${r.card ? ` − 카드 ${r.cardPct}% ${wonFmt(r.card)}` : ''})` : `${wonFmt(r.bundlePrice)}원`} ÷ ${v.bundleQty}개</span></div>`
    : `<div class="mgUnit off">묶음 구매가와 수량을 넣으면 개당 원가가 나와요.</div>`;

  const box = $('mgOut'); if (!box) return;
  if (!v.price || !v.bundleQty) { box.innerHTML = `<div class="mgHint">사온 가격과 팔 가격을 넣으면 바로 계산돼요.</div>`; return; }
  const good = r.profit > 0;
  const unitTxt = r.sellQty > 1 ? `− 매입원가 (${wonFmt(r.unitCost)}원 × ${r.sellQty}개)` : `− 매입원가 (개당)`;
  box.innerHTML = `
    <div class="mgResult ${good ? '' : 'bad'}">
      <div class="mgBig"><span>1건 순이익</span><b>${wonFmt(r.profit)}원</b></div>
      <div class="mgRate">마진율 <b>${r.rate.toFixed(1)}%</b><span class="muted"> · 원가대비 ${r.roi.toFixed(1)}%</span></div>
      ${good ? '' : `<div class="mgWarn">⚠️ 팔수록 손해예요. 판매가를 올리거나 더 싸게 사와야 해요.</div>`}
    </div>
    <div class="mgRows">
      <div><span>판매가</span><b>${wonFmt(r.price)}원</b></div>
      <div><span>${unitTxt}</span><b>${wonFmt(r.cost)}원</b></div>
      <div><span>− 택배비</span><b>${wonFmt(r.ship)}원</b></div>
      <div><span>− 수수료 (${v.feeRate}%)</span><b>${wonFmt(r.fee)}원</b></div>
      <div class="tot"><span>= 1건에 남는 돈</span><b>${wonFmt(r.profit)}원</b></div>
    </div>
    <div class="mgTotal ${r.totalProfit > 0 ? '' : 'bad'}">
      <div class="mgTotHead">📦 이 묶음 하나를 다 팔면</div>
      <div class="mgTotRow"><span>판매 가능 건수</span><b>${r.sets}건</b></div>
      <div class="mgTotRow"><span>들어간 돈${(r.point || r.card) ? ' (할인 뺀 실지출)' : ' (묶음 구매가)'}</span><b>${wonFmt(r.netBundle)}원</b></div>
      ${r.point ? `<div class="mgTotRow"><span>ㄴ 포인트${r.pointPct ? '(' + r.pointPct + '%)' : ''}로 아낀 돈</span><b>${wonFmt(r.point)}원</b></div>` : ''}
      ${r.card ? `<div class="mgTotRow"><span>ㄴ 카드할인(${r.cardPct}%)으로 아낀 돈</span><b>${wonFmt(r.card)}원</b></div>` : ''}
      <div class="mgTotRow big"><span>총 이익</span><b>${wonFmt(r.totalProfit)}원</b></div>
      <div class="mgTotRow"><span>투자금 대비 수익률</span><b>${r.totalRoi.toFixed(1)}%</b></div>
      ${r.leftover ? `<div class="mgTotNote">※ ${r.leftover}개가 남아요. 개수를 딱 나눠떨어지게 잡으면 손해가 없어요.</div>` : ''}
    </div>`;
};

window.mgTarget = function (t) {
  const v = mgInput(), box = $('mgTargetOut'); if (!box) return;
  if (!v.bundlePrice || !v.bundleQty) { box.innerHTML = `<div class="mgHint">먼저 묶음 구매가와 수량을 넣어주세요.</div>`; return; }
  const p = marginTargetPrice(v, t);
  if (!p) { box.innerHTML = `<div class="mgHint">수수료가 너무 커서 그 마진율은 나올 수 없어요.</div>`; return; }
  const chk = marginCalc(Object.assign({}, v, { price: p }));
  box.innerHTML = `<div class="mgTargetBox">마진율 <b>${t}%</b> 를 남기려면 → <b class="mgP">${wonFmt(p)}원</b> 에 파세요
      <div class="muted" style="margin-top:5px">1건에 ${wonFmt(chk.profit)}원 · 묶음 다 팔면 ${wonFmt(chk.totalProfit)}원</div>
      <button type="button" class="btn mini ghost" style="margin-top:8px" onclick="mgApply(${p})">이 가격으로 계산</button></div>`;
};
window.mgApply = function (p) { const el = $('mgPrice'); if (el) { el.value = p; mgRun(); } };

// ── 🏷️ 오늘의 할인 ───────────────────────────────────
// 강사 PC의 딜워치 수집기가 모아 올린 오픈마켓 할인정보를 보여준다.
// [알림 받기]를 켜면 앱을 꺼놔도 새 핫딜 때 폰으로 푸시가 온다(웹푸시).
let DEALS = { items: [], updatedAt: '', filter: 'all', cat: 'all' };
// 딜 카테고리 분류(PC와 동일 규칙) — category 필드 먼저, 없으면 상품명 낱말로.
const DEAL_CAT_RULES = [
  ['뷰티', /뷰티|화장품|메이크업|스킨|토너|세럼|에센스|앰플|크림|로션|마스크팩|시트마스크|클렌징|폼클|선크림|선블럭|선블록|자외선차단|틴트|립스틱|립밤|쿠션|파운데이션|섀도|마스카라|아이라이너|아이브로|향수|샴푸|린스|트리트먼트|헤어|바디워시|바디로션|스크럽|필링|미스트|괄사|프라이머|컨실러|네일|제모|왁싱|패치/i],
  ['건강식품', /유산균|프로바이오틱스|비타민|오메가|루테인|홍삼|녹용|콜라겐|영양제|효소|밀크씨슬|코큐텐|큐텐|글루타치온|마그네슘|칼슘|철분|아연|프로폴리스|보스웰리아|크릴|멀티비타|엽산|비오틴|글루코사민|밀크시슬|가르시니아|다이어트|이너뷰티|건강기능/i],
  ['식품', /간편식|즉석|라면|과자|스낵|음료|커피|녹차|홍차|우유|요거트|치즈|만두|국\b|탕\b|찌개|햇반|김치|반찬|소스|견과|아몬드|호두|떡\b|빵\b|시리얼|참치|햄\b|소시지|정육|한우|삼겹|수산|생선|새우|과일|채소|잡곡|계란|누룽지|건강즙|즙\b|사과|고구마|닭가슴살|도시락|밀키트/i],
  ['생활', /세제|섬유유연제|화장지|물티슈|기저귀|생리대|주방|세척|청소|살균|소독|방향제|탈취|칫솔|치약|가글|면도|샤워|비누|손소독|락스|밀폐용기|위생|주방세제|수세미|고무장갑|건전지/i],
];
function dealCategoryOf(it) {
  // 이름 우선(정확), 못 정하면 category 폴백. SSG '가공/건강식품' 합침라벨은 식품으로.
  const n = String((it && it.name) || '');
  for (const r of DEAL_CAT_RULES) if (r[1].test(n)) return r[0];
  const c = String((it && it.category) || '');
  if (/뷰티|화장/.test(c)) return '뷰티';
  if (/건강기능|영양제|헬스/.test(c)) return '건강식품';
  if (/가공|신선|식품|푸드|먹거리/.test(c)) return '식품';
  if (/생활|리빙|주방/.test(c)) return '생활';
  return '기타';
}
window.setDealCat = function (c) { DEALS.cat = c; renderDeals(); };
// 이미 눌러본 제품 표시 — 어디까지 봤는지 알 수 있게(루크 요청). 수집분(updatedAt) 바뀌면 초기화.
let _dealViewed = new Set(), _dealViewedAt = '';
function loadDealViewed(at) {
  try { const raw = JSON.parse(localStorage.getItem('dealViewed') || 'null');
    if (raw && raw.at === at) { _dealViewed = new Set(raw.codes || []); _dealViewedAt = at; return; } } catch (_) {}
  _dealViewed = new Set(); _dealViewedAt = at;
}
function markDealViewed(code) {
  if (!code) return;
  _dealViewed.add(String(code));
  try { localStorage.setItem('dealViewed', JSON.stringify({ at: _dealViewedAt, codes: [..._dealViewed] })); } catch (_) {}
}

function pushReady() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!window.PUSH_PUBKEY;
}
function b64ToU8(s) {
  const pad = '='.repeat((4 - s.length % 4) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}
async function pushCurrentSub() {
  try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); }
  catch (_) { return null; }
}
async function refreshPushBtn() {
  const btn = $('dealPushBtn'); if (!btn) return;
  if (!pushReady()) {
    // 아이폰은 홈 화면에 설치해야 알림 지원 (사파리 탭에선 PushManager 없음)
    btn.textContent = '📱 홈 화면에 설치하면 알림을 받을 수 있어요';
    btn.disabled = true; btn.classList.add('ghost');
    return;
  }
  const sub = await pushCurrentSub();
  btn.disabled = false;
  btn.textContent = sub ? '🔕 폰 알림 끄기 (택배·핫딜·공구)' : '🔔 폰 알림 받기 (택배·핫딜·공구)';
  btn.classList.toggle('ghost', !!sub);
}
window.toggleDealPush = async function () {
  const btn = $('dealPushBtn'); if (!btn || btn.disabled) return;
  btn.disabled = true;
  try {
    const cur = await pushCurrentSub();
    if (cur) {                                             // 끄기
      try { await api('pushSub', { sub: { endpoint: cur.endpoint }, off: true }); } catch (_) {}
      await cur.unsubscribe();
      toast('알림을 껐어요');
    } else {                                               // 켜기
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('알림 권한을 허용해야 받을 수 있어요'); await refreshPushBtn(); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(window.PUSH_PUBKEY) });
      const d = await api('pushSub', { sub: sub.toJSON() });
      if (d && d.ok) toast('좋아요! 택배·물류팀 메시지·핫딜·공구 소식을 폰으로 알려드릴게요 🔔');
      else { await sub.unsubscribe(); toast('저장에 실패했어요. 잠시 후 다시 시도해주세요.'); }
    }
  } catch (e) { toast('알림 설정에 실패했어요'); }
  await refreshPushBtn();
};
// 🔔 앱에 들어올 때마다 — 폰 알림이 꺼져 있으면 켤지 묻는다(11-16 루크). '나중에'는 이번 접속만 안 물음.
// 12-26: 폰 알림 구독을 지금 로그인한 계정으로 다시 묶음(켤 때 계정에 굳던 버그). 앱 열 때·로그인할 때마다
async function pushRelink() {
  try {
    if (!session || !session.userId || !pushReady() || Notification.permission !== 'granted') return;
    const cur = await pushCurrentSub(); if (cur) await api('pushSub', { sub: cur.toJSON() });
  } catch (_) {}
}
// 🔔 12-26 홈 '폰 알림 확인': 이 폰 알림을 켜거나(꺼져 있으면) 지금 계정으로 다시 묶고 결과를 그대로 보여줌
window.mPushFix = async function () {
  if (!pushReady()) { alert(isIOS() && !isStandalone() ? '아이폰은 홈 화면에 설치한 앱에서만 알림이 돼요.' : '이 브라우저는 폰 알림을 지원하지 않아요. 크롬으로 열어 주세요.'); return; }
  try {
    if (Notification.permission === 'denied') { alert('알림이 차단돼 있어요.\n주소창 왼쪽 자물쇠(또는 ⓘ) → 권한 → 알림 → 허용으로 바꾼 뒤 새로고침해 주세요.'); return; }
    if (Notification.permission !== 'granted') { const p = await Notification.requestPermission(); if (p !== 'granted') { toast('알림 권한을 허용해야 받을 수 있어요'); return; } }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription(), fresh = false;
    if (!sub) { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(window.PUSH_PUBKEY) }); fresh = true; }
    const d = await api('pushSub', { sub: sub.toJSON() });
    if (d && d.ok) alert('🔔 폰 알림 ' + (fresh ? '켰어요' : '확인 완료') + '\n\n이 폰은 이제 ' + (session.nickname || '') + ' (' + session.userId + ') 계정 알림을 받아요.');
    else toast('저장에 실패했어요. 잠시 후 다시 눌러 주세요.');
  } catch (e) { alert('알림 설정 실패: ' + String(e && e.message || e).slice(0, 80)); }
};
async function askPushOnOpen() {
  pushRelink();
  try {
    if (!session || !session.userId) return;
    if (sessionStorage.getItem('pushAsked')) return;
    if (!$('sheet').classList.contains('hidden')) { setTimeout(askPushOnOpen, 4000); return; }   // 다른 안내가 떠 있으면 닫힌 뒤
    sessionStorage.setItem('pushAsked', '1');
    const why = '<div class="muted" style="font-size:13px;line-height:1.6;margin:6px 0 12px">🚚 송장 등록·출고·검수 완료<br>💬 물류팀 메시지<br>🔥 핫딜 · 🤝 공동구매 소식</div>';
    if (!pushReady()) {
      if (isIOS() && !isStandalone()) {
        sheet(`<h3>🔔 폰 알림을 받으려면</h3>${why}
          <div style="font-size:13.5px;line-height:1.7">아이폰은 <b>홈 화면에 설치</b>해야 알림이 와요.<br>
          사파리 아래 <b>공유 버튼(□↑)</b> → <b>'홈 화면에 추가'</b> → 홈 화면의 셀수다 아이콘으로 들어와 주세요.</div>
          <button class="btn ghost" style="margin-top:12px" onclick="closeSheet()">나중에</button>`);
      }
      return;                                       // 그 밖에 알림을 못 쓰는 브라우저는 조용히
    }
    const curSub = await pushCurrentSub();
    if (curSub) {                                   // 이미 켜져 있음 → 지금 로그인한 계정으로 다시 묶음(12-26: 처음 켤 때 계정에 묶인 채라 다른 계정 알림이 안 오던 것)
      try { await api('pushSub', { sub: curSub.toJSON() }); } catch (_) {}
      return;
    }
    if (Notification.permission === 'denied') {
      sheet(`<h3>🔔 폰 알림이 막혀 있어요</h3>${why}
        <div style="font-size:13.5px;line-height:1.7">예전에 <b>'차단'</b>을 눌러서 여기서 다시 켤 수가 없어요.<br>
        ${isIOS() ? '아이폰 <b>설정 → 알림 → 셀수다</b>에서 알림 허용을 켜 주세요.' : '주소창 왼쪽 <b>자물쇠(또는 ⓘ) → 권한 → 알림 → 허용</b>으로 바꾼 뒤 새로고침해 주세요.'}</div>
        <button class="btn ghost" style="margin-top:12px" onclick="closeSheet()">확인</button>`);
      return;
    }
    sheet(`<h3>🔔 폰 알림을 켤까요?</h3>${why}
      <div class="muted" style="font-size:12px">앱을 안 켜 놔도 폰으로 바로 와요. 나중에 '오늘의 할인' 화면에서 끌 수 있어요.</div>
      <button class="btn" style="margin-top:12px" onclick="pushTurnOnFromAsk()">🔔 알림 켜기</button>
      <button class="btn ghost" style="margin-top:6px" onclick="closeSheet()">나중에</button>`);
  } catch (_) {}
}
window.pushTurnOnFromAsk = async function () {
  closeSheet(true);
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('알림 권한을 허용해야 받을 수 있어요'); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(window.PUSH_PUBKEY) });
    const d = await api('pushSub', { sub: sub.toJSON() });
    if (d && d.ok) toast('좋아요! 택배·물류팀 메시지·핫딜·공구 소식을 폰으로 알려드릴게요 🔔');
    else { await sub.unsubscribe(); toast('저장에 실패했어요. 잠시 후 다시 시도해주세요.'); }
  } catch (_) { toast('알림 설정에 실패했어요'); }
  try { refreshPushBtn(); } catch (_) {}
};
window.setDealFilter = function (f) { DEALS.filter = f; renderDeals(); };
window.openDeal = function (u) { if (u) window.open(u, '_blank', 'noopener'); };
// 행을 누르면 어디로 갈지 고른다 — 오픈마켓 / 네이버 카탈로그 (루크 요청)
// 🔍 11-20: AI가 '같은 제품인지 애매'로 본 상품 → 처음 열 때 한 번 확인 안내(PC와 같은 문구)
const _dealJudgeSeen = new Set();
function dealJudgeAlert(it) {
  const w = String((it && it.judgeWarn) || '').trim(); if (!w) return;
  const k = String(it.goodscode) + '|' + w; if (_dealJudgeSeen.has(k)) return; _dealJudgeSeen.add(k);
  alert('🔍 같은 제품인지 꼭 확인해 주세요\n\n이 상품은 판매처 상품과 네이버 카탈로그가 같은 제품인지 AI가 확신하지 못했어요.\n\n확인할 점: ' + w
    + '\n\n① 확인에서 판매처 화면과 네이버 가격비교 화면을 열어 크기·용량·모델이 같은지 비교한 뒤 진행해 주세요.');
}
window.openDealChoice = function (code) {
  const it = (DEALS.items || []).find(x => String(x.goodscode) === String(code));
  if (!it) return;
  markDealViewed(code);
  // 재렌더 없이 해당 행만 '봤음'으로(스크롤 유지) → 어디까지 봤는지 표시
  try { const el = document.querySelector('.dealRow2[data-code="' + code + '"]'); if (el) el.classList.add('viewed'); } catch (_) {}
  const nv = String(it.naverUrl || '').trim();
  dealJudgeAlert(it);                                    // 🔍 같은 제품인지 애매한 상품 → 먼저 안내 팝업(11-20, PC와 같이)
  if (it.locked) { openDealLocked(it); return; }
  // 12-05: 네이버 주소가 빈 '마진 남는' 상품도 찜 화면을 보여준다(예전엔 찜 버튼 없이 판매처로 바로 갔다)
  if (!nv && (it.bundle || !((dealBestMargin(it) || 0) > 0))) { window.openDeal(it.url); return; }
  const nvOpen = nv || 'https://search.shopping.naver.com/search/all?query=' + encodeURIComponent(String(it.name || '').slice(0, 60));
  // ① 확인 → ② 찜하기 → ③ 등록 (PC와 같은 순서) — 찜한 뒤엔 세 가지 확인이 ③ 링크 복사를 연다
  const max = dealClaimMax(), cnt = Number(it.claimCnt) || 0, code2 = esc(it.goodscode);
  const chks = `<label class="dealChkRow"><input type="checkbox" class="dealChk" onchange="dealCheckStep()"> 네이버 상품과 <b>같은 상품·같은 용량</b>이에요</label>
       <label class="dealChkRow"><input type="checkbox" class="dealChk" onchange="dealCheckStep()"> <b>구성 수량</b>(몇 개입·묶음)을 맞춰 봤어요</label>
       <label class="dealChkRow"><input type="checkbox" class="dealChk" onchange="dealCheckStep()"> 오픈마켓 <b>배송비·실제 결제가</b>를 확인했어요</label>`;
  const m = dealBestMargin(it), unit = Number(it.naverUnitPrice) || 0, rep = Number(it.naverRepPrice) || 0;
  const how = dealHowSell(it);
  const sell = dealSellPrice(how && how.base > 0 ? how.base : (unit > 0 ? unit : rep), it);   // 마진 기준과 같은 구성의 값(11-16)
  const al = it.claimed ? dealClaimAlert((DEALS.myClaims || []).find(c => String(c.goodscode) === String(it.goodscode) && c.market === it.market) || { market: it.market, goodscode: it.goodscode, margin: m, price: it.price }) : '';
  const step2 = it.claimed
    ? `<div class="dealStepDone">✅ 찜 완료 — 내 자리예요 (${cnt}/${max}명)</div>
       <button class="btn ghost" style="margin-top:6px;padding:7px" onclick="dealUnclaim('${esc(it.market || '')}','${code2}')">찜 풀기</button>`
    : `${chks}
       <button class="btn" id="dealClaimBtn" disabled style="margin-top:8px" onclick="dealClaim('${code2}')">🙋 찜하기 (선착순 ${max}명 · 지금 ${cnt}명)</button>
       <div class="muted" style="font-size:11.5px;margin-top:4px">세 가지를 다 확인해야 찜할 수 있어요. ${max}명이 차면 찜한 분 화면에만 남아요.</div>
       ${DEALS.myQuota ? `<div class="dealQuota">${dealQuotaText()}</div>` : ''}`;
  sheet(`<h3>🧭 이 상품 올려보기</h3>
    <p class="muted" style="margin:6px 0 10px;line-height:1.6">${esc(String(it.name || '').slice(0, 70))}
      ${m !== null ? `<br><b style="color:${m > 0 ? '#1e7a46' : '#c0392b'}">예상 마진 ${(m > 0 ? '+' : '') + m.toLocaleString()}원</b>` : ''}${dealNewbie(it) ? ' <span class="tagNewbie">⭐ 초보 추천</span>' : ''}</p>
    ${how ? `<div class="muted" style="font-size:12.5px;line-height:1.7;margin:-4px 0 10px;padding:8px 10px;background:#f4f8ff;border-radius:8px">📦 ${how.txt}</div>` : ''}
    ${al ? `<div class="dealClaimAlert" style="margin-bottom:10px">⚠ ${esc(al)}</div>` : ''}
    ${it.judgeWarn ? `<div class="dealClaimAlert" style="margin-bottom:10px">🔍 <b>같은 제품인지 꼭 확인하세요</b> — ${esc(it.judgeWarn)}</div>` : ''}
    <div class="dealStep"><div class="dealStepT">① 확인</div>
      <button class="btn ghost" style="padding:8px" onclick="openDeal('${esc(it.url)}')">🛒 ${esc(it.market || '오픈마켓')}에서 보기</button>
      <button class="btn ghost" style="margin-top:6px;padding:8px" onclick="openDeal('${esc(nvOpen)}')">🟢 네이버 가격비교 ${nv ? '보기' : '검색'}</button></div>
    <div class="dealStep"><div class="dealStepT">② 찜하기</div>${step2}</div>
    <div class="dealStep${it.claimed ? '' : ' dealStepOff'}"><div class="dealStepT">③ 등록</div>
      ${it.claimed ? `${chks}
      ${nv ? `<button class="btn" id="dealCopyBtn" disabled style="margin-top:8px" onclick="dealCopyCatalog('${esc(nv)}')">📋 카탈로그 링크 복사</button>`
        : `<div class="dealClaimAlert" style="margin-top:8px">이 상품은 네이버 카탈로그 주소가 없어요. 위 [🟢 네이버 가격비교 검색]에서 같은 상품을 찾아 그 주소를 복사해 주세요.</div>`}
      <div class="muted" style="font-size:11.5px;margin-top:4px">① 확인에서 세 가지를 다 확인해야 복사할 수 있어요.</div>
      <div class="muted" style="font-size:12px;line-height:1.7;margin-top:6px">등록은 <b>PC 자동등록 프로그램(크롬 확장)</b>의 <b>[대량등록]</b> 칸에 이 링크를 붙여넣어 해요. 찜은 PC 앱 '내 찜'에도 그대로 있으니 PC에서 복사해도 돼요.${sell > 0 ? `<br>권장 판매가 <b>${sell.toLocaleString()}원</b>` : ''}</div>`
      : `<div class="muted" style="font-size:12px">찜을 하면 열려요.</div>`}</div>
    <button class="btn ghost" style="margin-top:4px" onclick="closeSheet()">← 할인 목록으로 돌아가기</button>`);
};
// 🔒 잠긴 상품 — 상품명·링크는 찜해야 열린다(루크 11-01). 마진·가격·판매처 수만 보고 고른다.
function openDealLocked(it) {
  const max = dealClaimMax(), cnt = Number(it.claimCnt) || 0, m = dealBestMargin(it), malls = Number(it.naverMalls) || 0;
  sheet(`<h3>🔒 찜하면 열리는 상품</h3>
    <p class="muted" style="margin:6px 0 10px;line-height:1.7">
      ${m !== null ? `<b style="color:${m > 0 ? '#1e7a46' : '#c0392b'}">예상 마진 ${(m > 0 ? '+' : '') + m.toLocaleString()}원</b>` : ''}${dealNewbie(it) ? ' <span class="tagNewbie">⭐ 초보 추천</span>' : ''}<br>
      ${esc(it.market || '')}${it.price ? ` · 매입 ${Number(it.price).toLocaleString()}원` : ''}${it.category ? ` · ${esc(it.category)}` : ''}${malls ? ` · 네이버 판매처 ${malls}곳` : ''}</p>
    <div class="dealStep"><div class="dealStepT">① 찜하기</div>
      <div class="muted" style="font-size:12.5px;line-height:1.7">모두에게 공평하도록 마진 남는 상품은 <b>찜한 분(선착순 ${max}명)께만</b> 상품명과 링크가 열려요.<br>
        확인해보고 안 맞으면 '찜 풀기'를 하면 돼요. <b>단, 오늘 새 찜 개수는 돌아오지 않아요.</b></div>
      <button class="btn" id="dealClaimBtn" style="margin-top:8px" onclick="dealClaim('${esc(it.goodscode)}')">🙋 찜하고 상품 보기 (지금 ${cnt}/${max}명)</button>
      ${DEALS.myQuota ? `<div class="dealQuota">${dealQuotaText()}</div>` : ''}</div>
    <div class="dealStep dealStepOff"><div class="dealStepT">② 확인 → ③ 등록</div><div class="muted" style="font-size:12px">찜을 하면 열려요.</div></div>
    <button class="btn ghost" style="margin-top:4px" onclick="closeSheet()">← 할인 목록으로 돌아가기</button>`);
}
// ── 🙋 찜하기 · ⭐ 초보 추천 (PC와 같은 규칙) ──
//  상품마다 선착순 3명(두뇌가 셈) · 3명이 차면 찜한 사람에게만 보인다(두뇌가 남의 목록에서 뺀다).
function dealClaimMax() { return Number(DEALS.claimMax) || 3; }
// 📋 찜 규칙 안내(11-03 루크) — 숫자는 두뇌 '딜찜설정' 탭 값(claimRule), 없으면 기본값 — PC와 같은 문구
// 찜 유지 기간 문구 — 기간 1이면 '오늘 밤 12시까지'
function dealHoldText(q) { const dd = (q && q.days) || 1; return dd <= 1 ? '오늘 밤 12시까지' : dd + '일 동안'; }
function dealRuleHtml(d) {
  const r = (d && d.claimRule) || {}, q = (d && d.myQuota) || {};
  const n = (v, x) => (v === undefined || v === null || v === '') ? x : Number(v);
  const per = Number(d && d.claimMax) || 3, held = n(r.held, n(q.heldMax, 3)), daily = n(r.daily, n(q.todayMax, 3));
  const nb = n(r.newbie, n(q.newbieMax, 2)), days = n(r.days, n(q.days, 1));
  const nbM = n(r.nbMargin, 3000), nbS = n(r.nbMalls, 10);
  return `<details class="dealRule"><summary>📋 찜 규칙 안내 (눌러서 보기)</summary><ul>
    <li><b>상품당 ${per}명</b> — 한 상품은 선착순 ${per}명까지 찜할 수 있어요. 다 차면 찜한 분 화면에만 보여요.</li>
    ${days <= 1
      ? `<li><b>매일 ${daily}개</b> — 하루에 ${daily}개까지 찜할 수 있고, <b>밤 12시에 모두 풀려서</b> 다음 날 다시 ${daily}개를 찜할 수 있어요. (할인 상품이 매일 바뀌니까요) 찜했다가 풀어도 1개로 세요.</li>`
      : `<li><b>한 번에 ${held}개</b> — 한 사람이 동시에 갖고 있을 수 있는 찜은 최대 ${held}개예요.</li>
    <li><b>하루 ${daily}개</b> — 하루(자정 기준)에 새로 찜할 수 있는 개수예요. 찜했다가 풀어도 1개로 세요.</li>
    <li><b>찜 기간 ${days}일</b> — ${days}일이 지나면 저절로 풀려서 다른 분이 찜할 수 있어요.</li>`}
    <li><b>같은 상품은 한 번만</b> — 예전에 찜했던 상품(풀었거나 기간이 끝난 것 포함)은 다시 찜할 수 없어요.</li>
  </ul></details>`;
}
//  ⭐ 초보 추천은 11-18 루크 지시로 없앰(PC와 같이) — 옛 두뇌가 newbie 를 보내도 화면엔 안 띄운다.
function dealNewbie(it) { return false; }
function dealQuotaText() {
  const q = DEALS.myQuota; if (!q) return '';
  return `내 찜 <b>${q.held}/${q.heldMax}</b> · 오늘 새 찜 <b>${q.today}/${q.todayMax}</b>`;
}
function dealClaimTags(it) {
  let b = '';
  if (dealNewbie(it)) b += `<span class="tagNewbie">⭐ 초보 추천</span>`;
  if (it.judgeWarn) b += `<span class="tagClaim">🔍 동일제품 확인</span>`;
  if (it.claimed) b += `<span class="tagMine">🙋 내가 찜</span>`;
  else if (Number(it.claimCnt) > 0) b += `<span class="tagClaim">🙋 ${Number(it.claimCnt)}/${dealClaimMax()}명</span>`;
  return b;
}
function dealFind(market, code) {
  return (DEALS.items || []).find(x => String(x.goodscode) === String(code) && String(x.market || '') === String(market || '')) || null;
}
// 찜한 뒤 마진이 바뀌면 '판매 중지'가 아니라 '마진변동을 확인하세요'로 알린다(루크 10-31)
function dealClaimAlert(c) {
  const cur = dealFind(c.market, c.goodscode);
  if (!cur) return '할인이 끝났거나 목록에서 내려갔어요. 마진변동을 확인하세요.';
  const now = dealBestMargin(cur), was = (c.margin === null || c.margin === undefined) ? null : Number(c.margin);
  const won = (n) => (n > 0 ? '+' : '') + Number(n).toLocaleString() + '원';
  if (now !== null && was !== null && (Math.abs(now - was) >= 1000 || (now <= 0 && was > 0)))
    return `마진변동을 확인하세요. 찜할 때 ${won(was)} → 지금 ${won(now)}`;
  if (Number(c.price) > 0 && Number(cur.price) > 0 && Number(cur.price) !== Number(c.price))
    return `매입가가 바뀌었어요(${Number(c.price).toLocaleString()} → ${Number(cur.price).toLocaleString()}원). 마진변동을 확인하세요.`;
  return '';
}
function dealMyClaimsHtml() {
  const my = DEALS.myClaims || [];
  if (!my.length) return `<div class="empty">아직 찜한 상품이 없어요.<br>마음에 드는 상품을 ① 확인 → ② 찜하기 → ③ 등록 순서로 해보세요.</div>`;
  return my.map(c => {
    const al = dealClaimAlert(c), cur = dealFind(c.market, c.goodscode);
    return `<div class="card dealRow2${al ? ' dealAlertRow' : ''}" ${cur ? `onclick="openDealChoice('${esc(c.goodscode)}')"` : ''}>
      <span class="dealPct2 none">🙋</span>
      <div class="dealBody">
        <div class="dealNm">${esc(c.name)}</div>
        <div class="dealMt">${c.market ? `<span class="tagMkt">${esc(c.market)}</span>` : ''}${c.at ? ` <span class="muted" style="font-size:11px">찜 ${esc(c.at)}</span>` : ''}</div>
        ${al ? `<div class="dealClaimAlert">⚠ ${esc(al)}</div>` : ''}
      </div>
      <span class="dealAct"><button class="chip" onclick="event.stopPropagation();dealUnclaim('${esc(c.market)}','${esc(c.goodscode)}')">찜 풀기</button></span>
    </div>`;
  }).join('');
}
window.dealCheckStep = function () {
  const n = document.querySelectorAll('.dealChk:checked').length, all = document.querySelectorAll('.dealChk').length;
  const b = $('dealClaimBtn'); if (b) b.disabled = n < all;
  const c = $('dealCopyBtn'); if (c) c.disabled = n < all;
};
window.dealClaim = async function (code) {
  const it = (DEALS.items || []).find(x => String(x.goodscode) === String(code));
  if (!it) return;
  const b = $('dealClaimBtn'); if (b) { b.disabled = true; b.textContent = '찜하는 중...'; }
  try {
    const d = await api('dealClaim', { market: it.market || '', goodscode: it.goodscode, margin: dealBestMargin(it) });
    if (d && d.quota) DEALS.myQuota = d.quota;
    if (d && d.ok) {
      // 🔒 잠겨 있던 상품이면 두뇌가 진짜 상품명·링크를 같이 보내준다 → 그대로 갈아 끼운다
      if (d.item) { const was = it.locked; Object.assign(it, d.item); it.locked = false; if (was) markDealViewed(it.goodscode); }
      it.claimed = true; it.claimCnt = d.claimCnt || it.claimCnt;
      const my = (DEALS.myClaims = DEALS.myClaims || []);
      if (!my.some(c => String(c.goodscode) === String(it.goodscode) && c.market === it.market))
        my.unshift({ market: it.market, goodscode: it.goodscode, name: it.name, price: it.price, naverUrl: it.naverUrl, margin: dealBestMargin(it), newbie: !!it.newbie, at: '' });
      toast('찜했어요! 상품명과 링크가 열렸어요');
      openDealChoice(it.goodscode); return;
    }
    alert((d && d.error) || '찜하지 못했어요.');
    if (d && d.full) { DEALS.items = (DEALS.items || []).filter(x => x !== it); closeSheet(); renderDeals(); return; }
    if (d && d.reason) { openDealChoice(code); return; }   // 한도에 걸림 — 이유는 위 알림, 남은 개수 표시를 새로
  } catch (e) { alert('연결 오류로 찜하지 못했어요. 잠시 뒤 다시 눌러주세요.'); }
  if (b) { b.disabled = false; b.textContent = '🙋 찜하기'; }
};
window.dealUnclaim = async function (market, code) {
  const days = (DEALS.myQuota || {}).days || 1;
  if (!confirm(`찜을 풀까요? 자리가 다른 분께 넘어가요.\n\n· 오늘 새 찜 개수는 돌아오지 않아요\n· 이 상품은 ${days <= 1 ? '오늘은' : days + '일 동안'} 다시 찜할 수 없어요`)) return;
  try {
    const d = await api('dealUnclaim', { market, goodscode: code });
    if (d && d.quota) DEALS.myQuota = d.quota;
    if (d && d.ok) {
      const it = dealFind(market, code); if (it) { it.claimed = false; it.claimCnt = Math.max(0, (Number(it.claimCnt) || 1) - 1); }
      DEALS.myClaims = (DEALS.myClaims || []).filter(c => !(String(c.goodscode) === String(code) && c.market === market));
      toast('찜을 풀었어요');
    }
  } catch (_) { alert('연결 오류'); }
  closeSheet(); renderDeals();
};
window.dealCopyCatalog = function (url) {
  const u = String(url || '').trim(); if (!u) return;
  const done = () => toast('카탈로그 링크를 복사했어요');
  try { navigator.clipboard.writeText(u).then(done, () => prompt('아래 링크를 복사하세요', u)); }
  catch (_) { prompt('아래 링크를 복사하세요', u); }
};
// 찜한 상품 마진이 바뀌면 수집분마다 한 번만 알린다(앱 안 알림)
function dealClaimNotify() {
  const at = String(DEALS.updatedAt || '');
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem('dealClaimAlertSeen') || '{}') || {}; } catch (_) { seen = {}; }
  let n = 0;
  (DEALS.myClaims || []).forEach(c => {
    if (!dealClaimAlert(c)) return;
    const k = `${c.market}|${c.goodscode}`;
    if (seen[k] === at) return;
    seen[k] = at; n++;
  });
  if (n) toast(`🙋 찜한 상품 ${n}개 — 마진변동을 확인하세요 (내 찜)`);
  try { localStorage.setItem('dealClaimAlertSeen', JSON.stringify(seen)); } catch (_) {}
}
// ── 📦 공급처 특가 매입 알림(12-08): 택배관리 재고 이름을 같이 보내 '내 재고 상품'이 특가에 떴는지 받는다(PC와 같음) ──
let _mDealInv = null, _mDealInvLoading = false;
function mDealInvItems() {
  if (DL && DL.inv && DL.inv.length) return DL.inv;
  const c = store.get(mDlCacheKey(), null);
  return (c && c.inv && c.inv.items) || (_mDealInv || []);
}
function mDealStockNames() {
  const items = mDealInvItems();
  if (!items.length && !_mDealInvLoading && BRAIN.deliveryUrl && session) {   // 재고관리를 안 열었으면 뒤에서 한 번 받아 둔다
    _mDealInvLoading = true;
    dlApi('getInventory').then(d => { if (d && d.ok && (d.items || []).length) { _mDealInv = d.items; refreshDealsQuietly(true); } }).catch(() => {});
  }
  return [...new Set(items.map(x => String(x.product || '').trim()).filter(Boolean))].slice(0, 1500);
}
const dealsApi = () => api('getDeals', { stock: mDealStockNames() });
function dealStockLine(it) {
  if (!it.stock) return '';
  const s = it.stockName ? (mDealInvItems().find(x => String(x.product || '').trim() === it.stockName) || { product: it.stockName }) : null;
  if (!s) return `<div class="dealStockLine">📦 내 창고 재고와 같은 상품 — 찜하면 상품명이 열려요</div>`;
  return `<div class="dealStockLine">📦 내 재고 <b>${esc(plainName(s.product))}</b>${s.price ? ` · 내 공급가 ${esc(String(s.price))}` : ''}${s.qty != null ? ` · 남은 ${Math.max(0, Number(s.qty) || 0)}개` : ''}</div>`;
}
function dealStockToast() {   // 새로 뜬 '내 재고 특가'가 있으면 한 번 알려 준다(같은 상품은 7일에 한 번)
  const xs = (DEALS.items || []).filter(x => x.stock && !x.bundle && !dealIsLoss(x)); if (!xs.length) return;
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem('dealStockSeen') || '{}') || {}; } catch (_) { seen = {}; }
  const cutoff = Date.now() - 7 * 86400000; Object.keys(seen).forEach(k => { if (seen[k] < cutoff) delete seen[k]; });
  let n = 0; xs.forEach(it => { const k = `${it.market}|${it.goodscode}`; if (!seen[k]) { seen[k] = Date.now(); n++; } });
  if (n) toast(`📦 내 재고 상품 ${n}개가 오늘 특가예요 (📦 내 재고)`);
  try { localStorage.setItem('dealStockSeen', JSON.stringify(seen)); } catch (_) {}
}
// 캐시로 먼저 띄운 뒤 뒤에서 새로 받아온다. 내용이 그대로면 화면을 건드리지 않는다
async function refreshDealsQuietly(force) {
  let d = null;
  try { d = await dealsApi(); } catch (_) { return; }
  if (!d || !d.ok) return;
  if (!d.items || !d.items.length) return;        // 빈 목록(콜드 스타트)은 무시 — 보던 목록을 지우지 않는다
  const changed = force || String(d.updatedAt || '') !== String(DEALS.updatedAt || '');
  DEALS.items = d.items || []; DEALS.updatedAt = d.updatedAt || ''; DEALS.myClaims = d.myClaims || []; DEALS.claimMax = d.claimMax || 3; DEALS.myQuota = d.myQuota || null;
  if (changed && document.getElementById('dealListMark')) renderDeals();
}

async function viewDeals() {
  // 한 번 받아둔 게 있으면 기다리지 않고 바로 보여준다(딜은 하루 한 번 모인다)
  if (DEALS.items && DEALS.items.length) { renderDeals(); refreshDealsQuietly(); return; }
  loading();
  // 두뇌가 차가우면 404 오류나 빈 목록(딜 0개)이 오기도 한다 → 최대 3번까지 다시 시도
  let d = null, err = '';
  for (let i = 0; i < 3; i++) {
    try { d = await dealsApi(); }
    catch (e) { err = (e && e.message) ? e.message : '연결이 불안정해요.'; d = null; }
    if (d && d.ok && d.items && d.items.length) { err = ''; break; }   // 정상(딜 있음)
    if (i < 2) { await new Promise(r => setTimeout(r, 1500)); }        // 오류·빈목록이면 잠시 뒤 재시도
  }
  if (err && (!d || !d.ok)) {
    $('pane').innerHTML = `<div class="empty">${esc(err)}<br><br><button onclick="viewDeals()">다시 시도</button></div>`;
    return;
  }
  if (!d || !d.ok) {
    $('pane').innerHTML = `<div class="empty">아직 준비 중이에요.<br>강사가 할인정보를 채우면 여기에 표시됩니다.</div>`;
    return;
  }
  if (!d.items || !d.items.length) {
    // 두뇌가 차가워 빈 목록이 온 경우(보통 잠시 뒤 정상) — 보던 캐시가 있으면 지우지 않는다
    if (DEALS.items && DEALS.items.length) { renderDeals(); return; }
    $('pane').innerHTML = `<div class="empty">할인정보를 불러오는 중이에요.<br>잠시 뒤에 다시 눌러주세요.<br><br><button onclick="viewDeals()">다시 시도</button></div>`;
    return;
  }
  DEALS.items = d.items || []; DEALS.updatedAt = d.updatedAt || ''; DEALS.myClaims = d.myClaims || []; DEALS.claimMax = d.claimMax || 3; DEALS.myQuota = d.myQuota || null;
  renderDeals();
  dealClaimNotify();
  dealStockToast();
}
function renderDeals() {
  const items = DEALS.items;
  const at = String(DEALS.updatedAt || '');
  if (_dealViewedAt !== at) loadDealViewed(at);   // 수집분 바뀌면 본 기록 초기화
  let h = `<div class="sec" style="margin-top:2px">🏷️ 오늘의 할인${DEALS.updatedAt ? ` <span class="muted" style="font-weight:400;font-size:12px">· ${esc(DEALS.updatedAt)}</span>` : ''}</div>
    <button class="btn dealPush" id="dealPushBtn" onclick="toggleDealPush()">🔔 핫딜 알림 받기</button>`;
  if (!items.length) {
    h += `<div class="empty">아직 등록된 할인정보가 없어요.</div>`;
    $('pane').innerHTML = h; refreshPushBtn(); return;
  }
  const plain = items.filter(x => !x.bundle && !dealIsLoss(x));   // 마이너스 마진은 숨김(11-03)
  const bundles = items.filter(x => x.bundle);
  const nHot = plain.filter(x => x.hot).length, nLow = plain.filter(x => x.low).length;
  const chip = (f, t) => `<button class="chip ${DEALS.filter === f ? 'on' : ''}" onclick="setDealFilter('${f}')">${t}</button>`;
  h += `<span id="dealListMark" hidden></span>`;   // 아직 목록을 보고 있는지 판단용
  const nWin = plain.filter(x => (dealBestMargin(x) || 0) > 0).length;
  h += dealPtBar();
  const nNew = plain.filter(dealNewbie).length, myN = (DEALS.myClaims || []).length;
  const myAlert = (DEALS.myClaims || []).filter(c => dealClaimAlert(c)).length;
  h += `<div class="dealSteps">마진 남는 상품은 <b>🔒 찜한 분(선착순 ${dealClaimMax()}명)께만 상품명·링크가 열려요.</b> 누르면 <b>찜하기 → 확인 → 등록</b> 순서로 안내해요.</div>` + dealRuleHtml(DEALS);
  const nStock = plain.filter(x => x.stock).length;
  const nTrend = plain.filter(x => x.trend || x.trendHot).length;   // 🚀 12-08 뜨는 상품
  if (nStock && DEALS.filter !== 'stock') h += `<div class="dealStockBar" onclick="setDealFilter('stock')">📦 <b>내 재고 상품 ${nStock}개</b>가 오늘 특가예요 <u>보기</u></div>`;
  h += `<div class="chips" style="margin:10px 0">${chip('all', `전체 ${plain.length}`)}${nStock ? chip('stock', `📦 내 재고 ${nStock}`) : ''}${nTrend ? chip('trend', `🚀 뜨는 키워드 ${nTrend}`) : ''}${nNew ? chip('newbie', `⭐ 초보 추천 ${nNew}`) : ''}${chip('mine', `🙋 내 찜 ${DEALS.myQuota ? `${DEALS.myQuota.held}/${DEALS.myQuota.heldMax}` : myN}${myAlert ? ` ⚠${myAlert}` : ''}`)}${chip('hot', `🔥 핫딜 ${nHot}`)}${nLow ? chip('low', `📉 최저가 ${nLow}`) : ''}${nWin ? chip('win', `💰 마진 ${nWin}`) : ''}${bundles.length ? chip('bundle', `📦 모음전 ${bundles.length}`) : ''}</div>`;
  // 카테고리 필터 — 있는 것만(개수와 함께)
  const CAT_ORDER = ['뷰티', '건강식품', '식품', '생활', '기타'];
  const catCount = {};
  plain.forEach(x => { const cc = dealCategoryOf(x); catCount[cc] = (catCount[cc] || 0) + 1; });
  const catChip = (c, t) => `<button class="chip ${DEALS.cat === c ? 'on' : ''}" onclick="setDealCat('${c}')">${t}</button>`;
  const catChips = [catChip('all', '전체')].concat(
    CAT_ORDER.filter(c => catCount[c]).map(c => catChip(c, `${c} ${catCount[c]}`))).join('');
  h += `<div class="chips" style="margin:-2px 0 10px">${catChips}</div>`;
  let list = plain;
  if (DEALS.filter === 'hot') list = plain.filter(x => x.hot);
  if (DEALS.filter === 'stock') list = plain.filter(x => x.stock);
  if (DEALS.filter === 'trend') list = plain.filter(x => x.trend || x.trendHot);
  if (DEALS.filter === 'low') list = plain.filter(x => x.low);
  if (DEALS.filter === 'bundle') list = bundles;
  if (DEALS.filter === 'win') list = plain.filter(x => (dealBestMargin(x) || 0) > 0)
    .sort((a, b) => (dealBestMargin(b) || 0) - (dealBestMargin(a) || 0));
  if (DEALS.filter === 'newbie') list = plain.filter(dealNewbie)
    .sort((a, b) => (dealBestMargin(b) || 0) - (dealBestMargin(a) || 0));
  if (DEALS.cat !== 'all') list = list.filter(x => dealCategoryOf(x) === DEALS.cat);
  if (DEALS.filter === 'mine') {
    const q = DEALS.myQuota;
    h += (q ? `<div class="dealQuota">${dealQuotaText()}</div>` : '')
      + `<p class="muted" style="margin:2px 0 8px;font-size:12px">찜한 상품은 ${dealHoldText(q)} 내 자리로 잡혀 있어요. 마진이 바뀌면 ⚠ 표시가 떠요.<br>모두에게 공평하도록 ${(q ? q.days : 1) <= 1 ? `매일 ${q ? q.todayMax : 3}개` : `한 번에 ${q ? q.heldMax : 3}개 · 하루 ${q ? q.todayMax : 3}개`} 찜할 수 있어요.</p>`
      + `<button class="btn ghost" style="margin:0 0 8px;padding:8px" onclick="viewDealHistory()">📜 지난 찜 기록 전체 보기</button>` + dealMyClaimsHtml();   // 11-05
    $('pane').innerHTML = h; refreshPushBtn(); return;
  }
  h += list.slice(0, 100).map(it => `
    <div class="card dealRow2${_dealViewed.has(String(it.goodscode)) ? ' viewed' : ''}" data-code="${esc(it.goodscode)}" onclick="openDealChoice('${esc(it.goodscode)}')">
      <span class="dealPct2${it.discountPct ? '' : ' none'}">${it.discountPct ? it.discountPct + '%' : '-'}</span>
      <div class="dealBody">
        <div class="dealNm${it.locked ? ' dealLocked' : ''}">${esc(it.name)}${it.locked && it.category ? ` <i>· ${esc(it.category)}</i>` : ''}</div>
        <div class="dealMt"><b>${it.price ? Number(it.price).toLocaleString() + '원' : ''}</b>${dealCardLine(it)}
          ${it.market ? `<span class="tagMkt">${esc(it.market)}</span>` : ''}
          ${it.stock ? `<span class="tagStock">📦 내 재고</span>` : ''}${it.trend ? `<span class="tagTrend">🚀 뜨는: ${esc(it.trend)}</span>` : (it.trendHot ? `<span class="tagTrend">🚀 뜨는 키워드</span>` : '')}${it.low ? `<span class="tagLow">📉 3개월 최저가</span>` : (it.hot ? `<span class="tagHot">🔥 핫딜</span>` : '')}${dealClaimTags(it)}
        </div>
        ${dealNaverLine(it)}${dealStockLine(it)}
      </div>
      <span class="dealAct">
        <button class="dealCalc" onclick="event.stopPropagation();dealToMargin('${esc(it.goodscode)}')">💰</button>
        <span class="dealArw">›</span>
      </span>
    </div>`).join('');
  h += `<div class="card muted" style="font-size:12.5px;line-height:1.7;margin-top:10px">
    가격·할인율은 수집 시점 기준이에요. 상품을 누르면 판매 페이지로 이동합니다.<br>
    소싱·판매가 조사에 활용해보세요 💪</div>`;
  $('pane').innerHTML = h;
  refreshPushBtn();
}

// ── 미수금(마이너스 잔액) 안내 ────────────────────────
//  앱을 켤 때 잔액이 마이너스면 화면 전체를 덮는 안내가 뜨고 '충전하기'로만 닫힌다.
//  입금 확인은 담당자가 하니 시간이 걸린다 → 충전 페이지를 열어주기만 하면 바로 닫는다(루크 요청).
function closeRechargeLock() {
  const el = $('rechargeLock');
  if (el) el.remove();
}
window.rechargeNow = function () {
  closeRechargeLock();
  try { openRecharge(); } catch (_) {}
};
function showRechargeLock(balance) {
  if ($('rechargeLock')) return;
  const amt = Math.abs(Number(balance) || 0).toLocaleString() + '원';
  const d = document.createElement('div');
  d.id = 'rechargeLock';
  d.className = 'lockWrap';
  d.innerHTML = `<div class="lockCard">
      <div style="font-size:44px;line-height:1">💳</div>
      <h3 style="margin:10px 0 6px">충전이 필요해요</h3>
      <p class="muted" style="line-height:1.75;margin:0 0 8px">
        지금 선불잔액이 <b style="color:#e0457e;font-size:17px">-${amt}</b> 예요.<br>
        아직 내지 않은 배송비가 있어요. 충전해주시면 자동으로 정산됩니다. 🙏</p>
      <p class="muted" style="font-size:12px;line-height:1.7;margin:0 0 14px">
        충전 페이지를 여시면 이 안내는 바로 닫혀요.<br>
        <b>매일 밤 10시</b>에 강사가 입금내역을 확인하고 잔액에 넣어드려요.<br>
        그때까지는 잔액이 그대로 보일 수 있어요.</p>
      <button class="btn" onclick="rechargeNow()">💳 충전하기</button>
    </div>`;
  document.body.appendChild(d);
}
async function checkNegativeBalance() {
  if (!session || !session.userId || !BRAIN || !BRAIN.deliveryUrl) return;
  let b = null;
  try { b = await dlApi('getBalance'); } catch (_) { return; }
  if (!b || !b.ok) return;
  startSuspendWatch();
  if (b.suspend) { showSuspendLock(b.suspend); return; }   // 🚫 이용정지가 미수금 안내보다 먼저
  if (Number(b.balance || 0) < 0) showRechargeLock(b.balance);
}
// ── 🚫 이용정지(11-26 루크) — 택배 시트 [이용정지] 탭에 오른 수강생은 입금 전까지 앱 전체가 잠긴다 ──
//  잠긴 동안 2분마다·앱으로 돌아올 때마다 다시 확인 → 입금 반영되면 저절로 풀림. 평소엔 10분마다.
var _suspendTimer = null, _suspendLocked = false;
function startSuspendWatch() {
  if (_suspendTimer) return;
  const tick = async () => { try { await checkSuspendNow(false); } catch (_) {} _suspendTimer = setTimeout(tick, _suspendLocked ? 120000 : 600000); };
  _suspendTimer = setTimeout(tick, _suspendLocked ? 120000 : 600000);
  if (!window._suspendVis) { window._suspendVis = true; document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkSuspendNow(false); refreshSessionCohort(); } }); }
  // 🚫 전체명단 '아님'(11-30) — 켜 둔 앱도 5분마다 확인(blocked 면 refreshSessionCohort 가 로그아웃시킴)
  if (!window._rosterTimer) window._rosterTimer = setInterval(() => { if (session && session.userId) refreshSessionCohort(); }, 300000);
}
async function checkSuspendNow(manual) {
  if (!session || !session.userId || !BRAIN || !BRAIN.deliveryUrl) return;
  let d = null;
  try { d = await call(BRAIN.deliveryUrl, 'getBalance'); } catch (_) { if (manual) toast('연결이 잠시 안 돼요. 조금 뒤에 다시 눌러 주세요.'); return; }
  if (!d || !d.ok) return;
  if (d.suspend) { showSuspendLock(d.suspend); if (manual) toast('아직 입금이 반영되지 않았어요. 반영되면 자동으로 풀려요.'); }
  else if (_suspendLocked) { _suspendLocked = false; const el = $('suspendLock'); if (el) el.remove(); toast('✅ 이용정지가 풀렸어요!'); }
}
window.suspendRecheck = () => checkSuspendNow(true);
// 📷 입금내역 캡쳐를 올리면 바로 풀린다(11-26 루크). 사진은 강사가 나중에 확인.
window.suspendSendProof = async (inp) => {
  const f = inp && inp.files && inp.files[0]; if (!f) return;
  const msg = $('suspendMsg');
  try {
    if (msg) msg.textContent = '사진 올리는 중…';
    const photo = await shrinkImage(f);
    const d = await call(BRAIN.deliveryUrl, 'suspendProof', { photo });
    if (d && d.ok) {
      _suspendLocked = false; const el = $('suspendLock'); if (el) el.remove();
      toast('✅ 입금내역을 받았어요. 바로 이용하실 수 있어요!');
    } else if (msg) msg.textContent = (d && d.error) || '올리지 못했어요. 다시 해 주세요.';
  } catch (e) { if (msg) msg.textContent = '올리지 못했어요: ' + ((e && e.message) || e); }
  finally { try { inp.value = ''; } catch (_) {} }
};
function showSuspendLock(sp) {
  sp = sp || {};
  _suspendLocked = true;
  closeRechargeLock();
  let d = $('suspendLock');
  if (!d) { d = document.createElement('div'); d.id = 'suspendLock'; d.className = 'lockWrap'; d.style.zIndex = '2147483000'; document.body.appendChild(d); }
  const bal = Number(sp.balance || 0);
  const balTxt = (bal < 0 ? '-' : '') + Math.abs(bal).toLocaleString() + '원';
  const need = (sp.need === null || sp.need === undefined) ? null : Number(sp.need);
  const owe = (need !== null && need > bal) ? (need - bal) : 0;
  d.innerHTML = `<div class="lockCard">
      <div style="font-size:44px;line-height:1">🚫</div>
      <h3 style="margin:10px 0 6px">이용이 잠시 멈췄어요</h3>
      <div style="display:inline-block;margin:0 0 8px;padding:5px 12px;border-radius:999px;background:#ffe3e3;color:#c62828;font-weight:700;font-size:13.5px">${esc(sp.reason || '택배비 미납')}</div>
      <p class="muted" style="line-height:1.75;margin:0 0 8px">
        지금 선불잔액 <b style="color:#e0457e;font-size:17px">${balTxt}</b>${owe ? `<br><b>${owe.toLocaleString()}원 이상</b> 입금(충전)하시면 자동으로 다시 열려요.` : '<br>담당 강사님 확인 후 다시 열려요.'}</p>
      <p class="muted" style="font-size:12px;line-height:1.7;margin:0 0 14px">
        ⚠️ 결제할 때 반드시 <b>앱 로그인 전화번호</b>로 해 주세요.<br>입금이 반영되면 이 화면은 저절로 사라져요.</p>
      ${BRAIN.rechargeUrl ? '<button class="btn" onclick="openRecharge()">💳 충전하기</button>' : ''}
      <button class="btn" style="margin-top:8px;background:#2e7d32" onclick="$('suspendPhoto').click()">📷 입금내역 캡쳐 올리고 바로 풀기</button>
      <input type="file" id="suspendPhoto" accept="image/*" style="display:none" onchange="suspendSendProof(this)">
      <div id="suspendMsg" class="muted" style="font-size:12.5px;min-height:16px;margin-top:6px"></div>
      <button class="btn ghost" style="margin-top:8px" onclick="suspendRecheck()">🔄 입금했어요 — 다시 확인</button>
    </div>`;
  if (_suspendTimer) { clearTimeout(_suspendTimer); _suspendTimer = null; }
  startSuspendWatch();
}

// ── 시작 ─────────────────────────────────────────────
(function boot() {
  warmUp();                       // 두뇌 미리 깨우기
  const s = store.get('session', null);
  if (s && s.userId) {
    session = s; enterMain();
    checkNegativeBalance();          // 미수금이면 안내가 화면을 덮는다
    if (location.hash === '#deals') go('deals');    // 푸시 알림 눌러 들어온 경우 → 할인 탭
    if (location.hash === '#pt') go('pt');          // 📈 가격 알림 눌러 들어온 경우
    if (location.hash === '#gb') go('gb');          // 🤝 공동구매 알림 눌러 들어온 경우(11-05)
    if (['#ship', '#inv', '#buy'].includes(location.hash)) go(location.hash.slice(1));   // 📦 택배 폰알림 눌러 들어온 경우(11-16)
    // 강사가 기수를 바꿨으면 따라잡는다 (바뀌면 화면도 새로 그림)
    refreshSessionCohort().then(function (ch) { if (ch && !['#deals', '#pt', '#gb', '#ship', '#inv', '#buy'].includes(location.hash)) enterMain(); });
    setTimeout(mPatchPopup, 1200);     // 📢 새 업데이트 내역(확인 누를 때까지 열 때마다)
    setTimeout(askPushOnOpen, 2500);   // 🔔 폰 알림 꺼져 있으면 켤지 묻기(들어올 때마다, 11-16 루크)
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();

// ── 🏠 고객 주소지 확인 (11-04 루크) — PC와 같은 규칙. AI 확인은 택배비 잔액 차감(부족하면 두뇌가 막음) ──
const ROADVIEW_URL_M = 'https://lorema-art.github.io/selsuda/roadview.html';
let ADDR_LAST = null;
function viewAddr() {
  if (!BRAIN.deliveryUrl) { $('pane').innerHTML = `<div class="empty">아직 연결되지 않았어요.</div>`; return; }
  $('pane').innerHTML = `<div class="sec">🏠 고객 주소지 확인</div>
    <p class="muted" style="font-size:13px;margin:0 2px 8px">위탁으로 보내기 전에 받는 주소가 <b>사무실·매장(경쟁사)</b>인지 확인해요. 자택 주소가 아니면 의심하세요.</p>
    <input type="text" id="addrQ" placeholder="예) 서울 금천구 가산디지털1로 123 1205호" autocomplete="off" onkeydown="if(event.key==='Enter')addrRunM(false)">
    <button class="btn" style="margin-top:8px" onclick="addrRunM(false)">확인</button>
    <div id="addrOut"></div>`;
}
window.addrRunM = async function (ai) {
  const q = ($('addrQ') && $('addrQ').value || '').trim(), out = $('addrOut'); if (!out) return;
  if (q.length < 5) { out.innerHTML = '<p class="muted">주소를 조금 더 자세히 적어주세요.</p>'; return; }
  if (ai && !confirm('🤖 AI로 인터넷에서 이 주소의 사업자 정보를 찾아볼게요.\n\n실제 든 비용(보통 100~300원)이 택배비 잔액에서 빠져요.\n찾지 못해도 비용은 나가요. (오류로 실패하면 안 빠져요)\n\n진행할까요?')) return;
  out.innerHTML = `<p class="muted">${ai ? '🤖 AI가 인터넷에서 찾는 중… (20초~1분)' : '확인 중…'}</p>`;
  let d = null;
  try {   // AI는 1분 넘게 걸릴 수 있어 기본 60초 제한 대신 3분까지 기다린다(중간에 끊으면 비용만 빠진 것처럼 보임)
    if (ai) {
      const ctrl = new AbortController(), tm = setTimeout(() => ctrl.abort(), 180000);
      try {
        const res = await fetch(BRAIN.deliveryUrl, { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'addrCheck', userId: session ? session.userId : '', nickname: session ? session.nickname : '', cohort: session ? session.cohort : '', name: myName(), address: q, ai: true }) });
        d = await res.json();
      } finally { clearTimeout(tm); }
    } else d = await dlApi('addrCheck', { address: q, ai: false });
  } catch (e) { out.innerHTML = `<p class="muted">${esc(e.message || '연결 오류')}</p>`; return; }
  if (cur !== 'addr') return;
  if (!d || !d.ok) { out.innerHTML = `<p class="muted">${esc((d && d.error) || '확인하지 못했어요.')}</p>`; return; }
  if (!ai && ADDR_LAST && ADDR_LAST.q === q && ADDR_LAST.d.ai) d.ai = ADDR_LAST.d.ai;
  ADDR_LAST = { q, d };
  out.innerHTML = addrHtmlM(d);
  api('logAddrCheck', addrLogPayloadM(q, d, ai)).catch(() => {});   // 메인시트 '주소확인기록'(강사 확인용)
};
// 확인 결과를 메인시트 '주소확인기록'에 남긴다(강사가 직접 확인용, 11-04). 실패해도 화면엔 영향 없음.
function addrLogPayloadM(q, d, ai) {
  const v = d.verdict || {}, k = d.kakao || {}, j = d.juso || {};
  return { address: q, road: j.road || k.road || '', building: j.bdNm || k.bname || '', verdict: v.label || '', why: (v.why || []).join(' / '),
    places: (k.places || []).map(p => p.name + (p.cat ? '(' + p.cat + ')' : '')).join(', '),
    ai: ai && d.ai ? [d.ai.summary || ''].concat((d.ai.found || []).map(f => '· ' + [f.name, f.what, f.same, f.where].filter(Boolean).join(' '))).join('\n') : (ai && d.aiError ? '실패: ' + d.aiError : ''),
    aiCost: ai ? (d.aiCharged || 0) : 0 };
}
function addrHtmlM(d) {
  const v = d.verdict || {}, k = d.kakao || {}, j = d.juso || {};
  const cls = v.level === 2 ? 'bad' : v.level === 1 ? 'warn' : v.level === 0 ? 'good' : 'none';
  const icon = v.level === 2 ? '🔴' : v.level === 1 ? '🟡' : v.level === 0 ? '🟢' : '⚪';
  const tip = v.level === 2 ? '자택이 아닐 가능성이 높아요. 위탁 발송은 신중히!' : v.level === 1 ? '로드뷰로 건물을 꼭 확인하세요.' : v.level === 0 ? '자택으로 보여요. (집에서 사업하는 경우는 걸러지지 않아요)' : '';
  let h = `<div class="addrVerdict ${cls}"><b>${icon} ${esc(v.label || '')}</b>${tip ? `<br><span style="font-size:13px">${tip}</span>` : ''}
    <ul>${(v.why || []).map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>`;
  const road = j.road || k.road || '';
  h += `<div class="addrSec"><b>① 주소·건물</b><div>${esc(road || '찾지 못함')}${j.bdNm ? ` · 건물명 <b>${esc(j.bdNm)}</b>` : ''}${j.apt ? ' · <span class="addrTag">공동주택</span>' : ''}</div>`;
  if (k.places && k.places.length) h += `<div>이 주소에 등록된 상호:<ul>${k.places.map(p => `<li><b>${esc(p.name)}</b> <span class="muted">${esc(p.cat)}${p.phone ? ' · ' + esc(p.phone) : ''}</span></li>`).join('')}</ul></div>`;
  else if (!k.error && !k.none) h += `<div class="muted">카카오 지도에 이 주소로 등록된 상호가 없어요.</div>`;
  if (j.error || k.error) h += `<div class="muted">⚠ ${esc([j.error, k.error].filter(Boolean).join(' / '))}</div>`;
  h += `</div><div class="addrSec"><b>② AI 확인</b>`;
  if (d.ai) {
    h += `<div>${esc(d.ai.summary || '')}</div>`;
    if (d.ai.found && d.ai.found.length) h += `<ul>${d.ai.found.map(f => `<li><b>${esc(f.name || '')}</b> ${esc(f.what || '')} <span class="muted">${esc([f.same, f.where].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul>`;
    if (d.aiCharged) h += `<div class="muted">AI 비용 ${Number(d.aiCharged).toLocaleString()}원이 택배비 잔액에서 빠졌어요. (남은 잔액 ${Number(d.available || 0).toLocaleString()}원)</div>`;
  } else {
    if (d.aiError) h += `<div class="addrErr">${esc(d.aiError)}</div>`;
    const can = d.aiReady && Number(d.available) >= Number(d.aiMin || 500);
    h += can ? `<button class="btn ghost" style="margin-top:6px" onclick="addrRunM(true)">🤖 AI로 한 번 더 확인 (보통 100~300원 · 택배비 잔액 차감)</button>`
      : `<div class="muted">${d.aiReady ? `택배비 잔액이 ${Number(d.aiMin || 500).toLocaleString()}원 이상 있어야 AI 확인을 할 수 있어요. (현재 ${Number(d.available || 0).toLocaleString()}원)` : 'AI 확인은 아직 준비 중이에요.'}</div>`;
  }
  h += `</div><div class="addrSec"><b>③ 로드뷰</b>`;
  if (k.x && k.y && d.jsKey) h += `<iframe class="addrRv" src="${ROADVIEW_URL_M}?lat=${encodeURIComponent(k.y)}&lng=${encodeURIComponent(k.x)}&key=${encodeURIComponent(d.jsKey)}" loading="lazy"></iframe>`;
  else h += `<div class="muted">${d.jsKey ? '위치를 찾지 못해 로드뷰를 띄울 수 없어요.' : '로드뷰는 아직 준비 중이에요.'}</div>`;
  return h + `</div><p class="muted" style="font-size:12px">※ 결과는 참고용 신호예요.</p>`;
}

// ── ✏️ 홈 메뉴 편집 (11-04 루크) — 안 쓰는 홈 버튼을 숨김(이 폰·이 아이디에만). PC와 같은 생각, 버튼 이름으로 저장 ──
function quickKeyM() { return 'quickHidden_' + ((session && session.userId) || ''); }
function quickLabel(b) { return (b.textContent || '').trim(); }
function applyQuickHideM() {
  const hid = new Set(store.get(quickKeyM(), []) || []);
  document.querySelectorAll('.quick button[data-q]').forEach(b => { b.style.display = (hid.has(b.dataset.q) || (b.dataset.faq && !FAQ_ON)) ? 'none' : ''; });   // ❓ 공개 FAQ 없으면 숨김
}
window.mNavEdit = function () {
  const hid = new Set(store.get(quickKeyM(), []) || []);
  const btns = [...document.querySelectorAll('.quick button[data-q]')].filter(b => !(b.dataset.faq && !FAQ_ON));
  sheet(`<h3>✏️ 홈 메뉴 편집</h3>
    <p class="muted" style="font-size:12.5px">체크를 끄면 홈 화면에서 숨겨져요. 언제든 다시 켤 수 있어요. (이 폰에만 적용)</p>
    <div class="navEditList">${btns.map(b => `<label class="navEditRow"><input type="checkbox" data-q="${esc(b.dataset.q)}" ${hid.has(b.dataset.q) ? '' : 'checked'}> <span>${b.innerHTML}</span></label>`).join('')}</div>
    <div class="row"><button class="btn ghost" onclick="document.querySelectorAll('.navEditList input').forEach(c=>c.checked=true)">모두 보이기</button>
      <button class="btn" onclick="mNavEditSave()">저장</button></div>`);
};
window.mNavEditSave = function () {
  const hid = [...document.querySelectorAll('.navEditList input[data-q]')].filter(c => !c.checked).map(c => c.dataset.q);
  store.set(quickKeyM(), hid); closeSheet(true); applyQuickHideM();
};

// ── 📖 사용법 가이드 (11-24 루크: 자동 CS처럼, PC와 같은 내용) — 제목 눌러 펼치기, 처음 한 번 저절로 ──
window.mGuide = function () {
  const sec = (t, body, open) => `<details class="guide"${open ? ' open' : ''}><summary>${t}</summary><div class="gbody">${body}</div></details>`;
  const go2 = (v, label) => `<button class="guideGo" onclick="closeSheet(true);go('${v}')">${label} 열기 →</button>`;
  sheet(`<h3>📖 셀러들의수다 사용 가이드</h3>
    <p class="muted" style="font-size:12.5px;margin:0 0 6px">궁금한 제목을 눌러 펼쳐 보세요. 홈 화면 <b>📖 사용법</b>으로 언제든 다시 볼 수 있어요.</p>
    ${sec('① 셀러들의수다는 무엇을 하나요?', `
      스마트스토어 셀러가 <b>배우고 → 소싱하고 → 물건을 맡기고 보내는</b> 일을 한곳에서 하게 해 줘요.
      <ul><li>🎓 질문하기 · 1:1 컨설팅 · 온라인 사무실</li>
      <li>🔎 오늘의 할인 · 가격추이 · 사입 계산기 · 뜨는 상품 · 소싱주의 · 주소지 확인 · 마진 계산기</li>
      <li>📦 사무실에 물건을 맡기면 검수·보관하고, 주문이 오면 대신 발송해 드려요.</li></ul>
      <div class="tip">💡 상품등록·학습관처럼 직접 작업하는 기능은 PC 프로그램에 있어요. 아이디는 같아요.</div>`, true)}
    ${sec('② 처음 한 번만 하는 준비', `
      <ol><li><b>📮 내 사서함번호 확인</b> — 홈에 떠 있어요. 사무실로 물건을 주문할 때 <b>배송지 주소 맨 뒤에 꼭</b> 적어 주세요.</li>
      <li><b>💳 선불 충전</b> — 택배비 등은 잔액에서 빠져요.</li>
      <li><b>🔔 알림 켜기</b> — 발송·물류 메시지·핫딜·공동구매 소식을 폰으로 받아요.</li>
      <li><b>[홈 화면에 추가]</b> — 앱처럼 바로 열 수 있어요.</li>
      <li>(선택) <b>✏️ 메뉴 편집</b> — 안 쓰는 버튼은 숨기세요.</li></ol>`)}
    ${sec('③ 📦 물건 맡기기 — 재고관리', `
      <ol><li>구매처에서 살 때 배송지를 <b>사무실 주소 + 내 사서함번호</b>로 적어요.</li>
      <li><b>재고관리 → 입고 등록</b>으로 무엇을 몇 개 보냈는지 알려 주세요.</li>
      <li>도착하면 물류담당자가 <b>검수</b>하고 내 재고에 올려요.</li>
      <li><b>🛒 재주문 알림</b> — 재고관리 맨 위에 <b>며칠 뒤 떨어질지</b>·<b>추천 주문 개수</b>. 🟠이면 지금 주문할 때!</li>
      <li><b>⏰ 유통기한 알림</b> — 유통기한 전에 <b>다 팔 수 있는지</b>·<b>몇 개 남을지</b> 미리 알려 줘요. <b>생활용품·가전</b>은 유통기한 칸에 제조일자가 들어갈 수 있어 자동으로 분류해 알림에서 빼요(🏷️ 무시 표시).</li>
      <li>물건에 문제가 있으면 <b>사진과 안내</b>가 와요. 필요하면 <b>↩️ 구매처 반품</b>을 하세요.</li>
      <li>고객 반품 중 상태에 문제가 있는 상품은 재고 합계에 넣지 않고 <b>반품제품 훼손수량</b>으로 따로 보여요.</li></ol>
      ${go2('inv', '📦 재고관리')}`)}
    ${sec('④ 🚚 고객에게 보내기 — 배송요청 · 반품', `
      <ol><li>주문이 오면 <b>배송요청</b>에 상품과 받는 분 주소를 넣어요.</li>
      <li>물류담당자가 발송하면 <b>운송장 번호</b>가 생겨요.</li>
      <li>오늘 꼭 보내야 하는 입고는 배송요청의 <b>⚡ 당일 검수 요청</b>으로 먼저 검수를 신청하세요(1건 5,000원 · 오후 3시 마감 · 검수 전 취소 시 환불).</li>
      <li>택배비는 잔액에서 자동으로 빠져요. <b>같은 분에게 한 번에 보내면 택배비는 한 번만</b>.</li>
      <li>🧊 <b>아이스박스(1,500원)·아이스팩(1개 400원)</b>은 배송요청 때 <b>포장 추가</b>에서 골라요(안 고르면 미포함).</li>
      <li>🍊 제주도 +6,000원 · 🏝 도서산간 +3,000원(무게·크기 따라 추가). 제주도는 발송될 때 자동으로 빠져요.</li>
      <li>↩️ 구매처 반품은 1월 1일 접수분부터 포장 인건비 1,000원이 빠져요.</li></ol>
      <b>고객이 반품하면</b> 배송요청의 <b>↩️ 반품 접수</b>로 알려 주세요. 도착하면 재고로 돌아가요(반품 배송비 차감). 상품 상태에 문제가 있으면 사진과 안내를 보내 드려요 → <b>📮 물류 문의</b>로 처리 방법을 알려 주세요.
      <br>${go2('ship', '🚚 배송요청')}`)}
    ${sec('⑤ 💳 선불잔액 · 충전', `
      <ul><li>빠지는 것: <b>택배비 · 반품 배송비 · 당일 검수 · 구매대행 · 공동구매 · 주소지 AI 확인</b></li>
      <li>홈의 <b>💳 선불 충전</b> → 결제하면 잠시 뒤 <b>자동으로</b> 잔액에 들어와요.</li>
      <li>잔액이 모자라면 안내가 떠요. 충전하면 바로 풀려요.</li></ul>`)}
    ${sec('⑥ 🛒 구매대행 · 🤝 공동구매 · 💸 매입요청', `
      <ul><li><b>🛒 구매대행</b> — 카드가 없거나 구하기 어려운 상품을 코치가 대신 사 드려요. (수수료 구매가의 2%)</li>
      <li><b>🤝 공동구매</b> — 강사님이 소싱한 상품을 <b>선착순</b>으로 나눠요. 신청하면 바로 잔액에서 빠지고 내 재고로 들어와요.</li>
      <li><b>💸 매입요청</b> — <b>2주 넘게 출고가 없는 재고</b>를 강사님께 사 달라고 요청해요. 제안가를 <b>수락</b>하면 잔액으로 충전돼요. 강사님이 먼저 <b>📣 매입 제안</b>을 보내면 창이 떠요 — 팔 거면 산 가격(구매가), 아니면 거절 사유를 적어요.</li></ul>
      ${go2('buy', '🛒 구매대행')} ${go2('gb', '🤝 공동구매')} ${go2('br', '💸 매입요청')}`)}
    ${sec('⑦ 🔎 소싱 도구', `
      <ul><li><b>🏷️ 오늘의 할인</b> — 오픈마켓 할인 상품을 <b>마진과 함께</b> 보여 줘요. 찜은 하루 3개.</li>
      <li><b>📦 내 재고 특가</b> — 택배관리 재고와 같은 상품이 할인에 뜨면 <b>📦 내 재고</b> 표시.</li>
      <li><b>📒 판매장부</b> — 월별 매출·마진(PC가 스토어 주문을 모음). 발주필요는 구매가 적고 [발주완료], 배송지연은 따로.</li>
      <li><b>📈 가격추이</b> — 네이버 최저가 흐름(최대 6개월), <b>목표가</b> 아래로 떨어지면 알림.</li>
      <li><b>🧮 사입 계산기</b> — 사 오기 전에 <b>3개월 최저가까지 떨어져도</b> 남는지, 넘으면 안 되는 <b>안전 매입가</b>를 계산.</li>
      <li><b>🚀 뜨는 상품</b> — 요즘 검색이 <b>갑자기 늘어난 키워드</b>와 <b>작년 이맘때 뜬 계절 키워드</b>. 같은 키워드 특가가 있으면 같이 보여 줘요.</li>
      <li><b>🚫 소싱주의</b> — 위수탁 신고가 들어오는 브랜드·제품. <b>위탁 소싱 전에 꼭 검색</b>!</li>
      <li><b>🏠 주소지 확인</b> — 받는 주소가 사무실·매장인지 확인(무료 + 로드뷰). AI 확인은 잔액에서 실제 비용만큼 빠져요.</li>
      <li><b>💰 마진 계산기</b> — 실제 남는 돈 계산.</li></ul>
      ${go2('deals', '🏷️ 오늘의 할인')} ${go2('pt', '📈 가격추이')} ${go2('bc', '🧮 사입 계산기')} ${go2('tr', '🚀 뜨는 상품')} ${go2('warn', '🚫 소싱주의')}`)}
    ${sec('⑧ 💬 묻고 배우기', `
      <ul><li><b>💬 질문하기</b> — 사진을 붙여 질문하세요. AI가 먼저 답할 수 있고, 애매한 건 선생님이 직접 답해요.</li>
      <li><b>❓ 자주 묻는 질문</b> · <b>💎 컨설팅 신청</b> · <b>🏢 온라인 사무실</b></li>
      <li>홈 아래쪽 <b>📺 라이브 방송표</b>와 <b>📢 공지사항</b>도 확인하세요.</li>
      <li><b>💡 건의사항</b> — 바라는 점을 남기고 공감·댓글을 달아요.</li></ul>
      ${go2('ask', '💬 질문하기')}`)}
    ${sec('⑨ 문제가 생겼을 때', `
      <ul><li>화면이 이상하면 아래로 당겨 <b>새로고침</b>하거나 앱을 껐다 켜 주세요.</li>
      <li>처음 열 때는 몇 초 걸릴 수 있어요.</li>
      <li>배송·재고 문제는 <b>📮 물류 문의</b>, 그 밖의 건 <b>💬 질문하기</b>로!</li></ul>`)}
    <div class="row"><button class="btn" onclick="closeSheet(true)">닫기</button></div>`);
};
function mGuideFirst() {
  const key = 'guideSeen_' + ((session && session.userId) || '');
  if (store.get(key, '')) return;
  setTimeout(() => {
    const sh = $('sheet'); if (sh && !sh.classList.contains('hidden')) return;   // 사서함 안내 등 다른 팝업이 먼저면 다음에
    store.set(key, '1'); mGuide();
  }, 5000);
}

// ── ❓ 자주 묻는 질문 (11-04) — 강사가 공개 체크한 것만. 하나도 없으면 홈 버튼이 안 보임 ──
let FAQ = [], FAQ_ON = false;
async function loadFaqM() {
  if (!BRAIN.questionsUrl) return;
  try { const d = await qApi('getFaq'); FAQ = (d && d.ok && d.items) || []; } catch (_) { FAQ = []; }
  FAQ_ON = FAQ.length > 0;
  applyQuickHideM();
}
function viewFaq() {
  $('pane').innerHTML = `<div class="sec">❓ 자주 묻는 질문</div>
    <p class="muted" style="font-size:13px;margin:0 2px 8px">수강생분들이 많이 물어본 질문을 모았어요. 여기 없는 건 [💬 질문하기]로 물어봐 주세요.</p>
    <input type="text" id="faqQ" placeholder="궁금한 내용으로 찾기 (예: 택배 마감)" oninput="faqRenderM()" autocomplete="off">
    <div id="faqList"></div>`;
  faqRenderM();
}
window.faqRenderM = function () {
  const box = $('faqList'); if (!box) return;
  const norm = (s) => String(s || '').toLowerCase().replace(/\s/g, '');
  const q = norm($('faqQ') && $('faqQ').value);
  const list = q ? FAQ.filter(x => norm(x.q + x.a + x.cat).includes(q)) : FAQ;
  if (!list.length) { box.innerHTML = `<div class="empty">${q ? '찾는 내용이 없어요. [💬 질문하기]로 물어봐 주세요.' : '아직 등록된 질문이 없어요.'}</div>`; return; }
  const cats = []; list.forEach(x => { if (!cats.includes(x.cat)) cats.push(x.cat); });
  box.innerHTML = cats.map(c => `<div class="faqCat">${esc(c)}</div>` + list.filter(x => x.cat === c).map(x =>
    `<details class="faqItem"${q ? ' open' : ''}><summary>${esc(x.q)}</summary><div class="faqA">${esc(x.a).replace(/\n/g, '<br>')}</div></details>`).join('')).join('');
};

// ── 📜 내 찜 기록 (11-05) — PC와 같은 내용. 지난 찜·푼 찜 포함, 구매처·네이버 다시 열기 ──
let DHIST = null, DHIST_Q = '', DHIST_WIN = false;
window.viewDealHistory = async function () {
  $('pane').innerHTML = `<div class="sec">📜 내 찜 기록</div><div class="empty">불러오는 중...</div>`;
  try { const d = await api('dealHistory', {}); DHIST = (d && d.ok && d.items) || []; } catch (_) { DHIST = null; }
  DHIST_Q = ''; DHIST_WIN = false;
  if (DHIST === null) { $('pane').innerHTML = `<div class="sec">📜 내 찜 기록</div><div class="empty">연결 오류로 불러오지 못했어요.</div><button class="btn ghost" onclick="setDealFilter('mine')">← 내 찜으로</button>`; return; }
  const all = DHIST, win = all.filter(c => (c.margin || 0) > 0).length;
  const mk = {}; all.forEach(c => { if ((c.margin || 0) > 0 && c.market) mk[c.market] = (mk[c.market] || 0) + 1; });
  const mkTop = Object.keys(mk).sort((a, b) => mk[b] - mk[a]).slice(0, 4).map(m => `${esc(m)} ${mk[m]}`).join(' · ');
  $('pane').innerHTML = `<div class="sec">📜 내 찜 기록</div>
    <button class="btn ghost" style="margin:0 0 8px;padding:7px" onclick="setDealFilter('mine')">← 내 찜으로</button>
    <p class="muted" style="font-size:12.5px;margin:0 2px 8px">찜한 상품 <b>${all.length}개</b> · 마진 남았던 것 <b>${win}개</b>${mkTop ? `<br>마진 남았던 구매처: ${mkTop}` : ''}<br>풀린 찜도 구매처·네이버 가격비교를 다시 열 수 있어요. 할인이 끝났으면 가격이 달라져 있을 수 있어요.</p>
    <input type="text" id="dhQ" placeholder="상품명·구매처로 찾기" oninput="dealHistFilterM()" autocomplete="off">
    <label class="dhWin"><input type="checkbox" id="dhWin" onchange="dealHistFilterM()"> 마진 남았던 것만</label>
    <div id="dhList"></div>`;
  dealHistListM();
};
window.dealHistFilterM = function () {
  const q = $('dhQ'); DHIST_Q = q ? q.value : '';
  const w = $('dhWin'); DHIST_WIN = !!(w && w.checked);
  dealHistListM();
};
function dealHistListM() {
  const box = $('dhList'); if (!box) return;
  const norm = (s) => String(s || '').toLowerCase().replace(/\s/g, '');
  const q = norm(DHIST_Q);
  const list = (DHIST || []).filter(c => (!q || norm(c.name + c.market + c.naverName).includes(q)) && (!DHIST_WIN || (c.margin || 0) > 0));
  if (!list.length) { box.innerHTML = `<div class="empty">${(DHIST || []).length ? '조건에 맞는 기록이 없어요.' : '아직 찜한 기록이 없어요.'}</div>`; return; }
  const won = (n) => (n > 0 ? '+' : '') + Number(n).toLocaleString() + '원';
  box.innerHTML = list.map(c => `<div class="card dhRow">
      <div class="dhTop"><span class="dhSt st${c.state === '찜 중' ? 'On' : (c.state === '풀었음' ? 'Undo' : 'End')}">${esc(c.state)}</span>
        <span class="muted">${esc(c.at)}</span>${c.market ? ` <span class="tagMkt">${esc(c.market)}</span>` : ''}${c.newbie ? ' <span class="dhNb">⭐ 초보 추천</span>' : ''}</div>
      <div class="dhNm">${esc(c.name)}</div>
      <div class="dhMt">매입가 <b>${c.price ? Number(c.price).toLocaleString() + '원' : '-'}</b> · 마진 <b class="${(c.margin || 0) > 0 ? 'pos' : 'neg'}">${c.margin === null || c.margin === undefined ? '-' : won(c.margin)}</b>${c.category ? ` · ${esc(c.category)}` : ''}</div>
      <div class="dhBtns">${c.url ? `<button class="chip" onclick="openDeal('${esc(c.url)}')">🛒 구매처</button>` : '<span class="muted" style="font-size:11.5px">구매처 링크 없음(예전 기록)</span>'}${c.naverUrl ? `<button class="chip" onclick="openDeal('${esc(c.naverUrl)}')">🟢 네이버 가격비교</button>` : ''}</div>
    </div>`).join('');
}

// ══════════ 📒 판매장부 (모바일, 12-25) — PC가 모은 장부 보기 + 구매가 적기·발주완료·직접 추가 ══════════
let LDM = { month: '', items: [], late: [], tab: 'all' };
const ldmWon = (n) => (n === '' || n == null) ? '' : Math.round(Number(n) || 0).toLocaleString();
function ldmMonthNow() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
function ldmShift(m, k) { const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + k, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
function ldmAlive(x) { return !/취소|반품/.test(String(x.status)) || /요청/.test(String(x.status)); }
async function viewLedger(month) {
  LDM.month = month || LDM.month || ldmMonthNow();
  loading();
  try { const d = await api('ldList', { month: LDM.month }); if (!d || !d.ok) throw new Error((d && d.error) || ''); LDM.items = d.items || []; LDM.late = d.lateBefore || []; LDM.since = d.since || ''; try { LDM.px = await api('pxStatus'); } catch (_) { LDM.px = null; } }
  catch (e) { if (cur === 'ld') $('pane').innerHTML = `<div class="empty">불러오지 못했어요.<br>${esc(e.message || '')}<br><br><button class="btn mini" onclick="viewLedger()">다시 시도</button></div>`; return; }
  if (cur === 'ld') renderLedgerM();
}
window.viewLedger = viewLedger;
function renderLedgerM() {
  const all = LDM.items, s = { n: 0, sales: 0, settle: 0, cost: 0, margin: 0, noCost: 0 };
  // 12-30 입금대기(무통장) 주문은 네이버 정산예정이 0 → 정산 나오기 전엔 마진 계산에서 뺌
  const ldmWait = x => (+x.sales || 0) > 0 && !((+x.settle || 0) > 0), ldmWaitTxt = x => /입금대기/.test(String(x.status || '')) ? '입금 전' : '정산 전';
  s.wait = 0;
  all.forEach(x => { if (!ldmAlive(x)) return; s.n++; s.sales += +x.sales || 0; s.settle += +x.settle || 0; if (ldmWait(x)) s.wait++; else if (x.costSum !== '') { s.cost += +x.costSum || 0; s.margin += +x.margin || 0; } else s.noCost++; });
  const need = all.filter(x => x.kind === '발주필요' && ldmAlive(x)), late = all.concat(LDM.late).filter(x => x.delay === 'Y' && ldmAlive(x) && /결제완료/.test(String(x.status))).sort((a, b) => String(a.due) < String(b.due) ? -1 : 1);
  const canc = all.filter(x => !ldmAlive(x) || x.kind === '취소');
  const list = LDM.tab === 'need' ? need : LDM.tab === 'late' ? late : (LDM.showCanc ? all : all.filter(x => ldmAlive(x) && x.kind !== '취소'));
  const rate = s.sales ? Math.round(s.margin / s.sales * 1000) / 10 : 0;
  const tb = (k, t) => `<button class="btn mini ${LDM.tab === k ? '' : 'ghost'}" onclick="LDM.tab='${k}';renderLedgerM()">${t}</button>`;
  const kc = { '창고출고': '#1e8e3e', '발주필요': '#d93025', '발주완료': '#1a73e8', '직접입력': '#7b1fa2', '취소': '#888' };
  $('pane').innerHTML = `<div class="sec" style="display:flex;align-items:center;gap:8px">📒 판매장부<span style="flex:1"></span>
      <a href="#" onclick="viewLedger(ldmShift(LDM.month,-1));return false">◀</a><b style="font-size:14px">${LDM.month.replace('-', '.')}</b><a href="#" onclick="viewLedger(ldmShift(LDM.month,1));return false">▶</a></div>
    <div class="card" style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:13px">
      <div>주문 <b>${s.n}건</b></div><div>총매출 <b>${ldmWon(s.sales)}원</b></div><div>정산예정 <b>${ldmWon(s.settle)}원</b></div><div>원가합 <b>${ldmWon(s.cost)}원</b></div>
      <div style="grid-column:1/3">마진 <b style="color:${s.margin >= 0 ? '#1e8e3e' : '#d93025'}">${ldmWon(s.margin)}원</b>${s.noCost ? ` <span style="color:#d93025;font-size:12px">· 구매가 빈 ${s.noCost}건 빠짐</span>` : ''}${s.wait ? ` <span class="muted" style="font-size:12px">· 입금 전 ${s.wait}건 빠짐</span>` : ''}</div></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0">${tb('all', '전체 ' + (all.length - canc.length))}${tb('need', '🛒 발주필요 ' + need.length)}${tb('late', '⏰ 배송지연 ' + late.length)}<button class="btn mini ghost" onclick="ldmAdd()">➕ 직접 추가</button></div>
    <div id="ldmAddBox"></div>
    ${LDM.px && LDM.px.ok ? `<div class="card" style="font-size:12.5px;background:${LDM.px.on ? (LDM.px.result === '오류' ? '#fff4e5' : '#e8f5e9') : '#f3f0ff'}">🖥 ${LDM.px.on ? `<b>PC가 꺼져 있어도 자동 진행 중</b> (사무실 PC)${LDM.px.last ? ' · 마지막 ' + esc(LDM.px.last.slice(5, 16)) : ''}${LDM.px.result === '오류' ? '<br>⚠ ' + esc(LDM.px.msg || '') : ''}` : 'PC가 꺼져 있어도 모으려면 PC 셀러들의수다 [판매장부]에서 <b>사무실 PC에 맡기기</b>를 해 주세요.'}</div>` : ''}
    <p class="muted" style="font-size:12px;margin:2px">스마트스토어 주문은 PC 셀러들의수다가 30분마다 모아요(스토어 연동 필요)${LDM.since ? ' · ' + esc(LDM.since.slice(0, 16)) + '부터' : ''}.${canc.length ? ` <a href="#" onclick="LDM.showCanc=!LDM.showCanc;renderLedgerM();return false">${LDM.showCanc ? '취소 숨기기' : '취소 ' + canc.length + '건 보기'}</a>` : ''}</p>
    ${list.length ? list.map(x => {
      const dead = !ldmAlive(x);
      return `<div class="card" style="${dead ? 'opacity:.45' : ''}">
        <div style="display:flex;gap:6px;align-items:center"><span style="font-size:11px;color:#fff;background:${kc[x.kind] || '#555'};border-radius:8px;padding:1px 7px">${esc(x.kind || '')}</span>
          <span class="muted" style="font-size:12px">${esc(String(x.paid || '').slice(5, 16))} · ${esc(x.buyer || '')} · ${esc(x.status || '')}</span></div>
        <div style="margin:4px 0;font-weight:600;font-size:14px">${esc(x.prod || '')} <span class="muted">× ${+x.qty || 0}</span></div>
        ${x.buyFrom ? `<div class="muted" style="font-size:12px">구매처 ${esc(x.buyFrom)}${x.feeRate !== '' && x.feeRate != null ? ' · 수수료 ' + esc(String(x.feeRate)) + '%' : ''}</div>` : ''}
        ${x.delay === 'Y' ? `<div style="font-size:12px;color:#e37400">⏰ 발송기한 ${esc(String(x.due || '').slice(0, 10))}</div>` : ''}
        <div style="font-size:12.5px">총매출 ${ldmWon(x.sales)} · 정산 ${ldmWait(x) ? `<span class="muted">${ldmWaitTxt(x)}</span>` : ldmWon(x.settle)} · 마진 ${ldmWait(x) ? `<span class="muted">${ldmWaitTxt(x)}</span>` : x.margin === '' ? '<span style="color:#d93025">구매가 필요</span>' : `<b>${ldmWon(x.margin)}</b>`}</div>
        ${dead ? '' : `<div style="display:flex;gap:6px;align-items:center;margin-top:6px;font-size:12.5px">개당 구매가 <input inputmode="numeric" value="${x.cost === '' ? '' : +x.cost}" style="width:80px;padding:4px" onchange="ldmEdit('${esc(x.poid)}',{cost:this.value.replace(/[^0-9]/g,'')})">
          배송비 <input inputmode="numeric" value="${+x.myShip || 0}" style="width:60px;padding:4px" onchange="ldmEdit('${esc(x.poid)}',{myShip:this.value.replace(/[^0-9]/g,'')||0})">
          적립금 <input inputmode="numeric" value="${x.bonus === '' || x.bonus == null ? '' : +x.bonus}" placeholder="0" style="width:60px;padding:4px" onchange="ldmEdit('${esc(x.poid)}',{bonus:this.value.replace(/[^0-9]/g,'')})">
          ${x.kind === '발주필요' ? `<button class="btn mini" onclick="ldmDone('${esc(x.poid)}')">발주완료</button>` : ''}</div>`}
      </div>`; }).join('') : '<div class="empty">해당하는 주문이 없어요.</div>'}`;
}
window.ldmShift = ldmShift; window.renderLedgerM = renderLedgerM;
window.ldmEdit = async (p, extra) => {
  const it = LDM.items.concat(LDM.late).find(x => x.poid === p); if (!it) return;
  try { const r = await api('ldEdit', Object.assign({ month: String(it.paid).slice(0, 7), poid: p }, extra)); if (!r || !r.ok) return alert((r && r.error) || '저장하지 못했어요'); Object.assign(it, r.item); renderLedgerM(); }
  catch (e) { alert('저장하지 못했어요'); }
};
window.ldmDone = async (p) => {
  const it = LDM.items.concat(LDM.late).find(x => x.poid === p); if (!it) return;
  let cost = it.cost; if (cost === '') { const v = prompt('개당 구매가(1개 가격)를 적어 주세요', ''); if (v == null) return; cost = String(v).replace(/[^0-9]/g, ''); if (!cost) return; }
  await window.ldmEdit(p, { cost, kind: '발주완료' });
};
window.ldmAdd = () => {
  const b = $('ldmAddBox'); if (!b) return; if (b.innerHTML) { b.innerHTML = ''; return; }
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  b.innerHTML = `<div class="card" style="display:grid;gap:6px;font-size:13px">
    <input id="lmDate" value="${today}"><input id="lmBuy" placeholder="구매처 (예: 도매꾹)"><input id="lmProd" placeholder="상품명">
    <input id="lmQty" inputmode="numeric" placeholder="수량 (1)"><input id="lmSales" inputmode="numeric" placeholder="총매출(고객 결제)">
    <input id="lmRate" inputmode="decimal" placeholder="수수료율 % (예: 10.8)"><input id="lmCost" inputmode="numeric" placeholder="개당 구매가"><input id="lmShip" inputmode="numeric" placeholder="내 배송비 (0)"><input id="lmBonus" inputmode="numeric" placeholder="적립금(보너스) (0)">
    <div style="font-size:13.5px">주문 마진(자동) <b id="lmMargin">-</b></div>
    <button class="btn" onclick="ldmAddSave()">추가</button></div>`;
  const calc = () => {   // 마진 = 총매출×(1−수수료율) − 개당 구매가×수량 − 내 배송비
    const num = (id) => Number(String(($(id) || {}).value || '').replace(/[^0-9.]/g, '')) || 0;
    const sales = num('lmSales'), rate = Math.min(100, num('lmRate')), qty = num('lmQty') || 1, el = $('lmMargin');
    if (!el) return; if (!sales || String($('lmCost').value).trim() === '') { el.textContent = '-'; el.style.color = ''; return; }
    const m = Math.round(sales * (1 - rate / 100)) - num('lmCost') * qty - num('lmShip') + num('lmBonus');
    el.textContent = ldmWon(m) + '원';   // 금액만 el.style.color = m >= 0 ? '#1e8e3e' : '#d93025';
  };
  ['lmSales', 'lmRate', 'lmQty', 'lmCost', 'lmShip', 'lmBonus'].forEach(id => $(id) && $(id).addEventListener('input', calc));
};
window.ldmAddSave = async () => {
  const v = (id) => ($(id) && $(id).value || '').trim(), n = (id) => v(id).replace(/[^0-9]/g, '');
  if (!v('lmProd')) return alert('상품명을 적어 주세요');
  let r = null;
  try { r = await api('ldAdd', { paid: v('lmDate'), site: '직접입력', buyFrom: v('lmBuy'), product: v('lmProd'), qty: n('lmQty') || 1, sales: n('lmSales'), feeRate: v('lmRate').replace(/[^0-9.]/g, ''), cost: n('lmCost'), myShip: n('lmShip') || 0, bonus: n('lmBonus') }); } catch (_) {}
  if (!r || !r.ok) return alert((r && r.error) || '추가하지 못했어요');
  viewLedger(String(r.item.paid).slice(0, 7));
};

// ══════════ 📢 업데이트 내역 팝업 (모바일, 12-25) — 패치노트 맨 위가 바뀌면 열 때마다, [확인했습니다] 누르면 다음 업데이트까지 안 뜸 ══════════
function mPnParse(txt) {
  const lines = String(txt || '').replace(/\r/g, '').split('\n'), secs = []; let cur = null, item = null;
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (/^─{6,}/.test(L)) { const h = (lines[i + 1] || '').trim(); if (h && /^─{6,}/.test(lines[i + 2] || '')) { cur = { title: h.replace(/^\[최신\]\s*/, ''), items: [] }; secs.push(cur); item = null; i += 2; } continue; }
    if (!cur || /^━/.test(L)) continue;
    const t = L.trim(); if (!t) continue;
    if (!/^\s/.test(L)) { const m = t.match(/^(\S+)\s*\[([^\]]+)\]\s*(.*)$/); item = { icon: m ? m[1] : '✨', tag: m ? m[2] : '', title: m ? m[3] : t, bullets: [] }; cur.items.push(item); }
    else if (item) { if (/^[•·\-]/.test(t)) item.bullets.push(t.replace(/^[•·\-]\s*/, '')); else if (item.bullets.length) item.bullets[item.bullets.length - 1] += ' ' + t; else item.bullets.push(t); }
  }
  return secs.filter(s => s.items.length);
}
async function mPatchPopup() {
  try {
    const txt = await fetch('patchnote.txt', { cache: 'no-store' }).then(r => r.ok ? r.text() : '');
    const secs = mPnParse(txt); if (!secs.length) return;
    const seen = store.get('pnSeenTitle', ''); if (seen === secs[0].title) return;
    let show = []; for (const s of secs) { if (s.title === seen) break; show.push(s); }
    show = (seen ? show : secs).slice(0, seen ? 5 : 2);
    const tagC = (t) => /새 기능/.test(t) ? ['#ff6b6b', 'NEW'] : /개선/.test(t) ? ['#4dabf7', 'UP'] : /수정|고침|버그/.test(t) ? ['#51cf66', 'FIX'] : ['#b197fc', '•'];
    const ov = document.createElement('div'); ov.id = 'mPn';
    ov.innerHTML = `<style>
      #mPn{position:fixed;inset:0;z-index:99990;background:rgba(8,10,25,.75);display:flex;align-items:center;justify-content:center;padding:14px}
      #mPn .b{width:100%;max-width:520px;max-height:88vh;display:flex;flex-direction:column;border-radius:16px;overflow:hidden;background:#141833;color:#e8ebff;animation:mpnPop .35s cubic-bezier(.2,.9,.3,1.2)}
      @keyframes mpnPop{from{transform:translateY(24px) scale(.96);opacity:0}to{transform:none;opacity:1}}
      #mPn .t{padding:18px 18px 14px;background:linear-gradient(135deg,#5b4bff,#b14bff 55%,#ff6bab)} #mPn .t small{letter-spacing:3px;font-weight:700;font-size:11px;opacity:.85} #mPn .t h2{margin:3px 0 0;font-size:21px;color:#fff}
      #mPn .l{overflow:auto;padding:4px 16px 8px} #mPn .d{font-weight:700;color:#aab4ff;font-size:13px;border-bottom:1px solid rgba(170,180,255,.2);padding:12px 0 5px;margin-bottom:6px}
      #mPn .i{background:rgba(255,255,255,.05);border-radius:11px;padding:10px 12px;margin:7px 0;border-left:3px solid #7c6bff} #mPn .i b{color:#fff;font-size:14px}
      #mPn .g{font-size:10.5px;font-weight:700;color:#fff;border-radius:6px;padding:1px 6px;margin:0 5px} #mPn ul{margin:6px 0 0;padding-left:18px} #mPn li{font-size:13px;line-height:1.55;color:#cfd5ff}
      #mPn .k{display:flex;gap:8px;padding:12px 16px 16px;background:#10132a} #mPn .k button{flex:1;border:0;border-radius:10px;padding:12px;font-size:14px;font-weight:700}
    </style><div class="b"><div class="t"><small>UPDATE NOTES</small><h2>✨ 셀러들의 수다 업데이트</h2></div><div class="l">${show.map((s, si) => `<div class="d">${si === 0 ? '🆕 ' : ''}${esc(s.title)}</div>` +
      s.items.map(it => { const [c, w] = tagC(it.tag); return `<div class="i">${esc(it.icon)}<span class="g" style="background:${c}">${w}</span><b>${esc(it.title)}</b>${it.bullets.length ? `<ul>${it.bullets.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`; }).join('')).join('')}</div>
      <div class="k"><button id="mPnL" style="background:transparent;color:#99a;border:1px solid #445">나중에</button><button id="mPnO" style="background:linear-gradient(135deg,#5b4bff,#b14bff);color:#fff">확인했습니다 ✔</button></div></div>`;
    document.body.appendChild(ov);
    $('mPnL').onclick = () => ov.remove();
    $('mPnO').onclick = () => { store.set('pnSeenTitle', secs[0].title); ov.remove(); };
  } catch (_) {}
}
