import { Recipe, RecipeMatchResult } from '../types/recipe';
import { fetchCsvOnce } from './csvOnce';
import { expandOwnedIngredients, loadOwnedEquivalents } from './ownedEquivalents';

// =====================
// 상수 및 유틸리티 함수
// =====================

const MS_PER_DAY = 1000 * 60 * 60 * 24;

function getRecipePublishedTime(recipe: Recipe): number {
  const dateValue =
    recipe.post_time ||
    recipe.collected_at ||
    recipe.created_at ||
    recipe.date ||
    recipe.updated_at;

  if (!dateValue) return 0;
  const time = new Date(dateValue).getTime();
  return Number.isNaN(time) ? 0 : time;
}

/** 1차 비교값이 같으면 게시/수집일 기준 최신순 */
function comparePrimaryThenLatest(primary: number, a: Recipe, b: Recipe): number {
  if (primary !== 0) return primary;
  return getRecipePublishedTime(b) - getRecipePublishedTime(a);
}

export function compareByLatest(a: Recipe, b: Recipe): number {
  return comparePrimaryThenLatest(0, a, b);
}

export function compareByMatchRateThenLatest(a: Recipe, b: Recipe): number {
  const aMatchRate = Number(a.match_rate) || 0;
  const bMatchRate = Number(b.match_rate) || 0;

  // 냉장고요리(서버 `/api/recipes/filter` 매칭률순)는 서버가 `day_key`(섞는 순서)를 붙여 준다 —
  // 정확한 매칭률 높은 순 → 같은 매칭률 안에서는 그 화면이 받을 때 고른 seed 로 섞은 순서.
  // 여기서 게시일로 다시 세우면 섞은 게 사라져 매번 같은 레시피가 위에 온다(2026-10-08).
  // 기기에만 있는 목록(완료·기록 등)은 이 값이 없어 아래 예전 규칙 그대로다.
  const aKey = (a as any).day_key;
  const bKey = (b as any).day_key;
  if (aKey != null && bKey != null) {
    // 검색했을 때 서버가 붙여 주는 「제목에 그 말이 있나」 — 있는 것 먼저(2026-12-30)
    const aHit = Number((a as any).title_hit) || 0;
    const bHit = Number((b as any).title_hit) || 0;
    if (aHit !== bHit) return bHit - aHit;
    if (aMatchRate !== bMatchRate) return bMatchRate - aMatchRate;
    if (Number(aKey) !== Number(bKey)) return Number(aKey) - Number(bKey);
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  }

  if (aMatchRate !== bMatchRate) {
    return bMatchRate - aMatchRate;
  }

  const byLatest = compareByLatest(a, b);
  if (byLatest !== 0) return byLatest;

  return (b.like_count ?? b.likes ?? 0) - (a.like_count ?? a.likes ?? 0);
}

/**
 * 문자열 정규화: 앞뒤 공백 제거 + 소문자 변환
 */
function normalize(s: string): string {
  return (s || '').trim().toLowerCase();
}

// 매칭률 계산에서 재료마다 가중치를 다르게 준다: 조미료는 낮게, 나머지 식재료는 높게.
// 소금·후추 몇 개 없다고 매칭률이 크게 깎이거나, 반대로 조미료만 있어도 매칭률이
// 올라가는 문제를 줄인다.
//
// 챗봇(backend/chat_service.py)의 _load_seasoning_set() 과 반드시 같은 재료로
// 맞춘다 — 하나만 고치면 챗봇과 냉장고요리/요즘인기 화면의 매칭률이 서로 달라진다.
// 재료 사전엔 이 카테고리(대분류=재료, 중분류=양념/조미료)에 287개가 있지만,
// 챗봇 쪽은 그 전부를 SQL 실시간 계산에 쓰면 응답이 25초 넘게 걸려(실측) 목록을
// 이만큼으로 줄였다 — 여기도 같은 크기로 맞춘 것이지, 프론트만 따로 다 쓸 수
// 있어서 안 쓴 게 아니다.
const SEASONING_WEIGHT = 0.3;
const CORE_WEIGHT = 1.0;
const SEASONING_INGREDIENTS = new Set([
  '소금', '후추', '설탕', '식용유', '참기름', '들기름', '맛술', '미림',
  '식초', '물', '간장', '올리고당', '굴소스', '다시다', '미원',
]);

function ingredientWeight(name: string): number {
  return SEASONING_INGREDIENTS.has(name.trim()) ? SEASONING_WEIGHT : CORE_WEIGHT;
}

// =====================
// 타입 정의
// =====================

export interface SubstituteTable {
  [key: string]: { ingredient_b: string; similarity_score?: number }[];
}

export interface FilterKeywordNode {
  keyword: string;
  synonyms: string[];
}
export interface FilterKeywordSubTree {
  [subCategory: string]: FilterKeywordNode[];
}
export interface FilterKeywordTree {
  [mainCategory: string]: FilterKeywordSubTree;
}

// =====================
// 주요 함수
// =====================

/**
 * (제거됨) initializeDefaultIngredients
 *
 * 목록 화면에서 재료가 비어 있으면 기본 재료를 채우던 함수였다. 내 냉장고에서
 * [모두 지우기] 로 비운 직후 목록 화면에 들어오면 재료가 되살아나, "지웠는데
 * 매칭률이 계속 나온다" 는 문제를 만들었다.
 *
 * 기본 재료 투입은 MyFridge 한 곳에서만 한다. 거기에만 계정별 투입 표시
 * (myfridge_seeded_*)와 DB 상태 확인이 있어서 "한 번만" 넣는 판단이 가능하다.
 * 여기에 비슷한 함수를 다시 만들지 말 것.
 */

/**
 * 냉장고 내 내 재료 목록을 localStorage에서 불러온다.
 */
export function getMyIngredients(): string[] {
  try {
    const STORAGE_KEY = 'myfridge_ingredients';
    
    // localStorage의 모든 키 확인
    const allKeys = Object.keys(localStorage);
    const rawValue = localStorage.getItem(STORAGE_KEY);
    const hasKey = rawValue !== null;
    
    console.log('[getMyIngredients] localStorage 상태 확인:', {
      allKeys: allKeys,
      allKeysCount: allKeys.length,
      hasMyFridgeKey: hasKey,
      myFridgeKeyValue: rawValue ? rawValue.substring(0, 100) : null,
      rawValueLength: rawValue?.length || 0,
      localStorageLength: localStorage.length,
      currentUrl: window.location.href,
      currentOrigin: window.location.origin,
      storageKey: STORAGE_KEY
    });
    
    const rawData = localStorage.getItem(STORAGE_KEY);
    
    // 디버깅: localStorage에서 읽은 원시 데이터 확인
    if (!rawData) {
      console.log('[getMyIngredients] localStorage에 데이터 없음 - 모든 키:', allKeys);
      console.log('[getMyIngredients] 키 검색 시도:', {
        directGet: localStorage.getItem(STORAGE_KEY),
        directGetLength: localStorage.getItem(STORAGE_KEY)?.length,
        allKeysIncludes: allKeys.includes(STORAGE_KEY),
        allKeysFiltered: allKeys.filter(k => k.includes('fridge') || k.includes('ingredient'))
      });
      return [];
    }
    
    console.log('[getMyIngredients] localStorage에서 데이터 읽음:', {
      rawDataLength: rawData.length,
      rawDataPreview: rawData.substring(0, 200) // 처음 200자만
    });
    
    const data = JSON.parse(rawData);
    if (data && typeof data === 'object') {
      // 데이터 구조 확인 및 정규화
      const frozen = Array.isArray(data.frozen) ? data.frozen : [];
      const fridge = Array.isArray(data.fridge) ? data.fridge : [];
      const room = Array.isArray(data.room) ? data.room : [];
      
      console.log('[getMyIngredients] 파싱된 데이터:', {
        frozenCount: frozen.length,
        fridgeCount: fridge.length,
        roomCount: room.length,
        frozenSample: frozen.slice(0, 3),
        fridgeSample: fridge.slice(0, 3),
        roomSample: room.slice(0, 3)
      });
      
      const ingredients = [
        ...frozen,
        ...fridge,
        ...room
      ].map(i => {
        if (typeof i === 'string') {
          return i;
        } else if (i && typeof i === 'object' && i.name) {
          return i.name;
        }
        return String(i);
      }).filter(Boolean);
      
      // 디버깅: 재료 읽기 확인
      console.log('[getMyIngredients] 최종 재료 목록:', {
        count: ingredients.length,
        ingredients: ingredients
      });
      
      return ingredients;
    } else {
      // 데이터 형식이 잘못된 경우
      console.warn('[getMyIngredients] 데이터 형식 오류:', {
        data: data,
        dataType: typeof data
      });
    }
  } catch (error) {
    console.error('[getMyIngredients] 에러:', error);
  }
  return [];
}

/**
 * 내 재료와 레시피 재료를 비교해 매칭률(%)과 보유/부족 재료를 반환한다.
 * 동의어를 고려하여 매칭률을 계산합니다.
 */
export function calculateMatchRate(myIngredients: string[], recipeIngredients: string | string[], synonymDict?: { [key: string]: string }): RecipeMatchResult {
  const recipeArr = Array.isArray(recipeIngredients)
    ? recipeIngredients
    : recipeIngredients.split(',');
  const recipeList = recipeArr.map((i: string) => i.trim()).filter(Boolean);

  // 동의어 사전 사용 (전달받은 dict 또는 캐시 사용)
  const dict = synonymDict || ingredientSynonymDictCache;
  
  // 내 재료를 keyword로 변환하여 Set 생성 (동의어 고려)
  // 들깨가 있으면 들깨가루도, 청양고추가 있으면 그냥 「고추」도 있는 것으로 친다(ownedEquivalents.ts)
  const mySet = new Set(
    expandOwnedIngredients(
      myIngredients.map(ing => (dict ? convertSynonymToKeywordSync(ing, dict) : ing))
    ).map(normalize)
  );
  
  // 매칭된 재료와 부족한 재료 분리 (원본 재료명 유지)
  const matched: string[] = [];
  const needIngredients: string[] = [];
  let matchedWeight = 0;
  let totalWeight = 0;

  recipeList.forEach(ingredient => {
    // 레시피 재료도 keyword로 변환 (동의어 고려)
    const convertedIngredient = dict ? convertSynonymToKeywordSync(ingredient, dict) : ingredient;
    const normalized = normalize(convertedIngredient);
    const weight = ingredientWeight(ingredient);
    totalWeight += weight;

    if (mySet.has(normalized)) {
      matched.push(ingredient); // 원본 재료명 유지
      matchedWeight += weight;
    } else {
      needIngredients.push(ingredient);
    }
  });

  return {
    rate: totalWeight === 0 ? 0 : Math.round((matchedWeight / totalWeight) * 100),
    my_ingredients: matched,
    need_ingredients: needIngredients, // 부족한 재료만 반환 (원본 재료명 유지)
  };
}

/**
 * 레시피 리스트를 정렬 기준/임박재료 등으로 정렬한다.
 */
export function sortRecipes(
  recipes: Recipe[],
  sortType: string,
  myIngredients: string[],
  appliedExpiryIngredients: string[]
): Recipe[] {
  const sorted = [...recipes];
  switch (sortType) {
    case 'latest':
      sorted.sort((a, b) => {
        const aDate = new Date(a.user_saved_at || a.saved_at || a.created_at || 0).getTime();
        const bDate = new Date(b.user_saved_at || b.saved_at || b.created_at || 0).getTime();
        return bDate - aDate;
      });
      break;
    case 'like':
      sorted.sort((a, b) => {
        const aLike = a.like_count ?? a.likes ?? 0;
        const bLike = b.like_count ?? b.likes ?? 0;
        return comparePrimaryThenLatest(bLike - aLike, a, b);
      });
      break;
    case 'comment':
      sorted.sort((a, b) => {
        const aComment = a.comment_count ?? a.comments ?? 0;
        const bComment = b.comment_count ?? b.comments ?? 0;
        return comparePrimaryThenLatest(bComment - aComment, a, b);
      });
      break;
    case 'hits':
      sorted.sort((a, b) => {
        // 플랫폼별 분리 정렬: 유튜브(인플루언서)는 hits 기준, 네이버는 likes 기준
        const aPlatform = a.platform || '';
        const bPlatform = b.platform || '';
        
        // 유튜브(인플루언서) 플랫폼인지 확인
        const aIsYoutube = aPlatform.includes('youtube');
        const bIsYoutube = bPlatform.includes('youtube');
        
        // 둘 다 유튜브인 경우 hits로 정렬
        if (aIsYoutube && bIsYoutube) {
          const aHits = a.hits || 0;
          const bHits = b.hits || 0;
          return comparePrimaryThenLatest(bHits - aHits, a, b);
        }
        
        // 둘 다 네이버인 경우 likes로 정렬
        if (!aIsYoutube && !bIsYoutube) {
          const aLike = a.like_count ?? a.likes ?? 0;
          const bLike = b.like_count ?? b.likes ?? 0;
          return comparePrimaryThenLatest(bLike - aLike, a, b);
        }
        
        // 유튜브가 네이버보다 우선 (유튜브가 위로)
        if (aIsYoutube && !bIsYoutube) return -1;
        if (!aIsYoutube && bIsYoutube) return 1;
        
        // 기본값
        return 0;
      });
      break;
    case 'match':
      sorted.sort(compareByMatchRateThenLatest);
      break;
    case 'expiry':
      sorted.sort((a, b) => {
        // 냉장고요리는 서버가 전체에서 센 개수를 붙여 준다(동의어까지) — 그대로 쓴다(2026-12-30)
        const aServer = (a as any).expiry_hit, bServer = (b as any).expiry_hit;
        if (appliedExpiryIngredients.length > 0 && aServer != null && bServer != null) {
          return Number(bServer) - Number(aServer) || compareByMatchRateThenLatest(a, b);
        }
        // 임박재료가 선택되지 않은 경우 매칭률 내림차순으로 정렬 (높은 매칭률이 먼저)
        if (appliedExpiryIngredients.length === 0) {
          return compareByMatchRateThenLatest(a, b);
        }
        
        const aIngredients = Array.isArray(a.used_ingredients)
          ? a.used_ingredients.map(i => (typeof i === 'string' ? i.trim() : ''))
          : (typeof a.used_ingredients === 'string' ? a.used_ingredients.split(',').map(i => i.trim()) : []);
        const bIngredients = Array.isArray(b.used_ingredients)
          ? b.used_ingredients.map(i => (typeof i === 'string' ? i.trim() : ''))
          : (typeof b.used_ingredients === 'string' ? b.used_ingredients.split(',').map(i => i.trim()) : []);
        
        // 임박재료 포함 개수 계산
        const aCount = appliedExpiryIngredients.filter(ing => aIngredients.includes(ing)).length;
        const bCount = appliedExpiryIngredients.filter(ing => bIngredients.includes(ing)).length;
        
        // 임박재료 개수가 다르면 임박재료가 많은 순으로 정렬
        if (aCount !== bCount) {
          return bCount - aCount;
        }

        const byLatest = compareByLatest(a, b);
        if (byLatest !== 0) return byLatest;

        return (b.match_rate || 0) - (a.match_rate || 0);
      });
      break;
    default:
      sorted.sort(compareByMatchRateThenLatest);
  }
  return sorted;
}

/**
 * 유통기한 문자열을 받아 D-day 포맷 문자열로 반환한다.
 */
export function getDDay(expiry: string): string {
  if (!expiry) return '';
  const today = new Date();
  // 앱에서 날짜는 'yyyy.mm.dd' 로 저장한다. 점 표기는 브라우저마다 해석이 달라질 수 있어
  // 대시로 바꿔서 넘긴다 (안 바꾸면 일부 환경에서 Invalid Date 가 되어 날짜가 그대로 노출됨)
  const exp = new Date(String(expiry).replace(/\./g, '-'));
  if (isNaN(exp.getTime())) return expiry;
  const diff = Math.floor((exp.getTime() - today.setHours(0,0,0,0)) / MS_PER_DAY);
  if (diff > 0) return `D-${diff}`;
  if (diff === 0) return 'D-DAY';
  return `D+${Math.abs(diff)}`;
}

/**
 * need_ingredients 기준 pill/대체 가능 로직 공통 함수
 */
export function getIngredientPillInfo({
  needIngredients,
  myIngredients,
  substituteTable,
}: {
  needIngredients: string[];
  myIngredients: string[];
  substituteTable: SubstituteTable;
}) {
  const mySet = new Set(myIngredients.map(normalize));

  // 먼저 내가 가진 재료 찾기
  const mine = needIngredients.filter(i => mySet.has(normalize(i)));
  const mineSet = new Set(mine.map(normalize));

  // 대체 가능한 재료 찾기
  let substituteTargets: string[] = [];
  let substitutes: string[] = [];

  needIngredients.forEach(needRaw => {
    const need = normalize(needRaw);
    if (mineSet.has(need)) return;
    
    // substituteTable의 키를 normalize해서 접근
    const originalKey = Object.keys(substituteTable).find(k => normalize(k) === need);
    const substituteList = originalKey ? substituteTable[originalKey] : undefined;
    
    if (!substituteList || !Array.isArray(substituteList)) return;
    
    // 내 냉장고에 있는 대체제 중 유사도 점수가 가장 높은 것만 선택
    const availableSubstitutes = substituteList
      .filter(sub => mySet.has(normalize(sub.ingredient_b)))
      .sort((a, b) => {
        const scoreA = a.similarity_score ?? 0;
        const scoreB = b.similarity_score ?? 0;
        return scoreB - scoreA;
      });
    
    if (availableSubstitutes.length > 0) {
      const bestSubstitute = availableSubstitutes[0];
      substituteTargets.push(needRaw);
      substitutes.push(`${needRaw}→${bestSubstitute.ingredient_b}`);
    }
  });

  // 대체 가능한 재료 목록
  const substituteTargetsSet = new Set(substituteTargets.map(normalize));

  // 내가 없고 대체도 불가능한 재료
  const notMineNotSub = needIngredients.filter(i => {
    const norm = normalize(i);
    return !mySet.has(norm) && !substituteTargetsSet.has(norm);
  });

  const notMineSub = substituteTargets;
  const pills = [...notMineNotSub, ...notMineSub, ...mine];

  return { pills, notMineNotSub, notMineSub, mine, substitutes };
}

/**
 * 카테고리명을 트리의 key로 변환한다.
 * FilterState의 카테고리명을 Filter_Keywords.csv의 대분류명으로 매핑
 */
export function getDictCategoryKey(category: string): string {
  const categoryMap: Record<string, string> = {
    '효능': '요리효능',
    '영양분': '요리영양분',
    '대상': '식사대상',
    'TPO': '요리TPO',
    '스타일': '요리스타일'
  };
  return categoryMap[category] || category;
}

/**
 * 카테고리 키워드 트리에서 키워드와 동의어를 추출한다.
 */
export function extractKeywordsAndSynonyms(
  category: string,
  keywords: string[],
  tree: FilterKeywordTree | null
): string[] {
  const dictKey = getDictCategoryKey(category);
  if (!tree) return [];
  if (!tree[dictKey]) return [];
  const result: string[] = [];
  keywords.forEach(keyword => {
    if (!keyword) return;
    const node = Object.values(tree[dictKey] || {}).flat().find(
      (n: FilterKeywordNode) => n.keyword && n.keyword.trim().toLowerCase() === keyword.trim().toLowerCase()
    );
    if (node) {
      const pushed = [keyword.trim(), ...node.synonyms.map((s: string) => s.trim())];
      result.push(...pushed);
    }
  });
  return result;
}

/**
 * 동의어 사전을 로드한다 (캐싱 적용)
 */
export async function loadIngredientSynonymDict(): Promise<{ [key: string]: string }> {
  const CACHE_KEY = 'ingredient_synonym_dict_cache';
  const CACHE_VERSION = '1.2'; // 1.2: 사전에 제 줄이 있는 이름은 다른 재료의 동의어로 덮지 않는다(2026-12-30)
  // 버전만 보면, 예전 값을 들고 있는 사람이 영원히 그대로다(아래 loadCoupangLinks
  // 에서 같은 문제를 겪고 TTL을 더한 바 있다). 사전 동의어는 이제 매일 자동으로
  // 늘어나므로(06:30 배치), 여기도 하루 지나면 다시 받아야 새 동의어가 반영된다.
  const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

  try {
    // 캐시 확인
    if (typeof window !== 'undefined' && window.localStorage) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        try {
          const parsedCache = JSON.parse(cached);
          const fresh = typeof parsedCache.savedAt === 'number'
            && Date.now() - parsedCache.savedAt < CACHE_TTL_MS;
          if (parsedCache.version === CACHE_VERSION && parsedCache.data && fresh) {
            return parsedCache.data;
          }
        } catch (e) {
          // 캐시 파싱 실패 시 무시하고 새로 로드
        }
      }
    }
    
    // 캐시가 없으면 새로 로드
    const csv = await fetchCsvOnce('/ingredient_profile_dict_with_substitutes.csv');
    
    const lines = csv.split('\n');
    const header = lines[0].split(',');
    const nameIdx = header.indexOf('keyword');
    const synonymsIdx = header.indexOf('synonyms');
    const categoryIdx = header.indexOf('대분류');
    
    // CSV 파싱 함수 (따옴표로 감싸진 필드 처리)
    const parseCSVLine = (line: string): string[] => {
      const result: string[] = [];
      let current = '';
      let inQuotes = false;
      
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
          result.push(current.trim());
          current = '';
        } else {
          current += char;
        }
      }
      result.push(current.trim()); // 마지막 필드
      return result;
    };
    
    const ingredientDict: { [key: string]: string } = {};
    // 사전에 **제 줄이 있는 이름**. 다른 재료의 동의어 칸에도 적혀 있으면(통깨 ← 참깨, 단호박 ← 호박) 제 줄이 이긴다 —
    // 서버(backend/ingredient_dictionary.py)와 같은 규칙. 예전엔 뒤에 나온 줄이 덮어서, 참깨만 있어도 「통깨 있음」으로 보였다.
    const ownNames = new Set<string>();
    let processedCount = 0;
    let synonymCount = 0;
    
    lines.slice(1).forEach((line, lineIdx) => {
      if (!line.trim()) return; // 빈 줄 스킵
      
      const values = parseCSVLine(line);
      if (values.length <= Math.max(nameIdx, synonymsIdx, categoryIdx)) {
        return; // 컬럼 수 부족
      }
      
      const keyword = values[nameIdx]?.trim();
      const synonymsStr = values[synonymsIdx]?.trim();
      const category = values[categoryIdx]?.trim();
      
      if (keyword && category === '재료') {
        // keyword를 keyword로 매핑
        ingredientDict[keyword] = keyword;
        ownNames.add(keyword);
        processedCount++;
        
        // synonyms 파싱 (쉼표로 구분, 빈 값 제거)
        if (synonymsStr) {
          const synonyms = synonymsStr.split(',').map(s => s.trim()).filter(s => s.length > 0);
          synonyms.forEach(synonym => {
            if (synonym && synonym !== keyword) { // 중복 제거
              ingredientDict[synonym] = keyword;
              synonymCount++;
              
              // 디버깅: 처음 몇 개만 로그
              if (synonymCount <= 5 || synonym === '깐대파' || synonym === '대파') {
                console.log(`[loadIngredientSynonymDict] 동의어 매핑: "${synonym}" → "${keyword}"`);
              }
            }
          });
        }
      }
    });
    ownNames.forEach(name => { ingredientDict[name] = name; });
    
    console.log(`[loadIngredientSynonymDict] 동의어 사전 로드 완료: ${processedCount}개 재료, ${synonymCount}개 동의어`);
    
    // 캐시에 저장
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({
          version: CACHE_VERSION,
          data: ingredientDict,
          savedAt: Date.now()
        }));
      } catch (e) {
        console.warn('[recipeUtils] 동의어 사전 캐시 저장 실패:', e);
      }
    }
    
    return ingredientDict;
  } catch (error) {
    console.warn('[recipeUtils] 동의어 사전 로드 실패:', error);
    return {};
  }
}

// 동의어 사전을 메모이제이션
export let ingredientSynonymDictCache: { [key: string]: string } | null = null;
/** 읽는 중인 사전. 같이 기다린다 — 예전엔 「읽는 중」이면 **안 기다리고** 넘어가 재료 이름이 대표어로 안 바뀐 채 나갔다(2026-12-30). */
let synonymDictPromise: Promise<void> | null = null;
function ensureSynonymDict(): Promise<void> {
  if (ingredientSynonymDictCache) return Promise.resolve();
  if (!synonymDictPromise) {
    synonymDictPromise = loadIngredientSynonymDict()
      .then(dict => { ingredientSynonymDictCache = dict; })
      .finally(() => { synonymDictPromise = null; });
  }
  return synonymDictPromise;
}

/**
 * 동의어를 keyword로 변환한다
 * @param ingredientName 재료명 (동의어일 수 있음)
 * @returns keyword (표준 재료명)
 */
export async function convertSynonymToKeyword(ingredientName: string): Promise<string> {
  if (!ingredientName) return ingredientName;
  
  // 캐시가 없으면 로드
  await ensureSynonymDict();
  
  // 동기적으로 사용할 수 있도록 즉시 반환 (캐시가 있으면)
  if (ingredientSynonymDictCache) {
    return ingredientSynonymDictCache[ingredientName] || ingredientName;
  }
  
  // 캐시가 없으면 비동기로 로드 후 반환
  if (!ingredientSynonymDictCache) {
    ingredientSynonymDictCache = await loadIngredientSynonymDict();
  }
  
  return ingredientSynonymDictCache[ingredientName] || ingredientName;
}

/**
 * 동의어를 keyword로 변환한다 (동기 버전, 캐시가 이미 로드되어 있어야 함)
 * @param ingredientName 재료명 (동의어일 수 있음)
 * @param dict 동의어 사전 (선택사항, 없으면 캐시 사용)
 * @returns keyword (표준 재료명)
 */
export function convertSynonymToKeywordSync(ingredientName: string, dict?: { [key: string]: string }): string {
  if (!ingredientName) return ingredientName;
  
  const synonymDict = dict || ingredientSynonymDictCache;
  if (synonymDict) {
    return synonymDict[ingredientName] || ingredientName;
  }
  
  return ingredientName;
}

/**
 * 서버로 보낼 "내 재료"를 재료 사전의 대표어로 맞춰서 돌려준다.
 *
 * 왜 필요한가: 백엔드(app.py)는 재료 사전을 모르고 my_ingredients 문자열을
 * 그대로 FIND_IN_SET / REGEXP 로 비교한다. 반면 레시피의 used_ingredients 는
 * 사전 대표어로 저장돼 있다. 그래서 냉장고에 옛 대표어나 동의어가 저장돼
 * 있으면(사전이 바뀌면 생긴다) 서버 기준 매칭률·정렬·필터에서 그 재료가 통째로
 * 빠진다. 화면 매칭률은 calculateMatchRate 가 양쪽을 다시 변환해 맞히기 때문에
 * "카드의 %는 맞는데 정렬은 이상한" 상태가 된다.
 *
 * 사전 캐시가 아직 안 올라왔으면 원래 이름을 그대로 쓴다 (기존 동작과 동일).
 */
export function getMyIngredientsAsKeywords(): string[] {
  const raw = getMyIngredients();
  const seen = new Set<string>();
  const result: string[] = [];
  raw.forEach(name => {
    const keyword = convertSynonymToKeywordSync(name);
    if (keyword && !seen.has(keyword)) {
      seen.add(keyword);
      result.push(keyword);
    }
  });
  // 「같이 인정」 표로 넓히지 않은 **내가 실제로 가진 것**만 돌려준다. 넓히는 건 쓰는 쪽에서:
  // 서버(app.py expand_owned)·calculateMatchRate 는 같음·포함 모두, 재료 칩(IngredientPillGroup)은
  // 같음만 「있음」이고 포함은 「대체」 칩(`다시마육수 → 코인육수`)으로 — 여기서 미리 넓히면 칩이 구분을 못 한다.
  return result;
}

/**
 * 동의어 사전을 미리 로드한다 (선택사항)
 */
export async function preloadIngredientSynonymDict(): Promise<void> {
  // 「같이 인정」 표도 함께 — 사전을 기다리는 화면은 표도 받은 뒤에 매칭한다
  const eq = loadOwnedEquivalents().catch(() => {});
  await ensureSynonymDict();
  await eq;
}

/**
 * 재료별 쿠팡 파트너스 링크를 로드한다 (캐싱 적용)
 */
export async function loadCoupangLinks(): Promise<{ [key: string]: string }> {
  const CACHE_KEY = 'coupang_links_cache';
  const CACHE_VERSION = '1.5'; // 2026-09-09 광고 링크 249개 반영
  // 버전만 보면, 예전 값을 들고 있는 사람이 영원히 그대로다.
  // 하루가 지나면 다시 받는다 — 링크를 더 채워도 저절로 반영된다.
  const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  
  console.log(`[loadCoupangLinks] 함수 호출됨 - 캐시 버전: ${CACHE_VERSION}`);
  
  try {
    // 캐시 확인
    if (typeof window !== 'undefined' && window.localStorage) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        try {
          const parsedCache = JSON.parse(cached);
          console.log(`[loadCoupangLinks] 캐시 발견:`, {
            version: parsedCache.version,
            expectedVersion: CACHE_VERSION,
            dataCount: parsedCache.data ? Object.keys(parsedCache.data).length : 0,
            hasSugar: parsedCache.data ? '설탕' in parsedCache.data : false
          });
          const fresh = typeof parsedCache.savedAt === 'number'
            && Date.now() - parsedCache.savedAt < CACHE_TTL_MS;
          if (parsedCache.version === CACHE_VERSION && parsedCache.data && fresh) {
            if (parsedCache.data['설탕']) {
              console.log(`[loadCoupangLinks] ✅ 캐시에서 설탕 링크 확인:`, parsedCache.data['설탕']);
            } else {
              console.log(`[loadCoupangLinks] ⚠️ 캐시에 설탕 링크 없음, 새로 로드 필요`);
            }
            return parsedCache.data;
          } else {
            console.log(`[loadCoupangLinks] 캐시 버전 불일치 (${parsedCache.version} !== ${CACHE_VERSION}), 새로 로드`);
          }
        } catch (e) {
          console.log(`[loadCoupangLinks] 캐시 파싱 실패:`, e);
          // 캐시 파싱 실패 시 무시하고 새로 로드
        }
      } else {
        console.log(`[loadCoupangLinks] 캐시 없음, 새로 로드`);
      }
    }
    
    // 캐시가 없으면 새로 로드
    const csv = await fetchCsvOnce('/ingredient_profile_dict_with_substitutes.csv');
    
    const lines = csv.split('\n');
    const header = lines[0].split(',');
    const nameIdx = header.indexOf('keyword');
    const linkIdx = header.indexOf('coupang_link');
    const categoryIdx = header.indexOf('대분류');
    
    // coupang_link 컬럼이 없으면 빈 객체 반환
    if (linkIdx === -1) {
      console.log('[loadCoupangLinks] coupang_link 컬럼이 없습니다. CSV에 컬럼을 추가해주세요.');
      return {};
    }
    
    // CSV 파싱 함수 (따옴표로 감싸진 필드 처리)
    const parseCSVLine = (line: string): string[] => {
      const result: string[] = [];
      let current = '';
      let inQuotes = false;
      
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
          result.push(current.trim());
          current = '';
        } else {
          current += char;
        }
      }
      result.push(current.trim()); // 마지막 필드
      return result;
    };
    
    const linksDict: { [key: string]: string } = {};
    let processedCount = 0;
    let skippedCount = 0;
    
    console.log(`[loadCoupangLinks] CSV 파싱 시작 - 총 ${lines.length - 1}개 행`);
    console.log(`[loadCoupangLinks] 컬럼 인덱스: keyword=${nameIdx}, coupang_link=${linkIdx}, 대분류=${categoryIdx}`);
    
    lines.slice(1).forEach((line, lineIndex) => {
      if (!line.trim()) return; // 빈 줄 스킵
      
      const values = parseCSVLine(line);
      if (values.length <= Math.max(nameIdx, linkIdx, categoryIdx)) {
        skippedCount++;
        if (lineIndex < 5) {
          console.log(`[loadCoupangLinks] 컬럼 수 부족 스킵 (행 ${lineIndex + 2}): ${values.length}개 컬럼`);
        }
        return; // 컬럼 수 부족
      }
      
      const keyword = values[nameIdx]?.trim();
      const link = values[linkIdx]?.trim();
      const category = values[categoryIdx]?.trim();
      
      // 디버깅: 설탕 행 확인
      if (keyword === '설탕' || (lineIndex < 5 && keyword)) {
        console.log(`[loadCoupangLinks] 행 ${lineIndex + 2} 파싱:`, {
          keyword,
          category,
          link,
          linkLength: link?.length,
          hasLink: !!link && link.trim() !== '',
          valuesLength: values.length
        });
      }
      
      // 재료이고 링크가 있으면 저장
      if (keyword && category === '재료' && link && link.trim() !== '') {
        linksDict[keyword] = link.trim();
        processedCount++;
        // 디버깅: 설탕 링크 확인
        if (keyword === '설탕') {
          console.log(`[loadCoupangLinks] ✅ 설탕 링크 발견: ${link.trim()}`);
          console.log(`[loadCoupangLinks] 설탕 링크가 linksDict에 저장됨:`, linksDict['설탕']);
        }
      } else if (keyword === '설탕') {
        console.log(`[loadCoupangLinks] ⚠️ 설탕 행 처리 실패:`, {
          keyword,
          category,
          link,
          categoryMatch: category === '재료',
          hasLink: !!link && link.trim() !== ''
        });
      }
    });
    
    console.log(`[loadCoupangLinks] 쿠팡 링크 로드 완료: ${processedCount}개 재료, ${skippedCount}개 행 스킵`);
    console.log(`[loadCoupangLinks] 로드된 링크 키 목록:`, Object.keys(linksDict).slice(0, 10));
    if (linksDict['설탕']) {
      console.log(`[loadCoupangLinks] ✅ 최종 확인 - 설탕 링크:`, linksDict['설탕']);
    } else {
      console.log(`[loadCoupangLinks] ❌ 설탕 링크가 최종 딕셔너리에 없습니다!`);
    }
    
    // 전역 캐시 업데이트
    coupangLinksCache = linksDict;
    
    // 캐시에 저장
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({
          version: CACHE_VERSION,
          savedAt: Date.now(),
          data: linksDict
        }));
      } catch (e) {
        console.warn('[recipeUtils] 쿠팡 링크 캐시 저장 실패:', e);
      }
    }
    
    return linksDict;
  } catch (error) {
    console.warn('[recipeUtils] 쿠팡 링크 로드 실패:', error);
    return {};
  }
}

export type CoupangAdEntry = {
  url: string;
  priority: number;
};

export type CoupangAdsMap = {
  [ingredientKeyword: string]: CoupangAdEntry[];
};

/**
 * 별도 광고 운영 CSV(coupang_ads.csv) 로드
 * - 컬럼: ingredient_keyword,coupang_url,priority,active (+ recipe_count, rank 는 참고용)
 * - active !== 'Y' 는 제외
 * - coupang_url 이 빈 행은 건너뛴다 → 링크를 아직 안 채운 재료는 광고가 뜨지 않음
 * - ingredient별 priority 오름차순 정렬
 *
 * 컬럼은 헤더 이름으로 찾으므로 참고용 컬럼(recipe_count, rank)이 늘어도 영향 없다.
 */
export async function loadCoupangAds(): Promise<CoupangAdsMap> {
  const CACHE_KEY = 'coupang_ads_cache';
  // 광고 후보 목록을 레시피 사용 빈도 기준으로 다시 만들면서 캐시 무효화
  //
  // 2026-09-09 다시 올린다 — 링크를 249개 채웠다. **이걸 안 올리면 예전에
  // 링크가 하나도 없던 시절에 방문한 사람은 빈 결과를 영원히 들고 있다.**
  const CACHE_VERSION = '1.2';
  // 버전만 보면, 예전 값을 들고 있는 사람이 영원히 그대로다.
  // 하루가 지나면 다시 받는다 — 링크를 더 채워도 저절로 반영된다.
  const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        try {
          const parsedCache = JSON.parse(cached);
          const fresh = typeof parsedCache.savedAt === 'number'
            && Date.now() - parsedCache.savedAt < CACHE_TTL_MS;
          if (parsedCache.version === CACHE_VERSION && parsedCache.data && fresh) {
            return parsedCache.data as CoupangAdsMap;
          }
        } catch {
          // ignore broken cache
        }
      }
    }

    const response = await fetch('/coupang_ads.csv');
    if (!response.ok) {
      return {};
    }
    const csv = await response.text();
    const lines = csv.split('\n').filter(line => line.trim());
    if (lines.length < 2) {
      return {};
    }

    const parseCSVLine = (line: string): string[] => {
      const result: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') inQuotes = !inQuotes;
        else if (char === ',' && !inQuotes) {
          result.push(current.trim());
          current = '';
        } else current += char;
      }
      result.push(current.trim());
      return result;
    };

    const header = parseCSVLine(lines[0]).map(h => h.trim().toLowerCase());
    const ingredientIdx = header.indexOf('ingredient_keyword');
    const urlIdx = header.indexOf('coupang_url');
    const priorityIdx = header.indexOf('priority');
    const activeIdx = header.indexOf('active');
    if (ingredientIdx === -1 || urlIdx === -1) {
      return {};
    }

    const adsMap: CoupangAdsMap = {};
    for (const line of lines.slice(1)) {
      const values = parseCSVLine(line);
      const ingredient = values[ingredientIdx]?.trim();
      const url = values[urlIdx]?.trim();
      const activeRaw = activeIdx >= 0 ? values[activeIdx]?.trim() : 'Y';
      const isActive = (activeRaw || 'Y').toUpperCase() === 'Y';
      const priorityRaw = (priorityIdx >= 0 ? values[priorityIdx]?.trim() : '') || '';
      const priorityUpper = priorityRaw.toUpperCase();
      const letterPriorityMap: { [k: string]: number } = { A: 1, B: 2, C: 3, D: 4 };
      const priority = priorityUpper in letterPriorityMap
        ? letterPriorityMap[priorityUpper]
        : (Number.isFinite(Number(priorityRaw)) ? Number(priorityRaw) : 1000);

      if (!ingredient || !url || !isActive) continue;
      if (!adsMap[ingredient]) adsMap[ingredient] = [];
      adsMap[ingredient].push({ url, priority });
    }

    Object.keys(adsMap).forEach(key => {
      adsMap[key].sort((a, b) => a.priority - b.priority);
    });

    coupangAdsCache = adsMap;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ version: CACHE_VERSION, savedAt: Date.now(), data: adsMap }));
      } catch {
        // ignore local cache write failures
      }
    }
    return adsMap;
  } catch (error) {
    console.warn('[recipeUtils] 쿠팡 광고 CSV 로드 실패:', error);
    return {};
  }
}

// 쿠팡 링크 캐시
export let coupangLinksCache: { [key: string]: string } | null = null;
export let coupangAdsCache: CoupangAdsMap | null = null;

/**
 * 읽는 중인 약속을 들고 있는다.
 *
 * 예전에는 `loading...` 이라는 **불리언**만 뒀다. 그래서 이미 읽는 중이면
 * `preload...()` 가 **아무것도 안 하고 즉시 끝났다** — 캐시는 아직 비어 있는데
 * 부른 쪽은 "다 됐다" 로 받는다.
 *
 * 광고 카드가 한 화면에 여러 장 있으면 동시에 부른다. 첫 장만 실제로 읽고
 * 나머지는 즉시 통과해, **파트너스 링크 대신 그냥 쿠팡 검색**을 붙였다.
 * (실측: 광고 7장 중 2장이 그랬다. 수수료가 안 붙는데 눌리면 쿠팡으로 가니
 *  눈으로는 멀쩡해 보인다)
 *
 * 약속을 들고 있으면 뒤에 온 쪽도 **같이 기다린다.**
 */
let loadingCoupangLinks: Promise<void> | null = null;
let loadingCoupangAds: Promise<void> | null = null;

/**
 * 쿠팡 링크를 미리 로드한다 (선택사항)
 */
export async function preloadCoupangLinks(): Promise<void> {
  if (coupangLinksCache) return;
  if (!loadingCoupangLinks) {
    loadingCoupangLinks = loadCoupangLinks()
      .then(map => { coupangLinksCache = map; })
      .finally(() => { loadingCoupangLinks = null; });
  }
  await loadingCoupangLinks;
}

export async function preloadCoupangAds(): Promise<void> {
  if (coupangAdsCache) return;
  if (!loadingCoupangAds) {
    loadingCoupangAds = loadCoupangAds()
      .then(map => { coupangAdsCache = map; })
      .finally(() => { loadingCoupangAds = null; });
  }
  await loadingCoupangAds;
}