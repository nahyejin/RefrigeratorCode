import React from 'react';
import Dialog from '../components/ui/Dialog';
import { saveFridgeChange } from './fridgeServer';
import { loadIngredientCategoryMap, lookupShelfLifeDays, estimateExpiry, type CategoryMap, type StorageKind } from './shelfLife';
import { useAuth } from '../context/AuthContext';
import { track } from './track';
import type { FridgeItem } from './expiry';

/**
 * 「사러 가기 → 돌아오면 '사셨나요?' → 내 냉장고에 담기」 — 공용 훅(2026-12-21).
 *
 * 같은 흐름이 주간 식단(WeeklyPlan)·마이캘린더(CookingCalendar) 장보기에 각각 들어 있다.
 * 「싸게 해 먹기」에 세 번째로 복사하지 않고 여기로 뺐다. (두 화면은 아직 자기 코드를 쓴다 —
 * 동작 중인 화면을 같은 커밋에서 갈아 끼우지 않는다. 옮길 때 이 훅의 `onAdded` 로 각자 표시를 맞추면 된다.)
 *
 * 쓰는 법:
 *   const purchase = usePurchaseConfirm({ source: 'cheap' });
 *   <a href={url} target="_blank" onClick={() => purchase.markPending('애호박')}>사러 가기</a>
 *   {purchase.ui}
 *
 * 규칙:
 * - 링크를 누른 뒤 **이 탭으로 돌아왔을 때**(visibilitychange) 묻는다.
 * - 나간 지 `ASK_WITHIN_MS` 가 지났으면 묻지 않는다. 다음 날 앱을 열었는데 "애호박 사셨나요?"가
 *   뜨면 무슨 말인지 모른다.
 * - 이미 냉장고에 같은 이름이 있으면 더하지 않는다(두 번 눌러도 한 개).
 * - 로그인했으면 서버 목록에도 **이 재료만** 더한다(기기 목록을 통째로 올리지 않는다 — fridgeServer 설명).
 */

const ASK_WITHIN_MS = 30 * 60 * 1000;
const FRIDGE_KEY = 'myfridge_ingredients';

function readBoxes(): Record<StorageKind, FridgeItem[]> {
  const empty = { frozen: [], fridge: [], room: [] } as Record<StorageKind, FridgeItem[]>;
  try {
    const raw = localStorage.getItem(FRIDGE_KEY);
    if (!raw) return empty;
    const data = JSON.parse(raw);
    const pick = (v: unknown) => (Array.isArray(v) ? (v as FridgeItem[]) : []);
    return { frozen: pick(data?.frozen), fridge: pick(data?.fridge), room: pick(data?.room) };
  } catch {
    return empty;
  }
}

const todayDots = () => {
  const d = new Date();
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
};

/** 한국어 조사: 받침 있으면 '이', 없으면 '가'. */
const iGa = (word: string) => {
  const c = word.charCodeAt(word.length - 1);
  if (c < 0xac00 || c > 0xd7a3) return '이(가)';
  return (c - 0xac00) % 28 ? '이' : '가';
};

interface Options {
  /** 재료 기록에 남는 출처(fridgeServer 의 source) 겸 측정 이름. 예: 'cheap' */
  source: string;
  /** 담은 뒤 화면이 할 일(목록 다시 읽기 등). */
  onAdded?: (name: string) => void;
}

export function usePurchaseConfirm({ source, onAdded }: Options) {
  const { user: authUser } = useAuth();
  const [asking, setAsking] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);
  const [categoryMap, setCategoryMap] = React.useState<CategoryMap>({});
  const pendingRef = React.useRef<{ name: string; at: number } | null>(null);
  const onAddedRef = React.useRef(onAdded);
  onAddedRef.current = onAdded;

  React.useEffect(() => {
    void loadIngredientCategoryMap().then(setCategoryMap).catch(() => {});
  }, []);

  React.useEffect(() => {
    const onVisible = () => {
      const p = pendingRef.current;
      if (document.visibilityState !== 'visible' || !p) return;
      pendingRef.current = null;
      if (Date.now() - p.at > ASK_WITHIN_MS) return;
      // 그사이 다른 화면(내냉장고)에서 이미 담았으면 묻지 않는다.
      const b = readBoxes();
      if ([...b.frozen, ...b.fridge, ...b.room].some(it => it.name === p.name)) return;
      setAsking(p.name);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  React.useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  /** 사전 분류로 보관 방법을 짐작한다 — 냉장 → 실온 → 냉동 순(WeeklyPlan 과 같은 규칙). */
  const guessKind = (name: string): StorageKind => {
    const cat = categoryMap[name];
    if (lookupShelfLifeDays(cat, 'fridge', name) != null) return 'fridge';
    if (lookupShelfLifeDays(cat, 'room', name) != null) return 'room';
    if (lookupShelfLifeDays(cat, 'frozen', name) != null) return 'frozen';
    return 'fridge';
  };

  const answer = async (didBuy: boolean) => {
    const name = asking;
    if (!name) return;
    setAsking(null);
    track('purchase_confirm', `${source}:${didBuy ? 'yes' : 'no'}`);
    if (!didBuy) return;
    setAdding(true);
    try {
      const kind = guessKind(name);
      const purchase = todayDots();
      const estimated = estimateExpiry(name, kind, purchase, categoryMap);
      const next = readBoxes();
      if (![...next.frozen, ...next.fridge, ...next.room].some(it => it.name === name)) {
        const item: FridgeItem = { id: `${name}-${Date.now()}`, name, purchase };
        if (estimated) item.estimatedExpiry = estimated;
        next[kind] = [...next[kind], item];
        try { localStorage.setItem(FRIDGE_KEY, JSON.stringify(next)); } catch { /* 용량 초과 등 — 무시 */ }
        if (authUser?.id) {
          const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
          const saved = await saveFridgeChange(authUser.id, token, cur => {
            if ([...cur.frozen, ...cur.fridge, ...cur.room].some(it => it.name === name)) return null;
            return { ...cur, [kind]: [...cur[kind], item] };
          }, 'shopping');
          if (!saved) console.warn(`[purchase:${source}] 서버 반영 실패 — 기기에는 남음`);
        }
      }
      setToast(name);
      onAddedRef.current?.(name);
    } finally {
      setAdding(false);
    }
  };

  const markPending = React.useCallback((name: string) => {
    pendingRef.current = { name, at: Date.now() };
  }, []);

  const ui = (
    <>
      {asking && (
        <Dialog
          open
          onClose={() => answer(false)}
          title={`${asking} 사셨나요?`}
          width={300}
          dismissLabel="아니요"
          actions={[{ label: adding ? '담는 중' : '네, 샀어요', onClick: () => answer(true) }]}
        >
          <span style={{ wordBreak: 'keep-all' }}>
            오늘 날짜로 내 냉장고에 바로 담아요.
            <br />
            보관 방법은 재료에 맞춰 정할게요.
          </span>
        </Dialog>
      )}
      {toast && (
        <div role="status" style={{
          position: 'fixed', left: '50%', bottom: 96, transform: 'translateX(-50%)',
          zIndex: 'var(--z-toast)' as any, background: '#1A1A1E', color: '#FFD600',
          padding: '10px 18px', borderRadius: 9999, fontSize: 13, fontWeight: 700,
          whiteSpace: 'nowrap', boxShadow: '0 8px 20px rgba(0,0,0,.25)',
        }}>
          {toast}{iGa(toast)} 내 냉장고에 담겼어요
        </div>
      )}
    </>
  );

  return { markPending, ui };
}
