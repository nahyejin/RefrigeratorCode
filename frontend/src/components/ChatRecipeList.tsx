import React, { useEffect, useState } from 'react';
import { getProxiedImageUrl } from '../utils/imageUtils';
import { isFavoriteNow, toggleFavoriteNow } from '../utils/recipeTool';

export type ChatListRecipe = {
  id: number;
  title: string;
  reason?: string;
  thumbnail: string;
  platform: string;
  link: string;
  match_rate: number;
};

const FIRST = 5;

/**
 * 쿡 AI 가 찾아 준 요리 목록(store/CHAT_TAB_PLAN.md 9절 「요리 목록 카드」).
 * 처음 5개, 「5개 더 보기」로 나머지(서버가 최대 10개를 준다), 맨 아래 「냉장고요리에서 더 보기」.
 * 카드를 누르면 채팅 안에서 풀지 않고 **레시피 서랍을 그대로 연다**(즐겨찾기·완료·기록·공유·조리 순서·쿡 코치가 전부 따라온다).
 * 카드에는 ☆ 하나만 둔다 — 나머지는 서랍 안 버튼이나 말(확인 카드를 거친다)로 한다.
 */
const ChatRecipeList: React.FC<{
  recipes: ChatListRecipe[];
  onOpen: (r: ChatListRecipe) => void;
  onMoreInList?: () => void;
}> = ({ recipes, onOpen, onMoreInList }) => {
  const [shown, setShown] = useState(FIRST);
  // 서랍에서 즐겨찾기를 바꾸거나 다른 곳에서 바꿨을 때 ☆ 도 따라가게 한다.
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump(n => n + 1);
    window.addEventListener('recipe-action-synced', on);
    return () => window.removeEventListener('recipe-action-synced', on);
  }, []);

  const visible = recipes.slice(0, shown);
  const more = Math.min(recipes.length, 10) - shown;

  return (
    <div className="mt-2 flex flex-col gap-2">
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
            style={{ background: '#FFFFFF', borderRadius: 16, padding: 10, cursor: 'pointer', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}
          >
            {r.thumbnail ? (
              <img src={getProxiedImageUrl(r.thumbnail)} alt="" className="flex-shrink-0 object-cover" style={{ width: 62, height: 62, borderRadius: 12 }} />
            ) : (
              <div className="flex-shrink-0" style={{ width: 62, height: 62, borderRadius: 12, background: '#ECECEF' }} />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate" style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-900)' }}>{r.title}</p>
              {r.reason && <p className="truncate" style={{ fontSize: 12.5, color: 'var(--ink-500)', marginTop: 1 }}>{r.reason}</p>}
              <span
                className="inline-flex items-center"
                style={{ marginTop: 4, background: '#1A1A1E', color: '#FFFFFF', borderRadius: 6, padding: '1px 7px', fontSize: 12, fontWeight: 800 }}
              >
                매칭 {r.match_rate}%
              </span>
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
              style={{ width: 40, height: 40, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden fill={fav ? '#FFD600' : 'none'} stroke={fav ? '#E0B800' : '#9A9AA2'} strokeWidth="1.6" strokeLinejoin="round">
                <path d="M12 3.2l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.6 6.8 19.4l1-5.9L3.5 9.4l5.9-.8L12 3.2Z" />
              </svg>
            </button>
          </div>
        );
      })}
      {(more > 0 || onMoreInList) && (
        <div className="flex gap-2">
          {more > 0 && (
            <button type="button" onClick={() => setShown(Math.min(recipes.length, 10))} style={moreBtn}>
              {more}개 더 보기
            </button>
          )}
          {onMoreInList && (
            <button type="button" onClick={onMoreInList} style={moreBtn}>
              냉장고요리에서 보기 ›
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const moreBtn: React.CSSProperties = {
  flex: 1, minHeight: 44, borderRadius: 14, border: '1px solid var(--line-200)', background: '#FFFFFF',
  fontSize: 14, fontWeight: 700, color: 'var(--ink-800, #26272B)', cursor: 'pointer', padding: '0 8px',
};

export default ChatRecipeList;
