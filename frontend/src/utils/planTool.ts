/**
 * 쿡 AI(쿡 픽)에서 「일주일 식단 짜 줘」를 받았을 때의 도구(2026-12-18).
 *
 * 순서: ① 서버(챗)가 「식단을 짜 달라는 말」이라고만 알린다(`intent=meal_plan`, 크레딧 없음) → ② 앱이 **3크레딧 확인 카드**를 보인다 →
 * ③ 사용자가 누르면 `requestMealPlan` 이 식단 짜기 화면과 **같은 서버 호출**(`/api/plan/suggest`)을 한다 — 그때 크레딧이 든다 →
 * ④ 결과를 채팅 안 카드로 보이고, 「캘린더에 담기」를 누르면 `saveMealPlan` 이 식단 화면과 같은 저장 함수(`savePlan`)로 담는다.
 *
 * 마이캘린더의 「식단 짜기」 화면은 그대로다. 이 도구는 같은 일을 말로 시작하는 입구일 뿐이다.
 */
import { readBoxes } from './fridgeTool';
import { loadIngredientCategoryMap } from './shelfLife';
import { SOON_DAYS, splitExpiring } from './expiry';
import { applyUsage, spendOptimistically, usageHeaders } from './usage';
import { openLoginGate } from './loginGate';
import { conflictingDates, pullMyPlansIntoLocal, savePlan, toDateKey, type PlanMode, type PlannedMeal } from './mealPlan';

const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  'https://refrigeratorcode-production.up.railway.app';

export type PlanDayRecipe = {
  id: number;
  title: string;
  link: string;
  thumbnail?: string;
  why?: string;
};

export type PlanBasket = { basket: string[]; buy_count: number; days: number; no_buy_days: number } | null;

/** 식단 짜기 화면(`WeeklyPlan`)과 같은 방식으로 정한 서버에 보낼 재료: 오래 지난 것은 빼고, 곧 상하는 것은 우선으로. */
export async function planInputs(): Promise<{ ingredients: string[]; expiring: string[] }> {
  const boxes = readBoxes();
  let soon: { name: string; days: number }[] = [];
  let stale: { name: string }[] = [];
  try {
    const categoryMap = await loadIngredientCategoryMap();
    ({ soon, stale } = splitExpiring(boxes as any, categoryMap, SOON_DAYS));
  } catch { /* 분류표를 못 받으면 오래 지난 것도 포함해 보낸다 */ }
  const off = new Set(stale.map(i => i.name));
  const names: string[] = [];
  (['fridge', 'frozen', 'room'] as const).forEach(box => {
    (boxes[box] || []).forEach(it => {
      const n = String(it?.name || '').trim();
      if (n && !off.has(n) && !names.includes(n)) names.push(n);
    });
  });
  const expiring = soon.filter(i => i.days >= 0 && !off.has(i.name)).map(i => i.name);
  return { ingredients: names, expiring };
}

/** 내일부터 며칠치의 날짜(YYYY-MM-DD). 오늘은 이미 저녁이 지난 경우가 많아 식단 화면처럼 내일부터다. */
export function planDates(days: number): string[] {
  const base = new Date();
  return Array.from({ length: days }, (_, i) =>
    toDateKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + i + 1)));
}

export type MealPlanResult =
  | { ok: true; plan: PlanDayRecipe[]; summary: string; basket: PlanBasket }
  | { ok: false; error: string };

/** 식단을 짠다(크레딧이 든다). 식단 짜기 화면의 호출과 같다. */
export async function requestMealPlan(request: string, days: number, planCost: number): Promise<MealPlanResult> {
  const inputs = await planInputs();
  if (inputs.ingredients.length === 0) return { ok: false, error: '냉장고에 재료를 먼저 넣어 주세요.' };
  spendOptimistically(planCost); // 서버는 부르기 전에 깎는다. 응답이 오면 아래 applyUsage 가 서버 값으로 덮는다.
  try {
    const res = await fetch(`${API_BASE_URL}/api/plan/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...usageHeaders() },
      body: JSON.stringify({
        ingredients: inputs.ingredients,
        expiring: inputs.expiring,
        markdown: true,
        request,
        days,
      }),
    });
    const data = await res.json().catch(() => null);
    applyUsage(data?.usage);
    if (!res.ok) {
      if (data?.usage?.is_guest && data.usage.can_use_ai === false) {
        openLoginGate('ai', { credits: data.usage.signup_credits });
      }
      return { ok: false, error: (data && data.error) || '식단을 짜지 못했어요.' };
    }
    const plan: PlanDayRecipe[] = Array.isArray(data?.plan) ? data.plan : [];
    if (plan.length === 0) return { ok: false, error: '조건에 맞는 요리를 못 찾았어요. 요청을 조금 느슨하게 해 보세요.' };
    return { ok: true, plan, summary: String(data?.summary || '').trim(), basket: data?.basket ?? null };
  } catch {
    return { ok: false, error: '네트워크 상태를 확인하고 다시 시도해 주세요.' };
  }
}

/** 담기 전에 이미 계획이 있는 날(서버 것까지 먼저 맞춰 본다). */
export async function planClashes(dates: string[], plan: PlanDayRecipe[]): Promise<string[]> {
  await pullMyPlansIntoLocal().catch(() => { /* 서버와 못 맞춰도 이 기기 계획으로 본다 */ });
  return conflictingDates(toMeals(dates, plan));
}

function toMeals(dates: string[], plan: PlanDayRecipe[]): PlannedMeal[] {
  return plan.slice(0, dates.length).map((r, i) => ({
    date: dates[i], recipeId: r.id, title: r.title, link: r.link, thumbnail: r.thumbnail, why: r.why,
  }));
}

/** 캘린더에 담는다(식단 화면과 같은 `savePlan`). 담은 끼니 수를 돌려준다. */
export function saveMealPlan(dates: string[], plan: PlanDayRecipe[], mode: PlanMode, clashDates: string[]): number {
  const meals = toMeals(dates, plan);
  savePlan(meals, mode);
  const skipped = mode === 'fill' ? new Set(clashDates) : new Set<string>();
  return meals.filter(m => !skipped.has(m.date)).length;
}

/** 식단 짜기 화면(`WeeklyPlan`)이 「다른 요리로」에 쓰는 최소 매칭률 — 같은 기준으로 맞춘다. */
const SWAP_MIN_MATCH = 20;

export type PlanCandidate = PlanDayRecipe & { match_rate?: number };

/**
 * 카드에서 「다른 요리로」를 눌렀을 때 바꿔 넣을 후보(무료, 크레딧 안 든다). 식단 짜기 화면과 같은 검색을 쓴다 —
 * 지금 냉장고 재료로 매칭률 높은 순 60개 중 매칭률이 너무 낮은 것은 뺀다. 못 받으면 빈 배열.
 */
export async function fetchPlanCandidates(): Promise<PlanCandidate[]> {
  const inputs = await planInputs();
  if (inputs.ingredients.length === 0) return [];
  const params = new URLSearchParams({
    my_ingredients: inputs.ingredients.join(','),
    sort_by: 'match_rate',
    size: '60',
    page: '1',
  });
  if (inputs.expiring.length) params.set('applied_expiry_ingredients', inputs.expiring.join(','));
  try {
    const res = await fetch(`${API_BASE_URL}/api/recipes/filter?${params}`);
    if (!res.ok) return [];
    const data = await res.json();
    const rows: any[] = Array.isArray(data?.recipes) ? data.recipes : [];
    const hasRate = rows.some(r => typeof r.match_rate === 'number');
    return rows
      .filter(r => r && r.id && r.link && (!hasRate || Number(r.match_rate) >= SWAP_MIN_MATCH))
      .map(r => ({
        id: Number(r.id), title: String(r.title || ''), link: String(r.link), thumbnail: r.thumbnail || undefined,
        match_rate: typeof r.match_rate === 'number' ? r.match_rate : undefined,
      }));
  } catch {
    return [];
  }
}

/** 오늘부터 `count`일의 날짜(YYYY-MM-DD) — 날짜 바꾸기에서 고를 수 있는 칸. */
export function dateChoices(count = 14): string[] {
  const base = new Date();
  return Array.from({ length: count }, (_, i) =>
    toDateKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + i)));
}

/** `YYYY-MM-DD` 에 `n`일을 더한다. */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return toDateKey(new Date(y, m - 1, d + n));
}

/** 두 날짜 키 사이의 일수(b - a). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}
