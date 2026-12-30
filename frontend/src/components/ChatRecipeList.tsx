import React, { useEffect, useState } from 'react';
import { getProxiedImageUrl } from '../utils/imageUtils';
import { isFavoriteNow, toggleFavoriteNow } from '../utils/recipeTool';
import { shortRecipeTitle } from '../utils/recipeTitle';
import { mainPriceDrops, useFallingIngredients } from '../utils/priceDrops';
import PriceDropBadge from './PriceDropBadge';

export type ChatListRecipe = {
  id: number;
  title: string;
  reason?: string;
  thumbnail: string;
  platform: string;
  link: string;
  match_rate: number;
  used_ingredients?: string;
};

const FIRST = 5;
const STEP = 5;

/**
 * 쿡 AI 가 찾아 준 요리 목록(store/CHAT_TAB_PLAN.md 9절 「요리 목록 카드」).
 * 처음엔 AI 가 질문에 맞게 고른 것(많아야 5개씩 보임), 「요리 더 보기」를 누르면 **같은 조건의 검색 결과를 이어서** 이 채팅 안에 5개씩 더 붙인다
 * (2026-12-18 사용자: 「냉장고요리 화면으로 넘기지 말고 최대한 이 대화창에서 다 해결」 — 그래서 냉장고요리로 가는 버튼은 없다).
 * 카드를 누르면 채팅 안에서 풀지 않고 **레시피 서랍을 그대로 연다**(즐겨찾기·완료·기록·공유·조리 순서·쿡 코치가 전부 따라온다).
 * 카드에는 ☆ 하나만 둔다 — 나머지는 서랍 안 버튼이나 말(확인 카드를 거친다)로 한다.
 */
const ChatRecipeList: React.FC<{
  recipes: ChatListRecipe[];
  onOpen: (r: ChatListRecipe) => void;
  /** 같은 조건의 다음 쪽(2쪽부터)을 받아 온다. 없으면 AI 가 고른 것만 보인다. */
  loadMore?: (page: number) => Promise<ChatListRecipe[]>;
}> = ({ recipes, onOpen, loadMore }) => {
  const [shown, setShown] = useState(FIRST);
  const [extra, setExtra] = useState<ChatListRecipe[]>([]);
  const [page, setPage] = useState(1);
  const [exhausted, setExhausted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const falling = useFallingIngredients();
  // 서랍에서 즐겨찾기를 바꾸거나 다른 곳에서 바꿨을 때 ☆ 도 따라가게 한다.
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump(n => n + 1);
    window.addEventListener('recipe-action-synced', on);
    return () => window.removeEventListener('recipe-action-synced', on);
  }, []);

  const all = extra.length ? [...recipes, ...extra] : recipes;
  const visible = all.slice(0, shown);
  const canMore = shown < all.length || (!!loadMore && !exhausted);

  const showMore = async () => {
    const target = shown + STEP;
    if (target <= all.length || !loadMore) { setShown(target); return; }
    setBusy(true);
    setFailed(false);
    try {
      const seen = new Set(all.map((r) => r.id));
      const added: ChatListRecipe[] = [];
      let p = page;
      let done = exhausted;
      // 모자라면 다음 쪽을 받아 온다(한 번에 너무 오래 안 걸리게 세 번까지).
      for (let i = 0; i < 3 && all.length + added.length < target && !done; i++) {
        p += 1;
        const rows = await loadMore(p);
        if (!rows.length) done = true;
        for (const r of rows) if (!seen.has(r.id)) { seen.add(r.id); added.push(r); }
      }
      setExtra((prev) => [...prev, ...added]);
      setPage(p);
      setExhausted(done);
      setShown(target);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 flex flex-col">
      {visible.map((r) => {
        const fav = isFavoriteNow(r.id);
        return (
          <div
            key={r.id}
            role="button"
            tabIndex={0}
            onClick={() => onOpen(r)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(r); }
            }}
            className="flex items-center gap-3"
            style={{ padding: '9px 0', cursor: 'pointer' }}
          >
            {r.thumbnail ? (
              <span className="flex-shrink-0" style={{ width: 76, height: 76, borderRadius: 16, overflow: 'hidden', background: '#ECECEF' }}>
                {/* 사진이 안 오면 깨진 그림 대신 회색 칸만 */}
                <img src={getProxiedImageUrl(r.thumbnail)} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              </span>
            ) : (
              <div className="flex-shrink-0" style={{ width: 76, height: 76, borderRadius: 16, background: '#ECECEF' }} />
            )}
            <div className="min-w-0 flex-1">
              {/* 제목은 두 줄까지 보여 준다 — 한 줄로 자르면 긴 제목은 무슨 요리인지 알 수 없다(2026-12-19 사용자). */}
              <p
                title={r.title}
                style={{
                  fontSize: 15, fontWeight: 600, color: 'var(--ink-900)', lineHeight: 1.35, wordBreak: 'keep-all',
                  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                }}
              >
                {shortRecipeTitle(r.title, 34)}
              </p>
              {r.reason && <p className="truncate" style={{ fontSize: 13, color: 'var(--ink-500)', marginTop: 2 }}>{r.reason}</p>}
              <div className="flex flex-wrap items-center" style={{ marginTop: 4, gap: 4 }}>
                <span style={{ marginRight: 2, color: 'var(--ink-700)', fontSize: 12.5, fontWeight: 700, lineHeight: '18px' }}>
                  내 재료 {r.match_rate}%
                </span>
                <PriceDropBadge drops={mainPriceDrops(r, falling)} />
              </div>
            </div>
            <button
              type="button"
              aria-label={fav ? '즐겨찾기 해제' : '즐겨찾기'}
              aria-pressed={fav}
              onClick={(e) => {
                e.stopPropagation();
                void toggleFavoriteNow({ id: r.id, title: r.title, thumbnail: r.thumbnail, platform: r.platform, link: r.link }).then(() => bump(n => n + 1));
              }}
              className="flex-shrink-0"
              style={{ width: 44, height: 44, marginRight: -10, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden fill={fav ? '#FFD600' : 'none'} stroke={fav ? '#E0B800' : '#9A9AA2'} strokeWidth="1.6" strokeLinejoin="round">
                <path d="M12 3.2l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.6 6.8 19.4l1-5.9L3.5 9.4l5.9-.8L12 3.2Z" />
              </svg>
            </button>
          </div>
        );
      })}
      {canMore && (
        <button type="button" onClick={() => void showMore()} disabled={busy} style={{ ...moreBtn, flex: 'none', width: '100%' }}>
          {busy ? '불러오는 중이에요…' : '요리 더 보기'}
        </button>
      )}
      {failed && <p style={{ fontSize: 12.5, color: '#D93025', margin: 0 }}>더 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.</p>}
      {!canMore && all.length > FIRST && (
        <p style={{ fontSize: 12.5, color: 'var(--ink-400)', margin: '8px 0 0', textAlign: 'center' }}>조건에 맞는 요리를 다 보여 드렸어요</p>
      )}
    </div>
  );
};

const moreBtn: React.CSSProperties = {
  flex: 1, minHeight: 40, marginTop: 4, borderRadius: 10, border: '1px solid var(--line-200)', background: '#FFFFFF',
  fontSize: 14, fontWeight: 700, color: 'var(--ink-800, #26272B)', cursor: 'pointer', padding: '0 8px',
};

export default ChatRecipeList;
