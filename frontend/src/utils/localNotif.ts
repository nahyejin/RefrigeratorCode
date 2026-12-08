/**
 * 「알림 받기」 — 앱(안드로이드·iOS)이 **휴대폰 안에서 직접 예약하는** 알림 네 가지(2026-12-08).
 *
 *   · 소비기한 임박 — 아침 8시, 내일까지인 재료
 *   · 계획한 요리   — 그날 아침 8시 (소비기한과 같은 날이면 한 알림으로 합친다)
 *   · 즐겨찾기      — 담은 그날 오후 4시(4시가 지났으면 다음 날)
 *   · 저녁 추천     — 오후 4시, 요즘 인기 중 내 냉장고 재료와 가장 많이 겹치는 1개(즐겨찾기·계획이 있는 날은 안 보냄)
 *   → 하루 최대 2번(아침 8시·오후 4시).
 *
 * 왜 서버 푸시가 아니라 휴대폰 예약인가:
 *   비회원의 냉장고·계획·즐겨찾기는 이 기기에만 있어 서버가 못 본다. 휴대폰이 직접 예약하면
 *   로그인 없이도, 서버 발송 작업 없이도 된다. 대신 **앱을 열 때마다 다시 예약**한다(재료·계획이 바뀌므로).
 *   로그인해 서버 푸시(소비기한·가족·계정)도 켠 기기는 소비기한을 서버가 보내므로 여기서는 뺀다(두 번 오지 않게).
 *
 * 스위치는 하나다 — 어디서 「알림 받기」를 눌러도(계획·즐겨찾기·재료 넣기 뒤 한 줄, 마이페이지) 네 가지가 다 켜진다.
 * 「(광고)」를 안 붙이는 정보성 알림이라, 저녁 추천은 **내 냉장고 재료가 주인공**이어야 한다(홍보 말투·쿠팡 상품 X).
 */
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { getAuthToken } from './usage';
import { expandOwnedIngredients } from './ownedEquivalents';
import { isPushSubscribed, pushSupported, subscribeToPush, unsubscribeFromPush } from './push';
import { loadPlan, toDateKey } from './mealPlan';
import { getRecipesFromLocalStorage } from './recipeStorage';
import { findExpiring, type FridgeItem } from './expiry';
import { loadIngredientCategoryMap, type StorageKind } from './shelfLife';
import { getMyIngredientsAsKeywords, preloadIngredientSynonymDict } from './recipeUtils';

const ON_KEY = 'cm_notif_on';
const ASK_KEY = 'cm_notif_ask';
const DINNER_SENT_KEY = 'cm_notif_dinner_sent';

/** 우리가 예약하는 알림 번호 범위 — 다시 예약할 때 이 범위만 지운다. */
const ID_MIN = 7000;
const ID_MAX = 7999;
export const REMINDER_CHANNEL_ID = 'reminders';

/** 알림 켜짐/꺼짐이 바뀌면(화면 토글을 맞추려고) */
export const NOTIF_CHANGED_EVENT = 'cookmatch:notif-changed';
/** 계획·즐겨찾기·재료 넣기 뒤 「알림 받기」 한 줄을 띄워 달라는 신호(NotifAskHost 가 받는다) */
export const NOTIF_ASK_EVENT = 'cookmatch:notif-ask';
export type NotifAskKind = 'plan' | 'fav' | 'fridge';

const MORNING_HOUR = 8;
const AFTERNOON_HOUR = 16;
const HORIZON_DAYS = 7;
const DINNER_DAYS = 3;
/** 한 줄 권유: 하루 한 번, 다 합쳐 이만큼까지 */
export const ASK_MAX_TOTAL = 5;

export function notifAvailable(): boolean {
  return Capacitor.isNativePlatform();
}

export function isNotifOn(): boolean {
  try { return localStorage.getItem(ON_KEY) === '1'; } catch { return false; }
}

function setOn(on: boolean) {
  try { localStorage.setItem(ON_KEY, on ? '1' : '0'); } catch { /* 저장 막힘 */ }
  window.dispatchEvent(new CustomEvent(NOTIF_CHANGED_EVENT, { detail: { on } }));
}

/** 한 번도 정한 적이 없는지(켜지도 끄지도 않음) — 옛 서버 푸시 구독자를 켜진 걸로 옮길 때 쓴다 */
function neverDecided(): boolean {
  try { return localStorage.getItem(ON_KEY) == null; } catch { return false; }
}

export async function notifPermission(): Promise<'granted' | 'denied' | 'prompt'> {
  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display === 'granted') return 'granted';
    if (display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'prompt';
  }
}

/** 켜기 — 휴대폰 허용창은 여기서 처음 뜬다(이미 허용이면 안 뜸). */
export async function turnNotifOn(): Promise<'ok' | 'denied' | 'error'> {
  if (!notifAvailable()) return 'error';
  try {
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') perm = await LocalNotifications.requestPermissions();
    if (perm.display !== 'granted') return 'denied';
    setOn(true);
    // 로그인한 사람은 서버 푸시(가족이 보낸 레시피·계정 알림·식구 냉장고 소비기한)도 같이 켠다 — 실패해도 휴대폰 예약은 된다
    if (getAuthToken() && pushSupported()) {
      void isPushSubscribed().then(sub => (sub ? null : subscribeToPush())).catch(() => {});
    }
    await rescheduleNotifs();
    return 'ok';
  } catch (e) {
    console.warn('[notif] 켜기 실패:', e);
    return 'error';
  }
}

export async function turnNotifOff(): Promise<void> {
  setOn(false);
  await cancelOurs();
  if (pushSupported()) {
    try { if (await isPushSubscribed()) await unsubscribeFromPush(); } catch { /* 무시 */ }
  }
}

/**
 * 앱을 켤 때 — 예전에 서버 푸시(소비기한 알림)를 켜 둔 사람은 그대로 「켜짐」으로 옮긴다.
 * 그 뒤 예약을 새로 한다.
 */
export async function initNotifs(): Promise<void> {
  if (!notifAvailable()) return;
  try {
    await LocalNotifications.createChannel({
      id: REMINDER_CHANNEL_ID,
      name: '쿡매치 알림',
      description: '소비기한 임박·계획한 요리·즐겨찾기·저녁 추천',
      importance: 4,
    }).catch(() => {});
  } catch { /* iOS 는 채널이 없다 */ }
  if (neverDecided() && pushSupported()) {
    try {
      if ((await isPushSubscribed()) && (await notifPermission()) === 'granted') setOn(true);
    } catch { /* 무시 */ }
  }
  await rescheduleNotifs();
}

// ── 한 줄 권유(계획·즐겨찾기·재료 넣기 뒤) ─────────────────────────────

interface AskState { last?: string; count?: number }

function readAsk(): AskState {
  try { return JSON.parse(localStorage.getItem(ASK_KEY) || '{}') || {}; } catch { return {}; }
}

/** 지금 물어봐도 되는지: 앱 · 꺼져 있음 · 휴대폰에서 거부 안 함 · 오늘 안 물음 · 다 합쳐 5번 미만 */
export async function canAskNotif(): Promise<boolean> {
  if (!notifAvailable() || isNotifOn()) return false;
  const s = readAsk();
  if ((s.count || 0) >= ASK_MAX_TOTAL) return false;
  if (s.last === toDateKey(new Date())) return false;
  return (await notifPermission()) !== 'denied';
}

export function markAsked(): void {
  const s = readAsk();
  try {
    localStorage.setItem(ASK_KEY, JSON.stringify({ last: toDateKey(new Date()), count: (s.count || 0) + 1 }));
  } catch { /* 무시 */ }
}

/** 계획·즐겨찾기·재료 넣기 코드가 부른다 — 실제로 띄울지는 NotifAskHost 가 정한다 */
export function requestNotifAsk(kind: NotifAskKind, detail: { date?: string; count?: number } = {}): void {
  if (!notifAvailable() || isNotifOn()) return;
  window.dispatchEvent(new CustomEvent(NOTIF_ASK_EVENT, { detail: { kind, ...detail } }));
}

// ── 예약 ───────────────────────────────────────────────────────────

async function cancelOurs(): Promise<void> {
  try {
    const { notifications } = await LocalNotifications.getPending();
    const ours = notifications.filter(n => n.id >= ID_MIN && n.id <= ID_MAX).map(n => ({ id: n.id }));
    if (ours.length) await LocalNotifications.cancel({ notifications: ours });
  } catch { /* 무시 */ }
}

function at(day: Date, hour: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 0, 0, 0);
}

/** 받침 있으면 「이」, 없으면 「가」 */
function iga(word: string): string {
  const ch = word.charCodeAt(word.length - 1);
  if (ch < 0xac00 || ch > 0xd7a3) return '가';
  return (ch - 0xac00) % 28 ? '이' : '가';
}

/** 받침 없거나 ㄹ 받침이면 「로」, 아니면 「으로」 */
function euro(word: string): string {
  const ch = word.charCodeAt(word.length - 1);
  if (ch < 0xac00 || ch > 0xd7a3) return '로';
  const jong = (ch - 0xac00) % 28;
  return jong === 0 || jong === 8 ? '로' : '으로';
}

/** 블로그 제목은 길다 — 알림에 맞게 앞부분만 */
function shortTitle(r: { recipe_name?: string; title?: string }): string {
  const name = String(r.recipe_name || '').trim();
  if (name) return name;
  const t = String(r.title || '').trim();
  return t.length > 16 ? `${t.slice(0, 16)}…` : t;
}

function readFridgeBoxes(): Partial<Record<StorageKind, FridgeItem[]>> {
  try {
    const d = JSON.parse(localStorage.getItem('myfridge_ingredients') || 'null');
    if (d && typeof d === 'object') return { frozen: d.frozen || [], fridge: d.fridge || [], room: d.room || [] };
  } catch { /* 무시 */ }
  return {};
}

const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  'https://refrigeratorcode-production.up.railway.app';

let popularCache: { at: number; list: any[] } | null = null;
async function fetchPopular(): Promise<any[]> {
  if (popularCache && Date.now() - popularCache.at < 6 * 3600 * 1000) return popularCache.list;
  try {
    const res = await fetch(`${API_BASE_URL}/api/recipes/popular?period_type=week&size=100`);
    if (!res.ok) return popularCache?.list || [];
    const data = await res.json();
    const list = [...(data?.naver || []), ...(data?.youtube || [])];
    popularCache = { at: Date.now(), list };
    return list;
  } catch {
    return popularCache?.list || [];
  }
}

interface DinnerPick { id: number; name: string; title: string; matched: string[]; total: number }

/** 요즘 인기 중 내 재료와 많이 겹치는 순(2개 이상 겹치는 것만). 조리 순서 없는 글은 뺀다. */
async function pickDinners(exclude: Set<number>): Promise<DinnerPick[]> {
  await preloadIngredientSynonymDict().catch(() => {});
  let mine: string[] = [];
  try { mine = getMyIngredientsAsKeywords(); } catch { /* 빈 채로 */ }
  if (mine.length === 0) return [];
  // 같이 인정 표(들깨 → 들깨가루, 청양고추 → 고추)까지 겹침으로 센다
  const have = new Set(expandOwnedIngredients(mine));
  const list = await fetchPopular();
  const out: DinnerPick[] = [];
  list.forEach(r => {
    const id = Number(r?.id);
    if (!Number.isFinite(id) || exclude.has(id)) return;
    if (!String(r?.cook_steps || '').trim()) return;
    const used = String(r?.used_ingredients || '').split(',').map(s => s.trim()).filter(Boolean);
    if (used.length === 0) return;
    const matched = used.filter(u => have.has(u));
    if (matched.length < 2) return;
    out.push({ id, name: shortTitle(r), title: String(r?.title || ''), matched, total: used.length });
  });
  return out.sort((a, b) => (b.matched.length / b.total) - (a.matched.length / a.total) || b.matched.length - a.matched.length);
}

/**
 * 저녁 추천을 날짜별로 기억한다 — 앱을 열 때마다 다시 예약해도 **그날 추천이 바뀌지 않게**,
 * 그리고 이미 보낸(지난 날짜) 레시피는 7일 동안 다시 안 고르게.
 */
type DinnerSlot = { date: string; id: number; at: number };
function readDinnerSlots(): DinnerSlot[] {
  try {
    const d = JSON.parse(localStorage.getItem(DINNER_SENT_KEY) || '[]');
    const cutoff = Date.now() - 7 * 86400000;
    return (Array.isArray(d) ? d : []).filter((x: any) => x && x.date && x.at > cutoff);
  } catch { return []; }
}
function writeDinnerSlots(slots: DinnerSlot[]) {
  try { localStorage.setItem(DINNER_SENT_KEY, JSON.stringify(slots.slice(-30))); } catch { /* 무시 */ }
}

let running: Promise<void> | null = null;
let again = false;

/** 앞으로 7일 알림을 새로 예약한다. 여러 번 겹쳐 불려도 한 번씩 차례로 돈다. */
export function rescheduleNotifs(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do {
        again = false;
        await rescheduleOnce();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function rescheduleOnce(): Promise<void> {
  if (!notifAvailable()) return;
  await cancelOurs();
  if (!isNotifOn()) return;
  if ((await notifPermission()) !== 'granted') return;

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plans = loadPlan();
  // 로그인해 서버 푸시를 켠 기기는 서버가 소비기한을 보낸다 — 여기서 또 보내지 않는다
  let serverExpiry = false;
  try { serverExpiry = !!getAuthToken() && (await isPushSubscribed()); } catch { /* 무시 */ }

  let expiring: { name: string; date: string }[] = [];
  if (!serverExpiry) {
    try {
      const map = await loadIngredientCategoryMap();
      expiring = findExpiring(readFridgeBoxes(), map, HORIZON_DAYS + 1)
        .filter(e => e.days >= 1)
        .map(e => ({ name: e.name, date: e.date.replace(/\./g, '-') }));
    } catch { /* 표를 못 받으면 소비기한 알림만 빠진다 */ }
  }

  // 즐겨찾기: 담은 시각이 4시 전이면 그날, 4시 이후면 다음 날 4시
  const favByDay = new Map<string, { id: number; name: string }>();
  getRecipesFromLocalStorage('favorite').forEach((r: any) => {
    const t = new Date(r.user_saved_at || r.saved_at || 0);
    if (isNaN(t.getTime()) || now.getTime() - t.getTime() > 2 * 86400000) return;
    const day = new Date(t.getFullYear(), t.getMonth(), t.getDate() + (t.getHours() >= AFTERNOON_HOUR ? 1 : 0));
    const key = toDateKey(day);
    if (!favByDay.has(key)) favByDay.set(key, { id: Number(r.id), name: shortTitle(r) });
  });

  const plannedIds = new Set(plans.map(p => p.recipeId));
  const slots = readDinnerSlots();
  const sent = slots.filter(s => s.at <= now.getTime());
  const prior = new Map(slots.filter(s => s.at > now.getTime()).map(s => [s.date, s.id] as [string, number]));
  const dinnerPool = await pickDinners(new Set([...plannedIds, ...sent.map(s => s.id)])).catch(() => [] as DinnerPick[]);
  const newSlots: DinnerSlot[] = [];

  const list: any[] = [];
  let nextId = ID_MIN;
  const push = (when: Date, title: string, body: string, extra: Record<string, unknown>) => {
    if (when.getTime() <= now.getTime() + 60 * 1000) return;
    list.push({
      id: nextId++, title, body, extra,
      schedule: { at: when, allowWhileIdle: true },
      // 기본값(true)이면 안드로이드가 예약할 때마다 「알람 및 리마인더」 설정 화면을 띄운다 — 몇 분 늦어도 되니 끈다.
      // (AndroidManifest 에서 SCHEDULE_EXACT_ALARM 권한도 뺐다)
      isExactNotification: false,
      channelId: REMINDER_CHANNEL_ID,
      smallIcon: 'ic_stat_cookmatch',
      iconColor: '#E0A800',
    });
  };

  for (let i = 0; i < HORIZON_DAYS; i++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    const key = toDateKey(day);
    const tomorrowKey = toDateKey(new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1));
    const plan = plans.find(p => p.date === key);
    const soon = expiring.filter(e => e.date === tomorrowKey);

    // 아침 8시 — 계획 + 소비기한을 한 알림으로
    if (plan && soon.length) {
      push(at(day, MORNING_HOUR), `오늘 저녁은 ${shortTitle(plan)}`, `${soon[0].name}${iga(soon[0].name)} 내일까지예요`,
        { kind: 'plan', recipeId: plan.recipeId, url: '/cooking-calendar' });
    } else if (plan) {
      push(at(day, MORNING_HOUR), `오늘 저녁은 ${shortTitle(plan)}`, '레시피 보기',
        { kind: 'plan', recipeId: plan.recipeId, url: '/cooking-calendar' });
    } else if (soon.length) {
      const first = soon[0].name;
      push(at(day, MORNING_HOUR), `${first}${iga(first)} 내일까지예요`,
        soon.length > 1 ? `외 ${soon.length - 1}개도 확인해 보세요` : '이걸로 만들 요리 보기',
        { kind: 'expiry', url: '/recipe-list' });
    }

    // 오후 4시 — 즐겨찾기가 있으면 그것, 없으면(계획 없는 날만) 저녁 추천
    const fav = favByDay.get(key);
    if (fav) {
      push(at(day, AFTERNOON_HOUR), `${fav.name}, 오늘 어때요?`, '레시피 보기',
        { kind: 'fav', recipeId: fav.id });
    } else if (!plan && i < DINNER_DAYS && at(day, AFTERNOON_HOUR).getTime() > now.getTime() + 60 * 1000) {
      const keepIdx = dinnerPool.findIndex(p => p.id === prior.get(key));
      const pick = keepIdx >= 0 ? dinnerPool.splice(keepIdx, 1)[0] : dinnerPool.shift();
      const when = at(day, AFTERNOON_HOUR);
      if (pick) {
        const head = pick.matched.slice(0, 2).join('·');
        push(when, `${head}${euro(head)} 오늘 저녁`,
          `${pick.name} · 내 재료 ${pick.matched.length}/${pick.total}`,
          { kind: 'dinner', recipeId: pick.id });
        newSlots.push({ date: key, id: pick.id, at: when.getTime() });
      }
    }
  }

  writeDinnerSlots([...sent, ...newSlots]);
  if (list.length === 0) return;
  try {
    await LocalNotifications.schedule({ notifications: list });
  } catch (e) {
    console.warn('[notif] 예약 실패:', e);
  }
}
