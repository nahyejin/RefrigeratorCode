import React, { useEffect, useRef, useState } from 'react';
import { track } from '../utils/track';
import { openLoginGate } from '../utils/loginGate';
import { applyUsage, refreshUsage, spendOptimistically, usageHeaders } from '../utils/usage';
import { UsageLine, useIsAdmin, useUsage } from './UsageMeter';
import VoiceInputButton from './ui/VoiceInputButton';
import ChatText from './ui/ChatText';
import { UtensilsIcon, ChefHatIcon, CalendarCheckIcon, SearchIcon, RefrigeratorIcon, MenuIcon, PlusIcon, TrashIcon } from './ui/Icons';
import { useLocation, useNavigate } from 'react-router-dom';
import StepLoading from './StepLoading';
import ChatRecipeList from './ChatRecipeList';
import { openCookMode } from '../utils/cookMode';
import RecipeActCard, { type RecipeActState } from './RecipeActCard';
import SortChoiceCard, { type SortChoiceState, type SortOption } from './SortChoiceCard';
import { proposeRecipeActs, type ServerAct } from '../utils/recipeTool';
import MealPlanCard, { type MealPlanState } from './MealPlanCard';
import { planDates, planInputs } from '../utils/planTool';
import { toDateKey } from '../utils/mealPlan';
import FridgeChangeCard, { type FridgeCardState } from './FridgeChangeCard';
import { proposeFridgeChanges } from '../utils/fridgeTool';

const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  'https://refrigeratorcode-production.up.railway.app';

const STORAGE_FRIDGE = 'myfridge_ingredients';
const STORAGE_THREADS = 'cookmatch_chat_threads';
const HISTORY_RETENTION_DAYS = 30;
const MAX_STORED_THREADS = 30;

/** 맨 위 앱 머리줄(GNB) 높이. 쿡 AI 화면은 그 바로 아래부터 그린다. */
const TOP_NAV_HEIGHT = 56;
// 서버가 AI 를 두 번 부르므로 보통 5~15초. 이보다 오래 소식이 없으면 멈춘 것으로 보고 끊는다(끊지 않으면 「거의 다 됐어요」 카드가 영원히 남는다).
const CHAT_TIMEOUT_MS = 60_000;

/**
 * 관리자용 진단 줄(2026-12-20 「간단한 질문도 30초 넘게 걸린다」 — 어디서 걸리는지 로그를 못 보는 폰에서 바로 가르려고).
 * 폰이 잰 전체 시간과 서버가 안에서 잰 시간을 나란히 둔다. 전체 − 서버가 크면 서버 밖(대기·네트워크), 서버 쪽 AI 가 크면 AI 가 느린 것이다.
 */
function timingLine(clientSec: number, server: unknown): string {
  const t = server && typeof server === 'object' ? (server as Record<string, number>) : null;
  if (!t || t.total == null) return `전체 ${clientSec.toFixed(1)}초`;
  const parts = [`서버 ${t.total}초`];
  if (t.ai1 != null) parts.push(`AI ${t.ai1}초`);
  if (t.ddl != null && t.ddl >= 0.5) parts.push(`첫 준비 ${t.ddl}초`);
  if (t.credit != null) parts.push(`크레딧 ${t.credit}초`);
  if (t.attach != null) parts.push(`기록 ${t.attach}초`);
  if (t.db_n != null) parts.push(`DB연결 ${t.db_n}번 ${t.db_s}초`);
  if (t.search != null) parts.push(`검색 ${t.search}초`);
  if (t.ai2 != null) parts.push(`AI 고르기 ${t.ai2}초`);
  return `전체 ${clientSec.toFixed(1)}초 (${parts.join(' · ')})`;
}

/**
 * 새 대화 첫 화면에 **보여만 주는** 할 수 있는 일 네 가지(2026-12-18). 누르는 카드가 아니다 — 눌렀더니 아래 칩만 뜬다는 지적이 있었다.
 * 어떻게 말하면 되는지 실제 말투 예시로 알려 주고, 시작은 아래 입력칸에서 한다.
 */
const CAPABILITIES: { key: string; title: string; hint: string; Icon: React.FC<{ size?: number; strokeWidth?: number }> }[] = [
  { key: 'find', title: '요리 찾기', hint: '안 매운 두부 요리 알려 줘', Icon: SearchIcon },
  { key: 'fridge', title: '냉장고 정리', hint: '두부랑 계란 넣어 줘', Icon: RefrigeratorIcon },
  { key: 'coach', title: '요리 물어보기', hint: '감자조림 간장 줄여도 돼?', Icon: ChefHatIcon },
  { key: 'plan', title: '식단 짜기', hint: '일주일 식단 짜 줘', Icon: CalendarCheckIcon },
];

/**
 * 입력창 위 **추천 질문 칩**(2026-12-18 사용자: 「질문마다 추천 질문이 계속 하단에 나오게 — 처음 들어왔을 때도, 대화를 이어갈 때도」).
 * 누르면 그 말을 바로 보낸다(크레딧은 직접 쓴 질문과 같다). 서버가 방금 답에 맞춰 준 `follow_ups` 가 있으면 그것을, 없으면 아래 기본 칩을 쓴다.
 */
const START_QUESTIONS = [
  '안 매운 두부 요리 알려 줘',
  '유통기한 임박한 재료로 뭐 해 먹지?',
  '일주일 식단 짜 줘',
  '두부랑 계란 넣어 줘',
];
const FOLLOW_UP_FALLBACK = ['다른 요리도 보여 줘', '더 간단한 걸로 골라 줘', '국물 있는 걸로 보여 줘'];

/**
 * `/api/chat` 의 진행 상황 스트림(NDJSON)을 읽는다(2026-12-18 사용자: 「지금 무슨 일을 하는지 사실 그대로」).
 * 한 줄에 JSON 하나 — `{type:'stage', text}` 가 몇 번 오고, 마지막에 `{type:'result', status, data}` 한 번.
 * 옛 서버(스트림을 모르는)는 그냥 JSON 한 덩어리를 주므로 그것도 받는다. 스트림을 못 읽는 웹뷰면 끝까지 받은 뒤 한꺼번에 읽는다.
 */
async function readChatResponse(
  response: Response,
  onStage: (text: string) => void,
): Promise<{ status: number; data: any }> {
  const type = response.headers.get('content-type') || '';
  if (!type.includes('x-ndjson')) {
    return { status: response.status, data: await response.json() };
  }
  let result: { status: number; data: any } | null = null;
  const handle = (line: string) => {
    const text = line.trim();
    if (!text) return;
    let msg: any;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.type === 'stage' && typeof msg.text === 'string') onStage(msg.text);
    else if (msg.type === 'result') result = { status: Number(msg.status) || 200, data: msg.data };
  };
  const reader = response.body?.getReader?.();
  if (!reader) {
    (await response.text()).split('\n').forEach(handle);
  } else {
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        handle(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    handle(buf);
  }
  if (!result) throw new TypeError('답이 중간에 끊겼어요');
  return result;
}

/** 지나간 단계는 「…하는 중이에요」 를 「…했어요」 로 바꿔 보여 준다. */
function doneText(text: string): string {
  const table: [string, string][] = [
    ['이해하는 중이에요', '이해했어요'],
    ['찾는 중이에요', '찾았어요'],
    ['고르는 중이에요', '골랐어요'],
    ['정리하는 중이에요', '정리했어요'],
    ['맞춰 보는 중이에요', '맞춰 봤어요'],
    ['쓰는 중이에요', '썼어요'],
  ];
  for (const [from, to] of table) if (text.endsWith(from)) return text.slice(0, -from.length) + to;
  return text.replace(/는 중이에요$/, ' 끝');
}

const iconButtonStyle: React.CSSProperties = {
  width: 44, height: 44, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer',
  color: 'var(--ink-900)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
};

/** 대화 목록을 날짜로 묶는다(오늘 / 어제 / 지난 7일 / 이전). 이미 최신순으로 정렬돼 있다. */
function groupThreads(list: ChatThread[]): { label: string; items: ChatThread[] }[] {
  const day = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const today = day(Date.now());
  const out: { label: string; items: ChatThread[] }[] = [];
  for (const t of list) {
    const diff = Math.round((today - day(t.updatedAt)) / 86400000);
    const label = diff <= 0 ? '오늘' : diff === 1 ? '어제' : diff <= 7 ? '지난 7일' : '이전';
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(t);
    else out.push({ label, items: [t] });
  }
  return out;
}

/** 첫 진입 시 보여주는 예시 질문 (맛 / 냉장고 / 대상 / 목적 / 상황을 고루 커버). 8개는 알약 더미로 보여 5개로 줄였다(2026-11-06). */
const SUGGESTIONS = [
  '오늘 매운 거 먹고 싶어',
  '있는 재료로 뭐 해먹을 수 있어?',
  '아이가 잘 먹는 반찬 알려줘',
  '다이어트 중인데 뭐 먹지?',
  '15분이면 되는 자취 요리',
];

type ChatRecipe = {
  id: number;
  title: string;
  /**
   * **왜 이 카드가 골라졌는지** 한 줄.
   *
   * 서버가 후보를 넉넉히 뽑아 LLM 에게 "질문에 실제로 맞는 것만 골라라" 라고
   * 시키면서 같이 받아 온 말이다. 없을 수도 있다(LLM 호출이 실패하면 예전처럼
   * 낱말 점수 순서로 나간다).
   */
  reason?: string;
  thumbnail: string;
  platform: string;
  link: string;
  match_rate: number;
  used_ingredients?: string;
};

type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  recipes?: ChatRecipe[];
  /**
   * **왜 이렇게 골랐나**(2026-11-06). 서버가 실제로 쓴 조건을 그대로 적어 보낸다 — 답 맨 아래에 작게 붙는다.
   * `considered` = 검색이 추려 LLM 에게 넘긴 후보 수, `picked` = 내보낸 수.
   */
  basis?: { considered: number; picked: number; lines: string[] } | null;
  /**
   * 무엇에 대한 답인가.
   *
   * 이 대화창은 레시피만 받는 곳이 아니다 — 요리하다 막혀서 묻기도 하고,
   * 앱을 어떻게 쓰는지 묻기도 한다. 다 레시피 검색으로 받으면 엉뚱한 목록이
   * 뜨고, 두어 번 헛물을 켠 사람은 다시 안 연다.
   */
  intent?: 'recipe' | 'cooking' | 'app' | 'fridge' | 'recipe_act' | 'meal_plan' | 'recipe_ask' | 'other';
  /** 「두부 넣어 줘」 같은 냉장고 바꾸기 제안의 확인 카드. 사용자가 누르기 전에는 아무것도 바뀌지 않는다. */
  fridgeCard?: FridgeCardState;
  /** 「어떤 순서로 보여 드릴까요?」 — 결과를 보여 주기 전에 순서를 묻는 선택 카드. 고르면 같은 조건으로 바로 찾는다(크레딧은 다시 받지 않는다). */
  sortChoice?: SortChoiceState;
  /** 「제육볶음 완료했어」 같은 요리 완료·기록·즐겨찾기·날짜 담기 제안의 확인 카드. 누르기 전에는 아무것도 바뀌지 않는다. */
  actCard?: RecipeActState;
  /** 「일주일 식단 짜 줘」의 확인·결과 카드. 확인 버튼을 눌러야 식단을 짜고(그때 크레딧이 든다), 「캘린더에 담기」를 눌러야 캘린더에 들어간다. */
  planCard?: MealPlanState;
  /** 쿡 코치 프롬프트로 답한 요리 한 건(「이 요리 열기」)과 이어 물을 만한 질문. 레시피 서랍을 열지 않고 채팅 안에서 답한다. */
  askRecipe?: { id: number; title: string; link: string };
  nextQuestions?: string[];
  /** 서버가 방금 답에 맞춰 준 추천 질문(하단 칩). */
  followUps?: string[];
  /** 「요리 더 보기」가 이어서 받아 갈 검색 조건(`/api/recipes/filter` 쿼리). */
  moreParams?: Record<string, string | number>;
  /** 같은 조건으로 냉장고요리 화면을 열 때 넘기는 검색 조건(이번에 서버가 쓴 것). */
  searchCond?: { keywords: string[]; include: string[]; exclude: string[]; expiry?: string[] };
  /** 요리·앱과 상관없는 질문이었다(크레딧은 서버가 돌려줬다) — 시작 버튼을 붙인다. */
  offTopic?: boolean;
  /** 앱 사용법 답에 붙는 제목과, 그 화면으로 바로 가는 버튼. */
  helpTitle?: string;
  /** 서버가 요약해 준 대화 제목(첫 답에만 있다). 대화 목록·머리줄에 쓴다. */
  threadTitle?: string;
  action?: { path: string; label: string } | null;
  /** 타이핑 애니메이션용. content는 fullContent를 향해 점점 채워지는 중간 상태다. */
  fullContent?: string;
  typing?: boolean;
  /** 서버 오류·연결 실패로 답을 못 받아 안내 문구만 들어간 말풍선. 한 번 물었다고 치지 않는다. */
  failed?: boolean;
  /** 관리자에게만 보이는 걸린 시간 한 줄(`timingLine`). */
  timing?: string;
};

/** 타이핑 애니메이션 속도 — 한 번에 채우는 글자 수 / 그 간격(ms) */
const TYPING_CHARS_PER_TICK = 2;
const TYPING_TICK_MS = 24;

type ChatThread = {
  id: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
};

type FridgeRawItem = { name?: string; expiry?: string; estimatedExpiry?: string };

/**
 * expiry(직접 입력) 우선, 없으면 estimatedExpiry(구매일로 짐작한 값)를 써서
 * 자정 기준 Date로 돌려준다. 둘 다 없거나 형식이 이상하면 null
 * (MyFridge.tsx의 getDdayLabel과 같은 기준).
 */
function parseExpiryDate(item: FridgeRawItem): Date | null {
  const raw = item.expiry || item.estimatedExpiry;
  if (!raw) return null;
  const d = new Date(String(raw).replace(/\./g, '-'));
  if (isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * 유통기한(직접 입력 또는 구매일로 짐작한 값)이 이미 지난 재료인지 본다.
 * 지난 재료는 실제로는 못 쓸 가능성이 높으니 챗봇 추천의 "보유 재료"에서 뺀다.
 */
function isExpired(item: FridgeRawItem): boolean {
  const d = parseExpiryDate(item);
  if (!d) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return d.getTime() < today.getTime();
}

/**
 * 냉장고 재료 목록(냉동/냉장/실온) 중 유통기한이 지나지 않은 것만, 이름과
 * 남은 일수(daysLeft, 정보 없으면 null)와 함께 돌려준다. 챗봇에 보내는
 * ingredients(이름만)와 ingredient_expiry(유통기한 임박도)가 여기서 갈라져 나온다 —
 * 서버가 답변 문장에서 어떤 재료를 이름으로 부를지 정할 때(조미료 제외, 유통기한
 * 임박 우선) 참고하도록 남은 일수를 함께 보낸다.
 */
function getFridgeItems(): { name: string; daysLeft: number | null }[] {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_FRIDGE) || 'null');
    if (!data) return [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return [...(data.frozen || []), ...(data.fridge || []), ...(data.room || [])]
      .filter((item: FridgeRawItem) => !isExpired(item))
      .map((item: FridgeRawItem) => {
        const name = (item?.name || '').trim();
        const expiryDate = parseExpiryDate(item);
        const daysLeft = expiryDate
          ? Math.round((expiryDate.getTime() - today.getTime()) / 86400000)
          : null;
        return { name, daysLeft };
      })
      .filter((item) => Boolean(item.name));
  } catch {
    return [];
  }
}

export function getFridgeIngredientNames(): string[] {
  // 곧 상하는 것부터, 기한 모르는 것은 뒤로(2026-11-06). 서버가 앞에서부터 자르므로 잘려 나가는 쪽이 덜 급한 재료가 되게.
  return getFridgeItems()
    .map((item, i) => ({ ...item, i }))
    .sort((a, b) => {
      if (a.daysLeft === null && b.daysLeft === null) return a.i - b.i;
      if (a.daysLeft === null) return 1;
      if (b.daysLeft === null) return -1;
      return a.daysLeft - b.daysLeft || a.i - b.i;
    })
    .map((item) => item.name);
}

/** 유통기한 정보가 있는 재료만, 이름과 남은 일수로 서버에 보낼 형태로 추려낸다. */
function getFridgeIngredientExpiry(): { name: string; days_left: number }[] {
  return getFridgeItems()
    .filter((item): item is { name: string; daysLeft: number } => item.daysLeft !== null)
    .map((item) => ({ name: item.name, days_left: item.daysLeft }));
}

function createThreadId(): string {
  return `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function loadThreads(): ChatThread[] {
  try {
    const raw = localStorage.getItem(STORAGE_THREADS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    return parsed
      .filter((t: ChatThread) => t && typeof t.updatedAt === 'number' && t.updatedAt >= cutoff)
      .sort((a: ChatThread, b: ChatThread) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function persistThreads(threads: ChatThread[]) {
  try {
    localStorage.setItem(STORAGE_THREADS, JSON.stringify(threads.slice(0, MAX_STORED_THREADS)));
  } catch {
    // localStorage 사용 불가(사생활 보호 모드 등) 시 조용히 무시
  }
}

/** 대화 제목: 서버가 요약한 제목이 있으면 그것, 없으면(옛 대화·서버가 못 줬을 때) 첫 질문을 자른 것. */
function titleOfMessages(messages: ChatMessage[], max = 26): string {
  const summary = messages.find((m) => m.threadTitle)?.threadTitle?.trim();
  if (summary) return summary;
  const firstUser = messages.find((m) => m.role === 'user')?.content.trim() || '';
  if (!firstUser) return '새 대화';
  return firstUser.length > max ? `${firstUser.slice(0, max)}…` : firstUser;
}

function threadTitle(thread: ChatThread): string {
  return titleOfMessages(thread.messages);
}

const RecipeChatWidget: React.FC = () => {
  const location = useLocation();
  // **쿡 AI 탭**(2026-12-18): 떠 있는 「쿡 픽」 버튼이 사라지고 하단 여섯 번째 탭이 됐다. 이 컴포넌트는 앱 전역에 한 번만 심겨 있어
  // 다른 탭에 갔다 와도 하던 대화가 그대로 남는다(탭은 닫는 게 아니라 옮기는 것이라 새 대화로 갈아엎지 않는다 — 새 대화는 머리줄 버튼).
  // 이 경로일 때만 화면에 그린다.
  const open = location.pathname === '/cook-ai';
  // 앱 사용법 답에 붙는 `바로 가기` 버튼이 쓴다. 말로만 알려 주면
  // 그 화면을 다시 찾아 헤맨다.
  const navigate = useNavigate();
  // 이 대화창에서 한 번 물으면 몇 크레딧이 나가는지. 서버가 정한 값.
  const usageNow = useUsage();
  // 로그인·로그아웃으로 바뀌면 다시 확인한다(사용량이 「회원」으로 오면 로그인한 것).
  const isAdmin = useIsAdmin(!!usageNow && !usageNow.is_guest);
  const chatCost = (usageNow?.credits as any)?.chat ?? 1;
  const planCost = (usageNow?.credits as any)?.plan ?? 3;
  // 지난 대화 목록은 왼쪽에서 나오는 서랍이다(2026-12-18). 별도 화면이 아니라 대화 위에 겹쳐 열고 닫는다.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string>(createThreadId);
  const threadIdRef = useRef(threadId);
  threadIdRef.current = threadId;
  const [threads, setThreads] = useState<ChatThread[]>(loadThreads);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  /** 서버가 지금까지 알려 준 단계(실제로 한 일). 마지막이 지금 하는 일. */
  const [stages, setStages] = useState<string[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState('');
  const [navHeight, setNavHeight] = useState(64);
  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const el = document.querySelector('[data-bottom-nav]');
      if (el) setNavHeight(Math.round(el.getBoundingClientRect().height) || 64);
    };
    measure();
    const t = setTimeout(measure, 300); // 탭은 화면 그려진 뒤에 붙는다
    window.addEventListener('resize', measure);
    return () => { clearTimeout(t); window.removeEventListener('resize', measure); };
  }, [open]);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [viewportInfo, setViewportInfo] = useState<{ height: number; keyboardInset: number } | null>(null);

  // 모바일 키보드가 뜨면 visualViewport가 줄어드는데, 100vh 기준 높이는 이걸 반영하지
  // 못해서 패널 위쪽이 키보드 뒤로 잘려 보인다 — 실제 보이는 뷰포트를 추적해서
  // 패널 높이/위치를 그때그때 맞춘다.
  useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const keyboardInset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setViewportInfo({ height: vv.height, keyboardInset });
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [open]);

  // 쿡 픽은 **내냉장고·냉장고요리·요즘인기**에서만 뜬다(2026-11-06 사용자 결정 — 마이캘린더·마이페이지·식단 짜기 등에서는 안 뜬다).
  // 예전엔 로그인 화면 몇 곳만 빼고 모든 화면에 떴다. 빼는 목록이 아니라 **뜨는 목록**으로 둬야 새 화면이 생겨도 저절로 안 뜬다.
  const hideOnAuth = !open;
  /** 탭에서는 어느 화면 기준도 아니라 내 냉장고 기준이다(서버의 기본 기준). */
  const pageKind: 'fridge' = 'fridge';

  // 현재 대화창(threadId)의 메시지를 히스토리 목록에 계속 반영 (빈 대화는 저장 안 함)
  useEffect(() => {
    if (messages.length === 0) return;
    setThreads((prev) => {
      const now = Date.now();
      const idx = prev.findIndex((t) => t.id === threadId);
      let next: ChatThread[];
      if (idx >= 0) {
        next = [...prev];
        next[idx] = { ...next[idx], messages, updatedAt: now };
      } else {
        next = [{ id: threadId, createdAt: now, updatedAt: now, messages }, ...prev];
      }
      next.sort((a, b) => b.updatedAt - a.updatedAt);
      persistThreads(next);
      return next;
    });
  }, [messages, threadId]);

  // 패널이 열려 있는 동안 뒤 페이지 스크롤 잠금.
  // 잠그지 않으면 모바일에서 패널 안을 드래그할 때 뒤 페이지가 같이 밀려서
  // "패널이 안 스크롤된다"고 느껴짐
  useEffect(() => {
    if (!open) return;
    const { body } = document;
    const prevOverflow = body.style.overflow;
    body.style.overflow = 'hidden';
    return () => {
      body.style.overflow = prevOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const list = listRef.current;
    const maxScroll = list.scrollHeight - list.clientHeight;
    if (maxScroll <= 0) return;

    // 답변이 길면 맨 아래로 보내지 않고 '마지막 질문'이 상단에 오도록 스크롤.
    // 그래야 긴 답변을 처음부터 읽을 수 있고, 아래로 더 있다는 것도 인지됨
    const userMsgs = list.querySelectorAll<HTMLElement>('[data-msg-role="user"]');
    const lastUser = userMsgs[userMsgs.length - 1];
    if (lastUser) {
      const delta = lastUser.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTop = Math.min(list.scrollTop + delta - 12, maxScroll);
    } else {
      list.scrollTop = maxScroll;
    }
  }, [open, messages, loading]);

  // 챗봇 답변을 한 번에 다 보여주지 않고, 제미나이처럼 글자가 순차적으로
  // 채워지는 것처럼 보이게 한다. content를 fullContent를 향해 조금씩
  // 늘려가는 방식이라 실제 스트리밍은 아니지만(백엔드가 JSON 응답 전체를
  // 한 번에 주기 때문), 사용자가 보는 화면은 동일한 타이핑 효과를 낸다.
  useEffect(() => {
    const lastIndex = messages.length - 1;
    const last = messages[lastIndex];
    if (!last || last.role !== 'assistant' || !last.typing) return;

    const full = last.fullContent ?? '';
    if (last.content.length >= full.length) {
      setMessages((prev) => {
        const target = prev[lastIndex];
        if (!target || !target.typing) return prev;
        const next = [...prev];
        next[lastIndex] = { ...target, typing: false };
        return next;
      });
      return;
    }

    const timer = setTimeout(() => {
      setMessages((prev) => {
        const target = prev[lastIndex];
        if (!target || !target.typing) return prev;
        const targetFull = target.fullContent ?? '';
        const nextLen = Math.min(target.content.length + TYPING_CHARS_PER_TICK, targetFull.length);
        const next = [...prev];
        next[lastIndex] = { ...target, content: targetFull.slice(0, nextLen) };
        return next;
      });
    }, TYPING_TICK_MS);
    return () => clearTimeout(timer);
  }, [messages]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  // 비회원이 체험 크레딧을 다 쓴 채로 챗봇을 열면 **열리는 순간** 로그인 확인창을 띄운다(2026-10-22 사용자 지적:
  // 질문을 보내고 나서야 떠서 헛걸음이었다). 훅이라 아래 `hideOnAuth` 분기보다 위에 둔다.
  const guestOut = !!usageNow && usageNow.is_guest && !usageNow.can_use_ai;
  const guestCredits = usageNow?.signup_credits;
  React.useEffect(() => {
    if (open && guestOut) openLoginGate('ai', { credits: guestCredits });
  }, [open, guestOut, guestCredits]);

  if (hideOnAuth) return null;

  const startNewThread = () => {
    setThreadId(createThreadId());
    setMessages([]);
    setError('');
    setDrawerOpen(false);
    setConfirmDeleteId(null);
  };

  const openThread = (thread: ChatThread) => {
    setThreadId(thread.id);
    // 예전 대화의 확인 카드는 그새 냉장고가 달라졌을 수 있다 — 누르지 않은 것은 만료로 바꿔 다시 누를 수 없게 한다.
    setMessages(thread.messages.map((m) => {
      let next = m;
      if (next.fridgeCard?.phase === 'pending') next = { ...next, fridgeCard: { ...next.fridgeCard, phase: 'expired' as const } };
      if (next.actCard?.phase === 'pending') next = { ...next, actCard: { ...next.actCard, phase: 'expired' as const } };
      const pc = next.planCard;
      if (pc) {
        if (pc.phase === 'confirm') next = { ...next, planCard: { ...pc, phase: 'expired' as const } };
        // 짜는 중에 대화를 떠났다 — 결과를 못 받았다. 다시 짜게 한다(크레딧은 다시 든다는 걸 버튼에 적는다).
        else if (pc.phase === 'loading') next = { ...next, planCard: { ...pc, phase: 'failed' as const, error: '짜는 중에 화면을 나갔어요. 식단 짜기 화면의 「지난 식단」에서 확인하거나 다시 짜 주세요.' } };
        // 날짜가 모두 지난 식단은 담지 않는다(카드에서 오늘부터 고를 수 있어 마지막 날 기준).
        else if (pc.phase === 'result' && (pc.dates[pc.dates.length - 1] || '') < toDateKey(new Date())) next = { ...next, planCard: { ...pc, phase: 'expired' as const } };
      }
      return next;
    }));
    setError('');
    setDrawerOpen(false);
    setConfirmDeleteId(null);
  };

  const deleteThread = (id: string) => {
    setConfirmDeleteId(null);
    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== id);
      persistThreads(next);
      return next;
    });
    if (id === threadId) {
      startNewThread();
    }
  };

  const sendMessage = async (text: string, resumeSort?: SortOption['key'], base?: ChatMessage[]) => {
    const content = text.trim();
    if (!content || loading) return;
    // 이미 크레딧이 없는 비회원이면 서버에 보내지 않고 바로 확인창(질문을 쓴 뒤 눌러도 같은 안내).
    if (guestOut) {
      openLoginGate('ai', { credits: guestCredits });
      return;
    }

    const nextMessages: ChatMessage[] = [...(base ?? messages), { role: 'user', content }];
    setMessages(nextMessages);
    setInput('');
    setError('');
    setStages([]);
    setLoading(true);
    // 서버는 LLM 을 부르기 전에 이미 깎았다. 답이 5~10초 걸리는데 그때까지
    // 위쪽 숫자가 그대로면 "차감이 안 된다" 로 보인다 — 보내는 즉시 깎아
    // 보여 주고, 응답이 오면 아래에서 서버 값으로 덮는다.
    // 순서 카드에서 고른 뒤의 요청은 앞서 낸 크레딧에 포함돼 있다(서버가 다시 받지 않는다).
    if (!resumeSort) spendOptimistically(chatCost);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    const sentAt = performance.now();
    try {
      const response = await fetch(`${API_BASE_URL}/api/chat`, {
        method: 'POST',
        signal: controller.signal,
        // 사용량 한도는 사용자별이다. 로그인했으면 토큰으로, 아니면 기기 식별자로 센다.
        // `x-ndjson` 를 받겠다고 하면 서버가 하는 일을 단계마다 알려 준다. 모르는 서버는 그냥 JSON 으로 답한다.
        headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson, application/json', ...usageHeaders() },
        body: JSON.stringify({
          session_id: threadId,
          ...(resumeSort ? { resume_sort: resumeSort } : {}),
          // 이어 묻는 대화가 길어져도 최근 10개만 보낸다(서버도 10개만 쓴다) — 요청이 커지고 AI 입력이 길어지는 걸 막는다.
          messages: nextMessages.slice(-10).map(({ role, content: body }) => ({ role, content: body })),
          ingredients: getFridgeIngredientNames(),
          ingredient_expiry: getFridgeIngredientExpiry(),
          // 탭에서는 어느 화면의 조건도 없다 — 내 냉장고 기준(서버 기본).
          page_context: { page: pageKind, lines: [] },
        }),
      });
      const { status, data } = await readChatResponse(response, (text) =>
        setStages((prev) => (prev[prev.length - 1] === text ? prev : [...prev, text])));
      const clientSec = (performance.now() - sentAt) / 1000;
      const ok = status >= 200 && status < 300;
      // 성공이든 한도 초과(429)든 서버가 최신 사용량을 함께 보낸다 — 다시 조회하지
      // 않고 그대로 반영해서, 화면 세 곳이 곧바로 같은 값을 보이게 한다.
      applyUsage(data?.usage);
      track('chat_use');
      if (!ok) {
        // 비회원 체험을 다 썼으면 같은 로그인 확인창을 띄운다(말풍선에는 서버 안내가 그대로 남는다).
        if (data?.usage?.is_guest && data.usage.can_use_ai === false) {
          openLoginGate('ai', { credits: data.usage.signup_credits });
        }
        throw new Error(data.error || '채팅 요청에 실패했습니다.');
      }
      // 냉장고 넣기·빼기 제안이면 앱의 재료 사전·보관 기간으로 카드 모양을 만든다(아무것도 바꾸지 않는다).
      let fridgeCard: FridgeCardState | undefined;
      // 요리 찾기 답에도 올 수 있다: 「꼭 넣어 달라」고 한 재료가 냉장고에 없으면 서버가 넣을지 묻는 제안을 붙인다.
      if (data.fridge_changes) {
        const suggest = data.intent !== 'fridge';
        try {
          const proposal = await proposeFridgeChanges(data.fridge_changes);
          // 제안일 때는 실제로 넣을 수 있는 재료(이미 있거나 사전에 없는 이름은 뺀다)가 있어야 카드를 띄운다.
          const worth = suggest ? proposal.adds.some((a) => a.status === 'ok') : (proposal.adds.length || proposal.removes.length);
          if (worth) fridgeCard = { proposal, phase: 'pending', suggest };
        } catch { /* 카드를 못 만들면 말풍선 문구만 보인다 */ }
      }
      // 요리 완료·기록·즐겨찾기·담기 제안이면 내 목록과 맞춰 카드를 만든다(아무것도 바꾸지 않는다).
      let actCard: RecipeActState | undefined;
      if (data.intent === 'recipe_act' && Array.isArray(data.recipe_acts)) {
        try {
          const rows = await proposeRecipeActs(data.recipe_acts as ServerAct[]);
          if (rows.length) actCard = { rows, phase: 'pending' };
        } catch { /* 카드를 못 만들면 말풍선 문구만 보인다 */ }
      }
      // 식단 짜 달라는 말이면 확인 카드(크레딧은 버튼을 눌러야 든다).
      let planCard: MealPlanState | undefined;
      if (data.intent === 'meal_plan' && data.meal_plan) {
        const days = Math.max(1, Math.min(14, Number(data.meal_plan.days) || 7));
        let ingredientCount = 0;
        try { ingredientCount = (await planInputs()).ingredients.length; } catch { /* 0이면 재료부터 넣으라고 안내한다 */ }
        planCard = {
          phase: 'confirm', request: String(data.meal_plan.request || ''), days,
          dates: planDates(days), ingredientCount,
        };
      }
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: '',
          // 서버가 빈 답을 줄 때가 있다. 카드도 없는데 「찾아봤어요」만 보이면 성공한 것처럼 읽힌다.
          // 이유를 아는 만큼 말한다 — 크레딧이 바닥이면 크레딧 때문이라고, 아니면 사용자 말 탓으로 돌리지 않는다.
          fullContent: data.reply
            || (Array.isArray(data.recipes) && data.recipes.length > 0
              ? '레시피를 찾아봤어요.'
              : (data.usage && (data.usage.balance <= 0 || data.usage.daily_remaining <= 0)
                ? '크레딧이 모자라서 답을 못 드렸어요.'
                : '지금은 답을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.')),
          fridgeCard,
          sortChoice: data.sort_choice && Array.isArray(data.sort_choice.options) && data.sort_choice.options.length
            ? { options: data.sort_choice.options as SortOption[] } : undefined,
          actCard,
          planCard,
          askRecipe: data.intent === 'recipe_ask' && data.ask_recipe ? data.ask_recipe : undefined,
          nextQuestions: data.intent === 'recipe_ask' && Array.isArray(data.next) ? data.next.slice(0, 2) : undefined,
          followUps: Array.isArray(data.follow_ups) ? data.follow_ups.map(String).slice(0, 3) : undefined,
          moreParams: data.more_params && typeof data.more_params === 'object' ? data.more_params : undefined,
          offTopic: data.off_topic === true,
          searchCond: Array.isArray(data.recipes) && data.recipes.length > 0
            ? {
                // 같은 뜻 낱말 여럿(매운·매콤…)이 아니라 칸마다 대표 하나(`keyword_heads`)를 쓴다 — 냉장고요리 검색창은 낱말을 전부 포함해야 한다.
                keywords: Array.isArray(data.keyword_heads) ? data.keyword_heads.map(String)
                  : Array.isArray(data.keywords) ? data.keywords.map(String) : [],
                include: Array.isArray(data.include_ingredients) ? data.include_ingredients.map(String) : [],
                exclude: Array.isArray(data.exclude_ingredients) ? data.exclude_ingredients.map(String) : [],
                expiry: Array.isArray(data.expiry_ingredients) ? data.expiry_ingredients.map(String) : [],
              }
            : undefined,
          typing: true,
          recipes: Array.isArray(data.recipes) ? data.recipes : [],
          basis: data.basis || null,
          intent: data.intent || 'recipe',
          helpTitle: data.help_title || '',
          threadTitle: typeof data.thread_title === 'string' && data.thread_title.trim() ? data.thread_title.trim() : undefined,
          action: data.action || null,
          timing: timingLine(clientSec, data.timing),
        },
      ]);
    } catch (err) {
      // 서버에 닿지 못하면 브라우저가 영어 `Failed to fetch` 를 준다 — 사람 말로 바꾼다(2026-11-06 서버가 내려갔을 때 그대로 보였다).
      const message = err instanceof DOMException && err.name === 'AbortError'
        ? '답이 너무 오래 걸려요. 잠시 뒤 다시 물어봐 주세요.'
        : err instanceof TypeError
          ? '서버에 연결하지 못했어요. 잠시 뒤 다시 물어봐 주세요.'
          : err instanceof Error ? err.message : '채팅 요청에 실패했습니다.';
      setError(message);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: message, failed: true },
      ]);
    } finally {
      window.clearTimeout(timeoutId);
      setLoading(false);
      // 위의 `applyUsage(data?.usage)` 로 보통은 즉시 맞춰진다. 다만 서버가
      // 사용량을 안 실어 보내는 길이 있다 — 광범위한 질문("있는 걸로 뭐 해먹지")
      // 은 LLM 을 안 부르므로 차감이 없고, 네트워크가 끊기면 응답 자체가 없다.
      // 그런 때 화면에 옛 숫자가 남지 않도록 한 번 더 물어본다.
      void refreshUsage();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  // 첫 답이 오기 전에는 질문을 그대로 박지 않고 「쿡 AI」로 둔다(요약 제목이 도착하면 바뀐다).
  const hasSummary = messages.some((m) => m.threadTitle);
  const currentTitle = messages.length === 0 || (loading && !hasSummary && messages.length <= 1)
    ? '쿡 AI'
    : titleOfMessages(messages, 20);
  const keyboardOpen = !!viewportInfo && viewportInfo.keyboardInset > 60;
  // 입력창 위 추천 질문: 처음엔 시작 질문, 이어갈 땐 방금 답에 맞춘 다음 질문(서버가 못 줬으면 기본 칩).
  const lastMsg = messages[messages.length - 1];
  const suggestions: string[] = !lastMsg || lastMsg.role !== 'assistant' || lastMsg.failed || lastMsg.offTopic
    ? START_QUESTIONS
    : (lastMsg.nextQuestions?.length ? lastMsg.nextQuestions
      : lastMsg.followUps?.length ? lastMsg.followUps
      : lastMsg.recipes && lastMsg.recipes.length > 0 ? FOLLOW_UP_FALLBACK : START_QUESTIONS);
  const suggestionsBusy = loading || !!lastMsg?.typing;
  // 화면 전체를 쓰되 아래는 **하단 탭 바로 위**까지다(글자를 키운 폰은 탭이 더 높아지므로 실제 높이를 잰다).
  // 키보드가 올라오면 탭을 덮고 키보드 위에 붙는다.
  const panelBottom = keyboardOpen ? viewportInfo!.keyboardInset : navHeight;

  return (
    <>
      {open && (
        <section
          aria-label="쿡 AI"
          className="fixed left-0 right-0 flex flex-col overflow-hidden"
          style={{
            top: TOP_NAV_HEIGHT,
            bottom: panelBottom,
            maxWidth: 560,
            margin: '0 auto',
            background: '#F5F5F7',
            zIndex: 'var(--z-modal)' as any,
          }}
        >
          {/* 맨 위 GNB 는 다른 탭과 같이 앱 머리줄이 맡는다. 여기는 얇은 대화 줄 — 왼쪽 목록(지난 대화), 오른쪽 새 대화(Claude 와 같은 자리). */}
          <header
            className="flex items-center"
            style={{ height: 48, padding: '0 4px', borderBottom: '1px solid var(--line-200)', background: '#FFFFFF', flexShrink: 0 }}
          >
            <button type="button" aria-label="지난 대화 목록 열기" onClick={() => setDrawerOpen(true)} style={iconButtonStyle}>
              <MenuIcon size={22} />
            </button>
            <span style={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: 700, color: 'var(--ink-900)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {currentTitle}
            </span>
            {/* 아이콘만 있으면 무엇인지 모른다(연필 네모 = 「새 대화」 라고 알아보기 어렵다는 지적) — 더하기 + 글자로. */}
            <button
              type="button"
              aria-label="새 대화"
              onClick={startNewThread}
              disabled={messages.length === 0}
              style={{
                flexShrink: 0, height: 32, padding: '0 11px 0 8px', marginRight: 6, borderRadius: 16,
                border: '1px solid var(--line-300)', background: '#FFFFFF', color: 'var(--ink-900)',
                display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 13.5, fontWeight: 700,
                opacity: messages.length === 0 ? 0.35 : 1, cursor: messages.length === 0 ? 'default' : 'pointer',
              }}
            >
              <PlusIcon size={17} strokeWidth={2.2} />새 대화
            </button>
          </header>

          {(
            <div ref={listRef} className="ai-chat-scroll flex-1 overflow-y-auto px-3 py-3 space-y-3" style={{ minHeight: 0 }}>
              {messages.length === 0 && (
                /* 할 수 있는 일을 **보여 주기만** 한다(누르는 곳이 아니다). 카드·그림자·화살표 없이 한 줄씩. */
                <div style={{ padding: '6vh 8px 0' }}>
                  <p style={{ fontSize: 22, fontWeight: 800, color: 'var(--ink-900)', margin: 0, letterSpacing: '-0.4px' }}>말로 시켜 보세요</p>
                  <p style={{ fontSize: 14.5, color: 'var(--ink-500)', margin: '6px 0 22px' }}>냉장고 재료에 맞춰 이런 걸 해 드려요</p>
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
                    {CAPABILITIES.map(({ key, title, hint, Icon }) => (
                      <li key={key} style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                        <span style={{ width: 44, height: 44, borderRadius: 22, background: '#FFFFFF', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: 'var(--ink-900)' }}>
                          <Icon size={21} strokeWidth={1.8} />
                        </span>
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: 'block', fontSize: 16, fontWeight: 700, color: 'var(--ink-900)' }}>{title}</span>
                          <span style={{ display: 'block', fontSize: 14, color: 'var(--ink-500)', marginTop: 2 }}>“{hint}”</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p style={{ fontSize: 13, color: 'var(--ink-400)', margin: '26px 0 0' }}>아래 칸에 쓰거나 마이크로 말해 보세요</p>
                </div>
              )}

              {messages.map((msg, index) => (
                <div
                  key={`${msg.role}-${index}`}
                  data-msg-role={msg.role}
                  className={`flex items-start gap-1.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {msg.role === 'assistant' && (
                    <div
                      className="ai-avatar-mark flex items-center justify-center flex-shrink-0"
                      style={{ width: 26, height: 26, marginTop: 1 }}
                    >
                      <UtensilsIcon size={14} strokeWidth={2.2} style={{ color: '#1A1A1E' }} />
                    </div>
                  )}
                  <div className={`max-w-[82%] ${msg.role === 'user' ? '' : 'w-full'}`}>
                    <div
                      className={`text-[15px] leading-5 px-3 py-2 rounded-2xl whitespace-pre-wrap ${
                        msg.role === 'user'
                          ? 'bg-[#1A1A1E] text-white rounded-br-sm'
                          : 'bg-gray-100 text-gray-800 rounded-bl-sm'
                      }`}
                    >
                      {/* 앱 사용법 답은 **정해진 문장**이라 굵은 글씨가 들어 있다.
                          이 한 자리에서만 서식을 허용한다 — 요리 답변은 LLM 이
                          쓰므로 그대로 글자로만 그린다. */}
                      {msg.intent === 'app' && !msg.typing ? (
                        <>
                          {msg.helpTitle && (
                            <div className="text-[13px] font-bold text-gray-900 mb-1">
                              {msg.helpTitle}
                            </div>
                          )}
                          <span dangerouslySetInnerHTML={{ __html: msg.content }} />
                        </>
                      ) : msg.role === 'assistant' ? (
                        <ChatText text={msg.content} />
                      ) : (
                        msg.content
                      )}
                    </div>
                    {/* 말로만 알려 주면 그 화면을 다시 찾아 헤맨다. 바로 데려간다. */}
                    {!msg.typing && msg.action && (
                      <button
                        type="button"
                        onClick={() => navigate(msg.action!.path)}
                        className="mt-2 h-9 px-3 rounded-lg text-[13px] font-bold"
                        style={{ background: '#FFD600', color: '#1A1A1E', border: 'none', cursor: 'pointer' }}
                      >
                        {msg.action.label} ›
                      </button>
                    )}
                    {!msg.typing && msg.sortChoice && (
                      <SortChoiceCard
                        state={msg.sortChoice}
                        disabled={loading}
                        onPick={(option) => {
                          // 고른 표시를 남긴 채로 이어 보낸다(보내기 함수가 새 목록으로 덮어쓰므로 같이 넘긴다).
                          const marked = messages.map((m, i) => (i === index && m.sortChoice ? { ...m, sortChoice: { ...m.sortChoice, picked: option.key } } : m));
                          void sendMessage(`${option.label}으로 보여 줘`, option.key, marked);
                        }}
                      />
                    )}
                    {!msg.typing && msg.fridgeCard && (
                      <FridgeChangeCard
                        state={msg.fridgeCard}
                        onChange={(next) => setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, fridgeCard: next } : m)))}
                        onOpenFridge={() => navigate('/my-fridge')}
                      />
                    )}
                    {!msg.typing && msg.askRecipe && (
                      <button
                        type="button"
                        onClick={() => {
                          track('recipe_open', String(msg.askRecipe!.id));
                          openCookMode({ id: msg.askRecipe!.id, title: msg.askRecipe!.title, link: msg.askRecipe!.link, myIngredients: getFridgeItems().map(i => i.name) });
                        }}
                        className="mt-2 h-9 px-3 rounded-lg text-[13px] font-bold"
                        style={{ background: '#F2F3F6', color: '#17181C', border: 'none', cursor: 'pointer', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      >
                        {msg.askRecipe.title} 열기 ›
                      </button>
                    )}
                    {!msg.typing && msg.planCard && (
                      <MealPlanCard
                        state={msg.planCard}
                        cost={planCost}
                        // 짜는 데 10초 넘게 걸리므로 그 사이 다른 대화로 넘어가면 결과를 엉뚱한 말풍선에 붙이지 않는다.
                        onChange={(next) => {
                          if (threadIdRef.current !== threadId) return;
                          setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, planCard: next } : m)));
                        }}
                        onOpen={(path) => navigate(path)}
                      />
                    )}
                    {!msg.typing && msg.actCard && (
                      <RecipeActCard
                        state={msg.actCard}
                        onChange={(next) => setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, actCard: next } : m)))}
                        onOpen={(path) => navigate(path)}
                      />
                    )}
                    {!msg.typing && msg.recipes && msg.recipes.length > 0 && (
                      <ChatRecipeList
                        recipes={msg.recipes}
                        onOpen={(recipe) => {
                          track('recipe_open', String(recipe.id));
                          openCookMode({
                            id: recipe.id,
                            title: recipe.title,
                            link: recipe.link,
                            myIngredients: getFridgeItems().map(i => i.name),
                          });
                        }}
                      />
                    )}
                    {/* 맨 아래 「왜 이렇게 골랐나」 — 서버가 실제로 쓴 조건 그대로(후보 몇 개 → 몇 개). 접어 두고 필요할 때만 편다. */}
                    {!msg.typing && msg.basis && msg.basis.picked > 0 && (
                      <details
                        className="mt-2"
                        style={{ background: 'var(--surface)', border: '1px solid var(--line-200)', borderRadius: 12, padding: '8px 12px' }}
                      >
                        <summary style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-700)', cursor: 'pointer', listStyle: 'none' }}>
                          근거 · 후보 {msg.basis.considered}개를 살펴보고 {msg.basis.picked}개를 골랐어요 ▾
                        </summary>
                        <ul style={{ margin: '8px 0 0', paddingLeft: 16, fontSize: 12, lineHeight: 1.6, color: 'var(--ink-500)' }}>
                          {msg.basis.lines.map((line, i) => (<li key={i}>{line}</li>))}
                        </ul>
                      </details>
                    )}
                    {/* 관리자만: 걸린 시간(전체 / 서버 안). 느릴 때 어디서 걸리는지 가르는 용도. */}
                    {isAdmin && !msg.typing && msg.timing && (
                      <div style={{ marginTop: 6, fontSize: 11, color: 'var(--ink-500)' }}>⏱ {msg.timing}</div>
                    )}
                  </div>
                </div>
              ))}

              {loading && (
                /* **기다림은 앱 안에서 한 모양이어야 한다.**
                   식단 짜기·사진 인식이 쓰는 `StepLoading` 을 그대로 쓴다.
                   점 세 개짜리 한 줄이었는데, 챗봇이 이제 LLM 을 두 번 부르므로
                   (검색어 뽑기 → 후보 중에서 고르기) 그만큼 더 기다린다.
                   무슨 일이 일어나는 중인지 보이지 않으면 멈춘 것처럼 읽힌다. */
                <div style={{ background: 'var(--surface)', border: '1px solid var(--line-200)',
                              borderRadius: 14, padding: '4px 14px 14px' }}>
                  <StepLoading
                    // 서버가 실제로 알려 준 단계만 보여 준다. 아직 아무 말이 없으면 앱이 아는 사실(보내는 중)만.
                    steps={[stages.length ? stages[stages.length - 1] : '질문을 보내는 중이에요']}
                    timings={[]}
                    note={stages.length > 1
                      ? (
                        <span style={{ display: 'block' }}>
                          {stages.slice(0, -1).map((text, i) => (
                            <span key={i} style={{ display: 'block' }}>✓ {doneText(text)}</span>
                          ))}
                        </span>
                      )
                      : '몇 초 걸려요'}
                    rows={3}
                  />
                </div>
              )}
              {error && !loading && (
                <p className="text-xs text-red-500">
                  {error}
                </p>
              )}
            </div>
          )}

          {(
            <>
            {/* 이어서 물을 수 있다(2026-12-18). 예전엔 한 대화에 한 번만 묻게 잠갔는데(2026-11-06), 「너가 준 것 중 감자는 빼줘」처럼
                이어 말하는 게 자연스러워서 풀었다. 서버가 직전 검색 결과를 기억하고 최근 10개 대화만 근거로 쓴다. 새 대화는 ⋯ 메뉴. */}
            <>
            {/* 남은 양과 **이번에 얼마 나가는지**를 보내기 직전 자리에 둔다.
                머리말에도 있지만 거기는 폭이 좁아 값을 못 적는다. 누르기
                직전이 알아야 할 때다. */}
            {!keyboardOpen && (
              <div
                aria-label="추천 질문"
                className="ai-suggest-row"
                style={{
                  display: 'flex', gap: 8, overflowX: 'auto', padding: '8px 12px 2px', background: '#F5F5F7',
                  opacity: suggestionsBusy ? 0.45 : 1, pointerEvents: suggestionsBusy ? 'none' : 'auto',
                  transition: 'opacity .15s ease', scrollbarWidth: 'none',
                }}
              >
                {suggestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void sendMessage(q)}
                    style={{
                      flex: 'none', height: 34, padding: '0 13px', borderRadius: 17, whiteSpace: 'nowrap',
                      background: '#FFFFFF', border: '1px solid var(--line-300)', color: 'var(--ink-700)',
                      fontSize: 13, fontWeight: 500, cursor: 'pointer',
                    }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
            <div style={{ padding: '6px 12px 0', background: '#F5F5F7' }}>
              <UsageLine style={{ justifyContent: 'center' }} cost={chatCost} asks />
            </div>
            <form
              onSubmit={handleSubmit}
              className="flex items-center gap-2 p-3"
              style={{ background: '#F5F5F7' }}
            >
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="재료 넣기·요리 찾기"
                // min-w-0: 입력창은 기본으로 약 20글자 폭을 고집해서, 휴대폰 글꼴을 키우면 그 폭도
                // 같이 커져 "보내기" 버튼을 화면 밖으로 밀어냈다(어르신 폰 실사용 지적, 2026-09-21).
                // 남는 폭만큼만 차지하고 줄어들 수 있게 한다 — 기본 글꼴에선 보이는 모습 그대로.
                className="ai-chat-input flex-1 min-w-0 text-[15px]"
                disabled={loading}
              />
              {/* 말로 입력(2026-11-06). 입력창에 채우기만 하고 보내기는 ↑ 로 직접 한다. */}
              <VoiceInputButton value={input} onText={setInput} onError={setError} disabled={loading} />
              {/* 식단 AI 화면의 보내기와 같은 둥근 ↑ 버튼(`ai-action`). 화면마다 「보내기」 글자 / ↑ 로 달랐다. */}
              <button
                type="submit"
                aria-label="보내기"
                className="ai-action flex-shrink-0"
                disabled={loading || !input.trim()}
                style={{
                  width: 40, height: 40, borderRadius: 20, padding: 0, fontSize: 17, fontWeight: 800,
                  cursor: loading || !input.trim() ? 'default' : 'pointer',
                }}
              >
                <span>↑</span>
              </button>
            </form>
            </>
            </>
          )}
          {drawerOpen && (
            <div style={{ position: 'absolute', inset: 0, zIndex: 5, display: 'flex' }}>
              <div
                className="ai-drawer-panel"
                style={{ width: 'min(84%, 320px)', background: '#FFFFFF', display: 'flex', flexDirection: 'column', boxShadow: '2px 0 16px rgba(0,0,0,0.12)' }}
              >
                {/* 「지난 대화」 제목 아래 「새 대화」 버튼이 있어 어색하다는 지적 → 제목을 없애고 맨 위는 새 대화 버튼 + 닫기.
                    목록은 날짜 묶음(오늘·어제…)이 이름표 역할을 한다. */}
                <div className="flex items-center" style={{ padding: '10px 6px 6px 12px', gap: 6 }}>
                  <button
                    type="button"
                    onClick={startNewThread}
                    style={{ flex: 1, height: 44, borderRadius: 12, border: 'none', background: '#FFD600', color: '#1A1A1E', fontSize: 15, fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                  >
                    <PlusIcon size={19} strokeWidth={2.2} />새 대화
                  </button>
                  <button type="button" aria-label="닫기" onClick={() => setDrawerOpen(false)} style={{ ...iconButtonStyle, width: 40, height: 40, fontSize: 24, color: 'var(--ink-500)' }}>×</button>
                </div>
                <div className="ai-chat-scroll" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 8px 12px' }}>
                  {threads.length === 0 && (
                    <p style={{ fontSize: 14, color: 'var(--ink-400)', textAlign: 'center', padding: '40px 0' }}>아직 나눈 대화가 없어요</p>
                  )}
                  {groupThreads(threads).map((g) => (
                    <div key={g.label}>
                      <p style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-400)', margin: '14px 8px 4px' }}>{g.label}</p>
                      {g.items.map((th) => (
                        <div
                          key={th.id}
                          style={{ display: 'flex', alignItems: 'center', borderRadius: 12, background: th.id === threadId ? '#F2F3F6' : 'transparent' }}
                        >
                          {confirmDeleteId === th.id ? (
                            <>
                              <span style={{ flex: 1, minWidth: 0, padding: '0 8px 0 12px', fontSize: 14, color: 'var(--ink-700)' }}>이 대화를 지울까요?</span>
                              <button type="button" onClick={() => deleteThread(th.id)} style={{ height: 36, padding: '0 10px', border: 'none', background: 'transparent', color: '#D93025', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>지우기</button>
                              <button type="button" onClick={() => setConfirmDeleteId(null)} style={{ height: 36, padding: '0 10px', border: 'none', background: 'transparent', color: 'var(--ink-500)', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>취소</button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openThread(th)}
                                style={{ flex: 1, minWidth: 0, textAlign: 'left', padding: '12px 4px 12px 12px', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 15, fontWeight: th.id === threadId ? 700 : 500, color: 'var(--ink-900)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                              >
                                {threadTitle(th)}
                              </button>
                              <button
                                type="button"
                                aria-label="대화 지우기"
                                onClick={() => setConfirmDeleteId(th.id)}
                                style={{ width: 40, height: 40, border: 'none', background: 'transparent', color: 'var(--ink-400)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                              >
                                <TrashIcon size={17} />
                              </button>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                  {threads.length > 0 && (
                    <p style={{ fontSize: 12, color: 'var(--ink-400)', textAlign: 'center', margin: '18px 0 0' }}>최근 {MAX_STORED_THREADS}개까지 보관돼요</p>
                  )}
                </div>
              </div>
              <button type="button" aria-label="목록 닫기" onClick={() => setDrawerOpen(false)} style={{ flex: 1, border: 'none', padding: 0, background: 'rgba(0,0,0,0.35)', cursor: 'pointer' }} />
            </div>
          )}
        </section>
      )}

    </>
  );
};

export default RecipeChatWidget;
