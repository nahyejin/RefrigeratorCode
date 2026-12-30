import React from 'react';
import { artFor, type ArtCategory } from '../utils/ingredientArt';

/**
 * 재료 그림(2026-12-30) — 「제철 요리」 목록과 내 냉장고 재료 칩. 어떤 이름이든 그림이 나온다(`utils/ingredientArt.ts`).
 * `size="100%"` 는 칸 너비에 맞춘 정사각형(내 냉장고 목록).
 * `fill` 은 칸에서 그림이 차지하는 비율 — 칩처럼 작은 자리에서는 크게 채운다(밥·두부 같은 흰 재료가 있어 바탕 칸은 늘 둔다).
 */
const IngredientArt: React.FC<{ name: string; size?: number | '100%'; category?: ArtCategory | null; fill?: number }> = ({ name, size = 64, category, fill = 0.7 }) => {
  const art = artFor(name, category);
  const fluid = size === '100%';
  return (
    <span aria-hidden style={{
      flex: 'none', width: size, background: art.bg,
      ...(fluid ? { aspectRatio: '1 / 1', borderRadius: 16 } : { height: size, borderRadius: size * 0.25 }),
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <svg width={fluid ? `${fill * 100}%` : size * fill} height={fluid ? `${fill * 100}%` : size * fill} viewBox="0 0 48 48" dangerouslySetInnerHTML={{ __html: art.svg }} />
    </span>
  );
};

export default IngredientArt;
