import React, { useRef, useEffect, useState } from 'react';
import { getUniversalIngredientPillInfo } from '../utils/ingredientPillUtils';
import { convertSynonymToKeywordSync, preloadIngredientSynonymDict, loadIngredientSynonymDict } from '../utils/recipeUtils';
import { pillStyle, type PillState } from '../styles/ingredientPill';
import { expandSameIngredients, includedSubstitutes, loadOwnedEquivalents } from '../utils/ownedEquivalents';

interface IngredientPillGroupProps {
  needIngredients: string[];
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

const IngredientPillGroup: React.FC<IngredientPillGroupProps> = ({ needIngredients, myIngredients, substituteTable, title, storedSubstitutes, style, onMissingClick, onSubstituteClick, compact = false }) => {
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
  
  // 동의어를 keyword로 변환 (레시피 재료) - 원본과 변환된 것 매핑
  const { convertedNeedIngredients, originalToConverted } = React.useMemo(() => {
    if (!isDictLoaded || !synonymDict) {
      // 사전이 로드되지 않았으면 원본 반환 (나중에 다시 렌더링됨)
      const mapping = new Map<string, string>();
      needIngredients.forEach(ing => mapping.set(ing, ing));
      return { convertedNeedIngredients: needIngredients, originalToConverted: mapping };
    }
    const converted = needIngredients.map(ing => {
      const converted = convertSynonymToKeywordSync(ing, synonymDict);
      if (converted !== ing) {
        console.log(`[IngredientPillGroup] 레시피 재료 동의어 변환: "${ing}" → "${converted}"`);
      }
      return converted;
    });
    const mapping = new Map<string, string>();
    needIngredients.forEach((original, idx) => {
      mapping.set(converted[idx], original); // 변환된 것 → 원본 매핑
    });
    return { convertedNeedIngredients: converted, originalToConverted: mapping };
  }, [needIngredients, synonymDict, isDictLoaded]);
  
  // 동의어를 keyword로 변환 (내 냉장고 재료)
  // 「같이 인정」 표(ownedEquivalents.ts):
  //  - 같음(들깨 ↔ 들깨가루)은 「있음」 칩
  //  - 포함(청양고추 → 고추, 코인육수 → 다시마육수)은 「대체」 칩 `다시마육수 → 코인육수`.
  //    매칭 %에는 있음으로 들어가지만, 레시피에 적힌 이름과 내 재료를 같이 보여 줘야 초보도 바꿔 쓸 수 있다는 걸 안다.
  // 넓힌 이름도 한 번 더 대표어로 바꾸고 겹친 것을 뺀다 — 화면 사전은 「파」를 「대파」로 바꿔서,
  // 그냥 두면 대파 칩이 두 번 나왔다(같은 key 경고).
  const { convertedMyIngredients, includedMap } = React.useMemo(() => {
    if (!isDictLoaded || !synonymDict) {
      // 사전이 로드되지 않았으면 원본 반환 (나중에 다시 렌더링됨)
      return { convertedMyIngredients: expandSameIngredients(myIngredients), includedMap: includedSubstitutes(myIngredients) };
    }
    const toKey = (ing: string) => convertSynonymToKeywordSync(ing, synonymDict);
    const mine = myIngredients.map(toKey);
    return {
      convertedMyIngredients: [...new Set(expandSameIngredients(mine).map(toKey))],
      includedMap: includedSubstitutes(mine, toKey),
    };
  }, [myIngredients, synonymDict, isDictLoaded]);
  
  // 저장된 후보의 키는 레시피 재료 원래 이름 — 칩 계산은 동의어 변환된 이름으로 하므로 변환된 이름 키로도 찾을 수 있게 맞춘다
  const storedForPills = React.useMemo(() => {
    if (!storedSubstitutes) return null;
    const out: { [k: string]: string[] } = { ...storedSubstitutes };
    needIngredients.forEach((orig, i) => {
      const list = storedSubstitutes[orig];
      if (list && convertedNeedIngredients[i]) out[convertedNeedIngredients[i]] = list;
    });
    return out;
  }, [storedSubstitutes, needIngredients, convertedNeedIngredients]);

  const basePillInfo = getUniversalIngredientPillInfo({ 
    needIngredients: convertedNeedIngredients, 
    myIngredients: convertedMyIngredients,
    substituteTable,
    title,
    storedSubstitutes: storedForPills,
  });
  // 포함 관계로 인정되는 재료는 유사도 대체 후보보다 앞선다(표에 사람이 적은 관계라서) — 주재료라도 대체 칩으로.
  const pillInfo = (() => {
    const viaTable = (ing: string) => includedMap.get(ing.trim());
    const moved = [...basePillInfo.notMineNotSub, ...basePillInfo.notMineSub].filter((ing) => viaTable(ing));
    if (moved.length === 0) return basePillInfo;
    const movedSet = new Set(moved);
    const notMineNotSub = basePillInfo.notMineNotSub.filter((ing) => !movedSet.has(ing));
    const notMineSub = [...basePillInfo.notMineSub.filter((ing) => !movedSet.has(ing)), ...moved];
    const substitutes = [
      ...basePillInfo.substitutes.filter((sub: string) => !movedSet.has(String(sub).split('→')[0].trim())),
      ...moved.map((ing) => `${ing}→${viaTable(ing)}`),
    ];
    return { ...basePillInfo, notMineNotSub, notMineSub, substitutes, pills: [...notMineNotSub, ...notMineSub, ...basePillInfo.mine] };
  })();
  
  // 디버깅: 대체제 정보 확인
  if (pillInfo.substitutes.length > 0) {
    console.log('[IngredientPillGroup] 대체제 발견:', pillInfo.substitutes);
  }
  const normalize = (s: string) => (s || '').trim().toLowerCase();
  const mySet = new Set(convertedMyIngredients.map(normalize));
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
  }, [pillInfo.pills]);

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
  const [expanded, setExpanded] = useState(false);
  const overflowCount = pillInfo.pills.length - COLLAPSED_COUNT;
  const visiblePills = expanded ? pillInfo.pills : pillInfo.pills.slice(0, COLLAPSED_COUNT);

  // 대체 매핑(`들기름→참기름`) — 검정 `대체` 칩 안에 바로 `들기름 → 참기름` 으로 보여 준다(2026-10-10 요청:
  // 아래에 `대체 가능` 배지 + 노란 칩을 또 두는 건 같은 말을 두 번 하는 것).
  const substituteTarget = new Map<string, string>();
  pillInfo.substitutes.forEach((sub: string) => {
    const [from, to] = String(sub).split('→').map((x) => x.trim());
    if (from && to) substituteTarget.set(normalize(from), to);
  });

  const stateOf = (ing: string): PillState =>
    mySet.has(normalize(ing))
      ? 'owned'
      : pillInfo.notMineSub.map(normalize).includes(normalize(ing))
        ? 'substitutable'
        : 'missing';

  return (
    <div style={style}>
      {/* 재료 pill.
          예전엔 가로 스크롤(nowrap + overflowX)이라 이 앱의 핵심 정보인 재료 구성이
          카드마다 잘려 있었고, 몇 개가 부족한지 보려면 카드마다 옆으로 밀어야 했음.
          → 줄바꿈으로 한눈에 보이게 하고, 너무 많으면 "+N" 으로 접는다. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 4, alignItems: 'center' }}>
        {visiblePills.map((ing) => {
          const displayName = originalToConverted.get(ing) || ing;
          const state = stateOf(ing);
          // 부족 재료는 "채워야 할 빈 칸" → 눌러서 바로 채울(구매할) 수 있게 한다.
          const clickable = state === 'missing' && !!onMissingClick;
          if (!clickable) {
            const target = state === 'substitutable' ? substituteTarget.get(normalize(displayName)) ?? substituteTarget.get(normalize(ing)) : undefined;
            // 눌러서 쿡 코치에게 묻는다 — 표는 후보만 내고 「이 요리에서 정말 되나」는 이 요리를 읽는 AI 가 답한다
            if (target && onSubstituteClick) {
              return (
                <button
                  key={ing}
                  type="button"
                  title={`${displayName} 대신 ${target} 써도 되는지 쿡 코치에게 물어보기`}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSubstituteClick(displayName, target); }}
                  className="sub-chip"
                  style={{ ...pillStyle(state), cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  {/* 노란 ✦ + 숨 쉬는 움직임 — 「눌러 볼 수 있는 AI 칩」이라는 표시(설명 글 없이) */}
                  <span aria-hidden className="ai-tag" style={{ color: '#FFD600', marginRight: 4 }} />
                  {displayName}
                  <span aria-hidden style={{ margin: '0 5px', opacity: 0.7 }}>→</span>{target}
                </button>
              );
            }
            return (
              <span key={ing} style={pillStyle(state)}>
                {displayName}
                {target && (<><span aria-hidden style={{ margin: '0 5px', opacity: 0.7 }}>→</span>{target}</>)}
              </span>
            );
          }
          return (
            <button
              key={ing}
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