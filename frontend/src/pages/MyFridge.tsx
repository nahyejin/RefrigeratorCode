import * as React from 'react';
import { fetchCsvOnce } from '../utils/csvOnce';
import { mergeFridgeEdits } from '../utils/fridgeMerge';
import { track } from '../utils/track';
import SectionIcon from '../components/ui/SectionIcon';
import LoadingIndicator from '../components/LoadingIndicator';
import BottomNavBar from '../components/BottomNavBar';
import IngredientDetailModal from '../components/IngredientDetailModal';
import SortDropdown, { SortType } from '../components/SortDropdown';
import saveIcon from '../assets/saveicon.png';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import DefaultIngredientsDialog from '../components/DefaultIngredientsDialog';
import { GUEST_SAVE_LIMIT, isSeedIngredientId, openLoginGate } from '../utils/loginGate';
import { FRIDGE_CHANGED_EVENT } from '../utils/fridgeTool';
import GuideOverlay from '../components/GuideOverlay';
import CoupangDynamicBanner from '../components/CoupangDynamicBanner';
import CameraCaptureSheet, { type CaptureMode } from '../components/CameraCaptureSheet';
import IngredientRecognitionSheet, { type RecognizedIngredient, type UnmatchedIngredient, type ConfirmedIngredient } from '../components/IngredientRecognitionSheet';
import Dialog from '../components/ui/Dialog';
import KebabMenu from '../components/ui/KebabMenu';
import { shrinkImageForUpload } from '../utils/imageUtils';
import { applyUsage, spendOptimistically, usageHeaders } from '../utils/usage';
import { useUsage } from '../components/UsageMeter';
import { loadIngredientCategoryMap, estimateExpiry, type CategoryMap } from '../utils/shelfLife';
import { splitExpiring } from '../utils/expiry';
import ExpiryBand from '../components/ExpiryBand';
import FallingPriceRow from '../components/FallingPriceRow';
import IngredientArt from '../components/IngredientArt';
import { CameraIcon } from '../components/ui/Icons';
import FridgeHistorySheet from '../components/FridgeHistorySheet';
import { splitIntoGroups } from '../utils/fridgeGroups';
import { STALE_AFTER_DAYS } from '../utils/expiry';
import {
  isUsageGuideDueThisVisit,
  markUsageGuideFinished,
  usageGuideTotalSteps,
  markUsageGuideOpened,
  deferUsageGuideToNextVisit,
  ONBOARDING_KEYS,
} from '../utils/onboardingPrompts';

// =====================
// 상수
// =====================

/**
 * 보관함 이름 옆의 `재료수 N개` + (있으면) `임박 N개`.
 *
 * 처음에는 숫자만(`12`) 적고 임박은 빨간 동그라미(`2`)로 뒀다. 폭이 모자라서
 * 그랬는데, **무엇을 세는 숫자인지 알 수 없다**는 지적을 받았다(2026-10-08).
 * 숫자는 이름이 붙어야 숫자다 — 폭은 정렬 드롭다운 문구를 줄여서 벌었다.
 *
 * 임박은 색만으로 말하지 않는다. 빨간색은 "뭔가 급하다" 까지만 전하고 그게
 * 개수인지 등급인지는 말해 주지 않는다. 글자로 `임박 2개` 라고 적는다.
 */
const BoxStat: React.FC<{ count: number; expiring: number }> = ({ count, expiring }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, marginLeft: 5 }}>
    <span aria-label={`재료 ${count}개`} style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-400)', whiteSpace: 'nowrap' }}>
      {count}
    </span>
    {expiring > 0 && (
      <span
        style={{
          height: 18, padding: '0 6px', boxSizing: 'border-box',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          borderRadius: 9999, background: '#D14343', color: '#FFFFFF',
          fontSize: 11, fontWeight: 700, lineHeight: 1, whiteSpace: 'nowrap',
        }}
      >
        임박 {expiring}개
      </span>
    )}
  </span>
);

const STORAGE_KEY = 'myfridge_ingredients';
/** 기기에 있는 목록이 어느 계정의 서버 목록과 맞춰 둔 것인지. 로그아웃·계정 전환 때 `AuthContext` 가 지운다. */
const SYNCED_USER_KEY = 'myfridge_synced_user';

// 가이드 단계 정의 (기본 - 비회원용)
const baseGuideSteps = [
  {
    targetSelector: '[data-guide-target="storage-areas"]',
    message:
      '냉동·냉장·실온 세 칸이에요.\n없는 재료는 X 를 눌러\n지울 수 있어요.',
    position: 'top' as const,
  },
  {
    // 입력창 하나가 아니라 **입력 줄 전체**를 가리킨다 — 안내 문구가 재료명 입력과
    // 사진 찍기를 함께 말하므로 카메라 버튼까지 하이라이트 안에 들어와야 한다.
    targetSelector: '[data-guide-target="ingredient-add-row"]',
    message: '이름을 적거나, 영수증·음식 사진을 찍어\n재료를 넣을 수 있어요.',
    position: 'bottom' as const,
  },
  {
    targetSelector: '[data-guide-target="settings-icon"]',
    message: '재료를 누르면 보관 칸·유통기한을\n바꿀 수 있어요.',
    position: 'left' as const,
  },
];

// (저장 버튼을 없애고 자동 저장으로 바꾸면서 관련 가이드 단계도 제거)

// =====================
// 타입 정의
// =====================

export interface Ingredient {
  id: string;
  name: string;
  expiry?: string;
  purchase?: string;
  /** 구매일 + 재료 카테고리로 짐작한 유통기한. 사용자가 직접 넣은 expiry 와 구분해서 보관한다 */
  estimatedExpiry?: string;
}

export type StorageBox = 'frozen' | 'fridge' | 'room';

// =====================
// 유틸리티 함수
// =====================

/**
 * localStorage에서 재료 데이터를 로드한다
 */
function loadIngredients() {
  try {
    // 모바일 환경에서 localStorage 접근이 실패할 수 있으므로 안전하게 처리
    if (typeof window === 'undefined' || !window.localStorage) {
      console.warn('[Storage] localStorage를 사용할 수 없습니다.');
      return {
        frozen: [],
        fridge: [],
        room: [],
      };
    }
    
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (data && data.frozen && data.fridge && data.room) {
      return data;
    }
  } catch (error) {
    console.warn('[Storage] 재료 데이터 로드 실패:', error);
  }
  
  return {
    frozen: [],
    fridge: [],
    room: [],
  };
}

/**
 * localStorage에 재료 데이터를 저장한다
 */
function saveIngredients(
  frozen: Ingredient[],
  fridge: Ingredient[],
  room: Ingredient[],
  /** 사용자가 화면에서 고친 저장일 때만 true — 재료가 늘었으면 알림 권유 신호를 보낸다(서버에서 받은 목록·기본 재료 채우기는 제외) */
  userEdit = false,
) {
  try {
    // 모바일 환경에서 localStorage 접근이 실패할 수 있으므로 안전하게 처리
    if (typeof window === 'undefined' || !window.localStorage) {
      console.warn('[Storage] localStorage를 사용할 수 없습니다.');
      return;
    }

    let before = -1;
    if (userEdit) {
      try {
        const prev = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        before = prev ? (prev.frozen?.length || 0) + (prev.fridge?.length || 0) + (prev.room?.length || 0) : 0;
      } catch { before = -1; }
    }
    const after = frozen.length + fridge.length + room.length;
    if (before >= 0 && after > before) {
      // 「재료 N개를 넣었어요 · 상하기 전에 알려 드릴까요?」 — 여러 번 넣어도 NotifHost 가 마지막에 한 번만 띄운다.
      // 이벤트 이름은 utils/localNotif 의 NOTIF_ASK_EVENT 와 같아야 한다.
      window.dispatchEvent(new CustomEvent('cookmatch:notif-ask', { detail: { kind: 'fridge', count: after - before } }));
    }

    const data = { frozen, fridge, room };
    const jsonString = JSON.stringify(data);
    
    console.log('[saveIngredients] 저장 시도:', {
      key: STORAGE_KEY,
      frozenCount: frozen.length,
      fridgeCount: fridge.length,
      roomCount: room.length,
      jsonLength: jsonString.length,
      allKeysBefore: Object.keys(localStorage)
    });
    
    localStorage.setItem(STORAGE_KEY, jsonString);
    
    // 저장 확인 - 즉시 확인
    const saved = localStorage.getItem(STORAGE_KEY);
    const allKeysAfter = Object.keys(localStorage);
    
    console.log('[saveIngredients] 저장 후 확인:', {
      saved: saved ? '있음' : '없음',
      savedLength: saved?.length || 0,
      allKeysAfter: allKeysAfter,
      hasKey: allKeysAfter.includes(STORAGE_KEY),
      keyValue: saved ? saved.substring(0, 100) : null
    });
    
    if (saved) {
      console.log('[saveIngredients] 저장 성공:', {
        frozenCount: frozen.length,
        fridgeCount: fridge.length,
        roomCount: room.length,
        savedLength: saved.length
      });
      
      // 같은 탭에서 변경을 알리기 위해 CustomEvent 발생
      window.dispatchEvent(new CustomEvent('localStorageChange', {
        detail: { key: STORAGE_KEY }
      }));
    } else {
      console.error('[saveIngredients] 저장 실패: localStorage.getItem이 null 반환');
      console.error('[saveIngredients] localStorage 상태:', {
        allKeys: Object.keys(localStorage),
        length: localStorage.length,
        quotaExceeded: false // 직접 확인 불가능하지만 로그에 표시
      });
    }
  } catch (error) {
    console.error('[Storage] 재료 데이터 저장 실패:', error);
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      console.error('[Storage] localStorage 용량 초과!');
    }
  }
}

/**
 * 재료를 정렬 기준에 따라 정렬한다
 */
function sortIngredients(arr: Ingredient[], sort: SortType): Ingredient[] {
  if (!arr) return [];
  
  // 짐작한 기한도 D-표기로 보이므로 정렬에서 빼면 안 된다.
  // 빼 두면 `약 D-2` 재료가 `D-30` 재료보다 아래로 밀려 임박 재료를 놓친다.
  const effectiveExpiry = (i: Ingredient) => i.expiry || i.estimatedExpiry;

  if (sort === 'expiry') {
    const withExpiry = arr.filter(i => effectiveExpiry(i));
    const withoutExpiry = arr.filter(i => !effectiveExpiry(i));
    // 유통기한 있는 것들을 날짜순으로 정렬 (임박한 것부터)
    withExpiry.sort((a, b) => (effectiveExpiry(a)! > effectiveExpiry(b)! ? 1 : -1));
    // 유통기한 없는 것들은 원래 순서 유지 (재료 추가한 순)
    // 배열의 원래 인덱스를 유지하기 위해 필터링 전 인덱스를 저장
    const originalIndices = new Map<Ingredient, number>();
    arr.forEach((item, index) => {
      originalIndices.set(item, index);
    });
    // 원래 순서대로 정렬
    withoutExpiry.sort((a, b) => {
      const indexA = originalIndices.get(a) ?? 0;
      const indexB = originalIndices.get(b) ?? 0;
      return indexA - indexB;
    });
    return [...withExpiry, ...withoutExpiry];
  } else if (sort === 'purchase') {
    const withPurchase = arr.filter(i => i.purchase);
    const withoutPurchase = arr.filter(i => !i.purchase);
    withPurchase.sort((a, b) => (a.purchase! > b.purchase! ? 1 : -1));
    // 구매일 없는 재료 중 유통기한 있는 것, 없는 것 분리
    const withExpiry = withoutPurchase.filter(i => effectiveExpiry(i));
    const noDate = withoutPurchase.filter(i => !effectiveExpiry(i));
    withExpiry.sort((a, b) => (effectiveExpiry(a)! > effectiveExpiry(b)! ? 1 : -1));
    noDate.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return [...withPurchase, ...withExpiry, ...noDate];
  } else {
    // 가나다순
    return [...arr].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }
}

// =====================
// Toast 컴포넌트
// =====================

// =====================
// IngredientPill 컴포넌트
// =====================

interface IngredientPillProps {
  category?: { mid?: string; sub?: string } | null;
  item: Ingredient;
  onRemove: (id: string) => void;
  onSettingsClick: (item: Ingredient) => void;
  isFirstInFridge?: boolean;
}

/**
 * 유통기한까지 남은 일수를 D-표기로. 날짜가 없으면 null.
 *
 * 사용자가 직접 넣은 유통기한(expiry)이 항상 우선이고,
 * 없을 때만 구매일로 짐작한 값(estimatedExpiry)을 쓴다.
 * 짐작한 값은 `약 D-5` 처럼 표시해서 단정하지 않는다 —
 * 추정을 확정처럼 보여주면 멀쩡한 재료를 버리게 된다.
 */
function getDdayLabel(item: Ingredient): { text: string; urgent: boolean; estimated: boolean; stale: boolean } | null {
  const estimated = !item.expiry && !!item.estimatedExpiry;
  const raw = item.expiry || item.estimatedExpiry;
  if (!raw) return null;
  const d = new Date(String(raw).replace(/\./g, '-'));
  if (isNaN(d.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  const days = Math.round((d.getTime() - today.getTime()) / 86400000);
  const prefix = estimated ? '약 ' : '';
  // 14일 넘게 지난 건 "그냥 지난" 것과 같은 빨강으로 묶으면 눈에 안 띈다
  // — 배지 색도 차등을 둬 달라는 지적(2026-09-16). `STALE_AFTER_DAYS` 는
  // 마이캘린더 알림이 "너무 오래 지나 안 보여주는" 기준과 같은 값을 쓴다.
  const stale = days < -STALE_AFTER_DAYS;
  if (days < 0) return { text: estimated ? '약 지남' : '지남', urgent: true, estimated, stale };
  if (days === 0) return { text: `${prefix}D-day`, urgent: true, estimated, stale: false };
  return { text: `${prefix}D-${days}`, urgent: days <= 3, estimated, stale: false };
}

/**
 * 칸의 [모두 삭제] — `⋯` 메뉴 뒤로(2026-11-06). 거의 안 누르는 위험한 동작인데 정렬 드롭다운 바로 옆에 휴지통이
 * 놓여 있어 잘못 누르기 쉬웠다. 누르면 바로 지우지 않고 확인 팝업이 뜬다(handleRemoveAll).
 * 재료 배지 하나를 지우는 `x` 는 한 번에 지워지는 게 이 화면의 핵심이라 그대로 둔다.
 */
const REMOVE_ALL_LABEL: Record<StorageBox, string> = { frozen: '냉동', fridge: '냉장', room: '실온' };
const RemoveAllButton: React.FC<{ box: StorageBox; onClick: () => void }> = ({ box, onClick }) => (
  <KebabMenu
    ariaLabel={`${REMOVE_ALL_LABEL[box]}보관 더보기`}
    items={[{ label: '모두 삭제', onClick, danger: true }]}
  />
);

/**
 * 재료 한 칸 — **큰 그림 + 아래 이름**(2026-12-30 「지금 보기가 너무 답답하다, 이미지를 우선으로」). 글자를 읽지 않고 그림으로 훑는다.
 * 남은 날은 날짜가 있는 재료만 그림 왼쪽 아래에 얹는다. 그림을 누르면 설정, 오른쪽 위 × 는 바로 삭제(이 화면의 핵심이라 그대로 둔다).
 */
const IngredientPill: React.FC<IngredientPillProps> = ({ item, category, onRemove, onSettingsClick, isFirstInFridge = false }) => {
  const dday = getDdayLabel(item);
  // 짐작한 기한은 급해도 빨강 대신 주황 — 확정된 사실처럼 읽히지 않게.
  const ddayStyle: React.CSSProperties = !dday?.urgent
    ? { background: '#ECECF0', color: 'var(--ink-700)' }
    : dday.estimated && !dday.stale ? { background: '#9A5B00', color: '#FFFFFF' } : { background: '#D14343', color: '#FFFFFF' };
  return (
    <div data-pill="" style={{ position: 'relative', minWidth: 0 }} {...(isFirstInFridge ? { 'data-guide-target': 'settings-icon' } : {})}>
      <button
        type="button"
        onClick={() => onSettingsClick(item)}
        aria-label={`${item.name}${dday ? `, 유통기한 ${dday.text}` : ''} — 보관 칸·날짜 바꾸기`}
        style={{ display: 'block', width: '100%', padding: 0, border: 0, background: 'none', fontFamily: 'inherit', cursor: 'pointer' }}
      >
        <span style={{ position: 'relative', display: 'block', width: PILL_ART, margin: '0 auto' }}>
          <IngredientArt name={item.name} category={category} size={PILL_ART} fill={0.72} />
          {dday && (
            <span style={{ position: 'absolute', left: '50%', bottom: -4, transform: 'translateX(-50%)', boxShadow: '0 0 0 1.5px #FFFFFF', padding: '2px 5px', borderRadius: 6, fontSize: 10.5, fontWeight: 700, lineHeight: 1.2, whiteSpace: 'nowrap', ...ddayStyle }}>{dday.text}</span>
          )}
        </span>
        <span style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', marginTop: 7, fontSize: 13, fontWeight: 600, lineHeight: 1.3, textAlign: 'center', color: 'var(--ink-900)', wordBreak: 'keep-all', overflowWrap: 'anywhere' }}>{item.name}</span>
      </button>
      {/* 그림 모서리에 걸친다 — 보이는 원은 18px, 눌리는 곳은 32px(그림을 덜 덮어 설정을 누르려다 지우지 않게 바깥으로 뺐다) */}
      <button
        type="button"
        aria-label={`${item.name} 삭제`}
        onClick={() => onRemove(item.id)}
        style={{ position: 'absolute', top: -12, left: `calc(50% + ${PILL_ART / 2 - 18}px)`, width: 32, height: 32, padding: 0, border: 0, background: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      >
        <span aria-hidden style={{ width: 18, height: 18, borderRadius: 9, background: '#FFFFFF', border: '1px solid var(--line-200)', boxSizing: 'border-box', color: 'var(--ink-500)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width={8} height={8} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M2 2l8 8M10 2l-8 8" /></svg>
        </span>
      </button>
    </div>
  );
};

/** 폰에서는 한 줄에 네 개(아주 좁은 폰은 세 개), 넓은 화면에서는 폭에 맞춰 더. */
const PILL_GRID: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(60px, 1fr))', columnGap: 8, rowGap: 16, paddingTop: 6 };
/** 재료 그림 크기 — 칸 너비를 꽉 채우니(69px) 「너무 크다」(2026-12-30). */
const PILL_ART = 52;

/**
 * 보관함 한 칸 — **무채색 옅은 면**(2026-10-10). 처음엔 칸마다 하늘·민트·크림을 깔았는데 파랑·초록·노랑이
 * 촌스럽다는 지적이라 세 칸 모두 같은 옅은 회색으로 통일. 선·띠 없이 면 하나로 칸을 가르고, 칩·버튼은 흰 바탕이라 또렷하다.
 */
// 2026-11-06 바탕 규칙(모음 화면 = 옅은 회색 바탕 + 흰 카드): 페이지 바탕이 회색이 되면서 보관함 면은 흰색 + 옅은 테두리.
const SECTION_BG = '#FFFFFF';
const SECTION_TINT: Record<StorageBox, string> = {
  frozen: SECTION_BG,
  fridge: SECTION_BG,
  room: SECTION_BG,
};
const sectionStyle = (kind: StorageBox): React.CSSProperties => ({
  padding: '14px 14px 10px',
  marginBottom: 12,
  borderRadius: 18,
  background: SECTION_TINT[kind],
  border: '1px solid var(--line-200)',
});

interface ScrollablePillSectionProps {
  watchKey: number;
  children: React.ReactNode;
  /** 접었을 때 높이(px). 기본 260 */
  collapsedMax?: number;
  /** 위쪽 「모두 펼치기 / 모두 접기」 — n 이 바뀔 때마다 open 으로 맞춘다(그 뒤 칸마다 따로 눌러도 된다) */
  expandSignal?: { open: boolean; n: number };
  /** 이 칸이 접을 만큼 넘치는지 — 「모두 펼치기」 버튼을 보일지 정하는 데 쓴다 */
  onOverflowChange?: (overflowing: boolean) => void;
}

const ScrollablePillSection: React.FC<ScrollablePillSectionProps> = ({
  watchKey, children, collapsedMax, expandSignal, onOverflowChange,
}) => {
  /**
   * 재료 칩 칸 — 접어 둔 높이(약 네 줄째가 간신히 보이는 정도) 안에 다 들어가면 그대로 보여 주고,
   * 넘치면 아래를 흐리게 하고 `전체 보기` 를 둔다. 접힌 채로 칸 안 스크롤도 된다(2026-10-17, 아래 참고).
   * 재료가 적은 칸은 내용만큼만 차지한다(예전엔 늘 146px 를 비워 뒀다).
   */
  // 묶기를 켜도 접힌 높이는 같은 140(2026-10-17 사용자: "기존 기본 높이로"). 한때 묶으면 320 으로
  // 늘렸다가, measure 가 처음 값만 기억하는 바람에 묶기를 끄면 `전체 보기` 가 사라지는 버그가 났다.
  // 2026-12-30 큰 그림 타일로 바뀌어 접힌 높이도 260(묶음 제목 둘 + 그림 두 줄).
  const COLLAPSED_MAX = collapsedMax ?? 260;
  const innerRef = React.useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [overflowing, setOverflowing] = React.useState(false);
  // 접힌 높이 아래로 밀려 처음 화면에 안 보이는 칩 수 — 버튼에 「8개 더 보기」 로 적는다.
  const [hiddenCount, setHiddenCount] = React.useState(0);

  // COLLAPSED_MAX 가 바뀌면(묶기 켜고 끔) 다시 재야 하므로 의존성에 넣는다.
  const measure = React.useCallback(() => {
    const el = innerRef.current;
    if (!el) return;
    setOverflowing(el.scrollHeight > COLLAPSED_MAX + 2);
    // 칩의 아래 끝이 접힌 높이를 넘으면 "안 보이는 칩" 으로 센다(스크롤 맨 위 기준).
    const pills = el.querySelectorAll<HTMLElement>('[data-pill]');
    let hidden = 0;
    pills.forEach(p => { if (p.offsetTop + p.offsetHeight > COLLAPSED_MAX + 2) hidden += 1; });
    setHiddenCount(hidden);
  }, [COLLAPSED_MAX]);

  React.useEffect(() => { onOverflowChange?.(overflowing); }, [overflowing, onOverflowChange]);
  React.useEffect(() => {
    if (expandSignal) setExpanded(expandSignal.open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandSignal?.n]);

  React.useLayoutEffect(() => {
    measure();
    const rafId = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measure);
    };
  }, [measure, watchKey, children]);

  const collapsed = overflowing && !expanded;

  // 접힌 채로도 **칸 안에서 스크롤**된다(2026-10-17 사용자 요청 — 10-10 에 「두 스크롤이 헷갈린다」 로
  // 없앴던 것을 되살림). 그때의 불편을 덜려고: 끝까지 내리면 아래 흐림을 걷어 "끝" 이 보이게 하고,
  // overscroll 은 기본값(끝에 닿으면 페이지가 이어서 스크롤 — 손가락이 칸에 갇히지 않는다).
  const [atBottom, setAtBottom] = React.useState(false);
  const [atTop, setAtTop] = React.useState(true);
  const onInnerScroll = () => {
    const el = innerRef.current;
    if (!el) return;
    setAtBottom(el.scrollTop + el.clientHeight >= el.scrollHeight - 4);
    setAtTop(el.scrollTop <= 2);
  };
  // 다시 접을 때는 맨 위부터
  React.useEffect(() => {
    if (collapsed && innerRef.current) {
      innerRef.current.scrollTop = 0;
      setAtBottom(false);
      setAtTop(true);
    }
  }, [collapsed]);

  // 가장자리 흐림은 **마스크**로 — 색을 덮는 게 아니라 내용 자체를 투명하게 사라지게 한다. 바탕색과
  // 맞출 필요가 없고 상자도 생기지 않는다. 아래는 더 남았을 때만, 위는 안에서 내려 봤을 때만.
  const fadeTop = collapsed && !atTop ? 14 : 0;
  const fadeBottom = collapsed && !atBottom ? 36 : 0;
  const mask = collapsed
    ? `linear-gradient(to bottom, transparent 0, #000 ${fadeTop}px, #000 calc(100% - ${fadeBottom}px), transparent 100%)`
    : undefined;

  return (
    <div>
      {/* 재료가 어디까지 있고 얼마나 남았나 — **상자로 가르지 않는다**(2026-10-17). 흰 판(색이 뒤집혀 튐) →
          한 톤 깊은 회색 판(그래도 상자라 촌스러움)을 거쳐, 장식 대신 정보로: 접힌 가장자리는 내용이 투명하게
          사라지고(마스크), 버튼이 「8개 더 보기」 처럼 남은 수를 말하고, 버튼 위에 칸 너비의 옅은 선 하나. */}
      <div
        ref={innerRef}
        className="fridge-scroll"
        onScroll={collapsed ? onInnerScroll : undefined}
        style={{
          position: 'relative', // 칩 offsetTop 기준
          maxHeight: collapsed ? COLLAPSED_MAX : 'none',
          overflowY: collapsed ? 'auto' : 'hidden',
          overflowX: 'hidden',
          WebkitOverflowScrolling: 'touch',
          maskImage: mask,
          WebkitMaskImage: mask,
        }}
      >
        {children}
      </div>
      {overflowing && (
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          aria-expanded={expanded}
          style={{
            display: 'block', width: '100%', margin: '6px 0 0', padding: '8px 0 2px',
            border: 'none', borderTop: '1px solid rgba(0,0,0,0.06)', borderRadius: 0, background: 'none', cursor: 'pointer',
            fontSize: 12.5, fontWeight: 600, color: 'var(--ink-500)',
          }}
        >
          {expanded ? '접기 ∧' : hiddenCount > 0 ? `${hiddenCount}개 더 보기 ∨` : '전체 보기 ∨'}
        </button>
      )}
    </div>
  );
};

// =====================
// 메인 컴포넌트
// =====================

const GROUP_BY_KIND_KEY = 'myfridge_group_by_kind';

const MyFridge: React.FC = () => {
  console.log('[MyFridge] 컴포넌트 렌더링 시작');
  
  // 재료 카테고리 표 (유통기한 추정용). 앱 전체가 같은 CSV 를 쓰므로 유틸에서 캐시한다
  const [categoryMap, setCategoryMap] = React.useState<CategoryMap>({});
  // 「종류별로 묶기」 — 세 칸 공통 스위치 하나. 기기에 기억한다(2026-10-17).
  // 처음 들어오면 **켜져 있다**(사용자 요청) — 끈 적이 있을 때만('0') 꺼진 채로 연다.
  const [groupByKind, setGroupByKind] = React.useState<boolean>(() => {
    try { return localStorage.getItem(GROUP_BY_KIND_KEY) !== '0'; } catch { return true; }
  });
  const toggleGroupByKind = (on: boolean) => {
    setGroupByKind(on);
    try { localStorage.setItem(GROUP_BY_KIND_KEY, on ? '1' : '0'); } catch { /* 저장 막힘 — 이번만 */ }
  };
  // 「재료 기록」 시트
  const [historyOpen, setHistoryOpen] = React.useState(false);
  // 「모두 펼치기 / 모두 접기」 — 세 칸의 `전체 보기` 를 한 번에(2026-10-17 요청).
  const [expandSignal, setExpandSignal] = React.useState<{ open: boolean; n: number }>({ open: false, n: 0 });
  const [overflowBoxes, setOverflowBoxes] = React.useState<Record<string, boolean>>({});
  const overflowSetters = React.useMemo(() => {
    const make = (box: string) => (v: boolean) =>
      setOverflowBoxes(prev => (prev[box] === v ? prev : { ...prev, [box]: v }));
    return { frozen: make('frozen'), fridge: make('fridge'), room: make('room') };
  }, []);
  const anyOverflow = Object.values(overflowBoxes).some(Boolean);
  /**
   * 다음 저장에 실어 보낼 "어디서 바꿨나"(서버의 재료 기록이 "사진으로 3개 담음" 처럼 쓴다).
   * 저장은 600ms 묶어서 나가므로 행동하는 순간 값을 두고, 보낼 때 꺼내 비운다.
   */
  const pendingSourceRef = React.useRef<string | null>(null);
  const [frozen, setFrozen] = React.useState<Ingredient[] | null>(null);
  const [fridge, setFridge] = React.useState<Ingredient[] | null>(null);
  const [room, setRoom] = React.useState<Ingredient[] | null>(null);
  const [inputValue, setInputValue] = React.useState('');
  const [ingredientDict, setIngredientDict] = React.useState<{ [key: string]: string }>({});
  const [showDropdown, setShowDropdown] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const dropdownRef = React.useRef<HTMLDivElement>(null);
  const [modalOpen, setModalOpen] = React.useState(false);
  const [modalIngredient, setModalIngredient] = React.useState<string | null>(null);
  const [modalInitialData, setModalInitialData] = React.useState<{
    storageType?: 'frozen' | 'fridge' | 'room' | null;
    date?: string | null;
    dateType?: 'expiry' | 'purchase' | null;
  } | null>(null);
  const [infoToast, setInfoToast] = React.useState<{text: string} | null>(null);
  /** 자동완성 목록을 끝까지 내렸는지 — '아래로 더 있음' 표시를 감추는 데 쓴다 */
  const [dropdownAtEnd, setDropdownAtEnd] = React.useState(false);
  const [frozenSort, setFrozenSort] = React.useState<SortType>('expiry');
  const [fridgeSort, setFridgeSort] = React.useState<SortType>('expiry');
  const [roomSort, setRoomSort] = React.useState<SortType>('expiry');
  const [loading, setLoading] = useState(true);
  const [showWelcomeModal, setShowWelcomeModal] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [guideStep, setGuideStep] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  // 자동 저장: 연속 변경을 묶기 위한 타이머와, 응답 순서 역전을 막기 위한 일련번호
  const autoSaveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSaveSeq = React.useRef(0);
  /**
   * 기본 재료 투입 여부 판단이 이 화면에서 이미 끝났는지.
   *
   * 투입 effect 는 재료 목록을 의존성으로 갖는다(로드가 끝난 뒤 판단해야 하므로).
   * 그래서 **[모두 삭제] 로 재료가 비면 effect 가 다시 돌아** 기본 재료가 되살아났다
   * — 사용자에게는 "삭제가 안 된다" 로 보였다. 한 번 판단했으면 이 화면에 있는 동안은
   * 다시 넣지 않는다.
   */
  const seedDecidedRef = React.useRef(false);
  /**
   * 서버가 알려준 "이 계정에는 기본 재료를 이미 넣어 줬다" 표시.
   *
   * 예전엔 이 사실을 브라우저 localStorage 에만 뒀다. 그래서 재료를 전부 지운 뒤
   * **앱을 지우거나 캐시를 비우면 표시가 함께 사라져** 다시 들어올 때 기본 재료가
   * 되살아났다. 계정에 딸린 사실이므로 서버(users.fridge_seeded)가 들고 있어야 한다.
   */
  const serverSeededRef = React.useRef(false);
  /**
   * 이 기기에서 재료를 건드렸고 아직 서버에 저장이 끝나지 않았는지.
   *
   * 아래 `refreshOnResume`(앱으로 돌아오면 DB에서 최신화) 때문에 필요하다.
   * `window.confirm` 이 뜨면 창이 포커스를 잃고, 확인을 누르면 다시 얻는다.
   * 그 focus 이벤트로 최신화가 돌아 **방금 지운 상태를 DB의 옛 목록으로 덮어썼다**
   * — [모두 삭제] 를 눌러도 재료가 되살아나던 원인.
   *
   * 상태(`hasChanges`)로는 못 막는다. 삭제 직후에는 아직 갱신되기 전이고,
   * 이벤트 핸들러가 붙잡고 있는 값도 옛것이기 때문이다. 그래서 편집하는 순간
   * **동기적으로** 세우는 ref 를 따로 둔다. 저장이 끝나면 내린다.
   */
  const localEditPendingRef = React.useRef(false);
  /**
   * 서버 목록을 아직 못 받아 왔는지 — 이때는 **서버에 저장하지 않는다**(2026-10-19).
   *
   * 저장은 "통째로 바꾸기" 다. 예전엔 서버 조회가 10초 안에 안 끝나면 빈 냉장고로 화면을 열고
   * 그 빈 목록을 자동 저장했고, 조회가 실패하면 이 기기에 남은 옛 목록을 서버에 올렸다.
   * 사용자가 하지도 않은 「40개 뺌」「37개 담음」 이 기록된 원인. 서버 목록을 한 번 제대로
   * 받아 오기 전까지는 화면만 보여 주고 서버는 건드리지 않는다.
   */
  const serverWriteBlockedRef = React.useRef(false);
  /** 자동 저장을 한 번에 하나씩 — 앞 저장이 끝나야 다음 저장의 base(마지막으로 본 서버 목록)가 맞다 */
  const saveChainRef = React.useRef<Promise<unknown>>(Promise.resolve());
  /** [모두삭제] 확인 팝업이 어느 칸을 대상으로 열려 있는지 */
  const [removeAllTarget, setRemoveAllTarget] = useState<StorageBox | null>(null);
  const [hasChanges, setHasChanges] = useState(false); // 변경사항 추적
  const lastSavedDataRef = React.useRef<{frozen: Ingredient[], fridge: Ingredient[], room: Ingredient[]} | null>(null);
  const { isLoggedIn, user } = useAuth();
  const navigate = useNavigate();
  const isInitialLoad = React.useRef(true); // 초기 로드 플래그
  const dbLoadAttempted = React.useRef(false); // DB 로드 시도 여부
  const dbLoadFailed = React.useRef(false); // DB 로드 실패 여부
  const dataLoadedRef = React.useRef(false); // 데이터 로드 완료 여부
  /** 지금 화면의 목록 — 서버 답이 온 순간의 값을 비동기 코드에서 읽으려고 둔다. */
  const boxesRef = React.useRef({ frozen: frozen ?? [], fridge: fridge ?? [], room: room ?? [] });
  boxesRef.current = { frozen: frozen ?? [], fridge: fridge ?? [], room: room ?? [] };
  /** 기기 목록을 먼저 보여 주고 서버 답을 기다리는 중인지. 그동안 `refreshOnResume` 이 끼어들어 방금 한 변경을 덮지 않게 한다. */
  const firstSyncRef = React.useRef(false);

  // DB에서 재료 로드 (토큰 대기 포함)
  const loadIngredientsFromDB = async (maxWaitForToken = 5000) => {
    if (!isLoggedIn || !user?.id) {
      console.log('[MyFridge] DB 로드 스킵: 로그인하지 않음', { isLoggedIn, userId: user?.id });
      return null;
    }
    
    console.log('[MyFridge] DB 로드 시작:', {
      userId: user.id,
      isLoggedIn,
      localStorageAvailable: typeof window !== 'undefined' && window.localStorage,
      sessionStorageAvailable: typeof window !== 'undefined' && window.sessionStorage
    });
    
    // 토큰이 준비될 때까지 대기 (최대 5초로 증가)
    let token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
    const startTime = Date.now();
    while (!token && (Date.now() - startTime) < maxWaitForToken) {
      await new Promise(resolve => setTimeout(resolve, 200));
      token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
    }
    
    if (!token) {
      console.error('[MyFridge] DB 로드 실패: 토큰 없음 (대기 시간 초과)', {
        waitedFor: Date.now() - startTime,
        localStorageKeys: typeof window !== 'undefined' && window.localStorage ? Object.keys(localStorage) : [],
        sessionStorageKeys: typeof window !== 'undefined' && window.sessionStorage ? Object.keys(sessionStorage) : []
      });
      return null;
    }
    
    console.log('[MyFridge] 토큰 확인 완료, API 요청 시작');
    
    try {
      const apiUrl = (import.meta.env && import.meta.env.VITE_API_BASE_URL) || 'https://refrigeratorcode-production.up.railway.app';
      const requestUrl = `${apiUrl}/api/users/${user.id}/ingredients`;
      
      console.log('[MyFridge] API 요청:', {
        url: requestUrl,
        userId: user.id,
        apiUrl: apiUrl,
        hasToken: !!token,
        tokenLength: token?.length
      });
      
      const response = await fetch(requestUrl, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });
      
      console.log('[MyFridge] API 응답:', {
        status: response.status,
        statusText: response.statusText,
        ok: response.ok,
        headers: Object.fromEntries(response.headers.entries())
      });
      
      if (response.ok) {
        const data = await response.json();
        // 백엔드는 항상 {frozen: [], fridge: [], room: []} 형식으로 반환
        const result = {
          frozen: Array.isArray(data.frozen) ? data.frozen : [],
          fridge: Array.isArray(data.fridge) ? data.fridge : [],
          room: Array.isArray(data.room) ? data.room : [],
        };
        // 이 계정에 기본 재료를 이미 넣어 줬는지 (서버 기준). 위 serverSeededRef 설명 참고.
        serverSeededRef.current = data.fridge_seeded === true;
        console.log('[MyFridge] DB에서 재료 로드 성공:', {
          frozen: result.frozen.length,
          fridge: result.fridge.length,
          room: result.room.length,
          hasData: result.frozen.length > 0 || result.fridge.length > 0 || result.room.length > 0,
          rawData: data,
          userId: user?.id,
          apiUrl: apiUrl
        });
        return result;
      } else {
        const errorText = await response.text();
        console.error('[MyFridge] DB 로드 실패: HTTP', response.status, response.statusText, {
          errorText: errorText,
          userId: user?.id,
          apiUrl: apiUrl,
          requestUrl: requestUrl,
          hasToken: !!token,
          tokenPreview: token ? `${token.substring(0, 20)}...` : 'none'
        });
        if (response.status === 401) {
          console.error('[MyFridge] 인증 실패 - 토큰이 만료되었을 수 있습니다.');
        } else if (response.status === 404) {
          console.error('[MyFridge] 사용자 또는 재료를 찾을 수 없습니다.');
        } else if (response.status >= 500) {
          console.error('[MyFridge] 서버 오류 발생');
        }
        return null;
      }
    } catch (error) {
      console.error('[MyFridge] DB에서 재료 로드 실패 (네트워크 오류):', {
        error: error,
        errorMessage: error instanceof Error ? error.message : String(error),
        errorStack: error instanceof Error ? error.stack : undefined,
        userId: user?.id,
        apiUrl: (import.meta.env && import.meta.env.VITE_API_BASE_URL) || 'https://refrigeratorcode-production.up.railway.app'
      });
      return null;
    }
  };

  /**
   * 서버가 준 목록({frozen, fridge, room})으로 화면·기기 저장·"마지막으로 본 서버 목록" 을 맞춘다.
   * 409(다른 곳에서 바뀜)와 「재료 기록」 되돌리기 뒤에 쓴다. 이것도 화면 변경이라 자동 저장이
   * 한 번 돌지만, base 가 지금 서버 목록과 같고 바뀐 것이 없어 기록은 남지 않는다.
   */
  const applyServerData = (
    raw: { frozen?: unknown; fridge?: unknown; room?: unknown } | null | undefined,
    message?: string,
  ) => {
    if (!raw) return;
    const pick = (box: string, v: unknown): Ingredient[] =>
      (Array.isArray(v) ? v : []).map((it: any, i: number) => ({
        id: String(it.id ?? `${box}-${Date.now()}-${i}`),
        name: it.name,
        ...(it.expiry ? { expiry: it.expiry } : {}),
        ...(it.purchase ? { purchase: it.purchase } : {}),
      }));
    const next = { frozen: pick('frozen', raw.frozen), fridge: pick('fridge', raw.fridge), room: pick('room', raw.room) };
    lastSavedDataRef.current = { frozen: [...next.frozen], fridge: [...next.fridge], room: [...next.room] };
    localEditPendingRef.current = false;
    serverWriteBlockedRef.current = false;
    setFrozen(next.frozen);
    setFridge(next.fridge);
    setRoom(next.room);
    saveIngredients(next.frozen, next.fridge, next.room);
    setHasChanges(false);
    if (message) {
      setInfoToast({ text: message });
      setTimeout(() => setInfoToast(null), 4000);
    }
  };

  // DB에 재료 저장 (재시도 로직 포함)
  const saveIngredientsToDB = async (
    frozen: Ingredient[], fridge: Ingredient[], room: Ingredient[], retryCount = 0, showStatus = false,
    /** 재료 기록에 남길 "어디서 바꿨나" — manual(기본) / photo / sync */
    source: string = 'manual',
    /**
     * 이 기기가 마지막으로 본 서버 목록. 보내면 서버가 지금 목록과 견줘, 그새 다른 곳에서 바뀌었으면
     * 저장하지 않고 409 를 준다(옛 목록으로 덮어쓰기 방지). 그때는 서버 목록으로 화면을 맞춘다.
     */
    base?: { frozen: Ingredient[]; fridge: Ingredient[]; room: Ingredient[] } | null,
  ): Promise<boolean> => {
    if (!isLoggedIn || !user?.id) {
      if (showStatus) {
        setSaveStatus('error');
        setTimeout(() => setSaveStatus('idle'), 3000);
      }
      return false;
    }
    
    const MAX_RETRIES = 3;
    
    if (showStatus && retryCount === 0) {
      setIsSaving(true);
      setSaveStatus('saving');
    }
    
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      if (!token) {
        console.error('[MyFridge] DB 저장 실패: 토큰 없음');
        if (showStatus) {
          setIsSaving(false);
          setSaveStatus('error');
          setTimeout(() => setSaveStatus('idle'), 3000);
        }
        return false;
      }
      
      const apiUrl = (import.meta.env && import.meta.env.VITE_API_BASE_URL) || 'https://refrigeratorcode-production.up.railway.app';
      const requestBody: Record<string, unknown> = {
        ingredients: { frozen, fridge, room },
        source,
      };
      if (base) requestBody.base = [...base.frozen, ...base.fridge, ...base.room].map(it => it.name);
      
      console.log('[MyFridge] DB 저장 요청 시작:', {
        url: `${apiUrl}/api/users/${user.id}/ingredients`,
        userId: user.id,
        frozenCount: frozen.length,
        fridgeCount: fridge.length,
        roomCount: room.length,
        hasToken: !!token
      });
      
      const response = await fetch(`${apiUrl}/api/users/${user.id}/ingredients`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(requestBody),
      });
      
      console.log('[MyFridge] DB 저장 응답:', {
        status: response.status,
        statusText: response.statusText,
        ok: response.ok
      });
      
      if (response.status === 409) {
        // 다른 기기·탭에서 그새 바뀌었다 — 덮어쓰지 않고 서버 목록으로 맞춘다. 재시도하지 않는다.
        const body = await response.json().catch(() => null);
        applyServerData(body?.current, '다른 곳에서 냉장고가 바뀌어 최신으로 불러왔어요. 방금 바꾼 것은 다시 해 주세요.');
        if (showStatus) {
          setIsSaving(false);
          setSaveStatus('idle');
        }
        return false;
      }

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[MyFridge] DB 저장 실패 응답:', {
          status: response.status,
          statusText: response.statusText,
          errorText: errorText
        });
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      
      const responseData = await response.json().catch(() => null);
      console.log('[MyFridge] DB에 재료 저장 성공:', {
        frozen: frozen.length,
        fridge: fridge.length,
        room: room.length,
        responseData: responseData
      });
      
      if (showStatus) {
        setIsSaving(false);
        setSaveStatus('success');
        // 저장 완료 후 1초 후 idle로 변경 (비활성화 상태 유지)
        setTimeout(() => {
          setSaveStatus('idle');
        }, 1000);
      }
      return true;
    } catch (error) {
      console.error('[MyFridge] DB에 재료 저장 실패:', error);
      
      // 재시도 로직
      if (retryCount < MAX_RETRIES) {
        const delay = Math.pow(2, retryCount) * 1000; // 지수 백오프: 1초, 2초, 4초
        console.log(`[MyFridge] ${delay}ms 후 재시도 (${retryCount + 1}/${MAX_RETRIES})`);
        await new Promise(resolve => setTimeout(resolve, delay));
        return saveIngredientsToDB(frozen, fridge, room, retryCount + 1, showStatus, source, base);
      }
      
      console.error('[MyFridge] DB 저장 최종 실패: 모든 재시도 소진');
      if (showStatus) {
        setIsSaving(false);
        setSaveStatus('error');
        setTimeout(() => setSaveStatus('idle'), 3000);
      }
      return false;
    }
  };

  // 저장 버튼 클릭 핸들러
  const handleSaveClick = async () => {
    console.log('[MyFridge] 저장 버튼 클릭:', {
      isLoggedIn,
      userId: user?.id,
      frozen: frozen?.length,
      fridge: fridge?.length,
      room: room?.length,
      hasChanges
    });
    
    if (!isLoggedIn || !user?.id) {
      alert('로그인이 필요합니다.');
      return;
    }
    
    if (frozen === null || fridge === null || room === null) {
      console.error('[MyFridge] 저장 실패: 재료 데이터가 null');
      return;
    }
    
    // 저장 중 토스트 표시
    setInfoToast({ text: '재료 저장중...' });
    
    const success = await saveIngredientsToDB(frozen, fridge, room, 0, true);
    console.log('[MyFridge] 저장 결과:', success);
    
    if (success) {
      // 저장 성공 시 마지막 저장된 데이터 업데이트
      lastSavedDataRef.current = {
        frozen: [...frozen],
        fridge: [...fridge],
        room: [...room]
      };
      setHasChanges(false);
      
      // 저장 완료 표시
      setInfoToast({ text: '재료 저장완료' });
      setTimeout(() => setInfoToast(null), 3000);
      
      // 저장 후 DB에서 다시 로드하여 확인
      setTimeout(async () => {
        const verifyData = await loadIngredientsFromDB();
        if (verifyData) {
          console.log('[MyFridge] 저장 후 검증 - DB에서 로드한 데이터:', {
            frozen: verifyData.frozen.length,
            fridge: verifyData.fridge.length,
            room: verifyData.room.length
          });
        } else {
          console.warn('[MyFridge] 저장 후 검증 실패 - DB에서 데이터를 로드할 수 없음');
        }
      }, 1000);
    } else {
      setInfoToast({ text: '저장 실패' });
      setTimeout(() => setInfoToast(null), 3000);
      alert('저장에 실패했습니다. 브라우저 콘솔을 확인해주세요.');
    }
  };

  // 변경사항 감지
  React.useEffect(() => {
    if (isInitialLoad.current || frozen === null || fridge === null || room === null) {
      return;
    }

    // 마지막 저장된 데이터와 비교
    if (lastSavedDataRef.current === null) {
      // 아직 저장된 적이 없으면 변경사항 있음으로 표시
      setHasChanges(true);
      return;
    }

    // 데이터 비교 함수
    const compareIngredients = (a: Ingredient[], b: Ingredient[]): boolean => {
      if (a.length !== b.length) return false;
      const sortedA = [...a].sort((x, y) => x.id.localeCompare(y.id));
      const sortedB = [...b].sort((x, y) => x.id.localeCompare(y.id));
      return sortedA.every((ing, idx) => {
        const other = sortedB[idx];
        return ing.id === other.id && 
               ing.name === other.name && 
               ing.expiry === other.expiry && 
               ing.purchase === other.purchase;
      });
    };

    const hasChanged = 
      !compareIngredients(frozen, lastSavedDataRef.current.frozen) ||
      !compareIngredients(fridge, lastSavedDataRef.current.fridge) ||
      !compareIngredients(room, lastSavedDataRef.current.room);

    setHasChanges(hasChanged);
  }, [frozen, fridge, room]);

  // 로그인 후 가이드 표시 로직
  React.useEffect(() => {
    // 로그인 상태가 변경되고, 로그인 후 가이드를 표시해야 하는 플래그가 있으면 가이드 표시
    if (isLoggedIn && user?.id) {
      const showGuideAfterLogin = localStorage.getItem('show_guide_after_login');
      const guideShown = localStorage.getItem('myfridge_guide_shown');
      
      if (showGuideAfterLogin === 'true' && !guideShown) {
        // 플래그 제거
        localStorage.removeItem('show_guide_after_login');
        
        // 약간의 지연 후 가이드 표시 (페이지 렌더링 완료 후)
        setTimeout(() => {
          markUsageGuideOpened();
          setShowGuide(true);
          setGuideStep(0);
        }, 500);
      }
    }
  }, [isLoggedIn, user?.id]);

  React.useEffect(() => {
    if (loading || showWelcomeModal || showGuide) return;
    if (!isUsageGuideDueThisVisit()) return;
    if (sessionStorage.getItem(ONBOARDING_KEYS.usageGuideStartedThisVisit) === 'true') return;

    const urlParams = new URLSearchParams(window.location.search);
    const forceShowWelcome = urlParams.get('showWelcome') === 'true';
    const welcomeModalShown = localStorage.getItem('welcome_modal_shown');

    if (forceShowWelcome || !welcomeModalShown) {
      markUsageGuideOpened();
      localStorage.setItem('welcome_modal_shown', 'true');
      const timer = setTimeout(() => setShowWelcomeModal(true), 500);
      return () => clearTimeout(timer);
    }

    const timer = setTimeout(() => {
      markUsageGuideOpened();
      setShowGuide(true);
      setGuideStep(0);
    }, 500);

    return () => clearTimeout(timer);
  }, [loading, showWelcomeModal, showGuide]);

  // 비회원 → 회원 전환 때 기기 냉장고를 계정으로 옮기는 일은 아래 loadData 가 한다(2026-10-17).
  // 여기 따로 있던 effect 는 loadData 와 같은 순간에 돌아 서로 덮어썼다 — loadData 주석 참고.

  // 앱을 다시 열 때(포그라운드로 돌아올 때) 최신 상태로 새로고침한다.
  // 가족 등 다른 기기에서 로그인해서 그새 재료를 바꿨을 수 있는데, 지금은
  // 실시간 동기화가 아니라 "불러올 때만" 갱신되는 구조라, 최소한 "다시 열 때"는
  // 최신으로 맞춘다. 저장 중이거나 이 기기에 아직 저장 안 된 변경사항이 있으면
  // 덮어써서 손실될 수 있으니 그때는 건너뛴다.
  React.useEffect(() => {
    if (!isLoggedIn || !user?.id) return;

    const refreshOnResume = async () => {
      if (document.visibilityState !== 'visible') return;
      // 서버 목록을 아직 못 받아 온 상태면(위 serverWriteBlockedRef) 이 기기의 변경은 서버에 못 간 것이다 —
      // 서버 값이 기준이므로 그대로 받아 온다.
      if (firstSyncRef.current) return;
      const blocked = serverWriteBlockedRef.current;
      if (!blocked && (loading || isSaving || hasChanges)) return;
      // 이 기기에서 방금 건드린 게 아직 저장 전이면 DB 값으로 덮지 않는다.
      if (!blocked && localEditPendingRef.current) return;
      const dbData = await loadIngredientsFromDB();
      if (dbData) {
        serverWriteBlockedRef.current = false;
        localEditPendingRef.current = false;
        dataLoadedRef.current = true;
        isInitialLoad.current = false;
        setLoading(false);
        setFrozen(dbData.frozen);
        setFridge(dbData.fridge);
        setRoom(dbData.room);
        saveIngredients(dbData.frozen, dbData.fridge, dbData.room);
        lastSavedDataRef.current = {
          frozen: [...dbData.frozen],
          fridge: [...dbData.fridge],
          room: [...dbData.room],
        };
      }
    };

    document.addEventListener('visibilitychange', refreshOnResume);
    window.addEventListener('focus', refreshOnResume);
    return () => {
      document.removeEventListener('visibilitychange', refreshOnResume);
      window.removeEventListener('focus', refreshOnResume);
    };
  }, [isLoggedIn, user?.id, loading, isSaving, hasChanges]);

  // 쿡 AI(채팅)가 이 화면 위에서 재료를 넣거나 뺐을 때(2026-12-18). 이 화면은 자기 상태를 들고 있어서, 모르는 채로 두면 다음 자동 저장이
  // 옛 목록으로 방금 바뀐 것을 되돌린다. 로그인했으면 서버 목록을, 비회원이면 기기 목록을 다시 읽어 맞춘다.
  React.useEffect(() => {
    const onExternalChange = async () => {
      if (loading) return;
      let data: { frozen: Ingredient[]; fridge: Ingredient[]; room: Ingredient[] } | null = null;
      if (isLoggedIn && user?.id) {
        data = await loadIngredientsFromDB();
      } else {
        try {
          const raw = JSON.parse(localStorage.getItem('myfridge_ingredients') || 'null');
          if (raw) data = { frozen: raw.frozen || [], fridge: raw.fridge || [], room: raw.room || [] };
        } catch { /* 깨졌으면 그대로 둔다 */ }
      }
      if (!data) return;
      localEditPendingRef.current = false;
      setFrozen(data.frozen);
      setFridge(data.fridge);
      setRoom(data.room);
      lastSavedDataRef.current = { frozen: [...data.frozen], fridge: [...data.fridge], room: [...data.room] };
    };
    window.addEventListener(FRIDGE_CHANGED_EVENT, onExternalChange);
    return () => window.removeEventListener(FRIDGE_CHANGED_EVENT, onExternalChange);
  }, [isLoggedIn, user?.id, loading]);

  React.useEffect(() => {
    let isMounted = true; // 컴포넌트가 마운트되어 있는지 추적
    let timeoutId: NodeJS.Timeout | null = null;
    
    // 로그인 상태 변경 시 ref 초기화
    if (!isLoggedIn || !user?.id) {
      // 로그아웃 시 ref 초기화
      isInitialLoad.current = true;
      dataLoadedRef.current = false;
      dbLoadAttempted.current = false;
      dbLoadFailed.current = false;
    }
    
    const loadData = async () => {
      try {
        // 로그인한 사용자는 DB를 우선적으로 사용
        if (isLoggedIn && user?.id) {
          dbLoadAttempted.current = true; // DB 로드 시도 표시
          // **기기에 있는 목록부터 바로 보여 준다**(2026-12-30). 예전엔 서버 답이 올 때까지 빈 로딩 화면이라, 탭을 옮겨 올 때마다 기다렸다.
          // 이 계정과 맞춰 둔 목록일 때만 쓰고, 서버 답이 오기 전에는 서버에 저장하지 않는다(serverWriteBlockedRef 설명).
          let shown: { frozen: Ingredient[]; fridge: Ingredient[]; room: Ingredient[] } | null = null;
          try {
            const local = loadIngredients();
            if (localStorage.getItem(SYNCED_USER_KEY) === String(user.id)
              && local.frozen.length + local.fridge.length + local.room.length > 0) shown = local;
          } catch { /* 못 읽으면 예전처럼 서버를 기다린다 */ }
          if (shown) {
            firstSyncRef.current = true;
            serverWriteBlockedRef.current = true;
            lastSavedDataRef.current = { frozen: [...shown.frozen], fridge: [...shown.fridge], room: [...shown.room] };
            setFrozen(shown.frozen);
            setFridge(shown.fridge);
            setRoom(shown.room);
            isInitialLoad.current = false;
            setLoading(false);
          }
          // DB 로드를 최대 3번 재시도
          let dbData = null;
          let retryCount = 0;
          const MAX_RETRIES = 3;
          
          while (retryCount < MAX_RETRIES && !dbData) {
            try {
              dbData = await loadIngredientsFromDB();
              if (dbData !== null) {
                // DB 데이터를 성공적으로 로드했으면 반복 종료
                dbLoadFailed.current = false; // 성공
                break;
              }
            } catch (dbError) {
              console.error(`[MyFridge] DB 로드 시도 ${retryCount + 1}/${MAX_RETRIES} 실패:`, dbError);
            }
            
            // 재시도 전 대기
            if (retryCount < MAX_RETRIES - 1) {
              await new Promise(resolve => setTimeout(resolve, 1000 * (retryCount + 1))); // 지수 백오프
            }
            retryCount++;
          }
          firstSyncRef.current = false;
          // 기다리는 사이 사용자가 바꾼 것은 서버 목록 위에 다시 얹는다.
          const merged = shown && dbData ? mergeFridgeEdits<Ingredient>(dbData, shown, boxesRef.current) : null;
          if (!isMounted && merged?.edited && dbData) {
            // 답이 오기 전에 다른 화면으로 갔다 — 그 변경이 사라지지 않게 여기서 저장한다.
            await saveIngredientsToDB(merged.boxes.frozen, merged.boxes.fridge, merged.boxes.room, 0, false, 'manual', dbData);
          }
          
          if (isMounted) {
            if (dbData !== null) {
              try { localStorage.setItem(SYNCED_USER_KEY, String(user.id)); } catch { /* 못 남기면 다음에도 서버를 기다릴 뿐이다 */ }
            }
            // 비회원 때 담아 둔 냉장고를 계정으로 옮긴다(2026-10-17) — **여기 한 곳에서** 정한다.
            //
            // 예전엔 따로 도는 effect 가 "DB 가 비었으면 기기 냉장고를 올린다" 를 했는데, 같은 순간 이 로드가
            // 빈 DB 값으로 화면과 기기 저장(localStorage)을 덮고 → 빈 화면을 본 「기본 재료 넣기」 가 기본 28개를
            // 넣어 자동 저장 → 앞서 올린 비회원 냉장고를 덮었다. 갓 가입한 사람의 냉장고가 기본 재료로 바뀌던 원인.
            // 계정 냉장고가 비어 있고 기기에 비회원 때 재료가 있으면, 그것을 그대로 계정 냉장고로 삼는다.
            if (dbData !== null) {
              const dbEmpty = dbData.frozen.length === 0 && dbData.fridge.length === 0 && dbData.room.length === 0;
              const guest = loadIngredients();
              const guestHas = guest.frozen.length > 0 || guest.fridge.length > 0 || guest.room.length > 0;
              // `shown` 이면 기기 목록은 비회원 것이 아니라 이 계정 것이다 — 다른 기기에서 비운 냉장고를 되살리지 않는다.
              if (dbEmpty && guestHas && !shown) {
                dataLoadedRef.current = true;
                seedDecidedRef.current = true; // 기본 재료를 다시 넣지 않는다
                try { localStorage.setItem(`myfridge_seeded_${user.id}`, '1'); } catch { /* 표시 못 남겨도 진행 */ }
                setFrozen(guest.frozen);
                setFridge(guest.fridge);
                setRoom(guest.room);
                lastSavedDataRef.current = {
                  frozen: [...guest.frozen], fridge: [...guest.fridge], room: [...guest.room],
                };
                setHasChanges(false);
                isInitialLoad.current = false;
                dbLoadFailed.current = false;
                setLoading(false);
                // base: 방금 받은 (빈) 서버 목록 — 그새 다른 기기가 채웠으면 덮지 않는다
                await saveIngredientsToDB(guest.frozen, guest.fridge, guest.room, 0, false, 'sync', dbData);
                return;
              }
            }
            if (dbData !== null) {
              // DB 데이터가 있으면 (빈 배열이어도) DB 데이터 사용 (우선)
              console.log('[MyFridge] DB에서 재료 로드 성공:', {
                frozen: dbData.frozen.length,
                fridge: dbData.fridge.length,
                room: dbData.room.length
              });
              dataLoadedRef.current = true; // 데이터 로드 완료 표시
              serverWriteBlockedRef.current = false;
              const next = merged ? merged.boxes : dbData;
              setFrozen(next.frozen);
              setFridge(next.fridge);
              setRoom(next.room);
              // DB 데이터를 localStorage에도 동기화 (백업용)
              saveIngredients(next.frozen, next.fridge, next.room);
              // 마지막 저장된 데이터로 설정 (변경사항 없음)
              lastSavedDataRef.current = {
                frozen: [...dbData.frozen],
                fridge: [...dbData.fridge],
                room: [...dbData.room]
              };
              setHasChanges(false);
              isInitialLoad.current = false;
              dbLoadFailed.current = false; // 성공
              setLoading(false);
              return;
            } else {
              // DB 로드가 완전히 실패
              dbLoadFailed.current = true;
              console.warn('[MyFridge] DB 로드 실패 - localStorage 확인');
              const localData = loadIngredients();
              const hasLocalData = localData.frozen.length > 0 || localData.fridge.length > 0 || localData.room.length > 0;
              
              // 서버 목록을 못 받았다 — 이 기기의 목록은 보여 주기만 하고 **서버에는 올리지 않는다.**
              // (예전엔 여기서 기기 목록을 서버에 'sync' 로 올렸다. 기기 목록이 옛것이면 서버의 최신
              //  재료가 그 옛 목록으로 바뀌었다 — serverWriteBlockedRef 설명 참고.) 앱으로 돌아오면 다시 불러온다.
              serverWriteBlockedRef.current = true;
              setInfoToast({ text: '재료를 불러오지 못했어요. 연결되면 다시 불러올게요.' });
              setTimeout(() => setInfoToast(null), 4000);
              if (hasLocalData) {
                console.log('[MyFridge] localStorage 데이터를 DB에 동기화:', {
                  frozen: localData.frozen.length,
                  fridge: localData.fridge.length,
                  room: localData.room.length
                });
                dataLoadedRef.current = true; // 데이터 로드 완료 표시
                setFrozen(localData.frozen);
                setFridge(localData.fridge);
                setRoom(localData.room);
                lastSavedDataRef.current = {
                  frozen: [...localData.frozen],
                  fridge: [...localData.fridge],
                  room: [...localData.room]
                };
                setHasChanges(false);
                isInitialLoad.current = false;
                setLoading(false);
                return;
              } else {
                // localStorage에도 없으면 빈 상태로 유지
                // 하지만 사용자에게 알림을 표시하거나 재시도 로직 추가
                console.error('[MyFridge] DB와 localStorage 모두 비어있음 - 빈 상태로 유지', {
                  userId: user?.id,
                  isLoggedIn,
                  dbLoadAttempted: dbLoadAttempted.current,
                  dbLoadFailed: dbLoadFailed.current,
                  warning: 'DB에서 재료를 로드할 수 없습니다. 네트워크 연결을 확인해주세요.'
                });
                dataLoadedRef.current = true; // 빈 상태라도 로드 완료 표시
                setFrozen([]);
                setFridge([]);
                setRoom([]);
                isInitialLoad.current = false;
                setLoading(false);
                // 사용자에게 알림 (선택사항)
                // setInfoToast({ text: '재료를 불러올 수 없습니다. 네트워크를 확인해주세요.' });
                return;
              }
            }
          }
        } else {
          // 비로그인 사용자는 localStorage만 사용
          const loaded = loadIngredients();
          if (isMounted) {
            dataLoadedRef.current = true; // 데이터 로드 완료 표시
            setFrozen(loaded.frozen);
            setFridge(loaded.fridge);
            setRoom(loaded.room);
            isInitialLoad.current = false;
            setLoading(false);
            return;
          }
        }
        
        // DB에도 localStorage에도 없으면 빈 상태로 시작
        if (isMounted) {
          dataLoadedRef.current = true; // 빈 상태라도 로드 완료 표시
          setFrozen([]);
          setFridge([]);
          setRoom([]);
          isInitialLoad.current = false;
          setLoading(false);
        }
      } catch (error) {
        console.error('[MyFridge] 데이터 로드 중 오류 발생:', error);
        // 에러 발생 시에도 빈 상태로 시작하여 화면이 표시되도록 함
        if (isMounted) {
          setFrozen([]);
          setFridge([]);
          setRoom([]);
          isInitialLoad.current = false;
          setLoading(false);
        }
      }
    };
    
    // 타임아웃 설정: 10초 후에는 무조건 화면 표시 (단, 데이터가 이미 로드되었으면 스킵)
    timeoutId = setTimeout(() => {
      if (isMounted && !dataLoadedRef.current && (frozen === null || fridge === null || room === null || loading)) {
        console.warn('[MyFridge] 로딩 타임아웃 - 빈 상태로 강제 표시', {
          dataLoaded: dataLoadedRef.current,
          frozen: frozen,
          fridge: fridge,
          room: room,
          loading: loading
        });
        dataLoadedRef.current = true; // 타임아웃으로 인한 로드 완료 표시
        // 빈 화면은 "재료가 0개" 가 아니라 "아직 모름" 이다. 이 빈 목록이 자동 저장되면 서버 재료가
        // 전부 지워진다 — 서버 목록을 받기 전까지 저장을 막는다(serverWriteBlockedRef 설명).
        serverWriteBlockedRef.current = true;
        const local = loadIngredients();
        setFrozen(local.frozen);
        setFridge(local.fridge);
        setRoom(local.room);
        setInfoToast({ text: '재료를 불러오는 중이에요. 잠시 뒤 다시 확인해 주세요.' });
        setTimeout(() => setInfoToast(null), 4000);
        isInitialLoad.current = false;
        setLoading(false);
      } else if (isMounted && dataLoadedRef.current) {
        console.log('[MyFridge] 타임아웃 발생했지만 데이터가 이미 로드됨 - 스킵');
      }
    }, 10000); // 5초 -> 10초로 증가
    
    loadData();
    
    return () => {
      isMounted = false;
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, [isLoggedIn, user?.id]);

  React.useEffect(() => {
    console.log('[MyFridge] CSV 파일 로드 시작');
    
    // CSV 파일을 localStorage에 캐싱하여 한 번만 로드
    //
    // 키를 이 화면 전용으로 분리한다 — RecipeList.tsx·FilterModal.tsx 도
    // `ingredient_dict_cache` 라는 같은 이름을 각자 다른 모양(배열 vs 이
    // 화면의 {이름: 대표어} 객체)·다른 버전 번호로 같이 쓰고 있어서, 버전이
    // 우연히 겹치면 서로 다른 모양의 캐시를 그대로 읽어 쓰는 사고로 이어질
    // 수 있었다.
    const CSV_CACHE_KEY = 'ingredient_dict_myfridge_cache';
    const CSV_CACHE_VERSION = '1.2'; // 띄어쓰기만 다른 이름을 한 번만 담도록 바꿔서 다시 읽힌다
    // 버전만 보면 예전 값을 들고 있는 사람이 영원히 그대로다 — 사전은 매일
    // 자동으로 바뀌므로(06:30 배치) 하루 지나면 다시 받는다. `timestamp` 는
    // 전부터 저장은 하고 있었지만 실제로 확인하지는 않고 있었다.
    const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

    const loadCachedCSV = async () => {
      try {
        // 모바일 환경에서 localStorage 접근이 실패할 수 있으므로 안전하게 처리
        if (typeof window === 'undefined' || !window.localStorage) {
          console.warn('[MyFridge] localStorage를 사용할 수 없습니다. CSV 파일을 새로 로드합니다.');
          // localStorage가 없으면 바로 CSV 파일 로드
        } else {
          // 캐시 확인
          const cached = localStorage.getItem(CSV_CACHE_KEY);
          if (cached) {
          const parsedCache = JSON.parse(cached);
          const fresh = typeof parsedCache.timestamp === 'number'
            && Date.now() - parsedCache.timestamp < CACHE_TTL_MS;
          if (parsedCache.version === CSV_CACHE_VERSION && parsedCache.data && fresh) {
            console.log('[MyFridge] 캐시된 재료 사전 사용');
            initializeIngredients(parsedCache.data);
            return;
          }
        }
        }
        
        // 캐시가 없거나 버전이 다르면 새로 로드
        console.log('[MyFridge] CSV 파일 새로 로드');
        const csv = await fetchCsvOnce('/ingredient_profile_dict_with_substitutes.csv');
        console.log('[MyFridge] CSV 파일 로드 완료, 파싱 시작');
        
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
        
        const ingredients = {};
        /** 공백 뗀 이름 → 담아 둔 이름. 예전엔 이름마다 담은 것 전부를 훑어(5천 개 × 5천 개) PC 에서도 1.3초 화면이 멈췄다(2026-12-30). */
        const seen = new Map<string, string>();

        /**
         * **띄어쓰기만 다른 이름은 한 번만 담는다.**
         *
         * 검색창에 「나박 김치」와 「나박김치」가 **둘 다** 뜨던 일이 있었다.
         * 사전에 두 줄로 있어서였는데(그건 사전을 정리해서 고쳤다), 여기서
         * 이름을 **글자 그대로** 열쇠로 쓰고 있어서 언제든 다시 생길 수 있다.
         * 서버 쪽 사전 로더는 이미 공백을 지우고 찾는다(`normalize_key`) —
         * 여기도 같은 기준으로 맞춘다.
         *
         * 담아 두는 표기는 **공백 없는 쪽**을 고른다. 사용자가 「나박 김치」로
         * 쳐도 아래 검색이 같은 기준으로 찾으므로 걸린다.
         */
        const nospace = (v) => (v || '').replace(/\s+/g, '');
        const put = (name, canonical) => {
          const key = nospace(name);
          if (!key) return;
          const prev = seen.get(key);
          if (prev === undefined) {
            ingredients[name] = canonical;
            seen.set(key, name);
            return;
          }
          // 이미 있으면 공백 없는 표기를 남긴다.
          if (prev.includes(' ') && !name.includes(' ')) {
            delete ingredients[prev];
            ingredients[name] = canonical;
            seen.set(key, name);
          }
        };

        lines.slice(1).forEach(line => {
          if (!line.trim()) return; // 빈 줄 스킵
          
          const values = parseCSVLine(line);
          const keyword = values[nameIdx]?.trim();
          const synonymsStr = values[synonymsIdx]?.trim();
          const category = values[categoryIdx]?.trim();
          
          if (keyword && category === '재료') {
            // keyword를 keyword로 매핑
            put(keyword, keyword);
            
            // synonyms 파싱 (쉼표로 구분, 빈 값 제거)
            if (synonymsStr) {
              const synonyms = synonymsStr.split(',').map(s => s.trim()).filter(s => s.length > 0);
              synonyms.forEach(synonym => {
                if (synonym) {
                  put(synonym, keyword);
                }
              });
            }
          }
        });
        
        console.log('[MyFridge] CSV 파싱 완료, 재료 사전 크기:', Object.keys(ingredients).length);
        
        // 캐시에 저장 (localStorage가 사용 가능한 경우에만)
        if (typeof window !== 'undefined' && window.localStorage) {
          try {
            localStorage.setItem(CSV_CACHE_KEY, JSON.stringify({
              version: CSV_CACHE_VERSION,
              data: ingredients,
              timestamp: Date.now()
            }));
          } catch (storageError) {
            console.warn('[MyFridge] CSV 캐시 저장 실패:', storageError);
          }
        }
        
        initializeIngredients(ingredients);
      } catch (error) {
        console.error('[MyFridge] CSV 파일 로드 실패 - 빈 재료 사전으로 초기화 진행:', error);
        initializeIngredients({});
      }
    };
    
    const initializeIngredients = (ingredients: { [key: string]: string }) => {
      setIngredientDict(ingredients);
      
      // 재료 사전만 설정하고, 초기 재료 추가는 별도 useEffect에서 처리
      // (재료 데이터가 로드된 후에만 실행되도록)
    };
    
    loadCachedCSV();
  }, []); // CSV는 한 번만 로드
  
  // 초기 재료 추가는 별도 useEffect로 분리
  React.useEffect(() => {
    // 재료 사전이 로드되고, 재료가 비어있고, 로딩이 완료된 경우에만 초기 재료 추가
    // 로그인한 사용자는 DB 로드가 완전히 실패하고 localStorage에도 없을 때만 초기 재료 추가
    if (!loading && Object.keys(ingredientDict).length > 0) {
      const isEmpty = (!fridge || fridge.length === 0) && 
                      (!room || room.length === 0) && 
                      (!frozen || frozen.length === 0);
      
      // 이 계정(비회원이면 이 기기)에 기본 재료를 한 번이라도 넣은 적이 있는지.
      //
      // 왜 표시를 남기나: "재료가 비었다"만 보고 넣으면, 사용자가 일부러 전부
      // 지웠을 때 새로고침만 해도 기본 재료가 되살아난다. 한 번 넣었으면 다시는
      // 넣지 않도록 계정별로 표시를 남긴다.
      const seedKey = isLoggedIn && user?.id ? `myfridge_seeded_${user.id}` : 'myfridge_seeded_guest';
      let alreadySeeded = false;
      try {
        alreadySeeded = localStorage.getItem(seedKey) === '1';
      } catch {
        // localStorage 를 못 쓰는 환경이면 표시를 못 남긴다. 그래도 비어 있으면
        // 넣어 주는 쪽이 "처음인데 아무것도 없다" 보다 낫다.
      }

      const localStored = loadIngredients();
      const localEmpty =
        localStored.frozen.length === 0 &&
        localStored.fridge.length === 0 &&
        localStored.room.length === 0;

      // 회원은 DB 조회가 끝난 뒤에 판단한다. 예전엔 DB 로드가 **실패**했을 때만
      // 넣도록 돼 있어서, 갓 만든 계정처럼 "조회는 성공했는데 재료가 0건" 인
      // 경우가 통째로 빠졌다 — 로그인해도 냉장고가 텅 비어 있던 원인.
      // 재료가 이미 있으면 이 계정은 초기화가 끝난 것이다. 표시를 남겨 둬야
      // 나중에 사용자가 전부 지웠을 때 기본 재료가 되살아나지 않는다.
      if (!isEmpty) {
        seedDecidedRef.current = true;
        if (!alreadySeeded) {
          try {
            localStorage.setItem(seedKey, '1');
          } catch {
            // 표시를 못 남겨도 동작 자체에는 문제가 없다.
          }
        }
      }

      // 로그인 사용자는 **서버 표시가 최종 기준**이다. 기기를 바꾸거나 앱을 지워도
      // 유지돼야 하는 판단이라 localStorage 표시만으로는 부족하다.
      const seededSomewhere = alreadySeeded || (isLoggedIn && !!user?.id && serverSeededRef.current);

      const shouldAddInitialIngredients = !seedDecidedRef.current && isEmpty && !seededSomewhere && (
        !isLoggedIn || !user?.id || // 비회원
        // 회원: DB 조회를 **성공적으로** 마쳤고 로컬에도 없음. 조회가 실패·지연된 빈 화면에서 기본 재료를 넣으면
        // 그 28개가 서버의 진짜 냉장고를 덮는다(serverWriteBlockedRef 설명) — 새 기기·재설치 직후에 특히.
        (dbLoadAttempted.current && localEmpty && !dbLoadFailed.current && !serverWriteBlockedRef.current)
      );
      
      if (shouldAddInitialIngredients) {
          // 초기 재료 추가 중이므로 useEffect에서 저장하지 않도록 플래그 설정
          isInitialLoad.current = true;
          
          // 기본 재료 목록 정의
          // 실온보관: 11개
          const defaultRoomIngredients = [
            '소금', '설탕', '간장', '식용유', '참기름', '후추', '올리고당', '물엿', '식초', '라면', '알룰로스'
          ];
          // 냉장보관: 17개
          const defaultFridgeIngredients = [
            '마늘', '대파', '달걀', '된장', '고추장', '고춧가루', '밀가루', '전분', '미림', '맛술', '양파', '감자', '당근', '두부', '우유', '김치', '멸치'
          ];
          // 냉동보관: 3개
          const defaultFrozenIngredients = [
            '돼지고기', '닭고기', '만두'
          ];
          
          // 재료 이름을 keyword로 변환 (synonym -> keyword)
          // 재료 사전에 없으면 원래 이름 사용
          const convertToKeyword = (name: string): string => {
            // ingredientDict 상태 사용
            // 직접 매칭 시도
            if (ingredientDict[name]) {
              return ingredientDict[name];
            }
            // 대소문자 무시하고 찾기
            const foundKey = Object.keys(ingredientDict).find(
              key => key.toLowerCase().trim() === name.toLowerCase().trim()
            );
            if (foundKey) {
              return ingredientDict[foundKey];
            }
            // 공백 제거 후 찾기
            const foundKeyNoSpace = Object.keys(ingredientDict).find(
              key => key.replace(/\s/g, '').toLowerCase() === name.replace(/\s/g, '').toLowerCase()
            );
            if (foundKeyNoSpace) {
              return ingredientDict[foundKeyNoSpace];
            }
            // 못 찾으면 원래 이름 반환
            console.warn(`[MyFridge] 재료 사전에서 "${name}"을 찾을 수 없습니다. 원래 이름 사용.`);
            return name;
          };
          
          // 실온보관 재료 추가
          /**
           * 대표어로 바꾸고 나면 서로 다른 이름이 같아지는 것들이 있다.
           * (기본 목록의 `미림`·`맛술` 은 둘 다 대표어가 `맛술` 이라 그대로 두면
           *  냉장고에 `맛술` 이 두 개 담긴다 — 실제로 그렇게 담겨 있었다.)
           * 변환한 뒤에 한 번 걸러 준다.
           */
          const toUniqueKeywords = (names: string[]) => {
            const seen = new Set<string>();
            const out: string[] = [];
            names.forEach(name => {
              const keyword = convertToKeyword(name);
              if (keyword && !seen.has(keyword)) {
                seen.add(keyword);
                out.push(keyword);
              }
            });
            return out;
          };

          const newRoom = toUniqueKeywords(defaultRoomIngredients).map((keyword, index) => ({
            id: `room-${Date.now()}-${index}`,
            name: keyword
          }));
          
          /**
           * 기본 재료 중 **두 가지에만** 구매일을 넣어 둔다.
           *
           * 왜 두 개만:
           *   D-표기가 어떤 기능인지는 실제로 하나 붙어 있어야 알 수 있다.
           *   그렇다고 전부 넣으면 화면이 D-표기로 뒤덮이고, 앱을 오래 안 열면
           *   전부 `지남` 으로 바뀌어 고장난 것처럼 보인다.
           *
           * 왜 유통기한이 아니라 구매일:
           *   사용자가 직접 넣지도 않은 유통기한을 채워 두면 거짓 정보가 된다.
           *   구매일(= 앱을 처음 연 날)은 사실이고, 거기서 짐작한 값은 `약 D-30` 처럼
           *   추정임을 밝혀 표시되므로 오해가 없다.
           *
           * 왜 달걀·감자:
           *   냉장 기준 30일·21일이라 한동안 의미 있는 숫자가 보인다.
           *   우유(7일) 같은 것은 일주일 만에 `지남` 이 되어 예시로 쓰기 나쁘다.
           */
          const today = new Date();
          const todayStr = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`;
          const SAMPLE_PURCHASE_ITEMS = ['달걀', '감자'];

          // 냉장보관 재료 추가
          const newFridge = toUniqueKeywords(defaultFridgeIngredients).map((keyword, index) => {
            const item: Ingredient = {
              id: `fridge-${Date.now()}-${index}`,
              name: keyword
            };
            // SAMPLE_PURCHASE_ITEMS 는 대표어 기준으로 비교한다 (달걀·감자는 그대로지만,
            // 목록에 동의어가 들어와도 어긋나지 않도록).
            if (SAMPLE_PURCHASE_ITEMS.map(convertToKeyword).includes(keyword)) {
              item.purchase = todayStr;
            }
            return item;
          });
          
          // 냉동보관 재료 추가
          const newFrozen = toUniqueKeywords(defaultFrozenIngredients).map((keyword, index) => ({
            id: `frozen-${Date.now()}-${index}`,
            name: keyword
          }));
          
          // 디버깅: 저장되는 재료 이름 확인
          console.log('[MyFridge] 초기 재료 추가:', {
            room: newRoom.map(r => r.name),
            fridge: newFridge.map(r => r.name),
            ingredientDictSample: Object.keys(ingredientDict).slice(0, 30) // 재료 사전 샘플 확인
          });
          
          // 재료 사전에서 특정 재료 찾기 테스트
          console.log('[MyFridge] 재료 사전 검색 테스트:', {
            '소금': ingredientDict['소금'],
            '설탕': ingredientDict['설탕'],
            '간장': ingredientDict['간장'],
            '식용유': ingredientDict['식용유'],
            '참기름': ingredientDict['참기름'],
            '후추': ingredientDict['후추'],
            '밥': ingredientDict['밥'],
            '양파': ingredientDict['양파'],
            '감자': ingredientDict['감자'],
            '식초': ingredientDict['식초'],
            '고춧가루': ingredientDict['고춧가루'],
            '밀가루': ingredientDict['밀가루'],
            '마늘': ingredientDict['마늘'],
            '케첩': ingredientDict['케첩'],
            '우유': ingredientDict['우유'],
            '된장': ingredientDict['된장'],
            '고추장': ingredientDict['고추장'],
            '참치캔': ingredientDict['참치캔'],
            '대파': ingredientDict['대파'],
            '청양고추': ingredientDict['청양고추'],
            '달걀': ingredientDict['달걀'],
            '계란': ingredientDict['계란']
          });
          
          setRoom(newRoom);
          setFridge(newFridge);
          setFrozen(newFrozen);
          
          // localStorage에도 저장 (즉시 저장)
          console.log('[MyFridge] 초기 재료 저장 시작:', {
            frozen: newFrozen.length,
            fridge: newFridge.length,
            room: newRoom.length
          });
          
          saveIngredients(newFrozen, newFridge, newRoom);
          // 로그인한 경우 DB에도 저장
          if (isLoggedIn && user?.id) {
            saveIngredientsToDB(newFrozen, newFridge, newRoom).then(success => {
              if (!success) {
                console.error('[MyFridge] 초기 재료 DB 저장 실패');
              }
            });
          }
          
          // 이 계정에는 기본 재료를 넣었다고 표시해 둔다 (위 설명 참고).
          seedDecidedRef.current = true;
          try {
            localStorage.setItem(seedKey, '1');
          } catch {
            // 표시를 못 남겨도 동작 자체에는 문제가 없다.
          }

          // 초기 재료 추가 완료 후 초기 로드 플래그 해제
          isInitialLoad.current = false;
          
          // 처음 방문한 사용자에게만 Welcome 모달 표시
          // 개발/테스트용: URL에 ?showWelcome=true 추가하면 강제로 모달 표시
          const urlParams = new URLSearchParams(window.location.search);
          const forceShowWelcome = urlParams.get('showWelcome') === 'true';
          const welcomeModalShown = localStorage.getItem('welcome_modal_shown');
          
          if (forceShowWelcome || !welcomeModalShown) {
            markUsageGuideOpened();
            if (!forceShowWelcome) {
              localStorage.setItem('welcome_modal_shown', 'true');
            }
            // 약간의 지연 후 모달 표시 (재료가 화면에 렌더링된 후)
            setTimeout(() => {
              setShowWelcomeModal(true);
            }, 500);
          }
          
          // 저장 확인 (약간의 지연 후)
          setTimeout(() => {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
            console.log('[MyFridge] localStorage 저장 확인:', {
              saved: saved,
              savedKeys: saved ? Object.keys(saved) : null,
              newRoom: newRoom,
              newFridge: newFridge,
              roomCount: newRoom.length,
              fridgeCount: newFridge.length,
              savedRoomCount: saved?.room?.length || 0,
              savedFridgeCount: saved?.fridge?.length || 0,
              rawStorage: localStorage.getItem(STORAGE_KEY)?.substring(0, 100) // 처음 100자만
            });
            
            // 같은 탭에서 변경을 알리기 위해 CustomEvent 발생
            window.dispatchEvent(new CustomEvent('localStorageChange', {
              detail: { key: STORAGE_KEY }
            }));
          }, 100);
        }
    }
  }, [loading, ingredientDict, frozen, fridge, room, isLoggedIn, user?.id]);

  // URL 파라미터로 모달 강제 표시 (개발/테스트용)
  React.useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const forceShowWelcome = urlParams.get('showWelcome') === 'true';
    
    if (forceShowWelcome && !loading) {
      // 페이지 로드 완료 후 모달 표시
      setTimeout(() => {
        markUsageGuideOpened();
        setShowWelcomeModal(true);
      }, 500);
    }
  }, [loading]);

  React.useEffect(() => {
    // 초기 로드가 완료된 후에만 저장 (초기 로드 시에는 저장하지 않음)
    // 또한 빈 배열로 덮어쓰는 것을 방지 (데이터가 실제로 있을 때만 저장)
    if (!isInitialLoad.current && frozen !== null && fridge !== null && room !== null) {
      // localStorage 는 항상 저장 (비로그인 사용자용 + 백업용)
      saveIngredients(frozen, fridge, room, true);

      // ⚠️ 예전에는 `hasData` 가 참일 때만 저장해서, 재료를 **전부 지우면 저장 자체를
      //    건너뛰었다.** 서버엔 예전 목록이 남아 다음 로그인 때 지운 재료가 되살아났음.
      //    빈 상태도 정상적인 상태이므로 그대로 저장한다.
      // 서버 목록을 아직 못 받아 왔으면 서버에는 보내지 않는다(serverWriteBlockedRef 설명).
      if (isLoggedIn && user?.id && !serverWriteBlockedRef.current) {
        // 연속 변경 시 요청이 겹쳐 늦게 출발한 요청이 먼저 도착하면 옛 데이터가
        // 최신을 덮어쓸 수 있음 → 짧게 묶어서(디바운스) 마지막 상태만 보낸다.
        if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
        const snapshot = { frozen, fridge, room };
        autoSaveTimer.current = setTimeout(() => {
          const seq = ++autoSaveSeq.current;
          setSaveStatus('saving');
          const source = pendingSourceRef.current || 'manual';
          pendingSourceRef.current = null;
          // 앞 저장이 끝난 뒤에 보낸다 — 그래야 base(마지막으로 본 서버 목록)가 앞 저장을 반영한다.
          const run = saveChainRef.current.then(() =>
            saveIngredientsToDB(snapshot.frozen, snapshot.fridge, snapshot.room, 0, false, source,
                                lastSavedDataRef.current)
              .then((ok) => {
                if (ok) lastSavedDataRef.current = {
                  frozen: [...snapshot.frozen], fridge: [...snapshot.fridge], room: [...snapshot.room],
                };
                return ok;
              }));
          saveChainRef.current = run.catch(() => undefined);
          run
            .then((ok) => {
              // 더 최신 저장이 이미 시작됐으면 이 결과는 버린다 (순서 역전 방지)
              if (seq !== autoSaveSeq.current) return;
              // 서버까지 반영됐으면 이제 DB 값으로 최신화해도 안전하다.
              if (ok) {
                localEditPendingRef.current = false;
                setHasChanges(false);
              }
              setSaveStatus(ok ? 'success' : 'error');
              if (ok) setTimeout(() => setSaveStatus('idle'), 2000);
            })
            .catch(() => {
              if (seq !== autoSaveSeq.current) return;
              setSaveStatus('error');
            });
        }, 600);
      }
    }
  }, [frozen, fridge, room, isLoggedIn, user?.id]);

  // Modify the autocomplete logic to use the synonyms
  // ingredientDict 구조: { '동의어': 'keyword', 'keyword': 'keyword' }
  // 예: { '계란': '달걀', '달걀': '달걀' }
  const ownedNames = new Set([...(frozen || []), ...(fridge || []), ...(room || [])].map(i => i.name));
  const combinedFiltered = Object.entries(ingredientDict)
    .filter(([key, value]) => {
      if (!inputValue) return false;
      const inputLower = inputValue.toLowerCase();
      const keyLower = key.toLowerCase();
      const valueLower = value.toLowerCase();
      // 동의어(key)나 keyword(value)에 입력값이 포함되어 있으면 표시
      return keyLower.includes(inputLower) || valueLower.includes(inputLower);
    })
    .map(([key, value]) => value) // keyword만 반환
    .filter((value, index, self) => self.indexOf(value) === index) // Remove duplicates
    .sort((a, b) => {
      if (!inputValue) return 0;
      const inputLower = inputValue.toLowerCase();
      const aLower = a.toLowerCase();
      const bLower = b.toLowerCase();
      
      // 입력값의 첫 글자
      const firstChar = inputValue[0];
      
      // 1순위: 정확한 매칭 (대소문자 무시)
      const aExact = aLower === inputLower;
      const bExact = bLower === inputLower;
      if (aExact && !bExact) return -1;
      if (!aExact && bExact) return 1;
      
      // 2순위: 첫 글자로 시작하는 단어들
      const aStartsWithFirstChar = a.startsWith(firstChar);
      const bStartsWithFirstChar = b.startsWith(firstChar);
      if (aStartsWithFirstChar && !bStartsWithFirstChar) return -1;
      if (!aStartsWithFirstChar && bStartsWithFirstChar) return 1;
      
      // 3순위: 입력값으로 시작하는 단어들
      const aStartsWithInput = aLower.startsWith(inputLower);
      const bStartsWithInput = bLower.startsWith(inputLower);
      if (aStartsWithInput && !bStartsWithInput) return -1;
      if (!aStartsWithInput && bStartsWithInput) return 1;
      
      // 4순위: 길이 순으로 정렬 (짧은 것 우선)
      return a.length - b.length;
    });

  // 디버깅용: 입력값과 매칭되는 항목들 확인

  // (제거됨) 예전에는 스크롤바를 강제로 보이게 하려고 드롭다운이 열릴 때
  //   scrollTop 을 3 → 0 → 2 → 0 → 1 → 0 으로 튕기고, 그걸 50ms·150ms·300ms
  //   세 번 반복 실행했다. 그래서 드롭다운이 열릴 때마다 목록이 눈에 띄게 떨렸다.
  //   스크롤바는 CSS(.custom-scrollbar)로 표시하면 되므로 이 조작은 필요 없다.

  const prepNoticeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * 짧은 안내 문구.
   * `alert` 는 OS 창이라 앱 밖의 일처럼 보이고 확인을 눌러야만 사라져서 쓰지 않는다.
   */
  // 비회원은 AI 기능을 못 쓴다. 서버도 막지만, **누르고 나서 실패하는 것보다
  // 누르기 전에 알려 주는 편이 낫다.**
  const usage = useUsage();
  // 사진 인식 한 번에 나가는 크레딧. 값을 손으로 적어 두면 낡으므로 서버가
  // 정한 것을 쓴다 (`UsageLine` 이 쓰는 값과 같다).
  const visionCost = (usage?.credits as Record<string, number> | undefined)?.vision ?? 2;

  const showPrepNotice = (text: string) => {
    setInfoToast({ text });
    if (prepNoticeTimer.current) clearTimeout(prepNoticeTimer.current);
    prepNoticeTimer.current = setTimeout(() => setInfoToast(null), 3000);
  };

  // 카메라로 재료 담기 시트. 영수증/음식(1개)/음식(여러개) 입구를 하나로 모았다.
  const [cameraSheetOpen, setCameraSheetOpen] = useState(false);

  // 홈 화면 "재료 찍기" 위젯으로 들어온 경우(`/my-fridge?camera=1`, NativeShortcutBridge)
  // 곧바로 이 시트를 연다. 주소에 흔적이 남으면 뒤로 가기·새로고침 때마다 또 열려서,
  // 연 뒤에는 쿼리를 지운다(replace 라 뒤로 가기 기록도 안 쌓인다).
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('camera') !== '1') return;
    setCameraSheetOpen(true);
    params.delete('camera');
    const rest = params.toString();
    navigate(`/my-fridge${rest ? `?${rest}` : ''}`, { replace: true });
  }, [navigate]);
  const [recognitionOpen, setRecognitionOpen] = useState(false);
  const [recognitionLoading, setRecognitionLoading] = useState(false);
  // 로딩 화면에서 "3장을 함께 읽고 있어요" 라고 말해 주기 위해 장수를 들고 있는다.
  const [recognitionPhotoCount, setRecognitionPhotoCount] = useState(0);
  const [recognized, setRecognized] = useState<RecognizedIngredient[]>([]);
  const [recognizedUnmatched, setRecognizedUnmatched] = useState<UnmatchedIngredient[]>([]);
  const [recognizedPurchaseDate, setRecognizedPurchaseDate] = useState<string | null>(null);
  /**
   * 구매일자를 재료마다 따로 받을지.
   *
   * 영수증은 한 번에 산 목록이라 위에서 한 번만 정하면 되지만, 음식 사진은
   * 재료마다 산 날이 다를 수 있어 한 값으로 묶으면 유통기한 추정이 어긋난다.
   */
  const [recognitionPerItemDate, setRecognitionPerItemDate] = useState(false);
  const [recognitionError, setRecognitionError] = useState<string | null>(null);

  /**
   * 찍은 사진을 서버로 보내 재료를 인식한다.
   *
   * 인식 결과를 바로 담지 않고 확인 시트를 띄운다 — OCR 은 반드시 틀리고,
   * 사용자가 모르는 사이에 없는 재료가 들어가면 추천 품질이 통째로 어긋난다.
   */
  const handleCameraCaptured = async (mode: CaptureMode, files: File[]) => {
    setCameraSheetOpen(false);
    if (files.length === 0) return;

    // 네 모드(영수증 / 음식 1개 / 음식 여러 개 / 앨범)를 모두 서버로 보낸다.
    // 서버는 모드마다 다른 프롬프트를 쓴다 — 그래서 화면에서 먼저 무엇을 찍을지
    // 물어보는 것이다. 앨범(file)만은 무엇을 골랐는지 알 수 없어 모델이 판단한다.
    setRecognized([]);
    setRecognizedUnmatched([]);
    setRecognizedPurchaseDate(null);
    // 영수증/앨범(자동판별)은 한 번에 산 것으로 보고 일괄, 음식 사진은 행마다.
    setRecognitionPerItemDate(mode === 'food-single' || mode === 'food-multi');
    setRecognitionError(null);
    setRecognitionPhotoCount(files.length);
    setRecognitionLoading(true);
    setRecognitionOpen(true);
    // 서버는 부르기 전에 이미 깎는다. 사진 인식은 올리고 읽는 데 시간이
    // 걸려서, 그때까지 숫자가 그대로면 "안 나갔나" 싶다 — 먼저 깎아 보이고
    // 응답이 오면 아래 `applyUsage` 가 서버 값으로 덮는다.
    spendOptimistically(visionCost);

    try {
      // 폰 원본은 3~5MB라 그대로 올리면 느리다. 긴 변 1600px JPEG로 줄여 보낸다.
      // 여러 장이어도 서버가 한 번의 LLM 호출로 처리하므로 그대로 다 실어 보낸다.
      const shrunk = await Promise.all(files.map(f => shrinkImageForUpload(f)));
      const form = new FormData();
      shrunk.forEach(f => form.append('image', f));
      form.append('mode', mode);

      const apiUrl = (import.meta.env && import.meta.env.VITE_API_BASE_URL) || 'https://refrigeratorcode-production.up.railway.app';
      // 사용량 한도는 사용자별이다. 로그인했으면 토큰으로, 아니면 기기 식별자로 센다.
      const res = await fetch(`${apiUrl}/api/ingredients/recognize`, {
        method: 'POST', body: form, headers: usageHeaders(),
      });
      const data = await res.json().catch(() => null);

      // 성공이든 한도 초과(429)든 서버가 최신 사용량을 함께 보낸다.
      applyUsage(data?.usage);
      track('vision_use', mode);

      if (!res.ok) {
        // 비회원 체험을 다 썼으면 같은 로그인 확인창을 띄운다.
        if (data?.usage?.is_guest && data.usage.can_use_ai === false) {
          openLoginGate('ai', { credits: data.usage.signup_credits });
        }
        setRecognitionError((data && data.error) || '사진을 읽지 못했어요. 다시 찍어 주세요.');
      } else {
        setRecognized((data && data.ingredients) || []);
        setRecognizedUnmatched((data && data.unmatched) || []);
        setRecognizedPurchaseDate((data && data.purchase_date) || null);
      }
    } catch {
      setRecognitionError('네트워크 상태를 확인하고 다시 시도해 주세요.');
    } finally {
      setRecognitionLoading(false);
    }
  };

  /** 확인 시트에서 검토를 마친 재료를 한 번에 담는다.
   *
   * 보관함은 재료마다 다르다(우유는 냉장, 만두는 냉동, 소금은 실온). 모델이
   * 재료별로 짐작한 값을 시트에서 사용자가 확인·수정하므로, 여기서는 항목에
   * 실려 온 보관함을 그대로 쓰고 칸별로 나눠 담는다.
   */
  const handleRecognizedConfirm = (items: ConfirmedIngredient[]) => {
    const already = new Set(
      [...(frozen || []), ...(fridge || []), ...(room || [])].map(i => i.name)
    );
    const fresh = items.filter(item => !already.has(item.name));
    // 비회원은 직접 담은 재료 3개까지. 넘치면 시트를 닫지 않고 확인창만 띄운다 — 취소하고 고른 재료를 줄여 다시 담을 수 있게.
    if (!isLoggedIn && fresh.length > 0 && guestAddedCount() + fresh.length > GUEST_SAVE_LIMIT) {
      openLoginGate('ingredient');
      return;
    }
    setRecognitionOpen(false);
    localEditPendingRef.current = true;
    if (fresh.length === 0) {
      showPrepNotice('고른 재료가 이미 냉장고에 있어요.');
      return;
    }
    if (!isLoggedIn) track('fridge_edit', 'photo');

    const buckets: Record<StorageBox, Ingredient[]> = { frozen: [], fridge: [], room: [] };
    fresh.forEach((item, idx) => {
      const storage = item.storage;
      const obj = {
        id: `${item.name}-${Date.now()}-${idx}`,
        name: item.name,
        purchase: item.purchase,
      } as Ingredient;
      if (item.expiry) {
        // 포장지에서 실제로 읽은 날짜라 짐작값(estimatedExpiry)보다 정확하다.
        // 서버는 ISO 로 주지만 앱의 표기는 yyyy.mm.dd 다 — 여기서 맞춰 둔다.
        obj.expiry = item.expiry.replace(/-/g, '.');
      } else {
        const est = estimateExpiry(item.name, storage, item.purchase, categoryMap);
        if (est) obj.estimatedExpiry = est;
      }
      buckets[storage].push(obj);
    });

    // 재료 기록에 "사진으로 N개 담음" 으로 남게 — 이어지는 자동 저장이 이 값을 싣고 간다.
    pendingSourceRef.current = 'photo';
    if (buckets.frozen.length) setFrozen(prev => (prev ? [...prev, ...buckets.frozen] : buckets.frozen));
    if (buckets.fridge.length) setFridge(prev => (prev ? [...prev, ...buckets.fridge] : buckets.fridge));
    if (buckets.room.length) setRoom(prev => (prev ? [...prev, ...buckets.room] : buckets.room));

    const skipped = items.length - fresh.length;
    showPrepNotice(
      skipped > 0
        ? `${fresh.length}개를 담았어요. ${skipped}개는 이미 있어서 건너뛰었어요.`
        : `${fresh.length}개를 담았어요.`
    );
  };

  const removeTag = (box: StorageBox, tag: string) => {
    localEditPendingRef.current = true;
    let prev: Ingredient[] = [];
    if (box === 'frozen') prev = frozen || [];
    if (box === 'fridge') prev = fridge || [];
    if (box === 'room') prev = room || [];
    const newTags = prev.filter(t => t.id !== tag);
    if (box === 'frozen') setFrozen(newTags);
    if (box === 'fridge') setFridge(newTags);
    if (box === 'room') setRoom(newTags);
  };

  const removeAll = (box: StorageBox) => {
    localEditPendingRef.current = true;
    if (box === 'frozen') setFrozen([]);
    if (box === 'fridge') setFridge([]);
    if (box === 'room') setRoom([]);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(e.target.value);
    setShowDropdown(true);
  };

  const handleSelect = (item: string) => {
    // 이미 등록된 재료인지 확인
    const allIngredients = [
      ...(frozen || []).map(i => typeof i === 'string' ? i : i.name),
      ...(fridge || []).map(i => typeof i === 'string' ? i : i.name),
      ...(room || []).map(i => typeof i === 'string' ? i : i.name)
    ];
    
    if (allIngredients.includes(item)) {
      alert('이미 존재하는 재료입니다.');
      setInputValue('');
      setShowDropdown(false);
      return;
    }

    // 비회원 한도(직접 담은 재료 3개)는 **날짜·보관 위치를 고르기 전에** 알린다 — 다 고르고 나서 막히면 허탈하다.
    if (!isLoggedIn && guestAddedCount() >= GUEST_SAVE_LIMIT) {
      setInputValue('');
      setShowDropdown(false);
      (document.activeElement as HTMLElement | null)?.blur?.();
      openLoginGate('ingredient');
      return;
    }
    
    // 모바일에서 입력창에 포커스가 남아 있으면 키보드가 그대로 떠서 팝업을 가린다.
    // 팝업을 열기 전에 포커스를 풀어 키보드를 내린다.
    //
    // ⚠️ 예전에는 바로 아래에서 `inputRef.current?.focus()` 를 다시 불러
    // **방금 내린 키보드를 도로 올리고 있었다.** (다음 재료를 이어서 입력하라고 넣은
    // 코드였는데, 팝업이 뜨는 흐름에서는 키보드가 팝업을 가려 버린다.)
    // 다음 입력을 위한 포커스는 팝업을 닫은 뒤에 준다.
    (document.activeElement as HTMLElement | null)?.blur?.();

    setModalIngredient(item);
    setModalOpen(true);
    setInputValue('');
    setShowDropdown(false);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (combinedFiltered.length > 0) {
        // 자동완성 목록에서 첫 번째 항목 선택
        handleSelect(combinedFiltered[0]);
      } else if (inputValue.trim()) {
        // 입력된 값이 사전에 있는지 확인
        const exactMatch = ingredientDict[inputValue.trim()];
        if (exactMatch) {
          handleSelect(exactMatch);
        } else {
          // 사전에 없는 경우 경고 표시
          alert('사전에 등록되지 않은 재료입니다. 자동완성 목록에서 선택해주세요.');
        }
      }
    }
    if (e.key === 'Backspace' && inputValue === '' && (frozen && frozen.length > 0)) {
      setFrozen((frozen ?? []).slice(0, -1));
    }
  };

  // 재료 카테고리 표를 한 번 받아 둔다 (유통기한 추정에 필요)
  React.useEffect(() => {
    let alive = true;
    loadIngredientCategoryMap()
      .then(map => { if (alive) setCategoryMap(map); })
      .catch(() => { /* 표를 못 받으면 추정만 못 할 뿐, 나머지 기능은 그대로 동작 */ });
    return () => { alive = false; };
  }, []);

  /**
   * 이미 담겨 있는 재료의 추정 유통기한을 채운다.
   *
   * 이 기능이 생기기 전에 구매일만 넣어 둔 재료가 이미 있고, 그 재료들은
   * 저장 시점에 추정값을 계산할 기회가 없었다. 카테고리 표가 도착하면 한 번 훑어서
   * 채워 준다. 추정 기준이 바뀌었을 때 값이 갱신되도록 이미 있는 값도 다시 계산한다.
   *
   * 재료 목록도 의존성에 넣는다. 예전엔 categoryMap 만 봐서, 표가 **먼저** 도착하고
   * 그 뒤에 재료가 들어오면(기본 재료 자동 투입, 사진 인식으로 담기 등) 추정값이
   * 영영 안 채워졌다 — 기본 재료의 D-표기가 안 보이던 원인.
   * fill() 은 바뀐 게 없으면 같은 배열을 그대로 돌려주므로 setState 가 상태를
   * 실제로 바꾸지 않아 반복 실행되지 않는다.
   */
  React.useEffect(() => {
    if (!Object.keys(categoryMap).length) return;

    const fill = (list: Ingredient[] | null, storage: StorageBox): Ingredient[] | null => {
      if (!list) return list;
      let changed = false;
      const next = list.map(item => {
        /**
         * 구매일과 **똑같은** 유통기한은 잘못 저장된 값이다.
         *
         * 사진 인식이 영수증의 거래일시를 각 재료의 유통기한으로 읽어 넣는 버그가
         * 있었다. 그러면 방금 담은 재료가 곧바로 "D-day"/"지남" 으로 빨갛게 떴다.
         * 인식 쪽은 고쳤지만 그때 담긴 재료에는 이미 그 값이 남아 있으므로,
         * 여기서 한 번 걷어내고 짐작값으로 되돌린다.
         * (산 날과 같은 날 상하는 식품은 사실상 없어서 오탐 위험이 낮다.
         *  실제로 그런 재료라면 배지를 눌러 다시 넣으면 된다.)
         */
        const boughtSameDay = !!item.expiry && !!item.purchase && item.expiry === item.purchase;
        if (boughtSameDay) {
          changed = true;
          const est = estimateExpiry(item.name, storage, item.purchase as string, categoryMap);
          const { expiry, estimatedExpiry, ...rest } = item;
          return (est ? { ...rest, estimatedExpiry: est } : rest) as Ingredient;
        }

        // 직접 넣은 유통기한이 있으면 추정하지 않는다
        if (item.expiry || !item.purchase) {
          if (item.estimatedExpiry) {
            changed = true;
            const { estimatedExpiry, ...rest } = item;
            return rest as Ingredient;
          }
          return item;
        }
        const est = estimateExpiry(item.name, storage, item.purchase, categoryMap);
        if (est === (item.estimatedExpiry ?? null)) return item;
        changed = true;
        if (!est) {
          const { estimatedExpiry, ...rest } = item;
          return rest as Ingredient;
        }
        return { ...item, estimatedExpiry: est };
      });
      return changed ? next : list;
    };

    setFrozen(prev => fill(prev, 'frozen'));
    setFridge(prev => fill(prev, 'fridge'));
    setRoom(prev => fill(prev, 'room'));
  }, [categoryMap, frozen, fridge, room]);

  /**
   * 보관함 세 칸을 한 묶음으로 — 맨 위 "곧 상해요" 띠와 각 칸 머리줄의
   * `임박 N` 표시가 같은 기준(`splitExpiring`)을 쓴다. 이 목록은 아래의
   * 조기 return(로딩) **위**에 둬야 한다 — 훅은 분기 뒤에 둘 수 없다.
   */
  const fridgeBoxes = React.useMemo(
    () => ({ frozen: frozen ?? [], fridge: fridge ?? [], room: room ?? [] }),
    [frozen, fridge, room],
  );
  const expiringByBox = React.useMemo(() => {
    const count = { frozen: 0, fridge: 0, room: 0 };
    splitExpiring(fridgeBoxes, categoryMap).soon.forEach(it => { count[it.storage] += 1; });
    return count;
  }, [fridgeBoxes, categoryMap]);
  /**
   * 칸 하나의 재료 칩. 「종류별로 묶기」 가 켜져 있으면 재료 수와 상관없이 묶음마다 줄을 나눈다.
   * 묶음 안 순서는 그 칸의 정렬(유통기한·구매·이름) 그대로.
   *
   * 묶음 이름은 **그 묶음 첫 줄의 맨 앞에** 작은 회색 글자로 — 칩과 같은 줄이다(2026-10-17).
   * 거쳐 온 것: 말머리 점 + 옆 가로선("촌스럽다") → 제목 한 줄 + 묶음 사이 선("한 줄씩 잡아먹어
   * 냉동·냉장·실온이 한눈에 안 보인다"). 제목 줄을 따로 두지 않으니 칸 높이가 묶기 전과 거의 같다.
   * 묶음별 「임박 N」 도 뺐다 — 칸 머리에 이미 있고, 칩마다 D-표기가 있다.
   */
  const renderBoxPills = (box: StorageBox, list: Ingredient[], sort: SortType) => {
    const sorted = sortIngredients(list, sort);
    const pill = (item: Ingredient, first: boolean) => (
      <IngredientPill
        key={`${item.id}-${item.name}`}
        item={item}
        category={categoryMap[item.name]}
        onRemove={(id) => removeTag(box, id)}
        onSettingsClick={handleTagClick}
        isFirstInFridge={box === 'fridge' && first}
      />
    );
    if (sorted.length === 0) return null;
    // 네 개 이하는 한 줄에 다 들어온다 — 제목을 달면 한 개짜리 줄만 늘어난다.
    if (!groupByKind || sorted.length <= 4) return <div style={PILL_GRID}>{sorted.map((item, i) => pill(item, i === 0))}</div>;
    let shown = 0;
    // 제목은 **자기 한 줄**, 칩은 그 아래. 제목 바로 옆에 짧고 옅은 선 하나(2026-10-17 사용자 지정).
    // 예전엔 제목 줄 위에 구분선이 따로 있어 묶음마다 두 줄을 먹었다 — 그게 "한눈에 안 보인다" 의
    // 원인이었다(제목 한 줄 자체는 괜찮다고 함). 제목을 칩 옆에 붙이는 것은 하지 말 것(사용자 요청).
    return splitIntoGroups(sorted, categoryMap).map(g => {
      const first = shown === 0;
      return (
        <div key={g.group}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 18,
                        margin: first ? '4px 0 4px' : '16px 0 4px' }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-500)', whiteSpace: 'nowrap',
                           letterSpacing: '-0.01em' }}>
              {g.group}
            </span>
            <span style={{ fontSize: 11, color: 'var(--ink-300)', fontVariantNumeric: 'tabular-nums' }}>
              {g.items.length}
            </span>
          </div>
          <div style={PILL_GRID}>{g.items.map(item => pill(item, shown++ === 0))}</div>
        </div>
      );
    });
  };

  /** 직접 담은 재료 수(기본 재료는 뺀다) — 비회원 3개 한도에 쓴다 */
  const guestAddedCount = () =>
    [...(frozen || []), ...(fridge || []), ...(room || [])].filter(i => !isSeedIngredientId(i.id)).length;

  /** 첫 진입 팝업에 보여 줄 기본 재료(지금 냉장고에 남아 있는 것) */
  const seedItems = React.useMemo(
    () => [...(frozen || []), ...(fridge || []), ...(room || [])]
      .filter(i => isSeedIngredientId(i.id))
      .map(i => ({ id: i.id as string, name: i.name })),
    [frozen, fridge, room],
  );

  // 첫 시작 팝업이 뜬 것(비회원) — 어드민 「가입 유도 팝업」에 「첫 시작 팝업」으로 쌓인다(2026-10-29).
  // 뜬 뒤 [이대로 시작]/[로그인하고 시작]/X 중 무엇을 눌렀는지를 같은 이름으로 이어 남긴다.
  const welcomeOpen = showWelcomeModal && seedItems.length > 0;
  React.useEffect(() => {
    if (welcomeOpen && !isLoggedIn) track('cta_view', 'welcome');
  }, [welcomeOpen, isLoggedIn]);

  /** 첫 진입 팝업을 닫고 이어서 사용 가이드를 시작한다(예전 WelcomeModal 의 닫기와 같은 흐름) */
  const finishWelcome = () => {
    setShowWelcomeModal(false);
    const forceShowWelcome = new URLSearchParams(window.location.search).get('showWelcome') === 'true';
    const guideShown = localStorage.getItem('myfridge_guide_shown');
    if (forceShowWelcome || !guideShown) {
      setTimeout(() => {
        markUsageGuideOpened();
        setShowGuide(true);
        setGuideStep(0);
      }, 300);
    } else {
      markUsageGuideFinished();
    }
  };

  /** 팝업에서 「없어요」로 고른 기본 재료를 냉장고에서 뺀다 */
  const removeSeedItems = (ids: string[]) => {
    if (ids.length === 0) return;
    localEditPendingRef.current = true;
    const drop = (list: Ingredient[] | null) => (list ? list.filter(i => !ids.includes(i.id as string)) : list);
    setFrozen(drop(frozen));
    setFridge(drop(fridge));
    setRoom(drop(room));
    if (!isLoggedIn) track('fridge_edit', 'seed_trim');
  };

  const handleModalComplete = (data: { ingredient: string; storageType: StorageBox; hasExpiration: boolean; date: string | null; }, skipCheck: boolean = false) => {
    localEditPendingRef.current = true;
    // 재료 사전에서 keyword로 변환 (synonym -> keyword)
    const ingredientKeyword = ingredientDict[data.ingredient] || data.ingredient;
    
    // 기존 재료를 수정하는 경우 (모달에서 재료 이름이 이미 있는 경우)
    const existingIngredient = [...(frozen || []), ...(fridge || []), ...(room || [])].find(
      ing => ing.name === ingredientKeyword
    );
    
    if (existingIngredient) {
      // 기존 재료 업데이트
      const updatedIngredient = { ...existingIngredient };
      if (data.hasExpiration && data.date) {
        updatedIngredient.expiry = data.date;
        delete updatedIngredient.purchase;
        delete updatedIngredient.estimatedExpiry;
      } else if (!data.hasExpiration && data.date) {
        updatedIngredient.purchase = data.date;
        delete updatedIngredient.expiry;
        // 구매일만 알아도 재료 종류와 보관 방법으로 기한을 짐작해 D-표기를 띄운다
        const est = estimateExpiry(ingredientKeyword, data.storageType, data.date, categoryMap);
        if (est) updatedIngredient.estimatedExpiry = est;
        else delete updatedIngredient.estimatedExpiry;
      } else {
        delete updatedIngredient.expiry;
        delete updatedIngredient.purchase;
        delete updatedIngredient.estimatedExpiry;
      }
      
      // 기존 위치에서 제거
      if (frozen?.some(ing => ing.id === existingIngredient.id)) {
        setFrozen(prev => prev?.filter(ing => ing.id !== existingIngredient.id) || null);
      }
      if (fridge?.some(ing => ing.id === existingIngredient.id)) {
        setFridge(prev => prev?.filter(ing => ing.id !== existingIngredient.id) || null);
      }
      if (room?.some(ing => ing.id === existingIngredient.id)) {
        setRoom(prev => prev?.filter(ing => ing.id !== existingIngredient.id) || null);
      }
      
      // 새 위치에 추가
      if (data.storageType === 'frozen') setFrozen(prev => prev ? [...prev, updatedIngredient] : [updatedIngredient]);
      if (data.storageType === 'fridge') setFridge(prev => prev ? [...prev, updatedIngredient] : [updatedIngredient]);
      if (data.storageType === 'room') setRoom(prev => prev ? [...prev, updatedIngredient] : [updatedIngredient]);
    } else {
      // 비회원은 **직접 담은 재료 3개까지**(기본 재료는 세지 않음). 4번째부터는 로그인해야 담을 수 있다 —
      // 예전엔 기본 재료까지 센 10개에서 권유 팝업이 떴고 [나중에]를 눌러도 담겼다(2026-10-22 정책 변경).
      if (!skipCheck && !isLoggedIn) {
        if (guestAddedCount() >= GUEST_SAVE_LIMIT) {
          setModalOpen(false);
          setModalIngredient(null);
          openLoginGate('ingredient');
          return;
        }
      }
      if (!isLoggedIn) track('fridge_edit', 'manual');

      // 재료 추가
      const obj = { 
        id: `${ingredientKeyword}-${Date.now()}`,
        name: ingredientKeyword 
      } as Ingredient;
      if (data.hasExpiration && data.date) obj.expiry = data.date;
      if (!data.hasExpiration && data.date) {
        obj.purchase = data.date;
        const est = estimateExpiry(ingredientKeyword, data.storageType, data.date, categoryMap);
        if (est) obj.estimatedExpiry = est;
      }
      if (data.storageType === 'frozen') setFrozen(prev => prev ? [...prev, obj] : [obj]);
      if (data.storageType === 'fridge') setFridge(prev => prev ? [...prev, obj] : [obj]);
      if (data.storageType === 'room') setRoom(prev => prev ? [...prev, obj] : [obj]);
    }
    
    setModalOpen(false);
    setModalIngredient(null);
  };
  

  // 재료 pill 클릭 시 모달 열기
  const handleTagClick = (item: Ingredient) => {
    // 재료가 어느 보관 공간에 있는지 찾기
    let currentStorageType: 'frozen' | 'fridge' | 'room' | null = null;
    if (frozen && frozen.some(ing => ing.id === item.id)) {
      currentStorageType = 'frozen';
    } else if (fridge && fridge.some(ing => ing.id === item.id)) {
      currentStorageType = 'fridge';
    } else if (room && room.some(ing => ing.id === item.id)) {
      currentStorageType = 'room';
    }
    
    // 날짜 정보 확인 (yyyy.mm.dd 형식을 yyyy-mm-dd로 변환)
    const hasExpiry = !!item.expiry;
    const hasPurchase = !!item.purchase;
    const dateType = hasExpiry ? 'expiry' : (hasPurchase ? 'purchase' : null);
    let date = item.expiry || item.purchase || null;
    // 날짜가 yyyy.mm.dd 형식이면 yyyy-mm-dd로 변환
    if (date) {
      date = date.replace(/\./g, '-');
    }
    
    (document.activeElement as HTMLElement | null)?.blur?.();

    setModalIngredient(item.name);
    setModalInitialData({
      storageType: currentStorageType,
      date: date,
      dateType: dateType
    });
    setModalOpen(true);
  };

  /**
   * [모두삭제] — 앱 자체 확인 팝업을 띄운다.
   *
   * 예전엔 `window.confirm` 을 썼는데 두 가지가 문제였다.
   *  1) 확인창이 뜨면 창이 포커스를 잃었다가 확인을 누르면 다시 얻는데, 그 focus
   *     이벤트로 `refreshOnResume` 이 돌아 **DB의 옛 목록으로 방금 지운 상태를
   *     덮어썼다.** 삭제해도 재료가 되살아나던 원인.
   *  2) OS 창이라 앱 밖의 일처럼 보이고, 공용 `Dialog`("새 팝업은 반드시 이
   *     컴포넌트를 쓸 것") 규칙에서도 벗어나 있었다.
   *
   * 한 번에 여러 개를 지우는 데다 버튼이 작아 잘못 누르기 쉬우므로 확인은 남긴다.
   * (되돌리기 토스트는 "지우면 지우는 거지" 라는 판단으로 걷어냈다 — 확인은
   *  지우기 전 한 곳에서만 받는다.)
   */
  const handleRemoveAll = (box: StorageBox) => {
    setRemoveAllTarget(box);
  };

  const BOX_LABEL: Record<StorageBox, string> = { frozen: '냉동', fridge: '냉장', room: '실온' };

  const removeAllCount = (box: StorageBox | null) => {
    if (box === 'frozen') return (frozen ?? []).length;
    if (box === 'fridge') return (fridge ?? []).length;
    if (box === 'room') return (room ?? []).length;
    return 0;
  };

  // 초기 로딩 상태 체크 - 타임아웃 보호 추가
  const isLoading = frozen === null || fridge === null || room === null || loading;
  
  // 5초 이상 로딩 중이면 강제로 빈 상태로 표시
  React.useEffect(() => {
    if (isLoading) {
      const timeout = setTimeout(() => {
        console.warn('[MyFridge] 로딩 타임아웃 - 강제로 빈 상태 표시');
        if (frozen === null) setFrozen([]);
        if (fridge === null) setFridge([]);
        if (room === null) setRoom([]);
        setLoading(false);
      }, 5000);
      
      return () => clearTimeout(timeout);
    }
  }, [isLoading, frozen, fridge, room]);
  
  if (isLoading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <LoadingIndicator fullscreen />
      </div>
    );
  }

  return (
    <div className="min-h-screen" style={{ background: 'var(--surface-sub)' }}>
      {/* 위 여백 76 = 헤더(56) + 20. **냉장고요리 검색창과 같은 자리**에서
          시작해야 한다(2026-10-09 지적: 이 화면만 위가 유독 넓다).
          전에는 80 + 아래 컨테이너의 marginTop 8 = 88 이었다. */}
      <div className="w-full p-0 m-0 pb-24" style={{ paddingTop: 76 }}>
        {/* 한때 여기 `내 냉장고 재료 추가` 제목(18px)이 있었다. **뺐다**(2026-10-08).
            제목 + 아래 여백으로 58px 를 쓰면서, 하는 말은 바로 아래 입력창의
            `추가할 재료명을 입력하세요` 와 **같은 말**이었다. 설명은 이미 쓰는
            자리에 붙어 있다 — 그걸 한 번 더 크게 적을 이유가 없다.
            (화면 이름은 하단 탭의 `내냉장고` 가 늘 말해 주고 있다) */}
        <IngredientRecognitionSheet
          isOpen={recognitionOpen}
          onClose={() => setRecognitionOpen(false)}
          loading={recognitionLoading}
          photoCount={recognitionPhotoCount}
          ingredients={recognized}
          unmatched={recognizedUnmatched}
          purchaseDate={recognizedPurchaseDate}
          datePerItem={recognitionPerItemDate}
          errorText={recognitionError}
          ingredientDict={ingredientDict}
          onConfirm={handleRecognizedConfirm}
        />
        <CameraCaptureSheet
          isOpen={cameraSheetOpen}
          onClose={() => setCameraSheetOpen(false)}
          onCaptured={(mode, files) => { void handleCameraCaptured(mode, files); }}
        />
        {/* IngredientDetailModal */}
        <IngredientDetailModal
          isOpen={modalOpen}
          onClose={() => { 
            setModalOpen(false); 
            setModalIngredient(null);
            setModalInitialData(null);
          }}
          ingredient={modalIngredient || ''}
          initialStorageType={modalInitialData?.storageType || null}
          initialDate={modalInitialData?.date || null}
          initialDateType={modalInitialData?.dateType || null}
          onComplete={handleModalComplete}
        />
        {/* 재고 관리 구역 */}
        <div style={{ maxWidth: 400, margin: '0 auto', paddingLeft: 20, paddingRight: 20, width: '100%', boxSizing: 'border-box' }}>
          {/* 제목(`내 냉장고 재고 관리`)도 **뺐다**(2026-10-09 지적: "여기서는
              필요 없을 것 같다"). 이 화면은 처음부터 끝까지 내 냉장고 재고
              이야기 하나뿐이고, 화면 이름은 하단 탭의 `내냉장고` 가 말한다.
              그만큼(약 24px) 보관함 세 칸이 위로 올라온다.
              저장 상태(`저장됨`)는 화면 아래 토스트로 옮겼다(맨 아래 참고). */}
          {/* 재료 추가 줄 — **재고 관리 머리줄 바로 아래**로 옮겼다(2026-10-08).
              화면 맨 위에 혼자 떠 있을 때는 "여기 입력하면 아래 냉장고에
              담긴다" 가 안 읽혔다(제목을 빼 봐도 마찬가지였다). 입력칸이
              자기가 채우는 목록과 **같은 박스 안에** 있으면 설명이 필요 없다.
              사진 찍기(카메라)도 같은 줄이라 함께 내려온다. */}
          {/* 알약 + 입력줄 한 묶음 — 가이드(`ingredient-add-row`)가 「입력창 + 카메라」를 함께 가리키고, 아래 보관함과의 간격(24px)도 이 묶음이 갖는다. */}
          <FallingPriceRow />

          <h2 style={{ margin: '0 2px 8px', fontSize: 18, fontWeight: 800, letterSpacing: '-0.3px', color: 'var(--ink-900)' }}>재료 추가</h2>
          <div data-guide-target="ingredient-add-row" style={{ width: '100%', maxWidth: 400, margin: '0 auto 28px' }}>
          <div
            /* 이름 입력 | 사진 — **한 칸**(2026-12-30). 검정 사진 알약과 흰 입력창이 따로 떠 있어 「따로 논다」, 입력창은 내 재료를 찾는
               검색창으로 읽혔다. 같은 일(재료 추가)을 하는 두 길이라 한 상자에 넣고 위에 「재료 추가」 제목을 달았다.
               ⚠️ 가이드는 화면 문구가 아니라 바깥의 `data-guide-target` 으로 찾는다. */
            className="fridge-add-box"
            style={{
              position: 'relative', zIndex: 10, display: 'flex', alignItems: 'center', width: '100%', maxWidth: 400, minHeight: 54, margin: '0 auto',
              boxSizing: 'border-box', padding: '0 5px 0 0', borderRadius: 16, background: '#FFFFFF',
            }}
          >
            {/* 버튼이 하나 늘면서 입력창이 눌려 플레이스홀더조차 잘렸다.
                (한 줄 폭 360px 에 입력 250 + 입력버튼 70 + 아이콘 40×2 + 여백 = 424px)
                입력창이 남는 폭을 다 갖도록 flex 를 바꾸고, 나머지를 조금씩 줄인다. */}
            <div style={{ minWidth: 0, flex: '1 1 auto' }}>
              <input
                ref={inputRef}
                type="text"
                placeholder="양파, 두부…"
                aria-label="추가할 재료 이름"
                className="fridge-add-input"
                style={{
                  width: '100%',
                  minHeight: 52, border: 0, background: 'transparent', boxSizing: 'border-box', fontSize: 16, color: 'var(--ink-900)',
                  // 왼쪽 `+` 아이콘 자리(아래). 글자가 아이콘 위로 올라오지 않게.
                  padding: '0 8px 0 40px', borderRadius: 16,
                  fontFamily: 'Pretendard, sans-serif',
                }}
                value={inputValue}
                onChange={handleInputChange}
                onFocus={() => { setShowDropdown(true); setDropdownAtEnd(false); }}
                onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
                onKeyDown={handleInputKeyDown}
                autoComplete="off"
              />
              {/* 칸 왼쪽의 `+` — **무엇을 하는 칸인지**를 글자 없이 말한다
                  (2026-10-09 요청). 문구를 `추가할 재료명…` 으로 바꿔도 여전히
                  "검색창" 으로 읽힌다는 지적이라, 아이콘을 붙인다.
                  `∨`(드롭다운 표시)는 쓰지 않는다 — 목록은 **글자를 넣은 뒤에만**
                  열리므로, 늘 붙어 있는 `∨` 는 눌러도 아무 일이 없는 약속이 된다.
                  `pointerEvents: none` — 아이콘을 눌러도 칸이 포커스를 받는다. */}
              <span
                aria-hidden
                style={{
                  position: 'absolute', left: 14, top: 0, bottom: 0,
                  display: 'flex', alignItems: 'center',
                  color: 'var(--ink-500)', pointerEvents: 'none',
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     strokeWidth="2.4" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </span>
              {showDropdown && combinedFiltered.length > 0 && (
                /* 모바일은 스크롤바가 '만졌을 때만' 잠깐 나타나는 방식이라,
                   목록이 더 있다는 사실이 손을 대기 전에는 보이지 않았다.
                   (CSS 로 스크롤바를 상시 표시하려 해도 iOS/안드로이드는 OS 방식이 이긴다)
                   → 아래쪽에 흐려지는 띠를 얹어 "아래로 더 있다" 를 눈으로 알린다.
                   맨 아래까지 내리면 띠를 없애 다 봤다는 것도 알 수 있게 한다. */
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4 }}>
                <div 
                  ref={dropdownRef}
                  className="bg-white border border-gray-300 rounded-lg shadow-lg z-[10] custom-scrollbar" 
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    setDropdownAtEnd(el.scrollTop + el.clientHeight >= el.scrollHeight - 2);
                  }}
                  style={{ 
                    maxHeight: 48 * 3.5, // 세 개 반 — 아래로 더 있다는 게 보이게
                    overflowY: 'scroll', // 'auto' 대신 'scroll'로 변경하여 항상 스크롤바 표시
                    overflowX: 'hidden',
                    // 바깥 래퍼가 이미 절대 배치라, 여기까지 absolute 로 두면
                    // 래퍼 높이가 0이 되어 아래쪽 '더 있음' 표시가 엉뚱한 곳에 붙는다
                    position: 'relative',
                    // 스크롤바 항상 표시 강제
                    scrollbarWidth: 'auto', // thin 대신 auto로 변경
                    scrollbarColor: '#6A6A73 #F5F5F7', // 더 진한 색상으로 변경
                    WebkitOverflowScrolling: 'touch', // 모바일 스크롤 부드럽게
                    // 스크롤 가능함을 시각적으로 표시
                    paddingRight: combinedFiltered.length > 3 ? '16px' : '0',
                    boxSizing: 'border-box'
                  }}
                >
                  {combinedFiltered.map((item) => (
                    <div
                      key={item}
                      className="px-3 hover:bg-gray-100 cursor-pointer"
                      // onClick 은 입력창의 onBlur 뒤에 실행돼 순서 경합이 생긴다.
                      // onMouseDown 은 blur 보다 먼저라 선택이 확실히 잡힌다.
                      onMouseDown={(e) => { e.preventDefault(); handleSelect(item); }}
                      style={{ height: 48, display: 'flex', alignItems: 'center', gap: 10 }}
                    >
                      <IngredientArt name={item} category={categoryMap[item]} size={34} fill={0.76} />
                      <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 15, color: 'var(--ink-900)' }}>{item}</span>
                      {/* 찾기가 아니라 담기라는 것을 줄마다 말한다 */}
                      <span style={{ flex: 'none', fontSize: 13, fontWeight: 700, color: ownedNames.has(item) ? 'var(--ink-400)' : '#2C6BD6' }}>{ownedNames.has(item) ? '있음' : '추가'}</span>
                    </div>
                  ))}
                </div>
                {combinedFiltered.length > 3 && !dropdownAtEnd && (
                  <div
                    aria-hidden
                    style={{
                      position: 'absolute',
                      left: 1,
                      right: 1,
                      bottom: 1,
                      height: 30,
                      borderBottomLeftRadius: 8,
                      borderBottomRightRadius: 8,
                      // 흐려지는 띠까지 깔았더니 마지막 항목 글자가 씻겨 나가 읽기 어려웠다.
                      // 알약 표시만으로도 "더 있다" 는 충분히 전달되므로 띠는 걷어낸다.
                      background: 'transparent',
                      display: 'flex',
                      alignItems: 'flex-end',
                      // 가운데 두면 마지막 항목 글자를 가린다 → 오른쪽으로 붙인다
                      justifyContent: 'flex-end',
                      paddingRight: 8,
                      paddingBottom: 5,
                      pointerEvents: 'none',
                      // 목록에 `z-[10]` 이 걸려 있어서, z-index 를 안 주면
                      // 이 표시가 목록 뒤로 깔려 화면에 보이지 않는다
                      zIndex: 11,
                    }}
                  >
                    {/* 옅은 화살표만 두니 흰 배경에 묻혀 보이지 않았다.
                        회색 알약 안에 넣어 "여기 더 있다" 가 확실히 눈에 걸리게 한다. */}
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        height: 20,
                        padding: '0 8px',
                        borderRadius: 9999,
                        background: 'var(--ink-700)',
                        color: '#FFFFFF',
                        fontSize: 11,
                        fontWeight: 700,
                        lineHeight: 1,
                      }}
                    >
                      {combinedFiltered.length - 3}개 더
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M6 9.5l6 6 6-6" />
                      </svg>
                    </span>
                  </div>
                )}
                </div>
              )}
            </div>
            {/* 한때 여기 노란 `입력` 버튼이 있었다. **뺐다**(2026-10-09 요청).
                하는 일이 `handleSelect(combinedFiltered[0])` — 추천 목록의 첫
                항목을 고르는 것뿐이었다. 즉 **목록에서 고르거나 엔터를 치는
                것과 똑같고**, 목록이 비면 아예 눌리지도 않았다
                (사전에 없는 이름은 이 버튼으로도 담을 수 없었다 —
                 `handleInputKeyDown` 이 "자동완성 목록에서 선택해 주세요" 로
                 막는다). 같은 일을 하는 세 번째 길이라 없애는 것이 맞다.
                덕분에 입력칸이 78px 넓어졌다. */}
            <button
              type="button"
              onClick={() => {
                // 비회원도 **체험분이 남아 있으면** 쓸 수 있다 — 무엇이 좋은지 본 적 없는 사람에게 가입하라고 하면 안 한다.
                if (usage && !usage.can_use_ai) {
                  if (usage.is_guest) openLoginGate('ai', { credits: usage.signup_credits });
                  else showPrepNotice('크레딧을 다 쓰셨어요.');
                  return;
                }
                setCameraSheetOpen(true);
              }}
              aria-label="사진으로 재료 추가 — 영수증·음식 사진을 AI 가 읽어요"
              style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 6, height: 44, padding: '0 14px', border: 0, borderRadius: 12, background: 'var(--surface-sub)', color: 'var(--ink-900)', fontFamily: 'inherit', fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer' }}
            >
              <CameraIcon size={18} />
              사진·영수증
              <span aria-hidden style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.04em', padding: '1.5px 5px', borderRadius: 5, background: 'var(--ink-900)', color: '#FFFFFF' }}>AI</span>
            </button>
            {/* 예전엔 "영수증 인식"/"사진으로 재료 인식" 버튼이 따로 있었는데,
                실제 인식 기능이 들어오기 전까진 어차피 준비 중 안내만 뜨는 자리였다.
                버튼 하나로 모으고, 눌렀을 때 "뭘 찍을지" 먼저 고르게 한다
                (CameraCaptureSheet). */}
          </div>
          </div>

          {/* 곧 상하는 재료 알림은 **요리 캘린더**로 옮겼다.
              여기 두면 같은 말을 두 번 한다 — 아래 재고 목록이 이미 재료마다
              `D-10` `지남` 을 달고 있다. 배너의 값어치는 **냉장고를 안 보고
              있을 때** 알려 주는 것이고, 그건 다른 화면에서 할 일이다. */}
          {/* 곧 상하는 재료 — 한 줄 띠. 누르면 목록과 식단 짜기가 시트로 열린다.
              화면 맨 위에 있던 것을 여기로 내렸다(2026-10-08) — 재고를 말하기
              시작하는 자리 아래가 제자리다. 임박한 게 없으면 아예 그려지지 않는다. */}
          {/* 상자 제목 — 냉장고요리·요즘인기·마이페이지와 같은 회색 묶음 제목.
              오른쪽에는 「곧 상해요」 알림을 작은 칩으로 얹는다(2026-10-09 요청:
              띠로 한 줄 따로 두지 말고 상자 우측 상단쯤에). 임박한 게 없으면
              칩은 그려지지 않아 제목만 남는다. */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 8px', margin: '0 2px 6px' }}>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.3px', color: 'var(--ink-900)', whiteSpace: 'nowrap' }}>내 재료 <span style={{ color: 'var(--ink-400)', fontWeight: 600 }}>{ownedNames.size}</span></h2>
            <ExpiryBand variant="chip" boxes={fridgeBoxes} categoryMap={categoryMap} />
          </div>
          {/* 「종류별로 묶기」 스위치(세 칸 공통)와 「기록」 버튼 — 작게 한 줄(2026-10-17 요청).
              기록은 서버에 남는 것이라 로그인했을 때만. */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '0 2px 8px' }}>
            <button
              type="button"
              role="switch"
              aria-checked={groupByKind}
              onClick={() => toggleGroupByKind(!groupByKind)}
              title="냉동·냉장·실온 안을 고기·채소·양념 같은 종류로 나눠요"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 32,
                       background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                       fontSize: 12, color: 'var(--ink-700)' }}
            >
              <span aria-hidden style={{ width: 30, height: 18, borderRadius: 9999, padding: 2,
                                         boxSizing: 'border-box', transition: 'background .15s',
                                         background: groupByKind ? 'var(--brand)' : 'var(--line-300)' }}>
                <span style={{ display: 'block', width: 14, height: 14, borderRadius: '50%', background: '#FFFFFF',
                               transform: groupByKind ? 'translateX(12px)' : 'none', transition: 'transform .15s' }} />
              </span>
              종류별로 묶기
            </button>
            {/* 「모두 펼치기 / 모두 접기」 — 세 칸의 `전체 보기` 를 한 번에. 넘치는 칸이 없으면 숨긴다. */}
            {anyOverflow && (
              <button
                type="button"
                onClick={() => setExpandSignal(s => ({ open: !s.open, n: s.n + 1 }))}
                aria-expanded={expandSignal.open}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 3, minHeight: 32, padding: '0 2px',
                         background: 'none', border: 'none', cursor: 'pointer', fontSize: 12,
                         color: 'var(--ink-500)', whiteSpace: 'nowrap' }}
              >
                {expandSignal.open ? '모두 접기' : '모두 펼치기'}
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
                     strokeLinecap="round" strokeLinejoin="round" aria-hidden
                     style={{ transform: expandSignal.open ? 'rotate(180deg)' : 'none' }}>
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
            )}
            {isLoggedIn && user?.id && (
              // 글자 없이 작은 동그란 아이콘 버튼(2026-10-17 — 「더 작게」). 보이는 원은 26px 이지만
              // 둘레까지 눌리게 40px 로 잡는다 — 손가락 터치 영역.
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                aria-label="재료 기록 보기 — 누가 언제 담고 뺐는지"
                title="재료 기록"
                style={{ width: 40, height: 40, margin: '-7px -7px -7px auto', display: 'inline-flex',
                         alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none',
                         padding: 0, cursor: 'pointer' }}
              >
                <span aria-hidden style={{ width: 26, height: 26, borderRadius: '50%', display: 'inline-flex',
                                           alignItems: 'center', justifyContent: 'center', color: 'var(--ink-500)',
                                           background: '#FFFFFF', border: '1px solid var(--line-300)' }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
                       strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v4h4" /><path d="M12 7v5l3 2" />
                  </svg>
                </span>
              </button>
            )}
          </div>
          {isLoggedIn && user?.id && (
            <FridgeHistorySheet
              open={historyOpen}
              onClose={() => setHistoryOpen(false)}
              userId={Number(user.id)}
              // 되돌린 뒤엔 서버 목록이 기준 — 화면·기기 저장을 서버 목록으로 맞춘다
              onReverted={async () => applyServerData(await loadIngredientsFromDB())}
            />
          )}
          {/* 보관함 세 칸 — **박스 없이 평평하게**(2026-10-10, 유튜브 앱처럼). 칸 사이는 테두리
              대신 14px 회색 띠로 가르고, 화면 좌우 끝까지 쓴다(바깥 20px 여백을 음수 마진으로 걷음).
              칸 안 스크롤은 없앴다 — 재료가 많으면 `더보기` 로 펼친다. */}
          <div
            data-guide-target="storage-areas"
            style={{ background: 'transparent' }}
          >
          {/* 냉동보관 */}
          <div style={sectionStyle('frozen')}>
            {/* 이름 + 재료수를 왼쪽에 한 덩어리로 묶고, 조작 버튼(정렬·모두삭제)은
                오른쪽으로 밀어낸다. 폭이 모자라면 **조작 버튼 묶음만** 아랫줄로
                내려가므로 `재료수 N개` 와 `임박 N개` 가 잘리는 일이 없다. */}
            <div className="text-[16px] font-bold mb-2 flex items-center" style={{ flexWrap: 'wrap', rowGap: 6 }}>
              <SectionIcon kind="frozen" /><span style={{ marginLeft: 6, whiteSpace: 'nowrap' }}>냉동보관</span>
              <BoxStat count={(frozen ?? []).length} expiring={expiringByBox.frozen} />
              <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                <SortDropdown value={frozenSort} onChange={setFrozenSort} />
                {(frozen ?? []).length > 0 && (
                  <RemoveAllButton box="frozen" onClick={() => handleRemoveAll('frozen')} />
                )}
              </span>
            </div>
            <ScrollablePillSection watchKey={(frozen ?? []).length} expandSignal={expandSignal} onOverflowChange={overflowSetters.frozen}>
              {(frozen ?? []).length === 0 && (
                <div className="text-gray-400 text-xs py-1">재료가 아직 없어요</div>
              )}
              {renderBoxPills('frozen', frozen ?? [], frozenSort)}
            </ScrollablePillSection>
          </div>
          {/* 냉장보관 */}
          <div style={sectionStyle('fridge')}>
            {/* 이름 + 재료수를 왼쪽에 한 덩어리로 묶고, 조작 버튼(정렬·모두삭제)은
                오른쪽으로 밀어낸다. 폭이 모자라면 **조작 버튼 묶음만** 아랫줄로
                내려가므로 `재료수 N개` 와 `임박 N개` 가 잘리는 일이 없다. */}
            <div className="text-[16px] font-bold mb-2 flex items-center" style={{ flexWrap: 'wrap', rowGap: 6 }}>
              <SectionIcon kind="fridge" /><span style={{ marginLeft: 6, whiteSpace: 'nowrap' }}>냉장보관</span>
              <BoxStat count={(fridge ?? []).length} expiring={expiringByBox.fridge} />
              <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                <SortDropdown value={fridgeSort} onChange={setFridgeSort} />
                {fridge && fridge.length > 0 && (
                  <RemoveAllButton box="fridge" onClick={() => handleRemoveAll('fridge')} />
                )}
              </span>
            </div>
            <ScrollablePillSection watchKey={(fridge ?? []).length} expandSignal={expandSignal} onOverflowChange={overflowSetters.fridge}>
              {fridge && fridge.length === 0 && (
                <div className="text-gray-400 text-xs py-1">재료가 아직 없어요</div>
              )}
              {renderBoxPills('fridge', fridge ?? [], fridgeSort)}
            </ScrollablePillSection>
          </div>
          {/* 실온보관 */}
          <div style={sectionStyle('room')}>
            {/* 이름 + 재료수를 왼쪽에 한 덩어리로 묶고, 조작 버튼(정렬·모두삭제)은
                오른쪽으로 밀어낸다. 폭이 모자라면 **조작 버튼 묶음만** 아랫줄로
                내려가므로 `재료수 N개` 와 `임박 N개` 가 잘리는 일이 없다. */}
            <div className="text-[16px] font-bold mb-2 flex items-center" style={{ flexWrap: 'wrap', rowGap: 6 }}>
              <SectionIcon kind="room" /><span style={{ marginLeft: 6, whiteSpace: 'nowrap' }}>실온보관</span>
              <BoxStat count={(room ?? []).length} expiring={expiringByBox.room} />
              <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                <SortDropdown value={roomSort} onChange={setRoomSort} />
                {room && room.length > 0 && (
                  <RemoveAllButton box="room" onClick={() => handleRemoveAll('room')} />
                )}
              </span>
            </div>
            <ScrollablePillSection watchKey={(room ?? []).length} expandSignal={expandSignal} onOverflowChange={overflowSetters.room}>
              {room && room.length === 0 && (
                <div className="text-gray-400 text-xs py-1">재료가 아직 없어요</div>
              )}
              {renderBoxPills('room', room ?? [], roomSort)}
            </ScrollablePillSection>
          </div>
          </div>
          
          {/* 쿠팡 다이내믹 배너 — 화면 맨 끝(2026-09-22). 전의 BottomCoupangAd 는
              광고 단위 ID 환경변수가 없어 실제로는 아무것도 안 그리고 있었다. */}
          <CoupangDynamicBanner height={50} style={{ marginTop: 24, marginBottom: 24 }} />
        </div>
        {/* 하단 내비게이션 */}
        <div className="w-full">
          <BottomNavBar activeTab="myfridge" />
        </div>
        <Dialog
          open={removeAllTarget !== null}
          onClose={() => setRemoveAllTarget(null)}
          title={removeAllTarget ? `${BOX_LABEL[removeAllTarget]} 재료를 모두 지울까요?` : ''}
          actions={[
            { label: '취소', variant: 'outline', onClick: () => setRemoveAllTarget(null) },
            {
              label: '모두 지우기',
              variant: 'danger',
              onClick: () => {
                if (removeAllTarget) removeAll(removeAllTarget);
                setRemoveAllTarget(null);
              },
            },
          ]}
        >
          {removeAllTarget ? `${removeAllCount(removeAllTarget)}개를 지웁니다.` : ''}
        </Dialog>
        {infoToast && (
          <div
            style={{
              position: 'fixed',
              bottom: 100,
              left: '50%',
              transform: 'translateX(-50%)',
              background: 'rgba(34,34,34,0.9)',
              color: '#FFFFFF',
              padding: '12px 24px',
              borderRadius: 12,
              fontWeight: 400,
              fontSize: 16,
              zIndex: 'var(--z-toast)',
              boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
              // 예전에는 `nowrap` + `말줄임` 이라 안내가 통째로 잘려
              // 무슨 말인지 알 수 없었다. 안내문은 길 수 있으므로 줄바꿈을 허용한다.
              maxWidth: 'min(320px, calc(100vw - 40px))',
              lineHeight: 1.5,
              wordBreak: 'keep-all',
              textAlign: 'center',
            }}
          >
            {infoToast.text}
          </div>
        )}
        {/* 저장 상태 — 예전엔 입력 줄 위 우측 상단에 끼어 있었는데, 뜰 때만 한 줄이
            생겨 레이아웃을 밀고 검색 박스에 붙어 보였다. 레이아웃에 영향 없는
            화면 아래 토스트로 옮겼다(2026-10-09 지적).
            저장 버튼을 없애고 상태 표시로 교체했다. 재료가 바뀌면 자동 저장되므로
            누를 일이 없지만, 예전 자동 저장은 실패해도 콘솔에만 찍혀 알 수 없었다
            (그래서 수동 저장 버튼이 생겼던 것). 상태를 눈에 보이게 하고 실패 시
            다시 시도할 수 있게 한다. */}
        {isLoggedIn && user?.id && saveStatus !== 'idle' && (
          <div
            role="status"
            style={{
              position: 'fixed',
              bottom: infoToast ? 160 : 100,
              left: '50%',
              transform: 'translateX(-50%)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: saveStatus === 'error' ? '6px 8px 6px 14px' : '8px 14px',
              borderRadius: 9999,
              background: saveStatus === 'error' ? 'rgba(196,52,43,0.95)' : 'rgba(34,34,34,0.82)',
              color: '#FFFFFF',
              fontSize: 13,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              zIndex: 'var(--z-toast)',
              boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
            }}
          >
            {saveStatus === 'saving' && '저장 중…'}
            {saveStatus === 'success' && '저장됨'}
            {saveStatus === 'error' && (
              <>
                저장하지 못했어요
                <button
                  type="button"
                  onClick={handleSaveClick}
                  style={{
                    height: 26,
                    padding: '0 10px',
                    boxSizing: 'border-box',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--ink-900)',
                    background: '#FFFFFF',
                    border: 'none',
                    borderRadius: 9999,
                    cursor: 'pointer',
                  }}
                >
                  다시 시도
                </button>
              </>
            )}
          </div>
        )}
        {/* Loading animation */}
        {loading && (
          <div className="loader-toast">
            <LoadingIndicator />
          </div>
        )}
        
        {/* 첫 진입 팝업 — 기본 재료를 종류별 칩으로 보여 주고 없는 것만 빼게 한다(2026-10-22 시안 ①). */}
        <DefaultIngredientsDialog
          open={showWelcomeModal && seedItems.length > 0}
          items={seedItems}
          isLoggedIn={isLoggedIn}
          onClose={() => { if (!isLoggedIn) track('cta_dismiss', 'welcome'); finishWelcome(); }}
          onStart={(ids) => {
            if (isLoggedIn) { removeSeedItems(ids); finishWelcome(); return; }
            // 비회원: 빼기로 한 재료를 이 기기에 **바로 저장**하고 만들 수 있는 요리 화면으로 간다(2026-10-29).
            // 화면이 바뀌면 이 페이지의 저장 효과가 돌기 전에 사라질 수 있어 상태 반영에 기대지 않는다.
            track('cta_start', 'welcome');
            deferUsageGuideToNextVisit(); // 첫 방문엔 가이드를 건너뛰고 다음 방문에 한 번
            removeSeedItems(ids);
            const keep = (list: Ingredient[] | null) => (list ?? []).filter(i => !ids.includes(i.id as string));
            saveIngredients(keep(frozen), keep(fridge), keep(room));
            setShowWelcomeModal(false);
            navigate('/recipe-list');
          }}
        />
        
        {/* 사용 가이드 오버레이 */}
        <GuideOverlay
          visible={showGuide}
          currentStep={guideStep}
          onPrevious={() => setGuideStep((s) => Math.max(0, s - 1))}
          onNext={() => {
            const guideSteps = baseGuideSteps;
            
            if (guideStep < guideSteps.length - 1) {
              setGuideStep(guideStep + 1);
            } else {
              // 마지막 단계에서 '다음' 버튼을 누르면 가이드 완료 처리
              setShowGuide(false);
              localStorage.setItem('myfridge_guide_shown', 'true');
              // 내냉장고 가이드 완료 표시 - navigate 전에 설정
              localStorage.setItem('myfridge_guide_completed', 'true');
              console.log('[MyFridge] 가이드 완료 - 플래그 설정:', localStorage.getItem('myfridge_guide_completed'));
              // 내냉장고 가이드 완료 후 냉장고 요리 페이지로 이동 (URL 파라미터 추가)
              setTimeout(() => {
                console.log('[MyFridge] 냉장고 요리 페이지로 이동');
                navigate('/recipe-list?fromGuide=true');
              }, 500);
            }
          }}
          onClose={() => {
            // '설명 건너뛰기' 버튼을 누르면 가이드만 닫고 페이지 이동하지 않음
            setShowGuide(false);
            localStorage.setItem('myfridge_guide_shown', 'true');
            markUsageGuideFinished();
            console.log('[MyFridge] 가이드 건너뛰기 - 페이지 이동 없음');
          }}
          steps={baseGuideSteps}
          isLastStepConfirm={false}
          totalSteps={usageGuideTotalSteps(!!(isLoggedIn && user?.id))}
          startStepOffset={0}
        />
      </div>
      <BottomNavBar activeTab="myfridge" />
    </div>
  );
};

export default MyFridge; 