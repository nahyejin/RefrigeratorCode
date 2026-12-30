import { Capacitor } from '@capacitor/core';
import { InAppReview } from '@capacitor-community/in-app-review';
import { getRecipesFromLocalStorage } from './recipeStorage';
import { getSessionCount } from './loginGate';
import { track } from './track';

/**
 * 스토어 평가 부탁 — 2026-12-30.
 *
 * 왜: 스토어 검색은 평가가 많은 앱을 위에 올린다. 우리는 애플 2개뿐이고 앱 안에서 부탁한 적이 없었다.
 *
 * 언제(기기에서 딱 한 번):
 *   · 요리를 「완료」했을 때, 또는
 *   · 즐겨찾기·기록이 2개째가 되었고 **두 번째 방문부터** — 완료를 누르는 사람이 아주 적어서 함께 본다.
 *   처음 연 날에는 완료했을 때만 묻는다(써 보기도 전에 묻지 않는다).
 *
 * 창은 스토어가 그린다(별점만 누르고 앱을 나가지 않는다). 실제로 떴는지·몇 점인지는 애플·구글이 알려 주지 않아
 * 우리는 「부탁했다」만 남긴다. 테스트 기기에서는 안 뜨는 게 정상이다(TestFlight·개발용 안드로이드).
 * 별점에 보상을 걸거나, 「좋았나요?」로 먼저 거른 뒤 만족한 사람에게만 띄우지 않는다(두 스토어 모두 금지).
 *
 * 레시피를 읽는 중이거나 「다 쓴 재료가 있나요?」가 떠 있으면 기다렸다가, 열린 창이 모두 닫힌 뒤에 띄운다.
 * 웹에서는 아무것도 하지 않는다.
 */

const ASKED_KEY = 'cookmatch_review_asked_at';
const FIRST_WAIT_MS = 4000;    // 「완료했습니다」 토스트와 다 쓴 재료 팝업이 뜰 시간
const RECHECK_MS = 2000;
const GIVE_UP_MS = 10 * 60 * 1000;

/** 물을 때인가. 화면과 떼어 놓아 따로 시험할 수 있다. */
export function shouldAskReview(s: { trigger: 'done' | 'save'; saved: number; visits: number; asked: boolean }): boolean {
  if (s.asked) return false;
  if (s.trigger === 'done') return true;
  return s.saved >= 2 && s.visits >= 2;
}

function alreadyAsked(): boolean {
  try {
    return !!localStorage.getItem(ASKED_KEY);
  } catch {
    return true;   // 저장을 못 하는 기기면 매번 묻게 되므로 아예 묻지 않는다
  }
}

/** 지금 띄우면 방해인가 — 시트·팝업이 열려 있거나, 글자를 치는 중이거나, 아래에 한 줄 권유가 떠 있거나, 앱이 뒤에 있다. */
function isBusy(): boolean {
  if (document.visibilityState !== 'visible') return true;
  if (document.querySelector('[role="dialog"], [data-notif-ask]')) return true;
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

let timer: number | null = null;

function plan(trigger: 'done' | 'save') {
  if (timer !== null) return;
  const saved = getRecipesFromLocalStorage('favorite').length + getRecipesFromLocalStorage('write').length;
  if (!shouldAskReview({ trigger, saved, visits: getSessionCount(), asked: alreadyAsked() })) return;
  const until = Date.now() + GIVE_UP_MS;
  const tick = () => {
    timer = null;
    if (Date.now() > until) return;   // 이번엔 넘어가고 다음 완료·저장 때 다시
    if (isBusy()) { timer = window.setTimeout(tick, RECHECK_MS); return; }
    try {
      localStorage.setItem(ASKED_KEY, new Date().toISOString());
    } catch {
      return;
    }
    track('review_ask', trigger);
    InAppReview.requestReview().catch(() => { /* 스토어가 없는 기기 등 — 조용히 넘어간다 */ });
  };
  timer = window.setTimeout(tick, FIRST_WAIT_MS);
}

/** 앱에서 한 번 켠다(AppRouter). 어느 화면에서 완료·저장하든 `recipeStorage` 가 쏘는 이벤트를 듣는다. */
export function startReviewAsk(): () => void {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('InAppReview')) return () => {};
  const onDone = () => plan('done');
  const onSave = () => plan('save');
  window.addEventListener('cookmatch:recipe-done', onDone);
  window.addEventListener('cookmatch:recipe-saved', onSave);
  return () => {
    window.removeEventListener('cookmatch:recipe-done', onDone);
    window.removeEventListener('cookmatch:recipe-saved', onSave);
    if (timer !== null) { window.clearTimeout(timer); timer = null; }
  };
}
