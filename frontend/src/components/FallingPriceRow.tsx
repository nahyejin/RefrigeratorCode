import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useFallingIngredients } from '../utils/priceDrops';
import IngredientArt from './IngredientArt';
import { track } from '../utils/track';

/**
 * 「굴·배추 제철 밥상」 입구. 제철이면서 싼 재료가 있는 날에만 나오고, 없으면 자리도 차지하지 않는다.
 * 큰 카드는 구경하러 오는 요즘인기 맨 위, 얇은 한 줄(`slim`)은 내 냉장고 위쪽(2026-12-30) — 내 재료를 보러 온 화면이라 재료를 밀어내지 않게.
 */
const FallingPriceRow: React.FC<{ slim?: boolean }> = ({ slim = false }) => {
  const navigate = useNavigate();
  const falling = useFallingIngredients();
  if (falling.length === 0) return null;

  const names = falling.slice(0, 2).map(f => f.name);
  const off = `${falling.length > 1 ? '최대 ' : ''}${Math.max(...falling.map(f => f.pct))}% 싸요`;
  return (
    <button
      type="button"
      onClick={() => {
        track('falling_price_open', names[0]); // 어느 화면에서 눌렀는지는 track 이 함께 남긴다
        window.scrollTo(0, 0);
        navigate('/popular', { state: { view: 'cheap' } });
      }}
      style={slim ? {
        display: 'flex', alignItems: 'center', gap: 6, width: '100%', height: 44, margin: '0 0 20px', padding: '0 10px',
        boxSizing: 'border-box', border: 0, borderRadius: 12, background: 'var(--surface-sub)', cursor: 'pointer',
        fontFamily: 'inherit', textAlign: 'left', color: 'var(--ink-900)',
      } : {
        display: 'flex', alignItems: 'center', gap: 12, width: '100%', maxWidth: 400, margin: '0 auto 16px', padding: '12px 14px',
        boxSizing: 'border-box', border: '1px solid var(--line-200)', borderRadius: 18, background: '#FFFFFF', cursor: 'pointer',
        fontFamily: 'inherit', textAlign: 'left', color: 'var(--ink-900)',
      }}
    >
      <span aria-hidden style={{ flex: 'none', display: 'flex' }}>
        {names.map((n, i) => (
          <span key={n} style={{ marginLeft: i ? (slim ? -6 : -12) : 0, borderRadius: slim ? 9 : 14, border: slim ? '1.5px solid var(--surface-sub)' : '2px solid #FFFFFF' }}><IngredientArt name={n} size={slim ? 26 : 46} fill={0.74} /></span>
        ))}
      </span>
      {slim ? (
        // 자리가 모자라면 재료 이름이 줄고, 얼마나 싼지는 늘 다 보인다
        <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 6, fontSize: 14, fontWeight: 700, letterSpacing: '-0.3px', whiteSpace: 'nowrap' }}>
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{names.join('·')} 제철 밥상</span>
          <b style={{ flex: 'none', fontSize: 13, fontWeight: 700, color: '#2C6BD6' }}>{off}</b>
        </span>
      ) : (
      <span style={{ flex: 1, minWidth: 0, lineHeight: 1.35, wordBreak: 'keep-all' }}>
        <span style={{ display: 'block', fontSize: 16, fontWeight: 800, letterSpacing: '-0.2px' }}>{names.join('·')} 제철 밥상</span>
        <span style={{ display: 'block', marginTop: 2, fontSize: 13, color: 'var(--ink-500)' }}>
          지금 예년보다 <b style={{ fontWeight: 700, color: '#2C6BD6' }}>{off}</b>
        </span>
      </span>
      )}
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="var(--ink-400)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}><path d="M6 3.5 10.5 8 6 12.5" /></svg>
    </button>
  );
};

export default FallingPriceRow;
