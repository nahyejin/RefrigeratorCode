import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useFallingIngredients } from '../utils/priceDrops';
import { iGa } from './CheapHeader';
import { track } from '../utils/track';

/** 내 냉장고의 한 줄 — 「제철 굴·배추가 싸요 · 요리 보기 ›」. 제철이면서 싼 재료가 있는 날에만 나오고, 없으면 자리도 차지하지 않는다. */
const FallingPriceRow: React.FC = () => {
  const navigate = useNavigate();
  const falling = useFallingIngredients();
  if (falling.length === 0) return null;

  const names = falling.slice(0, 2).map(f => f.name);
  const rest = falling.length - names.length;
  const subject = rest > 0 ? `${names.join('·')} 외 ${rest}개가` : `${names.join('·')}${iGa(names[names.length - 1])}`;

  return (
    <button
      type="button"
      onClick={() => {
        track('falling_price_open', names[0]);
        navigate('/popular', { state: { view: 'cheap' } });
      }}
      style={{
        display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 44, margin: '0 0 16px', padding: '8px 12px',
        boxSizing: 'border-box', border: 0, borderRadius: 12, background: '#EDF3FD', cursor: 'pointer',
        fontFamily: 'inherit', textAlign: 'left', color: 'var(--ink-900)',
      }}
    >
      <span aria-hidden style={{ fontSize: 10, color: '#2C6BD6' }}>▼</span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, lineHeight: 1.4, wordBreak: 'keep-all' }}>
        <span style={{ color: 'var(--brand-leaf, #1E9252)' }}>제철</span> {subject} 싸요
        <span style={{ display: 'block', fontSize: 11.5, fontWeight: 500, color: 'var(--ink-500)' }}>
          예년 이맘때보다 {falling.length > 1 ? '최대 ' : ''}{falling[0].pct}% 저렴해요
        </span>
      </span>
      <span style={{ flex: 'none', fontSize: 12.5, fontWeight: 600, color: '#2C6BD6' }}>요리 보기 ›</span>
    </button>
  );
};

export default FallingPriceRow;
