import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useFallingIngredients } from '../utils/priceDrops';
import IngredientArt from './IngredientArt';
import { track } from '../utils/track';

/** 내 냉장고의 한 줄 — 「제철 밥상 · 굴·배추, 지금 제철이고 싸요 ›」. 제철이면서 싼 재료가 있는 날에만 나오고, 없으면 자리도 차지하지 않는다. */
const FallingPriceRow: React.FC = () => {
  const navigate = useNavigate();
  const falling = useFallingIngredients();
  if (falling.length === 0) return null;

  const names = falling.slice(0, 2).map(f => f.name);
  return (
    <button
      type="button"
      onClick={() => {
        track('falling_price_open', names[0]);
        navigate('/popular', { state: { view: 'cheap' } });
      }}
      style={{
        display: 'flex', alignItems: 'center', gap: 12, width: '100%', maxWidth: 400, margin: '0 auto 24px', padding: '12px 14px',
        boxSizing: 'border-box', border: '1px solid var(--line-200)', borderRadius: 18, background: '#FFFFFF', cursor: 'pointer',
        fontFamily: 'inherit', textAlign: 'left', color: 'var(--ink-900)',
      }}
    >
      <span aria-hidden style={{ flex: 'none', display: 'flex' }}>
        {names.map((n, i) => (
          <span key={n} style={{ marginLeft: i ? -12 : 0, borderRadius: 14, border: '2px solid #FFFFFF' }}><IngredientArt name={n} size={46} fill={0.74} /></span>
        ))}
      </span>
      <span style={{ flex: 1, minWidth: 0, lineHeight: 1.35, wordBreak: 'keep-all' }}>
        <span style={{ display: 'block', fontSize: 16, fontWeight: 800, letterSpacing: '-0.2px' }}>{names.join('·')} 제철 밥상</span>
        <span style={{ display: 'block', marginTop: 2, fontSize: 13, color: 'var(--ink-500)' }}>
          지금 예년보다 <b style={{ fontWeight: 700, color: '#2C6BD6' }}>{falling.length > 1 ? '최대 ' : ''}{Math.max(...falling.map(f => f.pct))}% 싸요</b>
        </span>
      </span>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="var(--ink-400)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}><path d="M6 3.5 10.5 8 6 12.5" /></svg>
    </button>
  );
};

export default FallingPriceRow;
