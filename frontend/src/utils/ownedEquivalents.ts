/**
 * 「같이 인정」 표 — 냉장고에 X 가 있으면 레시피의 Y 도 「있음」으로 친다.
 *
 * 들깨를 담았더니 들깨가루 레시피(964건)가 하나도 안 잡혔다(2026-12-09 사용자 지적).
 * 매칭은 사전 대표어가 정확히 같아야 「있음」인데, 사는 모양과 레시피가 적는 이름이
 * 갈리는 재료가 많다(마늘↔다진마늘, 참깨↔통깨, 청양고추→「고추」, 대파→「파」).
 * 사전에서 동의어로 접으면 보관일·분류가 죽어서, 이름은 그대로 두고 **매칭할 때만** 넓힌다.
 *
 * 표의 원본은 서버(backend/ingredient_owned_equivalents.csv). 앱은
 *   ① 하루 캐시 → ② `/api/ingredient-equivalents` → ③ 앱에 묶인 사본(public/…json)
 * 순서로 받는다. 표만 고쳐도 앱 업데이트 없이 반영되게 하려는 것.
 */

const CACHE_KEY = 'owned_equivalents_cache_v4';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  'https://refrigeratorcode-production.up.railway.app';

type EqMap = Record<string, string[]>;
/** map: 같음·포함 모두(매칭 %용) · same: 부르는 말만 다른 한 물건(칩에서 「있음」으로 보일 것 — 참치캔/캔참치) */
type EqTables = { map: EqMap; same: EqMap };

const initial = readCache(true);
let eqMap: EqMap = initial?.map || {};
let sameMap: EqMap = initial?.same || {};
let loading: Promise<void> | null = null;

function readCache(ignoreAge: boolean): EqTables | null {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(CACHE_KEY) : null;
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (!c || typeof c.map !== 'object') return null;
    if (!ignoreAge && !(typeof c.savedAt === 'number' && Date.now() - c.savedAt < CACHE_TTL_MS)) return null;
    return { map: c.map as EqMap, same: (c.same && typeof c.same === 'object' ? c.same : {}) as EqMap };
  } catch {
    return null;
  }
}

async function fetchMap(url: string, ms: number): Promise<EqTables | null> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  try {
    // 하루에 한 번만 받으므로 늘 새로 받는다 — 브라우저가 붙잡고 있던 옛 표를 받아 하루 더 저장한 적이 있다(2026-12-30)
    const r = await fetch(url, { cache: 'no-store', ...(ctrl ? { signal: ctrl.signal } : {}) });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j || typeof j.map !== 'object' || typeof j.same !== 'object') return null;
    return { map: j.map as EqMap, same: j.same as EqMap };
  } catch {
    return null;
  } finally {
    if (t) clearTimeout(t);
  }
}

/** 표를 받아 둔다. 여러 번 불러도 한 번만 받는다. 실패해도 예전처럼(넓히지 않고) 돈다. */
export function loadOwnedEquivalents(): Promise<void> {
  const fresh = readCache(false);
  if (fresh) {
    eqMap = fresh.map;
    sameMap = fresh.same;
    return Promise.resolve();
  }
  if (loading) return loading;
  loading = (async () => {
    const got =
      (await fetchMap(`${API_BASE_URL}/api/ingredient-equivalents`, 4000)) ||
      (await fetchMap('/ingredient_owned_equivalents.json', 4000));
    if (got) {
      eqMap = got.map;
      sameMap = got.same;
      try {
        window.localStorage.setItem(CACHE_KEY, JSON.stringify({ map: got.map, same: got.same, savedAt: Date.now() }));
      } catch { /* 저장 못 해도 이번엔 쓴다 */ }
    }
  })().finally(() => { loading = null; });
  return loading;
}

function expandWith(table: EqMap, names: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of names) {
    const k = (n || '').trim();
    if (k && !seen.has(k)) { seen.add(k); out.push(k); }
  }
  for (const n of [...out]) {
    for (const extra of table[n] || []) {
      if (!seen.has(extra)) { seen.add(extra); out.push(extra); }
    }
  }
  return out;
}

/**
 * 내 재료(사전 대표어) + 같이 인정되는 재료(같음·포함 모두). 원래 것이 앞, 중복 없음.
 * 매칭 %·정렬에 쓴다. 화면 목록에 보이는 「내 냉장고」는 건드리지 않는다.
 */
export function expandOwnedIngredients(names: string[]): string[] {
  return expandWith(eqMap, names);
}

/**
 * 부르는 말만 다른 것까지 넓힌 것(참치캔 → 캔참치). 칩에서 「있음」으로 보일 재료.
 * 이름이 다른 재료(식용유 → 현미유, 마늘 → 다진마늘, 청양고추 → 고추)는 여기 없다 — 칩에선 「대체」로 보인다.
 * 냉장고에 없는 이름을 「있음」이라고 하면 틀린 것으로 보인다(2026-12-30 사용자: 현미유가 없는데 있다고 나옴)
 * (`includedSubstitutes`). 초보는 코인육수로 다시마육수를 대신할 수 있는지 모를 수 있어서,
 * 레시피에 적힌 이름을 앞에 두고 화살표로 내 재료를 보여 준다(2026-12-09 사용자).
 */
export function expandSameIngredients(names: string[]): string[] {
  return expandWith(sameMap, names);
}

/**
 * 포함 관계로만 인정되는 레시피 재료 → 그걸 인정해 준 내 재료.
 * 예: 내 재료 [코인육수] → { 다시마육수: 코인육수, 육수: 코인육수, … }
 * `toKey` 로 화면 사전 대표어에 맞춘다(화면 사전은 「파」를 「대파」로 바꾼다).
 */
export function includedSubstitutes(myNames: string[], toKey: (s: string) => string = (s) => s): Map<string, string> {
  const out = new Map<string, string>();
  const sameOwned = new Set(expandSameIngredients(myNames).map(toKey));
  for (const mine of myNames) {
    const same = new Set(sameMap[mine] || []);
    for (const extra of eqMap[mine] || []) {
      if (same.has(extra)) continue;
      const k = toKey(extra);
      if (sameOwned.has(k) || out.has(k)) continue;
      out.set(k, mine);
    }
  }
  return out;
}
