import React from 'react';
import Chip from './ui/Chip';
import Sheet from './ui/Sheet';

/**
 * 「싸게 해 먹기」 머리 — 요즘인기 › 싸게 해 먹기 구역 맨 위(2026-12-21).
 *
 * 한 화면이 하는 말은 하나다: **"이번 주엔 ○○가 싸요. 그걸로 이런 걸 해 먹어요."**
 *
 *   [재료 칩]    전체 · 무 ▼28% · 애호박 ▼21% …     ← 목록을 좁힌다(구역 칩과 모양을 다르게: 파랑 면)
 *   [시세 카드]  전체  → 한 줄 요약 "이번 주엔 무가 가장 많이 내렸어요 · 1개 2,100원"(누르면 무로 좁힘)
 *               재료  → 금액 + 평년·지난주·이번 주 막대(골라서 들어온 사람에게만 자세히)
 *               맨 아래 "12.18 · KAMIS 전국 평균 소매가 ⓘ" — 숫자 바로 옆에 출처
 *   [목록 제목]  싸진 재료로 만드는 요리 5 / 애호박 요리 1
 *
 * 다듬은 기록(v1 → v3):
 * - v1: 칩 + 회색 안내문 3줄. 안내문이 본문보다 먼저 읽혀 '약관 화면'처럼 보였다.
 * - v2: 금액 카드 + 막대. 레시피가 2.5줄밖에 안 보였고, 구역 칩·재료 칩이 같은 검정 알약이라
 *       어느 줄이 큰 갈래인지 안 보였다. 기간 드롭다운 자리의 기준일은 숫자와 멀었다.
 * - v3: 전체일 땐 카드를 한 줄로 접고, 재료를 골랐을 때만 막대를 편다. 재료 칩은 파랑 면.
 *       기준일·출처는 카드 안으로. 건수는 목록 제목에 붙인다.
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
}

const DOWN = '#2C6BD6';
const DOWN_SOFT = '#EDF3FD';
const won = (n?: number | null) => (n == null ? '' : `${n.toLocaleString('ko-KR')}원`);

/** '12.18' — 연도는 뺀다(이번 주 이야기라 헷갈릴 일이 없다). */
export const shortDate = (iso: string) => {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${Number(m)}.${Number(d)}`;
};

/** 한국어 조사: 받침 있으면 '이', 없으면 '가'. (무가 / 애호박이 / 삼겹살이) */
const iGa = (word: string) => {
  const c = word.charCodeAt(word.length - 1);
  if (c < 0xac00 || c > 0xd7a3) return '이(가)';
  return (c - 0xac00) % 28 ? '이' : '가';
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
}

const CheapHeader: React.FC<CheapHeaderProps> = ({ falling, selected, onSelect, asOf, count }) => {
  const [infoOpen, setInfoOpen] = React.useState(false);
  const picked = falling.find(f => f.name === selected);
  const top = falling[0];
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

  return (
    <div style={{ marginTop: 12 }}>
      <div role="group" aria-label="시세가 내린 재료" style={{ display: 'flex', gap: 5, overflowX: 'auto', padding: '0 0 2px', scrollbarWidth: 'none' }}>
        {[{ name: '', pct: 0 } as FallingIngredient, ...falling].map(f => {
          const on = selected === f.name;
          return (
            <Chip
              key={f.name || '__all'} size="sm" interactive selected={on} role="button" aria-pressed={on}
              aria-label={f.name ? `${f.name}, 지난주보다 ${f.pct}% 내림` : '전체'}
              onClick={() => onSelect(on && f.name ? '' : f.name)}
              style={{
                flexShrink: 0, padding: '0 10px', fontSize: 12.5,
                // 구역 칩(검정 알약)과 층을 나눈다 — 이 줄은 '목록 좁히기'라 한 단계 가벼운 파랑 면.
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

      {picked ? (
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
          {sourceLine}
        </div>
      ) : top && (
        // 전체: 한 줄 요약. 윗부분을 누르면 그 재료로 좁힌다.
        // (카드 통째를 버튼으로 만들면 안의 ⓘ 버튼과 겹친다 — 누를 곳을 나눈다)
        <div style={{ marginTop: 10, padding: '0 14px 4px 16px', borderRadius: 14, background: 'var(--surface-sub)' }}>
          <button
            type="button"
            onClick={() => onSelect(top.name)}
            aria-label={`${top.name} 요리만 보기`}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '12px 0 0', textAlign: 'left',
              border: 0, background: 'none', cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 14.5, fontWeight: 700, color: 'var(--ink-900)', wordBreak: 'keep-all' }}>
                이번 주엔 <span style={{ color: DOWN }}>{top.name}</span>{iGa(top.name)} 가장 많이 내렸어요
              </span>
              <span style={{ display: 'block', marginTop: 2, fontSize: 12.5, color: 'var(--ink-500)', fontVariantNumeric: 'tabular-nums', wordBreak: 'keep-all' }}>
                {top.price_now != null && <>지금 {top.unit ? `${top.unit} ` : ''}{won(top.price_now)}</>}
                {top.price_now != null && top.price_week_ago != null && top.price_week_ago > top.price_now
                  ? <> · <b style={{ color: DOWN, fontWeight: 700 }}>지난주보다 {won(top.price_week_ago - top.price_now)} 싸요</b></>
                  : <> · <b style={{ color: DOWN, fontWeight: 700 }}>{top.pct}% 내림</b></>}
              </span>
            </span>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="var(--ink-400)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 3.5 10.5 8 6 12.5" />
            </svg>
          </button>
          {sourceLine}
        </div>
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
