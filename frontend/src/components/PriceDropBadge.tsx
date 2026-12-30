import React from 'react';

/** 제철이면서 예년 이맘때보다 싼 주재료 표시 — `제철 굴 ▼27%`. 제철은 초록, 하락은 파랑(국내 시세 관례). 없으면 아무것도 그리지 않는다. */
const PriceDropBadge: React.FC<{ drops: { name: string; pct: number }[] }> = ({ drops }) => {
  if (drops.length === 0) return null;
  const [top] = drops;
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 3, padding: '0 6px', borderRadius: 5, whiteSpace: 'nowrap',
      background: '#EDF3FD', color: '#2C6BD6', fontSize: 11, fontWeight: 700, lineHeight: '18px', fontVariantNumeric: 'tabular-nums',
    }}>
      <span className="sr-only">예년 이맘때보다 싼 재료 </span>
      <span style={{ color: 'var(--brand-leaf, #1E9252)' }}>제철</span>
      {top.name}
      <span><span aria-hidden style={{ fontSize: 8, marginRight: 1, verticalAlign: 1 }}>▼</span>{top.pct}%</span>
      {drops.length > 1 && <span style={{ fontWeight: 500 }}>외 {drops.length - 1}</span>}
    </span>
  );
};

export default PriceDropBadge;
