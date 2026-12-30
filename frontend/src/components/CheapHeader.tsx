import { COUPANG_NOTE } from './CoupangDisclaimer';
import React from 'react';
import Chip from './ui/Chip';
import Sheet from './ui/Sheet';
import IngredientArt from './IngredientArt';
import { resolveCoupangUrl } from '../utils/coupangLink';
import { coupangAdsCache, preloadCoupangAds } from '../utils/recipeUtils';
import { trackCoupangClick } from '../utils/trackCoupangClick';
import { track } from '../utils/track';

/**
 * 「제철 밥상」(옛 이름 「싸게 해 먹기」·「제철 장보기」·「제철 요리」 — 장을 보는 게 아니라 해 먹는 게 목적이라 2026-12-30 변경) 머리 — 내 냉장고의 「제철 ○○이 싸요」 줄을 누르면 열리는 상세의 맨 위(2026-12-21, 입구는 2026-12-30 변경).
 *
 * 한 화면이 하는 말은 하나다: **"지금 제철인데 ○○가 싸요. 바로 사서 이런 걸 해 먹어요."**
 *
 *   전체  → [순위판]  「지금 싼 제철 재료」: 그림 · 재료 · 제철 달 · N% 싸요 · 단위 가격 · [사기](쿠팡). 5개까지, 넘으면 「더 보기」.
 *                     아래에 「그 밖에 싼 재료」(제철이 아니거나 연중 나오는 것)를 3개까지 + 「더 보기」.
 *                     줄을 누르면 그 재료 요리로 좁힌다. 한눈에 '뭐가 싸졌나'를 본다.
 *   재료  → [재료 칩]  전체 · 무 ▼28% · …  (다른 재료로 바로 옮기기 / '전체'로 순위판 복귀)
 *           [시세 카드] 금액 + 평년·지난주·이번 주 막대(골라서 들어온 사람에게만 자세히)
 *   둘 다 맨 아래 "12.18 · KAMIS 전국 평균 소매가 ⓘ" — 숫자 바로 옆에 출처
 *   [목록 제목]  싼 재료로 만드는 요리 5 / 애호박 요리 1
 *
 * 다듬은 기록(v1 → v3):
 * - v1: 칩 + 회색 안내문 3줄. 안내문이 본문보다 먼저 읽혀 '약관 화면'처럼 보였다.
 * - v2: 금액 카드 + 막대. 레시피가 2.5줄밖에 안 보였고, 구역 칩·재료 칩이 같은 검정 알약이라
 *       어느 줄이 큰 갈래인지 안 보였다. 기간 드롭다운 자리의 기준일은 숫자와 멀었다.
 * - v3: 전체일 땐 카드를 한 줄로 접고, 재료를 골랐을 때만 막대를 편다. 재료 칩은 파랑 면.
 *       기준일·출처는 카드 안으로. 건수는 목록 제목에 붙인다.
 * - v5: 전체의 가로 칩 + 1위 요약 → **순위판**. 칩은 4개째부터 화면 밖이라 '이번 주 뭐가 싸졌나'를
 *       한눈에 못 봤다. 순위판 → 재료 선택 → 칩 + 상세 카드 의 두 단계로 나눈다.
 *
 * 기준(2026-12-30): 지난주가 아니라 **예년 이맘때(평년)** 와 견준다 — 제철이라 해마다 내리는 것을 '싸졌다'고 하지 않는다.
 * 하락은 파랑(국내 시세 관례). '최저가'라는 말은 쓰지 않는다 — 시장 시세이지 판매가가 아니다.
 */

export interface FallingIngredient {
  name: string;
  /** 예년 이맘때(평년)보다 몇 % 싼가. */
  pct: number;
  vs_normal: number | null;
  unit?: string;
  price_now?: number | null;
  price_week_ago?: number | null;
  price_normal?: number | null;
  /** 냉장고에 있나를 볼 이름들(서버 `names_for`). 없으면 이름 하나로만 본다. */
  aliases?: string[];
  /** 지금 제철이면 '11~2월', 아니면 null. */
  season?: string | null;
}

const DOWN = '#2C6BD6';
/** 시세 이름과 쿠팡 링크 표의 이름이 다른 것(같은 상품일 때만). */
const BUY_NAME: Record<string, string> = { '계란': '달걀', '돼지 앞다리살': '돼지고기앞다리살' };
/** 링크 표에 그 이름이 그대로 있으면 그것부터 — `resolveCoupangUrl` 은 비슷한 말로 바꿔 찾아 방울토마토가 토마토 상품으로 간다. */
const buyUrl = (name: string) => {
  const key = BUY_NAME[name] || name;
  const exact = coupangAdsCache?.[key]?.reduce((a, b) => (a.priority <= b.priority ? a : b));
  return exact?.url || resolveCoupangUrl(key);
};
const DOWN_SOFT = '#EDF3FD';
const won = (n?: number | null) => (n == null ? '' : `${n.toLocaleString('ko-KR')}원`);

const LEAF = 'var(--brand-leaf, #1E9252)';
const norm = (s: string) => (s || '').replace(/\s+/g, '').toLowerCase();

/** 한국어 조사: 받침 있으면 '이', 없으면 '가'. (무가 / 애호박이) */
export const iGa = (word: string) => {
  const c = word.charCodeAt(word.length - 1);
  if (c < 0xac00 || c > 0xd7a3) return '이(가)';
  return (c - 0xac00) % 28 ? '이' : '가';
};

/** '12.18' — 연도는 뺀다(이번 주 이야기라 헷갈릴 일이 없다). */
export const shortDate = (iso: string) => {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${Number(m)}.${Number(d)}`;
};

/** 평년·지난주·이번 주 세 값을 가로 막대로. 가장 비싼 값이 꽉 찬 폭이다. */
const PriceBars: React.FC<{ f: FallingIngredient }> = ({ f }) => {
  const rows = [
    { label: '예년', v: f.price_normal },
    { label: '지난주', v: f.price_week_ago },
    { label: '이번 주', v: f.price_now, now: true },
  ].filter(r => r.v != null) as { label: string; v: number; now?: boolean }[];
  if (rows.length < 2) return null;
  const max = Math.max(...rows.map(r => r.v));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '38px 1fr 44px', alignItems: 'center', rowGap: 4, columnGap: 8, marginTop: 10 }}>
      {rows.map(r => (
        <React.Fragment key={r.label}>
          <span style={{ fontSize: 11, color: r.now ? 'var(--ink-900)' : 'var(--ink-500)', fontWeight: r.now ? 700 : 400 }}>{r.label}</span>
          <span style={{ height: 5, borderRadius: 3, background: 'var(--line-200)', overflow: 'hidden' }}>
            <span style={{
              display: 'block', height: '100%', width: `${Math.max(8, (r.v / max) * 100)}%`, borderRadius: 3,
              background: r.now ? DOWN : 'var(--ink-300)',
            }} />
          </span>
          <span style={{
            fontSize: 11, fontVariantNumeric: 'tabular-nums', textAlign: 'right',
            color: r.now ? DOWN : 'var(--ink-500)', fontWeight: r.now ? 700 : 400,
          }}>{r.v.toLocaleString('ko-KR')}</span>
        </React.Fragment>
      ))}
    </div>
  );
};

const InfoIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4">
    <circle cx="8" cy="8" r="6.3" /><path d="M8 7.2v4M8 4.8v.1" strokeLinecap="round" />
  </svg>
);

/** 조사 로/으로 — 받침이 없거나 ㄹ 이면 '로'. */
const euRo = (w: string) => {
  const j = (w.charCodeAt(w.length - 1) - 0xac00) % 28;
  return j === 0 || j === 8 ? '로' : '으로';
};

const DropSentence: React.FC<{ f: FallingIngredient }> = ({ f }) => (
  <>{f.season && <><b style={{ color: LEAF, fontWeight: 700 }}>{f.season} 제철</b> · </>}예년 이맘때보다 <b style={{ color: DOWN, fontWeight: 700 }}>{f.pct}% 싸요</b></>
);

interface CheapHeaderProps {
  falling: FallingIngredient[];
  selected: string;
  onSelect: (name: string) => void;
  asOf: string;
  /** 아래 목록 건수 — 목록 제목에 붙인다. 0 이면 제목을 그리지 않는다(빈 화면 문구가 대신 말한다). */
  count: number;
  /** 내 냉장고 재료 이름. 있는 재료엔 '사러 가기' 대신 '냉장고에 있어요'. */
  myIngredients?: string[];
  /** '사러 가기'를 누른 순간 — 돌아오면 '사셨나요? → 냉장고에 담기'를 묻는다(utils/usePurchaseConfirm). */
  onBuyClick?: (name: string) => void;
}

const CheapHeader: React.FC<CheapHeaderProps> = ({ falling, selected, onSelect, asOf, count, myIngredients = [], onBuyClick }) => {
  const [infoOpen, setInfoOpen] = React.useState(false);
  /**
   * 쿠팡 파트너스 링크 표(coupang_ads.csv)를 다 읽은 뒤에만 '사러 가기'를 그린다.
   * 먼저 그리면 그 순간 링크는 파트너스가 아니라 그냥 쿠팡 검색이라 수수료가 안 붙는다(CoupangAdCard 와 같은 이유).
   */
  const [adsReady, setAdsReady] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    preloadCoupangAds().then(() => { if (alive) setAdsReady(true); }).catch(() => { if (alive) setAdsReady(true); });
    return () => { alive = false; };
  }, []);
  const mine = React.useMemo(() => new Set(myIngredients.map(norm)), [myIngredients]);
  /** 이름이 **통째로** 같아야 있음으로 본다(`무말랭이`가 있다고 `무`가 있는 게 아니다). */
  const owns = (f: FallingIngredient) => (f.aliases?.length ? f.aliases : [f.name]).some(n => mine.has(norm(n)));
  const [opened, setOpened] = React.useState<Set<string>>(new Set());
  const picked = falling.find(f => f.name === selected);
  if (falling.length === 0) return null;
  const seasonal = falling.filter(f => f.season);
  const others = falling.filter(f => !f.season);
  const onBuy = (name: string) => {
    trackCoupangClick({ source: 'cheap', ingredient: name });
    track('coupang_click', name);
    onBuyClick?.(name);
  };

  const sourceLine = (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); setInfoOpen(true); }}
      aria-label={`${shortDate(asOf)} 시세 기준. 어떻게 골랐는지 보기`}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 3, marginTop: picked ? 8 : 0, padding: '4px 0', whiteSpace: 'nowrap', letterSpacing: '-0.2px', minHeight: 24,
        border: 0, background: 'none', cursor: 'pointer', fontFamily: 'inherit',
        fontSize: 11, color: 'var(--ink-500)',
      }}
    >
      예년 이맘때와 비교한 KAMIS 전국 평균 소매가 · {shortDate(asOf)}
      <InfoIcon />
    </button>
  );

  /** 재료를 고른 뒤 다른 재료로 바로 옮겨 가는 칩 줄(파랑 면 — 구역 칩과 층을 나눈다). */
  const chipRow = (
    <div role="group" aria-label="이번 주 싼 재료" style={{ display: 'flex', gap: 5, overflowX: 'auto', padding: '0 0 2px', scrollbarWidth: 'none' }}>
      {[{ name: '', pct: 0 } as FallingIngredient, ...falling].map(f => {
        const on = selected === f.name;
        return (
          <Chip
            key={f.name || '__all'} size="sm" interactive selected={on} role="button" aria-pressed={on}
            aria-label={f.name ? `${f.name}, 예년 이맘때보다 ${f.pct}% 쌈` : '전체 재료 순위 보기'}
            onClick={() => onSelect(on && f.name ? '' : f.name)}
            style={{
              flexShrink: 0, padding: '0 10px', fontSize: 12.5,
              ...(on ? { background: DOWN_SOFT, borderColor: DOWN, color: DOWN, fontWeight: 700 } : {}),
            }}
          >
            {f.name || '전체'}
            {f.name && (
              <span aria-hidden style={{ marginLeft: 4, fontWeight: 700, color: DOWN, fontVariantNumeric: 'tabular-nums' }}>
                <span style={{ fontSize: 8, marginRight: 1, verticalAlign: 1 }}>▼</span>{f.pct}%
              </span>
            )}
          </Chip>
        );
      })}
    </div>
  );

  /** 당근 목록 문법: 왼쪽 그림 · 이름 · 굵은 값 · 오른쪽 버튼. 상자로 감싸지 않는다. 처음엔 `first`개만, 나머지는 「더 보기」. */
  const renderBoard = (key: string, title: string, list: FallingIngredient[], limit: number) => {
    const first = list.length === limit + 1 ? list.length : limit;      // 하나 남았으면 그냥 보여 준다
    const open = opened.has(key);
    return (
      <section aria-label={title}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.3px', color: 'var(--ink-900)' }}>{title}</h2>
        <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0 }}>
          {(open ? list : list.slice(0, first)).map(f => {
            const url = adsReady && !owns(f) ? buyUrl(f.name) : null;
            return (
              <li key={f.name} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => onSelect(f.name)}
                  aria-label={`${f.name}, ${f.season ? `${f.season} 제철, ` : ''}예년 이맘때보다 ${f.pct}% 쌈${owns(f) ? ', 냉장고에 있음' : ''}. ${f.name} 요리 보기`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 14, flex: 1, minWidth: 0, padding: '9px 0', textAlign: 'left',
                    border: 0, background: 'none', cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  <IngredientArt name={f.name} size={68} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 16, fontWeight: 600, lineHeight: 1.35, color: 'var(--ink-900)', wordBreak: 'keep-all' }}>
                      {f.name}
                      {f.season && <span style={{ marginLeft: 6, fontSize: 12, fontWeight: 600, color: LEAF, whiteSpace: 'nowrap' }}>{f.season} 제철</span>}
                    </span>
                    <span style={{ display: 'block', marginTop: 2, fontSize: 15.5, fontWeight: 800, lineHeight: 1.35, color: DOWN, fontVariantNumeric: 'tabular-nums' }}>
                      {f.pct}% 싸요
                    </span>
                    {f.price_now != null && (
                      <span style={{ display: 'block', marginTop: 1, fontSize: 12.5, lineHeight: 1.4, color: 'var(--ink-500)', fontVariantNumeric: 'tabular-nums' }}>
                        {f.unit ? `${f.unit} ` : ''}{won(f.price_now)}
                      </span>
                    )}
                  </span>
                </button>
                {/* 있는 재료는 사라고 하지 않는다. 이 화면의 주인공은 요리라 버튼은 색 면 없이 얇은 테두리로 조용하게. */}
                {owns(f) ? (
                  <span style={{ flex: 'none', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-500)' }}>냉장고에 있음</span>
                ) : url && (
                  <a
                    href={url} target="_blank" rel="noopener noreferrer sponsored"
                    aria-label={`${f.name} 쿠팡에서 사기`}
                    onClick={() => onBuy(f.name)}
                    style={{ flex: 'none', padding: '5px 0', textDecoration: 'none' }}
                  >
                    <span style={{
                      display: 'inline-flex', alignItems: 'center', gap: 5, height: 34, padding: '0 13px 0 11px', borderRadius: 17,
                      border: '1px solid var(--line-200)', background: 'var(--surface)', color: 'var(--ink-700)', fontSize: 13, fontWeight: 600,
                    }}>
                      <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2.5 4h2.6l2.5 11.2h10.6L20.5 7.5H6" /><circle cx="9" cy="19.5" r="1.3" /><circle cx="17" cy="19.5" r="1.3" />
                      </svg>
                      사기
                    </span>
                  </a>
                )}
              </li>
            );
          })}
        </ul>
        {/* 쿠팡 고지 — 맨 위에 있으니 제목보다 먼저 읽혀(2026-12-30 「가독성을 해친다」) 「사기」 버튼이 있는 목록 **바로 아래**로. */}
        {adsReady && list.some(f => !owns(f)) && (
          <div style={{ margin: '6px 0 0', fontSize: 11.5, lineHeight: 1.5, color: 'var(--ink-500)', wordBreak: 'keep-all' }}>{COUPANG_NOTE}</div>
        )}
        {list.length > first && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpened(prev => { const next = new Set(prev); if (open) next.delete(key); else next.add(key); return next; })}
            style={{
              display: 'block', width: '100%', height: 44, marginTop: 8, borderRadius: 12, border: '1px solid var(--line-200)',
              background: 'var(--surface)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, fontWeight: 600, color: 'var(--ink-700)',
            }}
          >
            {open ? '접기' : `${list.length - first}개 더 보기`}
          </button>
        )}
      </section>
    );
  };

  return (
    <div style={{ marginTop: 12 }}>
      {picked ? (
        <>
          {chipRow}
          <div style={{ marginTop: 10, padding: '13px 16px 6px', borderRadius: 14, background: 'var(--surface-sub)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <IngredientArt name={picked.name} size={56} />
            <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 16, fontWeight: 800, color: 'var(--ink-900)' }}>{picked.name}</span>
              {picked.price_now != null && (
                <span style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink-900)', fontVariantNumeric: 'tabular-nums' }}>
                  {picked.unit ? `${picked.unit} ` : ''}{won(picked.price_now)}
                </span>
              )}
            </div>
            <div style={{ marginTop: 2, fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-700)', wordBreak: 'keep-all' }}>
              <DropSentence f={picked} />
            </div>
            </div>
            </div>
            <PriceBars f={picked} />
            {owns(picked) ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 12, fontSize: 12.5, fontWeight: 600, color: LEAF }}>
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4.4 12.6l5.2 5.2 10-11.6" />
                </svg>
                냉장고에 {picked.name}{iGa(picked.name)} 있어요
              </div>
            ) : adsReady && (() => {
              const url = buyUrl(picked.name);
              if (!url) return null;
              return (
                <>
                  {/* 문구에 시세 금액을 넣지 않는다 — '2,100원에 사기'처럼 읽히면 쿠팡 판매가와 달라 거짓이 된다. */}
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    onClick={() => onBuy(picked.name)}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                      height: 42, marginTop: 12, borderRadius: 10, background: 'var(--action)',
                      color: '#FFFFFF', fontSize: 14, fontWeight: 700, textDecoration: 'none',
                    }}
                  >
                    {picked.name} 사러 가기
                    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M6 3.5 10.5 8 6 12.5" />
                    </svg>
                  </a>
                  <div style={{ marginTop: 6, fontSize: 11, lineHeight: 1.45, color: 'var(--ink-500)', textAlign: 'center', wordBreak: 'keep-all' }}>
                    {COUPANG_NOTE}
                  </div>
                </>
              );
            })()}
            {sourceLine}
          </div>
        </>
      ) : (
        // 전체: 줄을 누르면 그 재료 요리로 좁히고, 오른쪽 「사기」는 바로 쿠팡으로 간다.
        <div style={{ display: 'grid', gap: 28 }}>
          {seasonal.length > 0 && renderBoard('season', '지금 싼 제철 재료', seasonal, 5)}
          {others.length > 0 && renderBoard('others', '그 밖에 싼 재료', others, 3)}
          <div>{sourceLine}</div>
        </div>
      )}

      {count > 0 && (
        // 이 화면의 주인공 — 재료 표와 섞이지 않게 화면 끝까지 가는 띠로 끊고, 재료 표 제목보다 크게.
        <div style={{ margin: '24px -20px 0', padding: '24px 20px 0', borderTop: '8px solid var(--surface-sub)' }}>
          <h2 style={{ margin: 0, fontSize: 21, fontWeight: 800, lineHeight: 1.35, letterSpacing: '-0.5px', color: 'var(--ink-900)', wordBreak: 'keep-all' }}>
            지금 싼 {picked ? `${picked.name}${euRo(picked.name)}` : '제철 재료로'} 만든 요리
            <span style={{ marginLeft: 6, color: 'var(--ink-400)', fontWeight: 600 }}>{count}</span>
          </h2>
        </div>
      )}

      <Sheet open={infoOpen} onClose={() => setInfoOpen(false)} title="이렇게 골랐어요">
        <div style={{ padding: '4px 22px 8px', fontSize: 14, lineHeight: 1.65, color: 'var(--ink-700)', wordBreak: 'keep-all' }}>
          <p style={{ margin: '0 0 14px' }}>
            <b>제철이면서 싼 재료</b>와, 그 재료가 <b>주재료</b>인 요리를 모았어요.
            양념처럼 조금 들어가는 재료는 세지 않아요.
          </p>
          <ul style={{ margin: 0, paddingLeft: 18, listStyle: 'disc', display: 'grid', gap: 8 }}>
            <li>제철 재료는 <b>예년 이맘때보다 5% 이상</b> 쌀 때, 그 밖의 재료는 <b>15% 이상</b> 쌀 때 골라요.</li>
            <li>지난주보다 <b>3% 넘게 오른</b> 재료는 빼요.</li>
            <li>제철은 많이 나고 맛이 좋은 달이에요. 지역과 품종에 따라 조금 달라요.</li>
            <li>예년 값은 <b>최근 5년 같은 시기</b>의 평균(평년)이에요.</li>
            <li>시세는 aT 농산물유통정보(KAMIS)의 <b>전국 평균 소매가</b>예요. 쇼핑몰·마트 판매가와 다를 수 있어요.</li>
            <li>매일 새로 모아요. 아직 값이 안 나온 날과 주말·공휴일엔 직전 평일 값을 보여 드려요.</li>
            <li>두부·어묵·양념 같은 가공식품은 시세가 없어 여기엔 안 나와요.</li>
          </ul>
          <p style={{ margin: '16px 0 0', fontSize: 12.5, color: 'var(--ink-500)' }}>{shortDate(asOf)} 시세 기준</p>
        </div>
      </Sheet>
    </div>
  );
};

export default CheapHeader;
