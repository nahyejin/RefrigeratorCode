/**
 * 쿡 AI 「지난 대화」 목록의 순서 규칙(2026-12-30: 고정·이름 바꾸기·옮기기).
 * **배열 순서가 곧 화면 순서**다. 고정한 대화가 맨 위, 나머지는 날짜 묶음(오늘·어제·지난 7일·이전). 옮기기는 같은 묶음 안에서만 한다 —
 * 날짜 묶음은 시간이 정하는 것이라 「어제」 대화를 「오늘」로 옮길 수는 없다. 위에 두고 싶으면 고정한다.
 */
export interface ThreadMeta { id: string; updatedAt: number; pinned?: boolean; title?: string }
export interface ThreadGroup<T> { label: string; items: T[] }

const LABELS = ['고정', '오늘', '어제', '지난 7일', '이전'];

function labelOf(t: ThreadMeta, now: number): string {
  if (t.pinned) return LABELS[0];
  const day = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const diff = Math.round((day(now) - day(t.updatedAt)) / 86400000);
  return diff <= 0 ? LABELS[1] : diff === 1 ? LABELS[2] : diff <= 7 ? LABELS[3] : LABELS[4];
}

export function groupThreads<T extends ThreadMeta>(list: T[], now = Date.now()): ThreadGroup<T>[] {
  return LABELS.map(label => ({ label, items: list.filter(t => labelOf(t, now) === label) })).filter(g => g.items.length > 0);
}

/** 화면 순서대로 펴고 보관 개수만큼 남긴다. 고정한 대화가 맨 앞이라 먼저 밀려나지 않는다. */
export const keepThreads = <T extends ThreadMeta>(list: T[], max: number): T[] => groupThreads(list).flatMap(g => g.items).slice(0, max);

/** 고정하면 고정 묶음 맨 위로, 풀면 원래 날짜 묶음으로(최근 순 자리). */
export function togglePin<T extends ThreadMeta>(list: T[], id: string): T[] {
  const t = list.find(x => x.id === id);
  if (!t) return list;
  const rest = list.filter(x => x.id !== id);
  if (!t.pinned) return [{ ...t, pinned: true }, ...rest];
  const at = rest.findIndex(x => !x.pinned && x.updatedAt < t.updatedAt);
  const free = { ...t, pinned: false };
  return at < 0 ? [...rest, free] : [...rest.slice(0, at), free, ...rest.slice(at)];
}

/** `id` 를 `overId` 자리로. 묶음이 다르면 그대로 둔다. */
export function moveThread<T extends ThreadMeta>(list: T[], id: string, overId: string): T[] {
  const flat = groupThreads(list).flatMap(g => g.items);
  const from = flat.findIndex(t => t.id === id);
  const to = flat.findIndex(t => t.id === overId);
  const now = Date.now();
  if (from < 0 || to < 0 || from === to || labelOf(flat[from], now) !== labelOf(flat[to], now)) return list;
  const [t] = flat.splice(from, 1);
  flat.splice(to, 0, t);
  return flat;
}
