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

const CACHE_KEY = 'owned_equivalents_cache';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  'https://refrigeratorcode-production.up.railway.app';

type EqMap = Record<string, string[]>;

let eqMap: EqMap = readCache(true) || {};
let loading: Promise<void> | null = null;

function readCache(ignoreAge: boolean): EqMap | null {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(CACHE_KEY) : null;
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (!c || typeof c.map !== 'object') return null;
    if (!ignoreAge && !(typeof c.savedAt === 'number' && Date.now() - c.savedAt < CACHE_TTL_MS)) return null;
    return c.map as EqMap;
  } catch {
    return null;
  }
}

async function fetchMap(url: string, ms: number): Promise<EqMap | null> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  try {
    const r = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
    if (!r.ok) return null;
    const j = await r.json();
    return j && typeof j.map === 'object' ? (j.map as EqMap) : null;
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
    eqMap = fresh;
    return Promise.resolve();
  }
  if (loading) return loading;
  loading = (async () => {
    const got =
      (await fetchMap(`${API_BASE_URL}/api/ingredient-equivalents`, 4000)) ||
      (await fetchMap('/ingredient_owned_equivalents.json', 4000));
    if (got) {
      eqMap = got;
      try {
        window.localStorage.setItem(CACHE_KEY, JSON.stringify({ map: got, savedAt: Date.now() }));
      } catch { /* 저장 못 해도 이번엔 쓴다 */ }
    }
  })().finally(() => { loading = null; });
  return loading;
}

/**
 * 내 재료(사전 대표어) + 같이 인정되는 재료. 원래 것이 앞, 중복 없음.
 * 화면 목록에 보이는 「내 냉장고」는 건드리지 않는다 — 매칭 계산에만 쓴다.
 */
export function expandOwnedIngredients(names: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of names) {
    const k = (n || '').trim();
    if (k && !seen.has(k)) { seen.add(k); out.push(k); }
  }
  for (const n of [...out]) {
    for (const extra of eqMap[n] || []) {
      if (!seen.has(extra)) { seen.add(extra); out.push(extra); }
    }
  }
  return out;
}
