import React from 'react';
import Chip from './ui/Chip';
import Sheet from './ui/Sheet';
import { resolveCoupangUrl } from '../utils/coupangLink';
import { preloadCoupangAds } from '../utils/recipeUtils';
import { trackCoupangClick } from '../utils/trackCoupangClick';
import { track } from '../utils/track';

/**
 * 「싸게 해 먹기」 머리 — 내 냉장고의 「이번 주 ○○이 싸요」 줄을 누르면 열리는 상세의 맨 위(2026-12-21, 입구는 2026-12-30 변경).
 *
 * 한 화면이 하는 말은 하나다: **"이번 주엔 ○○가 싸요. 그걸로 이런 걸 해 먹어요."**
 *
 *   전체  → [순위판]  이번 주 싸진 재료 TOP 5(+ 더 보기): 순위 · 재료 · 단위 가격 · ▼%.
 *                     줄을 누르면 그 재료 요리로 좁힌다. 한눈에 '뭐가 싸졌나'를 본다.
 *   재료  → [재료 칩]  전체 · 무 ▼28% · …  (다른 재료로 바로 옮기기 / '전체'로 순위판 복귀)
 *           [시세 카드] 금액 + 평년·지난주·이번 주 막대(골라서 들어온 사람에게만 자세히)
 *   둘 다 맨 아래 "12.18 · KAMIS 전국 평균 소매가 ⓘ" — 숫자 바로 옆에 출처
 *   [목록 제목]  싸진 재료로 만드는 요리 5 / 애호박 요리 1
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
 * 규칙: 퍼센트보다 **금액**을 먼저 쓴다("800원 내렸어요"가 "28%"보다 바로 와닿는다).
 * 하락은 파랑(국내 시세 관례). '최저가'라는 말은 쓰지 않는다 — 시장 시세이지 판매가가 아니다.
 */

export interface FallingIngredient {
  name: string;
  pct: number;
  vs_normal: number | null;
  unit?: string;
  price_now?: number | null;
  price_week_ago?: number | null;
  price_normal?: number | null;
  /** 냉장고에 있나를 볼 이름들(서버 `names_for`). 없으면 이름 하나로만 본다. */
  aliases?: string[];
}

const DOWN = '#2C6BD6';
/** 순위판에 처음 보이는 줄 수. 서버는 최대 8개까지 준다. */
const RANK_PREVIEW = 5;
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
    { label: '평년', v: f.price_normal },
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

/** "지난주보다 800원(28%) 내렸어요 · 평년보다 19% 싸요" */
const DropSentence: React.FC<{ f: FallingIngredient }> = ({ f }) => {
  const diff = f.price_now != null && f.price_week_ago != null ? f.price_week_ago - f.price_now : null;
  const belowNormal = f.vs_normal != null && f.vs_normal <= -5;
  return (
    <>
      지난주보다{' '}
      <b style={{ color: DOWN, fontWeight: 700 }}>
        {diff != null && diff > 0 ? `${won(diff)}(${f.pct}%)` : `${f.pct}%`} 내렸어요
      </b>
      {belowNormal && <> · 평년보다 {Math.abs(f.vs_normal!)}% 싸요</>}
    </>
  );
};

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
  const [expanded, setExpanded] = React.useState(false);
  const picked = falling.find(f => f.name === selected);
  if (falling.length === 0) return null;

  const sourceLine = (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); setInfoOpen(true); }}
      aria-label={`${shortDate(asOf)} 시세 기준. 어떻게 골랐는지 보기`}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 3, marginTop: 8, padding: '4px 0', minHeight: 24,
        border: 0, background: 'none', cursor: 'pointer', fontFamily: 'inherit',
        fontSize: 11, color: 'var(--ink-400)',
      }}
    >
      {shortDate(asOf)} · KAMIS 전국 평균 소매가
      <InfoIcon />
    </button>
  );

  /** 재료를 고른 뒤 다른 재료로 바로 옮겨 가는 칩 줄(파랑 면 — 구역 칩과 층을 나눈다). */
  const chipRow = (
    <div role="group" aria-label="시세가 내린 재료" style={{ display: 'flex', gap: 5, overflowX: 'auto', padding: '0 0 2px', scrollbarWidth: 'none' }}>
      {[{ name: '', pct: 0 } as FallingIngredient, ...falling].map(f => {
        const on = selected === f.name;
        return (
          <Chip
            key={f.name || '__all'} size="sm" interactive selected={on} role="button" aria-pressed={on}
            aria-label={f.name ? `${f.name}, 지난주보다 ${f.pct}% 내림` : '전체 재료 순위 보기'}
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

  const visible = expanded ? falling : falling.slice(0, RANK_PREVIEW);

  return (
    <div style={{ marginTop: 12 }}>
      {picked ? (
        <>
          {chipRow}
          <div style={{ marginTop: 10, padding: '13px 16px 6px', borderRadius: 14, background: 'var(--surface-sub)' }}>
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
            <PriceBars f={picked} />
            {owns(picked) ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 12, fontSize: 12.5, fontWeight: 600, color: LEAF }}>
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4.4 12.6l5.2 5.2 10-11.6" />
                </svg>
                냉장고에 {picked.name}{iGa(picked.name)} 있어요
              </div>
            ) : adsReady && (() => {
              const url = resolveCoupangUrl(picked.name);
              if (!url) return null;
              return (
                <>
                  {/* 문구에 시세 금액을 넣지 않는다 — '2,100원에 사기'처럼 읽히면 쿠팡 판매가와 달라 거짓이 된다. */}
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    onClick={() => {
                      trackCoupangClick({ source: 'cheap', ingredient: picked.name });
                      track('coupang_click', picked.name);
                      onBuyClick?.(picked.name);
                    }}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                      height: 42, marginTop: 12, borderRadius: 10, background: 'var(--brand)',
                      color: '#1A1A1E', fontSize: 14, fontWeight: 700, textDecoration: 'none',
                    }}
                  >
                    {picked.name} 사러 가기
                    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M6 3.5 10.5 8 6 12.5" />
                    </svg>
                  </a>
                  <div style={{ marginTop: 6, fontSize: 10.5, lineHeight: 1.45, color: 'var(--ink-400)', textAlign: 'center', wordBreak: 'keep-all' }}>
                    쿠팡으로 이동해요 · 쿠팡 파트너스 활동으로 수수료를 받을 수 있어요
                  </div>
                </>
              );
            })()}
            {sourceLine}
          </div>
        </>
      ) : (
        // 전체: **이번 주 싸진 재료 순위.** 한눈에 "뭐가 싸졌나"를 읽고, 줄을 누르면 그 재료 요리로 좁힌다.
        // 가로 칩은 4개째부터 화면 밖으로 밀려 '무엇이 싸졌는지'를 한눈에 못 봤다(2026-12-21 피드백).
        // 모양은 급상승 순위 행과 같은 문법(순위 · 이름 · 오른쪽 고정 칸 변화)이다.
        <section aria-label="이번 주 싸진 재료" style={{ padding: '13px 16px 4px', borderRadius: 14, background: 'var(--surface-sub)' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-900)' }}>이번 주 싸진 재료</span>
            <span style={{ fontSize: 11, color: 'var(--ink-400)' }}>지난주 대비</span>
          </div>
          <ol style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }}>
            {visible.map((f, i) => (
              <li key={f.name} style={{ borderTop: i === 0 ? 0 : '1px solid var(--line-200)' }}>
                <button
                  type="button"
                  onClick={() => onSelect(f.name)}
                  aria-label={`${i + 1}위 ${f.name}, 지난주보다 ${f.pct}% 내림${owns(f) ? ', 냉장고에 있음' : ''}. ${f.name} 요리 보기`}
                  style={{
                    display: 'grid', gridTemplateColumns: '22px 1fr auto', alignItems: 'center', columnGap: 10,
                    width: '100%', minHeight: 44, padding: '0', textAlign: 'left',
                    border: 0, background: 'none', cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  <span style={{
                    textAlign: 'center', fontSize: 15, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
                    color: i < 3 ? 'var(--ink-900)' : 'var(--ink-400)',
                  }}>{i + 1}</span>
                  {/* 두 줄: 재료 이름 / 단위 가격 · 냉장고에 있음. 한 줄에 몰면 320px 폰에서 '돼지 앞다리살 100g …'처럼
                      가격이 잘렸다(QA 2026-12-21). 이름은 줄이지 않는다 — 순위판에서 가장 중요한 글자다. */}
                  <span style={{ minWidth: 0, display: 'block', padding: '7px 0' }}>
                    <span style={{ display: 'block', fontSize: 14.5, fontWeight: 700, lineHeight: 1.35, color: 'var(--ink-900)', wordBreak: 'keep-all' }}>{f.name}</span>
                    {(f.price_now != null || owns(f)) && (
                      <span style={{ display: 'block', marginTop: 1, fontSize: 11.5, lineHeight: 1.4, color: 'var(--ink-500)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {f.price_now != null && <>{f.unit ? `${f.unit} ` : ''}{won(f.price_now)}</>}
                        {f.price_now != null && owns(f) && ' · '}
                        {/* 냉장고에 있는 재료는 순위판에서 바로 구분된다 — 무엇을 사야 하는지가 한눈에 보인다. */}
                        {owns(f) && <span style={{ fontWeight: 700, color: LEAF }}>냉장고에 있음</span>}
                      </span>
                    )}
                  </span>
                  <span style={{ fontSize: 13.5, fontWeight: 700, color: DOWN, fontVariantNumeric: 'tabular-nums' }}>
                    <span aria-hidden style={{ fontSize: 9, marginRight: 2, verticalAlign: 1 }}>▼</span>{f.pct}%
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {falling.length > RANK_PREVIEW && (
            <button
              type="button"
              onClick={() => setExpanded(v => !v)}
              aria-expanded={expanded}
              style={{
                display: 'block', width: '100%', height: 36, borderRadius: 0, borderTop: '1px solid var(--line-200)',
                borderLeft: 0, borderRight: 0, borderBottom: 0, background: 'none', cursor: 'pointer', fontFamily: 'inherit',
                fontSize: 12.5, fontWeight: 600, color: 'var(--ink-500)',
              }}
            >
              {expanded ? '접기' : `${falling.length - RANK_PREVIEW}개 더 보기`}
            </button>
          )}
          {sourceLine}
        </section>
      )}

      {count > 0 && (
        <div style={{ margin: '20px 0 0', fontSize: 14, fontWeight: 700, color: 'var(--ink-900)' }}>
          {picked ? `${picked.name} 요리` : '싸진 재료로 만드는 요리'}
          <span style={{ marginLeft: 5, color: 'var(--ink-400)', fontWeight: 600 }}>{count}</span>
        </div>
      )}

      <Sheet open={infoOpen} onClose={() => setInfoOpen(false)} title="이렇게 골랐어요">
        <div style={{ padding: '4px 22px 8px', fontSize: 14, lineHeight: 1.65, color: 'var(--ink-700)', wordBreak: 'keep-all' }}>
          <p style={{ margin: '0 0 14px' }}>
            이번 주 시세가 내린 재료가 <b>주재료</b>로 들어간 요리를 모았어요.
            양념처럼 조금 들어가는 재료는 세지 않아요.
          </p>
          <ul style={{ margin: 0, paddingLeft: 18, listStyle: 'disc', display: 'grid', gap: 8 }}>
            <li>지난주보다 <b>10% 넘게</b> 내렸고, <b>평년보다 비싸지 않은</b> 재료만 골라요.</li>
            <li>시세는 aT 농산물유통정보(KAMIS)의 <b>전국 평균 소매가</b>예요. 쇼핑몰·마트 판매가와 다를 수 있어요.</li>
            <li>매일 아침 새로 모아요. 주말·공휴일엔 직전 평일 값을 보여 드려요.</li>
            <li>두부·어묵·양념 같은 가공식품은 시세가 없어 여기엔 안 나와요.</li>
          </ul>
          <p style={{ margin: '16px 0 0', fontSize: 12.5, color: 'var(--ink-500)' }}>{shortDate(asOf)} 시세 기준</p>
        </div>
      </Sheet>
    </div>
  );
};

export default CheapHeader;
