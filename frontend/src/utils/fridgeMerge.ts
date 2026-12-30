/**
 * 내 냉장고를 **기기에 있는 목록으로 먼저 보여 주고**, 뒤이어 온 서버 목록과 맞추는 일(2026-12-30).
 * 서버를 기다리는 1초 남짓 사이에 사용자가 넣거나 뺀 것이 서버 목록에 덮여 사라지지 않게, 그 변경만 서버 목록 위에 다시 얹는다.
 * id 는 저장할 때마다 서버가 새로 매기므로 「칸 + 이름」으로 견준다.
 */
export interface FridgeItem { id: string; name: string; expiry?: string; purchase?: string }
export interface FridgeBoxes<T extends FridgeItem = FridgeItem> { frozen: T[]; fridge: T[]; room: T[] }

const BOXES = ['frozen', 'fridge', 'room'] as const;
const sameItem = (a: FridgeItem, b: FridgeItem) => (a.expiry || '') === (b.expiry || '') && (a.purchase || '') === (b.purchase || '');

/** `shown`(처음 보여 준 기기 목록) → `now`(지금 화면) 사이의 변경을 `server` 에 얹는다. 바뀐 것이 없으면 `edited: false` 와 서버 목록 그대로. */
export function mergeFridgeEdits<T extends FridgeItem>(server: FridgeBoxes<T>, shown: FridgeBoxes<T>, now: FridgeBoxes<T>): { boxes: FridgeBoxes<T>; edited: boolean } {
  let edited = false;
  const boxes = { ...server };
  for (const box of BOXES) {
    const before = new Map(shown[box].map(i => [i.name, i]));
    const after = new Map(now[box].map(i => [i.name, i]));
    const removed = new Set([...before.keys()].filter(n => !after.has(n)));
    const changed = [...after.values()].filter(i => { const b = before.get(i.name); return !b || !sameItem(b, i); });
    if (removed.size === 0 && changed.length === 0) continue;
    edited = true;
    const replaced = new Set(changed.map(i => i.name));
    boxes[box] = [...changed, ...server[box].filter(i => !removed.has(i.name) && !replaced.has(i.name))];
  }
  return { boxes, edited };
}
