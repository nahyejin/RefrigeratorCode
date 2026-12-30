import { COUPANG_NOTE } from '../components/CoupangDisclaimer';
import { fetchTimeout } from '../utils/fetchTimeout';
import { cachedMonth, cacheMonth } from '../utils/calendarCache';
import * as React from 'react';
import { saveFridgeChange } from '../utils/fridgeServer';
import { useNavigate, useLocation } from 'react-router-dom';
import PlanButtons from '../components/PlanButtons';
import GroupTitle from '../components/ui/GroupTitle';
import SegmentedToggle from '../components/ui/SegmentedToggle';
import PillSelect from '../components/ui/PillSelect';
import { loadIngredientCategoryMap, lookupShelfLifeDays, estimateExpiry, type CategoryMap, type StorageKind } from '../utils/shelfLife';
import type { FridgeItem } from '../utils/expiry';
import {
  loadPlan, clearAllPlans,
  fetchHouseholdMealPlans, deleteMealPlanFor, clearAllHouseholdMealPlans,
  type PlannedMeal, type HouseholdPlannedMeal,
} from '../utils/mealPlan';
import { openCookMode } from '../utils/cookMode';
import { getProxiedImageUrl } from '../utils/imageUtils';
import BottomNavBar from '../components/BottomNavBar';
import PullToRefresh from '../components/PullToRefresh';
import CoupangDynamicBanner from '../components/CoupangDynamicBanner';
import { saveCalendarWidgetSnapshot, orderForLegend } from '../utils/widgetSnapshot';
import DatePickerField from '../components/DatePickerField';
import KebabMenu from '../components/ui/KebabMenu';
import MenuSelect from '../components/ui/MenuSelect';
import Sheet from '../components/ui/Sheet';
import Dialog from '../components/ui/Dialog';
import Button from '../components/ui/Button';
import { removeRecipeActionFromDB, removeRecipeFromLocalStorage } from '../utils/recipeStorage';
import { useAuth } from '../context/AuthContext';
import { resolveCoupangUrl } from '../utils/coupangLink';
import { getMyIngredients } from '../utils/recipeUtils';
import { track } from '../utils/track';
import { MEMBER_COLORS, colorForUser } from '../utils/memberColors';
import GuideOverlay from '../components/GuideOverlay';
import { markUsageGuideFinished, usageGuideTotalSteps, USAGE_GUIDE_STEPS } from '../utils/onboardingPrompts';

type ViewMode = 'day' | 'week' | 'month';
/** 보기 **방식**. 기간(일/주/월)과 다른 층이다 — 목록은 기간이 아니다. */
type Mode = 'calendar' | 'list';
/**
 * **누구 것을 볼지** — 달력·목록 어느 화면에서도 똑같이 적용되는 범위.
 *
 * "화면 방식"(Mode)과는 다른 축인데, 예전엔 [달력][내 요리][우리 식구 요리]
 * 세 탭을 한 줄에 나란히 둬서 이 둘이 섞여 보였다 — "달력 보다가 내 요리로
 * 넘어가면 방금 보던 달력 얘기인 줄 알았는데 완전히 다른 화면(전체 기간
 * 목록)이 나온다"는 지적(2026-09-15). 화면 방식과 무관한 공용 토글로 뺀다.
 * 처음엔 "목록에서만" 두려 했는데, "달력도 똑같이 내 것만/가족 전체를
 * 고를 수 있어야 하지 않냐"는 후속 지적으로 둘 다에 적용한다.
 */
type Scope = 'mine' | 'household';

export interface CalendarEntry {
  day: string; // YYYY-MM-DD
  created_at: string; // ISO timestamp
  recipe_id: number | null;
  title: string;
  thumbnail: string;
  user_id: number;
  nickname: string;
  /** 'manual' 이면 앱이 추천하지 않은 요리를 직접 적어 둔 기록 — recipe_id/thumbnail이 없다.
   * 서버가 예전부터 주던 완료 기록에는 이 필드가 없으므로, 없으면 'recipe'로 본다. */
  entry_type?: 'recipe' | 'manual';
  manual_log_id?: number | null;
}

/** 계획도 이제 서버에 있어 그룹원 것이 섞여 보일 수 있어(2026-09-14),
 * 누구 것인지(userId/nickname)를 함께 들고 다닌다. */
interface DisplayPlannedMeal extends PlannedMeal {
  userId: number;
  nickname: string;
}

function getApiUrl(): string {
  return (
    (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
    'https://refrigeratorcode-production.up.railway.app'
  );
}

/** 받침 유무로 "을"/"를" 을 고른다. 한글이 아니거나 빈 문자열이면 "(을)를" 로 둘 다 남겨 어색함을 줄인다. */
function eulReul(word: string): string {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code < 0xAC00 || code > 0xD7A3) return '(을)를';
  return (code - 0xAC00) % 28 !== 0 ? '을' : '를';
}

export function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * 월 보기에서 **계획이 있는 날** 표식.
 *
 * `#FFF0A8` 하나만 깔아 뒀더니 흰 바탕에서 거의 안 보였다 — 식단을 반영하고
 * 캘린더에 왔는데 "반영이 안 됐다" 고 할 만큼. 채우기를 한 단계 진하게 하고
 * 테두리를 둘러 작은 칸에서도 눈에 걸리게 한다.
 */
// "요리 계획 있는 날"은 사람이 펜으로 날짜에 동그라미를 친 것처럼 그린다
// (2026-09-20, 갈색 테두리+노랑 채움이 촌스럽고 "손으로 동그라미 친 표식"이면 좋겠다는 요청).
// 색은 빨간 펜(2026-09-20, "주황이 아니라 빨간색으로"). 멤버 점 색에는 빨강·노랑을 넣지 않아
// 이 표식과 헷갈리지 않는다.
const PLAN_MARK_STROKE = '#E5383B';
const PLAN_MARK_RING = 'var(--ink-300)'; // 주간 목록의 점선 카드 테두리에서만 쓴다

// 끝이 살짝 겹치고 완벽하지 않은 손글씨 동그라미 세 가지(32×28 칸). 날짜 숫자로 돌려 써서
// 칸마다 조금씩 다르게 보이게 한다 — 똑같은 도장을 찍은 느낌을 피한다.
const HAND_CIRCLE_PATHS = [
  'M6 15 C5 7 14 3 21 4 C28 5 30 12 27 19 C24 25 13 26 8 21 C4 17 6 9 13 6',
  'M5 13 C7 5 18 2 25 6 C31 10 29 20 22 24 C14 28 5 23 4 16 C4 11 9 6 16 4',
  'M8 8 C14 2 26 4 29 12 C31 20 22 27 14 25 C6 23 2 14 7 8 C9 5 14 4 18 4',
];

const HandCircle: React.FC<{ seed: number; width: number; style?: React.CSSProperties }> = ({ seed, width, style }) => (
  <svg
    aria-hidden
    viewBox="0 0 32 28"
    width={width}
    height={(width * 28) / 32}
    style={{ overflow: 'visible', ...style }}
  >
    <path
      d={HAND_CIRCLE_PATHS[seed % HAND_CIRCLE_PATHS.length]}
      fill="none"
      stroke={PLAN_MARK_STROKE}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

function startOfWeek(d: Date): Date {
  const out = new Date(d);
  out.setDate(out.getDate() - out.getDay());
  out.setHours(0, 0, 0, 0);
  return out;
}

function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

/**
 * 장 봐야 할 재료 목록 한 개와 "샀어요" 체크 — 기기(localStorage)에 남긴다.
 *
 * 예전(2026-09-16~20)에는 주 단위 "다이어리 페이지"로 지난 주까지 쌓았지만, "계획한 요리 기준으로
 * 장 볼 것을 다 나열하고 과거 목록은 없어도 된다"는 요청(2026-09-21)으로 **목록 하나**만 둔다.
 * 그래서 저장 키도 `SHOPPING_LIST_KEY` 하나뿐이고, 옛 주별 항목은 첫 로드 때 지운다.
 */
interface ShoppingMemoEntry {
  /** 예전엔 주 시작일(YYYY-MM-DD)이었다. 지금은 항상 `SHOPPING_LIST_KEY`. */
  weekKey: string;
  rangeLabel: string;
  items: string[];
  bought: string[];
  updatedAt: string;
}

const SHOPPING_MEMO_KEY = 'cooking_calendar_shopping_memos';
/** 장 봐야 할 재료는 **목록 하나**뿐이라 저장 키도 하나다(예전엔 주 시작일별로 따로 저장했다). */
const SHOPPING_LIST_KEY = 'all';
/** 저장 항목 상한 — 지금은 목록 하나뿐이라 넘칠 일이 없지만, 예전 저장 형식과 같은 함수를 쓰므로 남겨 둔다. */
const SHOPPING_MEMO_CAP = 16;

function loadShoppingMemoHistory(): Record<string, ShoppingMemoEntry> {
  try {
    const raw = localStorage.getItem(SHOPPING_MEMO_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveShoppingMemoHistory(data: Record<string, ShoppingMemoEntry>): Record<string, ShoppingMemoEntry> {
  const keys = Object.keys(data).sort((a, b) => b.localeCompare(a));
  const capped: Record<string, ShoppingMemoEntry> = {};
  keys.slice(0, SHOPPING_MEMO_CAP).forEach(k => { capped[k] = data[k]; });
  try {
    localStorage.setItem(SHOPPING_MEMO_KEY, JSON.stringify(capped));
  } catch {
    // 용량 초과 등 — 히스토리 저장만 실패, 화면 동작에는 지장 없음
  }
  return capped;
}

const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];


/** 비로그인(게스트)일 때 기기 완료 기록의 주인으로 쓰는 자리 표시 id.
 * 실제 계정 id와 겹칠 일이 없게 음수로 둔다. */
const GUEST_USER_ID = -1;


// ✓/✎ 같은 유니코드 기호 대신 SectionIcon과 같은 선 아이콘 스타일(24 뷰박스)로
// 그린다 — 유니코드 기호도 폰트/OS에 따라 이모지 스타일로 렌더될 수 있어
// "이모지는 최대한 쓰지 말아 달라"는 요청에 맞춰 전부 SVG로 통일했다.
const CheckIcon: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4.4 12.6l5.2 5.2 10-11.6" />
  </svg>
);

const PencilIcon: React.FC<{ size?: number }> = ({ size = 11 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 20l.9-4.5L16.2 4.2a1.8 1.8 0 0 1 2.6 0l1 1a1.8 1.8 0 0 1 0 2.6L8.5 19.1z" />
    <path d="M14.5 6.5l3 3" />
  </svg>
);

/**
 * 종이 클립에 끼운 메모 한 장 — 지금 보는 주와 지난 주 페이지가 **같은
 * 모양**을 쓰도록 공용 컴포넌트로 뺐다. 체크/링크 동작은 호출부가 넘겨준
 * 콜백에 맡긴다 — 그래야 "지금 주"든 "지난 주"든 같은 확인창(사셨나요) →
 * 냉장고 반영 흐름을 그대로 재사용할 수 있다.
 *
 * 디자인 이력(2026-09-17):
 * 1) 크림색 배경 + 스프링 구멍 + 만화체(Gaegu) → "너무 옛날식 UI" 지적으로
 *    종이 느낌을 전부 걷어내고 앱의 평범한 흰 카드로.
 * 2) "종이 질감 자체는 괜찮은데 색이 탁했다, 종이 모서리를 접거나 핀·클립을
 *    꽂은 느낌을 내 달라, 손글씨체도 진짜 괜찮은 거면 써 달라"는 후속 요청.
 * 최종적으로: 채도 낮은 밝은 종이색(탁한 갈색·겨자색 계열은 전부 뺌) +
 * 카드 위쪽에 진짜 종이 클립처럼 보이는 회색 SVG(브랜드색 아님, 어디까지나
 * "클립"이라는 중립적인 금속 색) + 손글씨 폰트(Gamja Flower)를 재료 이름에만
 * 적용. 손글씨 폰트는 Nanum Pen Script(가느다란 펜글씨) → "예쁜데 가독성이
 * 떨어진다"는 지적으로 획이 굵고 또렷한 Gamja Flower로 한 번 더 교체(같은 날).
 */
const ShoppingMemoCard: React.FC<{
  titleNode: React.ReactNode;
  items: string[];
  boughtSet: Set<string>;
  onCheckboxClick: (name: string, currentlyBought: boolean) => void;
  onLinkClick: (name: string) => void;
}> = ({ titleNode, items, boughtSet, onCheckboxClick, onLinkClick }) => (
  <div style={{
    position: 'relative', borderRadius: 12,
    background: '#FFFFFF', border: '1px solid rgba(0,0,0,.06)',
    boxShadow: '0 3px 10px rgba(0,0,0,.05)',
    padding: '20px 16px 14px',
  }}>
    {/* 종이 클립 — 카드 위쪽 모서리를 살짝 물고 있는 것처럼, 위 가장자리에
        걸쳐 튀어나오게 둔다. 브랜드 노랑이 아니라 클립 특유의 중립적인
        회색으로 — "탁한 노란색으로 하지 말라"는 지적을 정면으로 반영. */}
    <svg
      aria-hidden width="26" height="34" viewBox="0 0 24 24" fill="none"
      stroke="#9098A3" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      style={{ position: 'absolute', top: -12, left: 18, transform: 'rotate(-8deg)', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,.12))' }}
    >
      <path d="M18.36 11.05l-8.19 8.19a5 5 0 0 1-7.07-7.07l8.49-8.49a3.5 3.5 0 0 1 4.95 4.95l-8.13 8.13a2 2 0 0 1-2.83-2.83l7.42-7.42" />
    </svg>
    <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-500)' }}>
      {titleNode}
    </div>
    <div style={{ marginTop: 8 }}>
      {items.map(name => {
        const url = resolveCoupangUrl(name);
        const bought = boughtSet.has(name);
        return (
          <div key={name} style={{
            display: 'flex', alignItems: 'center', gap: 10,
            padding: '9px 2px', borderBottom: '1px solid rgba(0,0,0,.06)',
          }}>
            <button
              type="button"
              onClick={() => onCheckboxClick(name, bought)}
              aria-label={`${name} ${bought ? '샀음 표시 취소' : '샀어요로 표시'}`}
              style={{
                width: 20, height: 20, borderRadius: 6, flexShrink: 0, padding: 0,
                border: bought ? 'none' : '1.5px solid var(--line-300)',
                background: bought ? '#1A1A1E' : '#FFFFFF', color: '#FFFFFF',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              {bought && <CheckIcon />}
            </button>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => onLinkClick(name)}
              className="memo-handwrite"
              style={{
                flex: 1, minWidth: 0,
                fontSize: 19, lineHeight: 1,
                color: bought ? 'var(--ink-500)' : 'var(--ink-900)',
                textDecoration: bought ? 'line-through' : 'none',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}
            >
              {name}
            </a>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => onLinkClick(name)}
              style={{
                flexShrink: 0, fontSize: 11.5, fontWeight: 700, color: '#FFFFFF',
                textDecoration: 'none', whiteSpace: 'nowrap',
                padding: '5px 10px', borderRadius: 8, background: 'var(--action)',
              }}
            >
              사러 가기
            </a>
          </div>
        );
      })}
    </div>
  </div>
);

const PlusIcon: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
    <path d="M12 4v16M4 12h16" />
  </svg>
);

// 절약액 추정치. 재료 가격 데이터가 없어 정확한 계산은 못 하지만, "외식/배달
// 한 끼 평균 비용 - 집밥 한 끼 평균 재료비" 정도의 대략적인 추정은 완료
// 횟수만으로도 낼 수 있다. 화면에는 반드시 "추정치"라고 밝혀서 실제 계산인
// 것처럼 오해하지 않게 한다. 한 끼당 절약액은 지역/식습관에 따라 체감이
// 달라 식구 수처럼 직접 조정 가능하다 — 이 값은 서버에서 안 내려온 동안(첫
// 로딩 중) 쓰는 기본값일 뿐, 실제 값은 households/users.savings_per_meal.
export const ESTIMATED_SAVINGS_PER_MEAL_DEFAULT = 8000; // 원, 외식/배달 대비 집밥 한 끼당 대략적인 절약분

function formatWon(n: number): string {
  return n.toLocaleString('ko-KR');
}

/**
 * 절약액을 **짧게** — `160,000원` → `16만원`.
 *
 * 달성률 줄과 **한 줄에 같이** 세우려고 만들었다(2026-10-09 요청: 목표 카드의
 * 세로를 더 줄여 달라). 360px 기준으로 `0회 / 20회 달성 (0%)`(110px) 옆에
 * 들어갈 폭이 190px 뿐인데, `이번달 절약액 약 160,000원 (목표 달성 시 240,000원)`
 * 은 270px 이다. 어차피 **추정치**(`약`)라 만원 아래 자리는 뜻이 없다.
 */
export function formatWonShort(n: number): string {
  if (n >= 10000) {
    const man = n / 10000;
    // 11.5만원처럼 소수 한 자리까지만. 10만 이상은 반올림해서 정수로.
    const text = man >= 10 ? String(Math.round(man)) : String(Math.round(man * 10) / 10);
    return `${text}만원`;
  }
  return `${n.toLocaleString('ko-KR')}원`;
}

/**
 * 내냉장고가 쓰는 그 자리에서 보관함 세 칸을 읽는다.
 * 키 이름을 새로 정하지 않는다 — 다르게 적으면 재료가 있는데도 안 뜬다.
 */
function readFridgeBoxes(): Partial<Record<StorageKind, FridgeItem[]>> {
  const empty = { frozen: [], fridge: [], room: [] };
  try {
    const raw = localStorage.getItem('myfridge_ingredients');
    if (!raw) return empty;
    const data = JSON.parse(raw);
    const pick = (v: unknown) => (Array.isArray(v) ? (v as FridgeItem[]) : []);
    return { frozen: pick(data?.frozen), fridge: pick(data?.fridge), room: pick(data?.room) };
  } catch {
    return empty;
  }
}

/**
 * 서버 기록에 **기기에만 있는 완료**를 합친다.
 *
 * 완료는 로그인 전에 눌렀거나 서버 반영이 실패했으면 기기에만 남는다.
 * 서버 것만 그리면 분명히 눌렀는데 목록이 비어 보인다.
 */
export function mergeLocalDone(
  server: CalendarEntry[], meId: number, meName: string, serverDoneIds?: Set<number>,
): CalendarEntry[] {
  let local: any[] = [];
  try {
    local = JSON.parse(localStorage.getItem('my_completed_recipes') || '[]');
  } catch {
    local = [];
  }
  if (!Array.isArray(local) || local.length === 0) return server;

  // 서버가 **이미 아는 레시피**면 기기 사본은 건너뛴다. 예전엔 "날짜+레시피" 가
  // 같아야만 겹친다고 봐서, 「완료일자 수정」으로 서버 날짜를 옮기거나 다른
  // 기기에서 지운 뒤에도 기기에 남은 **옛 날짜 사본이 다시 끼어들어** 고친 게
  // 반영 안 된 것처럼 보였다(2026-09-15). `serverDoneIds` 는 내 완료 전체 목록,
  // 못 받았으면 이번 응답에 든 내 완료로 판단한다.
  const known = serverDoneIds ?? new Set(
    server.filter(e => e.user_id === meId && e.recipe_id != null).map(e => Number(e.recipe_id)),
  );
  const extra: CalendarEntry[] = [];
  local.forEach(r => {
    if (!r || !r.id) return;
    const when = r.user_saved_at || r.created_at;
    if (!when || known.has(Number(r.id))) return;
    // 기기에서 누른 시각은 UTC(…Z)로 저장된다. 앞 10자만 자르면 한국 시각
    // 새벽 0~9시에 누른 완료가 **전날**로 찍혔다 — 이 기기 시간대로 날짜를 낸다.
    const parsed = new Date(String(when));
    const day = Number.isNaN(parsed.getTime()) ? String(when).slice(0, 10) : toDateKey(parsed);
    extra.push({
      day,
      created_at: String(when),
      recipe_id: r.id,
      title: r.title || '',
      thumbnail: r.thumbnail || '',
      // 주인을 안 붙이면 인원별 범례에서 "? 3회" 로 뜬다 — 닉네임을 못 찾아서다.
      // 기기에 남은 완료는 **이 사람 것**이다.
      user_id: meId,
      nickname: meName,
    });
  });
  return [...server, ...extra];
}

/**
 * 마이캘린더 — 완료한 레시피를 날짜별로 돌아보는 화면(탭 이름은 "마이캘린더" 다.
 * "요리 캘린더"였다가 마이페이지 최상단 로그인 배너와의 통일감을 위해
 * 2026-09-15 변경 — "마이페이지"처럼 붙여 쓴다. 컴포넌트·라우트 이름은 그대로 둔다).
 *
 * 처음엔 마이페이지 하위 화면으로 뒀는데, 기능이 생각보다 커져서(일/주/월,
 * 그룹원별 통계, 월 목표) 하단 탭으로 옮겼다. 그룹에 속해 있으면(공유
 * 설정한 멤버 기준) 날짜별로 누가 뭘 완료했는지 멤버별 색으로 구분해 보여주고,
 * 이번 달 목표 대비 달성률도 함께 보여준다.
 */
/**
 * 「총 N회 · 나 4회 · 식구 3회」 요약 띠 — **달력 탭과 목록 탭이 같이 쓴다.**
 *
 * 달력 탭만 「총 N회」 줄 아래로 사람별 줄이 따로 내려가 두 줄이었고 목록 탭은 한 줄이었다
 * (2026-10-09 지적: 통일해 달라). 한 줄로 이어 쓰되 `flexWrap` 이라, 식구가 많아 폭이 모자라면
 * 그때만 자연스럽게 다음 줄로 넘어간다 — 줄바꿈을 막는 게 아니라 **필요할 때만** 일어나게 한다.
 */
const SummaryStrip: React.FC<{
  total: number;
  unit: string;
  people: { key: string | number; name: string; n: number; color: string }[];
  style?: React.CSSProperties;
}> = ({ total, unit, people, style }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4,
                padding: '8px 12px', borderRadius: 10, background: 'var(--surface-sub)',
                fontSize: 12.5, color: 'var(--ink-700)', ...style }}>
    <span style={{ fontWeight: 700, color: '#1A1A1E' }}>총 {total}{unit}</span>
    {people.map(p => (
      <span key={p.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: p.color, flexShrink: 0 }} />
        {p.name} {p.n}{unit}
      </span>
    ))}
  </div>
);

const CookingCalendar: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isLoggedIn, user: authUser, loading: authLoading } = useAuth();

  // 월 보기 하나만 쓴다(2026-11-06 요청: 월 달력 + 아래 고른 날 카드면 충분하다 — 주·일 보기는 필요 없다).
  // 주·일 분기 코드는 아래에 남아 있지만 이 값이 늘 'month' 라 도달하지 않는다.
  // `as ViewMode` — 선언만 하면 TS 가 'month' 로 좁혀 아래 주·일 비교를 「겹치지 않는 비교」 오류로 막는다(동작은 같다)
  const viewMode = 'month' as ViewMode;
  /**
   * 어느 탭으로 열지.
   *
   * 마이페이지의 `만든 요리 돌아보기` 로 들어오면 **그 탭이 열려 있어야** 한다.
   * 달력이 열리면 방금 누른 것과 다른 화면이 나와서 한 번 더 눌러야 했다.
   */
  const [mode, setMode] = React.useState<Mode>(
    () => ((location.state as any)?.mode === 'list' ? 'list' : 'calendar'),
  );
  /** 달력·목록 공용 범위. 그룹 소속이면 기본이 "가족 전체" — 그룹 없으면
   * 어차피 내 것뿐이라 고를 것도 없다(2026-09-15, "그룹 없는 계정은 이
   * 선택 자체가 필요 없다"는 지적). 그룹 여부와 무관하게 이 값으로 초기화해도
   * 안전하다 — 그룹이 없으면 서버가 애초에 내 것만 내려주므로 필터링해도
   * 결과가 같다. */
  const [scope, setScope] = React.useState<Scope>('household');
  /** 목록에 쓰는 **전 기간** 완료 기록. 달력이 쓰는 `entries` 는 보고 있는 달뿐이다. */
  const [allEntries, setAllEntries] = React.useState<CalendarEntry[] | null>(null);
  /** 메모를 남긴 레시피. 완료와 함께 "내 요리 이력" 이라 같은 자리에서 본다. */
  const [recorded, setRecorded] = React.useState<any[] | null>(null);
  /** 그룹원 전체의 기록. 각 줄에 `acted_by`(누가 했는지 닉네임)가 붙어 온다. */
  const [householdRecorded, setHouseholdRecorded] = React.useState<any[] | null>(null);
  /** 즐겨찾기. 기록과 같은 모양(레시피 목록, 그룹이면 `acted_by`)이라 같은 방식으로 받고 그린다. */
  const [favorites, setFavorites] = React.useState<any[] | null>(null);
  const [householdFavorites, setHouseholdFavorites] = React.useState<any[] | null>(null);
  /**
   * 목록 탭에서 무엇을 볼지 — 완료·기록·즐겨찾기.
   * 즐겨찾기가 빠져 있어 「내가 눌러 둔 것」 셋 중 하나만 안 보이는 게 이상하다는 지적(2026-10-06)으로 더했다.
   */
  const [listKind, setListKind] = React.useState<'done' | 'write' | 'favorite'>('done');
  /** `scope === 'household'`일 때 **내 것을 빼고** 볼지. 달력·목록 공용. */
  const [hideMine, setHideMine] = React.useState(false);
  /**
   * 목록에서 볼 기간. 기본은 전체다.
   *
   * 달력의 `< 2026년 9월 >` 을 그대로 가져오지 않는다. 그건 **한 달씩 넘기는**
   * 장치라 "여태 만든 것" 을 보러 온 자리와 안 맞는다. 여기서는 넓은 쪽에서
   * 좁히는 방식이 맞다.
   */
  const [span, setSpan] = React.useState<'all' | '90' | '365' | 'custom'>('all');
  /** 직접 지정한 기간. `span === 'custom'` 일 때만 쓴다. */
  const [range, setRange] = React.useState<{ from: string; to: string }>({ from: '', to: '' });
  /**
   * 아직 적용하지 않은 날짜.
   *
   * 고르는 족족 반영하면 시작일만 고른 순간 "그날부터 오늘까지" 로 한 번
   * 조회된다. 그 중간 결과는 아무도 원한 적이 없다.
   */
  const [draft, setDraft] = React.useState<{ from: string; to: string }>({ from: '', to: '' });
  React.useEffect(() => { setDraft(range); }, [range]);
  const dirty = draft.from !== range.from || draft.to !== range.to;
  const [anchorDate, setAnchorDate] = React.useState(() => new Date());
  const [entries, setEntries] = React.useState<CalendarEntry[]>([]);
  // 그룹이 있으면 groupGoal(그룹 전체가 공유하는 하나의 값)을 쓰고,
  // 없으면 personalGoal(내 개인 목표)을 쓴다 — 개인별로 따로 두지 않는다.
  const [groupGoal, setGroupGoal] = React.useState<number | null>(null);
  const [personalGoal, setPersonalGoal] = React.useState<number>(20);
  const [householdSize, setHouseholdSize] = React.useState(1);
  const [memberIds, setMemberIds] = React.useState<number[]>([]);
  /** "완료 기록 추가"에서 "누가 한 요리인가요" 드롭다운에 쓰는 멤버 목록(닉네임 포함). */
  const [householdMembers, setHouseholdMembers] = React.useState<{ id: number; nickname: string }[]>([]);
  const [loading, setLoading] = React.useState(false);
  /** 이 달 기록을 서버에서 못 받았다 — 빈 달력이 「기록 없음」으로 읽히지 않게 말해 주고 다시 부를 수 있게 한다. */
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [selectedDay, setSelectedDay] = React.useState<string>(() => toDateKey(new Date()));
  const [isInHousehold, setIsInHousehold] = React.useState(false);
  const [editingGoal, setEditingGoal] = React.useState(false);
  const [goalInput, setGoalInput] = React.useState('');
  // 절약액 계산에 곱하는 "실제 같이 먹는 식구 수". 연동 계정 수와 다를 수 있어
  // (아이가 있으면 계정 없이 같이 먹음) 그룹원이 직접 조정할 수 있게 뒀다.
  const [familySize, setFamilySize] = React.useState(1);
  const [editingFamilySize, setEditingFamilySize] = React.useState(false);
  const [familySizeInput, setFamilySizeInput] = React.useState('');
  // 한 끼당 절약액 추정치. 지역/식습관에 따라 체감이 달라 식구 수처럼
  // 그룹(또는 혼자면 개인)이 직접 조정할 수 있게 뒀다.
  const [savingsPerMeal, setSavingsPerMeal] = React.useState(ESTIMATED_SAVINGS_PER_MEAL_DEFAULT);
  const [editingSavingsPerMeal, setEditingSavingsPerMeal] = React.useState(false);
  const [savingsPerMealInput, setSavingsPerMealInput] = React.useState('');
  // 목표 카드가 인원별 범례·안내 문구까지 다 펼쳐지면 길어져서 달력이 한
  // 화면에 안 들어온다. 목표·달성률·절약액까지는 항상 보이고, 그 아래
  // 범례/안내 문구만 기본으로 접어 둔다.
  const [goalCardExpanded, setGoalCardExpanded] = React.useState(false);
  // 완료 버튼을 실제로 요리한 날 바로 안 누르면 캘린더에 엉뚱한 날짜로
  // 찍힌다 — 일 보기에서 내가 완료한 기록만 날짜를 직접 고칠 수 있게 한다.
  // 키는 "recipe_id-user_id" (완료 기록은 user_id+recipe_id로 유일함).
  const [editingDateKey, setEditingDateKey] = React.useState<string | null>(null);
  const [dateInput, setDateInput] = React.useState('');
  const [savingDate, setSavingDate] = React.useState(false);
  /** 완료 기록 삭제 확인창 — 잘못 등록한 걸 지우는 길이 조리 상세 시트
   * 안에만 있어 너무 숨어 있다는 지적(2026-09-13)으로, 이 카드에도 직접
   * 지우는 버튼을 둔다. 실수로 지우면 되돌릴 수 없어 확인을 한 번 거친다. */
  const [confirmingCompletedDelete, setConfirmingCompletedDelete] = React.useState<CalendarEntry | null>(null);
  const [deletingCompleted, setDeletingCompleted] = React.useState(false);
  /** 기록(메모) 삭제 확인창 — 목록 탭 "기록"에서 쓴다. 그룹 전체 보기에서는
   * 누가 남겼는지(레시피별로 여러 명일 수 있음) 서버가 아이디까지 주지
   * 않아 대리 삭제가 안 되므로, 내 기록일 때만("내 요리만" 보기) 띄운다. */
  const [confirmingRecordedDelete, setConfirmingRecordedDelete] = React.useState<{ id: number; title: string; kind: 'write' | 'favorite' } | null>(null);
  const [deletingRecorded, setDeletingRecorded] = React.useState(false);

  /**
   * 앱이 추천 안 한 요리를 "오늘 이거 해 먹었다" 정도로만 짧게 남기는 수동
   * 기록. 레시피를 고르지 않고 날짜+제목만 적는다(실사용 요청, 2026-09-14).
   * 그룹 소속이면 다른 식구 몫으로도 남길 수 있어 드롭다운을 같이 둔다.
   */
  const [manualLogOpen, setManualLogOpen] = React.useState(false);
  const [manualLogDate, setManualLogDate] = React.useState('');
  const [manualLogTitle, setManualLogTitle] = React.useState('');
  const [manualLogForUserId, setManualLogForUserId] = React.useState<number | null>(null);
  const [savingManualLog, setSavingManualLog] = React.useState(false);

  const monthStart = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
  const monthEnd = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 0);

  /**
   * 몇 번째 불러오기인가. 달 넘기기·당겨서 새로고침·시트에서 완료 해제·가족
   * 되돌리기가 겹치면 요청이 여러 개 동시에 돈다. 늦게 끝난 **옛 요청**이
   * 방금 받은 값을 덮어쓰면 보고 있는 달의 완료 목록이 비거나(다른 달 기준으로
   * 걸러져서) 방금 바꾼 목표가 옛 값으로 돌아갔다(2026-09-15). 최신 번호만 반영한다.
   */
  const loadSeqRef = React.useRef(0);
  /** 그룹 소속 여부를 서버에서 한 번이라도 받았는가 — 설정 저장 경로를 고를 때 쓴다. */
  const householdKnownRef = React.useRef(false);

  const loadCalendar = React.useCallback(async () => {
    // 게스트: 서버를 부르지 않고 기기(localStorage)에 쌓인 완료 기록만으로
    // 이 달 것만 추린다. 그룹·목표·절약액처럼 계정이 있어야 뜻이 있는 값은
    // 초기 기본값 그대로 둔다(아래 UI에서 이런 값의 편집은 로그인 뒤로 막아 둠).
    if (!isLoggedIn || !authUser?.id) {
      const seq = ++loadSeqRef.current;
      const from = toDateKey(monthStart);
      const to = toDateKey(monthEnd);
      setEntries(mergeLocalDone([], GUEST_USER_ID, myName).filter(e => e.day >= from && e.day <= to));
      setIsInHousehold(false);
      setMemberIds([GUEST_USER_ID]);
      setHouseholdMembers([]);
      setGroupGoal(null);
      setHouseholdSize(1);
      if (seq === loadSeqRef.current) setLoading(false);
      return;
    }
    const seq = ++loadSeqRef.current;
    const monthKey = toDateKey(monthStart);
    const cached = cachedMonth<CalendarEntry>(authUser.id, monthKey);
    if (cached) setEntries(cached);
    setLoading(!cached);
    setLoadFailed(false);
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      const apiUrl = getApiUrl();
      const auth = { headers: { Authorization: `Bearer ${token}` } };

      // 셋을 **동시에** 받는다. 차례로 받으면 그만큼 요청이 겹칠 틈이 길어진다.
      const params = new URLSearchParams({ start: toDateKey(monthStart), end: toDateKey(monthEnd) });
      const [meRes, res, doneRes] = await Promise.all([
        fetchTimeout(`${apiUrl}/api/households/me`, auth),
        fetchTimeout(`${apiUrl}/api/households/me/completed-calendar?${params.toString()}`, auth),
        // 내 완료 전체(레시피 id) — 기기 사본을 합칠 때 서버가 이미 아는 것을 거른다.
        fetchTimeout(`${apiUrl}/api/users/${authUser.id}/completed-recipes`, auth).catch(() => null),
      ]);
      if (seq !== loadSeqRef.current) return;
      const me = meRes.ok ? await meRes.json() : null;
      if (seq !== loadSeqRef.current) return;
      if (meRes.ok) householdKnownRef.current = true;
      setIsInHousehold(!!me?.in_household);
      setMemberIds(me?.in_household ? (me.members || []).map((m: any) => m.id).sort((a: number, b: number) => a - b) : []);
      setHouseholdMembers(me?.in_household ? (me.members || []).map((m: any) => ({ id: m.id, nickname: m.nickname })) : []);

      let serverDoneIds: Set<number> | undefined;
      if (doneRes && doneRes.ok) {
        const d = await doneRes.json().catch(() => null);
        if (d && Array.isArray(d.recipes)) {
          serverDoneIds = new Set(d.recipes.map((r: any) => Number(r.id)));
        }
      }
      if (res.ok) {
        const data = await res.json();
        if (seq !== loadSeqRef.current) return;
        // 달력에도 **기기에만 있는 완료**를 합친다. 로그인 전에 눌렀거나 서버
        // 반영이 실패한 것은 기기에만 남는데, 그것도 내가 만든 요리다.
        // (보고 있는 달 밖의 것은 걸러 낸다 — 이 화면은 그 달을 그린다)
        const from = toDateKey(monthStart);
        const to = toDateKey(monthEnd);
        const monthEntries = mergeLocalDone(data.entries || [], Number(authUser.id), myName, serverDoneIds).filter(e => e.day >= from && e.day <= to);
        setEntries(monthEntries);
        cacheMonth(authUser.id, monthKey, monthEntries);
        setGroupGoal(typeof data.group_goal === 'number' ? data.group_goal : null);
        setPersonalGoal(typeof data.my_personal_goal === 'number' ? data.my_personal_goal : 20);
        setHouseholdSize(data.household_size || 1);
        setFamilySize(typeof data.family_size === 'number' ? data.family_size : 1);
        setSavingsPerMeal(typeof data.savings_per_meal === 'number' ? data.savings_per_meal : ESTIMATED_SAVINGS_PER_MEAL_DEFAULT);
      } else {
        setLoadFailed(true);
      }
    } catch (e) {
      console.warn('[CookingCalendar] 조회 실패:', e);
      if (seq === loadSeqRef.current) setLoadFailed(true);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn, authUser?.id, monthStart.getTime(), monthEnd.getTime()]);

  React.useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  // 가족 알림 팝업(FamilyActionNotice)에서 "복구/취소"를 누르면, 이 화면이
  // 이미 떠 있어도 방금 바뀐 값이 바로 보이게 다시 불러온다(완료 기록 +
  // 요리 계획 둘 다 — planVersion 은 아래에서 선언되지만, 이 효과 콜백은
  // 렌더 뒤에 실행되므로 그때는 이미 값이 잡혀 있다).
  React.useEffect(() => {
    const onUndo = () => { loadCalendar(); setPlanVersion(v => v + 1); };
    window.addEventListener('family-action-undone', onUndo);
    return () => window.removeEventListener('family-action-undone', onUndo);
  }, [loadCalendar]);

  // 조리 시트(CookModeSheet)에서 완료·기록을 켜거나 끄면, 이 화면이 뒤에 떠
  // 있어도 바로 반영한다. 시트는 **서버 반영이 끝난 뒤** 이 이벤트를 보낸다 —
  // 그 전에 다시 불러오면 아직 안 지워진 서버 값이 다시 그려진다.
  React.useEffect(() => {
    const onSynced = (ev: Event) => {
      const type = (ev as CustomEvent).detail?.type;
      if (type !== 'done' && type !== 'write') return;
      setAllEntries(null);
      loadCalendar();
    };
    window.addEventListener('recipe-action-synced', onSynced);
    return () => window.removeEventListener('recipe-action-synced', onSynced);
  }, [loadCalendar]);

  /**
   * 레시피 카드(레시피 목록·인기·상세)의 완료 버튼은 시트를 거치지 않고
   * 바로 기기에 저장한 뒤 서버로 보낸다 — `recipe-action-synced`(서버 반영이
   * 끝난 뒤에만 오는 이벤트)를 안 보낸다. 목록 탭은 처음 열 때마다 새로
   * 불러와서 우연히 최신 상태로 보였지만, 달력 탭은 이 페이지에 이미 떠
   * 있는 동안은 다시 부를 계기가 없어 "목록엔 바로 뜨는데 달력엔 안 뜬다"는
   * 지적(2026-09-15)으로 이어졌다. 마이페이지가 즉시 반영되는 것도 같은
   * `localStorageChange`를 듣기 때문이다 — 기기 저장은 서버 응답을 기다리지
   * 않고 클릭 즉시 일어나므로, 이 이벤트가 가장 빠르다.
   */
  React.useEffect(() => {
    const onLocalChange = (ev: Event) => {
      const key = (ev as CustomEvent<{ key?: string }>).detail?.key;
      if (key !== 'my_completed_recipes' && key !== 'my_recorded_recipes') return;
      setAllEntries(null);
      loadCalendar();
    };
    window.addEventListener('localStorageChange', onLocalChange);
    return () => window.removeEventListener('localStorageChange', onLocalChange);
  }, [loadCalendar]);

  // 다른 앱·탭에 다녀오면 다시 불러온다. 식구가 그 사이 완료를 남기거나 목표·
  // 식구 수를 바꿨어도, 예전엔 달을 넘기거나 당겨서 새로고침해야만 보였다.
  React.useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') loadCalendar();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loadCalendar]);

  /**
   * 목록을 처음 열 때 **전 기간**을 한 번 불러온다.
   *
   * 달력이 쓰는 `entries` 는 보고 있는 달만 담는다. 그걸 그대로 목록에 썼더니
   * 이번 달에 완료한 게 없으면 "0건" 이 됐다 — 여태 만든 것을 보러 온 화면인데.
   */
  React.useEffect(() => {
    if (mode === 'calendar' || allEntries !== null) return;
    if (!isLoggedIn || !authUser?.id) {
      // 게스트: 서버에 물을 계정이 없으니 기기에 쌓인 것 전부를 그대로 쓴다.
      // `householdRecorded` 도 같은 값으로 채운다 — 아래 `listRecorded` 가
      // "우리 식구 전체" 범위일 때는 이 값을 읽는데, 게스트는 그룹 토글 자체가
      // 안 보여(scope 기본값 'household') 비워 두면 빈 목록으로 보인다.
      let localRecorded: any[] = [];
      try {
        localRecorded = JSON.parse(localStorage.getItem('my_recorded_recipes') || '[]');
      } catch {
        localRecorded = [];
      }
      setAllEntries(mergeLocalDone([], GUEST_USER_ID, myName));
      setRecorded(localRecorded);
      setHouseholdRecorded(localRecorded);
      let localFavorite: any[] = [];
      try {
        localFavorite = JSON.parse(localStorage.getItem('my_favorite_recipes') || '[]');
      } catch {
        localFavorite = [];
      }
      setFavorites(localFavorite);
      setHouseholdFavorites(localFavorite);
      return;
    }
    const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
    const params = new URLSearchParams({ start: '2000-01-01', end: toDateKey(addDays(new Date(), 366)) });
    fetchTimeout(`${getApiUrl()}/api/households/me/completed-calendar?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(d => setAllEntries(mergeLocalDone(d.entries || [], Number(authUser.id), myName)))
      .catch(() => setAllEntries(mergeLocalDone([], Number(authUser.id), myName)));

    // 기록은 완료와 자료가 다르다(날짜별 이력이 아니라 레시피 목록).
    // 서버가 안 되면 기기에 있는 것으로라도 보여 준다 — 비어 있는 것보다 낫다.
    fetchTimeout(`${getApiUrl()}/api/users/${authUser.id}/recorded-recipes`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(d => setRecorded(d.recipes || []))
      .catch(() => {
        try {
          setRecorded(JSON.parse(localStorage.getItem('my_recorded_recipes') || '[]'));
        } catch {
          setRecorded([]);
        }
      });

    // 그룹 기록. 그룹이 아니면 서버가 내 것만 돌려주므로 그대로 써도 된다.
    fetchTimeout(`${getApiUrl()}/api/households/me/recorded-recipes`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(d => setHouseholdRecorded(d.recipes || []))
      .catch(() => setHouseholdRecorded([]));

    // 즐겨찾기 — 기록과 같은 방식(내 것 + 그룹 것)
    fetchTimeout(`${getApiUrl()}/api/users/${authUser.id}/favorite-recipes`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(d => setFavorites(d.recipes || []))
      .catch(() => {
        try {
          setFavorites(JSON.parse(localStorage.getItem('my_favorite_recipes') || '[]'));
        } catch {
          setFavorites([]);
        }
      });
    fetchTimeout(`${getApiUrl()}/api/households/me/favorite-recipes`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(d => setHouseholdFavorites(d.recipes || []))
      .catch(() => setHouseholdFavorites([]));
  }, [mode, allEntries, isLoggedIn, authUser?.id]);

  /**
   * 지금 탭이 보여야 할 완료 기록.
   *
   * 전에는 `내 요리` 인데도 **식구 것을 다 합쳐서** 보여 줬다. 서버가 그룹
   * 전체를 내려 주는데 그대로 그렸기 때문이다. 내 요리는 내 것이어야 한다.
   */
  /**
   * 목록 기간의 시작·끝 날짜(YYYY-MM-DD, 빈 값이면 제한 없음).
   * 예전엔 완료에만 걸려서 기록·즐겨찾기에서는 기간을 골라도 아무것도 안 바뀌었다 —
   * 사람별 횟수 요약을 더하면서(2026-10-08) 세 탭이 같은 기간을 쓰게 했다.
   */
  const spanBounds = React.useMemo(() => {
    if (span === 'custom') return { from: range.from, to: range.to };
    if (span === 'all') return { from: '', to: '' };
    return { from: toDateKey(addDays(new Date(), -Number(span))), to: '' };
  }, [span, range]);
  const inSpan = React.useCallback(
    (day: string) => (!spanBounds.from || day >= spanBounds.from) && (!spanBounds.to || day <= spanBounds.to),
    [spanBounds],
  );

  const listEntries = React.useMemo(() => {
    if (allEntries === null) return null;
    const me = Number(authUser?.id);
    let out = allEntries;
    if (scope === 'mine') out = out.filter(e => e.user_id === me);
    else if (hideMine) out = out.filter(e => e.user_id !== me);
    return out.filter(e => inSpan(e.day));
  }, [allEntries, scope, hideMine, inSpan, authUser?.id]);

  /** 내 이름. 기기에만 있는 완료에 주인을 붙일 때 쓴다. */
  const myName = (authUser as any)?.nickname || (authUser as any)?.name || '나';

  /**
   * 지금 탭이 보여야 할 기록.
   *
   * `우리 식구 요리` 에서는 그룹 것을 본다. `내 요리는 빼고 보기` 는
   * **오직 나만 기록한 것**을 뺀다 — 나와 식구가 같이 기록한 레시피는 남긴다.
   * (기록은 레시피 한 장에 여러 사람이 묶여 오므로 `acted_by` 로 판단한다)
   */
  /**
   * 기록·즐겨찾기 한 줄을 **누가 기간 안에** 했는지 — 닉네임 목록.
   * 식구 목록은 사람마다 가장 최근 시각(`acted`)이 오고, 내 목록은 `user_saved_at` 하나다.
   */
  const actedInSpan = React.useCallback((r: any, household: boolean): string[] => {
    const dayOf = (when: any) => {
      const d = new Date(String(when));
      return Number.isNaN(d.getTime()) ? String(when || '').slice(0, 10) : toDateKey(d);
    };
    if (household && Array.isArray(r.acted) && r.acted.length > 0) {
      return r.acted.filter((a: any) => a?.nickname && a.at && inSpan(dayOf(a.at))).map((a: any) => a.nickname);
    }
    const when = r.user_saved_at || r.created_at;
    if (!when) return spanBounds.from || spanBounds.to ? [] : [household ? (r.acted_by?.[0] || myName) : myName];
    return inSpan(dayOf(when)) ? (household && Array.isArray(r.acted_by) ? r.acted_by : [myName]) : [];
  }, [inSpan, spanBounds, myName]);

  const listRecorded = React.useMemo(() => {
    if (scope !== 'household') return recorded === null ? null : recorded.filter((r: any) => actedInSpan(r, false).length > 0);
    const src = householdRecorded;
    if (src === null) return null;
    return src.filter((r: any) => actedInSpan(r, true).some(n => n && (!hideMine || n !== myName)));
  }, [scope, recorded, householdRecorded, hideMine, myName, actedInSpan]);

  /** 지금 탭이 보여야 할 즐겨찾기 — `listRecorded` 와 같은 규칙. */
  const listFavorites = React.useMemo(() => {
    if (scope !== 'household') return favorites === null ? null : favorites.filter((r: any) => actedInSpan(r, false).length > 0);
    const src = householdFavorites;
    if (src === null) return null;
    return src.filter((r: any) => actedInSpan(r, true).some(n => n && (!hideMine || n !== myName)));
  }, [scope, favorites, householdFavorites, hideMine, myName, actedInSpan]);

  const handleSaveCompletedDate = async (entry: CalendarEntry) => {
    if (!dateInput) return;
    // 비회원: 완료는 기기(my_completed_recipes)에만 있다 — 그 사본의 날짜를 바꾼다(2026-11-08 「비회원은 완료일자 수정이 안 되나」).
    // 시각은 그날 정오로 둔다(자정이면 시간대에 따라 전날로 보일 수 있다).
    if (!authUser?.id) {
      try {
        const list = JSON.parse(localStorage.getItem('my_completed_recipes') || '[]');
        if (Array.isArray(list)) {
          const when = new Date(`${dateInput}T12:00:00`).toISOString();
          const next = list.map((r: any) => (r && Number(r.id) === Number(entry.recipe_id) ? { ...r, user_saved_at: when } : r));
          localStorage.setItem('my_completed_recipes', JSON.stringify(next));
        }
      } catch { /* 기기 저장소를 못 읽으면 그대로 둔다 */ }
      setEditingDateKey(null);
      setAllEntries(null);
      await loadCalendar();
      return;
    }
    setSavingDate(true);
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      const apiUrl = getApiUrl();
      const res = await fetch(
        `${apiUrl}/api/users/${authUser.id}/completed-recipes/${entry.recipe_id}/date`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ date: dateInput }),
        }
      );
      if (res.ok) {
        setEditingDateKey(null);
        await loadCalendar();
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || '완료 날짜 수정에 실패했어요.');
      }
    } catch (e) {
      console.warn('[CookingCalendar] 완료 날짜 수정 실패:', e);
      alert('완료 날짜 수정 중 오류가 발생했어요.');
    } finally {
      setSavingDate(false);
    }
  };

  const handleDeleteCompleted = async () => {
    if (!confirmingCompletedDelete || deletingCompleted) return;
    setDeletingCompleted(true);
    try {
      const target = confirmingCompletedDelete;
      // 대상은 **이 카드의 주인**(target.user_id)이다 — 내가 아닌 식구의
      // 기록일 수도 있다(대리 삭제, 2026-09-14). 항상 내 id로 지우면 남의
      // 카드를 눌러도 내 목록만 지워지는 버그가 된다.
      // 게스트(계정 없음)는 서버에 지울 게 없다 — 기기 사본만 지운다.
      if (target.entry_type === 'manual' && target.manual_log_id != null) {
        if (authUser?.id) {
          const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
          await fetch(`${getApiUrl()}/api/users/${target.user_id}/manual-cook-logs/${target.manual_log_id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          });
        }
      } else if (target.recipe_id != null) {
        if (authUser?.id) {
          await removeRecipeActionFromDB('done', target.user_id, target.recipe_id);
        }
        // 내 완료면 **기기 사본도** 지운다. 안 지우면 `mergeLocalDone` 이 기기에
        // 남은 완료를 다시 합쳐, 삭제를 확정해도 카드가 그대로 남아 있었다
        // (실사용 지적, 2026-09-15).
        if (!authUser?.id || target.user_id === Number(authUser.id)) {
          removeRecipeFromLocalStorage('done', target.recipe_id);
        }
      }
      setConfirmingCompletedDelete(null);
      // 목록(전 기간)도 다시 받게 비운다 — 달력만 새로 그리면 목록 탭엔 남는다.
      setAllEntries(null);
      await loadCalendar();
    } catch (e) {
      console.warn('[CookingCalendar] 완료 기록 삭제 실패:', e);
      alert('완료 기록 삭제 중 오류가 발생했어요.');
    } finally {
      setDeletingCompleted(false);
    }
  };

  /** 목록 탭 "기록 취소". 마이페이지·전체보기 목록의 기록 해제와 같은
   * 동작(서버 반영 + 기기 사본 정리)을 그대로 쓴다 — 게스트는 서버에
   * 지울 게 없어 기기 사본만 지운다. */
  const handleDeleteRecorded = async () => {
    if (!confirmingRecordedDelete || deletingRecorded) return;
    setDeletingRecorded(true);
    try {
      const { id, kind } = confirmingRecordedDelete;
      if (authUser?.id) {
        await removeRecipeActionFromDB(kind, Number(authUser.id), id);
      }
      removeRecipeFromLocalStorage(kind, id);
      setConfirmingRecordedDelete(null);
      const drop = (prev: any[] | null) => (prev ? prev.filter((r: any) => r.id !== id) : prev);
      if (kind === 'favorite') {
        setFavorites(drop);
        setHouseholdFavorites(drop);
      } else {
        setRecorded(drop);
        setHouseholdRecorded(drop);
      }
    } catch (e) {
      console.warn('[CookingCalendar] 기록 삭제 실패:', e);
      alert('기록 삭제 중 오류가 발생했어요.');
    } finally {
      setDeletingRecorded(false);
    }
  };

  const handleAddManualLog = async () => {
    if (!authUser?.id || savingManualLog) return;
    const title = manualLogTitle.trim();
    if (!title || !manualLogDate) return;
    const targetUserId = manualLogForUserId ?? Number(authUser.id);
    setSavingManualLog(true);
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      const res = await fetch(`${getApiUrl()}/api/users/${targetUserId}/manual-cook-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ log_date: manualLogDate, title }),
      });
      if (res.ok) {
        setManualLogOpen(false);
        setManualLogTitle('');
        await loadCalendar();
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || '기록 추가에 실패했어요.');
      }
    } catch (e) {
      console.warn('[CookingCalendar] 수동 기록 추가 실패:', e);
      alert('기록 추가 중 오류가 발생했어요.');
    } finally {
      setSavingManualLog(false);
    }
  };

  const nicknameById = React.useMemo(() => {
    const map = new Map<number, string>();
    // 빈 이름을 넣어 두면 `|| '?'` 가 안 걸려서 빈칸으로 보인다. 값이 있을 때만.
    // 식구 명단·목록(전 기간) 기록에서도 찾는다 — 지금 달력에 보이는 기간(`entries`)에서만 찾으니
    // 그 기간에 기록이 없는 식구는 목록 요약에서 「? 3회」로 나왔다(2026-10-08 실사용 지적).
    for (const m of householdMembers) if (m.nickname) map.set(m.id, m.nickname);
    for (const e of allEntries || []) if (e.nickname) map.set(e.user_id, e.nickname);
    for (const e of entries) if (e.nickname) map.set(e.user_id, e.nickname);
    if (authUser?.id) map.set(Number(authUser.id), myName);
    return map;
  }, [entries, allEntries, householdMembers, authUser?.id, myName]);

  /** 위 `scope`(내 것만/가족 전체) + `hideMine`(가족 전체에서 내 것 빼고)을
   * 적용한 완료 기록. 달력이 그리는 모든 것(칸의 점, 요약, 일/주 보기 카드)이
   * 이 하나를 원본으로 쓴다 — 여기서 한 번만 거르면 아래가 다 맞게 따라온다. */
  const scopedEntries = React.useMemo(() => {
    const me = authUser?.id != null ? Number(authUser.id) : null;
    if (scope === 'mine') return entries.filter(e => e.user_id === me);
    if (hideMine) return entries.filter(e => e.user_id !== me);
    return entries;
  }, [entries, scope, hideMine, authUser?.id]);

  const entriesByDay = React.useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    for (const e of scopedEntries) {
      const list = map.get(e.day) || [];
      list.push(e);
      map.set(e.day, list);
    }
    return map;
  }, [scopedEntries]);

  const visibleRange = React.useMemo(() => {
    if (viewMode === 'day') return { start: selectedDay, end: selectedDay };
    if (viewMode === 'week') {
      const ws = startOfWeek(new Date(selectedDay));
      return { start: toDateKey(ws), end: toDateKey(addDays(ws, 6)) };
    }
    return { start: toDateKey(monthStart), end: toDateKey(monthEnd) };
  }, [viewMode, selectedDay, monthStart, monthEnd]);

  const summary = React.useMemo(() => {
    const byUser = new Map<number, number>();
    let total = 0;
    for (const e of scopedEntries) {
      if (e.day < visibleRange.start || e.day > visibleRange.end) continue;
      total += 1;
      byUser.set(e.user_id, (byUser.get(e.user_id) || 0) + 1);
    }
    return { total, byUser };
  }, [scopedEntries, visibleRange]);

  // 그룹에 속해 있으면 groupGoal(그룹 전체 공동 목표)을, 아니면 개인 목표를 쓴다.
  const myGoal = isInHousehold ? groupGoal ?? 20 : personalGoal;

  // 목표는 **오늘이 속한 달** 하나만 말한다(2026-11-06 지적: 위 목표 카드가 아래 달력에서 고른 달에 따라 「11월 목표」「12월 목표」로
  // 바뀌어 위계가 거꾸로였다 — 위 카드가 아래 조작에 끌려다녔다). 달력이 이번 달을 보고 있으면 그 재료(`entries`)를 그대로 쓰고,
  // 다른 달을 보고 있으면 이번 달만 따로 받아 둔다(`goalEntries`). 그 달 숫자는 달력 바로 위 「총 N회」 줄이 말한다.
  const [goalEntries, setGoalEntries] = React.useState<CalendarEntry[] | null>(null);
  const viewingThisMonth = anchorDate.getFullYear() === new Date().getFullYear() && anchorDate.getMonth() === new Date().getMonth();
  React.useEffect(() => {
    if (viewingThisMonth) { setGoalEntries(entries); return; }
    const now = new Date();
    const from = toDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
    const to = toDateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    const inMonth = (list: CalendarEntry[]) => list.filter(e => e.day >= from && e.day <= to);
    if (!isLoggedIn || !authUser?.id) { setGoalEntries(inMonth(mergeLocalDone([], GUEST_USER_ID, myName))); return; }
    let cancelled = false;
    (async () => {
      try {
        const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
        const auth = { headers: { Authorization: `Bearer ${token}` } };
        const params = new URLSearchParams({ start: from, end: to });
        const [res, doneRes] = await Promise.all([
          fetchTimeout(`${getApiUrl()}/api/households/me/completed-calendar?${params.toString()}`, auth),
          fetchTimeout(`${getApiUrl()}/api/users/${authUser.id}/completed-recipes`, auth).catch(() => null),
        ]);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        let serverDoneIds: Set<number> | undefined;
        if (doneRes && doneRes.ok) {
          const d = await doneRes.json().catch(() => null);
          if (d && Array.isArray(d.recipes)) serverDoneIds = new Set(d.recipes.map((r: any) => Number(r.id)));
        }
        if (!cancelled) setGoalEntries(inMonth(mergeLocalDone(data.entries || [], Number(authUser.id), myName, serverDoneIds)));
      } catch {
        /* 못 받으면 이전 값을 그대로 둔다 */
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewingThisMonth, entries, isLoggedIn, authUser?.id]);
  const goalSource = goalEntries ?? entries;
  const monthlyByUser = React.useMemo(() => {
    const map = new Map<number, number>();
    for (const e of goalSource) map.set(e.user_id, (map.get(e.user_id) || 0) + 1);
    return map;
  }, [goalSource]);
  const monthlyTotal = goalSource.length;
  const meIdForLegend = authUser?.id != null ? Number(authUser.id) : GUEST_USER_ID;

  /**
   * 목록 탭 요약 — 고른 기간 안에 **사람별로 몇 번** 했는지(2026-10-08 요청).
   * 완료는 user_id 로, 기록·즐겨찾기는 닉네임으로 센다(서버가 그 둘엔 닉네임만 준다).
   */
  const listSummary = React.useMemo(() => {
    const unit = listKind === 'done' ? '회' : '개';
    if (listKind === 'done') {
      if (!listEntries) return null;
      const by = new Map<number, number>();
      for (const e of listEntries) by.set(e.user_id, (by.get(e.user_id) || 0) + 1);
      const people = orderForLegend(by, meIdForLegend, memberIds).map(([uid, n]) => ({
        key: String(uid),
        name: nicknameById.get(uid) || (uid === meIdForLegend ? myName : '?'),
        color: colorForUser(uid, memberIds),
        n,
      }));
      return { total: listEntries.length, unit, people };
    }
    const rows = listKind === 'write' ? listRecorded : listFavorites;
    if (!rows) return null;
    if (scope !== 'household') return { total: rows.length, unit, people: [] as { key: string; name: string; color: string; n: number }[] };
    const by = new Map<string, number>();
    for (const r of rows) {
      for (const name of actedInSpan(r, true)) {
        if (hideMine && name === myName) continue;
        by.set(name, (by.get(name) || 0) + 1);
      }
    }
    const idByName = new Map(householdMembers.map(m => [m.nickname, m.id] as const));
    const people = [...by.entries()]
      .sort((a, b) => (a[0] === myName ? -1 : b[0] === myName ? 1 : b[1] - a[1]))
      .map(([name, n]) => {
        const uid = idByName.get(name);
        return { key: name, name, color: uid != null ? colorForUser(uid, memberIds) : 'var(--ink-300)', n };
      });
    return { total: rows.length, unit, people };
  }, [listKind, listEntries, listRecorded, listFavorites, scope, hideMine, myName, meIdForLegend,
      memberIds, nicknameById, householdMembers, actedInSpan]);

  /**
   * 목록 기간을 **날짜로** 적은 글자(2026-11-05 요청 — 「기간 전체」만으로는 언제부터 언제까지인지 안 읽힌다).
   * 전체는 가장 오래된 기록일부터 오늘까지. 직접 고른 기간은 고른 날짜(비어 있으면 처음/오늘).
   */
  const listPeriodText = React.useMemo(() => {
    const dot = (k: string) => k.replace(/-/g, '.');
    const today = toDateKey(new Date());
    let from = spanBounds.from;
    if (span === 'custom' && !spanBounds.from && !spanBounds.to) return '';
    if (!from && span === 'all') {
      const dayOf = (when: any) => {
        const d = new Date(String(when));
        return Number.isNaN(d.getTime()) ? String(when || '').slice(0, 10) : toDateKey(d);
      };
      const days: string[] = (allEntries || []).map(e => e.day);
      for (const r of [...(recorded || []), ...(favorites || []), ...(householdRecorded || []), ...(householdFavorites || [])]) {
        const w = r?.user_saved_at || r?.created_at;
        if (w) days.push(dayOf(w));
      }
      from = days.filter(Boolean).sort()[0] || '';
      if (!from) return '';
    }
    return `${from ? dot(from) : '처음'} ~ ${dot(spanBounds.to || today)}`;
  }, [span, spanBounds, allEntries, recorded, favorites, householdRecorded, householdFavorites]);



  // 그룹이면 목표 게이지를 인원별로 색을 나눠 채운다 — 완료 횟수가 많은
  // 순서대로 앞에서부터 채우고, 합이 목표(100%)를 넘으면 시각적으로만 잘라낸다.
  const goalSegments = React.useMemo(() => {
    if (myGoal <= 0) return [];
    // 범례와 같은 순서(많이 한 순 → 같으면 나 먼저) — 위젯도 같은 함수를 쓴다
    const sorted = orderForLegend(monthlyByUser, meIdForLegend, memberIds);
    let used = 0;
    return sorted.map(([uid, count]) => {
      const rawPct = (count / myGoal) * 100;
      const pct = Math.max(0, Math.min(rawPct, 100 - used));
      used += pct;
      return { uid, count, pct };
    });
  }, [monthlyByUser, myGoal, meIdForLegend, memberIds]);
  const groupAchievementRate = myGoal > 0 ? Math.min(100, Math.round((monthlyTotal / myGoal) * 100)) : 0;
  const estimatedSavings = monthlyTotal * savingsPerMeal * familySize;
  /**
   * **목표를 다 채웠을 때**의 절약액.
   *
   * 지금까지 한 것만 보여 주면 "이번 달 6회 = 9만 6천원" 에서 끝난다.
   * 목표까지 채우면 얼마인지가 보여야 남은 횟수를 채울 이유가 생긴다.
   */
  const goalSavings = myGoal * savingsPerMeal * familySize;

  const shiftAnchor = (dir: 1 | -1) => {
    if (viewMode === 'month') {
      const next = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + dir, 1);
      setAnchorDate(next);
      setSelectedDay(toDateKey(next));
    } else if (viewMode === 'week') {
      const next = addDays(new Date(selectedDay), dir * 7);
      setAnchorDate(next);
      setSelectedDay(toDateKey(next));
    } else {
      const next = addDays(new Date(selectedDay), dir);
      setAnchorDate(next);
      setSelectedDay(toDateKey(next));
    }
  };

  /**
   * 설정(목표·식구 수·한 끼 추정액)을 **그룹에 저장할지 내 계정에 저장할지.**
   *
   * `isInHousehold` 는 첫 불러오기가 끝나야 채워진다. 그 전에 저장하면 그룹
   * 소속인데도 개인 값에 저장돼, 그룹 값을 읽는 이 화면·식구 화면에서는
   * **바꾼 게 반영이 안 됐다**(2026-09-15). 아직 모르면 서버에 물어본다.
   */
  const resolveInHousehold = async (): Promise<boolean> => {
    if (householdKnownRef.current) return isInHousehold;
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      const r = await fetch(`${getApiUrl()}/api/households/me`, { headers: { Authorization: `Bearer ${token}` } });
      const me = r.ok ? await r.json() : null;
      return !!me?.in_household;
    } catch {
      return isInHousehold;
    }
  };

  /** 사람별 색 범례를 그릴 상황인가(그룹이고, 누군가 한 번이라도 했을 때). */
  const hasMemberLegend = isInHousehold && goalSegments.length > 0;

  const handleSaveGoal = async () => {
    const goal = parseInt(goalInput, 10);
    if (Number.isNaN(goal) || goal < 0 || goal > 200 || !authUser?.id) {
      setEditingGoal(false);
      return;
    }
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      // 그룹에 속해 있으면 그룹 공동 목표를(households.monthly_cooking_goal,
      // 누가 바꾸든 모두에게 적용), 아니면 내 개인 목표를 갱신한다.
      const inHousehold = await resolveInHousehold();
      const url = inHousehold
        ? `${getApiUrl()}/api/households/goal`
        : `${getApiUrl()}/api/users/${authUser.id}/monthly-goal`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ monthly_cooking_goal: goal }),
      });
      if (res.ok) {
        if (inHousehold) setGroupGoal(goal);
        else setPersonalGoal(goal);
        // 서버 값으로 다시 맞춘다 — 저장 전에 떠난 불러오기가 옛 값을 덮어쓰지 않게.
        void loadCalendar();
      }
    } catch (e) {
      console.warn('[CookingCalendar] 목표 저장 실패:', e);
    } finally {
      setEditingGoal(false);
    }
  };

  const handleSaveFamilySize = async () => {
    const size = parseInt(familySizeInput, 10);
    if (Number.isNaN(size) || size < 1 || size > 20 || !authUser?.id) {
      setEditingFamilySize(false);
      return;
    }
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      const inHousehold = await resolveInHousehold();
      const url = inHousehold
        ? `${getApiUrl()}/api/households/family-size`
        : `${getApiUrl()}/api/users/${authUser.id}/family-size`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ family_size: size }),
      });
      if (res.ok) { setFamilySize(size); void loadCalendar(); }
    } catch (e) {
      console.warn('[CookingCalendar] 식구 수 저장 실패:', e);
    } finally {
      setEditingFamilySize(false);
    }
  };

  const handleSaveSavingsPerMeal = async () => {
    const amount = parseInt(savingsPerMealInput, 10);
    if (Number.isNaN(amount) || amount < 0 || amount > 100000 || !authUser?.id) {
      setEditingSavingsPerMeal(false);
      return;
    }
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      const inHousehold = await resolveInHousehold();
      const url = inHousehold
        ? `${getApiUrl()}/api/households/savings-per-meal`
        : `${getApiUrl()}/api/users/${authUser.id}/savings-per-meal`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ savings_per_meal: amount }),
      });
      if (res.ok) { setSavingsPerMeal(amount); void loadCalendar(); }
    } catch (e) {
      console.warn('[CookingCalendar] 한 끼 추정액 저장 실패:', e);
    } finally {
      setEditingSavingsPerMeal(false);
    }
  };

  // ── 아래 훅들은 원래 로그인 분기(early return) **뒤**에 있었다. 인증 확인 중
  // (authLoading)에 한 번 그리고 나서 로그인 화면으로 넘어오면 훅 개수가 달라져
  // React 가 "Rendered more hooks than during the previous render" 로 화면을
  // 깨뜨렸다(새로고침 직후 캘린더가 안 뜨던 원인 중 하나, 2026-09-15). 모든
  // 훅은 분기보다 위에 둔다.
  /**
   * 짜 둔 식단 계획.
   *
   * 완료 기록(`entriesByDay`)과 **섞지 않는다.** 저건 실제로 만든 것이고 이건
   * 아직 계획이다. 같은 목록에 넣으면 "만들었다" 는 기록이 오염된다.
   */
  /**
   * **달마다 누가 몇 번 했는지.**
   *
   * 목표 카드는 이번 달 하나만 말한다. 지난달엔 얼마나 했는지, 식구 중 누가
   * 얼마나 했는지는 아무 데도 안 남아서, 목표를 세워 두는 의미가 "이번 달
   * 게이지" 로만 끝났다.
   */
  const [progressOpen, setProgressOpen] = React.useState(false);
  const [progress, setProgress] = React.useState<{
    goal: number;
    members: { user_id: number; nickname: string }[];
    months: { month: string; total: number; by: { user_id: number; nickname: string; n: number }[] }[];
  } | null>(null);
  React.useEffect(() => {
    if (!progressOpen || progress || !isLoggedIn) return;
    const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
    fetchTimeout(`${getApiUrl()}/api/households/me/monthly-progress?months=12`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(setProgress)
      .catch(() => setProgress({ goal: 0, members: [], months: [] }));
  }, [progressOpen, progress, isLoggedIn]);

  /** `planVersion` 을 바꾸면 계획을 다시 불러온다 — 로컬 변경(비로그인) 직후나
   * 서버 변경(로그인) 직후 화면에 바로 반영하려고 쓰는 리렌더 트리거. */
  const [planVersion, setPlanVersion] = React.useState(0);
  /** 서버가 준 그룹(또는 혼자면 나 혼자) 계획. 비로그인이면 null — 이 경우
   * 아래에서 로컬 저장소만 쓴다(예전 그대로, 비회원 지원). */
  const [householdPlans, setHouseholdPlans] = React.useState<HouseholdPlannedMeal[] | null>(null);

  React.useEffect(() => {
    if (!isLoggedIn) { setHouseholdPlans(null); return; }
    let alive = true;
    const start = toDateKey(new Date());
    const end = toDateKey(addDays(new Date(), 120));
    fetchHouseholdMealPlans(start, end).then(rows => { if (alive) setHouseholdPlans(rows); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn, planVersion]);

  /**
   * 계획을 **누구 것인지(userId/nickname)까지 포함해** 보여준다.
   *
   * 로그인 상태면 서버(그룹원 전체)를 기준으로 삼고, 이 기기에만 있고 아직
   * 서버에 안 올라간 것(막 추가한 직후 등)은 놓치지 않게 로컬에서 채운다.
   * 비로그인이면 예전 그대로 로컬 저장소만 본다(2026-09-14, 그룹원끼리
   * "요리 계획 전체 삭제"에서 내 것만/그룹 전체를 고를 수 있어야 하는데,
   * 계획이 이 기기에만 있으면 그 구분 자체가 성립하지 않아서 서버에도
   * 두기 시작했다 — 위 utils/mealPlan.ts 설명 참고).
   */
  const meIdForPlans = authUser?.id != null ? Number(authUser.id) : null;
  const plans = React.useMemo(() => {
    const map = new Map<string, DisplayPlannedMeal[]>();
    // 완료 기록(scopedEntries)과 같은 기준으로 계획도 거른다 — "달력도
    // 내 것만/가족 전체를 똑같이 고를 수 있어야 한다"는 지적(2026-09-15).
    const push = (day: string, meal: DisplayPlannedMeal) => {
      if (scope === 'mine' && meal.userId !== meIdForPlans) return;
      if (scope === 'household' && hideMine && meal.userId === meIdForPlans) return;
      const list = map.get(day) || [];
      list.push(meal);
      map.set(day, list);
    };

    if (isLoggedIn && householdPlans !== null) {
      householdPlans.forEach(p => {
        push(p.day, {
          date: p.day, recipeId: p.recipe_id, title: p.title,
          link: p.link || undefined, thumbnail: p.thumbnail || undefined, why: p.why || undefined,
          userId: p.user_id, nickname: p.nickname,
        });
      });
      const onServer = new Set(
        householdPlans.filter(p => p.user_id === meIdForPlans).map(p => `${p.day}|${p.recipe_id}`)
      );
      loadPlan().forEach(m => {
        if (onServer.has(`${m.date}|${m.recipeId}`)) return;
        push(m.date, { ...m, userId: meIdForPlans ?? -1, nickname: myName });
      });
    } else {
      loadPlan().forEach(m => push(m.date, { ...m, userId: meIdForPlans ?? -1, nickname: myName }));
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [householdPlans, isLoggedIn, planVersion, meIdForPlans, scope, hideMine]);

  /**
   * 홈 화면 달력 위젯이 읽어 갈 요약본을 남긴다(네이티브 앱에서만).
   *
   * 위젯은 앱과 다른 프로세스라 로그인 토큰을 쓸 수 없어 서버를 직접 못 부른다 — 이 화면을 열 때마다
   * **이 화면이 그리는 것과 같은 재료**(날짜별 완료 점 색·계획 표식·목표/달성/절약액·식구별 횟수·
   * 오늘내일 목록)를 기기에 적어 두고, 위젯은 그것만 읽어 같은 그림을 그린다.
   */
  React.useEffect(() => {
    const days: Record<string, { dots: string[]; planned?: boolean }> = {};
    for (const e of entries) {
      const cell = days[e.day] || (days[e.day] = { dots: [] });
      cell.dots.push(colorForUser(e.user_id, memberIds));
    }
    plans.forEach((list, day) => {
      if (!list.length) return;
      const cell = days[day] || (days[day] = { dots: [] });
      cell.planned = true;
    });

    const names = new Map<number, string>();
    for (const e of entries) if (!names.has(e.user_id)) names.set(e.user_id, e.nickname || '나');

    const todayKey = toDateKey(new Date());
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowKey = toDateKey(tomorrow);
    const upcoming: { when: 'today' | 'tomorrow'; title: string; kind: 'plan' | 'done'; color: string }[] = [];
    for (const [key, when] of [[todayKey, 'today'], [tomorrowKey, 'tomorrow']] as const) {
      for (const p of plans.get(key) || []) {
        // 목록의 색도 달력 점과 같은 **사람 색**을 쓴다(2026-09-23 지적). 계획인지 완료인지는
        // 위젯이 점 모양으로 구분한다 — 계획은 속이 빈 동그라미, 완료는 꽉 찬 점.
        upcoming.push({
          when, title: p.title, kind: 'plan',
          color: p.userId != null ? colorForUser(p.userId, memberIds) : PLAN_MARK_STROKE,
        });
      }
      for (const e of entries.filter(x => x.day === key)) {
        upcoming.push({ when, title: e.title, kind: 'done', color: colorForUser(e.user_id, memberIds) });
      }
    }

    void saveCalendarWidgetSnapshot({
      month: `${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, '0')}`,
      days,
      goal: myGoal || null,
      done: monthlyTotal,
      goalSavings: myGoal ? goalSavings : null,
      // 앱 범례와 같은 순서 — 위젯 게이지도 이 순서대로 앞에서부터 칠한다
      members: orderForLegend(monthlyByUser, meIdForLegend, memberIds).map(([uid, count]) => ({
        name: nicknameById.get(uid) || names.get(uid) || '나', color: colorForUser(uid, memberIds), count,
      })),
      // 위젯 한 칸에 들어갈 만큼만 — 나머지는 앱에서 본다
      upcoming: upcoming.slice(0, 6),
      updatedAt: new Date().toISOString(),
    });
  }, [entries, plans, memberIds, monthlyTotal, monthlyByUser, meIdForLegend, nicknameById, myGoal, goalSavings, monthStart]);
  /** 「계획 취소」를 눌렀을 때 정말 지울지 한 번 더 확인하는 대상. */
  const [confirmingPlan, setConfirmingPlan] = React.useState<DisplayPlannedMeal | null>(null);
  /** 「요리 계획 전체 삭제」 확인창을 띄우는 중인지. 실수로 다 지우면 되돌릴
   * 수 없어 한 번 더 확인한다(실사용 요청, 2026-09-14). */
  const [confirmingClearAllPlans, setConfirmingClearAllPlans] = React.useState(false);
  /** 전체 삭제 대상 — 내 것만(기본) / 우리 식구 전체. 그룹 소속일 때만 고를 수
   * 있다. 그룹 전체를 고르면 내가 아닌 식구 몫은 지워지면서 당사자에게
   * 알림이 간다(2026-09-14, "그룹 전체를 지울지 선택할 수 있어야 한다"는 요청). */
  const [clearAllScope, setClearAllScope] = React.useState<'mine' | 'household'>('mine');
  const [clearingAllPlans, setClearingAllPlans] = React.useState(false);

  /**
   * **장 봐야 할 재료 — 계획한 요리 전부 기준.**
   *
   * 계획은 `{날짜, 레시피 id, 제목}` 만 기기에 들고 있어서 재료를 모른다. **오늘 이후에 계획한 모든
   * 요리**의 재료를 한 번에 받아 와서, 냉장고에 있는 것을 빼고 남은 것이 목록이다.
   *
   * 예전에는 이번 주·다음 주·지난 주로 **주마다 따로** 목록을 만들고 화살표로 넘겨 보게 했는데
   * (2026-09-16~18), 계획이 주를 걸쳐 있으면 어느 목록이 뭔지 헷갈렸고 다음 주 요리 재료를 이번 주에
   * 미리 사고 싶어도 한눈에 못 봤다. "계획한 요리 기준으로 장 볼 것은 다 나열하고, 과거 목록은 없어도
   * 된다"는 요청(2026-09-21)으로 **하나의 목록**으로 합쳤다. 지난 날짜의 요리는 계획에서 빠지므로
   * 자연히 목록에서도 빠진다. 달력에서 지금 보는 기간(`selectedDay`)과는 무관하다.
   *
   * `plans` 는 이미 scope(내 요리만/우리 식구 전체)·hideMine("내 것은 빼고")로 걸러진 값이라 여기서 다시
   * 거르지 않는다 — 목록도 자연히 지금 고른 범위를 따른다. 렌더마다 새로 읽으므로 아래 효과는
   * **아이디 문자열**을 보고 돌아, 같은 계획을 다시 그려도 서버를 다시 부르지 않는다.
   */
  const [shoppingList, setShoppingList] = React.useState<string[] | null>(null);
  const listTodayKey = toDateKey(new Date());
  const { listPlanIds, listRangeLabel } = (() => {
    const ids = new Set<number>();
    const days: string[] = [];
    plans.forEach((meals, day) => {
      if (day < listTodayKey) return;
      days.push(day);
      meals.forEach(m => { if (m.recipeId) ids.add(Number(m.recipeId)); });
    });
    days.sort();
    const short = (d: string) => d.slice(5).replace('-', '/');
    const label = days.length === 0 ? ''
      : days[0] === days[days.length - 1] ? short(days[0])
      : `${short(days[0])}~${short(days[days.length - 1])}`;
    return { listPlanIds: [...ids].sort((a, b) => a - b), listRangeLabel: label };
  })();
  const listPlanKey = listPlanIds.join(',');

  /** 장보기 목록 저장소 — 목록 하나와 "샀어요" 체크를 함께 들고 있어, 화면을 벗어나거나 앱을 다시 열어도
   * 체크가 남는다. 예전 주별 목록(옛 키들)은 첫 로드 때 버린다(과거 목록은 필요 없다는 요청). */
  const [memoHistory, setMemoHistory] = React.useState<Record<string, ShoppingMemoEntry>>(() => {
    const all = loadShoppingMemoHistory();
    const current = all[SHOPPING_LIST_KEY];
    const cleaned: Record<string, ShoppingMemoEntry> = current ? { [SHOPPING_LIST_KEY]: current } : {};
    if (Object.keys(all).length !== Object.keys(cleaned).length) saveShoppingMemoHistory(cleaned);
    return cleaned;
  });

  /**
   * 장보기 목록·「샀어요」 체크를 **계정(서버)에도** 둔다 (2026-10-19). 기기에만 있으면 로그아웃·계정 전환·
   * 재설치·기기 변경 때 사라진다. 들어오면 먼저 서버 것을 받아 더 최근 쪽을 쓰고(updatedAt 비교),
   * 그 뒤 바뀔 때마다 올린다. 서버도 더 최근 것만 남긴다 — 오래 열어 둔 다른 기기가 덮지 못하게.
   */
  const memoPulledRef = React.useRef(false);
  React.useEffect(() => {
    memoPulledRef.current = false;
    if (!isLoggedIn || !authUser?.id) return;
    const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
    if (!token) return;
    let alive = true;
    fetch(`${getApiUrl()}/api/users/me/shopping-memo`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(d => {
        if (!alive) return;
        const server: ShoppingMemoEntry | null = d.memo || null;
        setMemoHistory(prev => {
          const local = prev[SHOPPING_LIST_KEY];
          if (server && (!local || server.updatedAt > local.updatedAt)) {
            return saveShoppingMemoHistory({ [SHOPPING_LIST_KEY]: { ...server, weekKey: SHOPPING_LIST_KEY } });
          }
          // 기기 것이 더 최근(또는 서버에 없음) — 새 객체로 바꿔 아래 저장 효과가 서버에 올리게 한다
          return local ? { ...prev } : prev;
        });
        memoPulledRef.current = true;
      })
      .catch(() => { /* 서버를 못 받으면 올리지도 않는다 — 기기 것만 쓴다 */ });
    return () => { alive = false; };
  }, [isLoggedIn, authUser?.id]);

  React.useEffect(() => {
    if (!memoPulledRef.current || !isLoggedIn || !authUser?.id) return;
    const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
    if (!token) return;
    const entry = memoHistory[SHOPPING_LIST_KEY] || null;
    const t = setTimeout(() => {
      fetch(`${getApiUrl()}/api/users/me/shopping-memo`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ memo: entry, updatedAt: new Date().toISOString() }),
      })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          // 서버 것이 더 최근이었다 — 그것으로 맞춘다
          if (d?.stale) {
            setMemoHistory(d.memo
              ? saveShoppingMemoHistory({ [SHOPPING_LIST_KEY]: { ...d.memo, weekKey: SHOPPING_LIST_KEY } })
              : saveShoppingMemoHistory({}));
          }
        })
        .catch(e => console.warn('[CookingCalendar] 장보기 목록 서버 저장 실패 — 기기에는 남음:', e));
    }, 800);
    return () => clearTimeout(t);
  }, [memoHistory, isLoggedIn, authUser?.id]);

  /** 방금 계산한 목록을 저장한다(목록이 비면 지운다). 이미 산 것으로 체크했던 재료가 새 목록에 없으면
   * (계획이 바뀜) 자연히 빠지도록 교집합만 남긴다. */
  const upsertListMemo = React.useCallback((rangeLabel: string, items: string[]) => {
    setMemoHistory(prev => {
      const prevEntry = prev[SHOPPING_LIST_KEY];
      if (items.length === 0) {
        // 지금 범위(scope) 기준으로 살 게 없다 — 예전 범위에서 저장된 목록이 유령처럼 남지 않게 지운다.
        if (!prevEntry) return prev;
        return saveShoppingMemoHistory({});
      }
      const prevBought = new Set(prevEntry?.bought || []);
      const bought = items.filter(n => prevBought.has(n));
      const entry: ShoppingMemoEntry = {
        weekKey: SHOPPING_LIST_KEY, rangeLabel, items, bought, updatedAt: new Date().toISOString(),
      };
      if (prevEntry && prevEntry.rangeLabel === rangeLabel
        && prevEntry.items.join(',') === entry.items.join(',')
        && prevEntry.bought.join(',') === entry.bought.join(',')) {
        return prev; // 내용이 그대로면 다시 저장하지 않는다(불필요한 리렌더 방지)
      }
      return saveShoppingMemoHistory({ [SHOPPING_LIST_KEY]: entry });
    });
  }, []);

  React.useEffect(() => {
    if (listPlanIds.length === 0) {
      setShoppingList([]);
      upsertListMemo('', []);
      return;
    }
    let alive = true;
    fetch(`${getApiUrl()}/api/recipes/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: listPlanIds }),
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then(d => {
        if (!alive) return;
        const have = new Set(getMyIngredients().map(x => String(x).trim()).filter(Boolean));
        const need = new Set<string>();
        (d.items || []).forEach((it: any) => {
          (it.ingredients || []).forEach((n: string) => {
            const name = String(n).trim();
            if (name && !have.has(name)) need.add(name);
          });
        });
        const list = [...need];
        setShoppingList(list);
        upsertListMemo(listRangeLabel, list);
      })
      .catch(() => { if (alive) setShoppingList([]); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listPlanKey, listRangeLabel]);

  /**
   * 장보기 목록에서 링크를 타고 나갔다 돌아오면 "사셨나요" 를 묻고, 그렇다고
   * 하면 곧장 내 냉장고에 담는다(2026-09-16, 실사용 요청). 재료마다 보관
   * 방법(냉동/냉장/실온)은 재료 사전 분류로 짐작한다 — 사진 인식처럼 LLM을
   * 매번 부르지 않고도 대부분 맞는 답을 낼 수 있고, 틀려도 냉장고 화면에서
   * 다른 재료처럼 바로 고칠 수 있어 위험이 적다.
   */
  const [weekCategoryMap, setWeekCategoryMap] = React.useState<CategoryMap>({});
  React.useEffect(() => { void loadIngredientCategoryMap().then(setWeekCategoryMap).catch(() => {}); }, []);

  /** 재료 하나를 샀다/취소했다로 표시한다. 첫 인자(`weekKey`)는 예전 주별 목록의 자취라 무시하고
   * 항상 목록 하나에 적용한다. 저장 효과가 돌기 전(첫 렌더 직후)일 수도 있어, 그 경우엔 방금 계산한
   * 목록으로 즉석에서 항목을 채워 넣는다 — 타이밍에 상관없이 항상 반영되게. */
  const setItemBought = React.useCallback((_weekKey: string, name: string, bought: boolean) => {
    setMemoHistory(prev => {
      let entry = prev[SHOPPING_LIST_KEY];
      if (!entry && shoppingList && shoppingList.length > 0) {
        entry = {
          weekKey: SHOPPING_LIST_KEY, rangeLabel: listRangeLabel, items: shoppingList,
          bought: [], updatedAt: new Date().toISOString(),
        };
      }
      if (!entry) return prev;
      const boughtSet = new Set(entry.bought);
      if (bought) boughtSet.add(name); else boughtSet.delete(name);
      const nextEntry: ShoppingMemoEntry = { ...entry, bought: [...boughtSet], updatedAt: new Date().toISOString() };
      return saveShoppingMemoHistory({ [SHOPPING_LIST_KEY]: nextEntry });
    });
  }, [shoppingList, listRangeLabel]);

  /** 화면에 그릴 장보기 목록. 방금 계산한 값을 그대로 믿는다(저장된 옛 내용이 아니라) — 그래야
   * 범위(scope)를 바꿔 목록이 비면 곧바로 "없음"으로 반영된다. 체크(샀어요)만 저장소에서 가져온다. */
  const listEntry = React.useMemo(() => {
    if (!shoppingList || shoppingList.length === 0) return null;
    return { rangeLabel: listRangeLabel, items: shoppingList, bought: memoHistory[SHOPPING_LIST_KEY]?.bought || [] };
  }, [shoppingList, listRangeLabel, memoHistory]);

  /** 링크를 누른 재료 — 탭에 돌아왔을 때 이 값이 있으면 "사셨나요" 를 묻는다.
   * 다른 이유로 탭을 벗어났다 돌아왔을 때는 물으면 안 되므로 ref 로 들고 있다가
   * 쓰고 나면 바로 비운다. 어느 **주**의 재료인지도 같이 들고 있어야
   * "지난 장보기" 탭에서 눌러도 그 주의 메모에 반영된다. */
  const pendingPurchaseRef = React.useRef<{ name: string; weekKey: string } | null>(null);
  const [confirmingPurchase, setConfirmingPurchase] = React.useState<{ name: string; weekKey: string } | null>(null);
  const [addingPurchase, setAddingPurchase] = React.useState(false);
  const [justAddedName, setJustAddedName] = React.useState<string | null>(null);

  React.useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !pendingPurchaseRef.current) return;
      setConfirmingPurchase(pendingPurchaseRef.current);
      pendingPurchaseRef.current = null;
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  React.useEffect(() => {
    if (!justAddedName) return;
    const t = setTimeout(() => setJustAddedName(null), 2600);
    return () => clearTimeout(t);
  }, [justAddedName]);

  /** 사전 분류로 보관 방법을 짐작한다 — 냉장 → 실온 → 냉동 순으로, 그 방법
   * 자체가 정의돼 있는 첫 번째 것. 대부분의 장보기 재료(신선식품)는 냉장이라
   * 냉장을 먼저 본다. */
  const guessStorageKind = (name: string): StorageKind => {
    const cat = weekCategoryMap[name];
    if (lookupShelfLifeDays(cat, 'fridge', name) != null) return 'fridge';
    if (lookupShelfLifeDays(cat, 'room', name) != null) return 'room';
    if (lookupShelfLifeDays(cat, 'frozen', name) != null) return 'frozen';
    return 'fridge';
  };

  const handleConfirmPurchase = async (bought: boolean) => {
    const pending = confirmingPurchase;
    if (!pending) return;
    const { name, weekKey } = pending;
    setConfirmingPurchase(null);
    if (!bought) return;
    setAddingPurchase(true);
    try {
      const kind = guessStorageKind(name);
      const today = new Date();
      const purchase = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`;
      const estimated = estimateExpiry(name, kind, purchase, weekCategoryMap);
      const boxes = readFridgeBoxes();
      const next: Record<StorageKind, FridgeItem[]> = {
        frozen: boxes.frozen || [], fridge: boxes.fridge || [], room: boxes.room || [],
      };
      const already = [...next.frozen, ...next.fridge, ...next.room].some(it => it.name === name);
      if (!already) {
        const newItem: FridgeItem = { id: `${name}-${Date.now()}`, name, purchase };
        if (estimated) newItem.estimatedExpiry = estimated;
        next[kind] = [...next[kind], newItem];
        try { localStorage.setItem('myfridge_ingredients', JSON.stringify(next)); } catch { /* 용량 초과 등 — 무시 */ }
        if (authUser?.id) {
          // 기기 목록을 통째로 올리지 않는다 — 서버 지금 목록에 이 재료만 더한다(utils/fridgeServer 설명).
          // source: 재료 기록에 "장보기에서 담음" 으로 남는다
          const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
          const saved = await saveFridgeChange(authUser.id, token, cur => {
            if ([...cur.frozen, ...cur.fridge, ...cur.room].some(it => it.name === name)) return null;
            return { ...cur, [kind]: [...cur[kind], newItem] };
          }, 'shopping');
          if (!saved) console.warn('[CookingCalendar] 구매 반영(서버) 실패 — 기기에는 남음');
        }
      }
      setItemBought(weekKey, name, true);
      setJustAddedName(name);
    } finally {
      setAddingPurchase(false);
    }
  };

  // ── 사용 가이드 13~15단계 ──────────────────────────────────
  // 냉장고요리 가이드 마지막(12단계, AI 챗봇)에서 `?fromGuide=true` 로 넘어온다.
  // 아래 로그인 여부 분기(early return)보다 **위**에 둔다 — 훅은 분기 뒤에 둘 수 없다.
  const [showGuide, setShowGuide] = React.useState(false);
  const [guideStep, setGuideStep] = React.useState(0);
  const guideStartedRef = React.useRef(false);
  const calendarGuideSteps = React.useMemo(() => [
    // 13) 「식단 짜기」 버튼(2026-11-06 부터 AI·무료 버튼이 하나로 합쳐졌다).
    {
      targetSelector: '[data-guide-target="weekly-ai-plan-button"]',
      message: '내 재료와 유통기한을 따져\n일주일 식단을 짜 드려요.\n조건을 말하면 AI가 맞춰 줘요.',
      position: 'bottom' as const,
    },
    // 14) 아래 요리 기록 달력(2026-10-22 추가)
    {
      targetSelector: '[data-guide-target="calendar-record-card"]',
      message: '완료·기록한 요리와 식단이\n이 달력에 모여요.\n월·주·일로 바꿔 볼 수 있어요.',
      position: 'top' as const,
    },
    // 15) 이번 달 목표(2026-10-22: 달력은 비로그인도 쓰는 화면이라 모두에게 보여 준다)
    {
      targetSelector: '[data-guide-target="calendar-goal-area"]',
      message: '이번 달 요리 목표를 세우고\n완료한 요리를 한눈에 모아 보세요.\n목표를 채우면 아낄 수 있는 금액도\n대략 계산해 드려요.\n\n가족 그룹이라면\n식구들과 함께 목표와 현황을\n공유할 수 있어요.',
      position: 'bottom' as const,
    },
  ], []);

  React.useEffect(() => {
    if (authLoading || guideStartedRef.current) return;
    if (new URLSearchParams(location.search).get('fromGuide') !== 'true') return;
    guideStartedRef.current = true;
    // 주소에서 표시를 지운다(새로고침해도 가이드가 또 뜨지 않게). 라우터 상태는
    // 건드리지 않아 이 효과가 다시 돌며 타이머를 끊는 일이 없다.
    window.history.replaceState({}, '', '/cooking-calendar');
    // 정리 함수로 타이머를 취소하지 않는다 — 한 번만 시작하도록 ref 로 막아 둬서,
    // StrictMode 가 효과를 두 번 돌리면 취소된 뒤 다시 걸 기회가 없다.
    setTimeout(() => { setGuideStep(0); setShowGuide(true); }, 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading]);

  /** 로그인했으면 마이페이지(16~18단계)로 잇고, 아니면 여기서 끝낸다. */
  const finishCalendarGuide = (goNext: boolean) => {
    setShowGuide(false);
    if (goNext && isLoggedIn) {
      setTimeout(() => navigate('/my-page?fromGuide=true'), 300);
      return;
    }
    markUsageGuideFinished();
  };

  const guideOverlay = (
    <GuideOverlay
      visible={showGuide}
      currentStep={guideStep}
      onPrevious={() => setGuideStep((s) => Math.max(0, s - 1))}
      onNext={() => {
        if (guideStep < calendarGuideSteps.length - 1) setGuideStep(guideStep + 1);
        else finishCalendarGuide(true);
      }}
      onClose={() => finishCalendarGuide(false)}
      steps={calendarGuideSteps}
      isLastStepConfirm={!isLoggedIn}
      totalSteps={usageGuideTotalSteps(isLoggedIn)}
      startStepOffset={USAGE_GUIDE_STEPS.myFridge + USAGE_GUIDE_STEPS.recipeList}
    />
  );

  if (authLoading) return null;

  // 비로그인이어도 달력·목록(일/주/월)은 **기기에 쌓인 완료·기록**만으로
  // 그대로 보여준다(2026-09-15, "크레딧으로 이미 막아 둔 AI와 달리 달력
  // 자체는 열어도 되지 않냐"는 지적). 그룹·목표·절약액처럼 계정이 있어야만
  // 뜻이 있는 기능만 아래에서 각각 로그인 유도로 남겨 둔다 — 화면 전체를
  // 막는 대신, 계정이 필요한 자리에서만 조용히 안내한다.

  const gridStart = startOfWeek(monthStart);
  // 그 달이 걸치는 **주 수만큼만** 그린다(4~6줄). 예전엔 늘 6줄(42칸)이라 5줄로 끝나는
  // 달도 다음 달 날짜 한 줄이 흐리게 더 붙어 있었다 — 세로로 44px 낭비
  // (2026-10-09 지적: 월 보기가 너무 높다).
  const weeksInMonth = Math.ceil((monthStart.getDay() + monthEnd.getDate()) / 7);
  const gridDays = Array.from({ length: weeksInMonth * 7 }, (_, i) => addDays(gridStart, i));


  // 하루 셀에 넣을 멤버별 점(최대 3명, 넘치면 +N)
  const renderDayDots = (dayEntries: CalendarEntry[]) => {
    const counts = new Map<number, number>();
    for (const e of dayEntries) counts.set(e.user_id, (counts.get(e.user_id) || 0) + 1);
    const uids = Array.from(counts.keys());
    const shown = uids.slice(0, 3);
    const extra = uids.length - shown.length;
    return (
      <span style={{ display: 'flex', gap: 2, alignItems: 'center', justifyContent: 'center' }}>
        {shown.map((uid) => (
          <span
            key={uid}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: 12,
              height: 12,
              borderRadius: 6,
              padding: '0 2px',
              fontSize: 8,
              fontWeight: 700,
              color: '#FFFFFF',
              background: colorForUser(uid, memberIds),
            }}
          >
            {(counts.get(uid) || 0) > 1 ? counts.get(uid) : ''}
          </span>
        ))}
        {/* 점은 "요리 수"가 아니라 "요리한 사람"이라 넘칠 때도 사람 수로 센다 */}
        {extra > 0 && <span style={{ fontSize: 9, color: 'var(--ink-500)' }}>+{extra}명</span>}
      </span>
    );
  };

  /* 장보기 메모 — 달력·목록이 담긴 카드와는 **완전히 다른 박스**로,
   * 제목("계획한 요리 장보기 메모")을 따로 달아 그 카드의 일부가 아니라
   * 화면의 독립된 한 구획임을 분명히 한다(2026-09-17, "박스 자체를
   * 분리하고 제목도 따로 달아야 한다"는 지적). 화면 맨 아래
   * (`<BottomNavBar>` 바로 위)에 **탭/보기 방식과 무관하게** 한 번만
   * 그린다. 안쪽 메모지에는 "계획한 요리 장보기"를 따로 안 적는다 —
   * 이 박스 제목과 겹쳐 보인다는 지적(2026-09-17)으로, 안쪽엔 실제
   * 날짜 범위·개수만 남긴다. */
  const diaryCardNode = (() => {
    const entry = listEntry;
    if (!entry || entry.items.length === 0) return null;
    const boughtSet = new Set(entry.bought);
    return (
      <div style={{
        margin: '16px 14px 14px', borderRadius: 14,
        border: '1px solid var(--line-200)', background: '#FFFFFF',
        padding: '14px 14px 16px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#1A1A1E' }}>
            장 봐야 할 재료
            <span style={{ marginLeft: 6, fontSize: 12, fontWeight: 500, color: 'var(--ink-500)' }}>
              계획한 요리 기준
            </span>
          </div>
        </div>
        {/* `key`를 페이지가 바뀔 때마다 바꿔서(주마다 다른 문자열) 리액트가
            이 div를 새로 만들게 한다 — 그래야 `memo-page-in` 애니메이션이
            페이지를 넘길 때마다 매번 재생된다. 이 박스가 달력과 완전히
            분리된 덕에, 화살표로 지난 주를 넘겨 보는 페이지네이션을 다시
            안전하게 쓸 수 있다(2026-09-17, "좌우로 넘길 수 있게 해 달라"). */}
        <div>
          <ShoppingMemoCard
            titleNode={(
              <>
                {entry.rangeLabel}
                <span> · {entry.items.length}개</span>
                {boughtSet.size > 0 && <span> · {boughtSet.size}개 샀어요</span>}
              </>
            )}
            items={entry.items}
            boughtSet={boughtSet}
            onCheckboxClick={(name, currentlyBought) => {
              if (currentlyBought) setItemBought(SHOPPING_LIST_KEY, name, false);
              else setConfirmingPurchase({ name, weekKey: SHOPPING_LIST_KEY });
            }}
            onLinkClick={(name) => {
              track('coupang_click', name);
              pendingPurchaseRef.current = { name, weekKey: SHOPPING_LIST_KEY };
            }}
          />
        </div>
        <div style={{ fontSize: 10, color: 'var(--ink-500)', marginTop: 7, lineHeight: 1.5, padding: '0 2px' }}>
          {COUPANG_NOTE}
        </div>
      </div>
    );
  })();

  return (
    // 모음 화면 = 옅은 회색 바탕 + 흰 카드(2026-11-06 규칙 — 마이페이지와 같다). 목록 화면(요즘인기·냉장고요리)은 흰 바탕.
    <div style={{ maxWidth: 480, margin: '0 auto', paddingTop: 72, paddingBottom: 84, background: 'var(--surface-sub)', minHeight: '100vh' }}>
      {/* 다른 그룹원이 완료·기록·즐겨찾기를 하면 이 화면 내용이 바뀌는데, 그걸
          보려면 예전엔 탭을 벗어났다 돌아오는 수밖에 없었다 — 당겨서
          새로고침으로 그 자리에서 바로 다시 불러올 수 있게 한다. */}
      <PullToRefresh onRefresh={loadCalendar}>
      {/* 비로그인 배너 — 마이페이지 최상단의 "로그인이 필요합니다" 배너와
          같은 모양(자리·여백·글자 크기·버튼)을 그대로 쓴다. 화면마다 문구·
          버튼이 제각각이면 "이 앱이 계정 얘기를 하고 있다"는 인식 자체가
          약해진다는 지적(2026-09-15) — 문구만 이 화면(달력·요리 계획) 얘기로
          바꾸고 나머지는 마이페이지와 통일한다. 한 번 보여 주고 끝내지
          않는다 — 이 기기에만 남는 기록이라 다른 기기로 바꾸면 사라진다는
          사실은 들어올 때마다 알아야 해서 접거나 닫지 않는다. */}
      {!isLoggedIn && (
        <section style={{
          margin: '0 14px 12px', padding: '18px 16px',
          display: 'flex', alignItems: 'center', gap: 12,
          background: 'var(--surface)', border: '1px solid var(--line-200)', borderRadius: 14,
        }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink-900)' }}>로그인이 필요합니다</div>
            <div style={{ fontSize: 13, color: 'var(--ink-500)', marginTop: 3, lineHeight: 1.45 }}>
              달력·요리 계획을 안전하게 관리하려면
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={() => navigate('/login')}>
            로그인
          </Button>
        </section>
      )}
      {/* 식단 추천 버튼 — 식단을 짜면 결과가 이 달력에 담기므로 여기가 제자리다.
          한때 내냉장고로 옮겼다가 "너무 숨어 있다"는 지적(2026-10-08)으로 되돌리고,
          대신 높이를 74→52px 로 줄였다. 임박 재료 카드는 내냉장고에 남는다. */}
      {/* 묶음 제목 — 마이페이지와 **같은 작은 회색 글자**다(2026-10-08 요청).
          이 화면도 성격이 다른 칸 셋(식단 추천 · 월 목표 · 요리 기록)이
          흰 박스로 줄줄이 놓여 있어 경계가 안 읽혔다. */}
      <div style={{ margin: '0 14px 8px' }}>
        <PlanButtons />
      </div>
      {/* 계획 목록을 여기 또 두지 않는다.
          바로 아래가 달력인데 그 위에 같은 내용을 줄로 늘어놓으면, 같은 것을
          두 번 읽게 되고 정작 달력은 화면 밖으로 밀린다. 계획은 달력 안에서
          — 월 보기는 도장, 주 보기는 카드, 일 보기는 그 날 카드로 — 보여 준다.
          (비로그인도 달력을 그대로 쓴다 — 위 배너로 계정이 없다는 것만
          알려 준다) */}

      {/* 월 목표는 **어느 탭에서 보든 같은 이야기**다. 목록 탭에서 감췄더니
          탭을 옮길 때마다 화면 윗동강이 통째로 사라졌다 — 무엇을 보든 이번 달
          목표는 이번 달 목표다. 아래 목록이 다른 기간을 볼 수 있다는 혼란은
          카드 제목이 `2026년 9월 목표` 라고 못 박아서 막는다. */}
      {/* 사용 가이드 15단계가 **월 목표 + 달력·목록 카드 전체**를 한 번에
          가리키려고 둘을 감싼다(모양에는 영향 없음). */}
      <div style={{ height: 6 }} />
      <div data-guide-target="calendar-goal-area">
      {(<>
      {/* 월 목표는 "이번 달" 이라는 더 큰 단위 얘기라, 일/주/월 중 무엇을 보고
          있든 항상 같은 값이어야 맞다 — 그래서 일/주/월 전환 버튼보다 위,
          가장 먼저 오는 자리에 두고 "몇 월 목표"인지 숫자로 못 박아 둔다.
          (전에는 이 아래 있어서 "왜 주간 보기에서도 월 목표가 나오지" 라는
          혼란이 있었음) */}
      {/* 목표 카드(2026-11-06 개편): **접힌 모습은 `M월 목표 N / M회` + 막대 + 인원 범례 + 달성률·절약액** 뿐이다.
          예전에는 제목·월별 기록 보기·목표 N회·목표수정이 한 줄에, 달성 문장·절약액·범례·자세히 보기가 세 줄에 있어서
          달력이 시작되기 전에 화면 대부분이 숫자였다. 월별 기록 보기·목표 수정·식구 수·1인 한 끼는 **펼쳤을 때** 보인다.
          제목 줄 전체가 펼침 버튼이다. */}
      <div style={{ margin: '0 14px', padding: '12px 14px', borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line-200)' }}>
        {/* 제목 줄(2026-11-06 되돌림): 접는 카드로 만들면서 월별 기록 보기·목표 수정을 펼침 안으로 넣었더니 「어디 있는지 애매하다」는 지적.
            원래 자리 그대로 — 왼쪽은 제목 옆 「월별 기록 보기」, 오른쪽은 목표 숫자 옆 ✎(목표 수정). 펼침은 아래 절약액 줄이 맡는다.
            줄 높이를 36px 로 고정하고 줄바꿈을 막는다(2026-11-06 지적: 연필을 누르는 순간 카드 높이가 달라졌다 — 수정 칸이 길어 줄이 꺾였다).
            수정 중에는 「월별 기록 보기」를 감춰 한 줄에 들어가게 한다. */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 36 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink-900)', whiteSpace: 'nowrap' }}>{new Date().getMonth() + 1}월 목표</span>
            {/* 지난 달들을 들여다보는 구멍. 목표는 이번 달 하나만 말하는데, 쌓인 것을 못 보면 목표를 세워 둔 보람이 없다. */}
            {isLoggedIn && !editingGoal && (
              <button
                type="button"
                onClick={() => setProgressOpen(true)}
                style={{
                  minHeight: 24, padding: '0 9px', borderRadius: 9999,
                  border: '1px solid var(--line-300)', background: 'var(--surface)',
                  fontSize: 11, fontWeight: 600, color: 'var(--ink-500)', cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                월별 기록 보기
              </button>
            )}
          </span>
          {editingGoal ? (
            // 무엇을 바꾸는 칸인지 글자로 적는다(2026-11-06 지적: 숫자 칸과 「적용」만 있어 무엇을 설정하는지 알 수 없었다).
            // 「이번 달 목표 [20] 회」 — 칸 앞뒤 글자가 문장이 되게. 고르지 않고 나가는 길(취소)도 둔다.
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-700)', whiteSpace: 'nowrap' }}>한 달</span>
              <input
                type="number"
                inputMode="numeric"
                aria-label="한 달 목표 횟수"
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveGoal();
                  if (e.key === 'Escape') setEditingGoal(false);
                }}
                // 칸을 벗어나면 그대로 저장한다(2026-10-08). [적용]을 찾아 눌러야만 반영되면, 숫자를 고쳐 놓고 딴 데를 누른 사람은 **고친 줄 알고 떠난다.**
                onBlur={() => handleSaveGoal()}
                autoFocus
                style={{ width: 52, height: 30, borderRadius: 6, border: '1px solid var(--line-300)', textAlign: 'center', fontSize: 14, fontWeight: 700 }}
              />
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-700)' }}>회</span>
              <button
                type="button"
                // blur 가 먼저 나가면 이 버튼이 사라져 클릭이 씹힌다.
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleSaveGoal}
                style={{ height: 30, padding: '0 12px', borderRadius: 8, fontSize: 12.5, fontWeight: 700, color: '#FFFFFF', background: 'var(--action)', border: 'none', cursor: 'pointer' }}
              >
                적용
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setEditingGoal(false)}
                style={{ height: 30, padding: '0 6px', border: 'none', background: 'transparent', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-500)', cursor: 'pointer' }}
              >
                취소
              </button>
            </span>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink-900)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {monthlyTotal} / {myGoal}회
              </span>
              {/* 목표 저장은 계정에 묶인 값이다(households/users 테이블) — 게스트는 고쳐도 저장할 곳이 없으니 로그인 유도로. */}
              <button
                type="button"
                aria-label={isLoggedIn ? '목표 횟수 수정' : '로그인하고 목표 설정'}
                onClick={() => {
                  if (!isLoggedIn) { navigate('/login'); return; }
                  setGoalInput(String(myGoal));
                  setEditingGoal(true);
                }}
                style={{
                  width: 36, height: 36, padding: 0, border: 'none', borderRadius: 10, background: 'transparent',
                  cursor: 'pointer', color: 'var(--ink-700)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <PencilIcon size={19} />
              </button>
            </span>
          )}
        </div>
        {/* 그룹이면 완료 횟수가 많은 사람부터 순서대로 색을 나눠 채운다.
            혼자면(그룹 아님) 단색 막대 그대로. */}
        <div style={{ display: 'flex', height: 8, borderRadius: 9999, background: 'var(--line-200)', overflow: 'hidden', marginTop: 10 }}>
          {isInHousehold ? (
            goalSegments.map((seg) => (
              <div
                key={seg.uid}
                style={{
                  height: '100%',
                  width: `${seg.pct}%`,
                  background: colorForUser(seg.uid, memberIds),
                  transition: 'width 0.2s ease',
                }}
              />
            ))
          ) : (
            <div style={{ height: '100%', width: `${groupAchievementRate}%`, background: 'var(--brand)', borderRadius: 9999, transition: 'width 0.2s ease' }} />
          )}
        </div>
        {/* 인원별 색 범례(왼쪽) + 달성률·절약액(오른쪽)을 **한 줄**에. 폭이 모자라면 오른쪽 묶음이 아랫줄로 내려간다. */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4, marginTop: 8 }}>
          {hasMemberLegend && goalSegments.map((seg) => (
            <span key={seg.uid} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--ink-700)' }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: colorForUser(seg.uid, memberIds), flexShrink: 0 }} />
              {nicknameById.get(seg.uid) || '?'} {seg.count}회
            </span>
          ))}
          <button
            type="button"
            onClick={() => setGoalCardExpanded((v) => !v)}
            aria-expanded={goalCardExpanded}
            style={{
              marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 3, padding: 0, border: 'none',
              borderRadius: 0, background: 'transparent', cursor: 'pointer', fontSize: 12, color: 'var(--ink-500)', whiteSpace: 'nowrap',
            }}
          >
            {groupAchievementRate}%
            {/* 아직 한 번도 안 했어도 **목표를 채우면 얼마인지**는 보여 준다. 0원만 띄우고 마는 건 아무 말도 안 하는 것과 같다. */}
            {monthlyTotal > 0 && (
              <> · 절약 약 <b style={{ color: 'var(--ink-900)' }}>{formatWonShort(estimatedSavings)}</b></>
            )}
            {monthlyTotal === 0 && myGoal > 0 && (
              <> · 목표 달성 시 <b style={{ color: 'var(--ink-900)' }}>{formatWonShort(goalSavings)}</b></>
            )}
            {/* 절약액이 어떻게 나온 건지(계산식 · 1인 한 끼 · 식구 수)는 이 줄을 누르면 펼쳐진다. */}
            <svg
              width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ink-500)"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden
              style={{ transform: goalCardExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }}
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </div>

        {goalCardExpanded && (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line-200)' }}>
            {/* 계산식과 값 고치기는 **접어 둔다.** 매번 읽을 문장이 아니고,
                한 끼 추정액·식구 수는 한 번 정해 두면 다시 손댈 일이 드물다.
                늘 펴 두면 정작 금액보다 이 줄이 길어서 눈이 그쪽으로 간다. */}
            {monthlyTotal > 0 && (
              <>
                {/* 어느 숫자가 어디서 왔는지 한 줄로 못 박는다. `× 6회` 만
                    적혀 있으면 목표 횟수인지 실제 횟수인지 알 수 없다. */}
                <div style={{ fontSize: 11.5, color: 'var(--ink-500)', lineHeight: 1.7 }}>
                  <b style={{ color: 'var(--ink-700)' }}>지금까지</b> 1인 한 끼 {formatWon(savingsPerMeal)}원 × 실제 완료 {monthlyTotal}회 × 식구 {familySize}명
                  {' = '}{formatWon(estimatedSavings)}원
                  {myGoal > 0 && (
                    <>
                      <br />
                      <b style={{ color: 'var(--ink-700)' }}>목표까지</b> 1인 한 끼 {formatWon(savingsPerMeal)}원 × 목표 {myGoal}회 × 식구 {familySize}명
                      {' = '}{formatWon(goalSavings)}원
                    </>
                  )}
                  <br />
                  외식·배달 대비 아낀 것으로 어림잡은 값이에요.
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0 10px' }}>
              {editingSavingsPerMeal ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 4px 0 10px', borderRadius: 9999, background: 'var(--surface)', border: '1px solid var(--ink-900)' }}>
                  <span style={{ fontSize: 11, color: 'var(--ink-500)' }}>1인 한 끼</span>
                  <input
                    type="number"
                    value={savingsPerMealInput}
                    onChange={(e) => setSavingsPerMealInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveSavingsPerMeal();
                      if (e.key === 'Escape') setEditingSavingsPerMeal(false);
                    }}
                    // 칸을 벗어나면 그대로 저장한다. 체크 버튼을 찾아 눌러야만
                    // 반영되면, 고쳐 놓고 딴 데를 눌렀을 때 말없이 사라진다.
                    // (버튼은 그대로 둔다 — 누르는 사람도 있다)
                    onBlur={() => handleSaveSavingsPerMeal()}
                    autoFocus
                    style={{ width: 56, height: 20, borderRadius: 5, border: '1px solid var(--line-300)', textAlign: 'center', fontSize: 11, padding: 0 }}
                  />
                  <button
                    type="button"
                    // blur 가 먼저 나가면 버튼이 사라져 클릭이 씹힌다.
                    onMouseDown={e => e.preventDefault()}
                    onClick={handleSaveSavingsPerMeal}
                    style={{ height: 22, padding: '0 8px', borderRadius: 6, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 700, color: '#FFFFFF', background: 'var(--action)', border: 'none', cursor: 'pointer' }}
                  >
                    <CheckIcon />
                    저장
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  // 한 끼 추정액도 계정(개인·그룹)에 저장되는 값이다. 게스트는
                  // 고쳐도 저장이 안 되니, 누르면 바로 로그인으로 보낸다.
                  onClick={() => {
                    if (!isLoggedIn) { navigate('/login'); return; }
                    setSavingsPerMealInput(String(savingsPerMeal));
                    setEditingSavingsPerMeal(true);
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 10px', borderRadius: 9999, fontSize: 11.5, fontWeight: 600, color: 'var(--ink-700)', background: 'var(--surface)', border: '1px solid var(--line-300)', cursor: 'pointer' }}
                >
                  1인 한 끼 {formatWon(savingsPerMeal)}원
                  {isLoggedIn && <span aria-hidden style={{ color: 'var(--ink-500)', display: 'inline-flex' }}><PencilIcon /></span>}
                </button>
              )}
              {editingFamilySize ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 4px 0 10px', borderRadius: 9999, background: 'var(--surface)', border: '1px solid var(--ink-900)' }}>
                  <span style={{ fontSize: 11, color: 'var(--ink-500)' }}>식구</span>
                  <input
                    type="number"
                    value={familySizeInput}
                    onChange={(e) => setFamilySizeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveFamilySize();
                      if (e.key === 'Escape') setEditingFamilySize(false);
                    }}
                    onBlur={() => handleSaveFamilySize()}
                    autoFocus
                    style={{ width: 36, height: 20, borderRadius: 5, border: '1px solid var(--line-300)', textAlign: 'center', fontSize: 11, padding: 0 }}
                  />
                  <button
                    type="button"
                    // blur 가 먼저 나가면 버튼이 사라져 클릭이 씹힌다.
                    onMouseDown={e => e.preventDefault()}
                    onClick={handleSaveFamilySize}
                    style={{ height: 22, padding: '0 8px', borderRadius: 6, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 700, color: '#FFFFFF', background: 'var(--action)', border: 'none', cursor: 'pointer' }}
                  >
                    <CheckIcon />
                    저장
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (!isLoggedIn) { navigate('/login'); return; }
                    setFamilySizeInput(String(familySize));
                    setEditingFamilySize(true);
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 10px', borderRadius: 9999, fontSize: 11.5, fontWeight: 600, color: 'var(--ink-700)', background: 'var(--surface)', border: '1px solid var(--line-300)', cursor: 'pointer' }}
                >
                  식구 {familySize}명
                  {isLoggedIn && <span aria-hidden style={{ color: 'var(--ink-500)', display: 'inline-flex' }}><PencilIcon /></span>}
                </button>
              )}
                </div>
              </>
            )}
            <div style={{ fontSize: 11, color: 'var(--ink-500)', lineHeight: 1.5 }}>
              {isInHousehold
                ? '매월 1일에 0%로 돌아가요. 그룹 공용 목표라 누가 바꿔도 모두에게 적용돼요.'
                : '매월 1일에 0%로 돌아가요.'}
            </div>
          </div>
        )}
      </div>

      </>)}

      {/* 목표 카드와 명확히 분리된 별도 카드에 캘린더를 담아, 모바일 화면에서
          두 영역이 붙어 보이지 않고 한 화면에 같이 들어오게 했다. */}
      <div style={{ height: 12 }} />
      <div data-guide-target="calendar-record-card" style={{ margin: '0 14px 0', borderRadius: 14, border: '1px solid var(--line-200)', background: '#FFFFFF', overflow: 'hidden' }}>
        {/* 화면을 **가르는** 자리라 탭으로 그린다.
            알약으로 뒀더니 아래 일/주/월 알약과 같아 보여서, 화면을 바꾸는
            것인지 결과를 좁히는 필터인지 구분이 안 됐다. 탭은 밑줄로 "지금
            여기 있다" 를 말한다.

            예전엔 여기에 [달력][내 요리][우리 식구 요리] 세 개가 나란히
            있었다. "달력→내 요리로 넘어가면 방금 보던 달력 얘기인 줄
            알았는데 완전히 다른 화면이 나온다"는 지적(2026-09-15)으로,
            "화면 방식"(달력/목록)과 "범위"(내 것/가족 전체)를 분리했다 —
            범위는 아래 별도 줄의 공용 토글로 옮김. */}
        <div style={{ display: 'flex', borderBottom: '1px solid var(--line-200)',
                      padding: '0 4px' }}>
          {([
            { key: 'calendar', label: '달력' },
            { key: 'list', label: '목록' },
          ] as const).map(({ key, label }) => {
            const on = mode === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setMode(key)}
                style={{
                  minHeight: 42, padding: '13px 14px', background: 'transparent',
                  border: 'none', marginBottom: -1,
                  fontSize: 14, fontWeight: on ? 700 : 500,
                  color: on ? '#1A1A1E' : 'var(--ink-500)', cursor: 'pointer',
                  position: 'relative',
                }}
              >
                {label}
                {on && (
                  <span aria-hidden style={{
                    position: 'absolute', left: 14, right: 14, bottom: 0,
                    height: 2, borderRadius: 2, background: '#1A1A1E',
                  }} />
                )}
              </button>
            );
          })}
        </div>

        {/* "누구 것을 볼지" — 달력이든 목록이든 공용. 그룹 소속일 때만
            보인다(혼자면 고를 게 없다).
            처음엔 [일][주][월]과 똑같은 낱개 알약 두 개로 만들었는데, 그
            아래 [일][주][월] 알약 세 개까지 겹쳐 "알약 버튼이 너무 많다"는
            지적(2026-09-15). 아래 완료·기록 토글과 같은 **미끄러지는
            테두리 상자** 모양으로 바꿔, 낱개 알약(기간 선택)과 시각적으로
            구분되게 했다. "내 것은 빼고" 체크박스도 줄바꿈 없이 같은 줄
            오른쪽에 두고, 옆의 건수 안내문("식구들이 한 게 아직 없어요" 등)은
            군더더기라 뺐다 — 체크박스 이름만으로 충분히 읽힌다. */}
        {isInHousehold && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px 0' }}>
            {/* 공용 부품으로 뺐다 — 마이페이지의 `나의 것만 / 우리 식구 모두` 가
                같은 모양을 써야 한다(2026-10-08). 설계 메모는 `SegmentedToggle`. */}
            <SegmentedToggle
              // 「내 것은 빼고」 체크박스를 셋째 칸으로(2026-11-06 요청). 체크박스는 「전체」일 때만 나타나 줄 모양이 바뀌었고, 무엇이 걸러지는지 이름이 안 보였다.
              // 안에서는 그대로 `scope` + `hideMine` 두 값이다 — 식구 것만 = 식구 전체 + 내 것 빼기.
              value={scope === 'mine' ? 'mine' : hideMine ? 'others' : 'household'}
              onChange={(key) => {
                setScope(key === 'mine' ? 'mine' : 'household');
                setHideMine(key === 'others');
                if (key !== 'mine') setListKind('done');
              }}
              // 기본값이 「우리 식구 전체」라 **그쪽이 앞**이다(2026-11-05 요청 — 처음 켜진 칸이 맨 왼쪽에).
              options={[
                { value: 'household' as const, label: '우리 식구 전체' },
                { value: 'mine' as const, label: '내 요리만' },
                { value: 'others' as const, label: '식구 것만' },
              ]}
            />
          </div>
        )}

        {/* 이전/다음 + 현재 범위 표시 + 월/주/일 선택. 목록은 전 기간이라 넘길 것이 없다.
            월·주·일은 **작은 선택**으로 접었다(2026-11-06) — 기본이 월이라 대부분은 안 건드리는데, 알약 세 개가 줄 하나를 통째로 차지했다.
            순서는 넓은 것부터(2026-10-15 사용자 요청: 일/주/월 → 월/주/일). */}
        <div style={{ display: mode === 'calendar' ? 'flex' : 'none',
                      alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 14px 0' }}>
          <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
          <button type="button" onClick={() => shiftAnchor(-1)} aria-label="이전" style={{ width: 44, height: 44, margin: '-6px 0', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1A1A1E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <span style={{ fontSize: 15, fontWeight: 700, color: '#1A1A1E', whiteSpace: 'nowrap' }}>
            {viewMode === 'month' && `${anchorDate.getFullYear()}년 ${anchorDate.getMonth() + 1}월`}
            {viewMode === 'week' && `${visibleRange.start} ~ ${visibleRange.end}`}
            {viewMode === 'day' && selectedDay}
          </span>
          <button type="button" onClick={() => shiftAnchor(1)} aria-label="다음" style={{ width: 44, height: 44, margin: '-6px 0', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1A1A1E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
          </button>
          </span>
        </div>

        {/* 그룹 요약 + 인원별 색 범례.
            **달력일 때만** 보인다 — 여기 말하는 "이 기간"은 지금 보고 있는
            일/주/월 범위(`visibleRange`)인데, 목록 탭은 그런 범위 개념이
            없다(전체 기간 + 기간 필터). 예전엔 `mode` 와 무관하게 그려서,
            목록 탭에도 이 박스가 뜨고 바로 아래 목록 자체의 "아직 만든 요리가
            없어요" 와 겹쳐 "안내문이 두 개"로 보였다(실사용 지적, 2026-09-15).
            같은 지적으로, 기록이 아예 없을 때는 달력에서도 이 박스를 뺀다 —
            일 보기 카드의 "이 날은 완료한 레시피가 없어요" 같은 빈 상태
            안내가 이미 따로 있어서, 0을 한 번 더 말할 필요가 없다. */}
        {mode === 'calendar' && summary.total > 0 && (
          <SummaryStrip
            style={{ margin: '8px 14px 0' }}
            total={summary.total}
            unit="회"
            people={isInHousehold && summary.byUser.size > 0
              ? orderForLegend(summary.byUser, meIdForLegend, memberIds).map(([uid, count]) => ({
                  key: uid, name: nicknameById.get(uid) || '?', n: count, color: colorForUser(uid, memberIds),
                }))
              : []}
          />
        )}

        {loading && <div style={{ textAlign: 'center', padding: 24, color: 'var(--ink-500)', fontSize: 13 }}>불러오는 중...</div>}
        {!loading && loadFailed && (
          <div role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '8px 16px', color: 'var(--ink-700)', fontSize: 13.5 }}>
            기록을 불러오지 못했어요
            <button type="button" onClick={() => void loadCalendar()} style={{ minHeight: 44, padding: '0 10px', border: 0, background: 'none', color: '#2C6BD6', fontSize: 13.5, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>다시 시도</button>
          </div>
        )}

        {/* 월 보기 */}
        {mode === 'calendar' && viewMode === 'month' && (
          <div style={{ padding: '12px 14px 14px' }}>
          {/* 표시가 무슨 뜻인지는 짧게만. 길게 설명할수록 오히려 안 읽힌다.
              전체 삭제는 이 줄 오른쪽에 둔다 — 달력 바로 위, 계획이 있을 때만
              보인다(실사용 요청: "하나씩 취소하는 건 너무 번거롭다", 2026-09-14). */}
          {plans.size > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 8 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ink-500)' }}>
                <HandCircle seed={0} width={20} style={{ flexShrink: 0 }} />
                요리 계획 있는 날
              </span>
              {/* 줄글 링크로 바꿨더니 "이게 뭔지, 누를 수 있는 건지 모르겠다"는
                  지적(2026-09-16)으로 버튼 모양으로 되돌린다. 다만 빨간
                  알약처럼 위험해 보이지는 않게 — "삭제" 위험성은 눌렀을 때
                  뜨는 확인창(빨간 버튼)이 이미 말해 주므로, 트리거 자체는
                  다른 보조 버튼과 같은 테두리 알약이면 충분하다. */}
              <button
                type="button"
                onClick={() => { setClearAllScope('mine'); setConfirmingClearAllPlans(true); }}
                style={{
                  flexShrink: 0, height: 24, padding: '0 8px', borderRadius: 9999,
                  border: '1px solid var(--line-300)', background: 'var(--surface)',
                  fontSize: 11, fontWeight: 600, color: 'var(--ink-700)', cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                요리 계획 전체 삭제
              </button>
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4, marginBottom: 2 }}>
            {WEEKDAY_LABELS.map((w) => (
              <div key={w} style={{ textAlign: 'center', fontSize: 11, color: 'var(--ink-500)', padding: '2px 0' }}>{w}</div>
            ))}
          </div>
          {/* 칸 높이를 정사각형(폭에 맞춰 ~45px)에서 **40px 고정**으로, 줄 간격 4→2px. */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', columnGap: 4, rowGap: 2 }}>
            {gridDays.map((d) => {
              const key = toDateKey(d);
              const inMonth = d.getMonth() === anchorDate.getMonth();
              const dayEntries = entriesByDay.get(key) || [];
              const isToday = key === toDateKey(new Date());
              const isSelected = key === selectedDay;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    // 날짜를 눌러도 **월 보기 그대로** 둔다 — 눌린 날이 강조되고 아래에 그날의 카드가 뜬다.
                    // 일·주로 바뀌는 건 위 [월][주][일]을 직접 눌렀을 때뿐이다(2026-11-05 요청).
                    setSelectedDay(key);
                    // 흐리게 보이는 앞·뒤 달 날짜를 누르면 그 달로 넘어간다(안 넘기면 선택한 날이 화면 밖 달에 가 있다)
                    if (!inMonth) setAnchorDate(d);
                  }}
                  aria-pressed={isSelected}
                  style={{
                    position: 'relative',
                    height: 40,
                    borderRadius: 10,
                    // 고른 날 표시: 예전엔 굵은 검정 테두리 상자(2px)였다 — 투박하다는 지적(2026-11-06). 이제 날짜 숫자 뒤의 노란 원이다.
                    border: 'none',
                    background: 'transparent',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 2,
                    cursor: 'pointer',
                    opacity: inMonth ? 1 : 0.35,
                  }}
                >
                  {/* 계획이 있는 날에는 날짜 숫자를 정원으로 감싼다. 완료
                      기록(채워진 점)과 겹쳐도 서로 안 가린다 — 하나는 숫자를
                      감싸고 하나는 그 아래 줄에 있다. */}
                  {plans.has(key) && (
                    <HandCircle
                      seed={d.getDate()}
                      width={32}
                      style={{
                        position: 'absolute', top: '50%', left: '50%',
                        marginTop: dayEntries.length > 0 ? -4 : 0,
                        transform: 'translate(-50%, -50%)',
                        pointerEvents: 'none',
                      }}
                    />
                  )}
                  <span style={{
                    width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    // 고른 날 = 옅은 회색 채운 원(2026-11-06: 노란색은 너무 튄다), 오늘 = 얇은 테두리 원 — 둘이 겹쳐도 구분된다.
                    background: isSelected ? 'var(--line-200)' : 'transparent',
                    boxShadow: isToday && !isSelected ? 'inset 0 0 0 1.5px var(--line-300)' : 'none',
                    fontSize: 13, fontWeight: isSelected || isToday || plans.has(key) ? 700 : 500,
                    color: '#1A1A1E', position: 'relative',
                  }}>{d.getDate()}</span>
                  {dayEntries.length > 0 && renderDayDots(dayEntries)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 달마다 누가 몇 번 했는지. 게이지 하나로는 "이번 달" 밖에 못 말한다. */}
      <Sheet
        open={progressOpen}
        onClose={() => setProgressOpen(false)}
        title="월별 기록"
        maxHeight="80dvh"
        dismissLabel="닫기"
      >
        {progress === null ? (
          <div style={{ padding: '20px 0', textAlign: 'center', fontSize: 13, color: 'var(--ink-500)' }}>
            불러오는 중...
          </div>
        ) : progress.months.length === 0 ? (
          <div style={{ padding: '20px 0', textAlign: 'center', fontSize: 13.5,
                        color: 'var(--ink-500)', lineHeight: 1.7 }}>
            아직 완료한 요리가 없어요.
            <br />
            레시피 카드의 <b>완료</b> 를 누르면 여기 쌓여요.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {progress.months.map(m => {
              const goal = progress.goal || 0;
              const pct = goal > 0 ? Math.min(100, Math.round((m.total / goal) * 100)) : 0;
              const hit = goal > 0 && m.total >= goal;
              const [yy, mm] = m.month.split('-');
              return (
                <div key={m.month} style={{
                  border: '1px solid var(--line-200)', borderRadius: 12, padding: '11px 12px',
                  background: 'var(--surface)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: '#1A1A1E' }}>
                      {Number(yy)}년 {Number(mm)}월
                    </span>
                    <span style={{ fontSize: 12.5, color: 'var(--ink-500)' }}>
                      <b style={{ color: hit ? '#3A6B2E' : '#1A1A1E', fontSize: 15 }}>{m.total}</b>
                      {goal > 0 && <> / {goal}회 · {pct}%</>}
                      {hit && <span style={{ color: '#3A6B2E', fontWeight: 700 }}> 달성</span>}
                    </span>
                  </div>

                  {/* 누가 얼마나 했는지를 **한 줄 막대**에 색으로 나눠 담는다.
                      숫자만 늘어놓으면 누가 많이 했는지 한눈에 안 들어온다. */}
                  {goal > 0 && (
                    <div style={{ display: 'flex', height: 8, borderRadius: 9999, marginTop: 7,
                                  background: 'var(--line-200)', overflow: 'hidden' }}>
                      {m.by.map((p, i) => (
                        <span
                          key={p.user_id}
                          style={{
                            width: `${Math.min(100, (p.n / goal) * 100)}%`,
                            background: MEMBER_COLORS[i % MEMBER_COLORS.length],
                            borderRight: i < m.by.length - 1 ? '1px solid var(--surface)' : undefined,
                          }}
                        />
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 7 }}>
                    {m.by.map((p, i) => (
                      <span key={p.user_id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4,
                                                     fontSize: 11.5, color: 'var(--ink-700)' }}>
                        <span aria-hidden style={{
                          width: 8, height: 8, borderRadius: 9999,
                          background: MEMBER_COLORS[i % MEMBER_COLORS.length],
                        }} />
                        {p.nickname || '이름 없음'} {p.n}회
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}

            {/* 있는 그대로 말한다. 지난달 목표를 저장하지 않으므로, 지난달
                달성률은 **지금 목표** 로 셈한 참고값이다. */}
            <div style={{ fontSize: 11, color: 'var(--ink-500)', lineHeight: 1.6, padding: '2px 2px 0' }}>
              지난 달들도 <b>지금 목표({progress.goal}회)</b> 기준으로 셈했어요.
              그때 목표가 달랐다면 참고만 해 주세요.
            </div>
          </div>
        )}
      </Sheet>

      {confirmingClearAllPlans && (
        <Dialog
          open
          onClose={() => setConfirmingClearAllPlans(false)}
          title="요리 계획을 전부 삭제할까요?"
          width={320}
          dismissLabel="아니요"
          actions={[{
            label: clearingAllPlans ? '삭제 중' : '전체 삭제',
            variant: 'danger',
            onClick: async () => {
              if (clearingAllPlans) return;
              setClearingAllPlans(true);
              try {
                if (clearAllScope === 'household') {
                  await clearAllHouseholdMealPlans();
                } else {
                  clearAllPlans();
                }
                setPlanVersion(v => v + 1);
                setConfirmingClearAllPlans(false);
              } finally {
                setClearingAllPlans(false);
              }
            },
          }]}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* 그룹 소속일 때만 고를 수 있다 — 혼자면 "내 것만"뿐이라 물을
                이유가 없다(2026-09-14, "그룹 전체를 지울지 선택하게 해 달라"는 요청). */}
            {isInHousehold && (
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                {([
                  { key: 'mine', label: '내 것만' },
                  { key: 'household', label: '우리 식구 전체' },
                ] as const).map(({ key, label }) => {
                  const on = clearAllScope === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setClearAllScope(key)}
                      style={{
                        minHeight: 36, padding: '8px 14px', boxSizing: 'border-box',
                        borderRadius: 9999, fontSize: 13, fontWeight: on ? 700 : 500,
                        cursor: 'pointer',
                        background: on ? 'var(--ink-900)' : 'var(--surface)',
                        color: on ? '#FFFFFF' : 'var(--ink-700)',
                        border: `1px solid ${on ? 'var(--ink-900)' : 'var(--line-300)'}`,
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
            <span style={{ wordBreak: 'keep-all' }}>
              {clearAllScope === 'household'
                ? '우리 식구 전체의 앞으로의 요리 계획을 지워요. 내가 한 게 아닌 몫은 그 사람에게 알림이 가서, 직접 되돌릴 수도 있어요.'
                : '앞으로 만들기로 한 내 요리 계획을 지워요. 되돌릴 수 없어요.'}
            </span>
          </div>
        </Dialog>
      )}

      {/* 주 보기 — 아래 여백을 준다. 마지막 요일 카드가 상자 테두리에 딱
          붙어 있으면 더 있는지 없는지 알 수 없고, 손가락으로 집기도 어렵다. */}
      {mode === 'calendar' && viewMode === 'week' && (
        <div style={{ padding: '12px 14px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(new Date(selectedDay)), i)).map((d) => {
            const key = toDateKey(d);
            const dayEntries = entriesByDay.get(key) || [];
            const isToday = key === toDateKey(new Date());
            const dayPlans = plans.get(key) || [];
            // 완료 기록이 없는 날만 **카드 모양**으로 크게 보여 준다 — 그 줄은
            // 통째로 "할 것" 이기 때문이다. 기록이 있는 날은 기록이 주인공이고,
            // 계획은 그 아래 한 줄로 덧붙인다.
            //
            // 전에는 기록이 하나라도 있으면 그 날 계획을 **아예 안 보여 줬다.**
            // "했다" 와 "할 것" 은 다른 이야기인데, 아침에 뭘 하나 만들어 두면
            // 저녁으로 짜 둔 것이 그대로 사라졌다.
            const planned = dayEntries.length === 0 ? dayPlans[0] : undefined;
            // 일 보기에는 있는 「계획 취소」·「완료 취소」가 주 보기에는
            // 없었다("일별에선 되는데 주별로 넘어가면 없어진다" — 실사용
            // 지적, 2026-09-15). 이 줄은 하루를 **한 줄로 요약**해서 보여주는
            // 자리라 여러 건이 섞여 있으면 어느 것을 취소하는 건지 모호하다
            // — 그래서 "무엇을 취소하는지 뻔한" 경우에만 버튼을 단다:
            // 계획 카드가 뜬 날은 그 계획, 완료 기록이 정확히 하나뿐인
            // 날은 그 기록. 그보다 많으면(하루 여러 건) 일 보기로 들어가야
            // 하나씩 고를 수 있다.
            const singleEntry = !planned && dayEntries.length === 1 ? dayEntries[0] : undefined;
            const singleEntryIsMine = singleEntry != null
              && authUser?.id != null && singleEntry.user_id === Number(authUser.id);
            const canCancelSingleEntry = singleEntry != null
              && (!authUser?.id || singleEntryIsMine || isInHousehold);
            return (
              <div
                key={key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 12,
                  // 점선 = 아직 안 한 것. 실선(완료 기록)과 눈으로 바로 갈린다.
                  border: planned ? `1px dashed ${PLAN_MARK_RING}` : '1px solid var(--line-200)',
                  background: planned ? '#FFFFFF' : (isToday ? 'var(--surface-sub)' : '#FFFFFF'),
                  // 눌러 고른 날 — 월 보기의 선택 칸(검은 테두리)과 같은 말
                  boxShadow: key === selectedDay ? '0 0 0 2px var(--ink-900)' : undefined,
                }}
              >
                <button
                  type="button"
                  onClick={() => setSelectedDay(key)}   // 일 보기로 넘기지 않는다 — 그 줄이 강조되고 아래에 그날의 카드가 뜬다(2026-11-05)
                  aria-pressed={key === selectedDay}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0,
                    border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
                  }}
                >
                  <span style={{
                    fontSize: 13, fontWeight: 700, width: 56, flexShrink: 0,
                    color: planned ? 'var(--ink-700)' : '#1A1A1E',
                  }}>
                    {WEEKDAY_LABELS[d.getDay()]} {d.getDate()}
                  </span>

                  {/* 계획한 날은 목록 줄이 아니라 **카드처럼** 보여 준다.
                      제목만 한 줄로 적어 두면 무슨 요리인지 안 그려져서,
                      "이 날 뭐 해 먹기로 했지" 를 또 눌러 봐야 했다. */}
                  {planned ? (
                    <>
                      {planned.thumbnail ? (
                        <img
                          src={getProxiedImageUrl(planned.thumbnail)}
                          alt=""
                          loading="lazy"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
                          style={{ width: 40, height: 40, borderRadius: 8, objectFit: 'cover',
                                   flexShrink: 0, background: 'var(--surface-sub)' }}
                        />
                      ) : (
                        <span aria-hidden style={{
                          width: 40, height: 40, borderRadius: 8, flexShrink: 0,
                          background: 'var(--surface-sub)', display: 'inline-flex',
                          alignItems: 'center', justifyContent: 'center', fontSize: 15,
                        }}>🍽</span>
                      )}
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{
                          display: 'block', fontSize: 12.5, color: '#1A1A1E', fontWeight: 600,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>{planned.title}</span>
                        <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-700)', marginTop: 2 }}>
                          {/* 하루에 여러 끼면 그렇다고 말해 준다. 첫 줄만 보여
                              주고 입 다물면 나머지를 짜 둔 걸 잊는다. */}
                          만들기로 한 요리
                          {dayPlans.length > 1 && ` 외 ${dayPlans.length - 1}개`}
                        </span>
                      </span>
                    </>
                  ) : (
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{
                        display: 'block', fontSize: 12.5,
                        color: dayEntries.length ? 'var(--ink-700)' : 'var(--ink-500)',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}>
                        {dayEntries.length > 0
                          ? dayEntries.map((e) => e.title).join(', ')
                          : '기록 없음'}
                      </span>
                      {dayPlans.length > 0 && (
                        <span style={{
                          display: 'block', fontSize: 11, color: 'var(--ink-700)', marginTop: 2,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          만들기로 한 것: {dayPlans[0].title}
                          {dayPlans.length > 1 && ` 외 ${dayPlans.length - 1}개`}
                        </span>
                      )}
                    </span>
                  )}
                  {dayEntries.length > 0 && renderDayDots(dayEntries)}
                </button>
                {planned && (
                  <button
                    type="button"
                    onClick={() => setConfirmingPlan(planned)}
                    aria-label={`${planned.title} 계획 취소`}
                    style={{
                      flexShrink: 0, height: 28, padding: '0 10px', borderRadius: 9999,
                      border: '1px solid #D8C27A', background: '#FFFFFF',
                      fontSize: 11.5, fontWeight: 700, color: 'var(--ink-700)', cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    계획 취소
                  </button>
                )}
                {canCancelSingleEntry && singleEntry && (
                  <button
                    type="button"
                    onClick={() => setConfirmingCompletedDelete(singleEntry)}
                    aria-label={singleEntryIsMine || !authUser?.id ? '완료 취소' : `${singleEntry.nickname}님 완료 취소`}
                    style={{
                      flexShrink: 0, height: 28, padding: '0 10px', borderRadius: 9999,
                      border: '1px solid var(--line-300)', background: 'var(--surface-sub)',
                      fontSize: 11.5, fontWeight: 700, color: '#B03A28', cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    완료 취소
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 목록 보기 — 여태 만든 것을 최신순으로 죽 훑는다. 전 기간이다. */}
      {mode === 'list' && (
        <div style={{ padding: '12px 14px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* 줄이 끝없이 이어지면 이 화면을 벗어나는 데만 한참 걸린다.
              머리(고르개)는 고정하고 **목록만** 정해진 높이 안에서 스크롤한다. */}
          {/* 완료와 기록은 둘 다 "요리 이력" 이지만 다른 것이다 —
              완료는 만든 사실, 기록은 남긴 메모. 같은 자리에서 갈라 본다. */}
          {/* 한 상자 안에서 **미끄러지는** 토글. 알약 두 개로 뒀더니 화면 어디를
              봐도 알약이라 지루했고, 둘이 한 쌍이라는 것도 안 보였다. 여기서는
              둘 중 하나를 고르는 것이므로 테두리를 같이 쓰는 편이 맞다. */}
          {/* 즐겨찾기가 더해져 고르개가 길어졌다 — 폰 폭에서 기간 버튼이 카드 밖으로 밀려나므로 자리가 없으면 다음 줄로 */}
          {/* 위계(2026-11-05 요청): ① 기간 → ② 그 기간의 요약(총 N회·사람별) → ③ 완료·기록·즐겨찾기 → ④ 목록.
              예전엔 종류 알약이 맨 위, 기간이 그 옆이라 「무엇을 볼지」가 「언제부터 언제까지」보다 앞섰다.
              기간은 **무슨 날짜인지 글자로** 적는다 — 「기간 전체」만으로는 언제부터인지 안 읽혔다. */}
          {/* 기간 **상태(날짜 글자)와 선택(드롭다운)을 한 줄**에(2026-11-06 요청). 목록 영역에 토글이 너무 많았다 —
              범위 3칸 + 기간 4칸 + 종류 3칸 — 기간은 선택지가 넷뿐이고 자주 안 바꾸니 작은 드롭다운 하나로 접는다.
              드롭다운은 앱 공통 `MenuSelect`(알약·선 화살표)를 다시 그려 쓴다. */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 2px 2px', minHeight: 28 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-700)', fontVariantNumeric: 'tabular-nums' }}>
              {listPeriodText || '기간을 골라 주세요'}
            </span>
            <MenuSelect
              ariaLabel="기간"
              align="right"
              value={span}
              onChange={v => setSpan(v)}
              options={[
                { value: 'all' as const, label: '전체' },
                { value: '365' as const, label: '최근 1년' },
                { value: '90' as const, label: '최근 3개월' },
                { value: 'custom' as const, label: '직접 선택' },
              ]}
            />
          </div>

          {/* 직접 고르는 자리. 퀵 버튼으로 안 되는 구간(작년 여름 같은)이 있다.
              고친 값은 **[적용]** 을 눌러야 반영된다 — 시작일만 고른 순간
              "그날부터 오늘까지" 로 한 번 조회되는 중간 결과는 아무도 원한 적 없다. */}
          {span === 'custom' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 2px 8px',
                          flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-700)' }}>기간</span>
              <DatePickerField
                value={draft.from}
                onChange={v => setDraft(d => ({ ...d, from: v }))}
                placeholder="시작일"
                // `DatePickerField` 기본값이 minHeight 34 라 height 만으로는 안 낮아진다.
                style={{ flex: 1, minWidth: 96, minHeight: 28, height: 28, padding: '0 10px' }}
              />
              <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>~</span>
              <DatePickerField
                value={draft.to}
                onChange={v => setDraft(d => ({ ...d, to: v }))}
                placeholder="종료일"
                // `DatePickerField` 기본값이 minHeight 34 라 height 만으로는 안 낮아진다.
                style={{ flex: 1, minWidth: 96, minHeight: 28, height: 28, padding: '0 10px' }}
              />
              <button
                type="button"
                disabled={!dirty}
                onClick={() => setRange(draft)}
                style={{
                  // 34 → 28. 같은 줄의 날짜 칸·위쪽 배지와 키를 맞춘다(2026-10-09).
                  height: 28, padding: '0 12px', borderRadius: 8, border: 'none',
                  background: dirty ? '#1A1A1E' : 'var(--line-200)',
                  color: dirty ? '#FFFFFF' : 'var(--ink-500)',
                  fontSize: 12.5, fontWeight: 700, cursor: dirty ? 'pointer' : 'default',
                  flexShrink: 0,
                }}
              >
                적용
              </button>
            </div>
          )}

          {/* 이 안내는 **기간을 고르는 줄 바로 아래**다(2026-10-09 지적) —
              요약 줄 아래에 있으면 무엇에 대한 안내인지 한참 찾는다. */}
          {/* 기간 이름은 이제 드롭다운에 보인다 — 직접 고른 기간만 날짜를 따로 적는다.
              `아직 적용 안 됐어요` 를 **이 줄 옆에** 둔다(2026-10-09 지적). 전에는
              날짜 줄 안에 있어서, 폭이 모자라면 그 줄이 두 줄로 늘어나며 **안내가
              위아래로 쪼개졌다.** 안 눌렀다는 말은 경고라 **빨강**으로 적는다
              (노란색은 이 앱의 브랜드색이라 경고로 안 읽힌다). */}
          {span === 'custom' && (!(range.from || range.to) || dirty) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 6,
                          fontSize: 11.5, color: 'var(--ink-500)', padding: '0 2px 4px' }}>
              {!(range.from || range.to) && <span>기간을 골라 [적용]을 눌러 주세요.</span>}
              {dirty && (
                <span style={{ color: '#C4342B', fontWeight: 700 }}>아직 적용 안 됐어요</span>
              )}
            </div>
          )}

          {/* 요약은 **기간을 고르는 줄 다음**이다(2026-10-09 지적) — 무엇을
              기준으로 센 숫자인지 먼저 보여 주고 그 결과를 아래에 둔다.
              전에는 기간 고르개와 「기간 선택」 날짜 줄 사이에 끼어 있었다. */}
          {listSummary && listSummary.total > 0 && (
            // 혼자면 「나 N회」는 총계와 같은 말이라 식구 그룹일 때만 사람별로
            <SummaryStrip
              total={listSummary.total}
              unit={listSummary.unit}
              people={isInHousehold ? listSummary.people.map(p => ({ key: p.key, name: p.name, n: p.n, color: p.color })) : []}
            />
          )}

          {/* 완료·기록·즐겨찾기 — 요약 **아래**(위 요약은 여기서 고른 종류의 숫자다). 위 `월 / 주 / 일` 과 같은 알약 배지(2026-10-09 요청).
              건수는 라벨 옆 배지 안에 적는다. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '2px 2px 2px' }}>
            <PillSelect
              value={listKind}
              onChange={(v) => setListKind(v)}
              options={[
                { value: 'done' as const, label: '완료', badge: listEntries?.length },
                { value: 'write' as const, label: '기록', badge: listRecorded?.length },
                { value: 'favorite' as const, label: '즐겨찾기', badge: listFavorites?.length },
              ]}
            />
          </div>

          {/* 범위(내 것만/가족 전체) + "내 것은 빼고" 는 이제 위쪽 탭 바로
              아래 공용 토글로 옮겼다(2026-09-15) — 여기 따로 두면 같은
              선택이 두 군데 있는 꼴이라 없앤다. */}
          {/* 줄이 끝없이 이어지면 이 화면을 벗어나는 데만 한참 걸린다.
              머리(고르개)는 고정하고 목록만 정해진 높이 안에서 스크롤한다. */}
          {/* 아래쪽에 여백을 준다. 마지막 카드가 스크롤 경계에 딱 붙어 있으면
              더 있는지 없는지 알 수가 없고, 손가락으로 집기도 어렵다. */}
          <div style={{ maxHeight: '58vh', overflowY: 'auto', display: 'flex',
                        flexDirection: 'column', gap: 8, paddingRight: 2,
                        paddingBottom: 14 }}>
          {listKind === 'write' || listKind === 'favorite' ? (() => {
            // 기록과 즐겨찾기는 모양이 같다(레시피 목록) — 같은 줄로 그리고 글자만 바꾼다
            const isFav = listKind === 'favorite';
            const items = isFav ? listFavorites : listRecorded;
            return items === null ? (
              <div style={{ padding: '24px 4px', textAlign: 'center',
                            fontSize: 13, color: 'var(--ink-500)' }}>
                불러오는 중이에요...
              </div>
            ) : items.length === 0 ? (
              <div style={{ padding: '24px 4px', textAlign: 'center',
                            fontSize: 13.5, color: 'var(--ink-500)', lineHeight: 1.7 }}>
                {isFav
                  // 식구가 없으면(비회원·그룹 없는 회원) 범위 토글이 안 보여 'household' 에 머문다 — 「식구들…」 대신 내 문구로(2026-11-08)
                  ? (scope === 'household' && isInHousehold ? '식구들이 즐겨찾기한 레시피가 아직 없어요.' : '아직 즐겨찾기한 레시피가 없어요.')
                  : (scope === 'household' && isInHousehold ? '식구들의 기록은 아직 모으지 않아요.' : '아직 기록한 레시피가 없어요.')}
                <br />
                레시피에서 <b>{isFav ? '즐겨찾기' : '기록'}</b>{isFav ? '를' : '을'} 누르면 여기 쌓여요.
              </div>
            ) : (
              items.map((r: any) => {
                // 그룹 전체 보기에서는 이 기록을 누가 남겼는지(레시피 하나에
                // 여러 명일 수 있음) 서버가 개인별 id까지는 안 준다 —
                // "내 요리만" 볼 때만(그러면 이 목록 자체가 전부 내 것) 지울 수
                // 있게 한다(위 handleDeleteRecorded 주석 참고).
                const canDeleteRecorded = !isInHousehold || scope === 'mine';
                return (
                <div
                  key={r.id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    padding: '9px 12px', borderRadius: 12,
                    border: '1px solid var(--line-200)', background: '#FFFFFF',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => openCookMode({ id: r.id, title: r.title, link: r.link })}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0,
                      border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
                    }}
                  >
                    {r.thumbnail ? (
                      <img
                        src={getProxiedImageUrl(r.thumbnail)}
                        alt=""
                        loading="lazy"
                        onError={ev => { (ev.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
                        style={{ width: 40, height: 40, borderRadius: 8, objectFit: 'cover',
                                 flexShrink: 0, background: 'var(--surface-sub)' }}
                      />
                    ) : (
                      <span aria-hidden style={{
                        width: 40, height: 40, borderRadius: 8, flexShrink: 0,
                        background: 'var(--surface-sub)', display: 'inline-flex',
                        alignItems: 'center', justifyContent: 'center', fontSize: 15,
                      }}>&#127869;</span>
                    )}
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{
                        display: 'block', fontSize: 13, color: '#1A1A1E', fontWeight: 600,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}>{r.title}</span>
                      {/* 누구 기록인지 안 적으면 식구 탭에서 내 것인지 남의 것인지
                          구분이 안 된다. */}
                      {scope === 'household' && Array.isArray(r.acted_by) && r.acted_by.length > 0 && (
                        <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-500)', marginTop: 2 }}>
                          {r.acted_by.join(', ')}
                        </span>
                      )}
                    </span>
                  </button>
                  {canDeleteRecorded && (
                    <KebabMenu
                      ariaLabel={`${r.title} 더보기`}
                      items={[{
                        label: isFav ? '즐겨찾기 해제' : '기록 취소',
                        danger: true,
                        onClick: () => setConfirmingRecordedDelete({ id: r.id, title: r.title, kind: isFav ? 'favorite' : 'write' }),
                      }]}
                    />
                  )}
                </div>
                );
              })
            );
          })() : listEntries === null ? (
            <div style={{ padding: '24px 4px', textAlign: 'center',
                          fontSize: 13, color: 'var(--ink-500)' }}>
              불러오는 중이에요...
            </div>
          ) : listEntries.length === 0 ? (
            <div style={{ padding: '24px 4px', textAlign: 'center',
                          fontSize: 13.5, color: 'var(--ink-500)', lineHeight: 1.7 }}>
              {scope === 'household' && hideMine ? (
                <>식구들이 만든 요리가 아직 없어요.
                <br />
                지금까지의 완료는 전부 <b>내가</b> 한 거예요.</>
              ) : (
                <>아직 만든 요리가 없어요.
                <br />
                레시피에서 <b>완료</b>를 누르면 여기 쌓여요.</>
              )}
            </div>
          ) : (
            [...listEntries]
              .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
              .map((e, i, arr) => {
                // 같은 날이 이어지면 날짜를 한 번만 찍는다. 매 줄에 같은 날짜가
                // 박히면 다른 날인 줄 알고 다시 읽게 된다.
                const first = i === 0 || arr[i - 1].day !== e.day;
                // 일 보기와 같은 규칙 — 내 것이거나, 같은 그룹이면 대신
                // 취소할 수 있다(당사자 알림 + 복구 가능, 서버 처리).
                const isMine = authUser?.id != null ? e.user_id === Number(authUser.id) : e.user_id === GUEST_USER_ID;   // 비회원 기록은 모두 내 것
                const canCancel = !authUser?.id || isMine || isInHousehold;
                // 직접 적은 기록(수동 기록)은 레시피가 없어 조리 순서 시트를 열 곳이 없다.
                const hasRecipe = e.entry_type !== 'manual' && e.recipe_id != null;
                return (
                  <div key={e.day + '-' + (e.entry_type === 'manual' ? 'm' + e.manual_log_id : e.recipe_id) + '-' + i}>
                    {first && (
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-500)',
                                    margin: i === 0 ? '0 0 6px' : '10px 0 6px', padding: '0 2px' }}>
                        {e.day}
                      </div>
                    )}
                    <div
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                        padding: '9px 12px', borderRadius: 12,
                        border: '1px solid var(--line-200)', background: '#FFFFFF',
                        boxSizing: 'border-box',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => { if (hasRecipe) openCookMode({ id: e.recipe_id as number, title: e.title }); }}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0,
                          border: 'none', background: 'none', padding: 0,
                          cursor: hasRecipe ? 'pointer' : 'default', textAlign: 'left',
                        }}
                      >
                        {e.thumbnail ? (
                          <img
                            src={getProxiedImageUrl(e.thumbnail)}
                            alt=""
                            loading="lazy"
                            onError={ev => { (ev.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
                            style={{ width: 40, height: 40, borderRadius: 8, objectFit: 'cover',
                                     flexShrink: 0, background: 'var(--surface-sub)' }}
                          />
                        ) : (
                          <span aria-hidden style={{
                            width: 40, height: 40, borderRadius: 8, flexShrink: 0,
                            background: 'var(--surface-sub)', display: 'inline-flex',
                            alignItems: 'center', justifyContent: 'center', fontSize: 15,
                          }}>&#127869;</span>
                        )}
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{
                            display: 'block', fontSize: 13, color: '#1A1A1E', fontWeight: 600,
                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                          }}>{e.title}</span>
                          <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-500)', marginTop: 2 }}>
                            {formatTime(e.created_at)}
                            {isInHousehold && e.nickname ? ` · ${e.nickname}` : ''}
                          </span>
                        </span>
                        {isInHousehold && (
                          <span aria-hidden style={{
                            width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                            background: colorForUser(e.user_id, memberIds),
                          }} />
                        )}
                      </button>
                      {canCancel && (
                        <KebabMenu
                          ariaLabel={`${e.title} 더보기`}
                          items={[{
                            label: isMine || !authUser?.id ? '완료 취소' : `${e.nickname}님 완료 취소`,
                            danger: true,
                            onClick: () => setConfirmingCompletedDelete(e),
                          }]}
                        />
                      )}
                    </div>
                  </div>
                );
              })
          )}
          </div>
        </div>
      )}

      {/* 일 보기 */}
      {/* 고른 날의 카드 — 일 보기뿐 아니라 **월·주 보기에서도** 날짜를 누르면 이 자리에 뜬다(2026-11-05 요청: 날짜를 눌러도 일 보기로
          넘어가지 말고, 아래에 그날 계획한 요리·한 요리를 카드로). 월·주에서는 어느 날인지 머리글을 붙이고 위에 구분선을 둔다. */}
      {mode === 'calendar' && (
        // 고른 날 영역은 위 달력의 **아래 층**이다(2026-11-06 지적: 위는 월 달력, 아래는 일별 내용인데 하위라는 게 안 드러난다).
        // 같은 흰 상자에 구분선 하나만 있었다 → 옅은 회색 판으로 깔고, 카드는 그 위에 흰색으로 올려 「달력 아래 펼쳐진 그날」로 읽히게 한다.
        <div style={{
          padding: '14px 14px 16px',
          background: 'var(--surface-sub)',
          borderTop: '1px solid var(--line-200)',
          display: 'flex', flexDirection: 'column', gap: 10,
        }}>
        {(() => {
          const sd = new Date(`${selectedDay}T00:00:00`);
          const doneCount = (entriesByDay.get(selectedDay) || []).length;
          const planCount = (plans.get(selectedDay) || []).length;
          return (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 800, color: '#1A1A1E' }}>
                  {sd.getMonth() + 1}월 {sd.getDate()}일 ({WEEKDAY_LABELS[sd.getDay()]})
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 2 }}>
                  {doneCount === 0 && planCount === 0
                    ? '기록된 요리가 없어요'
                    : [doneCount > 0 ? `한 요리 ${doneCount}개` : '', planCount > 0 ? `할 요리 ${planCount}개` : ''].filter(Boolean).join(' · ')}
                </div>
              </div>
              {/* 수동 기록 추가 — 예전엔 월/주/일 줄 오른쪽에 있었다. 기록하는 날은 **고른 날**이라 그 날 머리글 옆이 제자리다. 게스트는 로그인부터 안내한다. */}
              <button
                type="button"
                onClick={() => {
                  if (!isLoggedIn) { navigate('/login'); return; }
                  setManualLogDate(selectedDay);
                  setManualLogTitle('');
                  setManualLogForUserId(authUser?.id ? Number(authUser.id) : null);
                  setManualLogOpen(true);
                }}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4, height: 28, padding: '0 11px',
                  borderRadius: 9999, border: '1px solid var(--line-300)', background: 'var(--surface)',
                  fontSize: 12, fontWeight: 600, color: 'var(--ink-700)', cursor: 'pointer',
                  whiteSpace: 'nowrap', flexShrink: 0,
                }}
              >
                <PlusIcon /> 이 날 요리 기록하기
              </button>
            </div>
          );
        })()}
        {/* 아래 여백 0 이면 카드가 여러 개일 때 마지막 카드가 바깥 상자 밑선에 붙었다(2026-10-15) */}
          {/* 이 날의 **계획**. 완료 기록과 섞지 않고 위에 따로 둔다 —
              "할 것" 과 "했다" 는 다른 이야기다. */}
          {/* "만들기로 한 요리" 카드를 볼 수 있는 곳엔 취소도 있어야 한다.
              예전엔 계획을 지우려면 그 레시피 상세(`PlanThisDay`)로 다시
              들어가 날짜를 다시 눌러야 했는데, 여기(캘린더)에서 계획이
              보이는데 정작 여기서는 못 지웠다("취소하는 기능이 어디에도
              없다" — 실사용 지적, 2026-09-12). */}
          {(plans.get(selectedDay) || []).map((planned) => {
            const isMinePlan = planned.userId === meIdForPlans;
            return (
              <div
                key={`${planned.recipeId}-${planned.userId}`}
                style={{
                  display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px',
                  borderRadius: 12, border: '1px dashed var(--ink-300)', background: '#FFFFFF',
                }}
              >
                <button
                  type="button"
                  onClick={() => openCookMode({
                    id: planned.recipeId, title: planned.title, link: planned.link,
                  })}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0,
                    border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
                  }}
                >
                  {planned.thumbnail && (
                    <img
                      src={getProxiedImageUrl(planned.thumbnail)}
                      alt=""
                      loading="lazy"
                      onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                      style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }}
                    />
                  )}
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: 'var(--ink-700)' }}>
                      만들기로 한 요리
                      {/* 계획도 이제 서버에 있어 그룹원 것이 섞여 보일 수 있다 —
                          누구 것인지 밝힌다(2026-09-14). 이름만 글자로 붙어 있어
                          다른 화면(완료 기록 등)의 색 배지와 안 맞는다는
                          지적(2026-09-16) — 같은 `colorForUser` 점을 붙여
                          한눈에 "이 사람 색이구나" 알아볼 수 있게 맞춘다. */}
                      {isInHousehold && !isMinePlan && (
                        <>
                          <span aria-hidden style={{
                            width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
                            background: colorForUser(planned.userId, memberIds),
                          }} />
                          {planned.nickname}
                        </>
                      )}
                    </span>
                    <span style={{
                      display: '-webkit-box', fontSize: 13.5, fontWeight: 600, color: '#1A1A1E',
                      lineHeight: 1.4, overflow: 'hidden', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                    }}>{planned.title}</span>
                    <span style={{ display: 'block', fontSize: 11.5, fontWeight: 700, color: 'var(--ink-700)', marginTop: 3 }}>
                      조리 순서 보기 ›
                    </span>
                  </span>
                </button>
                {/* 완료 기록과 같은 이유로, 같은 그룹이면 서로의 계획도 대신
                    취소할 수 있다(2026-09-14, 당사자에게 알림 + 복구 가능).
                    글자 알약 → `⋯` 메뉴(2026-11-06): 거의 안 누르는 기능이 카드에서 제일 눈에 띄었다. */}
                <KebabMenu
                  ariaLabel={`${planned.title} 더보기`}
                  items={[{ label: '계획 취소', danger: true, onClick: () => setConfirmingPlan(planned) }]}
                />
              </div>
            );
          })}


          {(entriesByDay.get(selectedDay) || []).length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--ink-500)', fontSize: 13 }}>
              이 날은 완료한 레시피가 없어요.
            </div>
          ) : (
            (entriesByDay.get(selectedDay) || []).map((e, i) => {
              const isManual = e.entry_type === 'manual';
              const dateKey = isManual ? `manual-${e.manual_log_id}` : `${e.recipe_id}-${e.user_id}`;
              const isMine = authUser?.id != null ? e.user_id === Number(authUser.id) : e.user_id === GUEST_USER_ID;   // 비회원 기록은 모두 내 것
              // 완료·수동 기록 모두, **같은 그룹이면 대신 지울 수 있다**(대리
              // 삭제 + 당사자 알림, 2026-09-14). 날짜 수정은 내 것만(그대로).
              // 게스트(계정 없음)는 그룹이 있을 수 없으니 `isMine`이 항상
              // false다 — 그렇다고 취소 버튼 자체를 못 보게 하면 안 된다.
              // 기기에 남은 완료는 전부 이 게스트 것이므로 무조건 취소 가능.
              const canManage = !authUser?.id || isMine || isInHousehold;
              const isEditing = editingDateKey === dateKey;
              return (
              <div
                key={`${dateKey}-${i}`}
                // 고치는 중에는 날짜칸 + 저장 + 취소가 한 줄에 다 들어가지 않는다.
                // 셋을 오른쪽에 밀어 넣으면 가운데 칸이 눌려 **닉네임이 줄바꿈**된다.
                // 줄바꿈을 허용해 편집칸을 통째로 아랫줄로 내린다(아래 flexBasis).
                style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, padding: '10px 12px', borderRadius: 12, border: '1px solid var(--line-200)', background: 'var(--surface)' }}
              >
                {/* 일별 보기의 완료 기록은 누르면 아무 일도 없었다 — 주·월 보기와 위
                    「만들기로 한 요리」는 레시피 시트가 열리는데 여기만 빠져 있었다
                    (2026-10-15 실사용 보고). 썸네일·제목을 누르면 같은 시트를 연다.
                    직접 기록은 원문 레시피가 없어 열 것이 없다. */}
                <button
                  type="button"
                  disabled={isManual || e.recipe_id == null}
                  onClick={() => {
                    if (!isManual && e.recipe_id != null) openCookMode({ id: e.recipe_id as number, title: e.title });
                  }}
                  aria-label={isManual ? undefined : `${e.title} 레시피 보기`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0,
                    border: 'none', background: 'none', padding: 0, textAlign: 'left',
                    cursor: isManual || e.recipe_id == null ? 'default' : 'pointer', color: 'inherit',
                  }}
                >
                {isManual ? (
                  // 수동 기록은 원문이 없어 썸네일이 없다 — 같은 자리를 옅은
                  // 채우기로 채워 목록 정렬이 흔들리지 않게 한다.
                  <div style={{
                    width: 52, height: 52, borderRadius: 10, flexShrink: 0,
                    background: 'var(--surface-sub)', display: 'flex', alignItems: 'center',
                    justifyContent: 'center', color: 'var(--ink-500)', fontSize: 10, fontWeight: 700,
                  }}>
                    직접 기록
                  </div>
                ) : (
                <img
                  src={getProxiedImageUrl(e.thumbnail || '')}
                  alt=""
                  style={{ width: 52, height: 52, borderRadius: 10, objectFit: 'cover', flexShrink: 0, background: 'var(--surface-sub)' }}
                />
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#1A1A1E', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {e.title}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                    {isInHousehold && (
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: colorForUser(e.user_id, memberIds), flexShrink: 0 }} />
                    )}
                    {/* 닉네임이 길어도 두 줄이 되지 않게. 칸이 좁아지면 말줄임한다 —
                        시간과 이름이 위아래로 갈라지면 한 사람의 정보로 안 읽힌다. */}
                    <span style={{ fontSize: 12, color: 'var(--ink-500)', minWidth: 0,
                                   overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {formatTime(e.created_at)}
                      {isInHousehold ? ` · ${e.nickname}` : ''}
                    </span>
                  </div>
                </div>
                </button>
                {/* 완료 버튼을 실제로 요리한 날 바로 안 누르면 캘린더에 엉뚱한
                    날짜로 찍힌다 — 내가 완료한 기록만 날짜를 고칠 수 있게 한다.
                    삭제는 **같은 그룹이면 서로 대신할 수 있다** — 식구가
                    로그인을 안 해 뒀어도 완료 기록을 남기거나 잘못된 걸 지워
                    줄 수 있어야 한다는 요청(2026-09-14). 대신 지우면 당사자에게
                    알림이 가고 복구할 수 있다(서버 처리). */}
                {canManage && (
                  isEditing ? (
                    <div style={{
                      // 한 줄을 통째로 쓴다 — 위 칸(제목·닉네임)을 건드리지 않는다.
                      display: 'flex', alignItems: 'center', gap: 6,
                      flexBasis: '100%', justifyContent: 'flex-end', marginTop: -4,
                    }}>
                      {/* 시스템 달력 대신 우리 달력 */}
                      <DatePickerField
                        value={dateInput}
                        onChange={setDateInput}
                        maxDate={new Date()}
                        placeholder="날짜"
                        style={{ height: 28, borderRadius: 6, border: '1px solid var(--ink-900)', fontSize: 12 }}
                      />
                      {/* 체크 표시만 있는 노란 사각형은 **아무 말도 하지 않는다.**
                          날짜를 고른 뒤 "이걸 누르면 저장되는가" 를 짐작하게
                          만들면 안 된다 — 무엇을 하는 버튼인지 글자로 적는다. */}
                      <button
                        type="button"
                        onClick={() => handleSaveCompletedDate(e)}
                        disabled={savingDate}
                        style={{ height: 26, padding: '0 10px', borderRadius: 6, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 700, color: '#FFFFFF', background: 'var(--action)', border: 'none', cursor: savingDate ? 'default' : 'pointer', opacity: savingDate ? 0.6 : 1 }}
                      >
                        <CheckIcon />
                        {savingDate ? '저장 중' : '저장'}
                      </button>
                      {/* 잘못 눌러 편집으로 들어온 사람에게 나갈 길을 준다.
                          저장 말고는 빠져나올 방법이 없으면, 고칠 마음이 없어도
                          아무 날짜나 저장하게 된다. */}
                      <button
                        type="button"
                        onClick={() => setEditingDateKey(null)}
                        style={{ height: 26, padding: '0 8px', borderRadius: 6, flexShrink: 0, fontSize: 11.5, fontWeight: 600, color: 'var(--ink-500)', background: 'transparent', border: 'none', cursor: 'pointer' }}
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    // 「완료일자 수정」「완료 취소」 글자 알약 둘 → `⋯` 메뉴(2026-11-06 — 완료 취소 버튼이 매력 없다는 지적).
                    // 잘못 등록한 완료 기록을 지우는 길이 조리 상세 시트 안에만 있어 너무 숨어 있다는 지적(2026-09-13)으로
                    // 카드에 바로 둔 것이므로, 카드 오른쪽 메뉴에는 그대로 있다.
                    <KebabMenu
                      ariaLabel={`${e.title} 더보기`}
                      items={[
                        ...(isMine && !isManual
                          ? [{ label: '완료일자 수정', onClick: () => { setDateInput(e.day); setEditingDateKey(dateKey); } }]
                          : []),
                        {
                          label: isMine || !authUser?.id ? '완료 취소' : `${e.nickname}님 완료 취소`,
                          danger: true,
                          onClick: () => setConfirmingCompletedDelete(e),
                        },
                      ]}
                    />
                  )
                )}
              </div>
              );
            })
          )}

        </div>
        )}

        {/* 장보기 링크 타고 나갔다 돌아왔을 때 뜨는 "사셨나요" — 위 장보기
            목록에서 링크를 누르면 새 탭이 열리고 이 탭은 그대로 있다가,
            탭이 다시 보이는(visibilitychange) 순간 뜬다. */}
        {confirmingPurchase && (
          <Dialog
            open
            onClose={() => handleConfirmPurchase(false)}
            title={`${confirmingPurchase.name} 사셨나요?`}
            width={300}
            dismissLabel="아니요"
            actions={[{
              label: addingPurchase ? '담는 중' : '네, 샀어요',
              onClick: () => handleConfirmPurchase(true),
            }]}
          >
            <span style={{ wordBreak: 'keep-all' }}>
              오늘 날짜로 내 냉장고에 바로 담아요.
              <br />
              보관 방법은 재료에 맞춰 정할게요.
            </span>
          </Dialog>
        )}
        {justAddedName && (
          <div style={{
            position: 'fixed', left: '50%', bottom: 96, transform: 'translateX(-50%)',
            zIndex: 'var(--z-toast)' as any, background: '#1A1A1E', color: '#FFFFFF',
            padding: '10px 18px', borderRadius: 9999, fontSize: 13, fontWeight: 700,
            whiteSpace: 'nowrap', boxShadow: '0 8px 20px rgba(0,0,0,.25)',
          }}>
            {justAddedName}이(가) 내 냉장고에 추가되었어요
          </div>
        )}
        {/* 계획·완료·기록 삭제 확인창 — 일 보기뿐 아니라 주 보기·목록 탭에서도
            "계획 취소"/"완료 취소"/"기록 취소" 버튼으로 띄운다. 예전엔 이
            다이얼로그들이 일 보기 블록 안에 있어서 다른 화면에서 누르면
            상태만 켜지고 아무것도 안 뜨는 문제가 있었다(바로 아래 "수동으로
            기록 추가"와 같은 원인, 2026-09-15) — viewMode·mode 와 무관하게
            항상 렌더되도록 밖으로 뺐다. */}
        {confirmingPlan && (
          <Dialog
            open
            onClose={() => setConfirmingPlan(null)}
            title="계획을 취소할까요?"
            width={320}
            dismissLabel="아니요"
            actions={[{
              label: '취소하기',
              variant: 'danger',
              onClick: async () => {
                // **이 계획 자신의 날짜**로 지운다 — 예전엔 `selectedDay`(일
                // 보기가 지금 보여주는 날)를 썼는데, 주 보기에서 그 날로
                // 들어가지 않고 바로 "계획 취소"를 누르면 엉뚱한 날짜의
                // 계획이 지워질 뻔했다(2026-09-15, 주 보기에도 취소 버튼을
                // 다는 과정에서 발견).
                await deleteMealPlanFor(confirmingPlan.userId, confirmingPlan.date, confirmingPlan.recipeId);
                setPlanVersion(v => v + 1);
                setConfirmingPlan(null);
              },
            }]}
          >
            <span style={{ wordBreak: 'keep-all' }}>
              <b>{confirmingPlan.title}</b>{eulReul(confirmingPlan.title)} 만들기로 한 계획을 지워요.
              {/* 게스트는 `meIdForPlans` 가 null이라 항상 "다른 사람 것" 으로
                  잘못 판정돼(-1 !== null) 본인 계획인데도 "나님에게 알림이…"
                  라고 뜰 뻔했다(2026-09-15) — 로그인 상태에서만 이 문구를 본다. */}
              {' '}{!!authUser?.id && confirmingPlan.userId !== meIdForPlans && `${confirmingPlan.nickname}님에게 알림이 가고, 되돌릴 수 있어요.`}
            </span>
          </Dialog>
        )}

        {confirmingCompletedDelete && (
          <Dialog
            open
            onClose={() => setConfirmingCompletedDelete(null)}
            title="완료 기록을 삭제하시겠습니까?"
            width={320}
            dismissLabel="아니요"
            actions={[{
              label: deletingCompleted ? '삭제 중' : '삭제하기',
              variant: 'danger',
              onClick: handleDeleteCompleted,
            }]}
          >
            <span style={{ wordBreak: 'keep-all' }}>
              <b>{confirmingCompletedDelete.title}</b>
              {eulReul(confirmingCompletedDelete.title)}
              {' '}{confirmingCompletedDelete.entry_type === 'manual' ? '기록을' : '완료한 기록을'} 지워요.
              {' '}{!authUser?.id || confirmingCompletedDelete.user_id === Number(authUser.id)
                ? '되돌릴 수 없어요.'
                : `${confirmingCompletedDelete.nickname}님에게 알림이 가고, 되돌릴 수 있어요.`}
            </span>
          </Dialog>
        )}

        {confirmingRecordedDelete && (
          <Dialog
            open
            onClose={() => setConfirmingRecordedDelete(null)}
            title={confirmingRecordedDelete.kind === 'favorite' ? '즐겨찾기를 해제할까요?' : '기록을 삭제하시겠습니까?'}
            width={320}
            dismissLabel="아니요"
            actions={[{
              label: confirmingRecordedDelete.kind === 'favorite'
                ? (deletingRecorded ? '해제 중' : '해제하기')
                : (deletingRecorded ? '삭제 중' : '삭제하기'),
              variant: 'danger',
              onClick: handleDeleteRecorded,
            }]}
          >
            <span style={{ wordBreak: 'keep-all' }}>
              <b>{confirmingRecordedDelete.title}</b>
              {confirmingRecordedDelete.kind === 'favorite'
                ? <>{eulReul(confirmingRecordedDelete.title)} 즐겨찾기에서 빼요. 레시피에서 다시 누르면 돌아와요.</>
                : <>{eulReul(confirmingRecordedDelete.title)} 남긴 기록을 지워요. 되돌릴 수 없어요.</>}
            </span>
          </Dialog>
        )}

        {/* "수동으로 기록 추가" 팝업 — 일/주/월 어디서든 누를 수 있는 버튼(위
            [일][주][월] 옆)인데, 이 팝업이 일 보기 블록 안에 갇혀 있어서
            주/월 보기에서 누르면 **아무 일도 안 일어났다**(실사용 지적,
            2026-09-15). viewMode 와 무관하게 항상 렌더되도록 밖으로 뺐다. */}
        {manualLogOpen && (
          <Dialog
            open
            onClose={() => setManualLogOpen(false)}
            title="완료 기록 추가"
            width={320}
            dismissLabel="취소"
            actions={[{
              label: savingManualLog ? '추가 중' : '추가하기',
              onClick: handleAddManualLog,
            }]}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'left' }}>
              <div style={{ fontSize: 12.5, color: 'var(--ink-500)', wordBreak: 'keep-all' }}>
                앱에 없던 요리도, 만든 것을 텍스트로 짧게 기록해놔요.
              </div>
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-700)', marginBottom: 6 }}>날짜</div>
                <DatePickerField
                  value={manualLogDate}
                  onChange={setManualLogDate}
                  maxDate={new Date()}
                  placeholder="날짜"
                  style={{ height: 40, borderRadius: 8, border: '1px solid var(--line-300)', fontSize: 13, width: '100%', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-700)', marginBottom: 6 }}>무엇을 만들었나요</div>
                <input
                  type="text"
                  value={manualLogTitle}
                  onChange={ev => setManualLogTitle(ev.target.value)}
                  placeholder="예: 김치찌개"
                  maxLength={100}
                  style={{ height: 40, borderRadius: 8, border: '1px solid var(--line-300)', fontSize: 13, width: '100%', boxSizing: 'border-box', padding: '0 10px' }}
                />
              </div>
              {/* 그룹 소속일 때만 — 요리는 식구가 했는데 로그인은 다른 사람이
                  해 뒀을 수 있다(실사용 요청, 2026-09-14). 본인 몫이 아니면
                  당사자에게 알림이 간다. */}
              {isInHousehold && householdMembers.length > 1 && (
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-700)', marginBottom: 6 }}>누가 한 요리인가요</div>
                  <select
                    value={manualLogForUserId ?? ''}
                    onChange={ev => setManualLogForUserId(Number(ev.target.value))}
                    style={{ height: 40, borderRadius: 8, border: '1px solid var(--line-300)', fontSize: 13, width: '100%', boxSizing: 'border-box', padding: '0 10px', background: 'var(--surface)' }}
                  >
                    {householdMembers.map(m => (
                      <option key={m.id} value={m.id}>
                        {authUser?.id != null && m.id === Number(authUser.id) ? `${m.nickname}(나)` : m.nickname}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </Dialog>
        )}

        {/* 장보기 메모 — 달력·목록 탭이 담긴 카드 밖, 화면 맨 끝에 탭/보기
            방식과 무관하게 항상 하나만 둔다. 위 `diaryCardNode` 설명 참고
            (2026-09-17, "달력의 기간 선택 영역 안에 있으니 자꾸 그것과
            엮여 보인다"는 지적).
            **일 보기에서는 숨긴다** — 메모는 "한 주" 단위라 하루만 보고 있을 때는
            의미가 없고 화면만 길어진다(2026-09-20). 주·월 보기에서만 보인다.
            **목록 탭에서도 숨긴다** — 목록은 지나간 것(완료·기록·즐겨찾기)을 훑는 자리라 앞으로 할 일(장보기)이
            끼면 어색하다는 지적(2026-10-06). 달력 탭에서만. */}
        {mode === 'calendar' && viewMode !== 'day' && diaryCardNode}
      </div>

      {/* 쿠팡 배너 — 화면 **맨 끝**, 달력 카드 **바깥**. 2026-09-22 에 월 목표 카드 바로 아래(화면 가운데)로 올렸더니
          목표 카드와 달력 사이에 광고가 끼어 "엄청 헷갈린다"는 지적(2026-09-26)으로 다시 맨 아래로. 위 내용과 넉넉히 띄운다. */}
      <div style={{ margin: '40px 14px 0' }}>
        <CoupangDynamicBanner height={50} style={{ marginBottom: 8 }} />
      </div>
      </div>
      </PullToRefresh>

      <BottomNavBar activeTab="cooking-calendar" />
      {guideOverlay}
    </div>
  );
};

export default CookingCalendar;
