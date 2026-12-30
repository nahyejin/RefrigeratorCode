import { useEffect, useState } from 'react';
import type { FallingIngredient } from '../components/CheapHeader';
import { parseUsedIngredientsForPills } from './ingredientPillNoise';

/**
 * **제철이면서 싼** 재료(2026-12-30) — 예년 이맘때(평년)보다 5% 이상 싸고 오르는 중이 아닌 것. 제철이 아닌 싼 재료는 여기서 뺀다(「제철 장보기」 상세에만). 몇 개뿐이라 따로 찾아가는 화면 대신,
 * 냉장고요리·쿡 AI 카드의 `▼` 표시와 내 냉장고의 한 줄로 **이미 보는 자리에** 보여 준다.
 * 시세는 하루 한 번 바뀌므로 앱을 켜 둔 동안 한 시간에 한 번만 받는다. 못 받으면 조용히 아무것도 안 보인다.
 */
const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) || 'https://refrigeratorcode-production.up.railway.app';
const TTL_MS = 60 * 60 * 1000;
const NONE: FallingIngredient[] = [];

let cached: { at: number; falling: FallingIngredient[] } | null = null;
let inflight: Promise<FallingIngredient[]> | null = null;

const fresh = () => (cached && Date.now() - cached.at < TTL_MS ? cached.falling : null);

function loadFalling(): Promise<FallingIngredient[]> {
  const hit = fresh();
  if (hit) return Promise.resolve(hit);
  if (!inflight) {
    inflight = fetch(`${API_BASE_URL}/api/recipes/cheap?basis=normal&period_type=all&size=1`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(data => {
        const falling: FallingIngredient[] = !data?.stale && Array.isArray(data?.falling)
          ? data.falling.filter((f: FallingIngredient) => f.season) : NONE;
        cached = { at: Date.now(), falling };
        return falling;
      })
      .catch(() => NONE)
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export function useFallingIngredients(enabled = true): FallingIngredient[] {
  const [falling, setFalling] = useState<FallingIngredient[]>(() => (enabled && fresh()) || NONE);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void loadFalling().then(f => { if (alive) setFalling(f); });
    return () => { alive = false; };
  }, [enabled]);
  return falling;
}

// 아래 판정은 서버 `backend/market_prices.py` 의 `main_ingredient_drops` 와 같은 규칙이다. 한쪽을 고치면 같이 고칠 것.
const TITLE_FALSE_STARTS = ['무침', '무조건', '무한', '무료', '무지개', '굴림'];
const norm = (s: string) => (s || '').replace(/ /g, '').toLowerCase();

/** 이 레시피의 **주재료**(제목에 들어간 재료) 중 이번 주 싼 것, 많이 싼 순. 재료 목록은 가나다순이라 순서로는 주재료를 알 수 없다. */
export function mainPriceDrops(
  recipe: { title?: string; used_ingredients?: string | string[] },
  falling: FallingIngredient[],
): { name: string; pct: number }[] {
  if (falling.length === 0) return [];
  const all = new Set(parseUsedIngredientsForPills(recipe.used_ingredients).map(norm));
  const title = norm(recipe.title || '');
  const words = (recipe.title || '').toLowerCase().split(/[^0-9a-z가-힣]+/).filter(Boolean);
  const inTitle = (n: string) => (n.length >= 2
    ? title.includes(n)
    : words.some(w => w.startsWith(n) && !TITLE_FALSE_STARTS.some(x => w.startsWith(x))));

  return falling
    .filter(f => {
      const names = (f.aliases?.length ? f.aliases : [f.name]).map(norm);
      return names.some(n => all.has(n)) && names.some(inTitle);
    })
    .sort((a, b) => b.pct - a.pct)
    .map(({ name, pct }) => ({ name, pct }));
}
