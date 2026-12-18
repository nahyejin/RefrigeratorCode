/**
 * 쿡 AI(쿡 픽)가 「두부 넣어 줘」「우유 빼 줘」를 받았을 때 냉장고를 바꾸는 도구(2026-12-18).
 *
 * 순서: ① 서버(AI)가 `{add:[{name,storage}], remove:[name]}` 를 **제안**만 한다 → ② `proposeFridgeChanges` 가 앱의 재료 사전·
 * 보관 기간 표로 그 제안을 **카드로 보여 줄 모양**(이름 정리·보관 위치·예상 소비기한·이미 있음/없음)으로 바꾼다 →
 * ③ 사용자가 카드에서 확인 버튼을 누르면 `applyFridgeChanges` 가 실제로 바꾼다. AI 에게는 바꿀 권한이 없다.
 *
 * 규칙은 내냉장고·장보기·다 쓴 재료 빼기와 같다:
 *   · 사전에 있는 재료만 담는다(내냉장고 입력칸이 「사전에 등록되지 않은 재료」를 거절하는 것과 같다).
 *   · 이미 있는 재료는 다시 담지 않는다.
 *   · 비회원은 직접 담은 재료 3개까지(넘으면 로그인 안내).
 *   · 로그인했으면 서버 냉장고에도 반영한다(`saveFridgeChange` — 기기 목록을 통째로 올리지 않는다).
 */
import { loadIngredientSynonymDict } from './recipeUtils';
import { estimateExpiry, loadIngredientCategoryMap, lookupShelfLifeDays, type CategoryMap, type StorageKind } from './shelfLife';
import { saveFridgeChange } from './fridgeServer';
import { GUEST_SAVE_LIMIT, isSeedIngredientId, openLoginGate } from './loginGate';

const STORAGE_KEY = 'myfridge_ingredients';
/** 냉장고가 바뀌었음을 알리는 신호 — 열려 있는 내냉장고 화면이 다시 읽는다. */
export const FRIDGE_CHANGED_EVENT = 'cookmatch:fridge-changed';

export type FridgeItemRaw = { id?: string; name: string; expiry?: string; estimatedExpiry?: string; purchase?: string };
type Boxes = Record<StorageKind, FridgeItemRaw[]>;

export type AddProposal = {
  /** 사용자가 말한 그대로(카드 아래 설명용) */
  asked: string;
  /** 앱이 쓰는 이름(사전 대표어). 사전에 없으면 말한 그대로 */
  name: string;
  storage: StorageKind;
  /** 예상 소비기한 'yyyy.mm.dd'. 모르면 null */
  expiry: string | null;
  /** ok=담을 수 있음 · exists=이미 냉장고에 있음 · unknown=사전에 없는 재료 */
  status: 'ok' | 'exists' | 'unknown';
  /** 카드에서 체크된 상태(담을 수 있는 것만 처음에 켜 둔다) */
  on: boolean;
};

export type RemoveProposal = {
  asked: string;
  name: string;
  box: StorageKind | null;
  /** 남은 날. 모르면 null */
  daysLeft: number | null;
  /** ok=뺄 수 있음 · missing=냉장고에 그 이름이 없음 */
  status: 'ok' | 'missing';
  on: boolean;
};

export type FridgeProposal = { adds: AddProposal[]; removes: RemoveProposal[] };

const squash = (v: unknown) => String(v ?? '').replace(/\s+/g, '');

export function readBoxes(): Boxes {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        frozen: Array.isArray(raw.frozen) ? raw.frozen : [],
        fridge: Array.isArray(raw.fridge) ? raw.fridge : [],
        room: Array.isArray(raw.room) ? raw.room : [],
      };
    }
  } catch { /* 깨진 값이면 빈 냉장고로 */ }
  return { frozen: [], fridge: [], room: [] };
}

function todayDot(): string {
  const d = new Date();
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

function daysLeftOf(item: FridgeItemRaw): number | null {
  const raw = item.expiry || item.estimatedExpiry;
  if (!raw) return null;
  const d = new Date(String(raw).replace(/\./g, '-'));
  if (isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - t.getTime()) / 86400000);
}

/** 재료에 맞는 보관 위치를 짐작한다 — 냉장 → 실온 → 냉동 순으로 그 방법이 정의된 첫 번째(장보기와 같은 기준). */
function guessStorage(name: string, categoryMap: CategoryMap): StorageKind {
  const cat = categoryMap[name];
  if (lookupShelfLifeDays(cat, 'fridge', name) != null) return 'fridge';
  if (lookupShelfLifeDays(cat, 'room', name) != null) return 'room';
  if (lookupShelfLifeDays(cat, 'frozen', name) != null) return 'frozen';
  return 'fridge';
}

/** AI 가 준 이름 → 사전 대표어. 띄어쓰기 차이는 무시한다. 사전에 없으면 null. */
function canonicalOf(asked: string, dict: Record<string, string>, bySquash: Map<string, string>, categoryMap: CategoryMap): string | null {
  const key = squash(asked);
  if (!key) return null;
  if (dict[asked]) return dict[asked];
  const hit = bySquash.get(key);
  if (hit) return hit;
  if (categoryMap[asked]) return asked;
  return null;
}

/** AI 의 제안을 카드에 보여 줄 모양으로 바꾼다. 아무것도 바꾸지 않는다. */
export async function proposeFridgeChanges(changes: {
  add?: { name: string; storage?: string }[];
  remove?: string[];
}): Promise<FridgeProposal> {
  const [dict, categoryMap] = await Promise.all([
    loadIngredientSynonymDict().catch(() => ({} as Record<string, string>)),
    loadIngredientCategoryMap().catch(() => ({} as CategoryMap)),
  ]);
  const bySquash = new Map<string, string>();
  Object.entries(dict).forEach(([alias, canon]) => { if (!bySquash.has(squash(alias))) bySquash.set(squash(alias), canon); });

  const boxes = readBoxes();
  const all: { item: FridgeItemRaw; box: StorageKind }[] = [];
  (['frozen', 'fridge', 'room'] as StorageKind[]).forEach(box => boxes[box].forEach(item => item?.name && all.push({ item, box })));
  const have = new Set(all.map(x => squash(x.item.name)));
  const purchase = todayDot();

  const adds: AddProposal[] = [];
  const seen = new Set<string>();
  for (const a of changes.add || []) {
    const asked = String(a?.name || '').trim();
    if (!asked) continue;
    let canon = canonicalOf(asked, dict, bySquash, categoryMap);
    let askedStorage = a?.storage;
    if (!canon) {
      // 「냉동 만두」처럼 보관 상태가 이름에 붙어 왔으면 떼고 다시 찾는다.
      const m = asked.match(/^(냉동|냉장|실온)\s*(\S.*)$/);
      const stripped = m ? canonicalOf(m[2], dict, bySquash, categoryMap) : null;
      if (m && stripped) {
        canon = stripped;
        askedStorage = askedStorage || ({ 냉동: 'frozen', 냉장: 'fridge', 실온: 'room' } as Record<string, string>)[m[1]];
      }
    }
    const name = canon || asked;
    if (seen.has(squash(name))) continue;
    seen.add(squash(name));
    if (!canon) {
      adds.push({ asked, name, storage: 'fridge', expiry: null, status: 'unknown', on: false });
      continue;
    }
    const wanted = (['frozen', 'fridge', 'room'] as string[]).includes(String(askedStorage)) ? (askedStorage as StorageKind) : null;
    const storage = wanted || guessStorage(name, categoryMap);
    const exists = have.has(squash(name));
    adds.push({
      asked, name, storage,
      expiry: estimateExpiry(name, storage, purchase, categoryMap),
      status: exists ? 'exists' : 'ok',
      on: !exists,
    });
  }

  const removes: RemoveProposal[] = [];
  for (const raw of changes.remove || []) {
    const asked = String(raw || '').trim();
    if (!asked) continue;
    const canon = canonicalOf(asked, dict, bySquash, categoryMap);
    const keys = new Set([squash(asked), canon ? squash(canon) : '']);
    // 이름이 같거나 같은 뜻이면 그 재료. 부분 일치(「고기」→「돼지고기」)는 하나로 좁혀질 때만 — 엉뚱한 것을 빼면 안 된다.
    let found = all.filter(x => keys.has(squash(x.item.name)) || (dict[x.item.name] && keys.has(squash(dict[x.item.name]))));
    if (found.length === 0 && squash(asked).length >= 2) {
      const partial = all.filter(x => squash(x.item.name).includes(squash(asked)) || squash(asked).includes(squash(x.item.name)));
      if (partial.length === 1) found = partial;
    }
    if (found.length === 0) {
      removes.push({ asked, name: asked, box: null, daysLeft: null, status: 'missing', on: false });
      continue;
    }
    for (const f of found) {
      if (removes.some(r => squash(r.name) === squash(f.item.name))) continue;
      removes.push({ asked, name: f.item.name, box: f.box, daysLeft: daysLeftOf(f.item), status: 'ok', on: true });
    }
  }
  return { adds, removes };
}

function currentUser(): { id: number; token: string } | null {
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
    const id = Number(u?.id);
    return Number.isFinite(id) && token ? { id, token } : null;
  } catch {
    return null;
  }
}

export type ApplyResult =
  | { ok: true; added: number; removed: number; serverSaved: boolean | null }
  | { ok: false; reason: 'guest-limit' | 'empty' | 'failed' };

/** 카드에서 확인이 눌렸을 때 실제로 바꾼다. `adds`/`removes` 는 체크된 것만 넘긴다. */
export async function applyFridgeChanges(adds: AddProposal[], removes: RemoveProposal[]): Promise<ApplyResult> {
  const doAdds = adds.filter(a => a.status === 'ok');
  const doRemoves = removes.filter(r => r.status === 'ok');
  if (doAdds.length === 0 && doRemoves.length === 0) return { ok: false, reason: 'empty' };

  const user = currentUser();
  const goneKeys = new Set(doRemoves.map(r => squash(r.name)));
  const purchase = todayDot();
  const stamp = Date.now();
  const newItems = (): Boxes => {
    const out: Boxes = { frozen: [], fridge: [], room: [] };
    doAdds.forEach((a, i) => {
      const item: FridgeItemRaw = { id: `${a.name}-${stamp}-${i}`, name: a.name, purchase };
      if (a.expiry) item.estimatedExpiry = a.expiry;
      out[a.storage].push(item);
    });
    return out;
  };

  /** 지금 목록에 바꿀 것을 적용한 새 목록. 이미 있는 이름은 다시 담지 않는다. */
  const mutate = (cur: Boxes): Boxes => {
    const kept: Boxes = {
      frozen: cur.frozen.filter(x => !goneKeys.has(squash(x?.name))),
      fridge: cur.fridge.filter(x => !goneKeys.has(squash(x?.name))),
      room: cur.room.filter(x => !goneKeys.has(squash(x?.name))),
    };
    const haveNow = new Set([...kept.frozen, ...kept.fridge, ...kept.room].map(x => squash(x?.name)));
    const add = newItems();
    (['frozen', 'fridge', 'room'] as StorageKind[]).forEach(box => {
      add[box].forEach(it => {
        if (haveNow.has(squash(it.name))) return;
        haveNow.add(squash(it.name));
        kept[box] = [...kept[box], it];
      });
    });
    return kept;
  };

  const before = readBoxes();
  const after = mutate(before);

  // 비회원은 직접 담은 재료 3개까지(내냉장고와 같은 한도). 기본 재료는 세지 않는다.
  if (!user) {
    const directCount = [...after.frozen, ...after.fridge, ...after.room].filter(i => !isSeedIngredientId(i.id)).length;
    if (doAdds.length > 0 && directCount > GUEST_SAVE_LIMIT) {
      openLoginGate('ingredient');
      return { ok: false, reason: 'guest-limit' };
    }
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(after));
  } catch {
    return { ok: false, reason: 'failed' };
  }

  let serverSaved: boolean | null = null;
  if (user) {
    // 기기 목록을 통째로 올리지 않는다 — 서버의 지금 목록에 이것만 적용한다(utils/fridgeServer 설명). 재료 기록에 「쿡 AI로」 로 남는다.
    const saved = await saveFridgeChange(user.id, user.token, cur => mutate(cur as Boxes), 'ai');
    serverSaved = !!saved;
  }
  try {
    window.dispatchEvent(new CustomEvent('localStorageChange', { detail: { key: STORAGE_KEY } }));
    window.dispatchEvent(new CustomEvent(FRIDGE_CHANGED_EVENT));
  } catch { /* 신호가 막혀도 저장은 됐다 */ }
  return { ok: true, added: doAdds.length, removed: doRemoves.length, serverSaved };
}

/** 보관 위치를 바꿨을 때 예상 소비기한을 다시 구한다(카드의 보관 위치 선택용). */
export async function estimateFor(name: string, storage: StorageKind): Promise<string | null> {
  const categoryMap = await loadIngredientCategoryMap().catch(() => ({} as CategoryMap));
  return estimateExpiry(name, storage, todayDot(), categoryMap);
}
