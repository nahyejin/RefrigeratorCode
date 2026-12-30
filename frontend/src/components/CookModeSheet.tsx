import { getSharedSubstituteTable } from '../utils/substituteStore';
import { expandSameIngredients } from '../utils/ownedEquivalents';
import { readCachedSubstituteTable } from '../utils/substituteTableLoader';
import React from 'react';
import Sheet from './ui/Sheet';
import Dialog from './ui/Dialog';
import PlanThisDay from './PlanThisDay';
import CookCoach from './CookCoach';
import { ChefHatIcon } from './ui/Icons';
import IngredientPillGroup from './IngredientPillGroup';
import Toast from './Toast';
import { useAuth } from '../context/AuthContext';
import {
  getRecipeActionState,
  addRecipeToLocalStorage,
  removeRecipeFromLocalStorage,
  copyRecipeUrlToClipboard,
  guardGuestSave,
} from '../utils/recipeStorage';
import type { Recipe, RecipeActionState } from '../types/recipe';
import CoupangDynamicBanner from './CoupangDynamicBanner';
import { getProxiedImageUrl } from '../utils/imageUtils';
import { recordRecentRecipe } from '../utils/recentRecipes';
import { requestShare } from '../utils/recipeShare';
import { canSpeak, speakText, stopSpeech, useCanSpeak } from '../utils/speech';
import { getMyIngredientsAsKeywords, preloadIngredientSynonymDict } from '../utils/recipeUtils';

/**
 * 요리 모드 — 원문으로 나가지 않고 앱 안에서 조리 순서를 본다.
 *
 * 왜 필요한가:
 *   요리하는 중에 블로그 원문을 여는 건 사실상 못 할 짓이다. 손에 물이 묻어
 *   있고, 위아래로 한참 스크롤해야 하고, 중간에 광고와 잡담이 섞여 있다.
 *   **필요한 건 재료와 순서 두 가지뿐이다.**
 *
 * 왜 소리로 읽어 주나:
 *   같은 이유다. 손이 젖어 있으면 화면을 못 만진다. 한 번 눌러 두면 멈출 때까지
 *   단계를 이어서 읽는다. 브라우저 내장 음성(`speechSynthesis`)을 쓰므로
 *   API 비용이 없고 앱에서도 그대로 된다.
 *
 * 원문은 버리지 않는다:
 *   요약은 요약이다. 사진이 필요하거나 더 자세히 보고 싶으면 원문으로 갈 수
 *   있어야 한다. 그래서 링크 버튼을 항상 크게 둔다.
 */

export interface CookData {
  id: number;
  title: string;
  link: string;
  platform?: string;
  author?: string;
  thumbnail?: string;
  ingredients: string[];
  ingredients_detail: string[];
  steps: string[];
  /** 미리 계산해 둔 「이 요리에서 바꿔 써도 되는 재료」 `{재료: [이름…]}`. 키 자체가 없으면 아직 계산 전(표 기반 후보로), `{}` 면 계산했는데 대체할 게 없음 */
  substitutes?: { [ingredient: string]: string[] };
}

const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  'https://refrigeratorcode-production.up.railway.app';

// 소리 내어 읽기는 utils/speech.ts — 웹·아이폰은 브라우저 내장 음성, 안드로이드 앱은 폰의 음성 엔진(플러그인).
// (안드로이드 웹뷰에는 `speechSynthesis` 가 없어서 2026-11-08 전까지 안드로이드에서는 버튼이 숨어 있었다)

/** 작성자 이름이 없을 때 "출처" 줄에 최소한 대신 넣을 플랫폼 이름. */
function platformLabel(platform?: string): string | null {
  if (!platform) return null;
  const lower = platform.toLowerCase();
  if (lower.includes('naver') || platform.includes('네이버')) return '네이버';
  if (lower.includes('youtube') || platform.includes('유튜브')) return '유튜브';
  return null;
}

/**
 * **읽는 속도의 기준값.**
 *
 * 조금 느리다. 따라 하면서 듣는 속도라서 그렇다 — 손은 도마에 있고 귀로만
 * 좇는다. 아래 배속 버튼은 이 값의 **배수**다. 그래서 `1×` 는 예전과 정확히
 * 같은 속도이고, 배속을 만지지 않은 사람에게는 달라지는 것이 없다.
 */
const BASE_RATE = 0.95;

/** 배속 퀵버튼. 팟캐스트·영상 앱에서 쓰는 눈금과 같게 둔다. */
const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

const SPEED_KEY = 'cookmode_speech_rate';

/** 고른 배속은 기억한다 — 빠르게 듣는 사람은 매번 빠르게 듣는다. */
function loadSpeed(): number {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    if (SPEEDS.includes(v as (typeof SPEEDS)[number])) return v;
  } catch { /* 사생활 보호 모드 등 — 기본값으로 간다 */ }
  return 1;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  recipeId: number | null;
  /** 목록에서 이미 아는 값 — 불러오기 전에도 제목이 보이도록 */
  fallbackTitle?: string;
  fallbackLink?: string;
  /** 내 냉장고에 있는 재료(대표어). 있는 것/없는 것을 나눠 보여 준다. */
  myIngredients?: string[];
  /** 닫을 때 「언제 해먹을까요?」 팝업 — 가족이 알림으로 보낸 레시피로 열었을 때 */
  askPlanOnClose?: boolean;
}

/**
 * 목록 화면(냉장고요리·요즘인기)이 이미 파싱해 기기에 저장해 둔 **대체 재료 표**를 읽는다.
 * 12MB CSV 를 레시피 창이 또 받거나 파싱하지 않는다 — 저장분이 없으면(목록을 거치지 않고 열린 경우) 대체 표시만 못 보여 줄 뿐이다.
 */
type SubstituteTable = { [key: string]: { ingredient_b: string; similarity_score?: number }[] };
function readSubstituteTable(): SubstituteTable | null {
  // 목록이 받아 둔 표를 **메모리에서** 먼저(utils/substituteStore.ts). 목록을 거치지 않고 열렸으면 하루 안에 저장해 둔 작은 표(utils/substituteTableLoader.ts)를 쓴다.
  // 예전 29MB 표는 휴대폰 저장소(5MB)에 안 들어가 저장이 실패했지만, 지금 표는 약 0.85MB 라 들어간다(2026-11-07).
  const sharedTable = getSharedSubstituteTable();
  if (sharedTable) return sharedTable as SubstituteTable;
  return readCachedSubstituteTable() as SubstituteTable | null;
}

const CookModeSheet: React.FC<Props> = ({
  isOpen, onClose, recipeId, fallbackTitle, fallbackLink, myIngredients: givenMine, askPlanOnClose = false,
}) => {
  // 마이캘린더·최근 본 레시피 등은 내 재료를 안 넘겨 준다 → 칩이 전부 「부족」(점선)으로만 보였다(2026-12-08).
  // 넘겨받은 게 없으면 패널이 직접 냉장고를 읽는다(사전을 기다렸다가 대표어로).
  const [ownMine, setOwnMine] = React.useState<string[] | null>(null);
  const hasGiven = !!givenMine && givenMine.length > 0;
  React.useEffect(() => {
    if (!isOpen || hasGiven) return;
    let alive = true;
    void preloadIngredientSynonymDict().catch(() => {}).then(() => {
      if (!alive) return;
      try { setOwnMine(getMyIngredientsAsKeywords()); } catch { setOwnMine([]); }
    });
    return () => { alive = false; };
  }, [isOpen, recipeId, hasGiven]);
  const myIngredients = hasGiven ? givenMine! : (ownMine ?? []);
  const [data, setData] = React.useState<CookData | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [speaking, setSpeaking] = React.useState(false);
  // 읽어 주기 버튼을 보일지 — 안드로이드는 폰에 한국어 음성이 있는지 확인한 뒤 정해진다
  const speakable = useCanSpeak();
  const [at, setAt] = React.useState<number>(-1);
  const [speed, setSpeed] = React.useState<number>(loadSpeed);
  const [speedOpen, setSpeedOpen] = React.useState(false);
  /** 맨 위 사진이 안 열리면(주소 만료 등) 사진 자리를 접고 예전처럼 버튼 줄만 둔다 */
  const [thumbFailed, setThumbFailed] = React.useState(false);
  /** 레시피 창의 바깥 틀 — 쿡 코치 카드가 제목줄 아래에 윗변을 맞추는 데 쓴다. */
  const sheetRef = React.useRef<HTMLDivElement>(null);

  // ── 즐겨찾기·완료·기록·공유 ──────────────────────────────────
  // 일반 레시피 카드에서 누르면 나오는 것과 같은 네 버튼을 여기도 둔다.
  // 이 시트는 챗봇·AI 식단·캘린더 등 카드가 없는 자리에서도 열리므로,
  // "카드에서만 되던 동작"이 이 시트 안에서는 막혀 있으면 안 된다.
  const { isLoggedIn, user } = useAuth();
  const [actionState, setActionState] = React.useState<RecipeActionState>({
    done: false, write: false, favorite: false, share: false,
  });
  const [toast, setToast] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (isOpen && recipeId != null) setActionState(getRecipeActionState(recipeId));
  }, [isOpen, recipeId]);

  React.useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1600);
    return () => clearTimeout(t);
  }, [toast]);

  /**
   * 완료 버튼을 안 누르고 그냥 닫는 경우가 많을 것 같다는 지적(2026-09-14).
   * 시트를 **일정 시간 이상 열어 두었다가** 닫으면 — 실제로 조리 순서를
   * 보며 요리했을 가능성이 높다는 뜻이니 — "완료하셨나요" 를 한 번 물어본다.
   * 이미 완료를 눌렀으면(actionState.done) 또 물을 이유가 없다.
   */
  const DONE_NUDGE_MS = 30 * 1000;
  const openedAtRef = React.useRef<number | null>(null);
  const actionStateRef = React.useRef(actionState);
  React.useEffect(() => { actionStateRef.current = actionState; }, [actionState]);
  type NudgeTarget = { id: number; title: string; link: string; thumbnail: string };
  /** 완료를 물어볼 레시피. 값이 있으면 확인창이 떠 있다. */
  const [doneNudge, setDoneNudge] = React.useState<NudgeTarget | null>(null);
  // 쿡 코치와 나눈 대화가 있는지 — 있으면 레시피 창을 닫기 전에 「대화가 지워져요」를 먼저 묻는다(2026-11-07)
  const coachHasChatRef = React.useRef(false);
  const [leaveAsk, setLeaveAsk] = React.useState(false);
  const closeNow = () => { stopSpeaking(); onClose(); };
  const requestClose = () => {
    if (coachHasChatRef.current) { setLeaveAsk(true); return; }
    closeNow();
  };
  /**
   * 열려 있는 레시피를 **닫히기 전에** 붙잡아 둔다.
   *
   * 시트를 닫으면 CookModeHost 가 대상을 비워서 `isOpen` 이 false 가 되는 그
   * 순간 `recipeId` 도 null 로 같이 들어온다. 전에는 닫힘 판정에서
   * `recipeId == null` 이면 그냥 빠져나가서 **30초를 넘겨도 확인창이 한 번도
   * 안 떴다**(실사용 지적, 2026-09-15). 닫힘 판정은 이 사본으로 한다.
   */
  const nudgeTargetRef = React.useRef<NudgeTarget | null>(null);
  /** 가족이 보낸 레시피를 닫을 때 묻는 「언제 해먹을까요?」 대상(값이 있으면 팝업이 떠 있다) */
  const [planAsk, setPlanAsk] = React.useState<NudgeTarget | null>(null);
  const askPlanRef = React.useRef(false);
  React.useEffect(() => { if (isOpen) askPlanRef.current = askPlanOnClose; }, [isOpen, askPlanOnClose]);

  React.useEffect(() => {
    if (!isOpen || recipeId == null) return;
    nudgeTargetRef.current = {
      id: recipeId,
      title: data?.title || fallbackTitle || '',
      link: data?.link || fallbackLink || '',
      thumbnail: (data as any)?.thumbnail || '',
    };
  }, [isOpen, recipeId, data, fallbackTitle, fallbackLink]);

  React.useEffect(() => {
    if (isOpen) {
      // 열린 채로 다른 레시피로 바뀌면 그 레시피 기준으로 다시 잰다.
      openedAtRef.current = Date.now();
      return;
    }
    const openedAt = openedAtRef.current;
    const target = nudgeTargetRef.current;
    openedAtRef.current = null;
    if (openedAt == null || !target) return;
    // 가족이 보낸 레시피 — 닫는 순간 날짜를 묻는다(완료 확인보다 먼저, 둘 중 하나만)
    if (askPlanRef.current) {
      askPlanRef.current = false;
      setPlanAsk(target);
      return;
    }
    // 이미 완료한 레시피면 물을 이유가 없다 — 시트 밖(카드)에서 눌렀을 수도
    // 있으니 화면 상태가 아니라 기기 목록으로 본다.
    if (Date.now() - openedAt >= DONE_NUDGE_MS && !getRecipeActionState(target.id).done) {
      setDoneNudge(target);
    }
  }, [isOpen, recipeId]);

  const syncActionToServer = React.useCallback(
    async (type: 'favorite' | 'done' | 'write', id: number, remove = false) => {
      if (!isLoggedIn || !user?.id) return;
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      if (!token) return;
      const endpoint =
        type === 'favorite' ? 'favorite-recipes'
        : type === 'done' ? 'completed-recipes'
        : 'recorded-recipes';
      try {
        await fetch(
          `${API_BASE_URL}/api/users/${user.id}/${endpoint}${remove ? '/' + id : ''}`,
          remove
            ? { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }
            : {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ recipe_id: id }),
              },
        );
      } catch (e) {
        console.error(`[CookModeSheet] ${type} 서버 반영 실패:`, e);
      }
    },
    [isLoggedIn, user?.id],
  );

  /** 로컬 저장 함수들이 기대하는 모양으로 채운다 — 빈 칸은 목록 화면들의 normalizeRecipe 와 같은 방식으로 기본값을 둔다. */
  const asStorageRecipe = React.useCallback((): Recipe => ({
    id: recipeId as number,
    title: data?.title || fallbackTitle || '',
    body: '', content: '', description: '',
    author: data?.author || '',
    date: '',
    thumbnail: (data as any)?.thumbnail || '',
    link: data?.link || fallbackLink || '',
    platform: (data?.platform as any) || 'naver',
    channel: (data?.platform as any) || 'naver',
    used_ingredients: (data?.ingredients || []).join(','),
    likes: 0, comments: 0, like_count: 0, comment_count: 0,
    created_at: '', updated_at: '',
  } as Recipe), [recipeId, data, fallbackTitle, fallbackLink]);

  /**
   * 해제는 **한 번 묻고** 한다. 마이페이지·레시피 목록 카드는 즐겨찾기/완료/
   * 기록을 끌 때 확인을 받는데, 이 시트만 누르는 즉시 지워 버렸다(실사용 지적,
   * 2026-09-15). 완료 해제는 요리 캘린더 기록까지 사라지는 일이라 더 그렇다.
   */
  const [confirmingRemove, setConfirmingRemove] =
    React.useState<'favorite' | 'done' | 'write' | null>(null);

  /**
   * 서버 반영이 **끝난 뒤** 알린다. 뒤에 떠 있는 요리 캘린더가 이걸 듣고 다시
   * 불러오는데, 삭제 요청이 끝나기 전에 불러오면 지운 기록이 그대로 다시 온다.
   */
  const syncAndNotify = async (type: 'favorite' | 'done' | 'write', id: number, remove: boolean) => {
    await syncActionToServer(type, id, remove);
    window.dispatchEvent(new CustomEvent('recipe-action-synced', { detail: { type, id, removed: remove } }));
  };

  const toggleAction = (type: 'favorite' | 'done' | 'write') => {
    if (recipeId == null) return;
    if (actionState[type]) {
      setToast(null); // 「추가했습니다」와 확인창이 겹치지 않게
      setConfirmingRemove(type);
      return;
    }
    if (!guardGuestSave(type, recipeId)) return;   // 비회원 3개 한도(4번째부터 로그인 확인창)
    addRecipeToLocalStorage(type, asStorageRecipe());
    void syncAndNotify(type, recipeId, false);
    setActionState(prev => ({ ...prev, [type]: true }));
    setToast(
      type === 'favorite' ? '즐겨찾기에 추가했습니다!'
      : type === 'done' ? '레시피를 완료했습니다!'
      : '레시피를 기록했습니다!'
    );
  };

  const confirmRemove = () => {
    const type = confirmingRemove;
    setConfirmingRemove(null);
    if (recipeId == null || !type) return;
    removeRecipeFromLocalStorage(type, recipeId);
    void syncAndNotify(type, recipeId, true);
    setActionState(prev => ({ ...prev, [type]: false }));
    setToast(
      type === 'favorite' ? '즐겨찾기를 취소했습니다'
      : type === 'done' ? '완료를 취소했습니다'
      : '기록을 취소했습니다'
    );
  };

  /** 닫힌 뒤 뜬 "완료하셨나요?" 에서 「완료했어요」. 시트는 이미 닫혀 recipeId 가
   *  비어 있으므로 붙잡아 둔 대상(doneNudge)으로 기록한다. */
  const completeFromNudge = () => {
    const t = doneNudge;
    setDoneNudge(null);
    if (!t) return;
    if (!getRecipeActionState(t.id).done) {
      if (!guardGuestSave('done', t.id)) return;   // 비회원 3개 한도
      addRecipeToLocalStorage('done', {
        ...asStorageRecipe(), id: t.id, title: t.title, link: t.link, thumbnail: t.thumbnail,
      } as Recipe);
      void syncAndNotify('done', t.id, false);
    }
    setToast('레시피를 완료했습니다!');
  };

  const copyShareLink = () => {
    try {
      copyRecipeUrlToClipboard(asStorageRecipe());
      setToast('URL이 복사되었습니다!');
    } catch {
      setToast('URL 복사에 실패했습니다.');
    }
  };

  /**
   * 공유 — 레시피 카드와 **같은 길**이다(2026-11-05 요청). 카드에서는 「링크 복사 / 가족에게 보내기」를 고르는 창이
   * 뜨는데 이 패널은 곧바로 URL 만 복사해서 둘이 달랐다. 식구가 없거나 비회원이면 카드처럼 바로 링크 복사.
   */
  const handleShare = () => {
    if (recipeId == null) return;
    void requestShare({
      id: recipeId,
      title: data?.title || fallbackTitle,
      link: data?.link || fallbackLink,
      copyLink: copyShareLink,
    });
  };

  /**
   * 읽는 중에 배속을 바꾸면 **그 자리에서 다시 읽어야 한다.**
   *
   * `SpeechSynthesisUtterance` 의 `rate` 는 말하기 시작한 뒤에는 못 바꾼다.
   * 다음 단계부터 적용하면 "눌렀는데 아무 일도 안 난다" 로 읽히므로, 지금 읽던
   * 단계를 새 속도로 다시 시작한다. `speakFrom` 이 아래에 정의돼 있어 ref 로
   * 붙잡아 둔다.
   */
  const speakFromRef = React.useRef<(start: number) => void>(() => {});

  /**
   * **몇 번째 읽기인가.**
   *
   * `speechSynthesis.cancel()` 이 보내는 `onend`/`onerror` 는 **한 박자 늦게**
   * 온다. 그 사이에 새 읽기가 시작하면, 죽은 발화의 뒷정리가 살아 있는 읽기의
   * 상태를 덮어써서 **읽고 있는데 버튼은 「읽어 주기」로 돌아간다.**
   * (실측: 배속을 바꾸면 소리는 새 속도로 나오는데 버튼만 원래대로 돌아갔다)
   *
   * 그래서 발화마다 번호를 달고, 자기 번호가 최신일 때만 상태를 만진다.
   */
  const runIdRef = React.useRef(0);

  // 읽기를 멈추는 일은 여러 곳에서 일어난다(닫기, 화면 이탈, 다시 누르기).
  // 한 곳에 모아 두지 않으면 시트를 닫아도 계속 떠드는 상태가 된다.
  /**
   * 읽는 동안 화면이 꺼지지 않게 붙잡는다. 이제 멈출 때까지 반복해 읽으므로(2026-10-15)
   * 화면이 꺼지면 폰이 소리까지 끊어 버린다. 지원 안 하는 기기는 그냥 넘어간다.
   */
  const wakeLockRef = React.useRef<any>(null);
  const holdScreen = React.useCallback(() => {
    try {
      const wl = (navigator as any).wakeLock;
      if (!wl || wakeLockRef.current) return;
      wl.request('screen').then((l: any) => { wakeLockRef.current = l; }).catch(() => {});
    } catch { /* 지원 안 함 */ }
  }, []);
  const releaseScreen = React.useCallback(() => {
    try { wakeLockRef.current?.release?.(); } catch { /* 무시 */ }
    wakeLockRef.current = null;
  }, []);

  const stopSpeaking = React.useCallback(() => {
    runIdRef.current += 1;
    stopSpeech();
    setSpeaking(false);
    setAt(-1);
    releaseScreen();
  }, [releaseScreen]);

  React.useEffect(() => {
    if (!isOpen || !recipeId) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setData(null);
    setThumbFailed(false);
    fetch(`${API_BASE_URL}/api/recipes/${recipeId}/cook`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('불러오지 못했어요'))))
      .then(d => { if (alive) setData(d); })
      .catch(() => { if (alive) setError('레시피를 불러오지 못했어요. 원문에서 확인해 주세요.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [isOpen, recipeId]);

  // 내용이 뜬 레시피는 「최근 본」에 쌓는다(마이페이지 · 2026-11-05). 패널이 모든 레시피 열기의 길목이라 여기서 한 번만 적는다.
  React.useEffect(() => {
    if (!isOpen || !data || data.id !== recipeId) return;
    recordRecentRecipe({ id: data.id, title: data.title, link: data.link, thumbnail: data.thumbnail });
  }, [isOpen, data, recipeId]);

  // 시트가 닫히거나 컴포넌트가 사라지면 반드시 멈춘다.
  React.useEffect(() => {
    if (!isOpen) stopSpeaking();
    return stopSpeaking;
  }, [isOpen, stopSpeaking]);

  const steps = data?.steps || [];

  /**
   * 한 단계씩 이어서 읽는다.
   *
   * 단계마다 따로 발화를 만들고 `onend` 로 다음을 잇는다. 전체를 한 덩어리로
   * 넘기면 **지금 어느 단계인지 알 수 없어** 화면에서 짚어 줄 수가 없다.
   */
  const speakFrom = React.useCallback((start: number) => {
    if (!canSpeak() || steps.length === 0) return;
    const myRun = ++runIdRef.current;   // 이번 읽기의 번호
    stopSpeech();
    setSpeaking(true);
    holdScreen();

    const run = (i: number) => {
      // 그 사이에 다른 읽기가 시작됐으면 이 갈래는 조용히 물러난다.
      if (myRun !== runIdRef.current) return;
      if (i >= steps.length) {
        // **멈출 때까지 처음부터 다시 읽는다**(2026-10-15 사용자 요청 — 한 번 읽고 끝나서,
        // 요리하다 다시 듣고 싶으면 손을 씻고 화면을 다시 눌러야 했다).
        // 끝에서 잠깐 쉬고 「처음부터 다시」를 말해 줘야 어디서 다시 시작하는지 안다.
        setAt(-1);
        setTimeout(() => {
          if (myRun !== runIdRef.current) return;
          speakText('처음부터 다시 읽을게요.', BASE_RATE * speed).then(
            () => run(0),
            () => { if (myRun === runIdRef.current) run(0); },
          );
        }, 2000);
        return;
      }
      setAt(i);
      // 기준 속도(`BASE_RATE`)에 고른 배속을 곱한다. 브라우저 상한은 10, 안드로이드 음성 엔진은
      // 1 이 보통 속도라 2× 까지는 넉넉하다.
      speakText(`${i + 1}번. ${steps[i]}`, BASE_RATE * speed).then(
        () => run(i + 1),
        () => {
          if (myRun !== runIdRef.current) return;
          setSpeaking(false);
          setAt(-1);
          releaseScreen();
        },
      );
    };
    run(start);
  }, [steps, speed, holdScreen, releaseScreen]);

  React.useEffect(() => { speakFromRef.current = speakFrom; }, [speakFrom]);

  /** 배속을 고른다. 읽던 중이었다면 그 단계를 새 속도로 다시 읽는다. */
  const pickSpeed = (v: number) => {
    setSpeed(v);
    try { localStorage.setItem(SPEED_KEY, String(v)); } catch { /* 무시 */ }
    setSpeedOpen(false);
    if (speaking) {
      const from = at < 0 ? 0 : at;
      // `speed` 가 반영된 `speakFrom` 은 다음 렌더에 만들어진다. 그 뒤에 부른다.
      // (`cancel()` 은 새 `speakFrom` 이 자기 번호를 달고 부른다 — 여기서 미리
      //  부르면 죽은 발화의 뒷정리가 새 읽기를 끊는다)
      setTimeout(() => speakFromRef.current(from), 0);
    }
  };

  /**
   * 음식 사진(2026-11-05 요청 — 패널에 음식 사진이 하나도 없었다).
   *
   * 자리를 세 번 바꿨다. ① 본문 맨 위 150px 띠 — 버튼 줄 위에 얹혀 본문이 밀림. ② 재료 목록 옆 정사각형(왼쪽→오른쪽) — 목록이
   * 좁아지고 어색하다는 지적. ③ **지금: 재료 목록 바로 위, 가로 전체 · 높이 120px.** 낮게 잘라 읽을 것을 덜 밀어 내리면서 어떤 음식인지는
   * 한눈에 보인다. 사진이 없거나 열리지 않으면(`thumbFailed`) 사진 자리는 접힌다.
   */
  const thumbUrl = !thumbFailed && data?.thumbnail ? getProxiedImageUrl(data.thumbnail) : '';

  // 같음 묶음까지만 「있음」 표시(들깨 → 들깨가루). 포함(코인육수 → 다시마육수)은 아래 칩에서 「대체」로 보인다
  const have = new Set(expandSameIngredients(myIngredients));
  const detail = data?.ingredients_detail || [];
  const names = data?.ingredients || [];

  return (
    <>
    <Sheet open={isOpen} onClose={requestClose}
           title={data?.title || fallbackTitle || '레시피'} maxHeight="88dvh" hideFooter dialogRef={sheetRef}>
      {/* 즐겨찾기·완료·기록·공유 — 일반 레시피 카드에 있는 것과 같은 네 버튼.
          시트 헤더(제목 + 닫기 ×)는 공용 컴포넌트라 손대지 않고, 본문 맨 위
          우측에 같은 자리를 만든다. */}
      {recipeId != null && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 14 }}>
          {/*
            네 버튼 모두 **같은 그리기 방식**을 쓴다 — 원 배경 위에 획(stroke)
            으로만 그린 아이콘 하나. 완료·기록·공유는 원래 원 배경이 이미
            찍혀 있는 PNG(RecipeCard 용)를 썼는데, 그 원이 이 버튼 자체의
            원 배경과 겹쳐 이중 테두리처럼 보였다("테두리 없애 달라"는
            요청). 즐겨찾기(별)처럼 인라인 SVG 하나로 통일해 그 이중 테두리를
            없앴다.
          */}
          {([
            {
              key: 'favorite' as const, label: '즐겨찾기', on: actionState.favorite,
              path: 'M12 2.75l2.72 5.51 6.08.88-4.4 4.29 1.04 6.05L12 16.62 6.56 19.48l1.04-6.05-4.4-4.29 6.08-.88L12 2.75z',
            },
            {
              key: 'done' as const, label: '완료', on: actionState.done,
              path: 'M5 13l4 4L19 7',
              strokeOnly: true,
            },
            {
              key: 'write' as const, label: '기록', on: actionState.write,
              path: 'M7 3h10a1 1 0 0 1 1 1v16l-6-4-6 4V4a1 1 0 0 1 1-1z',
            },
          ]).map(({ key, label, on, path, strokeOnly }) => (
            <button
              key={key}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={on}
              onClick={() => toggleAction(key)}
              style={{
                width: 32, height: 32, padding: 0, borderRadius: 9999, border: 'none',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                background: on ? 'var(--action)' : 'rgba(34,34,34,0.7)', cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d={path}
                  fill={strokeOnly ? 'none' : '#FFFFFF'}
                  stroke="#FFFFFF"
                  strokeWidth={strokeOnly ? 2.4 : 1.7}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          ))}
          <button
            type="button"
            title="공유"
            aria-label="공유"
            onClick={handleShare}
            style={{
              width: 32, height: 32, padding: 0, borderRadius: 9999, border: 'none',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(34,34,34,0.7)', cursor: 'pointer', flexShrink: 0,
            }}
          >
            <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M2 21L23 12L2 3V10L17 12L2 14V21Z"
                fill="#FFFFFF"
                stroke="#FFFFFF"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      )}
      {/* 쿡 코치 입구 — 우하단 알약만으로는 「이 요리를 도와주는 AI」라는 느낌이 안 난다는 지적(2026-11-06)이라 창 위쪽에 눈에 띄게
          하나 더 둔다. 같은 카드를 여는 두 번째 입구다(CookCoach 가 이 이벤트를 듣는다). */}
      {/* 조리 순서가 없는 글(유튜브 글 일부)은 쿡 코치를 **쓸 수 없게** 막는다(2026-11-24 「순서가 없으면 AI가 지어낼 것 같다」).
          자료에 없는 단계·시간·불 세기를 AI 가 그럴듯하게 만들어 내기 때문이다. 서버도 같은 글은 크레딧을 깎기 전에 거절한다. */}
      {!loading && data && recipeId != null && steps.length === 0 && (
        <button
          type="button"
          disabled
          aria-disabled="true"
          style={{
            width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 14,
            padding: '11px 14px', borderRadius: 9999, border: '1px solid var(--line-200)', background: 'var(--surface-sub)',
            color: 'var(--ink-500)', fontSize: 13, fontWeight: 600, cursor: 'default', fontFamily: 'inherit',
          }}
        >
          <ChefHatIcon size={18} />
          <span>조리 순서가 없는 글이라 쿡 코치를 쓸 수 없어요</span>
        </button>
      )}
      {!loading && data && recipeId != null && steps.length > 0 && (
        <button
          type="button"
          className="ai-fab-pill k"
          onClick={() => window.dispatchEvent(new Event('cookmatch:open-coach'))}
          style={{ width: '100%', justifyContent: 'center', gap: 8, marginBottom: 14, fontSize: 14, fontWeight: 700 }}
        >
          <ChefHatIcon size={18} />
          <span>쿡 코치</span>
          <span className="ai-tag" style={{
            fontSize: 10, fontWeight: 800, letterSpacing: '.04em', padding: '1.5px 6px', borderRadius: 6,
            background: 'rgba(255,255,255,0.16)', color: '#FFFFFF', flexShrink: 0,
          }}>AI</span>
          <span style={{ fontWeight: 500, fontSize: 13, color: 'rgba(255,255,255,0.78)' }}>이 요리, 궁금한 걸 물어보세요</span>
        </button>
      )}
      {loading && (
        <div style={{ padding: '28px 0', textAlign: 'center', color: 'var(--ink-500)', fontSize: 14 }}>
          불러오는 중이에요...
        </div>
      )}

      {!loading && error && (
        <div style={{ padding: '20px 0', fontSize: 14, color: 'var(--ink-700)', lineHeight: 1.7 }}>
          {error}
        </div>
      )}

      {!loading && data && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* ── 재료 ─────────────────────────────────────────── */}
          {(detail.length > 0 || names.length > 0 || !!thumbUrl) && (
            <section>
              {/* 음식 사진 — **재료 목록 바로 위, 가로는 꽉 채우고 높이는 낮게**(120px)(2026-11-05 사용자: 옆에 붙이면 어색하다). */}
              {/* 사진을 누르면 원문(블로그·유튜브)으로 간다(2026-12-08 사용자 요청). 아래 「원문에서 자세히 보기」와 같은 링크·같은 방식. */}
              {thumbUrl && (() => {
                const img = (
                  <img
                    src={thumbUrl}
                    alt={data?.title || ''}
                    className="img-fade-in"
                    onError={() => setThumbFailed(true)}
                    style={{
                      display: 'block', width: '100%', height: 120, objectFit: 'cover',
                      borderRadius: 12, background: 'var(--surface-sub)', marginBottom: 14,
                    }}
                  />
                );
                const href = data?.link || fallbackLink;
                return href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" onClick={stopSpeaking}
                     aria-label="원문 보기" style={{ display: 'block', cursor: 'pointer' }}>
                    {img}
                  </a>
                ) : img;
              })()}
              <div>
              {(detail.length > 0 || names.length > 0) && (
              <h3 style={{ fontSize: 14, fontWeight: 700, color: '#1A1A1E', margin: '0 0 8px' }}>
                재료
              </h3>
              )}
              {detail.length > 0 ? (
                <ul style={{ margin: 0, padding: 0, listStyle: 'none',
                             display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {detail.map((line, i) => (
                    <li key={i} style={{ fontSize: 13.5, color: 'var(--ink-700)', lineHeight: 1.5 }}>
                      · {line}
                    </li>
                  ))}
                </ul>
              ) : names.length > 0 ? (
                /* 분량이 없는 옛 데이터. 이름만이라도 보여 준다. */
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {names.map(n => (
                    <span key={n} style={{
                      fontSize: 12, padding: '4px 9px', borderRadius: 9999,
                      background: have.has(n) ? 'var(--line-200)' : 'var(--surface-sub)',
                      color: 'var(--ink-700)',
                    }}>{n}</span>
                  ))}
                </div>
              ) : null}
              </div>
              {/* 재료 칩 — **바깥 레시피 카드와 같은 부품**(IngredientPillGroup): 없는 재료 → 대체 가능 → 있는 재료 순서·모양이 똑같다.
                  대체 칩(검정 + ✦)을 누르면 쿡 코치가 「A 대신 B 써도 돼요?」를 채운 채로 열린다(보내기는 사용자가). */}
              {detail.length > 0 && names.length > 0 && (
                <IngredientPillGroup
                  style={{ marginTop: 10 }}
                  needIngredients={names}
                  myIngredients={myIngredients}
                  substituteTable={readSubstituteTable() || {}}
                  storedSubstitutes={data?.substitutes ?? null}
                  title={data?.title || fallbackTitle || ''}
                  onSubstituteClick={steps.length > 0 ? (from, to) => window.dispatchEvent(new CustomEvent('cookmatch:ask-coach', {
                    detail: { question: `${from} 대신 ${to} 써도 돼요?` },
                  })) : undefined}
                />
              )}
            </section>
          )}

          {/* 쿠팡 배너 — 「조리 순서」(읽어 주기 버튼 줄) 바로 위, 낮게(50px). 처음엔 시트 맨 끝에 뒀는데
              거기까지 내려 보는 사람이 드물어 보인다는 판단으로 옮겼다(2026-09-22). */}
          <CoupangDynamicBanner height={50} style={{ marginTop: 0, marginBottom: 18 }} />

          {/* ── 조리 순서 ────────────────────────────────────── */}
          {steps.length > 0 ? (
            <section>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            gap: 10, marginBottom: 10 }}>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: '#1A1A1E', margin: 0 }}>
                  조리 순서
                </h3>
                {speakable && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {/* 배속. 눌러야 눈금이 펼쳐진다 — 다섯 개를 늘 펴 두면
                        「읽어 주기」보다 배속이 더 넓은 자리를 차지한다. */}
                    <button
                      type="button"
                      onClick={() => setSpeedOpen(v => !v)}
                      aria-expanded={speedOpen}
                      aria-label={`읽는 속도 ${speed}배. 눌러서 바꾸기`}
                      style={{
                        minHeight: 34, padding: '9px 11px', borderRadius: 9999,
                        border: `1px solid ${speedOpen ? '#1A1A1E' : 'var(--line-300)'}`,
                        background: 'var(--surface)', color: 'var(--ink-900)',
                        fontSize: 13, fontWeight: 700, cursor: 'pointer',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {speed}×
                    </button>
                    <button
                      type="button"
                      onClick={() => (speaking ? stopSpeaking() : speakFrom(0))}
                      style={{
                        minHeight: 34, padding: '9px 14px', borderRadius: 9999, border: 'none',
                        background: speaking ? 'var(--danger)' : 'var(--action)',
                        color: '#FFFFFF',
                        fontSize: 13, fontWeight: 700, cursor: 'pointer',
                        display: 'inline-flex', alignItems: 'center', gap: 6,
                      }}
                    >
                      {speaking ? '■ 멈추기' : '▶ 읽어 주기'}
                    </button>
                  </div>
                )}
              </div>

              {speakable && speedOpen && (
                <div
                  role="group"
                  aria-label="읽는 속도"
                  /*
                   * **눈금 하나로 이어 붙인다.**
                   *
                   * 처음에는 알약 다섯 개를 나란히 뒀다. 그런데 이 화면에는 이미
                   * 알약이 많다 — 재료 칩, 읽어 주기 버튼, 배속 버튼. 거기에
                   * 똑같이 생긴 것을 다섯 개 더 얹으니 **어느 것이 무리인지**
                   * 눈에 안 들어왔다.
                   *
                   * 하나로 이어 붙이면 "이 다섯은 한 벌이고 그중 하나를 고른다" 가
                   * 모양만으로 읽힌다. 칸마다 아래에 둔 막대는 왼쪽에서
                   * 오른쪽으로 길어진다 — 숫자를 읽기 전에 **어느 쪽이 빠른지**
                   * 부터 보인다.
                   */
                  style={{
                    display: 'flex',
                    width: 'fit-content',
                    maxWidth: '100%',
                    marginLeft: 'auto',
                    marginBottom: 10,
                    border: '1px solid var(--line-300)',
                    borderRadius: 10,
                    overflow: 'hidden',
                    background: 'var(--surface)',
                  }}
                >
                  {SPEEDS.map((v, i) => {
                    const on = v === speed;
                    return (
                      <button
                        key={v}
                        type="button"
                        aria-pressed={on}
                        onClick={() => pickSpeed(v)}
                        style={{
                          minWidth: 56, minHeight: 42, padding: '13px 8px',
                          border: 'none',
                          borderLeft: i === 0 ? 'none' : '1px solid var(--line-200)',
                          background: on ? '#1A1A1E' : 'transparent',
                          color: on ? '#FFFFFF' : 'var(--ink-700)',
                          fontSize: 12.5, fontWeight: on ? 700 : 500, cursor: 'pointer',
                          fontVariantNumeric: 'tabular-nums',
                          display: 'flex', flexDirection: 'column',
                          alignItems: 'center', justifyContent: 'center', gap: 4,
                        }}
                      >
                        <span>{v}×</span>
                        {/* 빠를수록 길어지는 막대. 고른 칸에서는 재생 버튼과 같은
                            노랑이라 "지금 이 속도" 가 멀리서도 보인다. */}
                        <span
                          aria-hidden
                          style={{
                            display: 'block',
                            width: 8 + i * 5,
                            height: 3,
                            borderRadius: 2,
                            background: on ? 'var(--ink-900)' : 'var(--ink-300)',
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
              )}

              <ol style={{ margin: 0, padding: 0, listStyle: 'none',
                           display: 'flex', flexDirection: 'column', gap: 8 }}>
                {steps.map((step, i) => (
                  <li
                    key={i}
                    onClick={() => speakFrom(i)}
                    style={{
                      display: 'flex', gap: 10, alignItems: 'flex-start',
                      padding: '10px 12px', borderRadius: 12,
                      // 읽고 있는 단계를 짚어 준다. 소리만 나오면 어디까지 왔는지
                      // 모르고, 한눈 팔면 처음부터 다시 들어야 한다.
                      background: at === i ? 'var(--line-200)' : 'var(--surface-sub)',
                      cursor: speakable ? 'pointer' : 'default',
                    }}
                  >
                    <span style={{
                      flexShrink: 0, width: 22, height: 22, borderRadius: 9999,
                      background: at === i ? 'var(--action)' : 'var(--surface)',
                      color: at === i ? '#FFFFFF' : '#1A1A1E', fontSize: 12, fontWeight: 700,
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    }}>{i + 1}</span>
                    <span style={{ fontSize: 14, lineHeight: 1.6, color: 'var(--ink-900)' }}>
                      {step}
                    </span>
                  </li>
                ))}
              </ol>

              {speakable && (
                <div style={{ fontSize: 11.5, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
                  단계를 누르면 거기서부터 읽어 줘요. 멈출 때까지 이어서 읽습니다.
                </div>
              )}
            </section>
          ) : (
            /* 본문에 만드는 과정이 없는 글(영상으로만 설명한 유튜브 등).
               없는 걸 지어내지 않고 원문으로 보낸다. */
            <section style={{
              background: 'var(--surface-sub)', borderRadius: 12, padding: '16px 14px',
              fontSize: 13.5, color: 'var(--ink-700)', lineHeight: 1.7,
            }}>
              이 레시피는 <b>본문에 만드는 과정이 안 적혀 있어요.</b>
              <br />
              {data.platform && data.platform.includes('youtube')
                ? '영상에서 설명해요. 아래 버튼으로 보세요.'
                : '아래 버튼으로 원문에서 보세요.'}
            </section>
          )}

          {/* ── 언제 해먹을까 ────────────────────────────────── */}
          {/* 요리를 정하는 순간은 식단 화면이 아니라 **레시피를 보고 있을 때**다.
              여기 없으면 "이건 금요일에" 라는 생각이 그냥 사라진다. */}
          {!!recipeId && (
            <PlanThisDay
              recipeId={recipeId}
              title={data.title || fallbackTitle || '레시피'}
              link={data.link || fallbackLink}
              thumbnail={(data as any).thumbnail}
            />
          )}

          {/* ── 원문 ─────────────────────────────────────────── */}
          {(data.link || fallbackLink) && (
            <a
              href={data.link || fallbackLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={stopSpeaking}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                minHeight: 46, padding: '12px 16px', boxSizing: 'border-box',
                borderRadius: 12, border: '1px solid var(--line-200)',
                background: 'var(--surface)', color: 'var(--ink-900)',
                fontSize: 14, fontWeight: 700, textDecoration: 'none',
              }}
            >
              원문에서 자세히 보기 ↗
            </a>
          )}

          <div style={{ fontSize: 11, color: 'var(--ink-500)', lineHeight: 1.6, textAlign: 'center' }}>
            원문을 요약한 거예요. 사진과 자세한 설명은 원문에.
            {/* 작성자 이름이 비어 있으면(크롤러가 못 뽑은 경우) 예전엔 이 줄
                자체가 조용히 사라졌다 — 화면은 멀쩡해 보이지만 출처 표시가
                빠진 채였다. 최소한 어느 플랫폼 글인지는 남기도록, 작성자가
                없으면 플랫폼 이름으로 대신한다(2026-09-16, 저작권 표시 점검). */}
            {(data.author || platformLabel(data.platform)) && (
              <><br />출처 · {data.author || platformLabel(data.platform)}</>
            )}
          </div>
          {/* 우하단에 떠 있는 쿡 코치 버튼이 마지막 줄을 가리지 않게 비워 둔다. */}
          <div aria-hidden style={{ height: 56 }} />
        </div>
      )}
    </Sheet>
    {/* 요리 한 건 전용 도우미 「쿡 코치」(2026-11-06) — 우하단 떠 있는 버튼 → 대화 카드. 재료·순서가 뜬 레시피에만 두고,
        레시피 창을 닫으면 사라져 대화도 지워진다. */}
    {isOpen && data && recipeId != null && steps.length > 0 && <CookCoach recipeId={recipeId} anchor={sheetRef} steps={steps} onHasChat={has => { coachHasChatRef.current = has; }}
      recipe={{ title: data?.title || fallbackTitle || '레시피', thumbnail: thumbUrl, ingredientCount: names.length || detail.length }} />}
    {/* 쿡 코치 대화가 있는데 레시피 창을 닫으려 할 때 — 대화는 메모리에만 있어 닫으면 사라진다. 돌아갈 길(주 버튼)을 먼저 둔다.
        「레시피를 완료하셨나요?」는 이 확인에서 「그래도 닫기」를 누른 **뒤에** 이어서 뜬다(팝업이 겹치지 않는다). */}
    {leaveAsk && (
      <Dialog
        open
        nested
        onClose={() => setLeaveAsk(false)}
        title="닫으면 쿡 코치 대화가 지워져요"
        width={300}
        showClose={false}
        actions={[
          { label: '닫기', variant: 'outline', onClick: () => { setLeaveAsk(false); coachHasChatRef.current = false; closeNow(); } },
          { label: '닫지 않기', onClick: () => setLeaveAsk(false) },
        ]}
      />
    )}
    {/* 토스트는 시트 **밖**에 둔다 — 시트 안에 있으면 닫힌 뒤 확인창에서
        「완료했어요」를 눌렀을 때 결과 안내가 안 보인다. */}
    {toast && <Toast message={toast} />}
    {planAsk && (
      <Dialog
        open
        onClose={() => setPlanAsk(null)}
        title="언제 해먹을까요?"
        width={360}
        showClose={false}
        ownFooter
      >
        <div>
          {planAsk.title && (
            <div style={{ fontSize: 13, color: 'var(--ink-700)', lineHeight: 1.5, marginBottom: 10, wordBreak: 'keep-all' }}>
              {planAsk.title}
            </div>
          )}
          <PlanThisDay
            recipeId={planAsk.id}
            title={planAsk.title || '레시피'}
            link={planAsk.link}
            thumbnail={planAsk.thumbnail}
            popup
            onDone={(msg) => { setPlanAsk(null); if (msg) setToast(msg); }}
          />
        </div>
      </Dialog>
    )}
    {doneNudge && (
      <Dialog
        open
        onClose={() => setDoneNudge(null)}
        title="레시피를 완료하셨나요?"
        width={320}
        actions={[
          { label: '아니요', variant: 'outline', onClick: () => setDoneNudge(null) },
          { label: '완료했어요', onClick: completeFromNudge },
        ]}
      >
        <span style={{ wordBreak: 'keep-all' }}>
          {doneNudge.title && <><b>{doneNudge.title}</b><br /></>}
          {/* 문장 단위로 끊는다 — 한 문장으로 두면 폭에 따라 "요리 / 캘린더에"
              처럼 한 낱말이 갈라졌다. */}
          조리 순서를 한참 보셨어요.<br />
          완료하면 마이캘린더에 기록돼요.
        </span>
      </Dialog>
    )}
    {confirmingRemove && (
      // 시트(z-modal) 위에 뜨는 확인창이라 nested.
      <Dialog
        open
        nested
        onClose={() => setConfirmingRemove(null)}
        title={
          confirmingRemove === 'done' ? '레시피 완료를 취소하시겠어요?'
          : confirmingRemove === 'write' ? '레시피 기록을 취소하시겠어요?'
          : '레시피 즐겨찾기를 취소하시겠어요?'
        }
        width={320}
        actions={[
          { label: '아니요', onClick: () => setConfirmingRemove(null), variant: 'outline' },
          { label: '네, 취소할게요', onClick: confirmRemove, variant: 'danger' },
        ]}
      >
        {confirmingRemove === 'done' && (
          <span style={{ wordBreak: 'keep-all' }}>마이캘린더의 완료 기록에서도 빠져요.</span>
        )}
      </Dialog>
    )}
    </>
  );
};

export default CookModeSheet;
