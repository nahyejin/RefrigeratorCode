import { shareSubstituteTable } from '../utils/substituteStore';
import { loadSubstituteTable } from '../utils/substituteTableLoader';
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { fetchCsvOnce } from '../utils/csvOnce';
import BackButton from '../components/ui/BackButton';
import Dialog from '../components/ui/Dialog';
import RecipeCardSkeleton from '../components/RecipeCardSkeleton';
import IngredientLegend from '../components/IngredientLegend';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import searchIcon from '../assets/navigator_search.png';
import BottomNavBar from '../components/BottomNavBar';
import FilterModal, { parseFilterKeywordsCSV } from '../components/FilterModal';
import { applyMyListView } from '../utils/myListView';
import doneIcon from '../assets/done.svg';
import shareIcon from '../assets/share.svg';
import writeIcon from '../assets/write.svg';
import doneBlackIcon from '../assets/done_black.svg';
import shareBlackIcon from '../assets/share_black.svg';
import writeBlackIcon from '../assets/write_black.svg';
import RecipeCard from '../components/RecipeCard';
import VirtualizedRecipeList from '../components/VirtualizedRecipeList';
import { Recipe, RecipeActionState } from '../types/recipe';
import RecipeSortBar from '../components/RecipeSortBar';
import RecipeSearchInput, { matchesRecipeQuery } from '../components/RecipeSearchInput';
import TopNavBar from '../components/TopNavBar';
import RecipeToast from '../components/RecipeToast';
import axios from 'axios';
import { calculateMatchRate, compareByMatchRateThenLatest, getMyIngredients, sortRecipes } from '../utils/recipeUtils';
import {
  addRecipeToLocalStorage,
  removeRecipeFromLocalStorage,
  getRecipesFromLocalStorage,
  copyRecipeUrlToClipboard,
  getMyFridgeIngredients,
  buildRecipeActionStatesForRecipes,
  getRecipeActionState,
  clearRecipesFromLocalStorage,
  addRecipeActionToDB,
  removeRecipeActionFromDB,
  guardGuestSave,
} from '../utils/recipeStorage';
import { DEFAULT_MATCH_MIN } from '../utils/recipePrefetch';

// =====================
// 상수
// =====================

const STORAGE_KEY = 'recipe_sortbar_state_ingredient';
const TOAST_DURATION = 1500;
const CSV_INGREDIENT_URL = '/ingredient_profile_dict_with_substitutes.csv';
const SCROLL_THRESHOLD = 100;
const VISIBLE_INCREMENT = 2;

// =====================
// 타입 정의
// =====================

interface FilterState {
  효능: string[];
  영양분: string[];
  대상: string[];
  TPO: string[];
  스타일: string[];
  [key: string]: string[];
}

interface SubstituteInfo {
  ingredient_a: string;
  ingredient_b: string;
  substitution_direction: string;
  similarity_score: number;
  substitution_reason: string;
}

interface KeywordObject {
  keyword: string;
  synonyms?: string[];
}

interface IngredientDetailProps {
  customTitle?: string;
}

interface PendingRemove {
  type: 'done' | 'write' | 'favorite';
  id: number;
}

interface SortFilterState {
  sortType: string;
  matchRange: [number, number];
  maxLack: number | 'unlimited';
  appliedExpiryIngredients: string[];
}

// =====================
// 유틸리티 함수
// =====================

/**
 * 초기 필터 상태를 반환한다
 */
function getInitialFilterState(): FilterState {
  return {
    효능: [],
    영양분: [],
    대상: [],
    TPO: [],
    스타일: [],
  };
}

/**
 * 더미 레시피 데이터를 가져온다
 */
function fetchRecipesDummy(name?: string): Promise<any[]> {
  const dataMap: Record<string, any[]> = {
    '두릅': [
      {
        id: 1,
        thumbnail: 'https://cdn.pixabay.com/photo/2016/03/05/19/02/hamburger-1238246_1280.jpg',
        title: '두릅 오징어볶음 레시피 만드는법 간단',
        body: '저는 평소 찬밥과 곁들여 먹기 딱 좋은 두릅 오징어볶음 레시피입니다.',
        used_ingredients: '두릅,오징어,고추,대파,양파,당근,고추장,참기름,고춧가루,올리고당,설탕,다진마늘,간장,후추',
        author: '꼬마츄츄',
        date: '25-03-08',
        like: 77,
        comment: 12,
        substitutes: ['양파→대파', '고추장→된장', '설탕→올리고당', '참기름→들기름', '고춧가루→고추장', '다진마늘→마늘가루', '간장→소금'],
      },
    ],
  };
  
  const key = name || '두릅';
  if (dataMap[key]) {
    return Promise.resolve(dataMap[key]);
  } else {
    // 동적 예시 4개 생성
    return Promise.resolve([
      {
        id: 1,
        thumbnail: 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=400&q=80',
        title: `${key}가 들어간 예시 레시피`,
        body: `이것은 ${key}가 포함된 예시 레시피입니다.`,
        used_ingredients: `${key},소금,후추,마늘,양파`,
        author: '예시봇',
        date: '25-05-15',
        like: 1,
        comment: 0,
        substitutes: [`${key}→다른재료`],
      },
    ]);
  }
}

/**
 * 재료 배열로 변환한다
 */
function toIngredientArray(recipeIngredients: string | string[] | null | undefined): string[] {
  if (typeof recipeIngredients === 'string') {
    return recipeIngredients.split(',').map(i => i.trim()).filter(Boolean);
  } else if (Array.isArray(recipeIngredients)) {
    return recipeIngredients.map(i => (typeof i === 'string' ? i.trim() : '')).filter(Boolean);
  }
  return [];
}

/**
 * 재료 매칭률을 계산한다
 */
function getMatchRate(myIngredients: string[], recipeIngredients: string | string[] | null | undefined) {
  const ingredientsArr = toIngredientArray(recipeIngredients);
  const recipeSet = new Set<string>(ingredientsArr);
  const mySet = new Set<string>(myIngredients);
  const matched = [...recipeSet].filter(i => mySet.has(i));
  
  return {
    rate: recipeSet.size === 0 ? 0 : Math.round((matched.length / recipeSet.size) * 100),
    my_ingredients: matched,
    need_ingredients: [...recipeSet].filter(i => !mySet.has(i)),
  };
}

/**
 * CSV에서 재료명 목록을 파싱한다
 */
function parseIngredientNames(csv: string): string[] {
  const lines = csv.split('\n');
  const header = lines[0].split(',');
  const nameIdx = header.indexOf('keyword');
  
  if (nameIdx === -1) return [];
  
  return lines.slice(1)
    .map(line => line.split(',')[nameIdx]?.trim())
    .filter(name => !!name && name !== 'keyword');
}

/**
 * 내 냉장고 재료 객체를 가져온다
 */
function getMyIngredientObjects() {
  return getMyFridgeIngredients();
}

/**
 * 정렬/필터 상태를 저장한다
 */
function saveSortFilterState(state: SortFilterState): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.warn('[Storage] 정렬/필터 상태 저장 실패:', error);
  }
}

/**
 * 정렬/필터 상태를 로드한다
 */
function loadSortFilterState(): Partial<SortFilterState> | null {
  try {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : null;
  } catch (error) {
    console.warn('[Storage] 정렬/필터 상태 로드 실패:', error);
    return null;
  }
}

// =====================
// 정렬 옵션
// =====================

const sortOptions = [
  { key: 'match', label: '재료매칭률' },
  { key: 'expiry', label: '유통기한 임박순' },
  { key: 'like', label: '좋아요순' },
  { key: 'comment', label: '댓글순' },
  { key: 'latest', label: '최신순' },
];

// =====================
// 카테고리 키워드
// =====================

const categoryKeywords = {
  TPO: [
    { keyword: '주말', synonyms: ['주말요리', '주말식사', '주말특별식', '주말특별요리'] }
  ]
};

// =====================
// 메인 컴포넌트
// =====================

const IngredientDetail: React.FC<IngredientDetailProps> = ({ customTitle }) => {
  // =====================
  // 상태 관리
  // =====================
  
  const { name = '' } = useParams<{ name: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user: authUser } = useAuth();
  const myPageRecipeStorageType =
    location.pathname === '/mypage/recorded'
      ? 'write'
      : location.pathname === '/mypage/completed'
        ? 'done'
        : location.pathname === '/mypage/favorite'
          ? 'favorite'
          : null;
  const isMyPageRecipeList = myPageRecipeStorageType !== null;
  // 마이페이지 "전체보기"에서 넘어올 때, 지금 보고 있던 목록(개인 것만 vs
  // "우리 식구 모두 보기")을 그대로 넘겨받는다 — 전에는 이 상태 없이
  // 무조건 내 localStorage만 읽어서, 식구 모두 보기로 보다가 전체보기를
  // 누르면 다시 "나의 것만"으로 되돌아가 버리는 문제가 있었다.
  const navState = location.state as { recipes?: any[]; isHouseholdView?: boolean } | null;
  const householdRecipesFromState = navState?.recipes;
  const isHouseholdView = !!navState?.isHouseholdView;
  // 마이페이지 인라인 섹션 제목("우리 식구가 즐겨찾는 레시피" 등)과 맞춘다 —
  // customTitle은 라우트에 고정으로 박혀 있어("내가 즐겨찾는 레시피") 모두
  // 보기 모드로 넘어왔을 때도 그대로면 화면 안에서 표현이 어긋난다.
  const householdTitleByType = { favorite: '우리 식구가 즐겨찾는 레시피', write: '우리 식구가 기록한 레시피', done: '우리 식구가 완료한 레시피' } as const;
  const displayTitle =
    isHouseholdView && myPageRecipeStorageType ? householdTitleByType[myPageRecipeStorageType] : undefined;
  const searchParams = new URLSearchParams(location.search);
  const startDate = searchParams.get('start_date');
  const endDate = searchParams.get('end_date');
  
  const [visibleCount, setVisibleCount] = useState(50);
  const [sortType, setSortType] = useState('match');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState<FilterState>(getInitialFilterState());
  const [includeInput, setIncludeInput] = useState('');
  const [excludeInput, setExcludeInput] = useState('');
  const [allIngredients, setAllIngredients] = useState<string[]>([]);
  const [recipes, setRecipes] = useState<any[]>([]);
  const [substituteTable, setSubstituteTable] = useState<{ [key: string]: { ingredient_b: string; similarity_score?: number }[] }>({});
  const [buttonStates, setButtonStates] = useState<{ [id: number]: RecipeActionState }>({});
  const [toast, setToast] = useState('');
  const [includeKeyword, setIncludeKeyword] = useState('');
  // 매칭도 기본 하한은 냉장고요리와 같은 10%(2026-10-08). 단 마이페이지 목록(즐겨찾기·기록·완료)은 0 — 내가 담은 것을 기본으로 숨기면 안 된다(2026-12-18).
  const [matchRange, setMatchRange] = useState<[number, number]>([isMyPageRecipeList ? 0 : DEFAULT_MATCH_MIN, 100]);
  /** 임박 재료를 「하나라도」/「모두」 중 무엇으로 걸지 — 정렬 바가 알려 준다. */
  const [expiryMode, setExpiryMode] = useState<'and' | 'or'>('or');
  const [maxLack, setMaxLack] = useState<number | 'unlimited'>('unlimited');
  const [selectedExpiryIngredients, setSelectedExpiryIngredients] = useState<string[]>([]);
  const [appliedExpiryIngredients, setAppliedExpiryIngredients] = useState<string[]>([]);
  const [matchRateModalOpen, setMatchRateModalOpen] = useState(false);
  const [expiryModalOpen, setExpiryModalOpen] = useState(false);
  const [filteredRecipes, setFilteredRecipes] = useState<any[]>([]);
  const [pendingRemove, setPendingRemove] = useState<PendingRemove | null>(null);

  // 해제 확인창이 뜨면 직전 토스트(「추가했습니다」)는 닫는다 — 같은 자리에 두 개가 겹쳐 떠 있었다(2026-10-14).
  React.useEffect(() => { if (pendingRemove) { setToast(''); } }, [pendingRemove]);
  // 토스트는 **마지막 것 기준으로** 정해진 시간 뒤에 사라진다. 예전엔 토스트마다 타이머를
  // 따로 걸고 지우지 않아서, 앞 타이머가 새 토스트를 일찍 지우거나(목록 화면) 아예
  // 안 사라졌다(요즘인기).
  React.useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => { setToast(''); }, TOAST_DURATION);
    return () => clearTimeout(t);
  }, [toast]);
  const [pendingRecipe, setPendingRecipe] = useState<any>(null);
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false);
  /** 전체삭제를 서버에 반영하는 중 — 두 번 눌러 같은 삭제를 겹쳐 보내지 않게. */
  const [clearingAll, setClearingAll] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<string[]>([]);
  const [includeIngredients, setIncludeIngredients] = useState<string[]>([]);
  const [excludeIngredients, setExcludeIngredients] = useState<string[]>([]);
  const [filterKeywordTree, setFilterKeywordTree] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 50;  // 페이지당 레시피 수
  
  // 키워드 변경 추적용 ref (컴포넌트 최상위 레벨)
  const prevNameRef = useRef(name);

  const myIngredients = useMemo(() => getMyIngredients(), []);
  const myIngredientObjects = getMyIngredientObjects();

  // =====================
  // 이벤트 핸들러
  // =====================

  /**
   * 토스트 메시지를 표시한다
   */
  const showToast = (message: string) => {
    setToast(message);
  };

  /**
   * 가능한 대체재료를 찾는다
   */
  const findPossibleSubstitutes = (recipeIngredients: string | string[] | null | undefined, userIngredients: string[]): string[] => {
    const ingredientsArr = toIngredientArray(recipeIngredients);
    const recipeIngredientSet = new Set(ingredientsArr);
    const userIngredientSet = new Set(userIngredients.map(i => i.trim()));

    const substitutes: string[] = [];

    for (const recipeIngredient of recipeIngredientSet) {
      // 표의 값은 후보 **배열**인데 아래는 객체처럼 `.ingredient_b` 를 읽는다 → 실제로는 늘 undefined 라 한 번도 걸리지 않는다(동작 그대로 둔 채 타입만 바로잡음).
      const substituteInfo = substituteTable[recipeIngredient] as unknown as { ingredient_b?: string } | undefined;

      if (substituteInfo) {
        const possibleSubstitute = substituteInfo.ingredient_b;

        if (possibleSubstitute !== undefined && userIngredientSet.has(possibleSubstitute)) {
          substitutes.push(`${recipeIngredient} → ${possibleSubstitute}`);
        }
      }
    }

    return substitutes.length > 0 ? substitutes : ['(내 냉장고에 대체 가능한 재료가 없습니다)'];
  };

  /**
   * 레시피 액션 처리
   */
  const syncUserId = authUser?.id ? Number(authUser.id) : null;

  const handleRecipeAction = (id: number, action: { action: 'done' | 'write' | 'share' | 'favorite' }) => {
    const prevState = buttonStates[id] || getRecipeActionState(id);
    if (action.action !== 'share' && syncUserId && !prevState[action.action]) {
      addRecipeActionToDB(action.action, syncUserId, id);
    }

    if (action.action === 'favorite') {
      if (!prevState.favorite) {
        if (!guardGuestSave('favorite', id)) return;   // 비회원 3개 한도
        const recipe = recipes.find(r => r.id === id);
        if (recipe && !getRecipesFromLocalStorage('favorite').some((r: any) => r.id === id)) {
          addRecipeToLocalStorage('favorite', recipe);
        }
        setButtonStates(prev => ({ ...prev, [id]: getRecipeActionState(id) }));
        showToast('레시피를 즐겨찾기에 추가했습니다!');
      } else {
        setPendingRemove({ type: 'favorite', id });
        setPendingRecipe(recipes.find(r => r.id === id));
      }
      return;
    }

    if (action.action === 'done') {
      if (!prevState.done) {
        if (!guardGuestSave('done', id)) return;   // 비회원 3개 한도
        const recipe = recipes.find(r => r.id === id);
        if (recipe && !getRecipesFromLocalStorage('done').some((r: any) => r.id === id)) {
          addRecipeToLocalStorage('done', recipe);
        }
        setButtonStates(prev => ({ ...prev, [id]: getRecipeActionState(id) }));
        showToast('레시피를 완료했습니다!');
      } else {
        setPendingRemove({ type: 'done', id });
        setPendingRecipe(recipes.find(r => r.id === id));
      }
      return;
    }

    if (action.action === 'write') {
      if (!prevState.write) {
        if (!guardGuestSave('write', id)) return;   // 비회원 3개 한도
        const recipe = recipes.find(r => r.id === id);
        if (recipe && !getRecipesFromLocalStorage('write').some((r: any) => r.id === id)) {
          addRecipeToLocalStorage('write', recipe);
        }
        setButtonStates(prev => ({ ...prev, [id]: getRecipeActionState(id) }));
        showToast('레시피를 기록했습니다!');
      } else {
        setPendingRemove({ type: 'write', id });
        setPendingRecipe(recipes.find(r => r.id === id));
      }
      return;
    }

    if (action.action === 'share') {
      const recipe = recipes.find(r => r.id === id);
      if (recipe) {
        try {
          copyRecipeUrlToClipboard(recipe);
          showToast('URL이 복사되었습니다!');
        } catch {
          showToast('URL 복사에 실패했습니다.');
        }
      }
    }
  };

  /**
   * 삭제 확인 처리
   */
  const handleRemoveConfirm = () => {
    if (!pendingRemove) return;
    // 이 화면(마이페이지 "전체보기")은 로컬만 지우고 서버는 안 지웠다 — 그러면
    // 마이페이지가 서버 값을 다시 받을 때 되살아난다. 다른 목록 화면과 같게
    // 서버에도 반영한다(2026-09-15).
    if (syncUserId) removeRecipeActionFromDB(pendingRemove.type, syncUserId, pendingRemove.id);

    if (pendingRemove.type === 'done') {
      removeRecipeFromLocalStorage('done', pendingRemove.id);
      setRecipes(prev => prev.filter(r => r.id !== pendingRemove.id));
      setFilteredRecipes(prev => prev.filter(r => r.id !== pendingRemove.id));
      setButtonStates(prev => ({ ...prev, [pendingRemove.id]: getRecipeActionState(pendingRemove.id) }));
      showToast('레시피 완료를 취소했습니다!');
    } else if (pendingRemove.type === 'write') {
      removeRecipeFromLocalStorage('write', pendingRemove.id);
      setRecipes(prev => prev.filter(r => r.id !== pendingRemove.id));
      setFilteredRecipes(prev => prev.filter(r => r.id !== pendingRemove.id));
      setButtonStates(prev => ({ ...prev, [pendingRemove.id]: getRecipeActionState(pendingRemove.id) }));
      showToast('레시피 기록을 취소했습니다!');
    } else if (pendingRemove.type === 'favorite') {
      removeRecipeFromLocalStorage('favorite', pendingRemove.id);
      if (location.pathname === '/mypage/favorite') {
        setRecipes(prev => prev.filter(r => r.id !== pendingRemove.id));
        setFilteredRecipes(prev => prev.filter(r => r.id !== pendingRemove.id));
      }
      setButtonStates(prev => ({ ...prev, [pendingRemove.id]: getRecipeActionState(pendingRemove.id) }));
      showToast('레시피 즐겨찾기를 취소했습니다!');
    }
    
    setPendingRemove(null);
    setPendingRecipe(null);
  };

  /**
   * 삭제 취소 처리
   */
  const handleRemoveUndo = () => {
    setPendingRemove(null);
    setPendingRecipe(null);
  };

  /**
   * 마이페이지 "전체보기" 목록 전체삭제
   */
  /**
   * **서버에서도 지운다.** 예전엔 기기(localStorage)만 비워서, 마이페이지가 서버
   * 목록을 다시 받아 기기와 합치거나(loadRecipesFromDB) 앱을 열 때 기기·서버를
   * 맞추면(recipeSync) 지운 게 **전부 되살아났다**(실사용 지적, 2026-09-15).
   * 서버 삭제가 실패한 레시피는 기기·화면에도 남겨 둬야 "지웠는데 다시 생김"
   * 이 안 된다.
   */
  const handleClearAll = async () => {
    if (!myPageRecipeStorageType || clearingAll) return;
    const type = myPageRecipeStorageType;
    // 화면 목록 + 기기 목록의 레시피 전부(둘이 어긋나 있어도 빠짐없이).
    const ids = Array.from(new Set(
      [...recipes, ...getRecipesFromLocalStorage(type)]
        .map((r: any) => Number(r.id))
        .filter((id) => !Number.isNaN(id)),
    ));

    setClearingAll(true);
    let failedIds: number[] = [];
    if (syncUserId && ids.length > 0) {
      const results = await Promise.all(ids.map((id) => removeRecipeActionFromDB(type, syncUserId, id)));
      failedIds = ids.filter((_, i) => !results[i]);
    }

    if (failedIds.length === 0) {
      clearRecipesFromLocalStorage(type);
      setRecipes([]);
      setFilteredRecipes([]);
      setButtonStates({});
    } else {
      const failed = new Set(failedIds);
      ids.filter((id) => !failed.has(id)).forEach((id) => removeRecipeFromLocalStorage(type, id));
      const keepFailed = (list: any[]) => list.filter((r) => failed.has(Number(r.id)));
      setRecipes(keepFailed);
      setFilteredRecipes(keepFailed);
    }
    setClearingAll(false);
    setConfirmClearAllOpen(false);
    // 요리 캘린더·마이페이지가 떠 있으면 서버 값으로 다시 불러오게 알린다.
    window.dispatchEvent(new CustomEvent('recipe-action-synced', { detail: { type, removed: true } }));

    const clearedLabel = type === 'done' ? '완료' : type === 'write' ? '기록' : '즐겨찾기';
    showToast(failedIds.length === 0
      ? `${clearedLabel} 목록을 전체 삭제했습니다.`
      : `${failedIds.length}개는 서버에서 지우지 못했어요. 다시 시도해 주세요.`);
  };

  /**
   * 필터 버튼 클릭 처리
   */
  const handleFilterButtonClick = () => {
    console.log('[IngredientDetail] 필터 버튼 클릭');
    setFilterOpen(true);
  };

  // =====================
  // 사이드 이펙트
  // =====================

  // CSV 로딩 제거 - 단순 키워드 검색으로 변경

  // 레시피 데이터 로드
  useEffect(() => {
    if (myPageRecipeStorageType) {
      // 마이페이지에서 지금 보고 있던 목록을 그대로 넘겨받았으면(모두 보기든
      // 나의 것만이든) 그걸 쓴다 — localStorage를 다시 읽으면 무조건 "내
      // 것만"으로 되돌아가 버린다.
      if (Array.isArray(householdRecipesFromState)) {
        setRecipes(householdRecipesFromState);
        setSortType('latest');
        setTotal(0);
        setLoading(false);
        return;
      }
      const storageKeyByType = {
        write: 'my_recorded_recipes',
        done: 'my_completed_recipes',
        favorite: 'my_favorite_recipes',
      } as const;
      const arr = JSON.parse(localStorage.getItem(storageKeyByType[myPageRecipeStorageType]) || '[]');
      setRecipes(Array.isArray(arr) ? arr : []);
      setSortType('latest');
      setTotal(0);
      setLoading(false);
      return;
    }
    
    const fetchData = async () => {
      console.log('IngredientDetail - fetchData 시작, keyword:', name, 'page:', page);
      console.log('IngredientDetail - startDate:', startDate, 'endDate:', endDate);
      
      try {
        const apiUrl = (import.meta.env && import.meta.env.VITE_API_BASE_URL) || 'https://refrigeratorcode-production.up.railway.app';
        const searchKeyword = decodeURIComponent(name);
        
        // 서버 사이드 키워드 검색 API 사용 (페이징 적용)
        const recipeResponse = await axios.get(`${apiUrl}/api/recipes/search`, {
          params: {
            keyword: searchKeyword,
            page: page,
            size: pageSize
          }
        });
        
        let filtered = Array.isArray(recipeResponse.data?.recipes) 
          ? recipeResponse.data.recipes 
          : [];
        
        const totalCount = recipeResponse.data?.total || 0;
        setTotal(totalCount);
        
        console.log('IngredientDetail - 서버에서 필터링된 레시피 수:', filtered.length, '전체:', totalCount);
        
        // 기간 필터 적용 (클라이언트 사이드)
        if (startDate && endDate) {
          const start = new Date(startDate);
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          
          const beforeDateFilter = filtered.length;
          filtered = filtered.filter((r: Recipe) => {
            if (!r.post_time) return false;
            const postDate = new Date(r.post_time);
            return postDate >= start && postDate <= end;
          });
          console.log('IngredientDetail - 기간 필터링 전:', beforeDateFilter, '후:', filtered.length);
          console.log('IngredientDetail - 기간:', start, '~', end);
        }
        
        console.log('IngredientDetail - 최종 필터링된 레시피 수:', filtered.length);
        setRecipes(filtered);
      } catch (error) {
        console.error('IngredientDetail - Error fetching data:', error);
        setRecipes([]);
        setTotal(0);
      } finally {
        console.log('IngredientDetail - fetchData 완료, 로딩 해제');
        setLoading(false);
      }
    };
    
    // 키워드가 변경되면 첫 페이지로 리셋
    if (name && location.pathname.startsWith('/ingredient/') && prevNameRef.current !== name) {
      prevNameRef.current = name;
      setPage(1);
      // 페이지가 리셋되면 다음 렌더에서 fetchData가 실행됨
      return;
    }
    prevNameRef.current = name;
    
    fetchData();
  }, [name, location.pathname, location.search, location.state, myPageRecipeStorageType, startDate, endDate, page]);

  // 조리 시트(CookModeSheet)에서 즐겨찾기·완료·기록을 끄면 이 목록에서도 바로
  // 뺀다. 마이페이지에서 넘겨받은 목록(location.state)을 그대로 그리는 화면이라
  // localStorage 가 바뀌어도 목록은 그대로였고, 나갔다 들어와야 빠졌다
  // (실사용 지적, 2026-09-15). 식구 모두 보기에서 다른 식구도 한 레시피면
  // 카드는 두고 내 이름만 뺀다.
  useEffect(() => {
    if (!myPageRecipeStorageType) return;
    const onSynced = (ev: Event) => {
      const d = (ev as CustomEvent<{ type?: string; id?: number; removed?: boolean }>).detail;
      if (!d || d.type !== myPageRecipeStorageType) return;
      if (!d.removed) {
        if (!isHouseholdView) setRecipes(getRecipesFromLocalStorage(myPageRecipeStorageType));
        return;
      }
      const myNick = authUser?.nickname;
      const drop = (list: any[]) => list.flatMap((r) => {
        if (String(r.id) !== String(d.id)) return [r];
        const others: string[] = Array.isArray(r.acted_by)
          ? r.acted_by.filter((n: string) => n && n !== myNick) : [];
        return isHouseholdView && others.length > 0 ? [{ ...r, acted_by: others }] : [];
      });
      setRecipes(drop);
      setFilteredRecipes(drop);
    };
    window.addEventListener('recipe-action-synced', onSynced);
    return () => window.removeEventListener('recipe-action-synced', onSynced);
  }, [myPageRecipeStorageType, isHouseholdView, authUser?.nickname]);

  // 페이지 변경 핸들러
  const handlePageChange = (newPage: number) => {
    setPage(newPage);
    // 페이지 상단으로 즉시 스크롤
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };
  
  // 페이지 변경 시 데이터 로딩 완료 후 스크롤 (useLayoutEffect로 DOM 업데이트 직후 실행)
  useLayoutEffect(() => {
    if (!loading && recipes.length > 0 && location.pathname.startsWith('/ingredient/')) {
      // 레이아웃이 완전히 렌더링된 후 상단으로 스크롤
      const scrollToTop = () => {
        window.scrollTo({ top: 0, behavior: 'instant' });
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
        // 모든 스크롤 가능한 요소도 확인
        const scrollableElements = document.querySelectorAll('[data-scroll-container]');
        scrollableElements.forEach((el: any) => {
          if (el.scrollTop !== undefined) el.scrollTop = 0;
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
        }, 200);
      });
    }
  }, [page, loading, recipes.length, location.pathname]);

  // 대체재료 테이블 로드 — 화면이 쓰는 쌍만 추린 작은 파일(약 0.85MB). 받고 저장하는 일은 utils/substituteTableLoader.ts 가 한다(2026-11-07)
  useEffect(() => {
    loadSubstituteTable().then(table => {
      if (Object.keys(table).length === 0) return;
      setSubstituteTable(table);
      shareSubstituteTable(table);
    });
  }, []);

  // 스크롤 이벤트 처리
  useEffect(() => {
    const handleScroll = () => {
      if (
        window.innerHeight + window.scrollY >= document.body.offsetHeight - SCROLL_THRESHOLD &&
        visibleCount < recipes.length
      ) {
        setVisibleCount((prev) => prev + VISIBLE_INCREMENT);
      }
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, [visibleCount, recipes.length]);

  // 정렬/필터 상태 복원
  useEffect(() => {
    if (isMyPageRecipeList) {
      // 목록을 처음 열거나 다른 목록(즐겨찾기→완료)으로 가면 조건을 모두 비우고 담은 날짜순으로 시작한다.
      setSortType('latest');
      setMatchRange([0, 100]);
      setMaxLack('unlimited');
      setAppliedExpiryIngredients([]);
      setIncludeKeyword('');
      setIncludeIngredients([]);
      setExcludeIngredients([]);
      setSelectedChannel([]);
      setSelectedFilter(getInitialFilterState());
      return;
    }

    const saved = loadSortFilterState();
    if (saved) {
      if (saved.sortType) setSortType(saved.sortType);
      if (saved.matchRange) setMatchRange(saved.matchRange);
      if (saved.maxLack !== undefined) setMaxLack(saved.maxLack);
      if (saved.appliedExpiryIngredients) setAppliedExpiryIngredients(saved.appliedExpiryIngredients);
    }
  }, [myPageRecipeStorageType]);

  // 정렬/필터 상태 저장
  useEffect(() => {
    if (isMyPageRecipeList) return;

    saveSortFilterState({
      sortType,
      matchRange,
      maxLack,
      appliedExpiryIngredients,
    });
  }, [sortType, matchRange, maxLack, appliedExpiryIngredients]);

  // 페이지 상단으로 스크롤
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [name, location.pathname]);

  // 버튼 상태 동기화
  useEffect(() => {
    const syncButtonStates = () => {
      setButtonStates(buildRecipeActionStatesForRecipes(recipes));
    };

    syncButtonStates();

    const handleRecipeStorageChange = (event: Event) => {
      const key = (event as CustomEvent<{ key?: string }>).detail?.key;
      if (
        key === 'my_recorded_recipes' ||
        key === 'my_completed_recipes' ||
        key === 'my_favorite_recipes'
      ) {
        syncButtonStates();
      }
    };

    const handleStorageChange = (event: StorageEvent) => {
      if (
        event.key === 'my_recorded_recipes' ||
        event.key === 'my_completed_recipes' ||
        event.key === 'my_favorite_recipes'
      ) {
        syncButtonStates();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncButtonStates();
      }
    };

    window.addEventListener('localStorageChange', handleRecipeStorageChange);
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('focus', syncButtonStates);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('localStorageChange', handleRecipeStorageChange);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('focus', syncButtonStates);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [recipes]);

  // =====================
  // 계산된 값
  // =====================

  const processedRecipes = useMemo(() => {
    console.log('[IngredientDetail] processedRecipes useMemo 실행', { recipes, selectedChannel, sortType });
    
    let arr = [...recipes].map(recipe => {
      const match = getMatchRate(myIngredients, recipe.used_ingredients);
      const substitutes = findPossibleSubstitutes(recipe.used_ingredients, myIngredients);
      
      return { 
        ...recipe, 
        match_rate: match.rate, 
        my_ingredients: match.my_ingredients, 
        need_ingredients: match.need_ingredients,
        substitutes: substitutes.length > 0 ? substitutes : ['(내 냉장고에 대체 가능한 재료가 없습니다)'],
        link: recipe.link || `https://blog.naver.com/jjangda1105/${recipe.id}`
      };
    });

    // 채널 필터링
    if (selectedChannel.length > 0) {
      arr = arr.filter(recipe => {
        const platform = recipe.platform?.toLowerCase() || '';
        if (selectedChannel.includes('naver')) {
          return platform.includes('naver(주제별보기)') || platform.includes('naver(인플루언서핫토픽)');
        }
        if (selectedChannel.includes('youtube')) {
          return platform.includes('youtube(인플루언서)');
        }
        return true;
      });
    }

    // 정렬
    if (isMyPageRecipeList) {
      // 정렬 바의 조건(매칭도·부족 재료·임박 재료·필터)과 정렬을 여기서 건다 — utils/myListView.ts
      arr = applyMyListView(arr, {
        sortType,
        matchRange,
        maxLack,
        expiryIngredients: appliedExpiryIngredients,
        expiryMode,
        includeKeyword,
        includeIngredients,
        excludeIngredients,
        categoryKeywords: selectedFilter as unknown as Record<string, unknown>,
        keywordTree: filterKeywordTree,
        myIngredients,
      });
    } else if (sortType === 'match') {
      arr.sort(compareByMatchRateThenLatest);
    } else if (sortType === 'expiry') {
      arr.sort((a, b) => 0);
    } else {
      arr = sortRecipes(arr, sortType, myIngredients, appliedExpiryIngredients);
    }

    return arr;
  }, [recipes, myIngredients, sortType, selectedChannel, appliedExpiryIngredients, isMyPageRecipeList,
      matchRange, maxLack, expiryMode, includeKeyword, includeIngredients, excludeIngredients, selectedFilter, filterKeywordTree]);

  /** 마이페이지 목록에 정렬 바 조건이 하나라도 걸려 있는가 — 걸려 있으면 보이는 것은 일부라 「전체삭제」를 숨긴다. */
  const isNarrowed = isMyPageRecipeList && (
    matchRange[0] > 0 || matchRange[1] < 100 || maxLack !== 'unlimited' || appliedExpiryIngredients.length > 0
    || includeKeyword.trim() !== '' || includeIngredients.length > 0 || excludeIngredients.length > 0
    || selectedChannel.length > 0
    || Object.values(selectedFilter as unknown as Record<string, unknown>).some(v => Array.isArray(v) && v.length > 0)
  );

  // 분류 키워드(효능·대상 …)의 동의어 표 — 마이페이지 목록에서 분류를 골랐을 때만 한 번 받는다.
  useEffect(() => {
    if (!isMyPageRecipeList || filterKeywordTree) return;
    if (!Object.values(selectedFilter as unknown as Record<string, unknown>).some(v => Array.isArray(v) && v.length > 0)) return;
    fetchCsvOnce('/Filter_Keywords.csv')
      .then(csv => setFilterKeywordTree(parseFilterKeywordsCSV(csv)))
      .catch(() => setFilterKeywordTree({}));
  }, [isMyPageRecipeList, selectedFilter, filterKeywordTree]);

  // 마이페이지 목록 검색(2026-12-17 「완료한 것 중에서 제육볶음을 찾고 싶다」). 화면에 있는 목록에서만 고른다.
  const [searchQuery, setSearchQuery] = useState('');
  useEffect(() => { setSearchQuery(''); }, [location.pathname]);
  const isSearching = isMyPageRecipeList && searchQuery.trim() !== '';
  const isFiltering = isSearching || isNarrowed;
  const shownRecipes = useMemo(
    () => (isSearching
      ? processedRecipes.filter(r => matchesRecipeQuery(searchQuery, r.title, r.used_ingredients))
      : processedRecipes),
    [processedRecipes, isSearching, searchQuery],
  );

  // "우리 식구 모두 보기"로 넘어온 목록은 각 항목에 `acted_by`(누가 했는지
  // 닉네임 배열)가 붙어 있다. 마이페이지의 인라인 미리보기와 같은 규칙으로
  // 배지를 만든다(내 이름은 굳이 또 안 띄움).
  const getAttributionLabel = (recipe: any) => {
    if (!isHouseholdView) return undefined;
    const names: string[] = recipe?.acted_by || [];
    const others = Array.from(new Set(names.filter((n) => n && n !== authUser?.nickname)));
    if (!others.length) return undefined;
    return others.join('·');
  };

  /**
   * 완료 목록 카드 썸네일 왼쪽 위 — **누가 몇 월 며칠에** 완료했는지.
   * 요리 캘린더의 완료 기록과 이 목록을 맞춰 보려면 이게 보여야 한다는 요청
   * (2026-09-15). 여러 식구가 한 레시피면 가장 최근 사람 + "외 N".
   */
  const toMonthDay = (value: unknown): string => {
    if (!value) return '';
    // 서버 datetime 은 KST 로 저장된 값인데 jsonify 가 'GMT' 를 붙여 준다.
    // 그대로 읽으면 9시간 밀리므로 표시를 떼고 이 기기 시각으로 읽는다.
    const d = new Date(String(value).replace(/\s*GMT$/, ''));
    return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const getThumbBadge = (recipe: any) => {
    if (myPageRecipeStorageType !== 'done') return undefined;
    const acted: { nickname: string; at: string }[] = Array.isArray(recipe?.acted) ? recipe.acted : [];
    if (isHouseholdView && acted.length > 0) {
      const [latest, ...rest] = acted;
      const md = toMonthDay(latest.at);
      return `${latest.nickname}${md ? ` · ${md}` : ''}${rest.length ? ` 외 ${rest.length}` : ''}`;
    }
    const md = toMonthDay(recipe?.user_saved_at || recipe?.created_at);
    const who = isHouseholdView && Array.isArray(recipe?.acted_by) && recipe.acted_by.length === 1
      ? recipe.acted_by[0]
      : (authUser?.nickname || '나');
    return md ? `${who} · ${md}` : who;
  };

  // =====================
  // 렌더링
  // =====================

  return (
    <>
      {/* 예전에는 이 페이지가 top:0 에 자체 고정 헤더를 그려서 공통 GNB 와 정확히 겹쳤다.
          (둘 다 높이 56px, 같은 z-index) → 헤더를 없애고 뒤로가기는 본문 제목 줄에 둔다. */}
      <div 
        className="mx-auto pb-20 bg-white"
        style={{
          maxWidth: 400,
          minHeight: '100vh',
          boxSizing: 'border-box',
          paddingLeft: 14,
          paddingRight: 14,
          paddingTop: 56, // 공통 GNB(56px) — 여백 16px 은 아래 고정 영역 안쪽 padding 으로 옮김
        }}
      >
        <div>
          {/* 정렬/필터 바 + 재료 pill 범례를 상단 고정 (냉장고요리 페이지와 동일) */}
          <div
            style={{
              position: 'sticky',
              top: 56,
              zIndex: 'var(--z-sticky)',
              background: '#FFFFFF',
              marginLeft: -14,
              marginRight: -14,
              paddingLeft: 14,
              paddingRight: 14,
              paddingTop: 16,
              paddingBottom: 10, // 범례 아래 흰 여백
            }}
          >
          {/* 뒤로가기 + 제목 줄도 필터 바와 함께 고정(2026-09-22) — 전에는 제목 줄만 따로 있어서
              스크롤하면 필터 바 위로 사라져, 긴 목록 중간에서 뒤로 가려면 맨 위까지 올려야 했다. */}
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12, minHeight: 36 }}>
            <BackButton onClick={() => navigate(-1)} style={{ left: 0, top: 0 }} />
            <div style={{ fontWeight: 700, fontSize: 18, textAlign: 'center', padding: isMyPageRecipeList ? '0 60px 0 44px' : '0 44px' }}>
              {displayTitle || customTitle || `${name} 관련 레시피`}
            </div>
            {/* "우리 식구 모두 보기" 목록은 내 것만이 아니라 그룹원 전체 항목이
                섞여 있어, "전체삭제"(내 localStorage만 지움)를 누르면 화면과
                실제 결과가 어긋난다 — 이 모드에서는 숨긴다. */}
            {isMyPageRecipeList && !isHouseholdView && !isFiltering && recipes.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClearAllOpen(true)}
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 0,
                  minHeight: 36,
                  padding: '8px 2px',
                  boxSizing: 'border-box',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--ink-500)',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                전체삭제
              </button>
            )}
          </div>
          {isMyPageRecipeList && recipes.length > 0 && (
            <div style={{ marginBottom: 10 }}>
              <RecipeSearchInput value={searchQuery} onChange={setSearchQuery} />
            </div>
          )}
          <RecipeSortBar
            recipes={processedRecipes}
            myIngredients={myIngredients}
            onFilteredRecipesChange={setFilteredRecipes}
            sortType={sortType}
            setSortType={setSortType}
            matchRange={matchRange}
            setMatchRange={setMatchRange}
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
            selectedCategoryKeywords={selectedFilter}
            setSelectedCategoryKeywords={setSelectedFilter}
            includeInput={includeInput}
            setIncludeInput={setIncludeInput}
            excludeInput={excludeInput}
            setExcludeInput={setExcludeInput}
            persist={!isMyPageRecipeList}
            onExpiryModeChange={setExpiryMode}
          />
          <IngredientLegend total={total > 0 ? total : shownRecipes.length} style={{ marginBottom: 6, marginTop: 8 }} />
          </div>
          {/* /sticky */}

          <div className="mt-4 flex flex-col gap-2" style={{ marginTop: 0 }}>
            {/* 로딩 중에는 실제 카드와 같은 모양의 뼈대를 목록 자리에 보여준다 */}
            {loading && <RecipeCardSkeleton count={4} />}
            {!loading && isFiltering && shownRecipes.length === 0 && (
              <div style={{ padding: '48px 8px', textAlign: 'center', color: 'var(--ink-500)', fontSize: 14 }}>
                {isSearching ? '검색 결과가 없어요.' : '조건에 맞는 요리가 없어요.'}
              </div>
            )}
            {!loading && !(isFiltering && shownRecipes.length === 0) && (
            <VirtualizedRecipeList
              recipes={shownRecipes}
              myIngredients={myIngredients}
              substituteTable={substituteTable}
              recipeActionStates={buttonStates}
              onRecipeAction={(recipe, action) => handleRecipeAction(recipe.id, { action: action as 'done' | 'write' | 'share' | 'favorite' })}
              getAttributionLabel={getAttributionLabel}
              getThumbBadge={getThumbBadge}
            />
            )}

            {/* 페이지네이션 */}
            {!loading && total > 0 && location.pathname.startsWith('/ingredient/') && (() => {
              const totalPages = Math.ceil(total / pageSize);
              const maxVisiblePages = 5;
              let startPage = Math.max(1, page - Math.floor(maxVisiblePages / 2));
              let endPage = Math.min(totalPages, startPage + maxVisiblePages - 1);
              
              if (endPage - startPage < maxVisiblePages - 1) {
                startPage = Math.max(1, endPage - maxVisiblePages + 1);
              }
              
              return (
                <div style={{
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: '4px',
                  marginTop: '24px',
                  marginBottom: '24px',
                  flexWrap: 'wrap'
                }}>
                  {/* 맨 처음으로 << */}
                  <button
                    onClick={() => handlePageChange(1)}
                    disabled={page <= 1}
                    style={{
                      padding: '6px 8px',
                      background: 'transparent',
                      color: page <= 1 ? '#D2D2D8' : '#1A1A1E',
                      fontWeight: '500',
                      border: 'none',
                      borderRadius: '6px',
                      fontSize: '15px',
                      cursor: page <= 1 ? 'not-allowed' : 'pointer',
                      transition: 'all 0.2s',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      minWidth: '32px',
                      height: '32px'
                    }}
                    onMouseEnter={(e) => {
                      if (page > 1) {
                        e.currentTarget.style.background = '#F5F5F7';
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (page > 1) {
                        e.currentTarget.style.background = 'transparent';
                      }
                    }}
                  >
                    &laquo;
                  </button>
                  
                  {/* 이전 페이지 < */}
                  <button
                    onClick={() => handlePageChange(page - 1)}
                    disabled={page <= 1}
                    style={{
                      padding: '6px 8px',
                      background: 'transparent',
                      color: page <= 1 ? '#D2D2D8' : '#1A1A1E',
                      fontWeight: '500',
                      border: 'none',
                      borderRadius: '6px',
                      fontSize: '15px',
                      cursor: page <= 1 ? 'not-allowed' : 'pointer',
                      transition: 'all 0.2s',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      minWidth: '32px',
                      height: '32px'
                    }}
                    onMouseEnter={(e) => {
                      if (page > 1) {
                        e.currentTarget.style.background = '#F5F5F7';
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (page > 1) {
                        e.currentTarget.style.background = 'transparent';
                      }
                    }}
                  >
                    &lsaquo;
                  </button>
                  
                  {/* 페이지 번호 */}
                  {Array.from({ length: endPage - startPage + 1 }, (_, i) => startPage + i).map((pageNum) => (
                    <button
                      key={pageNum}
                      onClick={() => handlePageChange(pageNum)}
                      style={{
                        padding: '6px 12px',
                        background: pageNum === page ? 'var(--action)' : 'transparent',
                        color: pageNum === page ? '#FFFFFF' : '#1A1A1E',
                        fontWeight: pageNum === page ? '600' : '500',
                        border: 'none',
                        borderRadius: '6px',
                        fontSize: '15px',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        minWidth: '32px',
                        height: '32px'
                      }}
                      onMouseEnter={(e) => {
                        if (pageNum !== page) {
                          e.currentTarget.style.background = '#F5F5F7';
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (pageNum !== page) {
                          e.currentTarget.style.background = 'transparent';
                        }
                      }}
                    >
                      {pageNum}
                    </button>
                  ))}
                  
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
        </div>
      </div>
      
      <BottomNavBar activeTab={location.pathname.startsWith('/mypage') ? 'mypage' : 'popularity'} />
      
      {toast && <RecipeToast message={toast} />}
      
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
          <div style={{display:'flex',flexDirection:'row',gap:12,justifyContent:'center',width:'100%'}}>
            <button 
              className="inline-flex items-center justify-center bg-[#F5F5F7] text-gray-700 font-semibold rounded-lg px-3 py-1 text-sm border border-[#E6E6EA] shadow-none hover:bg-[#E6E6EA] transition whitespace-nowrap" 
              style={{marginRight:4}} 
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
      
      <Dialog
        open={confirmClearAllOpen}
        onClose={() => setConfirmClearAllOpen(false)}
        title="정말 삭제하시겠습니까?"
        actions={[
          { label: '취소', variant: 'outline', onClick: () => setConfirmClearAllOpen(false) },
          { label: clearingAll ? '삭제 중' : '확인', variant: 'danger', onClick: handleClearAll },
        ]}
      />

      {filterOpen && (
        <FilterModal
          open={filterOpen}
          onClose={() => {
            console.log('[IngredientDetail] FilterModal 닫기 전 selectedChannel:', selectedChannel);
            setFilterOpen(false);
          }}
          filterState={selectedFilter}
          setFilterState={setSelectedFilter}
          includeIngredients={includeIngredients}
          setIncludeIngredients={setIncludeIngredients}
          excludeIngredients={excludeIngredients}
          setExcludeIngredients={setExcludeIngredients}
          includeInput={includeInput}
          setIncludeInput={setIncludeInput}
          excludeInput={excludeInput}
          setExcludeInput={setExcludeInput}
          allIngredients={allIngredients}
          includeKeyword={includeKeyword}
          setIncludeKeyword={setIncludeKeyword}
          filterKeywordTree={filterKeywordTree}
          setFilterKeywordTree={setFilterKeywordTree}
          selectedChannel={selectedChannel}
          setSelectedChannel={(channels) => {
            console.log('[IngredientDetail] FilterModal에서 채널 선택:', channels);
            setSelectedChannel(channels);
          }}
          onApply={() => {
            console.log('[IngredientDetail] FilterModal 적용 버튼 클릭, selectedChannel:', selectedChannel);
            setFilterOpen(false);
          }}
        />
      )}
    </>
  );
};

export default IngredientDetail;