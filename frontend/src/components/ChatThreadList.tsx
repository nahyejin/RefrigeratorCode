import React, { useState } from 'react';
import { DndContext, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import KebabMenu, { type KebabItem } from './ui/KebabMenu';
import { PinIcon } from './ui/Icons';
import { groupThreads, type ThreadMeta } from '../utils/chatThreads';

/**
 * 쿡 AI 「지난 대화」 목록(2026-12-30) — 줄마다 `⋯`(고정·이름 바꾸기·위로/아래로·지우기), 길게 눌러 끌면 같은 묶음 안에서 자리를 바꾼다.
 * 끌어서 옮기는 건 눈에 안 보이는 기능이라 같은 일을 `⋯` 안에도 둔다. 드래그 라이브러리가 무거워 목록을 열 때만 받는다(`lazy`).
 */
interface Props {
  threads: ThreadMeta[];
  currentId: string;
  titleOf: (id: string) => string;
  onOpen: (id: string) => void;
  onPin: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onMove: (id: string, overId: string) => void;
  onDelete: (id: string) => void;
}
type Mode = { id: string; kind: 'rename' | 'delete' } | null;

const textButton = (color: string, weight: number): React.CSSProperties => ({
  flex: 'none', height: 44, padding: '0 10px', border: 'none', background: 'transparent', color, fontSize: 14, fontWeight: weight, fontFamily: 'inherit', cursor: 'pointer',
});

const Row: React.FC<Props & { thread: ThreadMeta; prevId?: string; nextId?: string; mode: Mode; setMode: (m: Mode) => void }> = ({
  thread, prevId, nextId, mode, setMode, currentId, titleOf, onOpen, onPin, onRename, onMove, onDelete,
}) => {
  const { id } = thread;
  const kind = mode?.id === id ? mode.kind : null;
  const title = titleOf(id);
  const [draft, setDraft] = useState('');
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({ id, disabled: kind !== null });

  const items: KebabItem[] = [
    { label: thread.pinned ? '고정 해제' : '상단 고정', onClick: () => onPin(id) },
    { label: '이름 바꾸기', onClick: () => { setDraft(title); setMode({ id, kind: 'rename' }); } },
    ...(prevId ? [{ label: '위로 옮기기', onClick: () => onMove(id, prevId) }] : []),
    ...(nextId ? [{ label: '아래로 옮기기', onClick: () => onMove(id, nextId) }] : []),
    { label: '지우기', danger: true, onClick: () => setMode({ id, kind: 'delete' }) },
  ];

  return (
    <div
      ref={setNodeRef}
      data-thread={id}
      style={{
        position: 'relative', zIndex: isDragging ? 1 : undefined, display: 'flex', alignItems: 'center', minHeight: 44, borderRadius: 12,
        background: isDragging ? 'var(--surface)' : id === currentId ? 'var(--surface-sub)' : 'transparent',
        boxShadow: isDragging ? '0 6px 20px rgba(0,0,0,0.16)' : undefined,
        transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined, transition,
      }}
    >
      {kind === 'delete' ? (
        <>
          <span style={{ flex: 1, minWidth: 0, paddingLeft: 12, fontSize: 14, color: 'var(--ink-700)' }}>이 대화를 지울까요?</span>
          <button type="button" onClick={() => { setMode(null); onDelete(id); }} style={textButton('#D93025', 700)}>지우기</button>
          <button type="button" onClick={() => setMode(null)} style={textButton('var(--ink-500)', 600)}>취소</button>
        </>
      ) : kind === 'rename' ? (
        <form
          onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onRename(id, draft.trim()); setMode(null); }}
          style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center' }}
        >
          {/* 글자 16px — 그보다 작으면 아이폰이 입력할 때 화면을 확대한다. */}
          <input
            autoFocus
            aria-label="대화 이름"
            value={draft}
            maxLength={40}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setMode(null); }}
            style={{ flex: 1, minWidth: 0, height: 40, padding: '0 11px', border: '1px solid var(--ink-300)', borderRadius: 10, fontSize: 16, fontFamily: 'inherit', outline: 'none' }}
          />
          <button type="submit" disabled={!draft.trim()} style={textButton(draft.trim() ? 'var(--ink-900)' : 'var(--ink-300)', 700)}>저장</button>
        </form>
      ) : (
        <>
          <button
            type="button"
            {...listeners}
            onClick={() => onOpen(id)}
            onContextMenu={(e) => e.preventDefault()}
            style={{
              flex: 1, minWidth: 0, minHeight: 44, display: 'flex', alignItems: 'center', gap: 6, padding: '0 4px 0 12px', border: 'none', background: 'transparent',
              textAlign: 'left', fontFamily: 'inherit', fontSize: 15, fontWeight: id === currentId ? 700 : 500, color: 'var(--ink-900)', cursor: 'pointer',
              userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none',
            }}
          >
            {thread.pinned && <span style={{ flex: 'none', color: 'var(--ink-400)', display: 'inline-flex' }}><PinIcon size={14} /></span>}
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
          </button>
          <KebabMenu items={items} ariaLabel={`${title} 더보기`} />
        </>
      )}
    </div>
  );
};

const ChatThreadList: React.FC<Props> = (props) => {
  const [mode, setMode] = useState<Mode>(null);
  // 손가락은 길게 눌러야 끌린다 — 바로 끌리면 목록을 스크롤할 수 없다.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
  );
  return (
    <>
      {groupThreads(props.threads).map((g) => (
        <div key={g.label}>
          <p style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-400)', margin: '14px 8px 4px 12px' }}>{g.label}</p>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={({ active, over }) => { if (over && over.id !== active.id) props.onMove(String(active.id), String(over.id)); }}
          >
            <SortableContext items={g.items.map((t) => t.id)} strategy={verticalListSortingStrategy}>
              {g.items.map((t, i) => (
                <Row key={t.id} {...props} thread={t} prevId={g.items[i - 1]?.id} nextId={g.items[i + 1]?.id} mode={mode} setMode={setMode} />
              ))}
            </SortableContext>
          </DndContext>
        </div>
      ))}
    </>
  );
};

export default ChatThreadList;
