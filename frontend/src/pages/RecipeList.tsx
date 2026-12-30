import { shareSubstituteTable } from '../utils/substituteStore';
import { loadSubstituteTable } from '../utils/substituteTableLoader';
import axios, { AxiosResponse } from 'axios';
import RecipeCardSkeleton from '../components/RecipeCardSkeleton';
import FloatingScanLoader from '../components/FloatingScanLoader';
import IngredientLegend from '../components/IngredientLegend';
import React, { useState, useEffect, useMemo, useCallback, useRef, useLayoutEffect } from 'react';
import { setPageContext } from '../utils/pageContext';
import BottomNavBar from '../components/BottomNavBar';
import { useNavigate, useLocation } from 'react-router-dom';
import BrandMark from '../components/brand/BrandMark';
import 완료하기버튼 from '../assets/완료하기버튼.png';
import 공유하기버튼 from '../assets/공유하기버튼.png';
import 기록하기버튼 from '../assets/기록하기버튼.png';
import FilterModal from '../components/FilterModal';
import RecipeCard from '../components/RecipeCard';
import VirtualizedRecipeList, { VirtualizedRecipeListRef } from '../components/VirtualizedRecipeList';
import { Recipe, RecipeActionState, FilterState, SubstituteInfo } from '../types/recipe';
import { getMyIngredients, getMyIngredientsAsKeywords, sortRecipes, calculateMatchRate, extractKeywordsAndSynonyms, FilterKeywordTree, getDictCategoryKey, preloadIngredientSynonymDict, ingredientSynonymDictCache } from '../utils/recipeUtils';
import RecipeToast from '../components/RecipeToast';
import { takePrefetched, PREFETCH_SIZE, defaultMatchRateMin, setFridgeScreenLoading, DEFAULT_MATCH_MIN, getShuffleSeed, consumePageReload } from '../utils/recipePrefetch';
import { fetchCsvOnce } from '../utils/csvOnce';
// import Slider from 'rc-slider';
// import 'rc-slider/assets/index.css';
import GroupTitle from '../components/ui/GroupTitle';
import RecipeSortBar from '../components/RecipeSortBar';
import { getIngredientPillInfo } from '../utils/recipeUtils';
import { 
  addRecipeToLocalStorage, 
  removeRecipeFromLocalStorage, 
  getRecipesFromLocalStorage,
  getRecipeActionState,
  buildRecipeActionStatesForRecipes,
  copyRecipeUrlToClipboard,
  guardGuestSave,
} from '../utils/recipeStorage';
import { useAuth } from '../context/AuthContext';
import GuideOverlay from '../components/GuideOverlay';
import { markUsageGuideFinished, markUsageGuideOpened, usageGuideTotalSteps, USAGE_GUIDE_STEPS } from '../utils/onboardingPrompts';
import {
  loadRecentSearches, addRecentSearch, removeRecentSearch, clearRecentSearches,
  conditionKey, isDefaultCondition, describeCondition, type SearchCondition,
} from '../utils/recentSearches';

// 사용법 안내(GuideOverlay)에서 "즐겨찾기(☆)" 처럼 글자로 아이콘을 대신 적어 두면
// 실제 버튼 모양과 안 맞거나(즐겨찾기는 카드 위 어두운 원+별) 폰트에 따라 글자가
// 깨져 보일 수 있다(기록 안내의 `⟎`가 그랬다). 카드에 실제로 쓰는 아이콘을 그대로 보여준다.
const GuideFavoriteIcon: React.FC = () => (
  <span
    aria-hidden="true"
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 20,
      height: 20,
      borderRadius: '50%',
      background: 'rgba(34,34,34,0.7)',
      verticalAlign: 'middle',
      margin: '0 2px',
    }}
  >
    <svg width={13} height={13} viewBox="0 0 24 24">
      <path
        d="M12 2.75l2.72 5.51 6.08.88-4.4 4.29 1.04 6.05L12 16.62 6.56 19.48l1.04-6.05-4.4-4.29 6.08-.88L12 2.75z"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  </span>
);

const GuideActionIcon: React.FC<{ src: string; alt: string }> = ({ src, alt }) => (
  <img
    src={src}
    alt={alt}
    width={18}
    height={18}
    style={{ verticalAlign: 'middle', margin: '0 2px' }}
  />
);

// =====================
// 상수
// =====================

const TOAST_DURATION = 1500;
const CSV_INGREDIENT_URL = '/ingredient_profile_dict_with_substitutes.csv';
const STORAGE_KEY = 'recipe_sortbar_state_fridge';
const STORAGE_KEY_MYFRIDGE = 'myfridge_ingredients';

// =====================
// 정렬 옵션
// =====================

const categoryOptions = ['한식', '중식', '양식'];
const timeOptions = ['30분 이하', '1시간 이하', '상관없음'];

// =====================
// 필터 키워드
// =====================

const FILTER_KEYWORDS = {
  효능: [
    { title: '다이어트/체중조절/식이조절', keywords: ['저지방', '저칼로리', '저당', '무설탕', '무염', '고단백', '다이어트', '포만감', '칼로리', '글레스테롤', '무염', '저염', '무가당'] },
    { title: '소화·배변·영양 흡수', keywords: ['소화', '변비', '식이섬유'] },
    { title: '노화·피부·세포 관련', keywords: ['노화', '저속노화', '주름개선', '항산화', '세포벽'] },
    { title: '면역·활력·에너지 회복', keywords: ['면역력', '에너지', '신진대사', '컨디션', '피로'] },
    { title: '해독·순환·디톡스', keywords: ['디톡스', '숙취해소', '혈액순환', '독소'] },
    { title: '질환·염증·호흡기', keywords: ['염증완화', '질환', '기관지', '호흡기', '세균'] },
    { title: '성분 특성/영양제어', keywords: ['단백질', '글루텐', '무염', '무설탕', '비정제원당'] },
    { title: '건강식·한방·보양식', keywords: ['건강', '보양', '보양음식', '약재', '한방'] },
    { title: '식이제한/특수식단', keywords: ['채식', '당뇨', '글루텐'] },
    { title: '수면·신경 안정', keywords: ['불면증'] },
  ],
  영양분: [
    { title: '', keywords: ['단백질', '아미노산', '오메가', '타우린', '카페인', '비타민', '비타민C', '비타민B', '비타민D', '미네랄', '무기질', '칼슘', '칼륨', '아연', '식이섬유', '그래놀라', '탄수화물'] },
  ],
  대상: [
    { title: '', keywords: ['부모님', '남편', '와이프', '아이', '가족', '어르신', '직장인', '환자'] },
  ],
  TPO: [
    { title: '용도', keywords: ['반찬', '술안주', '와인', '소풍'] },
    { title: '시간대', keywords: ['주말', '아침', '브런치', '간식', '점심', '저녁', '야식'] },
    { title: '상황/장소', keywords: ['운동전', '운동후', '캠핑', '명절', '생일', '추억', '소풍', '잔치상', '여행'] },
    { title: '난이도', keywords: ['초간단', '심플한', '난이도하', '초보', '즉석', '귀차니즘'] },
    { title: '계절·시기', keywords: ['봄', '여름', '가을', '겨울', '환절기', '초복', '중복', '말복', '동지'] },
  ],
  스타일: [
    { title: '', keywords: ['이국', '프랑스', '이탈리안', '스페인', '멕시코', '지중해', '프랑스', '중화', '베트남', '그리스', '서양', '태국', '동남아', '일본', '전통', '강원도', '경양식', '궁중', '경상도', '전라도', '황해도', '키토', '가니쉬', '오마카세'] },
  ],
};

// =====================
// 초기 상태
// =====================

const initialFilterState: FilterState = {
  효능: [],
  영양분: [],
  대상: [],
  TPO: [],
  스타일: [],
};

// =====================
// 유틸리티 함수
// =====================

/**
 * 게시일자 포맷을 변환한다
 */
function formatDate(dateString: string): string {
  let d = new Date(dateString);
  if (isNaN(d.getTime())) {
    const parts = dateString.split('-');
    if (parts.length === 3) {
      return `${parts[0].slice(2)}-${parts[1]}-${parts[2]}`;
    }
    return dateString;
  }
  const yy = String(d.getFullYear()).slice(2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * D-day를 계산한다
 */
function getDDay(expiry: string): string {
  if (!expiry) return '';
  const today = new Date();
  const exp = new Date(expiry);
  if (isNaN(exp.getTime())) return expiry;
  const diff = Math.floor((exp.getTime() - today.setHours(0,0,0,0)) / (1000*60*60*24));
  if (diff > 0) return `D-${diff}`;
  if (diff === 0) return 'D-DAY';
  return `D+${Math.abs(diff)}`;
}

/**
 * 정렬/필터바 초기 상태를 가져온다
 */
function getInitialSortBarState(): {
  sortType: string;
  matchRange: [number, number];
  maxLack: number | 'unlimited';
  appliedExpiryIngredients: string[];
} {
  // 냉장고가 비어 있으면 매칭률순 + 30~100% 필터로 시작하면 안 된다.
  // 내 재료가 하나도 없으면 모든 레시피의 매칭률이 0% 이고, 하한 미만은 필터에서
  // 전부 걸러져 화면에 아무것도 안 뜬다(로딩이 안 끝난 것처럼 보인다).
  // 그럴 땐 최신순으로 시작하고 매칭 구간도 열어 둔다.
  const hasIngredients = getMyIngredients().length > 0;

  // 이후 사용자가 변경한 값은 sessionStorage에 저장되어 유지됨
  return {
    sortType: hasIngredients ? 'match' : 'latest',
    // 하한 30% → 10%(2026-10-08 사용자 요청 — 30%면 고를 수 있는 레시피가 너무 좁다). recipePrefetch 의
    // `defaultMatchRateMin()` 과 같은 값이어야 미리 받아 둔 첫 화면을 쓸 수 있다.
    matchRange: (hasIngredients ? [DEFAULT_MATCH_MIN, 100] : [0, 100]) as [number, number],
    maxLack: 'unlimited',
    appliedExpiryIngredients: [], // 임박재료 없음
  };
}

/** 「최근 검색조건」에서 기본값으로 치는 조건(검색어 없음 + 정렬바 기본값) */
function buildBaseCondition(): SearchCondition {
  const b = getInitialSortBarState();
  return {
    keyword: '',
    sortType: b.sortType,
    matchRange: b.matchRange,
    maxLack: b.maxLack,
    selectedChannel: [],
    includeIngredients: [],
    excludeIngredients: [],
    categoryKeywords: {},
    expiryIngredients: [],
  };
}

/**
 * 내 냉장고 재료 객체를 가져온다
 */
function getMyIngredientObjects() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY_MYFRIDGE) || 'null');
    if (data && Array.isArray(data.frozen) && Array.isArray(data.fridge) && Array.isArray(data.room)) {
      return [...data.frozen, ...data.fridge, ...data.room];
    }
  } catch (error) {
    console.warn('[RecipeList] 내 냉장고 재료 로드 실패:', error);
  }
  return [];
}

/**
 * 레시피를 정규화한다
 */
function normalizeRecipe(recipe: any) {
  return {
    id: recipe.id,
    title: recipe.title,
    content: recipe.content || '',
    author: recipe.author || '',
    date: recipe.date || '',
    body: recipe.body || recipe.content || recipe.description || '',
    description: recipe.description || '',
    thumbnail: recipe.thumbnail || recipe.image || '',
    used_ingredients: recipe.used_ingredients || '',
    used_ingredients_block: recipe.used_ingredients_block || '',
    block_reason: recipe.block_reason || '',
    link: recipe.link || '',
    platform: recipe.platform || 'youtube',
    channel: recipe.channel || 'youtube',
    likes: recipe.likes || recipe.like || 0,
    comments: recipe.comments || recipe.comment || 0,
    substitutes: recipe.substitutes || [],
    match_rate: recipe.match_rate || recipe.match || 0,
    my_ingredients: recipe.my_ingredients || [],
    need_ingredients: recipe.need_ingredients || [],
    created_at: recipe.created_at || '',
    updated_at: recipe.updated_at || '',
    like_count: recipe.like_count || 0,
    comment_count: recipe.comment_count || 0,
    post_time: recipe.post_time || '',
    collected_at: recipe.collected_at || '',
    hits: recipe.hits || 0,
    action: recipe.action,
  };
}

/**
 * 재료 사전을 로드한다 (캐싱 적용)
 */
async function loadIngredientDictionary(): Promise<string[]> {
  // `ingredient_dict_cache` 라는 이름을 MyFridge.tsx·FilterModal.tsx 도 각자
  // 다른 모양(배열이 아니라 {이름: 대표어} 객체)으로 같이 쓰고 있었다 — 버전
  // 번호가 우연히 같아지면(과거 실제로 그랬다) 서로 다른 모양의 캐시를 그대로
  // 읽어 배열 메서드가 없는 객체를 배열처럼 쓰다 깨지는 사고로 이어질 수 있어
  // 이 화면만의 키로 분리한다.
  const CACHE_KEY = 'ingredient_dict_names_cache';
  const CACHE_VERSION = '1.0';
  // 버전만 보면 예전 값을 들고 있는 사람이 영원히 그대로다 — 사전은 매일
  // 자동으로 바뀌므로(06:30 배치) 하루 지나면 다시 받는다.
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
            console.log('[RecipeList] 캐시된 재료 사전 사용');
            return parsedCache.data;
          }
        } catch (e) {
          // 캐시 파싱 실패 시 무시하고 새로 로드
        }
      }
    }

    // 캐시가 없으면 새로 로드
    const csv = await fetchCsvOnce(CSV_INGREDIENT_URL);

    const lines = csv.split('\n');
    const header = lines[0].split(',');
    const nameIdx = header.indexOf('keyword');

    if (nameIdx === -1) return [];

    const ingredients = lines.slice(1)
      .map(line => line.split(',')[nameIdx]?.trim())
      .filter(name => !!name && name !== 'keyword');

    // 캐시에 저장
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({
          version: CACHE_VERSION,
          data: ingredients,
          savedAt: Date.now()
        }));
        console.log('[RecipeList] 재료 사전 캐시 저장 완료');
      } catch (e) {
        console.warn('[RecipeList] 캐시 저장 실패:', e);
      }
    }
    
    return ingredients;
  } catch (error) {
    console.warn('[RecipeList] 재료 사전 로드 실패:', error);
    return [];
  }
}

/**
 * 레시피 데이터를 페이징으로 로드한다
 */
async function loadRecipesPaged(
  page = 1, 
  size = 20, 
  filters: {
    matchRateMin?: number;
    matchRateMax?: number;
    sortBy?: string;
    platform?: string;
    keyword?: string;
    includeIngredients?: string[];
    excludeIngredients?: string[];
    categoryKeywords?: Record<string, string[]>;
    appliedExpiryIngredients?: string[];
    maxLack?: number;
    expiryFirst?: boolean;
  } = {},
  categoryKeywordTree?: FilterKeywordTree | null
): Promise<{recipes: any[], total: number, corrected?: string}> {
  try {
    // 환경변수가 없거나 빈 문자열이면 프로덕션 URL 사용
    // 로컬 개발 시 백엔드가 실행 중이면 localhost:5000 사용, 아니면 프로덕션 URL 사용
    const envApiUrl = import.meta.env?.VITE_API_BASE_URL;
    let apiUrl = 'https://refrigeratorcode-production.up.railway.app'; // 기본값: 프로덕션
    
    if (envApiUrl && envApiUrl.trim() !== '') {
      const trimmedUrl = envApiUrl.trim();
      // localhost:5000이 설정되어 있으면 그대로 사용 (백엔드 서버 실행 필요)
      if (trimmedUrl.includes('localhost:5000')) {
        apiUrl = trimmedUrl;
      } else {
        apiUrl = trimmedUrl;
      }
    }
    
    // 필터링 API 사용 - 필터가 가장 우선적으로 적용
    const params = new URLSearchParams({
      page: page.toString(),
      size: size.toString(),
      sort_by: filters.sortBy || 'match_rate'
    });
    // 같은 매칭률 안에서 섞는 순서 — 새로 받을 때마다 다른 seed(recipePrefetch.getShuffleSeed)
    if ((filters.sortBy || 'match_rate') === 'match_rate') {
      params.append('shuffle_seed', String(getShuffleSeed()));
    }
    
    // 재료 매칭도 필터 추가
    if (filters.matchRateMin !== undefined) {
      params.append('match_rate_min', filters.matchRateMin.toString());
    }
    if (filters.matchRateMax !== undefined) {
      params.append('match_rate_max', filters.matchRateMax.toString());
    }
    
    // 필터 파라미터 추가 (가장 우선순위)
    if (filters.platform) {
      params.append('platform', filters.platform);
    }
    
    if (filters.keyword) {
      params.append('keyword', filters.keyword);
    }
    
    if (filters.includeIngredients && filters.includeIngredients.length > 0) {
      params.append('include_ingredients', filters.includeIngredients.join(','));
    }
    
    if (filters.excludeIngredients && filters.excludeIngredients.length > 0) {
      params.append('exclude_ingredients', filters.excludeIngredients.join(','));
    }
    
    if (filters.categoryKeywords && Object.keys(filters.categoryKeywords).length > 0) {
      const hasAnyKeyword = Object.values(filters.categoryKeywords).some(keywords => keywords.length > 0);
      if (hasAnyKeyword) {
        // 동의어를 포함하여 키워드 확장
        const expanded: Record<string, string[]> = {};
        Object.entries(filters.categoryKeywords).forEach(([category, keywords]) => {
          if (keywords && keywords.length > 0) {
            const expandedKeywords = categoryKeywordTree
              ? extractKeywordsAndSynonyms(category, keywords, categoryKeywordTree)
              : keywords;
            expanded[category] = expandedKeywords;
          }
        });
        params.append('category_keywords', JSON.stringify(expanded));
      }
    }

    // 임박재료 필터 추가
    if (filters.appliedExpiryIngredients && filters.appliedExpiryIngredients.length > 0) {
      params.append('applied_expiry_ingredients', filters.appliedExpiryIngredients.join(','));
      if (filters.expiryFirst) params.append('expiry_first', '1');
    }
    // 부족해도 되는 재료 — 서버가 전체에서 거른다. 예전엔 받아 온 200건 안에서만 걸러 뒤에 있는 게 안 나왔다(2026-12-30).
    if (filters.maxLack !== undefined) params.append('max_lack', String(filters.maxLack));

    // 서버가 매칭률을 계산할 수 있도록 내 보유 재료 전달.
    // 서버는 재료 사전을 모르고 문자열을 그대로 비교하므로, 여기서 대표어로
    // 맞춰서 보낸다 (안 그러면 동의어·옛 대표어가 서버 매칭에서 통째로 빠진다).
    // 사전을 다 읽을 때까지 기다린다(최대 2.5초 — 못 읽어도 서버가 이름을 맞춰 준다). 안 기다리면 앱을 막 켠 때
    // 「계란」이 그대로 나가 결과가 다르고, 미리 받아 둔 첫 화면과 조건이 어긋나 같은 요청을 두 번 했다(2026-12-30).
    await Promise.race([
      preloadIngredientSynonymDict().catch(() => {}),
      new Promise<void>(resolve => setTimeout(resolve, 2500)),
    ]);
    try {
      const my = getMyIngredientsAsKeywords();
      if (my && my.length > 0) {
        params.append('my_ingredients', my.join(','));
      }
    } catch {}
    
    console.log('[RecipeList] loadRecipesPaged - API URL:', apiUrl, 'env:', import.meta.env?.VITE_API_BASE_URL, 'fullUrl:', `${apiUrl}/api/recipes/filter?${params.toString().substring(0, 100)}...`);
    
    // 앱을 열 때 미리 받아 둔 것이 있으면 그것을 쓴다.
    // 조건이 같은 **첫 화면**일 때만이다 — 필터를 걸었거나 다음 쪽이면
    // 미리 받은 것과 다른 것을 물어보는 셈이라 못 쓴다.
    //
    // ⚠️ 실제로 있었던 버그: 여기서 매칭률 구간(matchRateMin/Max)을 안
    // 봤다. 냉장고에 재료가 있으면 첫 화면은 기본이 **30~100%** 인데
    // (`getInitialSortBarState`), 미리 받아 둔 것은 그 하한이 없는 채로
    // 받아 왔다. 그래서 첫 화면부터 매칭률 낮은 레시피가 섞여 나왔고,
    // 사용자가 매칭률 구간을 바꿔도 — 그 값이 지금 검사 대상이 아니었으니
    // — 여전히 예전 캐시를 그대로 돌려주는 것처럼 보였다. 지금 필터의
    // 구간이 **미리 받을 때 쓴 것과 정확히 같을 때만** 재사용한다.
    // ⚠️ 또 하나 있었던 구멍: 임박재료 우선(`appliedExpiryIngredients`) 도
    // 안 보고 있었다. 그 모드는 `sort_by` 를 여전히 `match_rate` 로 보낸다
    // (line ~1572 참고 — "expiry는 임박재료 우선, 그 다음 매칭률"이라 서버
    // 정렬 기준 자체는 같다) — 그래서 sortBy 검사만으로는 걸러지지 않고,
    // 임박재료를 우선하라는 조건 없이 받아 둔 캐시가 그대로 나갔다.
    const canUsePrefetch =
      page === 1 && size === PREFETCH_SIZE && (filters?.sortBy || 'match_rate') === 'match_rate'
      && !filters?.keyword && !(filters?.includeIngredients?.length)
      && !(filters?.excludeIngredients?.length) && !filters?.platform
      && !(filters?.appliedExpiryIngredients?.length)
      // 테마·부족 재료를 안 보면 필터를 걸어도 미리 받아 둔 「조건 없는 목록」이 그대로 나온다(2026-12-30)
      && !Object.values(filters?.categoryKeywords || {}).some(v => v?.length) && filters?.maxLack === undefined
      && (filters?.matchRateMin ?? defaultMatchRateMin()) === defaultMatchRateMin()
      && (filters?.matchRateMax ?? 100) === 100;
    if (canUsePrefetch) {
      const early = takePrefetched();
      if (early) {
        const got = await early;
        if (got && got.recipes.length > 0) {
          console.log('[RecipeList] 미리 받아 둔 첫 화면을 씀:', got.recipes.length, '/ 전체', got.total);
          return {
            recipes: got.recipes.map((recipe: any) => ({
              ...recipe,
              date: formatDate(recipe.post_time || recipe.date || ''),
            })),
            // 서버가 준 **전체 건수** — 예전엔 받은 20개를 전체로 써서 「총 20건」에서 멈췄다
            total: got.total,
          };
        }
      }
    }

    const response: AxiosResponse<any> = await axios.get(`${apiUrl}/api/recipes/filter?${params}`);
    console.log('[RecipeList] API 전체 응답:', response.data);
    console.log('[RecipeList] API 응답 total:', response.data?.total);
    console.log('[RecipeList] API 응답 recipes 개수:', Array.isArray(response.data) ? response.data.length : (response.data?.recipes?.length || 0));
    console.log('[RecipeList] 요청 파라미터:', { page, size, filters });
    
    // response.data가 직접 배열인 경우와 response.data.recipes인 경우 모두 처리
    const recipesData = Array.isArray(response.data) ? response.data : (response.data.recipes || []);

    // 서버에서 필터링된 결과를 받아옴
    const recipes = recipesData.map((recipe: any) => ({
      ...recipe,
      date: formatDate(recipe.post_time || recipe.date || ''),
    }));

    // 플랫폼별 분포 확인
    const platformCounts: { [key: string]: number } = {};
    recipes.forEach((recipe: any) => {
      const platform = recipe.platform || 'unknown';
      platformCounts[platform] = (platformCounts[platform] || 0) + 1;
    });
    console.log('[RecipeList] API 응답 플랫폼별 분포:', platformCounts);
    
    const total = response.data?.total ?? recipes.length;
    console.log('[RecipeList] 최종 반환값:', { recipesCount: recipes.length, total });
    
    return {
      recipes,
      total,
      // 검색어가 어디에도 없어 서버가 비슷한 이름으로 고쳐 찾았을 때만(댄장찌개 → 된장찌개)
      corrected: response.data?.corrected_keyword || undefined
    };
  } catch (error) {
    // **더미로 바꿔치기하지 않는다.**
    //
    // 예전에는 여기서 `fetchRecipesDummy()` 를 돌려줬다. 요청이 실패해도
    // **성공한 것처럼** 몇 건이 돌아오니, 부르는 쪽은 실패를 알 방법이 없었고
    // 화면에는 "총 2건" 짜리 엉뚱한 목록이 떴다. 그마저 화면 쪽 필터에
    // 걸리면 아무것도 안 남아 흰 화면이 됐다 — 사용자에게는 "필터를 만지면
    // 카드가 아예 안 나온다" 로 보였다. 로그도 `warn` 한 줄뿐이라 알 수 없었다.
    //
    // 실패는 실패라고 알린다. 부르는 쪽이 안내와 '다시 시도' 를 띄운다.
    console.error('[RecipeList] 레시피 로드 실패:', error);
    throw error;
  }
}

/**
 * **화면 밖에 두는 첫 페이지 요청.**
 *
 * 탭을 옮기면 이 화면은 사라진다. 그때 날아가던 요청의 결과는 갈 곳이 없어
 * 버려지고, 돌아오면 처음부터 다시 받았다 — "그동안 준비해 둘게요" 가
 * 거짓말이 됐다.
 *
 * React Router 는 화면만 갈아 끼우고 앱은 계속 살아 있다. 모듈에 걸어 둔
 * 약속은 탭을 옮겨도 그대로 흐르므로, 돌아왔을 때 **같은 조건이면 그 약속에
 * 다시 붙는다.** 받는 중이면 이어서 기다리고, 이미 끝났으면 그 결과를 쓴다.
 *
 * 오래된 것은 안 쓴다. 그 사이 크롤링이 돌았을 수도 있고, 무엇보다 사용자가
 * "새로 본다" 고 느끼는 시간이 있다.
 */
const INFLIGHT_FRESH_MS = 90 * 1000;
let inflightFirstPage:
  | { key: string; at: number; promise: Promise<{ recipes: any[]; total: number; corrected?: string }> }
  | null = null;

/** 같은 조건으로 받는 중이거나 방금 받아 둔 것이 있으면 그 약속을 준다. */
function shareFirstPage(
  key: string,
  start: () => Promise<{ recipes: any[]; total: number; corrected?: string }>
): Promise<{ recipes: any[]; total: number; corrected?: string }> {
  if (inflightFirstPage && inflightFirstPage.key === key
      && Date.now() - inflightFirstPage.at < INFLIGHT_FRESH_MS) {
    return inflightFirstPage.promise;
  }
  // **점은 이 요청을 따라간다.** 화면에 묶어 두면 탭을 옮기는 순간 꺼지는데,
  // 요청은 화면 밖에서 계속 돌고 있어서 거짓말이 된다.
  setFridgeScreenLoading(true);
  const promise = start();
  inflightFirstPage = { key, at: Date.now(), promise };
  promise
    .catch(() => {
      // 실패한 것을 물고 있으면 다시 시도할 수 없다.
      if (inflightFirstPage && inflightFirstPage.promise === promise) inflightFirstPage = null;
    })
    .finally(() => setFridgeScreenLoading(false));
  return promise;
}

/** 냉장고를 고쳤거나 결과를 버려야 할 때 */
export function dropInflightRecipeList(): void {
  inflightFirstPage = null;
}

// =====================
// 메인 컴포넌트
// =====================

const RecipeList: React.FC = () => {
  // =====================
  // 상태 관리
  // =====================
  
  const initialSortBarState = getInitialSortBarState();
  const [sortType, setSortType] = useState(initialSortBarState.sortType);
  const [matchRange, setMatchRange] = useState(initialSortBarState.matchRange);
  const [maxLack, setMaxLack] = useState(initialSortBarState.maxLack);
  const [appliedExpiryIngredients, setAppliedExpiryIngredients] = useState(initialSortBarState.appliedExpiryIngredients);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState<FilterState>(initialFilterState);
  const [includeInput, setIncludeInput] = useState('');
  const [excludeInput, setExcludeInput] = useState('');
  const [selectedTime, setSelectedTime] = useState('상관없음');
  const [recipes, setRecipes] = useState<any[]>([]); // 서버에서 받은 전체 데이터 (필터 버튼 조건 적용 후)
  /** 즐겨찾기만 볼지. 켜면 서버 결과 대신 기기에 담아 둔 것을 그린다. */
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [filteredRecipes, setFilteredRecipes] = useState<any[]>([]); // 클라이언트 필터링 결과 (재료 매칭도, 임박 재료, maxLack 적용)
  const [cachedFilteredRecipes, setCachedFilteredRecipes] = useState<any[]>([]); // 필터링된 전체 결과 캐시 (정렬 기준 변경 시 재사용)
  /**
   * 목록을 못 받아 왔을 때의 안내.
   *
   * 예전에는 실패해도 아무 말이 없었다 — 목록을 먼저 비우고 받으러 가는데,
   * 실패하면 스피너만 꺼지고 그리는 쪽은 `null` 을 반환해 **흰 화면**이 됐다.
   * 사용자에게는 "필터를 만지면 카드가 아예 안 나온다" 로 보였다.
   */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 요청 순번 — 늦게 온 옛 응답이 새 응답을 덮지 못하게 한다 */
  const requestSeqRef = useRef(0);
  /** 서버에서 몇 쪽까지 받았나(20건씩). 겹친 글을 빼면 개수로는 쪽을 셀 수 없다. */
  const loadedPagesRef = useRef(0);
  const backgroundBusyRef = useRef(false);
  /** 「다시 시도」 — 조건이 그대로여도 다시 받게 하는 신호 */
  const [retryNonce, setRetryNonce] = useState(0);
  /** 마지막으로 서버에 보낸 필터 — 뒷페이지를 이어 받을 때 같은 조건이어야 한다 */
  const lastFilterParamsRef = useRef<any>({});
  const [lastFilterHash, setLastFilterHash] = useState<string>(''); // 마지막 필터 조건의 해시값 (필터 변경 감지용)
  const [recipeActionStates, setRecipeActionStates] = useState<Record<number, RecipeActionState>>({});
  const [toast, setToast] = useState('');
  /**
   * 토스트에서 바로 누를 수 있는 한 가지 행동.
   *
   * "설정이 없어서 못 한다" 고 알리고 끝내면, 사용자는 토스트가 사라진 뒤
   * 그 설정이 어디 있었는지 스스로 찾아가야 한다. 알림과 해결을 한 자리에 둔다.
   */
  const [toastAction, setToastAction] =
    useState<{ label: string; onClick: () => void } | null>(null);
  const [includeKeyword, setIncludeKeyword] = useState('');
  const [keywordSearchInput, setKeywordSearchInput] = useState('');
  // 최근 검색어(기기 저장) — 검색창 아래 배지로 보여 주고, 눌러서 다시 찾는다.
  const [recentSearches, setRecentSearches] = useState<SearchCondition[]>(() => loadRecentSearches(buildBaseCondition()));
  const [allIngredients, setAllIngredients] = useState<string[]>([]);
  const [substituteTable, setSubstituteTable] = useState<{ [key: string]: { ingredient_b: string; similarity_score?: number }[] }>({});
  const [matchRateModalOpen, setMatchRateModalOpen] = useState(false);
  const [expiryModalOpen, setExpiryModalOpen] = useState(false);
  const [selectedExpiryIngredients, setSelectedExpiryIngredients] = useState<string[]>([]);
  // 즐겨찾기/완료/기록 취소 확인 (누르면 바로 지워지지 않고 한 번 더 확인한다 —
  // 마이페이지 전체보기 목록과 같은 규격)
  const [pendingRemove, setPendingRemove] = useState<{ type: 'done' | 'write' | 'favorite'; id: number } | null>(null);

  // 해제 확인창이 뜨면 직전 토스트(「추가했습니다」)는 닫는다 — 같은 자리에 두 개가 겹쳐 떠 있었다(2026-10-14).
  React.useEffect(() => { if (pendingRemove) { setToast(''); setToastAction(null); } }, [pendingRemove]);
  // 토스트는 **마지막 것 기준으로** 정해진 시간 뒤에 사라진다. 예전엔 토스트마다 타이머를
  // 따로 걸고 지우지 않아서, 앞 타이머가 새 토스트를 일찍 지우거나(목록 화면) 아예
  // 안 사라졌다(요즘인기).
  React.useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => { setToast(''); setToastAction(null); }, TOAST_DURATION);
    return () => clearTimeout(t);
  }, [toast]);
  const [showGuide, setShowGuide] = useState(false);
  const [guideStep, setGuideStep] = useState(0);
  const { isLoggedIn, user: authUser } = useAuth();
  const [selectedChannel, setSelectedChannel] = useState<string[]>([]);
  const [includeIngredients, setIncludeIngredients] = useState<string[]>([]);
  const [excludeIngredients, setExcludeIngredients] = useState<string[]>([]);
  const [selectedCategoryKeywords, setSelectedCategoryKeywords] = useState<FilterState>(initialFilterState);
  const [categoryKeywordTree, setCategoryKeywordTree] = useState<FilterKeywordTree | null>(null);
  // 페이징 관련 상태
  const [page, setPage] = useState(1);
  const [size] = useState(30); // 서버 사이드 페이지네이션용 크기
  const [correctedKeyword, setCorrectedKeyword] = useState<{ from: string; to: string } | null>(null);
  const [total, setTotal] = useState(0); // 받아 온 것 중 지금 조건(매칭 구간·부족 재료)에 맞는 개수 — 화면 페이지 나눔용
  // 서버가 알려 준 **전체** 개수. `total` 은 받아 온 개수(최대 200)로 덮여서 「총 N건」이 받아 온 만큼만 보였고,
  // 뒤쪽 이어 받기도 그 숫자를 보고 「다 받았다」고 멈췄다(2026-10-08 「총 20건에서 안 늘어난다」).
  const [serverTotal, setServerTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(0); // 로딩 진행률 (0-100)
  const progressAnimationRef = useRef<NodeJS.Timeout | null>(null); // 프로그레스 애니메이션 ref
  const currentProgressRef = useRef(0); // 현재 진행률을 추적하는 ref (애니메이션 충돌 방지)
  const listRef = useRef<VirtualizedRecipeListRef>(null);
  const backgroundLoadingRef = useRef<{ cancelled: boolean }>({ cancelled: false }); // 백그라운드 로딩 취소 플래그

  const [myIngredients, setMyIngredients] = useState<string[]>(getMyIngredients());
  const navigate = useNavigate();
  const location = useLocation();

  /**
   * 마이페이지의 **「즐겨찾기로 요리 고르기」** 로 들어왔으면 그 버튼을 켠 채로 연다.
   *
   * `useState` 의 초기값으로는 안 된다 — 이 화면이 이미 떠 있는 상태에서
   * 넘어오면 초기값은 다시 읽히지 않는다. 그래서 **이동할 때마다**
   * (`location.key` 가 바뀔 때) 본다. 사용자가 끄는 것은 그대로 유지된다 —
   * 새로 이동해 올 때만 켜진다.
   */
  useEffect(() => {
    if ((location.state as { favoriteOnly?: boolean } | null)?.favoriteOnly) {
      setFavoriteOnly(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);


  /**
   * 쿡 AI 의 「냉장고요리에서 더 보기」 — 채팅에서 쓴 검색 조건(낱말·넣을/뺄 재료)을 그대로 걸고 연다(2026-12-18).
   * 아래 저장 복원 effect 가 먼저 돌아 조건을 기본값으로 비운 **다음에** 걸려야 해서 한 박자 늦춘다.
   */
  useEffect(() => {
    const cs = (location.state as { chatSearch?: { keywords?: string[]; include?: string[]; exclude?: string[]; expiry?: string[] } } | null)?.chatSearch;
    if (!cs) return;
    const t = setTimeout(() => {
      const keyword = (cs.keywords || []).slice(0, 3).join(' ').trim();
      setPage(1);
      setKeywordSearchInput(keyword);
      setIncludeKeyword(keyword);
      setIncludeIngredients((cs.include || []).slice(0, 8));
      setExcludeIngredients((cs.exclude || []).slice(0, 8));
      // 임박 재료는 「임박 재료」 설정 칸으로(정렬도 임박순). 그새 없어진 재료는 뺀다.
      const fridge = getMyIngredients();
      const wantExpiry = (cs.expiry || []).filter((n) => fridge.includes(n)).slice(0, 5);
      setAppliedExpiryIngredients(wantExpiry);
      if (wantExpiry.length > 0) setSortType('expiry');
      // 새로고침·뒤로가기로 다시 걸리지 않게 이동 기록에서 지운다.
      try { window.history.replaceState({ ...window.history.state, usr: null }, ''); } catch { /* 무시 */ }
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  // 페이지 상태 저장/복원을 위한 키
  const STORAGE_KEY_RECIPE_LIST = 'recipe_list_state';
  const STORAGE_KEY_INGREDIENTS_HASH = 'recipe_list_ingredients_hash';
  // **고른 조건만** 따로 저장하는 키(결과 목록과 별개).
  //
  // 왜 따로 두나: 전체 상태 저장(STORAGE_KEY_RECIPE_LIST)은 `cachedFilteredRecipes`
  // 가 채워진 뒤에만 쓰인다 — 그런데 이 화면의 매칭률 조회 한 번이 2.5초 넘게
  // 걸린다. 매칭률 구간을 바꾸자마자(요청이 아직 도는 중에) 다른 탭에 갔다
  // 오면, 그 요청 결과가 반영되기 전이라 **저장된 적이 없다.** 돌아왔을 때
  // sessionStorage 에는 여전히 예전 구간이 남아 있어 "바꾼 게 원복됐다" 로
  // 보였다. 조건 자체는 고르는 즉시(응답을 기다리지 않고) 저장해서, 돌아왔을
  // 때 최소한 조건만은 그대로이게 한다 — 결과는 그 조건으로 다시 받으면 된다.
  const STORAGE_KEY_RECIPE_SETTINGS = 'recipe_list_settings';
  
  // 재료 목록의 해시값 계산 (변경 감지용)
  const getIngredientsHash = useCallback(() => {
    const ingredients = getMyIngredients();
    // 오늘 날짜도 넣는다 — 서버 매칭률순은 날마다 순서가 바뀌므로(같은 구간 안), 하루 지난 저장 결과를
    // 그대로 되살리면 「매일 같은 레시피」가 다시 생긴다(2026-10-08).
    const d = new Date();
    const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    // v: 저장 형식 버전 — 바꾸면 예전 저장분(결과·고른 조건)을 버린다. 2: 전체 건수 20 버그, 3: 매칭도 기본 30→10%, 4: 정확한 매칭률+섞기 순서(2026-10-08)
    return JSON.stringify({ v: 4, day: today, ingredients: ingredients.sort() });
  }, []);
  
  // 이전 재료 목록 해시값 저장
  const previousIngredientsHashRef = useRef<string>(getIngredientsHash());

  // 매칭률 계산 캐시 — 레시피 id -> 계산 결과.
  // 예전엔 백그라운드에서 20개씩 페이지가 도착할 때마다, 그때까지 쌓인
  // 레시피 "전체"에 대해 calculateMatchRate를 처음부터 다시 계산했다
  // (아래 큰 useEffect 참고). 페이지가 늘어날수록 매번 처음부터 다시
  // 계산하는 양도 늘어나서, 전체 페이지 수에 비례해 총 계산량이 제곱으로
  // 늘어났다 — "처음엔 빠른데 갈수록 느려지다가 멈춘 것처럼 보인다"는
  // 증상의 원인. 내 재료(myIngredients)와 동의어 사전이 그대로인 동안은
  // 같은 레시피의 매칭 결과도 그대로이므로, id별로 한 번 계산한 결과를
  // 캐시해 두고 재사용한다 — 내 재료가 바뀌면(캐시 키가 바뀌면) 전체를
  // 비우고 다시 계산한다.
  const matchRateCacheRef = useRef<{ key: string; map: Map<number, { rate: number; my_ingredients: string[]; need_ingredients: string[] }> }>({
    key: '',
    map: new Map(),
  });

  // **한 번 자리를 잡은 레시피는 그 자리에 둔다.** 뒤쪽 페이지가 백그라운드로 도착할 때마다 받은 것 전체를
  // 다시 정렬했더니(프론트 매칭률은 동의어·가중치 반영이라 서버 순서와 조금 다르다) 늦게 온 레시피가 1페이지로
  // 끼어들어, 보고 있던 카드가 자꾸 밀려났다(2026-10-15 사용자 지적). 같은 조건(정렬·구간·부족 개수·임박 재료·
  // 필터·내 재료) 안에서는 이미 놓인 순서를 고정하고, 새로 온 것만 그 뒤에 정렬해서 붙인다. 조건이 바뀌면 처음부터.
  const pinnedOrderRef = useRef<{ key: string; ids: any[] }>({ key: '', ids: [] });

  useEffect(() => {
    setKeywordSearchInput(includeKeyword);
  }, [includeKeyword]);

  const handleKeywordSearchSubmit = useCallback((event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    setPage(1);
    setIncludeKeyword(keywordSearchInput.trim());
    setFavoriteOnly(false);
    // 폰 자판을 내려 결과가 바로 보이게
    (document.activeElement as HTMLElement | null)?.blur?.();
  }, [keywordSearchInput]);

  // 지금 고른 조건 전체(검색어·정렬·매칭률·부족 재료·임박 재료·포함/제외·채널·필터)
  const currentCondition = useMemo<SearchCondition>(() => ({
    keyword: includeKeyword,
    sortType,
    matchRange: matchRange as [number, number],
    maxLack,
    selectedChannel,
    includeIngredients,
    excludeIngredients,
    categoryKeywords: selectedCategoryKeywords as unknown as Record<string, string[]>,
    expiryIngredients: appliedExpiryIngredients,
  }), [includeKeyword, sortType, matchRange, maxLack, selectedChannel, includeIngredients, excludeIngredients, selectedCategoryKeywords, appliedExpiryIngredients]);

  // 쿡 픽(밖의 추천 챗봇)이 이 화면에 걸어 둔 조건을 읽도록 알린다(utils/pageContext, 2026-11-06). 검색어·정렬·매칭률·
  // 부족 재료·임박 재료·포함/제외·채널·필터 — 사용자가 따로 말하지 않아도 쿡 픽이 이 조건을 기본으로 반영한다.
  useEffect(() => {
    const c = currentCondition;
    const names = (v: unknown) => (Array.isArray(v) ? v.map(x => String((x as any)?.name ?? x)).filter(Boolean) : []);
    const lines: string[] = [];
    if (c.keyword) lines.push(`검색어: ${c.keyword}`);
    const sortLabel: Record<string, string> = { match: '매칭률 높은 순', expiry: '임박 재료 우선', latest: '최신순' };
    lines.push(`정렬: ${sortLabel[c.sortType] || c.sortType}`);
    lines.push(`매칭률 ${c.matchRange[0]}~${c.matchRange[1]}%`);
    if (c.maxLack !== 'unlimited') lines.push(`부족한 재료 ${c.maxLack}개 이하`);
    if (names(c.expiryIngredients).length) lines.push(`임박 재료로 지정: ${names(c.expiryIngredients).join(', ')}`);
    if (names(c.includeIngredients).length) lines.push(`꼭 넣을 재료: ${names(c.includeIngredients).join(', ')}`);
    if (names(c.excludeIngredients).length) lines.push(`뺄 재료: ${names(c.excludeIngredients).join(', ')}`);
    if (names(c.selectedChannel).length) lines.push(`채널: ${names(c.selectedChannel).join(', ')}`);
    const picked: string[] = [];
    Object.values(c.categoryKeywords || {}).forEach(v => { if (Array.isArray(v)) v.forEach(k => k && picked.push(String(k))); });
    if (picked.length) lines.push(`선택한 필터: ${picked.slice(0, 10).join(', ')}`);
    setPageContext({ page: 'recipe-list', lines });
  }, [currentCondition]);
  useEffect(() => () => setPageContext(null), []);

  /**
   * 「최근 검색조건」 기록 — 사용자가 조건을 바꾸고 1.2초 가만히 있으면 그 조건 묶음을 저장한다(매번 만질 때마다
   * 쌓이지 않게). 화면에 들어온 직후 1.5초 동안은 저장된 조건을 되살리는 중이라 기록하지 않는다(탭을 오갈 때마다
   * 맨 앞으로 올라오지 않게). 전부 기본값이고 검색어도 없으면 기록할 것이 없다.
   */
  const mountedAtRef = useRef(Date.now());
  const lastConditionKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = conditionKey(currentCondition);
    if (lastConditionKeyRef.current === null || Date.now() - mountedAtRef.current < 1500) {
      lastConditionKeyRef.current = key;
      return;
    }
    if (lastConditionKeyRef.current === key) return;
    lastConditionKeyRef.current = key;
    const base = buildBaseCondition();
    if (isDefaultCondition(currentCondition, base)) return;
    const timer = window.setTimeout(() => {
      setRecentSearches(addRecentSearch(currentCondition, base));
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [currentCondition]);

  /** 검색조건을 전부 기본값으로(검색어·정렬·매칭률·부족 재료·임박 재료·포함/제외·채널·필터) */
  const resetConditions = useCallback(() => {
    const b = buildBaseCondition();
    setPage(1);
    setKeywordSearchInput('');
    setIncludeKeyword('');
    setSortType(b.sortType);
    setMatchRange(b.matchRange);
    setMaxLack(b.maxLack);
    setSelectedChannel([]);
    setIncludeIngredients([]);
    setExcludeIngredients([]);
    setSelectedCategoryKeywords(initialFilterState);
    setAppliedExpiryIngredients([]);
    setFavoriteOnly(false);
  }, []);

  /** 검색어는 두고 나머지 조건만 푼다 — 「검색은 맞는데 필터 때문에 안 나오는」 때 한 번에 */
  const clearFiltersKeepKeyword = useCallback(() => {
    const keyword = includeKeyword;
    resetConditions();
    setKeywordSearchInput(keyword);
    setIncludeKeyword(keyword);
  }, [includeKeyword, resetConditions]);

  /** 최근 검색조건을 눌렀을 때 — 그 당시 조건을 통째로 되살린다 */
  const applyRecentSearch = useCallback((c: SearchCondition) => {
    const fridge = getMyIngredients();
    const fridgeEmpty = fridge.length === 0;
    setPage(1);
    setKeywordSearchInput(c.keyword);
    setIncludeKeyword(c.keyword);
    // 냉장고가 비었으면 매칭 기반 정렬·구간은 아무것도 안 걸리니 열어 둔다(탭 복원 때와 같은 규칙)
    const wantExpiry = c.expiryIngredients.filter((n) => fridge.includes(n)); // 그새 없어진 재료는 뺀다
    setSortType(
      fridgeEmpty && (c.sortType === 'match' || c.sortType === 'expiry') ? 'latest'
        : c.sortType === 'expiry' && wantExpiry.length === 0 ? 'match'
        : c.sortType
    );
    setMatchRange(fridgeEmpty ? [0, 100] : c.matchRange);
    setMaxLack(c.maxLack);
    setSelectedChannel(c.selectedChannel);
    setIncludeIngredients(c.includeIngredients);
    setExcludeIngredients(c.excludeIngredients);
    setSelectedCategoryKeywords({ ...initialFilterState, ...(c.categoryKeywords as unknown as FilterState) });
    setAppliedExpiryIngredients(wantExpiry);
    setRecentSearches(addRecentSearch(c, buildBaseCondition())); // 쓴 것은 맨 앞으로
  }, []);
  
  // 컴포넌트 마운트 시 sessionStorage에서 상태 복원 (재료 변경 감지 포함)
  useEffect(() => {
    try {
      // 브라우저 새로고침이면 저장해 둔 목록을 버리고 새로 받는다 — 같은 매칭률 안의 순서를 새로 섞기 위해
      // (2026-10-08 「새로고침할 때마다 랜덤하게」). 다른 탭 갔다 오는 건 그대로 복원.
      if (consumePageReload()) sessionStorage.removeItem(STORAGE_KEY_RECIPE_LIST);
      // **다른 화면에 갔다가 돌아오면 검색 조건은 기본값으로 시작한다**(2026-10-22 사용자 결정 — 「최근 검색조건」으로
      // 되살린 조건이 탭을 오간 뒤에도 그대로 걸려 있어 풀리지 않았다). 풀린 조건은 「최근 검색조건」 배지로 한 번에 되살린다.
      // 예전엔 탭을 오가도 조건을 유지했는데(2026-10 「바꾼 게 원복됐다」 수정), 그 역할은 이제 배지가 맡는다.
      // 저장은 이 화면에 머무는 동안 그대로 쓰고(아래 저장 effect), 돌아올 때 여기서 버린다.
      sessionStorage.removeItem(STORAGE_KEY_RECIPE_LIST);
      sessionStorage.removeItem(STORAGE_KEY_RECIPE_SETTINGS);
      const savedState = sessionStorage.getItem(STORAGE_KEY_RECIPE_LIST);
      const savedIngredientsHash = sessionStorage.getItem(STORAGE_KEY_INGREDIENTS_HASH);
      const currentIngredientsHash = getIngredientsHash();

      // **고른 조건**의 최신 저장분. 결과가 담긴 저장(STORAGE_KEY_RECIPE_LIST)은
      // 그 결과를 낸 요청이 끝나야만 쓰이므로, 매칭률 구간을 바꾸고 응답 전에
      // 나갔다 오면 여기(조건만)가 거기(조건+결과)보다 **더 최신일 수 있다.**
      // 그럴 때는 조건은 이걸 따르고, 결과는 일단 옛 캐시로 보여준 뒤 아래
      // 필터 변경 useEffect 가 새 조건으로 다시 받아 오게 한다.
      let savedSettings: any = null;
      try {
        const raw = sessionStorage.getItem(STORAGE_KEY_RECIPE_SETTINGS);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.ingredientsHash === currentIngredientsHash) savedSettings = parsed;
        }
      } catch { /* 무시 — 없으면 그냥 예전 방식대로 */ }

      console.log('[RecipeList] 마운트 시 재료 해시 확인:', {
        savedHash: savedIngredientsHash,
        currentHash: currentIngredientsHash,
        isMatch: savedIngredientsHash === currentIngredientsHash,
        hasSavedState: !!savedState,
        hasNewerSettings: !!savedSettings
      });

      // 재료 목록이 변경되지 않았고 저장된 상태가 있으면 복원
      if (savedState && savedIngredientsHash === currentIngredientsHash) {
        const parsedState = JSON.parse(savedState);
        console.log('[RecipeList] 저장된 상태 복원:', {
          cachedRecipesCount: parsedState.cachedFilteredRecipes?.length || 0,
          total: parsedState.total,
          page: parsedState.page,
          sortType: parsedState.sortType,
          matchRange: parsedState.matchRange
        });
        
        // 상태 복원
        if (parsedState.cachedFilteredRecipes && parsedState.cachedFilteredRecipes.length > 0) {
          console.log('[RecipeList] 상태 복원 시작 - 레시피 즉시 표시');
          isRestoringState.current = true; // 복원 중 플래그 설정
          
          // 로딩 상태 및 프로그레스 바 초기화 (프로그레스 바가 표시되지 않도록)
          setLoading(false);
          setLoadingProgress(0);
          currentProgressRef.current = 0;
          
          // **조건은 더 최신 것(savedSettings)을 우선한다.** 결과(캐시된
          // 레시피)만 옛것일 수 있고, 그건 아래에서 옛 캐시로 일단 보여주고
          // 필터 변경 useEffect 가 이 조건으로 다시 받아 오게 둔다 — 그래서
          // lastFilterHash 는 그대로(parsedState 것) 둔다. 조건이 실제로
          // 바뀌었으면 이 값과 새로 계산될 filterHash 가 자연히 달라져
          // 재요청이 걸린다(그렇지 않으면 옛 결과를 새 조건인 척 보여주게 된다).
          const src = savedSettings || parsedState;
          setLastFilterHash(parsedState.lastFilterHash || '');
          initialLoadDone.current = true; // 복원했으므로 초기 로드 완료로 표시

          // 상태 복원
          setCachedFilteredRecipes(parsedState.cachedFilteredRecipes);
          setTotal(parsedState.total || 0);
          setServerTotal(parsedState.serverTotal || parsedState.total || 0);
          setPage(parsedState.page || 1);
          // 냉장고가 비어 있으면 예전에 쓰던 매칭 기반 정렬/구간을 되살리면 안 된다.
          // 전부 0% 라서 30~100% 구간에 아무것도 안 걸려 화면이 텅 빈다.
          const fridgeEmptyOnRestore = getMyIngredients().length === 0;
          const restoredSort = src.sortType || 'match';
          setSortType(
            fridgeEmptyOnRestore && (restoredSort === 'match' || restoredSort === 'expiry')
              ? 'latest'
              : restoredSort
          );
          setMatchRange(
            fridgeEmptyOnRestore ? [0, 100] : (src.matchRange || [DEFAULT_MATCH_MIN, 100])
          );
          // 「부족해도 되는 재료」도 되살린다 — 저장은 하면서 되살리지를 않아
          // 돌아올 때마다 「제한 없음」으로 풀려 있었다.
          if (src.maxLack !== undefined) setMaxLack(src.maxLack);
          setSelectedChannel(src.selectedChannel || []);
          setIncludeKeyword(src.includeKeyword || '');
          setIncludeIngredients(src.includeIngredients || []);
          setExcludeIngredients(src.excludeIngredients || []);
          setSelectedCategoryKeywords(src.selectedCategoryKeywords || initialFilterState);
          setAppliedExpiryIngredients(src.appliedExpiryIngredients || []);
          previousIngredientsHashRef.current = currentIngredientsHash;

          // 복원된 데이터로 즉시 레시피 표시 (정렬 useEffect가 실행되기 전에 미리 설정)
          // — 아직은 옛 캐시다. 조건이 바뀌었으면 잠시 뒤 필터 useEffect 가
          // 새로 받아 온 것으로 조용히 바꿔치운다.
          const restoredRecipes = parsedState.cachedFilteredRecipes;
          const restoredPage = parsedState.page || 1;
          const restoredSortType = src.sortType || 'match';
          const restoredMyIngredients = getMyIngredients();
          const restoredAppliedExpiry = src.appliedExpiryIngredients || [];
          
          // 클라이언트에서 정렬
          const sortedRecipes = sortRecipes(
            restoredRecipes,
            restoredSortType,
            restoredMyIngredients,
            restoredAppliedExpiry
          );
          
          // 페이지네이션 적용
          const startIndex = (restoredPage - 1) * size;
          const endIndex = startIndex + size;
          const paginatedRecipes = sortedRecipes.slice(startIndex, endIndex);
          
          setRecipes(paginatedRecipes);
          setMyIngredients(restoredMyIngredients);
          
          console.log('[RecipeList] 상태 복원 완료 - 레시피 즉시 표시됨:', {
            recipesCount: paginatedRecipes.length,
            total: parsedState.total,
            page: restoredPage,
            lastFilterHash: parsedState.lastFilterHash
          });
          
          // 복원 완료 후 플래그 해제.
          //
          // **푸는 것만으로는 부족하다.** 필터 effect 는 복원 중에 `return`
          // 했는데, 플래그가 풀려도 의존성이 그대로면 다시 돌지 않는다.
          // 신호를 하나 올려 다시 돌게 한다 — 그때 조건을 비교해서 같으면
          // 넘어가고, 사용자가 바꿔 둔 것이 있으면 새로 받는다.
          setTimeout(() => {
            isRestoringState.current = false;
            setRestoreDone(n => n + 1);
          }, 500);
          
          return; // 복원했으면 초기 재료 설정 스킵
        }
      } else {
        // **결과 캐시가 없어도 고른 조건은 되살린다.**
        //
        // 조건은 고르는 즉시 따로 저장해 두는데(`STORAGE_KEY_RECIPE_SETTINGS`),
        // 되살리는 코드가 **결과 캐시가 있을 때만** 도는 가지 안에 들어 있었다.
        // 그래서 결과 저장이 없거나(첫 요청이 아직 안 끝났거나, 레시피를 통째로
        // 담느라 sessionStorage 가 꽉 차 저장이 조용히 실패했거나) 하면,
        // 조건이 멀쩡히 저장돼 있는데도 **전부 기본값으로 돌아갔다** —
        // 탭을 두어 번 오가면 매칭도·임박재료·정렬·필터가 초기화되던 것이 이것이다.
        //
        // 되살리는 것은 조건뿐이다. 목록은 아래 필터 useEffect 가 이 조건으로
        // 다시 받아 온다.
        if (savedSettings) {
          console.log('[RecipeList] 결과 캐시는 없지만 고른 조건은 되살립니다');
          const fridgeEmpty = getMyIngredients().length === 0;
          const s = savedSettings;
          const wantSort = s.sortType || 'match';
          setSortType(
            fridgeEmpty && (wantSort === 'match' || wantSort === 'expiry') ? 'latest' : wantSort
          );
          setMatchRange(fridgeEmpty ? [0, 100] : (s.matchRange || [DEFAULT_MATCH_MIN, 100]));
          if (s.maxLack !== undefined) setMaxLack(s.maxLack);
          setSelectedChannel(s.selectedChannel || []);
          setIncludeKeyword(s.includeKeyword || '');
          setIncludeIngredients(s.includeIngredients || []);
          setExcludeIngredients(s.excludeIngredients || []);
          setSelectedCategoryKeywords(s.selectedCategoryKeywords || initialFilterState);
          setAppliedExpiryIngredients(s.appliedExpiryIngredients || []);
        }

        // 재료 목록이 변경되었거나 저장된 상태가 없으면 재료 해시 업데이트
        console.log('[RecipeList] 재료 목록이 변경되었거나 저장된 상태 없음 - 다시 로드 필요:', {
          savedHash: savedIngredientsHash,
          currentHash: currentIngredientsHash,
          hasSavedState: !!savedState
        });
        
        // 재료가 변경되었으면 상태 초기화 및 다시 로드
        if (savedIngredientsHash && savedIngredientsHash !== currentIngredientsHash) {
          console.log('[RecipeList] 재료 목록 변경 감지 (마운트 시) - 상태 초기화 및 다시 로드');
          setCachedFilteredRecipes([]);
          setRecipes([]);
          setFilteredRecipes([]);
          setLastFilterHash('');
          initialLoadDone.current = false;
          dropInflightRecipeList();   // 재료가 바뀌면 받아 둔 것은 못 쓴다
          
          // sessionStorage 초기화
          sessionStorage.removeItem(STORAGE_KEY_RECIPE_LIST);
        }
        
        sessionStorage.setItem(STORAGE_KEY_INGREDIENTS_HASH, currentIngredientsHash);
        previousIngredientsHashRef.current = currentIngredientsHash;
      }
    } catch (error) {
      console.warn('[RecipeList] 상태 복원 실패:', error);
    }
  }, [getIngredientsHash]); // 재료 해시가 변경될 때마다 확인

  /**
   * 마운트 시 내 재료를 읽어 온다.
   *
   * 여기서 **기본 재료를 채우지 않는다.** 예전에는 재료가 비어 있으면
   * initializeDefaultIngredients() 로 기본 재료를 넣었는데, 그 바람에 내 냉장고에서
   * [모두 지우기] 로 비운 직후 이 화면에 들어오면 재료가 되살아났다. 사용자에겐
   * "지웠는데 매칭률이 계속 나온다" 로 보였다.
   *
   * 기본 재료 투입은 내 냉장고(MyFridge)의 몫이다. 거기에만 계정별 투입 표시와
   * DB 상태 확인이 있어서 "한 번만" 넣는 판단을 할 수 있다. 목록 화면은 냉장고에
   * 있는 그대로를 쓴다 — 비어 있으면 매칭률 0%, 정렬은 최신순으로 시작한다.
   */
  useEffect(() => {
    setMyIngredients(getMyIngredients());
  }, []);

  /**
   * 냉장고가 비어 있으면 정렬을 항상 최신순으로, 매칭 구간은 열어 둔다.
   *
   * 내 재료가 없으면 모든 레시피의 매칭률이 0% 다. 그 상태에서 매칭률순 +
   * 30~100% 구간이 걸려 있으면 **아무것도 안 걸려 화면이 텅 빈다.** 기본값은
   * getInitialSortBarState() 가 이미 그렇게 잡지만, 세션에 저장된 예전 설정이
   * 복원되거나 재료를 지운 뒤 그대로 머무는 경우가 있어 여기서 한 번 더 맞춘다.
   *
   * 재료가 생기면 건드리지 않는다 — 그때부터는 사용자가 고른 정렬이 유효하다.
   */
  useEffect(() => {
    if (myIngredients.length > 0) return;
    setSortType(prev => (prev === 'match' || prev === 'expiry' ? 'latest' : prev));
    setMatchRange(prev => (prev[0] > 0 ? [0, 100] : prev));
  }, [myIngredients.length]);

  // localStorage 변경 감지 및 myIngredients 업데이트
  useEffect(() => {
    const updateMyIngredients = () => {
      const ingredients = getMyIngredients();
      console.log('[RecipeList] 재료 업데이트:', {
        count: ingredients.length,
        ingredients: ingredients,
        localStorageKeys: Object.keys(localStorage),
        hasMyFridgeKey: localStorage.getItem('myfridge_ingredients') !== null
      });
      setMyIngredients(ingredients);
    };

    // 페이지 포커스 시 업데이트
    const handleFocus = () => {
      console.log('[RecipeList] 페이지 포커스 - 재료 업데이트');
      updateMyIngredients();
    };

    // storage 이벤트 리스너 (다른 탭에서 변경 시)
    const handleStorageChange = (e: StorageEvent) => {
      console.log('[RecipeList] storage 이벤트:', e.key);
      if (e.key === 'myfridge_ingredients') {
        updateMyIngredients();
      }
    };

    // CustomEvent 리스너 (같은 탭에서 변경 시)
    const handleLocalStorageChange = (e: Event) => {
      const customEvent = e as CustomEvent;
      console.log('[RecipeList] localStorageChange 이벤트:', customEvent.detail);
      if (customEvent.detail?.key === 'myfridge_ingredients') {
        updateMyIngredients();
      }
    };

    // location 변경 시 업데이트 (페이지 이동 시)
    updateMyIngredients();

    // 주기적으로 재료 확인 (localStorage 동기화 문제 해결)
    const intervalId = setInterval(() => {
      const current = getMyIngredients();
      if (current.length !== myIngredients.length) {
        console.log('[RecipeList] 주기적 재료 확인 - 변경 감지:', {
          before: myIngredients.length,
          after: current.length
        });
        updateMyIngredients();
      }
    }, 1000); // 1초마다 확인

    window.addEventListener('focus', handleFocus);
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('localStorageChange', handleLocalStorageChange);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('localStorageChange', handleLocalStorageChange);
    };
  }, [location, myIngredients.length]);

  // Filter_Keywords.csv 로드 (캐싱 적용)
  useEffect(() => {
    const CACHE_KEY = 'filter_keywords_cache';
    const CACHE_VERSION = '1.1'; // 2026-10-15 오븐·백패킹 추가 — 버전을 올려야 기기에 저장된 옛 목록 대신 새 목록을 받는다
    const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

    // 캐시 확인
    if (typeof window !== 'undefined' && window.localStorage) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        try {
          const parsedCache = JSON.parse(cached);
          const fresh = typeof parsedCache.savedAt === 'number'
            && Date.now() - parsedCache.savedAt < CACHE_TTL_MS;
          if (parsedCache.version === CACHE_VERSION && parsedCache.data && fresh) {
            console.log('[RecipeList] 캐시된 Filter_Keywords 사용');
            setCategoryKeywordTree(parsedCache.data);
            return;
          }
        } catch (e) {
          // 캐시 파싱 실패 시 무시하고 새로 로드
        }
      }
    }
    
    // 캐시가 없으면 새로 로드
    fetchCsvOnce('/Filter_Keywords.csv')
      .then(csv => {
        const lines = csv.split('\n').filter(Boolean);
        const header = lines[0].split(',').map(h => h.trim());
        const idxMap = {
          대분류: header.indexOf('대분류'),
          중분류: header.indexOf('중분류'),
          키워드: header.indexOf('키워드'),
          동의어: header.indexOf('동의어'),
        };
        const tree: FilterKeywordTree = {};
        
        // CSV 파싱 헬퍼 함수 (따옴표 안의 쉼표 처리)
        const parseCSVLine = (line: string): string[] => {
          const result: string[] = [];
          let current = '';
          let inQuotes = false;
          
          for (let i = 0; i < line.length; i++) {
            const char = line[i];
            
            if (char === '"') {
              inQuotes = !inQuotes;
            } else if (char === ',' && !inQuotes) {
              result.push(current);
              current = '';
            } else {
              current += char;
            }
          }
          result.push(current);
          
          return result;
        };
        
        for (let i = 1; i < lines.length; ++i) {
          const cols = parseCSVLine(lines[i]);
          const main = cols[idxMap.대분류]?.trim();
          const sub = cols[idxMap.중분류]?.trim();
          const keyword = cols[idxMap.키워드]?.trim();
          
          let synonymText = cols[idxMap.동의어]?.trim() || '';
          synonymText = synonymText.replace(/^["']|["']$/g, '');
          const synonyms = synonymText
            .split(/[,/|]/)
            .map(s => s.trim())
            .filter(Boolean);
          
          if (!main || !sub || !keyword) continue;
          
          if (!tree[main]) tree[main] = {};
          if (!tree[main][sub]) tree[main][sub] = [];
          tree[main][sub].push({ keyword, synonyms });
        }
        
        // 캐시에 저장
        if (typeof window !== 'undefined' && window.localStorage) {
          try {
            localStorage.setItem('filter_keywords_cache', JSON.stringify({
              version: CACHE_VERSION,
              data: tree,
              savedAt: Date.now()
            }));
            console.log('[RecipeList] Filter_Keywords 캐시 저장 완료');
          } catch (e) {
            console.warn('[RecipeList] 캐시 저장 실패:', e);
          }
        }
        
        setCategoryKeywordTree(tree);
      })
      .catch(error => {
        console.error('Failed to load Filter_Keywords.csv:', error);
        setCategoryKeywordTree({});
      });
  }, []);

  // =====================
  // 이벤트 핸들러
  // =====================

  /**
   * 즐겨찾기/완료/기록 취소 확인
   */
  const handleRemoveConfirm = () => {
    if (!pendingRemove) return;
    removeRecipeFromLocalStorage(pendingRemove.type, pendingRemove.id);
    // 서버에서도 지운다. 안 지우면 다른 기기에서 되살아난다.
    void syncToServer(pendingRemove.type, pendingRemove.id, true);
    setRecipeActionStates(prev => ({ ...prev, [pendingRemove.id]: getRecipeActionState(pendingRemove.id) }));
    showToast(
      pendingRemove.type === 'done'
        ? '레시피 완료를 취소했습니다!'
        : pendingRemove.type === 'write'
          ? '레시피 기록을 취소했습니다!'
          : '레시피 즐겨찾기를 취소했습니다!'
    );
    setPendingRemove(null);
  };

  /**
   * 즐겨찾기/완료/기록 취소 안 함
   */
  const handleRemoveUndo = () => {
    setPendingRemove(null);
  };

  /**
   * 토스트 메시지를 표시한다
   */
  const showToast = (
    message: string,
    action?: { label: string; onClick: () => void }
  ) => {
    setToast(message);
    setToastAction(action ?? null);
  };

  /**
   * 즐겨찾기 버튼 클릭 처리
   */
  const handleFavoriteClick = (id: number) => {
    const isActive = getRecipeActionState(id).favorite;
    const recipe = recipes.find(r => r.id === id);

    if (!isActive) {
      if (recipe && !getRecipesFromLocalStorage('favorite').some((r: any) => r.id === id)) {
        // 비회원은 즐겨찾기 3개까지(4번째부터 로그인 확인창)
        if (!guardGuestSave('favorite', id)) return;
        const normalized = normalizeRecipe(recipe);
        addRecipeToLocalStorage('favorite', normalized);
        void syncToServer('favorite', id);
      }
      setRecipeActionStates(prev => ({ ...prev, [id]: getRecipeActionState(id) }));
      showToast('레시피를 즐겨찾기에 추가했습니다!');
    } else {
      setPendingRemove({ type: 'favorite', id });
    }
  };

  /**
   * 완료 버튼 클릭 처리
   */
  /**
   * 눌린 것을 **서버에도** 남긴다.
   *
   * 기기에만 두면 이 기기에서만 보인다. 요리 캘린더는 서버를 읽으므로,
   * 여기서 완료를 눌러도 캘린더에는 아무것도 안 떴다.
   *
   * 실패해도 막지 않는다 — 기기 저장은 이미 끝났고, 화면은 그걸로 그린다.
   * 비회원은 서버에 계정이 없으니 기기 저장이 전부다.
   */

  const syncToServer = React.useCallback(
    async (type: 'favorite' | 'done' | 'write', id: number, remove = false) => {
      if (!isLoggedIn || !authUser?.id) return;
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      if (!token) return;
      const endpoint =
        type === 'favorite' ? 'favorite-recipes'
        : type === 'done' ? 'completed-recipes'
        : 'recorded-recipes';
      const base = (import.meta.env && import.meta.env.VITE_API_BASE_URL)
        || 'https://refrigeratorcode-production.up.railway.app';
      try {
        await fetch(
          `${base}/api/users/${authUser.id}/${endpoint}${remove ? '/' + id : ''}`,
          remove
            ? { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }
            : {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ recipe_id: id }),
              },
        );
      } catch (e) {
        console.error(`[RecipeList] ${type} 서버 반영 실패:`, e);
      }
    },
    [isLoggedIn, authUser?.id],
  );

  const handleDoneClick = (id: number) => {
    const isActive = getRecipeActionState(id).done;
    
    if (!isActive) {
      // 완료 추가 전에 5개 조건 체크
      const recipe = recipes.find(r => r.id === id);
      if (recipe && !getRecipesFromLocalStorage('done').some((r: any) => r.id === id)) {
        // 비회원은 완료 3개까지(4번째부터 로그인 확인창)
        if (!guardGuestSave('done', id)) return;
        
        // 조건 통과 시 레시피 저장
        const normalized = normalizeRecipe(recipe);
        addRecipeToLocalStorage('done', normalized);
        void syncToServer('done', id);
        setRecipeActionStates(prev => ({ ...prev, [id]: getRecipeActionState(id) }));
        showToast('레시피를 완료했습니다!');
        // 「냉장고에서 다 쓴 재료」는 전역 UsedUpHost 가 완료 기록을 듣고 묻는다(어느 화면에서 완료하든).
      }
    } else {
      // 완료 취소
      setPendingRemove({ type: 'done', id });
    }
  };

  /**
   * 기록 버튼 클릭 처리
   */
  const handleWriteClick = (id: number) => {
    const isActive = getRecipeActionState(id).write;
    
    if (!isActive) {
      // 기록 추가 전에 5개 조건 체크
      const recipe = recipes.find(r => r.id === id);
      if (recipe && !getRecipesFromLocalStorage('write').some((r: any) => r.id === id)) {
        // 비회원은 기록 3개까지(4번째부터 로그인 확인창)
        if (!guardGuestSave('write', id)) return;
        
        // 조건 통과 시 레시피 저장
        const normalized = normalizeRecipe(recipe);
        addRecipeToLocalStorage('write', normalized);
        void syncToServer('write', id);
        setRecipeActionStates(prev => ({ ...prev, [id]: getRecipeActionState(id) }));
        showToast('레시피를 기록했습니다!');
      }
    } else {
      // 기록 취소
      setPendingRemove({ type: 'write', id });
    }
  };

  /**
   * 공유 버튼 클릭 처리
   */
  const handleShareClick = (recipe: any) => {
    try {
      copyRecipeUrlToClipboard(recipe);
      showToast('URL이 복사되었습니다!');
    } catch {
      showToast('URL 복사에 실패했습니다.');
    }
  };

  /**
   * 레시피 액션 처리
   */
  const handleRecipeAction = (recipe: any, action: string) => {
    switch (action) {
      case 'favorite':
        handleFavoriteClick(recipe.id);
        break;
      case 'done':
        handleDoneClick(recipe.id);
        break;
      case 'write':
        handleWriteClick(recipe.id);
        break;
      case 'share':
        handleShareClick(recipe);
        break;
    }
  };

  useEffect(() => {
    // 「즐겨찾기로 요리 고르기」를 켜면 화면은 즐겨찾기 목록을 그리는데, 상태
    // 맵은 `recipes` 로만 만들어 그 카드들의 버튼이 꺼져 보였다(2026-09-15).
    const syncActionStates = () => {
      setRecipeActionStates(buildRecipeActionStatesForRecipes(
        favoriteOnly ? [...recipes, ...getRecipesFromLocalStorage('favorite')] : recipes,
      ));
    };

    syncActionStates();

    const handleRecipeStorageChange = (event: Event) => {
      const key = (event as CustomEvent<{ key?: string }>).detail?.key;
      if (
        key === 'my_recorded_recipes' ||
        key === 'my_completed_recipes' ||
        key === 'my_favorite_recipes'
      ) {
        syncActionStates();
      }
    };

    const handleStorageChange = (event: StorageEvent) => {
      if (
        event.key === 'my_recorded_recipes' ||
        event.key === 'my_completed_recipes' ||
        event.key === 'my_favorite_recipes'
      ) {
        syncActionStates();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncActionStates();
      }
    };

    window.addEventListener('localStorageChange', handleRecipeStorageChange);
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('focus', syncActionStates);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('localStorageChange', handleRecipeStorageChange);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('focus', syncActionStates);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [recipes, favoriteOnly]);

  // Reverting changes made to the filter button functionality
  // Remove the handleFilterButtonClick function and FilterModal rendering
  // This will restore the previous state before the recent changes

  // Remove the handleFilterButtonClick function
  // Remove the FilterModal rendering block

  // Ensure the previous state is restored
  // No changes to the existing filter button functionality

  // =====================
  // 사이드 이펙트
  // =====================

  // 재료 사전 및 대체재료 테이블 병렬 로드 (API 호출 최적화)
  useEffect(() => {
    // 두 CSV 파일을 병렬로 로드하여 로딩 시간 단축
    Promise.all([
      loadIngredientDictionary(),
      loadSubstituteTable(),
      preloadIngredientSynonymDict() // 동의어 사전도 미리 로드
    ]).then(([ingredients, substitutes]) => {
      setAllIngredients(ingredients);
      setSubstituteTable(substitutes);
      shareSubstituteTable(substitutes);
      console.log('[RecipeList] CSV 파일 병렬 로드 완료');
      console.log('[RecipeList] 대체제 테이블 로드 확인:', {
        substituteTableKeys: Object.keys(substitutes).length,
        sampleKeys: Object.keys(substitutes).slice(0, 5),
        sampleData: Object.keys(substitutes).slice(0, 2).map(key => ({
          ingredient_a: key,
          substitutes: substitutes[key]
        }))
      });
    }).catch(error => {
      console.error('[RecipeList] CSV 파일 로드 실패:', error);
    });
  }, []);

  // 초기 로드 완료 여부 추적 (중복 쿼리 방지)
  const initialLoadDone = useRef(false);
  const isRestoringState = useRef(false); // 상태 복원 중인지 여부
  /**
   * 복원이 끝났음을 필터 effect 에 알리는 신호.
   *
   * 복원 중에는 그 effect 가 그냥 `return` 하는데, 플래그를 푸는 것만으로는
   * **의존성이 안 바뀌어 다시 돌지 않는다.** 그래서 다른 탭에 다녀오면
   * 바꿔 둔 정렬·필터가 반영되지 않고 옛 결과가 그대로 남아 있었다.
   */
  const [restoreDone, setRestoreDone] = useState(0);
  
  // 초기 로드는 필터 조건 변경 useEffect에서 처리하므로 별도의 초기 로드 useEffect 제거

  // 가이드 단계 정의
  const guideSteps = [
    {
      targetSelector: '[data-guide-target="match-rate-button"]',
      message: '내 냉장고 재료와 레시피의 매칭률을\n조정할 수 있어요.',
      position: 'bottom' as const,
    },
    {
      targetSelector: '[data-guide-target="expiry-button"]',
      message: '유통기한이 임박한 재료를 선택해서\n그 재료를 활용한 레시피를 우선 볼 수 있어요.',
      position: 'bottom' as const,
    },
    {
      targetSelector: '[data-guide-target="sort-dropdown"]',
      message: '여기서 레시피 정렬 기준을 선택할 수 있어요.',
      position: 'bottom' as const,
    },
    {
      targetSelector: '[data-guide-target="filter-button"]',
      message: '효능, 영양분, 대상, TPO 등\n다양한 조건으로 레시피를 필터링할 수 있어요.',
      position: 'bottom' as const,
    },
    {
      targetSelector: '[data-guide-target="recipe-favorite-button"]',
      message: (
        <>
          <GuideFavoriteIcon /> 버튼을 누르면 레시피가 즐겨찾기 되어요.
          <br />
          즐겨찾는 레시피는 마이페이지에서 확인할 수 있어요.
        </>
      ),
      position: 'left' as const,
    },
    {
      targetSelector: '[data-guide-target="recipe-done-button"]',
      message: (
        <>
          <GuideActionIcon src={완료하기버튼} alt="완료" /> 버튼을 누르면 레시피를 완료 상태로 저장해요.<br />
          완료 레시피는 마이페이지에서 확인할 수 있어요.
        </>
      ),
      position: 'left' as const,
    },
    // 카드 버튼 순서(완료 · 기록 · 공유)와 같게 — 기록이 10번째, 링크 복사가 11번째(2026-10-09 요청).
    {
      targetSelector: '[data-guide-target="recipe-write-button"]',
      message: (
        <>
          <GuideActionIcon src={기록하기버튼} alt="기록" /> 버튼을 누르면 레시피를 기록 상태로 저장해요.<br />
          기록 레시피는 마이페이지에서 확인할 수 있어요.
        </>
      ),
      position: 'left' as const,
    },
    {
      targetSelector: '[data-guide-target="recipe-share-button"]',
      message: (
        <>
          <GuideActionIcon src={공유하기버튼} alt="공유" /> 레시피 링크를 복사해요.
        </>
      ),
      position: 'left' as const,
    },
    // 레시피 창(2026-11-08 「가이드에 쿡 코치·요약·읽어 주기가 빠졌다」) — 카드를 누르면 열리는 창은 가이드가 띄울 수 없으니
    // 첫 카드 사진을 짚고 창 안에 뭐가 있는지(본문 요약·읽어 주기·쿡 코치)를 한 번에 말한다.
    {
      targetSelector: '[data-guide-target="recipe-photo"]',
      message: (
        <>
          레시피를 누르면 본문을 <b>요약</b>해 보여 줘요.<br />
          <b>읽어 주기</b>로 듣고, <b>쿡 코치</b>에게 물어보세요.
        </>
      ),
      position: 'bottom' as const,
    },
    // 마지막 — 하단 「쿡 AI」 탭. 다음 단계부터는 요리 캘린더로 넘어간다.
    {
      targetSelector: '[data-guide-target="cook-ai-tab"]',
      message: '말로 편하게 시켜 보세요.\nAI가 재료를 넣고, 요리를 찾고,\n식단까지 짜 드려요.',
      position: 'top' as const,
    },
  ];

  /**
   * 진행 표시("(5/18)")용. 예전엔 `isLoggedIn ? 4 : 3` 이었는데, 없어진 '저장 버튼'
   * 단계를 로그인 때만 세고 있어서 3/12 다음이 5/12로 튀었다. 단계 수는
   * onboardingPrompts 한 곳에서만 센다.
   */
  const myFridgeGuideStepCount = USAGE_GUIDE_STEPS.myFridge;
  const fullGuideTotalSteps = usageGuideTotalSteps(isLoggedIn);

  // 가이드 표시 로직
  React.useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const forceShowGuide = urlParams.get('showGuide') === 'true';
    const fromGuide = urlParams.get('fromGuide') === 'true';
    const guideShown = localStorage.getItem('recipe_guide_shown');
    const myFridgeGuideCompleted = localStorage.getItem('myfridge_guide_completed');

    console.log('[RecipeList] 가이드 표시 로직 체크:', {
      myFridgeGuideCompleted,
      guideShown,
      forceShowGuide,
      fromGuide,
      loading,
      filteredRecipesLength: filteredRecipes.length,
      recipesLength: recipes.length,
      showGuideState: showGuide
    });

    // 강제 표시 또는 내냉장고 가이드에서 온 경우에는 guideShown 무시
    const shouldForceShow = forceShowGuide || fromGuide || myFridgeGuideCompleted === 'true';
    
    // 가이드가 이미 표시 중이거나, 강제 표시가 아닌데 이미 본 경우 스킵
    if (showGuide || (!shouldForceShow && guideShown)) {
      return;
    }

    // 내냉장고 가이드에서 온 경우 또는 플래그가 있는 경우
    const shouldShowGuide = shouldForceShow;

    if (shouldShowGuide) {
      if (myFridgeGuideCompleted === 'true') {
        localStorage.removeItem('myfridge_guide_completed');
      }

      const timer = setTimeout(() => {
        // 주소 정리는 **실제로 띄울 때** 한다. 효과 본문에서 먼저 지우면, 개발
        // 모드(StrictMode)가 효과를 두 번 돌릴 때 첫 타이머는 정리로 취소되고
        // 두 번째는 표시가 사라진 주소를 읽어 가이드가 아예 안 떴다.
        if (fromGuide) window.history.replaceState({}, '', '/recipe-list');
        console.log('[RecipeList] 가이드 표시 실행');
        markUsageGuideOpened();
        setShowGuide(true);
        setGuideStep(0);
      }, 300);

      return () => clearTimeout(timer);
    }
  }, [showGuide]);

  // 필터 조건 및 정렬 기준 변경 감지
  // 초기 로드 시에도 기본값 [DEFAULT_MATCH_MIN, 100]을 사용하도록 보장
  /**
   * 실제로 거는 매칭률 구간. **검색어가 있고 구간이 기본값이면 하한을 두지 않는다**(2026-12-30) — 이름을 대고 찾는 사람은
   * 냉장고와 덜 맞아도 그 요리를 보고 싶다. 하한 10% 때문에 「두쫀쿠」 65건 중 14건만 나왔다. 직접 고른 구간은 그대로 지킨다.
   */
  const effectiveMatchRange = useMemo<[number, number]>(
    () => (includeKeyword.trim() && matchRange[0] === DEFAULT_MATCH_MIN && matchRange[1] === 100
      ? [0, 100] : [matchRange[0], matchRange[1]]),
    [includeKeyword, matchRange]);

  const filterHash = useMemo(() => {
    return JSON.stringify({
      selectedChannel,
      includeKeyword,
      includeIngredients,
      excludeIngredients,
      selectedCategoryKeywords,
      matchRange: effectiveMatchRange,
      appliedExpiryIngredients,
      maxLack,
      sortType // 정렬 기준도 필터 해시에 포함
    });
  }, [selectedChannel, includeKeyword, includeIngredients, excludeIngredients, selectedCategoryKeywords, effectiveMatchRange, appliedExpiryIngredients, maxLack, sortType]);

  /*
   * 점은 여기서 켜고 끄지 않는다.
   *
   * 예전에는 이 화면의 `loading` 을 그대로 넘기고, 화면이 사라질 때 껐다.
   * 그런데 요청은 화면 밖(`shareFirstPage`)에서 계속 도는 터라 **탭을 옮기는
   * 순간 점만 꺼지고 실제로는 아직 받는 중**이었다. 그래서 점을 요청 쪽에
   * 묶었다 — 화면이 사라져도 요청이 살아 있으면 점도 살아 있다.
   */

  // 필터 조건이 변경되면 전체 필터링된 결과를 한 번에 받아서 캐싱
  useEffect(() => {
    // 상태 복원 중이면 스킵
    if (isRestoringState.current) {
      console.log('[RecipeList] 상태 복원 중 - 필터 변경 useEffect 스킵');
      return;
    }
    
    // 필터 조건이 변경되지 않았으면 스킵 (단, 초기 로드 시에는 실행)
    // (결과가 0건인 조건도 「받은 것」이다 — 예전엔 0건이면 같은 조건을 한 번 더 받아 화면이 두 번 깜빡였다.)
    if (filterHash === lastFilterHash && initialLoadDone.current) {
      return;
    }

    // 이번 요청의 순번. 늦게 온 옛 응답이 새 응답을 덮지 못하게 한다.
    const mySeq = ++requestSeqRef.current;
    backgroundBusyRef.current = false;

    setLoading(true);
    setLoadError(null);
    // 기존 애니메이션 정리
    if (progressAnimationRef.current) {
      clearInterval(progressAnimationRef.current);
      progressAnimationRef.current = null;
    }
    // 백그라운드 로딩 취소
    backgroundLoadingRef.current.cancelled = true;
    backgroundLoadingRef.current = { cancelled: false }; // 새 인스턴스 생성
    setLoadingProgress(0);
    currentProgressRef.current = 0; // ref도 초기화
    setRecipes([]);
    setFilteredRecipes([]);
    setCachedFilteredRecipes([]);
    
    // 필터 조건과 재료 매칭도 필터를 서버에 전달 (사용자가 선택한 정렬 기준 사용).
    // 냉장고가 비어 있으면 구간이 [0, 100] 이라 아무것도 안 걸러진다(getInitialSortBarState 설명 참고).
    // sortType을 서버 API의 sort_by 형식으로 변환
    const getSortByForAPI = (sortType: string): string => {
      switch (sortType) {
        case 'match': return 'match_rate';
        case 'latest': return 'date';
        case 'popular': return 'popular';
        case 'expiry': return 'match_rate'; // expiry는 임박재료 우선, 그 다음 매칭률
        default: return 'match_rate';
      }
    };
    
    const filterParams = {
      matchRateMin: effectiveMatchRange[0],
      matchRateMax: effectiveMatchRange[1],
      sortBy: getSortByForAPI(sortType), // 사용자가 선택한 정렬 기준 사용
      // 둘 다 고르면 전체다 — 예전엔 먼저 고른 채널만 나왔다(2026-12-30)
      platform: selectedChannel.length === 1 ? selectedChannel[0] : undefined,
      keyword: includeKeyword || undefined,
      includeIngredients: includeIngredients.length > 0 ? includeIngredients : undefined,
      excludeIngredients: excludeIngredients.length > 0 ? excludeIngredients : undefined,
      categoryKeywords: selectedCategoryKeywords && Object.keys(selectedCategoryKeywords).length > 0 ? selectedCategoryKeywords : undefined,
      appliedExpiryIngredients: appliedExpiryIngredients.length > 0 ? appliedExpiryIngredients : undefined,
      expiryFirst: sortType === 'expiry',
      maxLack: maxLack === 'unlimited' ? undefined : maxLack
    };
    
    // 프로그레스 바를 부드럽게 증가시키는 헬퍼 함수
    const animateProgress = (targetProgress: number, duration: number = 500) => {
      // 기존 애니메이션 정리
      if (progressAnimationRef.current) {
        clearInterval(progressAnimationRef.current);
        progressAnimationRef.current = null;
      }
      
      // ref에서 현재 진행률 가져오기 (항상 최신 값)
      const startProgress = currentProgressRef.current;
      const difference = targetProgress - startProgress;
      
      // 차이가 너무 작으면 애니메이션 생략
      if (Math.abs(difference) < 1) {
        setLoadingProgress(targetProgress);
        currentProgressRef.current = targetProgress;
        return;
      }
      
      const steps = Math.max(10, Math.min(30, Math.abs(difference) * 2)); // 차이에 따라 단계 수 조정
      const stepDuration = duration / steps;
      const stepIncrement = difference / steps;
      
      let currentStep = 0;
      progressAnimationRef.current = setInterval(() => {
        currentStep++;
        const newProgress = Math.min(
          Math.max(startProgress + (stepIncrement * currentStep), 0),
          targetProgress
        );
        const roundedProgress = Math.round(newProgress);
        setLoadingProgress(roundedProgress);
        currentProgressRef.current = roundedProgress; // ref 업데이트
        
        if (currentStep >= steps || newProgress >= targetProgress) {
          setLoadingProgress(targetProgress);
          currentProgressRef.current = targetProgress;
          if (progressAnimationRef.current) {
            clearInterval(progressAnimationRef.current);
            progressAnimationRef.current = null;
          }
        }
      }, stepDuration);
    };
    
    // 1페이지만 먼저 로드하여 사용자에게 즉시 표시
    const PAGE_SIZE = 20;
    animateProgress(10, 200); // 초기 진행률
    
    lastFilterParamsRef.current = filterParams;

    // 1페이지만 먼저 로드
    // **같은 조건이면 이미 날아간 요청에 붙는다.** 탭을 옮겼다 돌아왔을 때
    // 처음부터 다시 받지 않게 한다.
    shareFirstPage(
      filterHash,
      () => loadRecipesPaged(1, PAGE_SIZE, filterParams, categoryKeywordTree)
    ).then(({recipes: firstPageRecipes, total: initialTotal, corrected}) => {
      // **늦게 온 옛 응답은 버린다.** 조건을 빠르게 두 번 바꾸면 먼저 보낸 것이
      // 나중에 도착해 화면을 되돌려 놓는다.
      if (mySeq !== requestSeqRef.current) return;
      animateProgress(50, 300); // 1페이지 로드 완료
      console.log('[RecipeList] 1페이지 로드 완료:', {
        recipesCount: firstPageRecipes.length,
        total: initialTotal
      });
      
      // 1페이지를 즉시 캐시에 저장하고 표시
      setCachedFilteredRecipes(firstPageRecipes);
      loadedPagesRef.current = 1;
      setTotal(initialTotal);
      setServerTotal(initialTotal);
      setCorrectedKeyword(corrected && filterParams.keyword ? { from: filterParams.keyword, to: corrected } : null);
      setPage(1); // 필터 변경 시 항상 1페이지로 리셋
      setLastFilterHash(filterHash);
      
      // 초기 로드 완료 표시 (1페이지가 로드되었으므로)
      if (!initialLoadDone.current) {
        initialLoadDone.current = true;
      }
      
      // 로딩 상태 해제 (1페이지가 표시되므로)
      animateProgress(100, 200);
      setTimeout(() => {
        setLoading(false);
        setLoadingProgress(0);
        currentProgressRef.current = 0;
        // 애니메이션 정리
        if (progressAnimationRef.current) {
          clearInterval(progressAnimationRef.current);
          progressAnimationRef.current = null;
        }
      }, 300);
      
      // 백그라운드에서 나머지 페이지들 로드
      if (initialTotal > PAGE_SIZE) {
        // **뒷페이지를 전부 받지 않는다.**
        //
        // 예전에는 마지막 페이지까지 순차로 받았다. 조건 없이 보면
        // 42,482건 = 2,125번이다. 그동안 서버가 붙잡혀 있으니 사용자가 방금
        // 누른 조건이 느려지고, 그러다 실패하면 화면이 빈다.
        //
        // 화면에서 정렬·페이지를 다시 계산하는 데 필요한 만큼만 받는다.
        // 더 보려면 사용자가 페이지를 넘기면 되고, 그때 다시 받는다.
        const MAX_BACKGROUND_PAGES = 10;   // 20 x 10 = 200건
        const totalPages = Math.min(
          Math.ceil(initialTotal / PAGE_SIZE),
          MAX_BACKGROUND_PAGES
        );
        console.log('[RecipeList] 백그라운드에서 나머지 페이지 로드 시작:', totalPages - 1, '페이지');
        
        // 2페이지부터 순차적으로 로드
        const loadRemainingPages = async () => {
          const allRecipes = [...firstPageRecipes];
          const loadingRef = backgroundLoadingRef.current; // 현재 로딩 세션의 ref 참조
          
          for (let page = 2; page <= totalPages; page++) {
            // 조건이 바뀌었으면 이 배경 로딩은 의미가 없다
            if (mySeq !== requestSeqRef.current) return;
            // 로딩이 취소되었는지 확인
            if (loadingRef.cancelled) {
              console.log(`[RecipeList] 백그라운드 로딩 취소됨 (페이지 ${page} 이전)`);
              return;
            }
            
            try {
              const {recipes: pageRecipes} = await loadRecipesPaged(page, PAGE_SIZE, filterParams, categoryKeywordTree);
              
              // 로딩이 취소되었는지 다시 확인 (로드 중에 취소되었을 수 있음)
              if (loadingRef.cancelled) {
                console.log(`[RecipeList] 백그라운드 로딩 취소됨 (페이지 ${page} 로드 후)`);
                return;
              }
              
              // 같은 레시피가 두 번 붙지 않게 id 로 거른다
              const seenIds = new Set(allRecipes.map((r: any) => r.id));
              allRecipes.push(...pageRecipes.filter((r: any) => !seenIds.has(r.id) && seenIds.add(r.id)));

              // 각 페이지가 로드될 때마다 캐시 업데이트 (점진적 로딩)
              setCachedFilteredRecipes([...allRecipes]);
              loadedPagesRef.current = page;
              
              console.log(`[RecipeList] 페이지 ${page}/${totalPages} 로드 완료 (백그라운드)`);
            } catch (error) {
              console.error(`[RecipeList] 페이지 ${page} 로드 실패:`, error);
              // 실패해도 계속 진행 (단, 취소되지 않은 경우에만)
              if (loadingRef.cancelled) {
                return;
              }
            }
          }
          
          if (!loadingRef.cancelled) {
            console.log('[RecipeList] 모든 페이지 로드 완료 (백그라운드):', allRecipes.length, '개 레시피');
          }
        };
        
        // 백그라운드 로딩 시작 (비동기로 실행, 사용자 경험에 영향 없음)
        backgroundBusyRef.current = true;
        void loadRemainingPages().finally(() => { if (mySeq === requestSeqRef.current) backgroundBusyRef.current = false; });
      }
    }).catch(error => {
      console.error('Error loading recipes:', error);
      if (mySeq !== requestSeqRef.current) return;   // 이미 지난 요청이면 조용히
      // **말없이 빈 화면을 두지 않는다.** 목록을 미리 비워 뒀기 때문에,
      // 여기서 알리지 않으면 사용자는 "필터를 만졌더니 카드가 사라졌다" 만 본다.
      setLoadError('레시피를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      setLoading(false);
      setLoadingProgress(0);
      currentProgressRef.current = 0;
      // 애니메이션 정리
      if (progressAnimationRef.current) {
        clearInterval(progressAnimationRef.current);
        progressAnimationRef.current = null;
      }
    });
  }, [filterHash, lastFilterHash, restoreDone, retryNonce, selectedChannel, includeKeyword, includeIngredients, excludeIngredients, selectedCategoryKeywords, effectiveMatchRange, appliedExpiryIngredients, maxLack, categoryKeywordTree, loadRecipesPaged]);
  
  // 상태가 변경될 때마다 sessionStorage에 저장
  useEffect(() => {
    if (cachedFilteredRecipes.length > 0 && initialLoadDone.current) {
      try {
        const stateToSave = {
          cachedFilteredRecipes,
          total,
          serverTotal,
          page,
          sortType,
          matchRange,
          maxLack,
          lastFilterHash,
          selectedChannel,
          includeKeyword,
          includeIngredients,
          excludeIngredients,
          selectedCategoryKeywords,
          appliedExpiryIngredients,
          ingredientsHash: getIngredientsHash()
        };
        sessionStorage.setItem(STORAGE_KEY_RECIPE_LIST, JSON.stringify(stateToSave));
        sessionStorage.setItem(STORAGE_KEY_INGREDIENTS_HASH, getIngredientsHash());
        previousIngredientsHashRef.current = getIngredientsHash();
      } catch (error) {
        console.warn('[RecipeList] 상태 저장 실패:', error);
      }
    }
  }, [cachedFilteredRecipes, total, serverTotal, page, sortType, matchRange, maxLack, lastFilterHash, selectedChannel, includeKeyword, includeIngredients, excludeIngredients, selectedCategoryKeywords, appliedExpiryIngredients, getIngredientsHash]);

  // **고른 조건만** 결과를 기다리지 않고 바로 저장한다.
  //
  // 위 저장은 `cachedFilteredRecipes` 가 채워진 뒤에만 쓰인다. 매칭률 구간을
  // 바꾸고 응답(2.5초+)이 오기 전에 다른 화면으로 가면, 그 사이엔 저장된 적이
  // 없어 sessionStorage 에 예전 구간이 그대로 남는다 — 돌아왔을 때 "바꾼 게
  // 원복됐다" 로 보였다. 조건은 고르는 즉시 저장해 두고, 복원할 때 결과가
  // 없으면 이 조건으로 다시 받으면 된다(아래 필터 변경 useEffect가 그렇게 한다).
  useEffect(() => {
    if (!initialLoadDone.current) return;   // 아직 첫 로드도 안 끝났으면 저장할 "고른 것"이 없다
    try {
      sessionStorage.setItem(STORAGE_KEY_RECIPE_SETTINGS, JSON.stringify({
        sortType, matchRange, maxLack, selectedChannel, includeKeyword,
        includeIngredients, excludeIngredients, selectedCategoryKeywords,
        appliedExpiryIngredients, ingredientsHash: getIngredientsHash(),
      }));
    } catch (error) {
      console.warn('[RecipeList] 조건 저장 실패:', error);
    }
  }, [sortType, matchRange, maxLack, selectedChannel, includeKeyword, includeIngredients, excludeIngredients, selectedCategoryKeywords, appliedExpiryIngredients, getIngredientsHash]);

  // 재료 목록 변경 감지 및 처리 (localStorage 변경 이벤트 감지)
  useEffect(() => {
    const handleLocalStorageChange = (e: CustomEvent) => {
      // myfridge_ingredients가 변경되었는지 확인
      if (e.detail?.key === STORAGE_KEY_MYFRIDGE) {
        const currentIngredientsHash = getIngredientsHash();
        
        // 재료 목록이 변경되었는지 확인
        if (previousIngredientsHashRef.current !== currentIngredientsHash) {
          console.log('[RecipeList] 재료 목록 변경 감지 (CustomEvent) - 상태 초기화 및 다시 로드');
          
          // 재료 목록이 변경되었으면 상태 초기화 및 다시 로드
          setCachedFilteredRecipes([]);
          setRecipes([]);
          setFilteredRecipes([]);
          setLastFilterHash('');
          initialLoadDone.current = false;
          dropInflightRecipeList();   // 재료가 바뀌면 받아 둔 것은 못 쓴다
          
          // sessionStorage 초기화
          sessionStorage.removeItem(STORAGE_KEY_RECIPE_LIST);
          sessionStorage.setItem(STORAGE_KEY_INGREDIENTS_HASH, currentIngredientsHash);
          previousIngredientsHashRef.current = currentIngredientsHash;
          
          // 재료 목록 업데이트
          setMyIngredients(getMyIngredients());
        }
      }
    };
    
    const handleStorageChange = (e: StorageEvent) => {
      // 다른 탭에서 변경된 경우
      if (e.key === STORAGE_KEY_MYFRIDGE || e.key === null) {
        const currentIngredientsHash = getIngredientsHash();
        
        if (previousIngredientsHashRef.current !== currentIngredientsHash) {
          console.log('[RecipeList] 재료 목록 변경 감지 (StorageEvent) - 상태 초기화 및 다시 로드');
          
          setCachedFilteredRecipes([]);
          setRecipes([]);
          setFilteredRecipes([]);
          setLastFilterHash('');
          initialLoadDone.current = false;
          dropInflightRecipeList();   // 재료가 바뀌면 받아 둔 것은 못 쓴다
          
          sessionStorage.removeItem(STORAGE_KEY_RECIPE_LIST);
          sessionStorage.setItem(STORAGE_KEY_INGREDIENTS_HASH, currentIngredientsHash);
          previousIngredientsHashRef.current = currentIngredientsHash;
          
          setMyIngredients(getMyIngredients());
        }
      }
    };
    
    // CustomEvent 리스너 등록 (같은 탭에서 변경된 경우)
    window.addEventListener('localStorageChange', handleLocalStorageChange as EventListener);
    
    // StorageEvent 리스너 등록 (다른 탭에서 변경된 경우)
    window.addEventListener('storage', handleStorageChange);
    
    // 주기적으로 재료 목록 변경 확인 (백업용)
    const checkInterval = setInterval(() => {
      const currentIngredientsHash = getIngredientsHash();
      if (previousIngredientsHashRef.current !== currentIngredientsHash) {
        console.log('[RecipeList] 재료 목록 변경 감지 (polling) - 상태 초기화 및 다시 로드');
        
        setCachedFilteredRecipes([]);
        setRecipes([]);
        setFilteredRecipes([]);
        setLastFilterHash('');
        initialLoadDone.current = false;
        dropInflightRecipeList();   // 재료가 바뀌면 받아 둔 것은 못 쓴다
        
        sessionStorage.removeItem(STORAGE_KEY_RECIPE_LIST);
        sessionStorage.setItem(STORAGE_KEY_INGREDIENTS_HASH, currentIngredientsHash);
        previousIngredientsHashRef.current = currentIngredientsHash;
        
        setMyIngredients(getMyIngredients());
      }
    }, 2000); // 2초마다 확인 (성능 고려)
    
    return () => {
      window.removeEventListener('localStorageChange', handleLocalStorageChange as EventListener);
      window.removeEventListener('storage', handleStorageChange);
      clearInterval(checkInterval);
    };
  }, [getIngredientsHash]);

  // 정렬 기준만 변경되면 캐시된 데이터를 클라이언트에서 정렬 (서버에서 이미 정렬된 데이터 사용)
  // 페이지 변경 시에도 캐시된 데이터에서 페이지네이션
  useEffect(() => {
    if (cachedFilteredRecipes.length === 0) {
      // 그려 둔 목록도 비운다. 조건이 바뀌는 순간에는 이 계산이 **옛 목록으로 한 번 더** 돌아, 새 조건이 0건이면
      // 「총 0건」 아래에 앞 검색의 요리가 그대로 남았다(2026-12-30).
      setRecipes(prev => (prev.length ? [] : prev));
      return;
    }

    // 내 재료가 그대로면 이전에 계산해 둔 매칭 결과를 그대로 쓴다. 예전엔
    // 백그라운드 페이지가 도착할 때마다(20개씩) 이 시점까지 쌓인 레시피
    // "전체"를 매번 calculateMatchRate로 처음부터 다시 계산했다 — 페이지가
    // 늘어날수록 매번 다시 계산하는 양도 함께 늘어 총 계산량이 페이지
    // 수의 제곱에 비례했다("처음 20개는 빠른데 갈수록 느려지다 멈춘 것
    // 같다"는 증상의 원인). 레시피 id별로 계산 결과를 캐시해 두고, 새로
    // 도착한 레시피만 계산하도록 바꿨다. 내 재료가 바뀌면 캐시 키가
    // 달라지므로 그때만 전체를 다시 계산한다.
    const ingredientsCacheKey = JSON.stringify([...myIngredients].sort());
    if (matchRateCacheRef.current.key !== ingredientsCacheKey) {
      matchRateCacheRef.current = { key: ingredientsCacheKey, map: new Map() };
    }
    const matchRateCache = matchRateCacheRef.current.map;

    // 동의어를 고려한 매칭률을 레시피 id별로 한 번만 계산(캐시 적중 시 재사용).
    // 서버는 동의어를 고려하지 않고 match_rate를 계산하므로, 프론트엔드에서
    // 동의어를 고려한 매칭률로 다시 계산해 둬야 한다(부족 재료 개수 필터,
    // 매칭 구간 필터, 정렬이 전부 이 값을 기준으로 하기 때문).
    const recipesWithCorrectMatchRate = cachedFilteredRecipes.map(recipe => {
      let matchResult = matchRateCache.get(recipe.id);
      if (!matchResult) {
        matchResult = calculateMatchRate(
          myIngredients,
          recipe.used_ingredients || '',
          ingredientSynonymDictCache // 동의어 사전 사용
        );
        matchRateCache.set(recipe.id, matchResult);
      }
      return {
        ...recipe,
        match_rate: matchResult.rate, // 동의어를 고려한 정확한 매칭률
        my_ingredients: matchResult.my_ingredients,
        need_ingredients: matchResult.need_ingredients
      };
    });

    // maxLack 필터 적용 — need_ingredients는 위에서 이미(캐시 포함) 계산해
    // 뒀으므로 여기서 calculateMatchRate를 또 호출할 필요가 없다(전엔 이
    // 필터가 별도로 한 번 더 전체 재계산을 했었다).
    let filteredByMaxLack = recipesWithCorrectMatchRate;
    if (maxLack !== 'unlimited') {
      filteredByMaxLack = filteredByMaxLack.filter(recipe => {
        const lackCount = recipe.need_ingredients?.length || 0;
        // maxLack === 5는 '최대 5개 부족'을 의미하므로 <= 5로 처리
        return lackCount <= maxLack;
      });
    }

    // 서버에서 정렬된 데이터이지만, 동의어 처리를 고려하여 프론트엔드에서 다시 정렬해야 함
    const effectiveSortType = sortType;
    const [matchMin, matchMax] = effectiveMatchRange;

    // 동의어 반영 후 매칭률이 바뀌므로, 사용자가 고른 구간(예: 60~90%)을 클라이언트에서 다시 적용
    const inMatchRange = filteredByMaxLack.filter(r => {
      const rate = typeof r.match_rate === 'number' ? r.match_rate : 0;
      return rate >= matchMin && rate <= matchMax;
    });

    setTotal(inMatchRange.length);

    // 정렬 기준에 따라 정렬
    const freshlySorted = sortRecipes(
      inMatchRange,
      effectiveSortType,
      myIngredients,
      appliedExpiryIngredients
    );

    // 이미 놓인 순서 고정(pinnedOrderRef 설명 참고) — 새로 온 것만 정렬 순서대로 뒤에 붙인다
    const pinKey = JSON.stringify([effectiveSortType, effectiveMatchRange, maxLack, appliedExpiryIngredients, lastFilterHash, ingredientsCacheKey]);
    if (pinnedOrderRef.current.key !== pinKey) pinnedOrderRef.current = { key: pinKey, ids: [] };
    const byId = new Map(freshlySorted.map(r => [r.id, r]));
    const kept = pinnedOrderRef.current.ids.filter(id => byId.has(id));
    const keptSet = new Set(kept);
    const added = freshlySorted.filter(r => !keptSet.has(r.id)).map(r => r.id);
    const order = [...kept, ...added];
    pinnedOrderRef.current.ids = order;
    const sortedRecipes = order.map(id => byId.get(id)!);

    // 페이지네이션 적용
    const startIndex = (page - 1) * size;
    const endIndex = startIndex + size;
    const paginatedRecipes = sortedRecipes.slice(startIndex, endIndex);

    setRecipes(paginatedRecipes);
  }, [sortType, cachedFilteredRecipes, page, size, myIngredients, appliedExpiryIngredients, maxLack, initialLoadDone, effectiveMatchRange, lastFilterHash]);
  
  // (예전엔 테마를 고르면 여기서 「첫 로드」 표시를 되돌렸다. 그동안 바꾼 매칭도·정렬이 무시되고 기본값으로 받아 왔다 — 2026-12-30 뺌)
  
  // RecipeSortBar에서 임박 재료와 maxLack 필터를 적용하여 filteredRecipes를 업데이트함
  // 재료 매칭도 필터는 서버에서 적용됨


  // 필터/정렬 상태 저장
  useEffect(() => {
    const state = {
      sortType,
      matchRange,
      maxLack,
      appliedExpiryIngredients,
    };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [sortType, matchRange, maxLack, appliedExpiryIngredients]);

  // =====================
  // 계산된 값
  // =====================

  const myIngredientObjects = getMyIngredientObjects();

  /**
   * 뒤쪽 페이지로 가면 **그때 이어 받는다.**
   *
   * 처음에는 배경에서 마지막 페이지까지 전부 받았다. 조건 없이 보면
   * 42,482건 = 2,125번이라 서버가 붙잡히고, 그동안 사용자가 누른 조건이
   * 느려지다 실패하면 화면이 비었다. 그래서 처음에는 10페이지까지만 받는다.
   *
   * 대신 페이지 넘김이 화면 안에서 잘라 쓰는 방식이라, 거기서 끊으면
   * 11페이지부터 자를 것이 없다. 사용자가 끝에 가까워지면 이어 받는다.
   */
  const extendingRef = useRef(false);
  useEffect(() => {
    if (loading || !initialLoadDone.current) return;
    const loaded = cachedFilteredRecipes.length;
    if (loaded === 0 || loaded >= serverTotal) return;
    // 다음 페이지까지 볼 수 있으면 아직 받을 필요가 없다
    if ((page + 1) * size <= loaded) return;
    if (extendingRef.current) return;

    const PAGE_SIZE = 20;
    // 처음 10쪽을 배경에서 받는 중이면 기다린다 — 같은 쪽을 두 번 받았다(2026-12-30)
    if (backgroundBusyRef.current) return;
    // 받은 개수가 20의 배수가 아니면 서버의 마지막 페이지까지 이미 받은 것이다. 예전엔 여기서도
    // `floor(loaded/20)+1` 페이지를 다시 받아 **1페이지를 한 번 더 붙였다** — 이전 조건의 큰 total 이
    // 잠깐 남아 있는 동안 1건짜리 결과가 같은 레시피 2장으로 보였다(2026-10-08 보리새우+어묵 「총 2건」).
    // (겹친 글을 뺀 뒤의 개수로 세면 한 건만 겹쳐도 영영 멈춘다 — 받은 쪽수로 센다, 2026-12-30)
    if (loadedPagesRef.current * PAGE_SIZE >= serverTotal) return;
    extendingRef.current = true;
    const mySeq = requestSeqRef.current;
    const from = loadedPagesRef.current + 1;
    const AHEAD = 5;

    (async () => {
      try {
        const grown: any[] = [];
        let reached = from - 1;
        for (let p = from; p < from + AHEAD; p++) {
          if (mySeq !== requestSeqRef.current) return;   // 조건이 바뀌었으면 그만
          if ((p - 1) * PAGE_SIZE >= serverTotal) break;
          const { recipes: more } = await loadRecipesPaged(
            p, PAGE_SIZE, lastFilterParamsRef.current, categoryKeywordTree
          );
          if (!more || more.length === 0) break;
          grown.push(...more);
          reached = p;
        }
        if (grown.length && mySeq === requestSeqRef.current) {
          loadedPagesRef.current = reached;
          // 같은 레시피가 두 번 붙지 않게 id 로 거른다
          setCachedFilteredRecipes(prev => {
            const seen = new Set(prev.map((r: any) => r.id));
            return [...prev, ...grown.filter((r: any) => !seen.has(r.id) && seen.add(r.id))];
          });
        }
      } catch (error) {
        console.error('[RecipeList] 뒷페이지 이어받기 실패:', error);
      } finally {
        extendingRef.current = false;
      }
    })();
  }, [page, size, serverTotal, loading, cachedFilteredRecipes.length, categoryKeywordTree, loadRecipesPaged]);

  // 페이지 변경 핸들러 (클라이언트 사이드 페이지네이션)
  const handlePageChange = (newPage: number) => {
    // 페이지 상단으로 즉시 스크롤 (페이지 변경 전에)
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    
    // VirtualizedRecipeList의 스크롤도 제어
    if (listRef.current) {
      listRef.current.scrollToOffset(0);
    }
    
    setPage(newPage);
    // 페이지 변경은 위의 useEffect에서 자동으로 처리됨
  };

  // 페이지 변경 시 데이터 로딩 완료 후 스크롤 (useLayoutEffect로 DOM 업데이트 직후 실행)
  useLayoutEffect(() => {
    // 페이지가 변경되었을 때만 스크롤
    if (!loading && filteredRecipes.length > 0) {
      // 레이아웃이 완전히 렌더링된 후 상단으로 스크롤
      const scrollToTop = () => {
        // window 스크롤
        window.scrollTo({ top: 0, behavior: 'instant' });
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
        
        // VirtualizedRecipeList의 스크롤도 제어
        if (listRef.current) {
          listRef.current.scrollToOffset(0);
        }
        
        // 모든 스크롤 가능한 요소도 확인
        const scrollableElements = document.querySelectorAll('[data-scroll-container], .custom-scrollbar, [style*="overflow"]');
        scrollableElements.forEach((el: any) => {
          if (el.scrollTop !== undefined) {
            el.scrollTop = 0;
          }
        });
      };
      
      // 즉시 실행
      scrollToTop();
      
      // requestAnimationFrame으로 한 번 더
      requestAnimationFrame(() => {
        scrollToTop();
        // 추가로 약간의 지연 후 한 번 더 (레이아웃 완전 반영 대기)
        setTimeout(() => {
          scrollToTop();
        }, 50);
        // 더 긴 지연 후 한 번 더 (가상화 리스트 렌더링 완료 대기)
        setTimeout(() => {
          scrollToTop();
        }, 200);
      });
    }
  }, [page, loading, filteredRecipes.length]);

  // =====================
  // 렌더링
  // =====================

  return (
    <>
      <div 
        className="mx-auto pb-20 bg-white"
        style={{
          maxWidth: 400,
          minHeight: '100vh',
          boxSizing: 'border-box',
          paddingLeft: 20,
          paddingRight: 20,
          paddingTop: 76, // 헤더 높이(56px) + 여백(20px)
        }}
      >
        {/* 한때 여기 `내 냉장고 기반 레시피 추천` 제목이 있었다. **뺐다**
            (2026-10-08) — 같은 말을 아래 건수 줄이 **숫자와 함께** 한다
            (`내 냉장고 재료로 찾은 요리 N개`). 설명과 데이터가 한 줄이면
            세로 40px 를 제목에 따로 쓸 이유가 없다. */}
        <div
          style={{
            position: 'sticky',
            top: 56,
            zIndex: 'var(--z-sticky)',
            background: '#FFFFFF',
            marginLeft: -20,
            marginRight: -20,
            paddingLeft: 20,
            paddingRight: 20,
            paddingTop: 8,
            // 범례 아래 흰 여백 (카드가 범례에 바짝 붙어 지나가지 않도록). 카드 박스가 있을 땐
            // 아래 `윗선 캡`이 이 자리를 대신한다.
            paddingBottom: 8,
            // 카드가 좌우 끝까지 꽉 차므로(유튜브 앱처럼) 박스 윗선 대신 머리 아래에 얇은 선 하나만.
            borderBottom: loading ? 'none' : '1px solid var(--line-200)',
          }}
        >
        <form
          onSubmit={handleKeywordSearchSubmit}
          style={{
            position: 'relative',
            width: '100%',
            marginBottom: 14
          }}
        >
          <input
            type="search"
            enterKeyHint="search"
            // 폰 자판의 「완료」는 검색을 보내지 않고 자판만 내린다 — 다 적고 칸을 벗어나면 그 말로 찾는다(2026-12-30).
            onBlur={() => { if (keywordSearchInput.trim() !== includeKeyword) { setPage(1); setIncludeKeyword(keywordSearchInput.trim()); } }}
            value={keywordSearchInput}
            onChange={e => setKeywordSearchInput(e.target.value)}
            // 무엇을 찾는 칸인지부터 적는다 — `꼭 포함할 키워드` 만으로는
            // 어디서 무엇을 찾는지 알 수 없다(2026-10-08 지적).
            placeholder="레시피 제목·재료로 찾기 (예: 김치찌개)"
            aria-label="꼭 포함할 키워드 검색"
            className="recipe-search-input w-full border border-gray-300 rounded-full text-sm placeholder-[#9A9AA2] focus:outline-none"
            style={{
              WebkitAppearance: 'none',
              minHeight: 42,
              padding: '0 46px 0 18px',
              backgroundColor: '#FFFFFF',
              color: '#1A1A1E',
              boxSizing: 'border-box'
            }}
          />
          <button
            type="submit"
            aria-label="키워드 검색"
            style={{
              position: 'absolute',
              right: 14,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 28,
              height: 28,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: 'none',
              background: 'transparent',
              color: '#6A6A73',
              cursor: 'pointer',
              padding: 0
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
              <path d="M16.5 16.5L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </form>

        {/* 최근 검색조건 — 한 줄(줄바꿈 없음), 넘치면 옆으로 밀어 보기. 배지를 누르면 그 당시 검색어·정렬·매칭률·필터를 통째로 되살리고,
            ✕ 는 그 조건만 지운다. 배지 글자는 기본값과 다른 것만 줄여서 보여 준다. */}
        {recentSearches.length > 0 && (() => {
          const base = buildBaseCondition();
          const nowKey = conditionKey(currentCondition);
          const atDefault = isDefaultCondition(currentCondition, base);
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '-6px 0 10px' }}>
            {/* 「최근」 글자는 스크롤되는 배지 줄 밖, 맨 왼쪽에 고정 */}
            <span style={{ fontSize: 11.5, color: '#9A9AA2', flexShrink: 0 }}>최근</span>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flex: 1,
                minWidth: 0,
                overflowX: 'auto',
                whiteSpace: 'nowrap',
                scrollbarWidth: 'none',
              }}
              aria-label="최근 검색조건"
            >
              {recentSearches.map((c) => {
                const label = describeCondition(c, base);
                const active = conditionKey(c) === nowKey;
                return (
                  <span
                    key={conditionKey(c)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      flexShrink: 0,
                      borderRadius: 9999,
                      border: active ? '1px solid #1A1A1E' : '1px solid #E4E4E8',
                      background: active ? '#FFFFFF' : '#F4F4F6',
                      color: '#1A1A1E',
                      fontSize: 12.5,
                      lineHeight: 1,
                    }}
                  >
                    <button
                      type="button"
                      title={label}
                      onClick={() => applyRecentSearch(c)}
                      style={{
                        border: 'none', background: 'transparent', color: 'inherit', font: 'inherit',
                        padding: '7px 4px 7px 11px', cursor: 'pointer',
                        maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}
                    >
                      {label}
                    </button>
                    <button
                      type="button"
                      aria-label={`${label} 지우기`}
                      onClick={() => setRecentSearches(removeRecentSearch(c, base))}
                      style={{ border: 'none', background: 'transparent', color: '#9A9AA2', font: 'inherit', padding: '7px 9px 7px 2px', cursor: 'pointer' }}
                    >
                      ✕
                    </button>
                  </span>
                );
              })}
              <button
                type="button"
                onClick={() => setRecentSearches(clearRecentSearches())}
                style={{ flexShrink: 0, border: 'none', background: 'transparent', color: '#9A9AA2', fontSize: 11.5, padding: '4px 2px', cursor: 'pointer' }}
              >
                모두 지우기
              </button>
            </div>
            {/* 조건 초기화 — 스크롤되는 배지 줄 밖, 맨 오른쪽에 고정. 기본 조건이면 누를 것이 없어 흐리게. */}
            <button
              type="button"
              aria-label="검색조건 초기화"
              title="검색조건 초기화"
              disabled={atDefault}
              onClick={resetConditions}
              // 내냉장고의 「재료 기록」 버튼과 같은 규격: 눌리는 영역 40px, 보이는 원 26px(흰 바탕 + 연한 테두리 + 회색 아이콘 13px).
              // 세로 여백은 음수로 줄여 배지 줄 높이를 늘리지 않는다.
              style={{
                flexShrink: 0, width: 40, height: 40, margin: '-7px -7px -7px 0', padding: 0,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                background: 'none', border: 'none', cursor: atDefault ? 'default' : 'pointer',
              }}
            >
              <span
                aria-hidden
                style={{
                  width: 26, height: 26, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  background: '#FFFFFF', border: '1px solid var(--line-300)',
                  color: 'var(--ink-500)', opacity: atDefault ? 0.45 : 1,
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 12a8 8 0 1 1-2.6-5.9" />
                  <path d="M20 4v4.2h-4.2" />
                </svg>
              </span>
            </button>
            </div>
          );
        })()}
        
        <RecipeSortBar
          recipes={recipes}
          myIngredients={myIngredients}
          onFilteredRecipesChange={setFilteredRecipes}
          sortType={sortType}
          setSortType={setSortType}
          matchRange={matchRange}
          setMatchRange={setMatchRange}
          shownMatchRange={effectiveMatchRange}
          maxLack={maxLack}
          setMaxLack={setMaxLack}
          appliedExpiryIngredients={appliedExpiryIngredients}
          setAppliedExpiryIngredients={setAppliedExpiryIngredients}
          selectedChannel={selectedChannel}
          setSelectedChannel={setSelectedChannel}
          includeKeyword={includeKeyword}
          setIncludeKeyword={setIncludeKeyword}
          includeIngredients={includeIngredients}
          setIncludeIngredients={setIncludeIngredients}
          excludeIngredients={excludeIngredients}
          setExcludeIngredients={setExcludeIngredients}
          selectedCategoryKeywords={selectedCategoryKeywords}
          setSelectedCategoryKeywords={setSelectedCategoryKeywords}
          includeInput={includeInput}
          setIncludeInput={setIncludeInput}
          excludeInput={excludeInput}
          setExcludeInput={setExcludeInput}
          onToast={(msg, action) => showToast(msg, action)}
        />
        
        {/* 건수 줄 → **요즘인기와 같은 제목 형식**(2026-10-09 요청): 작은 회색 제목
            + 괄호 안 `(총 N건)` 은 더 옅은 회색. 범례 판 **위**에 둔다 — 제목이 이 아래
            범례와 카드 전체를 이름 붙이는 자리다(범례 판에 달라붙어 보이던 것도 이걸로 해소).
            `찾은` 이라고 쓰는 이유: 매칭도·필터·키워드가 걸린 결과라 `만들 수 있는` 이라고
            하면 조건에 따라 거짓말이 된다. 서버 전체 건수를 쓰되, 「부족 재료 N개까지」처럼
            화면에서만 거르는 조건이 있으면 받아 온 것 중 맞는 개수(total)를 보여 준다. */}
        {/* 제목과 범례를 **한 줄**에(2026-10-09 요청): 왼쪽 제목, 오른쪽 범례. 범례 판은 내용
            폭만큼만 — 가로로 길게 늘어져 있을 이유가 없다. 제목은 `내 냉장고 재료로 찾은 요리`
            → `냉장고로 찾은 요리` 로 줄였다(한 줄에 같이 들어가야 해서). 폭이 정말 모자란
            기기에서는 범례가 다음 줄 오른쪽으로 내려간다(`flexWrap`). */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      flexWrap: 'wrap', gap: '4px 8px', margin: '12px 2px 6px' }}>
          <GroupTitle style={{ margin: 0, whiteSpace: 'nowrap' }}>
            냉장고로 찾은 요리{' '}
            <span style={{ fontWeight: 500, color: 'var(--ink-400)' }}>
              (총 {(maxLack === 'unlimited' ? Math.max(serverTotal, total) : total).toLocaleString('ko-KR')}건)
            </span>
          </GroupTitle>
          <div style={{
            display: 'inline-flex', alignItems: 'center', marginLeft: 'auto',
            padding: '3px 8px', borderRadius: 8, background: 'var(--surface-sub)',
          }}>
            <IngredientLegend compact />
          </div>
        </div>
        {correctedKeyword && correctedKeyword.from === includeKeyword && (
          <p style={{ margin: '0 2px 8px', fontSize: 13, lineHeight: 1.45, color: 'var(--ink-500)' }}>
            「{correctedKeyword.from}」 대신 <b style={{ color: 'var(--ink-900)' }}>{correctedKeyword.to}</b>(으)로 찾았어요
          </p>
        )}
        </div>

          {/* 로딩 중에는 실제 카드와 같은 모양의 뼈대를 목록 자리에 보여준다.
              (예전엔 화면 한가운데 스피너만 떠서 무엇이 로딩 중인지 알 수 없었고,
               로딩이 끝나는 순간 화면이 통째로 바뀌어 이동이 크게 느껴졌음) */}
          {loading && (
            <>
              {/* 뼈대만 있으면 **얼마나 더 기다려야 하는지**를 모른다. 이 요청은
                  실측 2.5초쯤 걸리는데(서버가 레시피 4만여 개의 매칭률을 센다),
                  그동안 아무 말이 없으면 멈춘 것처럼 느낀다.
                  지금 무엇을 하는 중인지와, **기다릴 필요가 없다는 것**을 말한다. */}
              {/* **떠 있는 로딩.**
                  예전에는 목록 자리에 회색 상자를 끼워 뒀는데, 스크롤을
                  내리면 무엇을 기다리는지가 사라졌다. 사진 인식에서 쓰는
                  훑는 애니메이션을 화면 맨 위 레이어에 띄운다.

                  첫 문구에 **진짜 숫자**를 넣는다 — 오래 걸리는 이유가
                  그 문장에 있다. 둘 다 앱이 이미 아는 값이라 지어내지 않는다. */}
              <FloatingScanLoader
                steps={[
                  myIngredients.length > 0
                    ? `내 재료 ${myIngredients.length}개와 맞는 요리를 찾는 중`
                    : '레시피를 불러오는 중',
                  '레시피 약 5만 개를 하나씩 맞춰 보는 중',
                  '매칭률이 높은 순서로 고르는 중',
                  '거의 다 왔어요',
                ]}
                note="다른 화면을 보고 오셔도 돼요. 그동안 준비해 둘게요."
              />
              <RecipeCardSkeleton count={4} hideIndicator />
            </>
          )}

          {/* 냉장고가 비면 모든 카드가 0% 로 뜬다. 그대로 두면 고장난 것처럼 보이므로
              왜 그런지와 어디로 가면 되는지를 한 줄로 알려 준다. 목록을 가리지 않게
              얇게 두고, 재료가 하나라도 생기면 사라진다. */}
          {!loading && myIngredients.length === 0 && recipes.length > 0 && (
            <button
              type="button"
              onClick={() => navigate('/my-fridge')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                width: '100%',
                margin: '2px 0 8px',
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid var(--line-200)',
                background: 'var(--surface-sub)',
                color: 'var(--ink-700)',
                fontSize: 13,
                lineHeight: 1.4,
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <span style={{ flex: 1, wordBreak: 'keep-all' }}>
                내 냉장고에 재료를 등록하면 매칭률순으로 볼 수 있어요.
              </span>
              <span style={{ flexShrink: 0, fontWeight: 700, color: '#1A1A1E' }}>등록하기 ›</span>
            </button>
          )}

          {/* 카드 목록을 **흰 박스**로 한 번 잡는다(2026-10-09). 처음엔 옅은 회색 판이었는데
              보기 흉하다는 지적으로 뺐더니 영역이 사라져, 요즘인기·마이페이지와 같은 흰 바탕 +
              옅은 테두리 박스로 되살렸다. 범례가 이제 제목 줄에 있어 박스와 폭이 어긋나 보이지 않는다. */}
          {!loading && (
            <div className="flex flex-col"
                 style={{ margin: '0 -20px', background: '#FFFFFF' }}>
              {(() => {
                // 재료가 없거나, 디폴트 '달걀'만 있고 레시피가 없을 때 안내 문구 표시
                const hasOnlyDefaultEgg = myIngredients.length === 1 && 
                  (myIngredients[0] === '달걀' || myIngredients[0] === '계란');
                // RecipeSortBar는 recipes를 useEffect에서 filteredRecipes로 복사만 함.
                // 이전 렌더의 filteredRecipes가 남아 있으면 매칭률 필터 직후에도 옛 목록이 그려짐 → 항상 recipes 사용
                // 즐겨찾기만 볼 때는 서버 결과를 쓰지 않는다. 지금 페이지에
                // 없는 즐겨찾기가 통째로 빠지기 때문이다.
                const currentRecipes = favoriteOnly
                  ? getRecipesFromLocalStorage('favorite')
                  : recipes;
                const hasNoRecipes = currentRecipes.length === 0;
                const hasNoIngredients = myIngredients.length === 0;
                const hasIngredientsButNoRecipes = !hasNoIngredients && !hasOnlyDefaultEgg && hasNoRecipes;
                /**
                 * 재료가 없다고 해서 레시피를 감추지는 않는다.
                 *
                 * 예전엔 재료가 0개면 레시피가 있든 없든 "등록된 재료가 없습니다" 안내로
                 * 화면을 덮었다. 그런데 재료가 없으면 정렬이 최신순으로 시작하고 모든
                 * 레시피의 매칭률이 0% 로 계산될 뿐, **보여줄 레시피는 멀쩡히 있다**
                 * (서버도 총 44,930건을 match_rate=0 으로 정상 반환한다).
                 * 그래서 안내는 **보여줄 레시피까지 없을 때만** 띄운다.
                 */
                const shouldShowNoIngredientsMessage = (hasNoIngredients || hasOnlyDefaultEgg) && hasNoRecipes;
                
                // 디버깅용 로그
                console.log('RecipeList 안내 문구 체크:', {
                  myIngredientsLength: myIngredients.length,
                  myIngredients: myIngredients,
                  hasOnlyDefaultEgg,
                  currentRecipesLength: currentRecipes.length,
                  cachedFilteredRecipesLength: cachedFilteredRecipes.length,
                  hasNoRecipes,
                  hasNoIngredients,
                  hasIngredientsButNoRecipes,
                  shouldShowNoIngredientsMessage,
                  loading
                });
                
                // **못 받아 왔으면 그렇다고 말한다.**
                //
                // 예전에는 아래에서 그냥 `null` 을 반환했다. 조건을 바꾸면
                // 목록을 먼저 비우고 받으러 가는데, 그 요청이 실패하면
                // 스피너도 꺼지고 안내도 없어 **흰 화면**만 남았다.
                // 사용자에게는 "필터를 만지면 카드가 아예 안 나온다" 로 보였다.
                if (loadError && !loading) {
                  return (
                    <div style={{
                      textAlign: 'center', padding: '120px 20px', color: '#6A6A73',
                      fontSize: '15px', lineHeight: 1.6, display: 'flex',
                      flexDirection: 'column', alignItems: 'center', gap: 16,
                    }}>
                      <div>{loadError}</div>
                      <button
                        onClick={() => { setLastFilterHash(''); setLoadError(null); setRetryNonce(n => n + 1); }}
                        style={{
                          padding: '10px 20px', borderRadius: 10, cursor: 'pointer',
                          border: '1px solid var(--line-200, #E5E5EA)',
                          background: 'var(--surface-sub, #F5F5F7)',
                          fontSize: 14, fontWeight: 600,
                        }}
                      >
                        다시 시도
                      </button>
                    </div>
                  );
                }

                // 로딩이 완료되었고 캐시된 데이터가 있을 때만 "노데이터" 화면 표시
                // (로딩 중이거나 데이터가 로드 중일 때는 표시하지 않음)
                //
                // **「0건」과 「아직 안 받음」을 가른다**(2026-12-30). 예전엔 둘 다 `null` 이라, 검색 결과가 0건이면
                // 안내도 없이 흰 화면만 남았다 — 「검색하면 막 안 나온다」의 하나.
                if (cachedFilteredRecipes.length === 0 && lastFilterHash !== filterHash && !favoriteOnly) return null;
                
                if (shouldShowNoIngredientsMessage) {
                  return (
                    <div style={{
                      textAlign: 'center',
                      padding: '180px 20px',
                      color: '#6A6A73',
                      fontSize: '15px',
                      lineHeight: '1.6',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '20px',
                      minHeight: '50vh'
                    }}>
                      {/* 빈 화면 — 마크 일러스트(로고 가이드: 재료 1개). 재료가 하나도 없으면 비어 있는 받침 + 점선 재료 자리 */}
                      <BrandMark ingredient="slot" size={104} title="비어 있는 냉장고" />
                      <div>
                        등록된 재료가 없습니다.<br />
                        내냉장고 페이지에서 재료를 등록해 주세요.
                      </div>
                    </div>
                  );
                } else if (hasIngredientsButNoRecipes) {
                  const keyword = includeKeyword.trim();
                  const filters = describeCondition({ ...currentCondition, keyword: '', sortType: buildBaseCondition().sortType }, buildBaseCondition());
                  const hasFilters = filters !== '기본 조건';
                  // 「필터 3」만으로는 뭘 풀어야 할지 모른다 — 고른 이름을 적는다
                  const themes = Object.values(selectedCategoryKeywords || {}).flat() as string[];
                  const filtersText = themes.length ? filters.replace(/필터 \d+$/, themes.join(', ')) : filters;
                  return (
                    <div style={{
                      textAlign: 'center',
                      padding: '72px 20px',
                      color: '#6A6A73',
                      fontSize: '15px',
                      lineHeight: '1.6',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '20px',
                      wordBreak: 'keep-all',
                    }}>
                      {/* 맞는 게 없는 화면 — 「딱 맞지 않음」은 예외로 재료가 받침 옆으로 굴러 나간 모양(로고 가이드) */}
                      <BrandMark ingredient="tomato" rolledOut size={92} title="맞는 레시피 없음" />
                      <div>
                        <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--ink-900)' }}>
                          {keyword ? `「${keyword}」 요리를 못 찾았어요` : '조건에 맞는 요리가 없어요'}
                        </div>
                        {hasFilters ? `지금 걸린 조건: ${filtersText}` : keyword ? '다른 이름으로 찾거나 쿡 AI에게 물어보세요' : '재료를 더 넣어 보세요'}
                      </div>
                      {(hasFilters || keyword) && (
                        <button
                          type="button"
                          onClick={() => (hasFilters ? clearFiltersKeepKeyword() : navigate('/cook-ai', { state: { ask: `${keyword} 만드는 법 알려 줘` } }))}
                          style={{ height: 48, padding: '0 20px', borderRadius: 12, border: 'none', background: 'var(--action)', color: 'var(--action-fg)', fontSize: 15, fontWeight: 700, cursor: 'pointer' }}
                        >
                          {hasFilters ? '조건 지우고 다시 찾기' : '쿡 AI에게 물어보기'}
                        </button>
                      )}
                    </div>
                  );
                } else {
                  return (
                    <VirtualizedRecipeList
                      ref={listRef}
                      recipes={currentRecipes}
                      myIngredients={myIngredients}
                      substituteTable={substituteTable}
                      recipeActionStates={recipeActionStates}
                      onRecipeAction={handleRecipeAction}
                      bleed
                      showPriceDrops
                    />
                  );
                }
              })()}
            </div>
          )}
          
          {/* 페이지네이션 - 이미지 형식 */}
          {!loading && total > 0 && (() => {
          const totalPages = Math.ceil(total / size);
          const getPageNumbers = () => {
            const pages: number[] = [];
            const maxVisible = 5; // 현재 페이지 주변에 표시할 페이지 수
            
            if (totalPages <= maxVisible) {
              // 전체 페이지가 적으면 모두 표시
              for (let i = 1; i <= totalPages; i++) {
                pages.push(i);
              }
            } else {
              // 현재 페이지 주변 페이지 계산
              let start = Math.max(1, page - 2);
              let end = Math.min(totalPages, page + 2);
              
              // 앞쪽에 페이지가 부족하면 뒤쪽으로 보정
              if (end - start < 4) {
                if (start === 1) {
                  end = Math.min(totalPages, start + 4);
                } else if (end === totalPages) {
                  start = Math.max(1, end - 4);
                }
              }
              
              for (let i = start; i <= end; i++) {
                pages.push(i);
              }
            }
            
            return pages;
          };
          
          const pageNumbers = getPageNumbers();
          
          return (
            <div style={{ 
              display: 'flex', 
              justifyContent: 'center', 
              alignItems: 'center', 
              gap: '4px', 
              marginTop: '20px',
              marginBottom: '20px',
              width: '100%',
              maxWidth: '400px',
              marginLeft: 'auto',
              marginRight: 'auto',
              padding: '0 14px',
              boxSizing: 'border-box'
            }}>
              {/* 맨 처음으로 << */}
              <button
                onClick={() => handlePageChange(1)}
                disabled={page === 1}
                style={{
                  padding: '6px 8px',
                  background: 'transparent',
                  color: page === 1 ? '#D2D2D8' : '#1A1A1E',
                  fontWeight: '500',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '15px',
                  cursor: page === 1 ? 'not-allowed' : 'pointer',
                  transition: 'all 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: '32px',
                  height: '32px'
                }}
                onMouseEnter={(e) => {
                  if (page !== 1) {
                    e.currentTarget.style.background = '#F5F5F7';
                  }
                }}
                onMouseLeave={(e) => {
                  if (page !== 1) {
                    e.currentTarget.style.background = 'transparent';
                  }
                }}
              >
                &laquo;
              </button>
              
              {/* 이전 페이지 < */}
              <button
                onClick={() => handlePageChange(page - 1)}
                disabled={page === 1}
                style={{
                  padding: '6px 8px',
                  background: 'transparent',
                  color: page === 1 ? '#D2D2D8' : '#1A1A1E',
                  fontWeight: '500',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '15px',
                  cursor: page === 1 ? 'not-allowed' : 'pointer',
                  transition: 'all 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: '32px',
                  height: '32px'
                }}
                onMouseEnter={(e) => {
                  if (page !== 1) {
                    e.currentTarget.style.background = '#F5F5F7';
                  }
                }}
                onMouseLeave={(e) => {
                  if (page !== 1) {
                    e.currentTarget.style.background = 'transparent';
                  }
                }}
              >
                &lsaquo;
              </button>
              
              {/* 페이지 번호 */}
              <div style={{ display: 'flex', gap: '2px', alignItems: 'center' }}>
                {pageNumbers.map((pageNum) => {
                  const isCurrentPage = pageNum === page;
                  return (
                    <button
                      key={pageNum}
                      onClick={() => handlePageChange(pageNum)}
                      style={{
                        padding: '6px 10px',
                        background: isCurrentPage ? '#1A1A1E' : 'transparent',
                        color: isCurrentPage ? '#FFFFFF' : '#1A1A1E',
                        fontWeight: '500',
                        border: 'none',
                        borderRadius: '6px',
                        fontSize: '15px',
                        cursor: 'pointer',
                        minWidth: '32px',
                        height: '32px',
                        transition: 'all 0.2s',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                      onMouseEnter={(e) => {
                        if (!isCurrentPage) {
                          e.currentTarget.style.background = '#F5F5F7';
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!isCurrentPage) {
                          e.currentTarget.style.background = 'transparent';
                        }
                      }}
                    >
                      {pageNum}
                    </button>
                  );
                })}
              </div>
              
              {/* 다음 페이지 > */}
              <button
                onClick={() => handlePageChange(page + 1)}
                disabled={page >= totalPages}
                style={{
                  padding: '6px 8px',
                  background: 'transparent',
                  color: page >= totalPages ? '#D2D2D8' : '#1A1A1E',
                  fontWeight: '500',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '15px',
                  cursor: page >= totalPages ? 'not-allowed' : 'pointer',
                  transition: 'all 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: '32px',
                  height: '32px'
                }}
                onMouseEnter={(e) => {
                  if (page < totalPages) {
                    e.currentTarget.style.background = '#F5F5F7';
                  }
                }}
                onMouseLeave={(e) => {
                  if (page < totalPages) {
                    e.currentTarget.style.background = 'transparent';
                  }
                }}
              >
                &rsaquo;
              </button>
              
              {/* 맨 끝으로 >> */}
              <button
                onClick={() => handlePageChange(totalPages)}
                disabled={page >= totalPages}
                style={{
                  padding: '6px 8px',
                  background: 'transparent',
                  color: page >= totalPages ? '#D2D2D8' : '#1A1A1E',
                  fontWeight: '500',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '15px',
                  cursor: page >= totalPages ? 'not-allowed' : 'pointer',
                  transition: 'all 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: '32px',
                  height: '32px'
                }}
                onMouseEnter={(e) => {
                  if (page < totalPages) {
                    e.currentTarget.style.background = '#F5F5F7';
                  }
                }}
                onMouseLeave={(e) => {
                  if (page < totalPages) {
                    e.currentTarget.style.background = 'transparent';
                  }
                }}
              >
                &raquo;
              </button>
            </div>
          );
        })()}
        </div>

      {/* 완료 직후 — 쓴 재료를 냉장고에서 뺄지 묻는다. 안 물으면 없는
          재료로 계속 식단을 짜 주고 유통기한 알림도 계속 울린다. */}

      <BottomNavBar activeTab="recipe" />
      
      {toast && (
        <RecipeToast
          message={toast}
          action={
            toastAction
              ? {
                  label: toastAction.label,
                  // 누르면 토스트는 할 일을 다 한 것이다. 남겨 두면 방금 연
                  // 팝업을 가린다.
                  onClick: () => {
                    setToast('');
                    setToastAction(null);
                    toastAction.onClick();
                  },
                }
              : undefined
          }
        />
      )}

      {pendingRemove && (
        <div style={{
          position: 'fixed',
          bottom: 100,
          left: '50%',
          transform: 'translateX(-50%)',
          background: 'rgba(34, 34, 34, 0.9)',
          color: '#FFFFFF',
          padding: '12px 24px',
          borderRadius: 12,
          fontSize: 16,
          fontWeight: 400,
          zIndex: 'var(--z-toast)',
          maxWidth: 320,
          width: 'max-content',
          whiteSpace: 'normal',
          wordBreak: 'keep-all',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
        }}>
          <span style={{
            color: '#FFFFFF',
            marginBottom: 6,
            letterSpacing: '0.04em',
            whiteSpace: 'normal',
            wordBreak: 'keep-all',
            textWrap: 'balance',
            display: 'inline-block',
            fontWeight: 400
          }}>
            {pendingRemove.type === 'done'
              ? '레시피 완료를 취소하시겠어요?'
              : pendingRemove.type === 'write'
                ? '레시피 기록을 취소하시겠어요?'
                : '레시피 즐겨찾기를 취소하시겠어요?'}
          </span>
          <div style={{ display: 'flex', flexDirection: 'row', gap: 12, justifyContent: 'center', width: '100%' }}>
            <button
              className="inline-flex items-center justify-center bg-[#F5F5F7] text-gray-700 font-semibold rounded-lg px-3 py-1 text-sm border border-[#E6E6EA] shadow-none hover:bg-[#E6E6EA] transition whitespace-nowrap"
              style={{ marginRight: 4 }}
              onClick={handleRemoveUndo}
            >
              아니요
            </button>
            <button
              className="inline-flex items-center justify-center bg-[#F5F5F7] text-gray-700 font-semibold rounded-lg px-3 py-1 text-sm border border-[#E6E6EA] shadow-none hover:bg-[#E6E6EA] transition whitespace-nowrap"
              onClick={handleRemoveConfirm}
            >
              네
            </button>
          </div>
        </div>
      )}

      {/* 사용 가이드 오버레이 */}
      <GuideOverlay
        visible={showGuide}
        currentStep={guideStep}
        onPrevious={() => setGuideStep((s) => Math.max(0, s - 1))}
        onNext={() => {
          if (guideStep < guideSteps.length - 1) {
            setGuideStep(guideStep + 1);
          } else {
            // 끝이 아니다 — 요리 캘린더(14단계~)로 잇는다. 끝났다는 표시
            // (markUsageGuideFinished)는 마지막 화면에서 한다.
            setShowGuide(false);
            localStorage.setItem('recipe_guide_shown', 'true');
            setTimeout(() => navigate('/cooking-calendar?fromGuide=true'), 300);
          }
        }}
        onClose={() => {
          setShowGuide(false);
          localStorage.setItem('recipe_guide_shown', 'true');
          markUsageGuideFinished();
        }}
        steps={guideSteps}
        isLastStepConfirm={false}
        totalSteps={fullGuideTotalSteps}
        startStepOffset={myFridgeGuideStepCount}
      />
    </>
  );
};

export default RecipeList; 