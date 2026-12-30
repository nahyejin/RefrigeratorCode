import React, { useRef, useEffect, useState } from 'react';
import { getUniversalIngredientPillInfo } from '../utils/ingredientPillUtils';
import { convertSynonymToKeywordSync, preloadIngredientSynonymDict, loadIngredientSynonymDict } from '../utils/recipeUtils';
import { pillStyle, type PillState } from '../styles/ingredientPill';
import { expandSameIngredients, includedSubstitutes, loadOwnedEquivalents } from '../utils/ownedEquivalents';

/**
 * 서버가 「재료 목록」의 줄과 짝지어 준 배지 하나(backend/recipe_ingredient_items.py).
 *  name 목록에 적힌 이름(미림) · key 사전 대표어(맛술, 냉장고 대조용) · same 둘이 누가 봐도 같은 말인가(진간장/간장)
 *  alts 「설탕 또는 알룰로스」의 나머지 선택지
 */
export interface IngredientItem {
  name: string;
  key: string;
  same?: boolean;
  alts?: { name: string; key: string; same?: boolean }[];
}

interface IngredientPillGroupProps {
  needIngredients: string[];
  /** 레시피 창에서만 — 있으면 `needIngredients` 대신 이것으로 그려, 위 목록과 아래 배지가 같은 이름을 말한다 */
  items?: IngredientItem[] | null;
  myIngredients: string[];
  substituteTable: { [key: string]: { ingredient_b: string; similarity_score?: number }[] };
  /** 레시피 제목 — 주재료는 대체 칩으로 보이지 않게 한다 */
  title?: string;
  /** 이 레시피에서 미리 계산해 저장해 둔 대체 후보 `{재료: [이름…]}` — 레시피 창에서만 넘긴다. 객체가 오면 표 대신 이것만 쓴다 */
  storedSubstitutes?: { [ingredient: string]: string[] } | null;
  style?: React.CSSProperties;
  /** 대체 칩(「쪽파 → 대파」)을 눌렀을 때 — 레시피 창을 열고 쿡 코치에게 묻는다. 없으면 칩은 표시 전용 */
  onSubstituteClick?: (from: string, to: string) => void;
  /** 부족 재료 pill 을 눌렀을 때 (구매 연결 등). 없으면 pill 은 표시 전용 */
  onMissingClick?: (ingredient: string) => void;
  /** 가로 목록처럼 카드 높이를 일정하게 유지해야 하는 곳에서 켠다 */
  compact?: boolean;
}

// 전역 동의어 사전 캐시 (모든 IngredientPillGroup 인스턴스가 공유)
let globalSynonymDict: { [key: string]: string } | null = null;
let globalSynonymDictLoading = false;
let globalSynonymDictPromise: Promise<{ [key: string]: string }> | null = null;

const IngredientPillGroup: React.FC<IngredientPillGroupProps> = ({ needIngredients: needNames, items, myIngredients, substituteTable, title, storedSubstitutes, style, onMissingClick, onSubstituteClick, compact = false }) => {
  const [synonymDict, setSynonymDict] = useState<{ [key: string]: string } | null>(globalSynonymDict);
  const [isDictLoaded, setIsDictLoaded] = useState(!!globalSynonymDict);
  
  // 동의어 사전 미리 로드 (전역 캐시 사용)
  useEffect(() => {
    // 이미 전역 캐시에 있으면 사용
    if (globalSynonymDict) {
      setSynonymDict(globalSynonymDict);
      setIsDictLoaded(true);
      return;
    }
    
    // 이미 로딩 중이면 기다림
    if (globalSynonymDictLoading && globalSynonymDictPromise) {
      globalSynonymDictPromise.then(dict => {
        setSynonymDict(dict);
        setIsDictLoaded(true);
      });
      return;
    }
    
    // 새로 로드
    globalSynonymDictLoading = true;
    // 「같이 인정」 표도 같이 받는다 — 들깨가 있으면 들깨가루 칩도 「있음」(ownedEquivalents.ts)
    globalSynonymDictPromise = Promise.all([
      loadIngredientSynonymDict(),
      loadOwnedEquivalents().catch(() => {}),
    ]).then(([dict]) => dict);
    
    globalSynonymDictPromise.then(dict => {
      globalSynonymDict = dict;
      globalSynonymDictLoading = false;
      setSynonymDict(dict);
      setIsDictLoaded(true);
      // 첫 로드 시에만 로그 출력 (중복 로그 방지)
      console.log('[IngredientPillGroup] 동의어 사전 로드 완료 (전역 캐시):', Object.keys(dict).length, '개');
      // 샘플 데이터 확인
      const sampleKeys = ['깐대파', '대파', '파'];
      sampleKeys.forEach(key => {
        if (dict[key]) {
          console.log(`[IngredientPillGroup] 동의어 샘플: "${key}" → "${dict[key]}"`);
        }
      });
    }).catch(e => {
      console.error('[IngredientPillGroup] 동의어 사전 로드 실패:', e);
      globalSynonymDictLoading = false;
    });
  }, []);
  
  // 그릴 배지 — 같은 이름이 두 번 나오면 하나로
  const entries = React.useMemo<IngredientItem[]>(() => {
    const list = items && items.length > 0 ? items : needNames.map((n) => ({ name: n, key: n, same: true }));
    const seen = new Set<string>();
    return list.filter((it) => {
      const k = (it?.name || '').replace(/\s+/g, '');
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [items, needNames]);
  const toKey = React.useCallback(
    (ing: string) => (isDictLoaded && synonymDict ? convertSynonymToKeywordSync(ing, synonymDict) : ing),
    [synonymDict, isDictLoaded],
  );
  // 냉장고 대조는 사전 대표어로 한다(「또는」 선택지까지)
  const needKeys = React.useMemo(
    () => [...new Set(entries.flatMap((it) => [it, ...(it.alts || [])]).map((x) => toKey(x.key)))],
    [entries, toKey],
  );
  
  // 동의어를 keyword로 변환 (내 냉장고 재료)
  // 「같이 인정」 표(ownedEquivalents.ts):
  //  - 부르는 말만 다른 한 물건(참치캔 ↔ 캔참치)은 「있음」 칩
  //  - 이름이 다른 재료(식용유 → 현미유, 코인육수 → 다시마육수)는 「대체」 칩 `현미유 → 식용유`.
  //    매칭 %에는 있음으로 들어가지만, 레시피에 적힌 이름과 내 재료를 같이 보여 줘야 초보도 바꿔 쓸 수 있다는 걸 안다.
  // 넓힌 이름도 한 번 더 대표어로 바꾸고 겹친 것을 뺀다.
  const { convertedMyIngredients, includedMap, myNameOf } = React.useMemo(() => {
    const mine = myIngredients.map(toKey);
    const names = new Map<string, string>();
    mine.forEach((k, i) => { if (!names.has(k)) names.set(k, myIngredients[i]); });
    return {
      convertedMyIngredients: [...new Set(expandSameIngredients(mine).map(toKey))],
      includedMap: includedSubstitutes(mine, toKey),
      myNameOf: names,
    };
  }, [myIngredients, toKey]);
  
  // 저장된 후보의 키는 레시피 재료 원래 이름 — 칩 계산은 동의어 변환된 이름으로 하므로 변환된 이름 키로도 찾을 수 있게 맞춘다
  const storedForPills = React.useMemo(() => {
    if (!storedSubstitutes) return null;
    const out: { [k: string]: string[] } = { ...storedSubstitutes };
    Object.keys(storedSubstitutes).forEach((orig) => { out[toKey(orig)] = storedSubstitutes[orig]; });
    return out;
  }, [storedSubstitutes, toKey]);

  const basePillInfo = getUniversalIngredientPillInfo({ 
    needIngredients: needKeys,
    myIngredients: convertedMyIngredients,
    substituteTable,
    title,
    storedSubstitutes: storedForPills,
  });
  const normalize = (s: string) => (s || '').trim().toLowerCase();
  const mySet = new Set(convertedMyIngredients.map(normalize));
  const substituteTarget = new Map<string, string>();
  basePillInfo.substitutes.forEach((sub: string) => {
    const [from, to] = String(sub).split('→').map((x) => x.trim());
    if (from && to) substituteTarget.set(normalize(from), to);
  });

  /**
   * 배지 하나의 모양.
   *  회색 「있음」은 **적힌 이름이 내 냉장고 이름과 같을 때만**(진간장 ↔ 간장처럼 꾸밈말만 붙은 것 포함).
   *  이름이 다르면 대신할 수 있는 내 재료를 화살표로 같이 보여 준다 — 「현미유 → 식용유」「미림 → 맛술」.
   *  냉장고에 없는 이름을 그냥 「있음」이라고 하면 틀린 것으로 보인다(2026-12-30 사용자).
   * 사람이 적은 표(includedMap)가 유사도 후보보다 앞선다 — 주재료라도 대체 칩으로.
   */
  const pills = entries.map((it): { name: string; state: PillState; target?: string } => {
    const options = [it, ...(it.alts || [])];
    const owned = options.find((o) => mySet.has(normalize(toKey(o.key))));
    if (owned) {
      if (owned === it && it.same !== false) return { name: it.name, state: 'owned' };
      const mineName = myNameOf.get(toKey(owned.key)) || owned.key;
      if (mineName.replace(/\s+/g, '') === it.name.replace(/\s+/g, '')) return { name: it.name, state: 'owned' };
      return { name: it.name, state: 'substitutable', target: mineName };
    }
    for (const o of options) {
      const via = includedMap.get(toKey(o.key));
      if (via) return { name: it.name, state: 'substitutable', target: myNameOf.get(via) || via };
    }
    for (const o of options) {
      const sub = substituteTarget.get(normalize(toKey(o.key)));
      if (sub) return { name: it.name, state: 'substitutable', target: sub };
    }
    return { name: it.name, state: 'missing' };
  });
  const ORDER: Record<string, number> = { missing: 0, substitutable: 1, owned: 2 };
  pills.sort((x, y) => ORDER[x.state] - ORDER[y.state]);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [showScrollIndicator, setShowScrollIndicator] = useState(false);

  // 스크롤 가능 여부 확인
  useEffect(() => {
    const checkScrollable = () => {
      const container = scrollContainerRef.current;
      if (container) {
        const isScrollable = container.scrollWidth > container.clientWidth;
        const isAtEnd = container.scrollLeft + container.clientWidth >= container.scrollWidth - 1;
        setShowScrollIndicator(isScrollable && !isAtEnd);
      }
    };

    checkScrollable();
    const container = scrollContainerRef.current;
    if (container) {
      container.addEventListener('scroll', checkScrollable);
      window.addEventListener('resize', checkScrollable);
    }

    return () => {
      if (container) {
        container.removeEventListener('scroll', checkScrollable);
        window.removeEventListener('resize', checkScrollable);
      }
    };
  }, [pills.length]);

  // 접힘 상태에서 보여줄 pill 개수. pills 는 [부족 → 대체가능 → 보유] 순이라
  // 잘리더라도 "무엇이 부족한지"가 먼저 보인다.
  // 8개면 카드마다 3줄까지 늘어나 목록이 무거워진다는 피드백 → 6개(보통 2줄)로 줄임
  /**
   * 접었을 때 보여 줄 재료 수.
   *
   * 6이었는데, 재료가 7~8개인 레시피가 흔해서 **한두 개 때문에 `+2` 가 붙는**
   * 일이 잦았다. 그 한두 개를 보려고 누르게 만드는 것은 이득이 없다.
   * 10까지는 그냥 다 보여 주고, 그보다 많을 때만 접는다 — 재료가 15개인
   * 레시피에서 칩이 네 줄로 늘어나는 것은 또 다른 문제다.
   */
  const COLLAPSED_COUNT = 10;
  // 레시피 창(items)에서는 접지 않는다 — 바로 위 목록과 개수가 달라 보인다
  const [opened, setExpanded] = useState(false);
  const expanded = opened || !!(items && items.length > 0);
  const overflowCount = pills.length - COLLAPSED_COUNT;
  const visiblePills = expanded ? pills : pills.slice(0, COLLAPSED_COUNT);

  return (
    <div style={style}>
      {/* 재료 pill.
          예전엔 가로 스크롤(nowrap + overflowX)이라 이 앱의 핵심 정보인 재료 구성이
          카드마다 잘려 있었고, 몇 개가 부족한지 보려면 카드마다 옆으로 밀어야 했음.
          → 줄바꿈으로 한눈에 보이게 하고, 너무 많으면 "+N" 으로 접는다. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 4, alignItems: 'center' }}>
        {/* 대체 칩은 검정 칩 안에 바로 `들기름 → 참기름` 으로 보여 준다(2026-10-10 요청: 아래에 배지를 또 두는 건 같은 말을 두 번 하는 것) */}
        {visiblePills.map(({ name: displayName, state, target }) => {
          // 부족 재료는 "채워야 할 빈 칸" → 눌러서 바로 채울(구매할) 수 있게 한다.
          const clickable = state === 'missing' && !!onMissingClick;
          if (!clickable) {
            // 눌러서 쿡 코치에게 묻는다 — 표는 후보만 내고 「이 요리에서 정말 되나」는 이 요리를 읽는 AI 가 답한다
            if (target && onSubstituteClick) {
              return (
                <button
                  key={displayName}
                  type="button"
                  title={`${displayName} 대신 ${target} 써도 되는지 쿡 코치에게 물어보기`}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSubstituteClick(displayName, target); }}
                  className="sub-chip"
                  style={{ ...pillStyle(state), cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  {/* 노란 ✦ + 숨 쉬는 움직임 — 「눌러 볼 수 있는 AI 칩」이라는 표시(설명 글 없이) */}
                  <span aria-hidden className="ai-tag" style={{ color: '#FFFFFF', marginRight: 4 }} />
                  {displayName}
                  <span aria-hidden style={{ margin: '0 5px', opacity: 0.7 }}>→</span>{target}
                </button>
              );
            }
            return (
              <span key={displayName} style={pillStyle(state)}>
                {displayName}
                {target && (<><span aria-hidden style={{ margin: '0 5px', opacity: 0.7 }}>→</span>{target}</>)}
              </span>
            );
          }
          return (
            <button
              key={displayName}
              type="button"
              title={`${displayName} 구매하러 가기`}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onMissingClick!(displayName); }}
              style={{ ...pillStyle(state), cursor: 'pointer' }}
            >
              {displayName}
              <span aria-hidden style={{ marginLeft: 5, opacity: 0.55, fontWeight: 700 }}>+</span>
            </button>
          );
        })}
        {!expanded && overflowCount > 0 && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
            style={{
              ...pillStyle('missing'),
              background: 'transparent',
              borderStyle: 'dashed',
              color: 'var(--ink-500)',
              cursor: 'pointer',
              padding: '0 10px',
            }}
          >
            +{overflowCount}
          </button>
        )}
      </div>

    </div>
  );
};

export default IngredientPillGroup; 