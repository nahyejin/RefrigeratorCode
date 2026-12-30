import React from 'react';

/**
 * 쿡 AI 가 대화 안에 붙이는 카드들(식단·냉장고 바꾸기·요리 하기)의 **공통 모양**(2026-12-30).
 *
 * 예전엔 카드마다 같은 값을 따로 적어 조금씩 어긋났고, 큰 그림자가 대화 영역 가장자리에서 잘려 보였다.
 * 그림자 대신 얇은 테두리 하나, 제목 17px → 설명 13px → 내용 → 버튼 순서로 통일한다.
 * 버튼 높이는 둘뿐이다: 카드의 결정 버튼 40px(`cardBtn`), 카드 안의 작은 버튼·고르는 칸 34px(`ROW_BTN_H`). 48px 로 뒀더니 대화 안에서 너무 커 보였다(사용자 지적).
 *
 * ⚠️ 버튼에는 **padding 을 꼭 적는다.** index.css 의 `button { padding: 0.6em 1.2em }` 가 남아 있어, 좁은 정사각형 버튼에 안 적으면
 * 안의 그림이 오른쪽으로 밀려난다(식단 카드의 ⋯ 가 그랬다).
 */
export const CC = {
  g900: '#17181C', g700: '#45474F', g500: '#767A83', g300: '#D1D3D8', g100: '#F2F3F6', line: 'var(--line-200)',
  brand: 'var(--action)', add: '#12855A', addbg: '#E6F5EE', del: '#D33B2F', delbg: '#FDECEA',
};

/** 카드 안의 작은 버튼(⋯ 메뉴·날짜·고르는 칸) 높이 */
export const ROW_BTN_H = 34;

export const cardShell: React.CSSProperties = {
  marginTop: 8, background: '#fff', borderRadius: 18, padding: '18px 16px 16px', border: `1px solid ${CC.line}`,
};
export const cardTitle: React.CSSProperties = { fontSize: 17, fontWeight: 700, lineHeight: 1.35, letterSpacing: '-.3px', color: CC.g900, wordBreak: 'keep-all' };
export const cardSub: React.CSSProperties = { fontSize: 13, color: CC.g500, marginTop: 4, lineHeight: 1.5, wordBreak: 'keep-all' };
export const cardBtn = (primary: boolean, flex: number, disabled = false): React.CSSProperties => ({
  flex, height: 40, padding: '0 6px', whiteSpace: 'nowrap', borderRadius: 10, border: 'none', cursor: disabled ? 'default' : 'pointer',
  background: disabled || !primary ? CC.g100 : CC.brand,
  color: disabled ? CC.g500 : primary ? '#FFFFFF' : CC.g700, fontSize: 14, fontWeight: 700,
});
/** 정사각형 그림 버튼. 바탕 없이 그림만, 누르는 자리는 44px, 그림이 카드 오른쪽 선에 맞게 살짝 밖으로. */
export const iconBtn: React.CSSProperties = {
  flex: 'none', width: 44, height: 44, padding: 0, marginRight: -12, border: 'none', background: 'transparent', cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: CC.g500,
};
/** 체크 버튼 — 보이는 원은 24px, 누르는 자리는 44px */
export const checkBtn = (disabled: boolean): React.CSSProperties => ({
  border: 'none', background: 'none', padding: 10, margin: -10, cursor: disabled ? 'default' : 'pointer', display: 'flex', flex: 'none',
});

export const MoreDots: React.FC = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
  </svg>
);
export const Chevron: React.FC<{ up?: boolean; right?: boolean; size?: number }> = ({ up, right, size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden style={{ flex: 'none', transform: right ? 'rotate(-90deg)' : up ? 'rotate(180deg)' : undefined }}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const Check: React.FC<{ on: boolean; disabled?: boolean }> = ({ on, disabled }) => (
  <span
    aria-hidden
    style={{
      width: 24, height: 24, borderRadius: '50%', flex: 'none', boxSizing: 'border-box',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: on ? CC.brand : 'transparent',
      border: on ? 'none' : `2px solid ${disabled ? CC.g100 : CC.g300}`,
    }}
  >
    {on && (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    )}
  </span>
);

/** 끝난 카드 한 줄: 체크 · 무엇을 했는지 · 「보기」 */
export const DoneCard: React.FC<{ title: string; lines?: string[]; warn?: string; onView?: () => void }> = ({ title, lines = [], warn, onView }) => (
  <div style={{ ...cardShell, padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
    <span style={{ width: 28, height: 28, borderRadius: '50%', background: CC.addbg, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={CC.add} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    </span>
    <div style={{ minWidth: 0, flex: 1 }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: CC.g900 }}>{title}</div>
      {lines.map((line, i) => (
        <div key={i} style={{ fontSize: 13, color: CC.g500, marginTop: 2, lineHeight: 1.45, wordBreak: 'keep-all' }}>{line}</div>
      ))}
      {warn && <div style={{ fontSize: 12.5, color: CC.del, marginTop: 2 }}>{warn}</div>}
    </div>
    {onView && (
      <button type="button" onClick={onView}
        style={{ flex: 'none', height: 40, padding: '0 0 0 8px', border: 'none', background: 'none', fontSize: 14, fontWeight: 600, color: CC.g700, whiteSpace: 'nowrap', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
        보기<Chevron right />
      </button>
    )}
  </div>
);
