import { extractKeywordsAndSynonyms, sortRecipes, type FilterKeywordTree } from './recipeUtils';
import { sortRecipesByUserSavedAtDesc } from './recipeStorage';
import { matchesRecipeQuery } from '../components/RecipeSearchInput';

/**
 * 마이페이지 목록(즐겨찾기·기록·완료)에 정렬 바의 조건을 거는 곳 — 2026-12-18.
 *
 * 왜 따로 있나: 이 목록은 기기에 저장된 레시피를 그대로 그리는 화면이라 냉장고요리처럼 서버가 걸러 주지 않는다.
 * 그런데 정렬 바(매칭도·임박 재료·필터·정렬)의 값이 화면 목록에 한 번도 이어지지 않아, **눌러도 목록이 안 바뀌었다**
 * (채널만 따로 걸려 있었다). 여기서 같은 규칙을 화면 안에서 건다. 규칙은 냉장고요리 서버(`/api/recipes/filter`)를 따른다 —
 * 매칭도 범위, 임박 재료(하나라도 든 것), 꼭 넣을·뺄 재료, 키워드, 분류 키워드.
 */
export interface MyListView {
  sortType: string;
  matchRange: [number, number];
  maxLack: number | 'unlimited';
  expiryIngredients: string[];
  expiryMode: 'and' | 'or';
  includeKeyword: string;
  includeIngredients: string[];
  excludeIngredients: string[];
  /** 분류별 고른 키워드(효능·대상 등). 값은 문자열이나 `{ keyword }`. */
  categoryKeywords: Record<string, unknown>;
  keywordTree: FilterKeywordTree | null;
  myIngredients: string[];
}

const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** 레시피 재료 칸(`used_ingredients`)을 낱개 재료로 나눈다. */
function ingredientsOf(recipe: any): string[] {
  const raw = recipe?.used_ingredients;
  const list: string[] = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  return list.map(i => squash(String(i || ''))).filter(Boolean);
}

/** 재료 이름이 같거나, 두 글자 이상이면 그 이름이 든 재료(예: 달걀 ⊂ 달걀노른자)가 있는가. */
function hasIngredient(list: string[], name: string): boolean {
  const n = squash(name);
  if (!n) return false;
  return list.some(t => t === n || (n.length >= 2 && t.includes(n)));
}

function categoryWords(view: MyListView): string[][] {
  const groups: string[][] = [];
  Object.entries(view.categoryKeywords || {}).forEach(([category, value]) => {
    if (!Array.isArray(value) || value.length === 0) return;
    const words = value
      .map(k => (typeof k === 'string' ? k : (k as { keyword?: string })?.keyword || ''))
      .filter(Boolean);
    if (words.length === 0) return;
    const expanded = view.keywordTree ? extractKeywordsAndSynonyms(category, words, view.keywordTree) : [];
    groups.push(Array.from(new Set([...words, ...expanded])));
  });
  return groups;
}

/** 조건을 걸고 정렬한다. 레시피에는 `match_rate`·`need_ingredients` 가 미리 계산돼 있어야 한다. */
export function applyMyListView<T extends Record<string, any>>(recipes: T[], view: MyListView): T[] {
  const [lo, hi] = view.matchRange;
  const groups = categoryWords(view);
  const keyword = (view.includeKeyword || '').trim();

  const kept = recipes.filter(recipe => {
    const rate = Number(recipe.match_rate) || 0;
    if (rate < lo || rate > hi) return false;
    if (view.maxLack !== 'unlimited' && (recipe.need_ingredients?.length ?? 0) > view.maxLack) return false;

    const ings = ingredientsOf(recipe);
    if (view.expiryIngredients.length > 0) {
      const test = (e: string) => ings.includes(squash(e));
      const ok = view.expiryMode === 'and' ? view.expiryIngredients.every(test) : view.expiryIngredients.some(test);
      if (!ok) return false;
    }
    if (view.includeIngredients.some(n => !hasIngredient(ings, n))) return false;
    if (view.excludeIngredients.some(n => hasIngredient(ings, n))) return false;

    if (keyword && !matchesRecipeQuery(keyword, recipe.title, String(recipe.used_ingredients ?? ''), recipe.content)) return false;
    if (groups.length > 0) {
      const hay = squash(`${recipe.title || ''} ${recipe.used_ingredients || ''} ${recipe.content || ''}`);
      if (!groups.every(words => words.some(w => hay.includes(squash(w))))) return false;
    }
    return true;
  });

  switch (view.sortType) {
    case 'latest':
      return sortRecipesByUserSavedAtDesc(kept);
    case 'popular':
      return sortRecipes(kept as any, 'like', view.myIngredients, view.expiryIngredients) as unknown as T[];
    default:
      return sortRecipes(kept as any, view.sortType, view.myIngredients, view.expiryIngredients) as unknown as T[];
  }
}
