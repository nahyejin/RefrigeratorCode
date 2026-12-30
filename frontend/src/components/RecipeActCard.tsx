/**
 * 「이렇게 할까요?」 요리 확인 카드(2026-12-18, 쿡 AI 도구 — 완료·기록·즐겨찾기·날짜 담기와 그 반대).
 *
 * AI 는 **제안만** 한다. 사용자가 여기서 확인 버튼을 눌러야 `applyRecipeActs` 가 실제로 한다. 누르기 전에는 아무것도 바뀌지
 * 않는다고 카드에 적는다. 줄마다 체크를 풀어 뺄 수 있고, 같은 이름의 요리가 여럿이면 줄 안에서 하나를 고른다.
 * 냉장고 카드(`FridgeChangeCard`)와 같은 모양(제목 → 한 줄 설명 → 줄들 → [취소][N개 하기]).
 */
import React from 'react';
import { CC, Check, DoneCard, ROW_BTN_H, cardBtn, cardShell, cardSub, cardTitle, checkBtn } from './ui/ChatCard';
import { shortRecipeTitle } from '../utils/recipeTitle';
import { actLabel, applyRecipeActs, isAddAction, rowStatus, type ActRow } from '../utils/recipeTool';

export type RecipeActPhase = 'pending' | 'done' | 'cancelled' | 'expired';
export type RecipeActState = {
  rows: ActRow[];
  phase: RecipeActPhase;
  /** 끝난 카드에 보일 줄들(예: 「제육볶음 · 완료」) */
  summary?: string[];
  /** 로그인했는데 서버에서 못 지웠을 때 */
  warn?: string;
  /** 끝난 카드의 「보기 ›」가 갈 곳 */
  viewPath?: string;
};

const C = CC;

const STATUS_TEXT: Record<string, (row: ActRow) => string> = {
  exists: row => (row.action === 'plan' ? '이미 그 날에 있어요' : '이미 되어 있어요'),
  missing: () => '내 목록에 없어요',
  none: () => '어느 요리인지 못 찾았어요',
};

type Props = {
  state: RecipeActState;
  onChange: (next: RecipeActState) => void;
  /** 끝난 카드의 「보기 ›」 */
  onOpen: (path: string) => void;
};

const RecipeActCard: React.FC<Props> = ({ state, onChange, onOpen }) => {
  const [rows, setRows] = React.useState<ActRow[]>(state.rows);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  if (state.phase === 'done') {
    return <DoneCard title="반영했어요" lines={state.summary} warn={state.warn} onView={state.viewPath ? () => onOpen(state.viewPath!) : undefined} />;
  }
  if (state.phase === 'cancelled' || state.phase === 'expired') {
    return (
      <div style={{ marginTop: 8, fontSize: 12.5, color: C.g500 }}>
        {state.phase === 'cancelled' ? '취소했어요. 아무것도 바뀌지 않았어요.' : '시간이 지나 취소됐어요. 아무것도 바뀌지 않았어요.'}
      </div>
    );
  }

  const count = rows.filter(r => r.on && rowStatus(r) === 'ok').length;
  const nothing = rows.length === 0;

  const confirm = async () => {
    if (busy || count === 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await applyRecipeActs(rows);
      if (!res.ok && res.done.length === 0) {
        if ('reason' in res && res.reason === 'failed') setError('저장하지 못했어요. 다시 시도해 주세요.');
        return; // guest-limit 은 로그인 안내가 이미 떴다
      }
      const done = res.done;
      const lines = done.map(r => `${shortRecipeTitle(r.candidates[r.pick].title, 24)} · ${actLabel(r).replace(/ 담기$/, ' 담음').replace(/ 빼기$/, ' 뺌')}`);
      const hasPlan = done.some(r => r.action === 'plan' || r.action === 'unplan');
      const first = done[0];
      const viewPath = hasPlan ? '/cooking-calendar'
        : first.action === 'favorite' || first.action === 'unfavorite' ? '/mypage/favorite'
        : first.action === 'record' || first.action === 'unrecord' ? '/mypage/recorded'
        : '/mypage/completed';
      onChange({
        ...state, rows, phase: 'done', summary: lines.slice(0, 4), viewPath,
        warn: !res.ok ? '비회원 한도까지만 했어요. 나머지는 로그인하면 할 수 있어요.'
          : res.serverSaved === false ? '이 기기에는 바뀌었어요. 서버에서는 아직 못 지웠어요.' : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={cardShell}>
      <div style={cardTitle}>
        {nothing ? '할 일을 찾지 못했어요' : '이렇게 할까요?'}
      </div>
      <div style={cardSub}>
        {nothing ? '요리 이름을 다시 말해 주세요.' : '누르기 전에는 바뀌지 않아요'}
      </div>

      <div style={{ marginTop: 10 }}>
        {rows.map((row, i) => {
          const status = rowStatus(row);
          const disabled = status !== 'ok';
          const c = row.candidates[row.pick];
          const add = isAddAction(row.action);
          return (
            <div key={row.key} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 54, padding: '10px 0', boxSizing: 'border-box', borderBottom: i < rows.length - 1 ? `1px solid ${C.g100}` : 'none', opacity: disabled ? 0.6 : 1 }}>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={row.on}
                aria-label={`${c?.title || row.asked} ${actLabel(row)}`}
                onClick={() => setRows(prev => prev.map((x, k) => (k === i ? { ...x, on: !x.on } : x)))}
                style={checkBtn(disabled)}
              >
                <Check on={row.on && !disabled} disabled={disabled} />
              </button>
              <div style={{ minWidth: 0, flex: 1 }}>
                <span style={{ display: 'inline-block', fontSize: 11.5, fontWeight: 700, borderRadius: 6, padding: '2px 7px', color: add ? C.add : C.del, background: add ? C.addbg : C.delbg }}>
                  {actLabel(row)}
                </span>
                {/* 같은 이름이 여럿이면 제목 자리에서 바로 고른다 — 옆에 또 두면 같은 제목이 두 번 나오고 둘 다 잘렸다 */}
                {row.candidates.length > 1 ? (
                <select
                  aria-label={`${row.asked} 고르기`}
                  value={row.pick}
                  onChange={e => {
                    const pick = Number(e.target.value);
                    setRows(prev => prev.map((x, k) => {
                      if (k !== i) return x;
                      const next = { ...x, pick };
                      return { ...next, on: rowStatus(next) === 'ok' };
                    }));
                  }}
                  style={{ display: 'block', width: '100%', height: ROW_BTN_H, marginTop: 6, border: 'none', background: C.g100, borderRadius: 10, padding: '0 10px', fontSize: 14, fontWeight: 600, color: C.g900, textOverflow: 'ellipsis' }}
                >
                  {row.candidates.map((cand, k) => <option key={cand.id} value={k}>{shortRecipeTitle(cand.title, 30)}</option>)}
                </select>
              ) : (
                <div style={{ fontSize: 15, fontWeight: 700, color: C.g900, lineHeight: 1.35, marginTop: 3, wordBreak: 'keep-all', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                  {shortRecipeTitle(c?.title, 34) || row.asked}
                </div>
                )}
                {status !== 'ok' && (
                  <div style={{ fontSize: 12.5, color: C.g500, marginTop: 1 }}>{STATUS_TEXT[status](row)}</div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {error && <div style={{ fontSize: 12.5, color: C.del, marginTop: 8 }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button
          type="button"
          onClick={() => onChange({ ...state, rows, phase: 'cancelled' })}
          style={cardBtn(false, 1)}
        >
          취소
        </button>
        {!nothing && (
          <button
            type="button"
            disabled={busy || count === 0}
            onClick={() => void confirm()}
            style={cardBtn(true, 2, busy || count === 0)}
          >
            {busy ? '하는 중…' : count === 0 ? '고른 게 없어요' : `${count}개 하기`}
          </button>
        )}
      </div>
    </div>
  );
};

export default RecipeActCard;
