/**
 * 쿡 AI(쿡 픽)가 「제육볶음 완료했어」「그거 즐겨찾기 해 줘」「내일 저녁에 김치찌개 할게」를 받았을 때
 * 요리 하나를 내 목록에 올리고 내리는 도구(2026-12-18).
 *
 * 순서는 냉장고 도구(`fridgeTool.ts`)와 같다: ① 서버(AI)가 `{action, title, ref, date, candidates}` 를 **제안**만 한다 →
 * ② `proposeRecipeActs` 가 **내 목록**과 맞춰 카드로 보여 줄 모양(어느 레시피·이미 했는지·목록에 없는지)으로 바꾼다 →
 * ③ 사용자가 카드에서 확인을 누르면 `applyRecipeActs` 가 실제로 바꾼다. AI 에게는 바꿀 권한이 없다.
 *
 * 규칙은 레시피 서랍(CookModeSheet)·마이페이지와 **같은 코드**를 부른다:
 *   · 비회원은 즐겨찾기·기록·완료 각각 3개까지(`guardGuestSave`, 넘으면 로그인 안내).
 *   · 로그인했으면 서버에도 반영하고(`addRecipeActionToDB`/`removeRecipeActionFromDB`) 뒤의 화면이 다시 읽도록 `recipe-action-synced` 를 알린다.
 *   · 완료는 저장 함수가 「냉장고에서 다 쓴 재료」 시트를 띄운다(`addRecipeToLocalStorage` 안).
 *   · 날짜 담기는 하루에 여러 끼가 되도록 `add` 모드로, 서버와 먼저 맞춘다(`pullMyPlansIntoLocal`).
 */
import type { Recipe } from '../types/recipe';
import {
  addRecipeActionToDB,
  addRecipeToLocalStorage,
  getRecipesFromLocalStorage,
  guardGuestSave,
  normalizeRecipeId,
  removeRecipeActionFromDB,
  removeRecipeFromLocalStorage,
  type StorageType,
} from './recipeStorage';
import { clearPlanMeal, loadPlan, pullMyPlansIntoLocal, savePlan, shortDate, toDateKey } from './mealPlan';

export type ActAction = 'done' | 'undone' | 'record' | 'unrecord' | 'favorite' | 'unfavorite' | 'plan' | 'unplan';

export type ActCandidate = { id: number; title: string; thumbnail: string; platform: string; link: string };

/** 서버가 보낸 제안 한 건 */
export type ServerAct = { action: ActAction; title: string; ref: number; date: string; candidates: ActCandidate[] };

export type ActRow = {
  key: string;
  action: ActAction;
  /** 사용자가 말한 요리 이름 */
  asked: string;
  /** 고를 수 있는 레시피. 없으면 못 찾은 것 */
  candidates: ActCandidate[];
  /** candidates 에서 지금 고른 것 */
  pick: number;
  /** plan·unplan 의 날짜(YYYY-MM-DD). 없으면 '' */
  date: string;
  /** 카드에서 체크된 상태 */
  on: boolean;
};

/**
 * ok=할 수 있음 · exists=이미 그렇게 돼 있음(완료·기록·즐겨찾기·그 날 담기) · missing=내 목록에 없어서 뺄 게 없음 · none=어느 레시피인지 못 찾음
 */
export type ActStatus = 'ok' | 'exists' | 'missing' | 'none';

export const ADD_ACTIONS: ActAction[] = ['done', 'record', 'favorite', 'plan'];
export const isAddAction = (a: ActAction) => ADD_ACTIONS.includes(a);

const TYPE_OF: Record<ActAction, StorageType | 'plan'> = {
  done: 'done', undone: 'done', record: 'write', unrecord: 'write', favorite: 'favorite', unfavorite: 'favorite', plan: 'plan', unplan: 'plan',
};

/** 카드에 보일 이름표(날짜가 있으면 「12/20 담기」) */
export function actLabel(row: Pick<ActRow, 'action' | 'date'>): string {
  const d = row.date ? `${shortDate(row.date)} ` : '';
  switch (row.action) {
    case 'done': return '완료';
    case 'undone': return '완료 취소';
    case 'record': return '기록';
    case 'unrecord': return '기록 취소';
    case 'favorite': return '즐겨찾기';
    case 'unfavorite': return '즐겨찾기 해제';
    case 'plan': return `${d}담기`;
    case 'unplan': return `${d}빼기`;
  }
}

const squash = (v: unknown) => String(v ?? '').replace(/\s+/g, '');

function userIdNow(): number | null {
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    const id = Number(u?.id);
    return Number.isFinite(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function toCandidate(r: Partial<Recipe> & { id: number | string }): ActCandidate {
  return {
    id: normalizeRecipeId(r.id),
    title: String(r.title || ''),
    thumbnail: String((r as any).thumbnail || ''),
    platform: String((r as any).platform || 'naver'),
    link: String((r as any).link || ''),
  };
}

/** 로컬 저장 함수들이 기대하는 모양으로 채운다 — CookModeSheet.asStorageRecipe 와 같은 기본값. */
function asStorageRecipe(c: ActCandidate): Recipe {
  return {
    id: c.id, title: c.title,
    body: '', content: '', description: '',
    author: '', date: '',
    thumbnail: c.thumbnail, link: c.link,
    platform: (c.platform as any) || 'naver', channel: (c.platform as any) || 'naver',
    used_ingredients: '',
    likes: 0, comments: 0, like_count: 0, comment_count: 0,
    created_at: '', updated_at: '',
  } as Recipe;
}

/** 이 줄이 지금 할 수 있는 일인지 — 고른 레시피에 따라 달라지므로 그릴 때마다 다시 본다. */
export function rowStatus(row: ActRow): ActStatus {
  const c = row.candidates[row.pick];
  if (!c) return isAddAction(row.action) ? 'none' : 'missing';
  const kind = TYPE_OF[row.action];
  if (row.action === 'plan') {
    return loadPlan().some(m => m.date === row.date && m.recipeId === c.id) ? 'exists' : 'ok';
  }
  if (row.action === 'unplan') return 'ok'; // 줄을 만들 때 이미 계획에 있는 것만 골랐다
  const has = getRecipesFromLocalStorage(kind as StorageType).some(r => normalizeRecipeId(r.id) === c.id);
  return isAddAction(row.action) ? (has ? 'exists' : 'ok') : (has ? 'ok' : 'missing');
}

/** 내 목록에서 이름(또는 직전 결과 번호로 온 후보)에 맞는 것을 찾는다. */
function findInMyList(list: Recipe[], act: ServerAct): ActCandidate[] {
  const ids = new Set(act.candidates.map(c => c.id));
  const byId = list.filter(r => ids.has(normalizeRecipeId(r.id)));
  if (byId.length) return byId.map(toCandidate);
  const want = squash(act.title);
  if (!want) return [];
  return list
    .filter(r => {
      const t = squash(r.title);
      return t.includes(want) || (t.length >= 2 && want.includes(t));
    })
    .slice(0, 5)
    .map(toCandidate);
}

export async function proposeRecipeActs(acts: ServerAct[]): Promise<ActRow[]> {
  if (acts.some(a => a.action === 'plan' || a.action === 'unplan')) {
    await pullMyPlansIntoLocal().catch(() => { /* 서버와 못 맞춰도 이 기기 계획으로 계속 */ });
  }
  const rows: ActRow[] = [];
  const today = toDateKey(new Date());
  acts.forEach((act, n) => {
    const base = { asked: act.title, date: act.date, pick: 0 };
    if (isAddAction(act.action)) {
      const row: ActRow = { ...base, key: `${n}`, action: act.action, candidates: act.candidates, on: false };
      row.on = rowStatus(row) === 'ok';
      rows.push(row);
      return;
    }
    if (act.action === 'unplan') {
      const ids = new Set(act.candidates.map(c => c.id));
      const want = squash(act.title);
      const matches = loadPlan().filter(m => m.date >= today
        && (!act.date || m.date === act.date)
        && (ids.has(m.recipeId) || (want && squash(m.title).includes(want))));
      if (!matches.length) {
        rows.push({ ...base, key: `${n}`, action: 'unplan', candidates: [], on: false });
        return;
      }
      matches.forEach((m, k) => rows.push({
        key: `${n}-${k}`, action: 'unplan', asked: act.title, date: m.date, pick: 0, on: true,
        candidates: [{ id: m.recipeId, title: m.title, thumbnail: m.thumbnail || '', platform: 'naver', link: m.link || '' }],
      }));
      return;
    }
    const kind = TYPE_OF[act.action] as StorageType;
    const found = findInMyList(getRecipesFromLocalStorage(kind), act);
    const row: ActRow = { ...base, key: `${n}`, action: act.action, candidates: found, on: false };
    row.on = rowStatus(row) === 'ok';
    rows.push(row);
  });
  return rows;
}

export type ApplyActsResult =
  | { ok: true; done: ActRow[]; serverSaved: boolean }
  | { ok: false; reason: 'guest-limit' | 'failed'; done: ActRow[] };

/** 확인을 누른 줄만 실제로 한다. 비회원 한도에 걸리면 거기서 멈추고(로그인 안내는 이미 떴다) 그때까지 한 것을 돌려준다. */
export async function applyRecipeActs(rows: ActRow[]): Promise<ApplyActsResult> {
  const done: ActRow[] = [];
  let serverSaved = true;
  const uid = userIdNow();
  try {
    for (const row of rows) {
      const c = row.candidates[row.pick];
      if (!row.on || !c || rowStatus(row) !== 'ok') continue;
      const kind = TYPE_OF[row.action];
      if (kind === 'plan') {
        if (row.action === 'plan') savePlan([{ date: row.date, recipeId: c.id, title: c.title, link: c.link, thumbnail: c.thumbnail }], 'add');
        else clearPlanMeal(row.date, c.id);
        done.push(row);
        continue;
      }
      if (isAddAction(row.action)) {
        if (!guardGuestSave(kind, c.id)) return { ok: false, reason: 'guest-limit', done };
        addRecipeToLocalStorage(kind, asStorageRecipe(c));
        if (uid) await addRecipeActionToDB(kind, uid, c.id);
        window.dispatchEvent(new CustomEvent('recipe-action-synced', { detail: { type: kind, id: c.id, removed: false } }));
      } else {
        removeRecipeFromLocalStorage(kind, c.id);
        if (uid) {
          const gone = await removeRecipeActionFromDB(kind, uid, c.id);
          if (!gone) serverSaved = false;
        }
        window.dispatchEvent(new CustomEvent('recipe-action-synced', { detail: { type: kind, id: c.id, removed: true } }));
      }
      done.push(row);
    }
  } catch {
    return { ok: false, reason: 'failed', done };
  }
  return { ok: true, done, serverSaved };
}

/** 이 레시피가 내 즐겨찾기에 있는지 — 채팅 목록 카드의 ☆ 가 쓴다. */
export function isFavoriteNow(id: number | string): boolean {
  const want = normalizeRecipeId(id);
  return getRecipesFromLocalStorage('favorite').some(r => normalizeRecipeId(r.id) === want);
}

/**
 * 카드의 ☆ 를 눌렀을 때 — 사용자가 **직접 누른** 한 건이라 확인 카드 없이 바로 바꾼다(말로 시킨 건 확인 카드를 거친다).
 * 규칙은 다른 즐겨찾기 버튼과 같다: 비회원 3개 한도(`guardGuestSave`), 로그인했으면 서버에도 반영.
 */
export async function toggleFavoriteNow(c: ActCandidate): Promise<{ ok: boolean; on: boolean }> {
  const uid = userIdNow();
  const was = isFavoriteNow(c.id);
  try {
    if (was) {
      removeRecipeFromLocalStorage('favorite', c.id);
      if (uid) await removeRecipeActionFromDB('favorite', uid, c.id);
    } else {
      if (!guardGuestSave('favorite', c.id)) return { ok: false, on: false };
      addRecipeToLocalStorage('favorite', asStorageRecipe(c));
      if (uid) await addRecipeActionToDB('favorite', uid, c.id);
    }
  } catch {
    return { ok: false, on: isFavoriteNow(c.id) };
  }
  window.dispatchEvent(new CustomEvent('recipe-action-synced', { detail: { type: 'favorite', id: c.id, removed: was } }));
  return { ok: true, on: !was };
}
