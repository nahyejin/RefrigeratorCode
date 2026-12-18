import * as React from 'react';
import { isFridgePrefetching, onFridgePrefetchChange } from '../utils/recipePrefetch';
import { useNavigate } from 'react-router-dom';
import myfridgeBlack from '../assets/navigator_myfridge_black.png';
import myfridgeWhite from '../assets/navigator_myfridge_white.png';
import recipeWhite from '../assets/navigator_myfridgerecipe_white.png';
import recipeBlack from '../assets/navigator_myfridgerecipe_black.png';
import popularityWhite from '../assets/navigator_popularity_white.png';
import popularityBlack from '../assets/navigator_popularity_black.png';
import mypageWhite from '../assets/navigator_mypage_white.png';
import mypageBlack from '../assets/navigator_mypage_black.png';

// 요리 캘린더는 PNG 아이콘 세트가 없어 인라인 SVG로 그린다.
// 다른 탭 PNG(navigator_popularity_black/white.png 등)를 직접 열어서 비교해
// 보니, 두 상태의 차이는 오직 "같은 모양을 얇은 검정 선으로 그리느냐(비활성)
// vs 그 모양을 통째로 검정으로 채우느냐(활성)" 뿐이었다 — 흰색 파냄이나
// 다른 색 포인트가 전혀 없었다. 이전 버전은 채운 상태에 흰색 헤더 띠를
// "파내" 그려서 이모지처럼 알록달록해 보인다는 지적을 받았다. 같은 도형
// (몸통 사각형 + 위쪽 손잡이 2개)을 비활성은 얇은 선(strokeWidth 1 —
// 1.3도 다른 탭보다 두껍다는 피드백을 받아 더 낮춤)으로, 활성은 그 도형
// 그대로 단색 채움으로만 그린다.
// 다른 화면(요리 캘린더 로그인 안내 등)에서도 같은 달력 모양을 써야 할 때
// 이모지(📅) 대신 이 도형을 재사용한다 — 이모지는 폰트/OS마다 그림체가
// 달라 앱의 다른 검정 선 아이콘들과 톤이 안 맞고 "이모지 느낌"이 난다는
// 지적을 받았다.
export const CALENDAR_ICON_PATHS = (
  <>
    <rect x="3.5" y="5" width="17" height="15" rx="2.2" />
    <rect x="7.2" y="3" width="1.8" height="3.6" rx="0.9" />
    <rect x="15" y="3" width="1.8" height="3.6" rx="0.9" />
  </>
);

const CalendarNavIcon: React.FC<{ active: boolean }> = ({ active }) =>
  active ? (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="#1A1A1E" aria-hidden>
      {CALENDAR_ICON_PATHS}
    </svg>
  ) : (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1A1A1E" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {CALENDAR_ICON_PATHS}
    </svg>
  );

// 쿡 AI 탭 아이콘(포크·나이프). 다른 탭과 같은 규칙: 비활성은 얇은 선, 활성은 **같은 모양의 속을 채운다**
// (굵은 테두리로 바꾸면 다른 탭보다 진해 보인다는 지적을 받았다, 2026-12-18).
const COOK_AI_FORK = 'M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2';
const COOK_AI_KNIFE = 'M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7';
const CookAINavIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg
    width="22" height="22" viewBox="0 0 24 24"
    fill={active ? '#1A1A1E' : 'none'} stroke="#1A1A1E" strokeWidth={active ? 1.6 : 1.1}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden
  >
    <path d={COOK_AI_FORK} />
    <path d="M7 2v20" />
    <path d={COOK_AI_KNIFE} />
  </svg>
);

/**
 * 냉장고요리를 **지금 미리 받고 있는지**.
 *
 * 그 화면 첫 요청은 실측 2.5~7초다. 앱을 열면 다른 화면을 보는 동안 미리
 * 받아 두는데, 돌고 있는지 알 방법이 없어서 탭을 누르고 나서야 기다리게 된다.
 * 준비되면 사라지는 점 하나로 알린다 — 토스트처럼 화면을 가리지 않는다.
 */
function useFridgePrefetching(): boolean {
  const [busy, setBusy] = React.useState(isFridgePrefetching);
  React.useEffect(() => onFridgePrefetchChange(setBusy), []);
  return busy;
}

// 네비게이션 데이터
const NAVIGATION_ITEMS = [
  {
    key: 'myfridge',
    label: '내냉장고',
    icon: myfridgeBlack,
    iconInactive: myfridgeWhite,
    path: '/my-fridge'
  },
  {
    // 쿡 AI — 말로 시키는 탭(2026-12-18). 이름이 AI 라 아이콘에 AI 배지는 따로 안 단다. 냉장고요리 **앞**(사용자 요청 — 앱의 중심이 되는 탭).
    key: 'cook-ai',
    label: '쿡 AI',
    renderIcon: (active: boolean) => <CookAINavIcon active={active} />,
    path: '/cook-ai'
  },
  {
    key: 'recipe',
    label: '냉장고요리',
    icon: recipeBlack,
    iconInactive: recipeWhite,
    path: '/recipe-list'
  },
  {
    key: 'popularity',
    label: '요즘인기',
    icon: popularityBlack,
    iconInactive: popularityWhite,
    path: '/popular'
  },
  {
    key: 'cooking-calendar',
    label: '마이캘린더',
    renderIcon: (active: boolean) => <CalendarNavIcon active={active} />,
    path: '/cooking-calendar'
  },
  {
    key: 'mypage',
    label: '마이페이지',
    icon: mypageBlack,
    iconInactive: mypageWhite,
    path: '/my-page'
  },
] as const;

interface BottomNavBarProps {
  activeTab: string;
}

/**
 * 하단 네비게이션.
 *
 * 정리 전 상태:
 *  - 실제로 쓰이지 않는 `STYLES` 상수 객체와 `CONSTANTS`(rem 단위 오해: NAV_HEIGHT 16rem)가
 *    남아 있어 값을 고치려 할 때 어디를 봐야 하는지 알 수 없었음
 *  - 상단 구분선을 nav 에 붙이지 않고 별도 `<div>` 를 절대배치해 그렸는데,
 *    그 div 만 z-index 30 이라 다른 요소에 가려질 수 있었음
 *  - iPhone 홈 인디케이터 영역(safe-area) 대응이 없어 하단이 가려졌음
 */
const BottomNavBar: React.FC<BottomNavBarProps> = ({ activeTab }) => {
  const navigate = useNavigate();
  const fridgeBusy = useFridgePrefetching();

  // 글자 크기를 키운 폰(안드로이드 설정 · 어르신용)에서는 `마이캘린더` 같은 라벨이
  // 탭 폭보다 넓어져 글자 중간에서 줄이 바뀌었다(`마이캘린/더`, 2026-10-09 확인).
  // 줄바꿈을 막고(nowrap), 탭 폭보다 넓으면 **가장 넓은 라벨에 맞춰 다 같이** 줄인다
  // (라벨마다 크기가 달라 보이지 않게). 평소엔 1 이라 그대로다.
  const navRef = React.useRef<HTMLElement>(null);
  const [labelScale, setLabelScale] = React.useState(1);
  React.useLayoutEffect(() => {
    const measure = () => {
      const nav = navRef.current;
      if (!nav) return;
      let ratio = 1;
      nav.querySelectorAll<HTMLElement>('[data-nav-label]').forEach((el) => {
        const slot = el.parentElement?.clientWidth ?? 0;
        if (slot > 0 && el.offsetWidth > slot - 4) ratio = Math.min(ratio, (slot - 4) / el.offsetWidth);
      });
      setLabelScale(Math.max(0.6, ratio));
    };
    measure();
    window.addEventListener('resize', measure);
    const fonts = (document as any).fonts;
    fonts?.ready?.then(measure);
    return () => window.removeEventListener('resize', measure);
  });

  return (
    <>
    {/* 스크롤 끝 여백. 네비는 fixed 라 페이지 흐름에 자리를 차지하지 않고,
        각 화면이 둔 하단 여백(pb-20~24)은 네비 높이만큼뿐이었다. 그 위에
        오른쪽 아래 AI 챗 FAB(bottom 80 + 56px)가 떠 있어 **맨 밑까지 내려도
        마지막 콘텐츠가 FAB에 가렸다**(실사용 지적, 2026-09-15). 네비는 모든 탭
        화면 맨 끝에 놓이므로, 여기서 한 번에 FAB 높이만큼 흐름 속 여백을 더한다. */}
    <div aria-hidden style={{ height: 64, flexShrink: 0 }} />
    <nav
      ref={navRef}
      data-bottom-nav
      style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        // `height` 가 아니라 `minHeight` 다. 안드로이드 "글자 크기" 를 키우면
        // 아래 라벨(fontSize 12)의 실제 글자가 커져서, 고정 높이면 탭 밖으로
        // 넘치거나 위 구분선과 겹친다. 평소에는 콘텐츠가 64px 안에 넉넉히
        // 들어가므로 지금과 똑같아 보이고, 글자가 커질 때만 자연스럽게 늘어난다.
        minHeight: 64,
        paddingBottom: 'env(safe-area-inset-bottom)',
        boxSizing: 'content-box',
        background: 'var(--surface)',
        borderTop: '1px solid var(--line-200)',
        display: 'flex',
        alignItems: 'stretch',
        zIndex: 'var(--z-nav)',
      }}
    >
      {NAVIGATION_ITEMS.map((nav) => {
        const isActive = activeTab === nav.key;
        return (
          <button
            key={nav.key}
            data-guide-target={nav.key === 'cook-ai' ? 'cook-ai-tab' : undefined}
            onClick={() => navigate(nav.path)}
            onMouseDown={(e) => e.preventDefault()}
            aria-current={isActive ? 'page' : undefined}
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              padding: 0,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            {/* 아이콘 오른쪽 위에 준비 중 점. `냉장고요리` 에만 붙는다. */}
            {/* 쿡 AI 만 다른 탭과 다르게: 노란 알약 위에 아이콘 + 오른쪽 위 반짝임(2026-12-19 사용자: 「다른 애들이랑 좀 달랐으면」).
                선택 안 돼도 연한 노랑이라 앱의 중심 탭으로 보인다. */}
            <span
              style={nav.key === 'cook-ai'
                ? {
                  position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 0,
                  width: 48, height: 30, borderRadius: 15, background: isActive ? '#FFD600' : '#FFF0A3',
                  transition: 'background 0.15s',
                }
                : { position: 'relative', display: 'block', lineHeight: 0 }}
            >
              {nav.key === 'cook-ai' && (
                <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden style={{ position: 'absolute', top: 1, right: 5 }} fill="#1A1A1E">
                  <path d="M12 1.5c.6 5.6 4.9 9.9 10.5 10.5-5.6.6-9.9 4.9-10.5 10.5C11.4 16.9 7.1 12.6 1.5 12 7.1 11.4 11.4 7.1 12 1.5Z" />
                </svg>
              )}
              {'renderIcon' in nav ? (
                nav.renderIcon(isActive)
              ) : (
                <img
                  src={isActive ? nav.icon : nav.iconInactive}
                  alt=""
                  aria-hidden
                  style={{ height: 22, width: 'auto', display: 'block' }}
                />
              )}
              {nav.key === 'recipe' && fridgeBusy && (
                <span
                  className="cm-nav-dot"
                  aria-label="레시피를 준비하는 중"
                  title="레시피를 준비하는 중이에요"
                  style={{
                    position: 'absolute',
                    top: -2,
                    right: -5,
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: 'var(--brand-500, #F5C518)',
                    animation: 'cm-nav-dot 1.2s ease-in-out infinite',
                  }}
                />
              )}
            </span>
            <span
              data-nav-label
              style={{
                fontSize: 12,
                whiteSpace: 'nowrap',
                transform: labelScale < 1 ? `scale(${labelScale})` : undefined,
                transformOrigin: 'center top',
                fontWeight: isActive || nav.key === 'cook-ai' ? 700 : 500,
                color: isActive || nav.key === 'cook-ai' ? 'var(--ink-900)' : 'var(--ink-400)',
                letterSpacing: '-0.2px',
                lineHeight: 1,
              }}
            >
              {nav.label}
            </span>
          </button>
        );
      })}
    </nav>
    </>
  );
};

export default BottomNavBar;
