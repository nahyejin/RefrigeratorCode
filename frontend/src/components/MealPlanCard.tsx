/**
 * 쿡 AI 안의 식단 짜기 카드(2026-12-18).
 *
 * 흐름: 확인(「3크레딧으로 짜기」) → 짜는 중 → 결과(요일별 메뉴 + 「캘린더에 담기」) → 담음.
 * 결과 카드 안에서 **전부 고칠 수 있다**(2026-12-19 「화면에서 보기」 대신): 시작일 바꾸기, 한 끼마다 ⋯ → 다른 요리로 / 날짜 바꾸기 / 빼기.
 * 모두 무료고 서버 호출이 없다(「다른 요리로」만 식단 짜기 화면과 같은 검색으로 후보를 한 번 받는다).
 * **크레딧은 확인 버튼을 눌러야 든다** — 말만 한 것으로는 안 든다. 담기는 식단 짜기 화면과 같은 저장 함수를 쓰고, 이미 계획이 있는
 * 날이 있으면 묻는다(그대로 두고 빈 날만 / 덮어쓰기 / 하나 더). 마이캘린더의 식단 짜기 화면은 그대로 있고, 카드의 「식단 화면에서 보기」로 간다.
 */
import React from 'react';
import { InlineBold } from './ui/ChatText';
import { getProxiedImageUrl } from '../utils/imageUtils';
import { shortRecipeTitle } from '../utils/recipeTitle';
import { openCookMode } from '../utils/cookMode';
import { track } from '../utils/track';
import {
  addDays, dateChoices, daysBetween, fetchPlanCandidates, planClashes, requestMealPlan, saveMealPlan,
  type PlanBasket, type PlanCandidate, type PlanDayRecipe,
} from '../utils/planTool';
import { shortDate, toDateKey, type PlanMode } from '../utils/mealPlan';

export type MealPlanPhase = 'confirm' | 'loading' | 'result' | 'saved' | 'cancelled' | 'expired' | 'failed' | 'discarded';
export type MealPlanState = {
  phase: MealPlanPhase;
  /** 사용자가 말한 조건(서버가 그대로 식단 짜기에 넘긴다) */
  request: string;
  days: number;
  /** 날짜별 칸(YYYY-MM-DD). 카드를 만든 날 기준 내일부터 */
  dates: string[];
  /** 지금 냉장고 재료 수(확인 카드에 보임) */
  ingredientCount: number;
  plan?: PlanDayRecipe[];
  summary?: string;
  basket?: PlanBasket;
  error?: string;
  savedCount?: number;
  /** 겹치는 날 — 있으면 어떻게 할지 묻는 중 */
  clash?: string[];
};

const C = {
  g900: '#17181C', g700: '#45474F', g500: '#868B94', g300: '#D1D3D8', g100: '#F2F3F6',
  brand: '#1A1A1E', add: '#12855A', addbg: '#E6F5EE', del: '#D33B2F',
};
const DAY = ['일', '월', '화', '수', '목', '금', '토'];
const dayLabel = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return `${m}/${d} (${DAY[new Date(y, m - 1, d).getDay()]})`;
};

const shell: React.CSSProperties = {
  marginTop: 8, background: '#fff', borderRadius: 22, padding: '20px 18px 14px',
  boxShadow: '0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.08)', border: `1px solid ${C.g100}`,
};
const title: React.CSSProperties = { fontSize: 18, fontWeight: 800, lineHeight: 1.35, letterSpacing: '-.4px', color: C.g900 };
const sub: React.CSSProperties = { fontSize: 13, color: C.g500, marginTop: 4 };
const btn = (primary: boolean, flex: number, disabled = false): React.CSSProperties => ({
  flex, height: 52, padding: '0 6px', whiteSpace: 'nowrap', borderRadius: 14, border: 'none', cursor: disabled ? 'default' : 'pointer',
  background: disabled ? C.g100 : primary ? C.brand : C.g100,
  color: disabled ? C.g500 : primary ? '#FFFFFF' : C.g700, fontSize: 16, fontWeight: primary ? 800 : 700,
});

type Props = {
  state: MealPlanState;
  /** 식단 짜기 한 번의 크레딧(서버 값) */
  cost: number;
  onChange: (next: MealPlanState) => void;
  onOpen: (path: string) => void;
};

/** 한 끼의 ⋯ 메뉴 버튼들(다른 요리로 · 날짜 바꾸기 · 빼기) 공통 모양. 줄바꿈 금지. */
const actStyle: React.CSSProperties = {
  height: 42, minWidth: 0, padding: '0 2px', borderRadius: 10, border: 'none', cursor: 'pointer',
  fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
};

const chipStyle = (on: boolean): React.CSSProperties => ({
  height: 38, padding: '0 10px', borderRadius: 10, border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
  background: on ? C.g900 : '#fff', color: on ? '#fff' : C.g900, fontSize: 13, fontWeight: 700,
});

const MealPlanCard: React.FC<Props> = ({ state, cost, onChange, onOpen }) => {
  const [busy, setBusy] = React.useState(false);
  /** 열려 있는 끼니(⋯)와 그 안에서 날짜를 고르는 중인지, 시작일 고르는 중인지 */
  const [openRow, setOpenRow] = React.useState<number | null>(null);
  const [pickDate, setPickDate] = React.useState(false);
  const [pickStart, setPickStart] = React.useState(false);
  const [note, setNote] = React.useState('');
  const pool = React.useRef<PlanCandidate[] | null>(null);
  const closePanels = () => { setOpenRow(null); setPickDate(false); setPickStart(false); };

  /** 고친 결과를 반영한다. 날짜순으로 다시 세우고, 겹침 확인은 다시 하게 한다. */
  const edit = (plan: PlanDayRecipe[], dates: string[], basket: PlanBasket | undefined) => {
    const order = plan.map((_, k) => k).sort((a, b) => (dates[a] < dates[b] ? -1 : dates[a] > dates[b] ? 1 : a - b));
    track('recipe_action', 'plan_edit');
    setNote('');
    closePanels();
    if (plan.length === 0) { onChange({ ...state, phase: 'discarded', plan: [], dates: [], clash: undefined }); return; }
    onChange({ ...state, plan: order.map(k => plan[k]), dates: order.map(k => dates[k]), basket, clash: undefined });
  };

  const removeAt = (i: number) => {
    const plan = state.plan || [];
    // 요리가 달라지면 「사야 할 재료」 숫자는 더 맞지 않는다 — 틀린 숫자를 두지 않고 뺀다.
    edit(plan.filter((_, k) => k !== i), state.dates.filter((_, k) => k !== i), null);
  };

  const moveTo = (i: number, date: string) => {
    const dates = [...state.dates];
    dates[i] = date;
    edit(state.plan || [], dates, state.basket);
  };

  const shiftStart = (start: string) => {
    const delta = daysBetween(state.dates[0], start);
    edit(state.plan || [], state.dates.map(d => addDays(d, delta)), state.basket);
  };

  const swapAt = async (i: number) => {
    if (busy || !state.plan) return;
    setBusy(true);
    setNote('');
    try {
      if (pool.current === null) pool.current = await fetchPlanCandidates();
      const used = new Set(state.plan.map(r => r.id));
      const others = (pool.current || []).filter(r => !used.has(r.id));
      if (others.length === 0) { setNote('바꿀 요리가 더 없어요'); return; }
      const next = others[Math.floor(Math.random() * others.length)];
      const plan = state.plan.map((r, k) => (k !== i ? r : {
        id: next.id, title: next.title, link: next.link, thumbnail: next.thumbnail,
        why: typeof next.match_rate === 'number' ? `냉장고 재료와 **${Math.round(next.match_rate)}%** 맞아요` : undefined,
      }));
      edit(plan, state.dates, null);
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    if (busy) return;
    setBusy(true);
    onChange({ ...state, phase: 'loading', error: undefined });
    track('chat_use', 'plan');
    const res = await requestMealPlan(state.request, state.days, cost);
    setBusy(false);
    if ('error' in res) { onChange({ ...state, phase: 'failed', error: res.error }); return; }
    onChange({ ...state, phase: 'result', plan: res.plan, summary: res.summary, basket: res.basket, clash: undefined });
  };

  const save = async (mode: PlanMode | null) => {
    if (busy || !state.plan) return;
    setBusy(true);
    try {
      // 지난 날로 옮겨 둔 끼니는 담지 않는다(오늘부터).
      const today = toDateKey(new Date());
      const keep = state.dates.map((d, k) => k).filter(k => state.dates[k] >= today);
      if (keep.length === 0) { setNote('오늘 이후 날짜로 바꿔 주세요'); return; }
      const dates = keep.map(k => state.dates[k]);
      const plan = keep.map(k => state.plan![k]);
      const clash = await planClashes(dates, plan);
      if (mode === null && clash.length > 0) { onChange({ ...state, clash }); return; }
      const count = saveMealPlan(dates, plan, mode ?? 'overwrite', clash);
      track('recipe_action', 'plan_apply');
      onChange({ ...state, phase: 'saved', savedCount: count, clash: undefined });
    } finally {
      setBusy(false);
    }
  };

  if (state.phase === 'discarded') {
    return <div style={{ marginTop: 8, fontSize: 12.5, color: C.g500 }}>식단을 모두 뺐어요. 다시 짜려면 「일주일 식단 짜 줘」라고 말해 주세요.</div>;
  }

  if (state.phase === 'cancelled' || state.phase === 'expired') {
    return (
      <div style={{ marginTop: 8, fontSize: 12.5, color: C.g500 }}>
        {state.phase === 'cancelled' ? '취소했어요. 크레딧은 쓰지 않았어요.'
          : state.plan ? '날짜가 지난 식단이라 담을 수 없어요. 식단 짜기 화면에서 다시 확인해 주세요.'
          : '시간이 지나 취소됐어요. 크레딧은 쓰지 않았어요.'}
      </div>
    );
  }

  if (state.phase === 'saved') {
    return (
      <div style={{ marginTop: 8, background: '#fff', borderRadius: 18, padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12, border: `1px solid ${C.g100}` }}>
        <span style={{ width: 34, height: 34, borderRadius: '50%', background: C.addbg, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.add} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14.5, fontWeight: 700, color: C.g900 }}>캘린더에 담았어요</div>
          <div style={{ fontSize: 12.5, color: C.g500, marginTop: 2 }}>{state.savedCount}끼</div>
        </div>
        <button type="button" onClick={() => onOpen('/cooking-calendar')} style={{ marginLeft: 'auto', border: 'none', background: 'none', fontSize: 13, fontWeight: 600, color: C.g500, whiteSpace: 'nowrap', cursor: 'pointer' }}>
          보기 ›
        </button>
      </div>
    );
  }

  if (state.phase === 'loading') {
    return (
      <div style={{ ...shell, display: 'flex', alignItems: 'center', gap: 12 }} role="status" aria-live="polite">
        <span className="animate-spin" aria-hidden style={{ width: 20, height: 20, borderRadius: '50%', border: `3px solid ${C.g100}`, borderTopColor: '#FFD600', flex: 'none' }} />
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: C.g900 }}>식단을 짜는 중이에요</div>
          <div style={{ fontSize: 12.5, color: C.g500, marginTop: 2 }}>10~20초쯤 걸려요</div>
        </div>
      </div>
    );
  }

  if (state.phase === 'failed') {
    return (
      <div style={shell}>
        <div style={title}>식단을 못 짰어요</div>
        <div style={{ ...sub, color: C.del }}>{state.error}</div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button type="button" onClick={() => onChange({ ...state, phase: 'cancelled' })} style={btn(false, 1)}>닫기</button>
          {state.ingredientCount > 0 && (
            <button type="button" disabled={busy} onClick={() => void run()} style={btn(true, 2, busy)}>다시 짜기 · {cost}크레딧</button>
          )}
        </div>
      </div>
    );
  }

  if (state.phase === 'result' && state.plan) {
    const plan = state.plan;
    const basket = state.basket;
    return (
      <div style={shell}>
        <div style={title}>{plan.length}일 식단이에요</div>
        {state.summary && (
          <div style={{ fontSize: 13, color: C.g700, marginTop: 6, lineHeight: 1.5 }}>
            <InlineBold text={state.summary} />
          </div>
        )}
        {/* 시작일 바꾸기 — 모든 끼니를 같은 만큼 옮긴다. */}
        {state.dates.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <button
              type="button"
              onClick={() => { setPickStart(v => !v); setOpenRow(null); setPickDate(false); }}
              style={{ border: 'none', background: C.g100, borderRadius: 10, height: 34, padding: '0 12px', fontSize: 13, fontWeight: 700, color: C.g700, cursor: 'pointer' }}
            >
              {dayLabel(state.dates[0])}부터 · 날짜 바꾸기 {pickStart ? '▴' : '▾'}
            </button>
            {pickStart && (
              <div style={{ marginTop: 8, background: C.g100, borderRadius: 14, padding: 10 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: C.g500, marginBottom: 6 }}>시작일을 골라 주세요</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {dateChoices().map(d => (
                    <button key={d} type="button" onClick={() => shiftStart(d)} style={chipStyle(d === state.dates[0])}>{dayLabel(d)}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <div style={{ marginTop: 6 }}>
          {plan.map((r, i) => (
            <div key={`${r.id}-${i}`} style={{ borderBottom: i < plan.length - 1 ? `1px solid ${C.g100}` : 'none' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 0' }}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => { track('recipe_open', String(r.id)); openCookMode({ id: r.id, title: r.title, link: r.link, myIngredients: [] }); }}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } }}
                  style={{ display: 'flex', gap: 12, alignItems: 'center', flex: 1, minWidth: 0, cursor: 'pointer' }}
                >
                  {/* 사진이 먼저 보여야 무슨 요리인지 바로 안다 — 식단 짜기 화면과 같은 사진을 쓴다. 안 불러와져도 자리는 남긴다. */}
                  <span style={{ flex: 'none', width: 64, height: 64, borderRadius: 12, overflow: 'hidden', background: C.g100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {r.thumbnail ? (
                      <img
                        src={getProxiedImageUrl(r.thumbnail)}
                        alt=""
                        loading="lazy"
                        onError={e => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                    ) : (
                      <span aria-hidden style={{ fontSize: 22 }}>&#127869;</span>
                    )}
                  </span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: 'block', fontSize: 12, fontWeight: 700, color: C.g500 }}>{state.dates[i] ? dayLabel(state.dates[i]) : ''}</span>
                    <span style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontSize: 14, fontWeight: 700, color: C.g900, lineHeight: 1.3, marginTop: 1, wordBreak: 'keep-all' }}>{shortRecipeTitle(r.title)}</span>
                    {r.why && <span style={{ display: 'block', fontSize: 12.5, color: C.g500, marginTop: 2, lineHeight: 1.4, wordBreak: 'keep-all' }}><InlineBold text={r.why} /></span>}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="이 끼니 바꾸기"
                  aria-expanded={openRow === i}
                  onClick={() => { setOpenRow(openRow === i ? null : i); setPickDate(false); setPickStart(false); setNote(''); }}
                  style={{ flex: 'none', width: 40, height: 40, borderRadius: 12, border: 'none', background: openRow === i ? C.g900 : C.g100, color: openRow === i ? '#fff' : C.g700, fontSize: 18, fontWeight: 800, cursor: 'pointer', lineHeight: 1 }}
                >
                  &#8943;
                </button>
              </div>
              {openRow === i && (
                <div style={{ marginBottom: 10, background: C.g100, borderRadius: 14, padding: 6 }}>
                  {/* 글자가 두 줄로 꺾이면 안 된다 — 글자 길이에 맞춰 폭을 나누고(빼기는 짧다) 줄바꿈을 막는다. */}
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button type="button" disabled={busy} onClick={() => void swapAt(i)}
                      style={{ ...actStyle, flex: '1.4 1 0', background: '#fff', color: busy ? C.g500 : C.g900 }}>
                      {busy ? '찾는 중…' : '다른 요리로'}
                    </button>
                    <button type="button" onClick={() => setPickDate(v => !v)}
                      style={{ ...actStyle, flex: '1.4 1 0', background: pickDate ? C.g900 : '#fff', color: pickDate ? '#fff' : C.g900 }}>
                      날짜 바꾸기
                    </button>
                    <button type="button" onClick={() => removeAt(i)}
                      style={{ ...actStyle, flex: '0.8 1 0', background: '#fff', color: C.del }}>
                      빼기
                    </button>
                  </div>
                  {pickDate && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {dateChoices().map(d => (
                        <button key={d} type="button" onClick={() => moveTo(i, d)} style={chipStyle(d === state.dates[i])}>{dayLabel(d)}</button>
                      ))}
                    </div>
                  )}
                  {note && <div style={{ fontSize: 12.5, color: C.del, marginTop: 8 }}>{note}</div>}
                </div>
              )}
            </div>
          ))}
        </div>
        {basket && basket.buy_count > 0 && (
          <div style={{ fontSize: 12.5, color: C.g700, marginTop: 10, lineHeight: 1.5 }}>
            <b>사야 할 재료 {basket.buy_count}개</b>
            <span style={{ color: C.g500 }}> · {basket.basket.slice(0, 8).join(', ')}{basket.basket.length > 8 ? ' …' : ''}</span>
          </div>
        )}
        {basket && basket.buy_count === 0 && (
          <div style={{ fontSize: 12.5, color: C.add, marginTop: 10, fontWeight: 600 }}>장 볼 것 없이 가진 재료로 돼요</div>
        )}

        {state.clash ? (
          <div style={{ marginTop: 12, background: C.g100, borderRadius: 14, padding: 12 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: C.g900 }}>이미 계획이 있는 날이 {state.clash.length}일 있어요 ({state.clash.map(shortDate).join(', ')})</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
              {([
                ['fill', '그대로 두고 빈 날만 채우기'],
                ['add', '그 날에 하나 더 담기'],
                ['overwrite', '새 식단으로 덮어쓰기'],
              ] as [PlanMode, string][]).map(([mode, label]) => (
                <button key={mode} type="button" disabled={busy} onClick={() => void save(mode)}
                  style={{ height: 44, borderRadius: 12, border: 'none', background: '#fff', fontSize: 14, fontWeight: 700, color: C.g900, cursor: 'pointer' }}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ marginTop: 14 }}>
            {note && openRow === null && <div style={{ fontSize: 12.5, color: C.del, marginBottom: 8 }}>{note}</div>}
            <div style={{ display: 'flex' }}>
              <button type="button" disabled={busy} onClick={() => void save(null)} style={btn(true, 1, busy)}>
                {busy ? '담는 중…' : '캘린더에 담기'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // confirm
  const none = state.ingredientCount === 0;
  return (
    <div style={shell}>
      <div style={title}>{state.days}일 식단을 짤까요?</div>
      <div style={sub}>{none ? '냉장고에 재료를 먼저 넣어 주세요' : '누르기 전에는 크레딧이 안 들어요'}</div>
      <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, color: C.g700 }}>
        <div>냉장고 재료 <b style={{ color: C.g900 }}>{state.ingredientCount}개</b> 기준</div>
        {state.request && <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>조건 <b style={{ color: C.g900 }}>{state.request}</b></div>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button type="button" onClick={() => onChange({ ...state, phase: 'cancelled' })} style={btn(false, 1)}>취소</button>
        {!none && (
          <button type="button" disabled={busy} onClick={() => void run()} style={btn(true, 2, busy)}>
            {cost}크레딧으로 짜기
          </button>
        )}
      </div>
    </div>
  );
};

export default MealPlanCard;
