/**
 * 「어떤 순서로 보여 드릴까요?」 선택 카드(2026-12-19, 쿡 AI).
 *
 * 요리를 처음 찾을 때는 결과를 보여 주기 **전에** 순서를 묻는다. 사용자가 하나를 누르면 서버가 맡겨 둔 조건으로 바로 찾는다
 * (AI 를 다시 부르지 않고 크레딧도 다시 받지 않는다). 고른 뒤에는 고른 것만 진하게 남기고 눌리지 않는다.
 */
import React from 'react';

export type SortOption = { key: 'popular' | 'match'; label: string; hint: string };
export type SortChoiceState = { options: SortOption[]; picked?: SortOption['key'] };

const SortChoiceCard: React.FC<{
  state: SortChoiceState;
  disabled?: boolean;
  onPick: (option: SortOption) => void;
}> = ({ state, disabled = false, onPick }) => (
  <div role="group" aria-label="보여 드릴 순서" className="mt-2 flex flex-col gap-2">
    {state.options.map((option) => {
      const chosen = state.picked === option.key;
      const locked = !!state.picked || disabled;
      return (
        <button
          key={option.key}
          type="button"
          disabled={locked}
          aria-pressed={chosen}
          onClick={() => onPick(option)}
          style={{
            textAlign: 'left', padding: '12px 14px', borderRadius: 14, cursor: locked ? 'default' : 'pointer',
            background: chosen ? '#1A1A1E' : '#FFFFFF', color: chosen ? '#FFFFFF' : 'var(--ink-900)',
            border: chosen ? '1px solid #1A1A1E' : '1px solid var(--line-200)',
            opacity: state.picked && !chosen ? 0.45 : 1,
            boxShadow: chosen ? 'none' : 'inset 0 0 0 1px var(--line-200)',
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.3 }}>{option.label}</div>
          <div style={{ fontSize: 12.5, marginTop: 2, color: chosen ? 'rgba(255,255,255,0.75)' : 'var(--ink-500)' }}>{option.hint}</div>
        </button>
      );
    })}
  </div>
);

export default SortChoiceCard;
