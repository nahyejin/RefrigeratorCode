import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { installTrackingFlush, trackScreen } from '../utils/track';
import { Suspense, lazy, useEffect, useState } from 'react';
import SplashScreen from '../components/SplashScreen';
import ScrollToTop from '../components/ScrollToTop';
import TopNavBar from '../components/TopNavBar';
import ErrorBoundary from '../components/ErrorBoundary';
import ExpiryPushPrompt from '../components/ExpiryPushPrompt';
import NativePushBridge from '../components/NativePushBridge';
import NotifHost from '../components/NotifHost';
import NativeAuthBridge from '../components/NativeAuthBridge';
import NativeShortcutBridge from '../components/NativeShortcutBridge';
import RecipeChatWidget from '../components/RecipeChatWidget';
import PlanUpgradeToast from '../components/PlanUpgradeToast';
import CreditGrantToast from '../components/CreditGrantToast';
import { prefetchFridgeRecipes, prefetchPopular } from '../utils/recipePrefetch';
import CookModeHost from '../components/CookModeHost';
import RecipeShareHost from '../components/RecipeShareHost';
import RecipeShareOpener from '../components/RecipeShareOpener';
import { UsedUpHost } from '../components/UsedUpSheet';
import LoginGateHost from '../components/LoginGateHost';
import ShareRequestPopup from '../components/ShareRequestPopup';
import FamilyActionNotice from '../components/FamilyActionNotice';
import { AuthProvider } from '../context/AuthContext';
import LegalPage from '../pages/LegalPage';
import AccountDeletion from '../pages/AccountDeletion';
import Login from '../pages/Login';
import Signup from '../pages/Signup';
import FindEmail from '../pages/FindEmail';
import ResetPassword from '../pages/ResetPassword';
import IngredientInput from '../pages/IngredientInput';
import RecipeList from '../pages/RecipeList';
import MyPage from '../pages/MyPage';
import IngredientDetail from '../pages/IngredientDetail';
import RecentRecipesPage from '../pages/RecentRecipesPage';
import AuthSuccess from '../pages/AuthSuccess';
import JoinHousehold from '../pages/JoinHousehold';
import CookingCalendar from '../pages/CookingCalendar';
import { evaluateVisitForUsageGuide } from '../utils/onboardingPrompts';
import { startReviewAsk } from '../utils/appReview';

// =====================
// 라우트 상수
// =====================

const ROUTES = {
  HOME: '/',
  LOGIN: '/login',
  SIGNUP: '/signup',
  FIND_EMAIL: '/find-email',
  RESET_PASSWORD: '/reset-password',
  MY_FRIDGE: '/my-fridge',
  INGREDIENT_INPUT: '/ingredient-input',
  RECIPE_LIST: '/recipe-list',
  RECIPE_DETAIL: '/recipe-detail/:id',
  POPULAR: '/popular',
  MY_PAGE: '/my-page',
  INGREDIENT_DETAIL: '/ingredient/:name',
  MY_RECORDED: '/mypage/recorded',
  MY_COMPLETED: '/mypage/completed',
  MY_FAVORITE: '/mypage/favorite',
  MY_RECENT: '/mypage/recent',
  JOIN_HOUSEHOLD: '/join-household',
  COOKING_CALENDAR: '/cooking-calendar',
} as const;

// =====================
// 지연 로딩 컴포넌트
// =====================

const Popular = lazy(() => import('../pages/Popular'));
const CookAI = lazy(() => import('../pages/CookAI'));
const MyFridge = lazy(() => import('../pages/MyFridge'));
const RecipeDetail = lazy(() => import('../pages/RecipeDetail'));
const WeeklyPlan = lazy(() => import('../pages/WeeklyPlan'));
// 어드민은 반드시 lazy 로 둔다 — 일반 사용자 번들에 관리자 화면 코드가 실리면
// 용량도 늘고 내부 구조가 그대로 노출된다. (권한 검사는 서버가 따로 한다)
const Admin = lazy(() => import('../pages/Admin'));

// =====================
// 라우터 컴포넌트
// =====================

/**
 * 애플리케이션의 메인 라우터
 * 지연 로딩을 통해 성능을 최적화하고, 스플래시 스크린을 제공합니다.
 */
// GNB를 표시할 경로 목록 (로그인 페이지 등은 제외)
const SHOW_NAVBAR_PATHS = ['/', '/recipe-list', '/my-fridge', '/popular', '/my-page', '/ingredient', '/mypage', '/recipe-detail', '/cook-ai'];

function AppContent() {
  const location = useLocation();
  const showNavBar = SHOW_NAVBAR_PATHS.some(path => location.pathname.startsWith(path));
  useState(() => evaluateVisitForUsageGuide());
  // 요리를 완료했거나 두 개째 저장했을 때 스토어 평가를 한 번 부탁한다(앱에서만, 기기당 한 번).
  useEffect(() => startReviewAsk(), []);
  
  return (
    <>
      {/* GNB는 항상 표시 (로그인 페이지 제외) */}
      {showNavBar && <TopNavBar />}
      {/* 라우트 지연 로딩 시 GNB 아래에만 스피너 표시 */}
      <Suspense
        fallback={
          <div
            style={{
              position: 'fixed',
              top: showNavBar ? '56px' : '0',
              left: 0,
              right: 0,
              width: '100%',
              padding: '12px',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'flex-start',
              zIndex: 'var(--z-nav)',
              backgroundColor: 'transparent',
              minHeight: showNavBar ? 'calc(100vh - 56px)' : '100vh'
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                paddingTop: '20px'
              }}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 44 44"
                xmlns="http://www.w3.org/2000/svg"
                aria-label="로딩 중"
              >
                <g fill="none" fillRule="evenodd" strokeWidth="4">
                  <circle cx="22" cy="22" r="20" stroke="#E6E6EA" />
                  <path d="M42 22c0-11.046-8.954-20-20-20" stroke="#9A9AA2">
                    <animateTransform
                      attributeName="transform"
                      type="rotate"
                      from="0 22 22"
                      to="360 22 22"
                      dur="0.8s"
                      repeatCount="indefinite"
                    />
                  </path>
                </g>
              </svg>
            </div>
          </div>
        }
      >
        <Routes>
          {/* 홈 페이지 - MyFridge로 랜딩 */}
          <Route 
            path={ROUTES.HOME} 
            element={
              <ErrorBoundary>
                <MyFridge />
              </ErrorBoundary>
            } 
          />
          
          {/* 로그인 페이지 */}
          <Route 
            path={ROUTES.LOGIN} 
            element={<Login />} 
          />
          
          {/* 회원가입 페이지 */}
          <Route 
            path={ROUTES.SIGNUP} 
            element={<Signup />} 
          />
          
          {/* 이메일 찾기 페이지 */}
          <Route 
            path={ROUTES.FIND_EMAIL} 
            element={<FindEmail />} 
          />
          
          {/* 비밀번호 찾기 페이지 */}
          <Route 
            path={ROUTES.RESET_PASSWORD} 
            element={<ResetPassword />} 
          />
          
          {/* 소셜 로그인 콜백 */}
          <Route 
            path="/auth/callback/:provider" 
            element={<AuthSuccess />} 
          />
          
          {/* 소셜 로그인 성공 */}
          <Route
            path="/auth/success"
            element={<AuthSuccess />}
          />

          {/* 가족 그룹 초대 링크로 진입 */}
          <Route
            path={ROUTES.JOIN_HOUSEHOLD}
            element={<JoinHousehold />}
          />

          {/* 요리 캘린더 */}
          <Route
            path={ROUTES.COOKING_CALENDAR}
            element={<CookingCalendar />}
          />

          {/* 내 냉장고 페이지 */}
          <Route 
            path={ROUTES.MY_FRIDGE} 
            element={
              <ErrorBoundary>
                <MyFridge />
              </ErrorBoundary>
            } 
          />
          
          {/* 재료 입력 페이지 */}
          <Route 
            path={ROUTES.INGREDIENT_INPUT} 
            element={<IngredientInput />} 
          />
          
          {/* 레시피 목록 페이지 */}
          <Route 
            path={ROUTES.RECIPE_LIST} 
            element={<RecipeList />} 
          />
          
          {/* 레시피 상세 페이지 */}
          <Route 
            path={ROUTES.RECIPE_DETAIL} 
            element={<RecipeDetail />} 
          />
          
          {/* 개인정보처리방침 · 이용약관.
              앱 안에 둔다 — 구글 로그인 동의 화면이 이 주소를 요구하고,
              바깥(블로그 등)에 두면 무엇을 모으는지 바뀌었을 때 한쪽만 고쳐진다. */}
          <Route path="/privacy" element={<LegalPage />} />
          <Route path="/terms" element={<LegalPage />} />
          {/* 계정·데이터 삭제 안내 — Google Play 데이터 보안의 「계정 삭제 URL」 */}
          <Route path="/account-deletion" element={<AccountDeletion />} />

          {/* 이번 주 식단 + 장보기 목록.
              장보기 목록은 식단에서 나오므로 한 화면에 둔다 — 나누면 사용자가
              같은 걸 두 번 정하게 된다. */}
          <Route
            path="/plan"
            element={<WeeklyPlan />}
          />

          {/* 쿡 AI 탭 — 대화 화면은 전역 RecipeChatWidget 이 그린다(이 경로일 때만 보임) */}
          <Route path="/cook-ai" element={<CookAI />} />

          {/* 인기 레시피 페이지 */}
          <Route 
            path={ROUTES.POPULAR} 
            element={<Popular />} 
          />
          
          {/* 마이페이지 */}
          <Route 
            path={ROUTES.MY_PAGE} 
            element={<MyPage />} 
          />
          
          {/* 재료 상세 페이지 */}
          <Route 
            path={ROUTES.INGREDIENT_DETAIL} 
            element={<IngredientDetail />} 
          />
          
          {/* 내가 기록한 레시피 */}
          <Route 
            path={ROUTES.MY_RECORDED} 
            element={<IngredientDetail customTitle="내가 기록한 레시피" />} 
          />
          
          {/* 내가 완료한 레시피 */}
          <Route 
            path={ROUTES.MY_COMPLETED} 
            element={<IngredientDetail customTitle="내가 완료한 레시피" />} 
          />

          {/* 내가 즐겨찾는 레시피 */}
          <Route 
            path={ROUTES.MY_FAVORITE} 
            element={<IngredientDetail customTitle="내가 즐겨찾는 레시피" />} 
          />

          {/* 최근 본 레시피(최근 2개월, 이 기기) */}
          <Route path={ROUTES.MY_RECENT} element={<RecentRecipesPage />} />

          {/* 어드민. 서버가 /api/admin/* 마다 is_admin 을 확인하므로 경로를
              아는 것만으로는 아무것도 볼 수 없다. */}
          <Route path="/admin" element={<Admin />} />
        </Routes>
      </Suspense>
      <ExpiryPushPrompt />
      {/* 네이티브 앱 푸시 배선(알림 채널·알림 탭 → 화면 이동·토큰 갱신). 웹에선 아무것도 안 함. */}
      <NativePushBridge />
      {/* 「알림 받기」 — 휴대폰 예약 알림(소비기한·계획·즐겨찾기·저녁 추천)과 계획·즐겨찾기·재료 넣기 뒤 한 줄 권유. 웹에선 아무것도 안 함. */}
      <NotifHost />
      {/* 네이티브 앱 소셜 로그인 복귀(시스템 브라우저 → com.cookmatch.app://auth). 웹에선 아무것도 안 함. */}
      <NativeAuthBridge />
      <NativeShortcutBridge />
      <RecipeChatWidget />
      {/* 유료로 바뀐 것을 한 번 알린다. 어디에 있든 보여야 하므로 전역에 둔다. */}
      <PlanUpgradeToast />
      <CreditGrantToast />
      {/* 요리 모드 시트는 앱에 **하나만** 둔다. 카드가 흩어져 있는 화면마다
          시트를 하나씩 두면 같은 코드를 여섯 군데에 적게 된다. */}
      <CookModeHost />
      <RecipeShareHost />
      <RecipeShareOpener />
      {/* 레시피를 완료하면(어느 화면이든) 「냉장고에서 다 쓴 재료」를 묻는다. 시트보다 뒤에 둬야 위에 뜬다. */}
      <UsedUpHost />
      {/* 비회원 로그인 확인창(한도·AI 체험 소진·두 번째 방문). 어느 화면에서든 openLoginGate() 로 띄운다. */}
      <LoginGateHost />
      <ShareRequestPopup />
      <FamilyActionNotice />
    </>
  );
}

/**
 * 화면 진입을 기록한다.
 *
 * 경로가 바뀔 때마다 한 줄 남긴다. 이것만 있으면 "어디를 보고 어디서 나갔나"
 * (그 방문의 마지막 화면)와 "얼마나 머물렀나"(진입 시각의 간격)가 나온다.
 * 그래서 체류 시간을 따로 재지 않는다.
 */
function ScreenTracker() {
  const location = useLocation();

  // React 를 기본 임포트하지 않는 파일이라 `React.useEffect` 는 런타임에 없다.
  // (타입체크는 UMD 전역 덕분에 통과해서 조용히 넘어간다 — 실제로 그렇게 놓쳤다)
  useEffect(() => {
    installTrackingFlush();
  }, []);

  /**
   * 냉장고 요리 첫 화면을 **미리 받아 둔다.**
   *
   * 그 요청 하나가 실측 2.4~2.7초다(서버에서 레시피 44,707행의 매칭률을 세고
   * 정렬한다). 사용자가 탭을 누른 뒤에 시작하면 그 2.5초를 그대로 기다린다.
   * 냉장고 재료는 이미 기기에 있으니, 앱을 여는 순간 걸어 두면 다른 화면을
   * 보는 동안 끝난다.
   *
   * 화면을 덮었다 돌아왔을 때도 다시 본다 — 그 사이 냉장고를 고쳤을 수 있고,
   * 받아 둔 것이 오래됐을 수도 있다(모듈이 알아서 판단한다).
   */
  useEffect(() => {
    // 요즘인기가 먼저다 — 조건이 없어 가볍고, 무거운 냉장고 요청과 동시에
    // 나가면 서로 느려진다.
    prefetchPopular();
    prefetchFridgeRecipes();
    const wake = () => {
      if (document.hidden) return;
      prefetchPopular();
      prefetchFridgeRecipes();
    };
    document.addEventListener('visibilitychange', wake);
    return () => document.removeEventListener('visibilitychange', wake);
  }, []);

  useEffect(() => {
    trackScreen(location.pathname);
  }, [location.pathname]);

  return null;
}

function AppRouter() {
  return (
    <AuthProvider>
      <Router>
        <ScrollToTop />
        <ScreenTracker />
        <AppContent />
      </Router>
    </AuthProvider>
  );
}

export default AppRouter; 