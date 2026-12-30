import React from 'react';

/** 쿡 AI 첫 화면의 네 그림(2026-12-30) — 재료 그림(`IngredientArt`)과 같은 그림체(면으로 칠한 48×48). */
export type CookAiArtKey = 'find' | 'fridge' | 'coach' | 'plan';

const ART: Record<CookAiArtKey, React.ReactNode> = {
  find: (<>
    <path d="M17 9C15 6 19 5 17 2M25 9C23 6 27 5 25 2M33 9C31 6 35 5 33 2" stroke="#E9C9A0" strokeWidth="2.2" strokeLinecap="round" fill="none" />
    <rect x="2" y="21" width="44" height="6" rx="3" fill="#C9442F" />
    <path d="M7 20H41V34C41 40 37 43 31 43H17C11 43 7 40 7 34Z" fill="#EE5B45" />
    <path d="M7 20C7 14 41 14 41 20 41 25 7 25 7 20Z" fill="#FFB65C" />
    <rect x="14" y="15.5" width="8" height="5.5" rx="1.5" fill="#FFFDF5" /><rect x="25" y="17" width="8" height="5" rx="1.5" fill="#FFF3DC" />
    <circle cx="35" cy="18.5" r="2" fill="#5BB04D" /><circle cx="23.5" cy="16" r="1.6" fill="#5BB04D" />
  </>),
  fridge: (<>
    <rect x="10" y="3" width="28" height="40" rx="6" fill="#7DB9E8" /><path d="M10 18H38V37C38 41 36 43 32 43H16C12 43 10 41 10 37Z" fill="#A9D3F3" />
    <path d="M10 18H38" stroke="#5A9BD0" strokeWidth="2" /><path d="M16 9V13M16 23V31" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
    <rect x="14" y="43" width="5" height="3" rx="1" fill="#5A9BD0" /><rect x="29" y="43" width="5" height="3" rx="1" fill="#5A9BD0" />
  </>),
  coach: (<>
    <path d="M12 26C4 25 3 13 12 12 14 4 34 4 36 12 45 13 44 25 36 26V34H12Z" fill="#FFFFFF" />
    <path d="M12 26C5 25 4 16 9 13 8 20 14 23 20 23H36C38 23 41 22 42 20 41 23 39 26 36 26V34H12Z" fill="#EFE6D6" />
    <path d="M19 27V21M24 28V20M29 27V21" stroke="#DCCFB8" strokeWidth="2" strokeLinecap="round" />
    <rect x="11" y="33" width="26" height="9" rx="3" fill="#FFD600" />
  </>),
  plan: (<>
    <rect x="5" y="8" width="38" height="35" rx="7" fill="#FFFFFF" /><path d="M5 15C5 10 8 8 12 8H36C40 8 43 10 43 15V18H5Z" fill="#5BB57A" />
    <path d="M15 4V11M33 4V11" stroke="#2F7F4C" strokeWidth="3.4" strokeLinecap="round" />
    <rect x="11" y="23" width="7" height="6" rx="2" fill="#DDEFE3" /><rect x="20.5" y="23" width="7" height="6" rx="2" fill="#FFD600" /><rect x="30" y="23" width="7" height="6" rx="2" fill="#DDEFE3" />
    <rect x="11" y="32" width="7" height="6" rx="2" fill="#FFB3A3" /><rect x="20.5" y="32" width="7" height="6" rx="2" fill="#DDEFE3" />
  </>),
};

const CookAiArt: React.FC<{ name: CookAiArtKey; size?: number }> = ({ name, size = 36 }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden style={{ display: 'block', flex: 'none' }}>{ART[name]}</svg>
);

export default CookAiArt;
