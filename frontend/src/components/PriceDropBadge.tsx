import React from 'react';

/** 이번 주 시세가 내린 주재료 표시 — `굴 ▼10%`. 하락은 파랑(국내 시세 관례). 내린 게 없으면 아무것도 그리지 않는다. */
const PriceDropBadge: React.FC<{ drops: { name: string; pct: number }[] }> = ({ drops }) => {
  if (drops.length === 0) return null;
  const [top] = drops;
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 3, padding: '0 6px', borderRadius: 5, whiteSpace: 'nowrap',
      background: '#EDF3FD', color: '#2C6BD6', fontSize: 11, fontWeight: 700, lineHeight: '18px', fontVariantNumeric: 'tabular-nums',
    }}>
      <span className="sr-only">이번 주 시세 하락 </span>
      {top.name}
      <span><span aria-hidden style={{ fontSize: 8, marginRight: 1, verticalAlign: 1 }}>▼</span>{top.pct}%</span>
      {drops.length > 1 && <span style={{ fontWeight: 500 }}>외 {drops.length - 1}</span>}
    </span>
  );
};

export default PriceDropBadge;
