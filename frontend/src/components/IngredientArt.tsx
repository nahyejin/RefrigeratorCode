import React from 'react';
import { artFor, type ArtCategory } from '../utils/ingredientArt';

/**
 * 재료 그림(2026-12-30) — 「제철 요리」 목록과 내 냉장고 재료 칩. 어떤 이름이든 그림이 나온다(`utils/ingredientArt.ts`).
 * `fill` 은 칸에서 그림이 차지하는 비율 — 칩처럼 작은 자리에서는 크게 채운다(밥·두부 같은 흰 재료가 있어 바탕 칸은 늘 둔다).
 */
const IngredientArt: React.FC<{ name: string; size?: number; category?: ArtCategory | null; fill?: number }> = ({ name, size = 64, category, fill = 0.7 }) => {
  const art = artFor(name, category);
  return (
    <span aria-hidden style={{
      flex: 'none', width: size, height: size, borderRadius: size * 0.25, background: art.bg,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <svg width={size * fill} height={size * fill} viewBox="0 0 48 48" dangerouslySetInnerHTML={{ __html: art.svg }} />
    </span>
  );
};

export default IngredientArt;
