/**
 * 「냉장고를 이렇게 바꿀까요?」 확인 카드(2026-12-18, 쿡 AI 도구).
 *
 * AI 는 바꿀 권한이 없고 **제안만** 한다. 이 카드에서 사용자가 확인 버튼을 눌러야 `applyFridgeChanges` 가 실제로 바꾼다.
 * 누르기 전에는 아무것도 바뀌지 않는다는 말을 카드에 적는다. 체크를 풀면 그 줄은 빠지고, 보관 위치는 줄마다 바꿀 수 있다.
 *
 * 모양은 시안(store/chat_tab/helper_3.png)을 따른다: 제목 → 한 줄 설명 → 「＋ 넣기 N」 → 「－ 빼기 N」 → [취소][N개 바꾸기].
 */
import React from 'react';
import { applyFridgeChanges, estimateFor, type AddProposal, type FridgeProposal, type RemoveProposal } from '../utils/fridgeTool';
import type { StorageKind } from '../utils/shelfLife';

export type FridgeCardPhase = 'pending' | 'done' | 'cancelled' | 'expired';
export type FridgeCardState = {
  proposal: FridgeProposal;
  phase: FridgeCardPhase;
  /** 끝난 카드에 보일 한 줄(예: 「두부·계란 넣음 · 우유 뺌」) */
  summary?: string;
  /** 로그인했는데 서버 저장이 안 됐을 때 */
  warn?: string;
  /** 요리 찾기 답에 붙은 「찾는 재료를 냉장고에 넣을까요?」 제안(사용자가 시킨 일이 아니다) */
  suggest?: boolean;
};

const BOX_LABEL: Record<StorageKind, string> = { frozen: '냉동', fridge: '냉장', room: '실온' };

const C = {
  g900: '#17181C', g700: '#45474F', g500: '#868B94', g300: '#D1D3D8', g100: '#F2F3F6',
  brand: '#1A1A1E', add: '#12855A', addbg: '#E6F5EE', del: '#D33B2F', delbg: '#FDECEA',
};

function dateLabel(dot: string | null): string {
  if (!dot) return '소비기한 모름';
  const [, m, d] = dot.split('.');
  return `소비기한 ${Number(m)}월 ${Number(d)}일 (예상)`;
}

function leftLabel(days: number | null): string {
  if (days === null) return '기한 모름';
  if (days < 0) return `${-days}일 지남`;
  if (days === 0) return '오늘까지';
  return `${days}일 남음`;
}

const Check: React.FC<{ on: boolean; disabled?: boolean }> = ({ on, disabled }) => (
  <span
    aria-hidden
    style={{
      width: 24, height: 24, borderRadius: '50%', flex: 'none',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: on ? C.brand : 'transparent',
      border: on ? 'none' : `2px solid ${disabled ? C.g100 : C.g300}`,
    }}
  >
    {on && (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    )}
  </span>
);

const Label: React.FC<{ kind: 'add' | 'del'; n: number }> = ({ kind, n }) => (
  <span
    style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, fontWeight: 700,
      borderRadius: 7, padding: '4px 8px',
      color: kind === 'add' ? C.add : C.del, background: kind === 'add' ? C.addbg : C.delbg,
    }}
  >
    {kind === 'add' ? '＋ 넣기' : '－ 빼기'} {n}
  </span>
);

type Props = {
  state: FridgeCardState;
  onChange: (next: FridgeCardState) => void;
  /** 끝난 카드의 「보기 ›」 */
  onOpenFridge: () => void;
};

const FridgeChangeCard: React.FC<Props> = ({ state, onChange, onOpenFridge }) => {
  const [adds, setAdds] = React.useState<AddProposal[]>(state.proposal.adds);
  const [removes, setRemoves] = React.useState<RemoveProposal[]>(state.proposal.removes);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  if (state.phase === 'done') {
    return (
      <div style={{ marginTop: 8, background: '#fff', borderRadius: 18, padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12, border: `1px solid ${C.g100}` }}>
        <span style={{ width: 34, height: 34, borderRadius: '50%', background: C.addbg, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.add} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14.5, fontWeight: 700, color: C.g900 }}>냉장고를 바꿨어요</div>
          <div style={{ fontSize: 12.5, color: C.g500, marginTop: 2 }}>{state.summary}</div>
          {state.warn && <div style={{ fontSize: 12, color: C.del, marginTop: 2 }}>{state.warn}</div>}
        </div>
        <button type="button" onClick={onOpenFridge} style={{ marginLeft: 'auto', border: 'none', background: 'none', fontSize: 13, fontWeight: 600, color: C.g500, whiteSpace: 'nowrap', cursor: 'pointer' }}>
          보기 ›
        </button>
      </div>
    );
  }
  if (state.phase === 'cancelled' || state.phase === 'expired') {
    return (
      <div style={{ marginTop: 8, fontSize: 12.5, color: C.g500 }}>
        {state.phase === 'cancelled' ? '취소했어요. 냉장고는 그대로예요.' : '시간이 지나 취소됐어요. 냉장고는 그대로예요.'}
      </div>
    );
  }

  const count = adds.filter(a => a.on).length + removes.filter(r => r.on).length;
  const nothing = adds.length === 0 && removes.length === 0;

  const changeStorage = async (i: number, storage: StorageKind) => {
    setAdds(prev => prev.map((a, k) => (k === i ? { ...a, storage, expiry: null } : a)));
    const expiry = await estimateFor(adds[i].name, storage);
    setAdds(prev => prev.map((a, k) => (k === i ? { ...a, expiry } : a)));
  };

  const confirm = async () => {
    if (busy || count === 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await applyFridgeChanges(adds.filter(a => a.on), removes.filter(r => r.on));
      if ('reason' in res) {
        if (res.reason === 'failed') setError('이 기기에 저장하지 못했어요. 다시 시도해 주세요.');
        return; // guest-limit 은 로그인 안내가 이미 떴다
      }
      const put = adds.filter(a => a.on).map(a => a.name);
      const gone = removes.filter(r => r.on).map(r => r.name);
      const parts: string[] = [];
      if (put.length) parts.push(`${put.slice(0, 3).join('·')}${put.length > 3 ? ` 외 ${put.length - 3}개` : ''} 넣음`);
      if (gone.length) parts.push(`${gone.slice(0, 3).join('·')}${gone.length > 3 ? ` 외 ${gone.length - 3}개` : ''} 뺌`);
      onChange({
        ...state, phase: 'done', summary: parts.join(' · '),
        warn: res.serverSaved === false ? '이 기기에는 바뀌었어요. 서버에는 아직 못 올렸어요.' : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginTop: 8, background: '#fff', borderRadius: 22, padding: '20px 18px 14px', boxShadow: '0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.08)', border: `1px solid ${C.g100}` }}>
      <div style={{ fontSize: state.suggest ? 16 : 18, fontWeight: 800, lineHeight: 1.35, letterSpacing: '-.4px', color: C.g900 }}>
        {nothing ? '바꿀 재료를 찾지 못했어요' : state.suggest ? '찾으신 재료를 냉장고에 넣어 둘까요?' : '냉장고를 이렇게 바꿀까요?'}
      </div>
      <div style={{ fontSize: 13, color: C.g500, marginTop: 4 }}>
        {nothing ? '재료 이름을 다시 말해 주세요.' : '누르기 전에는 바뀌지 않아요'}
      </div>

      {adds.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <Label kind="add" n={adds.length} />
          {adds.map((a, i) => {
            const disabled = a.status !== 'ok';
            return (
              <div key={`a-${a.name}`} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 58, borderBottom: i < adds.length - 1 ? `1px solid ${C.g100}` : 'none', opacity: disabled ? 0.6 : 1 }}>
                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={a.on}
                  aria-label={`${a.name} 넣기`}
                  onClick={() => setAdds(prev => prev.map((x, k) => (k === i ? { ...x, on: !x.on } : x)))}
                  style={{ border: 'none', background: 'none', padding: 0, cursor: disabled ? 'default' : 'pointer', display: 'flex' }}
                >
                  <Check on={a.on} disabled={disabled} />
                </button>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, color: C.g900 }}>{a.name}</div>
                  <div style={{ fontSize: 12.5, color: C.g500, marginTop: 2 }}>
                    {a.status === 'exists' ? '이미 냉장고에 있어요' : a.status === 'unknown' ? '재료 목록에 없는 이름이에요' : dateLabel(a.expiry)}
                  </div>
                </div>
                {a.status === 'ok' && (
                  <select
                    aria-label={`${a.name} 보관 위치`}
                    value={a.storage}
                    onChange={e => void changeStorage(i, e.target.value as StorageKind)}
                    style={{ flex: 'none', border: 'none', background: C.g100, borderRadius: 9, padding: '7px 8px', fontSize: 13, fontWeight: 600, color: C.g700 }}
                  >
                    {(['fridge', 'frozen', 'room'] as StorageKind[]).map(b => <option key={b} value={b}>{BOX_LABEL[b]}</option>)}
                  </select>
                )}
              </div>
            );
          })}
        </div>
      )}

      {removes.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <Label kind="del" n={removes.length} />
          {removes.map((r, i) => {
            const disabled = r.status !== 'ok';
            return (
              <div key={`r-${r.name}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 58, borderBottom: i < removes.length - 1 ? `1px solid ${C.g100}` : 'none', opacity: disabled ? 0.6 : 1 }}>
                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={r.on}
                  aria-label={`${r.name} 빼기`}
                  onClick={() => setRemoves(prev => prev.map((x, k) => (k === i ? { ...x, on: !x.on } : x)))}
                  style={{ border: 'none', background: 'none', padding: 0, cursor: disabled ? 'default' : 'pointer', display: 'flex' }}
                >
                  <Check on={r.on} disabled={disabled} />
                </button>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, color: C.g900 }}>{r.name}</div>
                  <div style={{ fontSize: 12.5, color: C.g500, marginTop: 2 }}>
                    {r.status === 'missing' ? '냉장고에 없어요' : `${r.box ? BOX_LABEL[r.box] : ''} · ${leftLabel(r.daysLeft)}`}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {error && <div style={{ fontSize: 12.5, color: C.del, marginTop: 8 }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button
          type="button"
          onClick={() => onChange({ ...state, phase: 'cancelled' })}
          style={{ flex: 1, height: 52, padding: '0 6px', whiteSpace: 'nowrap', borderRadius: 14, border: 'none', background: C.g100, color: C.g700, fontSize: 16, fontWeight: 700, cursor: 'pointer' }}
        >
          취소
        </button>
        {!nothing && (
          <button
            type="button"
            disabled={busy || count === 0}
            onClick={() => void confirm()}
            style={{ flex: 2, height: 52, padding: '0 6px', whiteSpace: 'nowrap', borderRadius: 14, border: 'none', background: count === 0 ? C.g100 : C.brand, color: count === 0 ? C.g500 : '#FFFFFF', fontSize: 16, fontWeight: 800, cursor: busy || count === 0 ? 'default' : 'pointer' }}
          >
            {busy ? '바꾸는 중…' : count === 0 ? '고른 게 없어요' : `${count}개 ${state.suggest ? '넣기' : '바꾸기'}`}
          </button>
        )}
      </div>
    </div>
  );
};

export default FridgeChangeCard;
