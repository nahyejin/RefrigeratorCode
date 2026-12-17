import React from 'react';
import Input from './ui/Input';

/** 띄어쓰기·대소문자를 무시하고, 적은 낱말이 **모두** 제목이나 재료에 들어 있으면 맞는 것으로 본다. */
export function matchesRecipeQuery(query: string, ...texts: Array<string | undefined>): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = texts.join(' ').toLowerCase().replace(/\s+/g, '');
  return words.every(w => hay.includes(w));
}

/** 마이페이지 목록(즐겨찾기·기록·완료·최근 본)의 검색창(2026-12-17). 이미 받아 온 목록 안에서만 고른다. */
const RecipeSearchInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder?: string }> = ({
  value, onChange, placeholder = '요리·재료 검색',
}) => (
  <Input
    type="search"
    enterKeyHint="search"
    aria-label={placeholder}
    placeholder={placeholder}
    value={value}
    onChange={e => onChange(e.target.value)}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
  />
);

export default RecipeSearchInput;
