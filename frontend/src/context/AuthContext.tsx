import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { syncRecipeLists, resetRecipeSync } from '../utils/recipeSync';
import { clearCalendarWidgetSnapshot } from '../utils/widgetSnapshot';

interface User {
  id: string;
  email: string;
  nickname: string;
  phone?: string;
  provider?: string; // 'google', 'kakao', 'naver' 또는 undefined (일반 로그인)
}

interface AuthContextType {
  user: User | null;
  isLoggedIn: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  register: (email: string, password: string, nickname: string) => Promise<void>;
  loginWithToken: (token: string, rememberMe?: boolean) => Promise<void>;
  updateUser: (userData: Partial<User>) => void;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const decodeUserFromToken = (token: string): User | null => {
    try {
      const parts = token.split('.');
      if (parts.length < 2) return null;

      const base64Url = parts[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const jsonPayload = decodeURIComponent(
        atob(padded)
          .split('')
          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
      const payload = JSON.parse(jsonPayload);

      if (!payload?.user_id) return null;
      return {
        id: String(payload.user_id),
        email: payload.email || '',
        nickname: payload.nickname || '',
        provider: payload.provider,
      };
    } catch (e) {
      console.warn('[Auth] 토큰 디코딩 실패:', e);
      return null;
    }
  };

  // 초기 로드 시 토큰 확인
  useEffect(() => {
    try {
      // localStorage 우선, 없으면 sessionStorage fallback
      let token = localStorage.getItem('auth_token');
      let savedUser = localStorage.getItem('user');
      let source: 'local' | 'session' = 'local';

      if (!token) {
        token = sessionStorage.getItem('auth_token');
        savedUser = sessionStorage.getItem('user');
        source = 'session';
      }

      if (!token) {
        setLoading(false);
        return;
      }

      let restoredUser: User | null = null;

      if (savedUser) {
        try {
          restoredUser = JSON.parse(savedUser);
        } catch (e) {
          console.warn('[Auth] 저장된 user 파싱 실패, 토큰으로 재복원 시도:', e);
        }
      }

      if (!restoredUser) {
        restoredUser = decodeUserFromToken(token);
      }

      if (restoredUser) {
        // 앱을 다시 열었을 때도 계정 전환을 확인한다 (다른 계정으로 로그인한 뒤
        // 앱을 껐다 켠 경우 등). 같은 계정이면 아무것도 지우지 않는다.
        clearDataOfOtherAccount(restoredUser.id);
        setUser(restoredUser);
        // 앱 재실행 후에도 유지되도록 항상 localStorage에 정규화 저장
        localStorage.setItem('auth_token', token);
        localStorage.setItem('user', JSON.stringify(restoredUser));
        if (source === 'session') {
          sessionStorage.removeItem('auth_token');
          sessionStorage.removeItem('user');
        }

        // 여기까지는 토큰의 payload 를 그냥 base64 로 푼 것뿐이라,
        // **서버가 거부하는 토큰이어도 로그인한 것처럼 보인다.**
        // (서명 키가 바뀌었거나 토큰이 만료된 경우가 그렇다)
        // 그래서 화면에는 멀쩡히 로그인돼 있는데 닉네임 변경 같은 동작에서만
        // "유효하지 않은 토큰입니다" 가 떴다.
        // 앱을 열 때 서버에 한 번 물어보고, 죽은 세션이면 조용히 정리한다.
        const apiUrl =
          (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
          'https://refrigeratorcode-production.up.railway.app';
        fetch(`${apiUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
          .then(async (res) => {
            if (res.status === 401) {
              console.warn('[Auth] 서버가 토큰을 거부함 → 로그인 상태 해제');
              localStorage.removeItem('auth_token');
              localStorage.removeItem('user');
              sessionStorage.removeItem('auth_token');
              sessionStorage.removeItem('user');
              setUser(null);
              return;
            }
            if (!res.ok) return; // 서버 장애 등은 로그아웃 사유가 아니다
            const data = await res.json();
            // 중복 계정을 합치면서 이 토큰의 계정이 닫혔으면 서버가 살아 있는 쪽
            // 토큰을 함께 준다. 저장해 둬야 다음 요청부터 제 계정으로 나간다.
            // (저장을 안 하면 앱을 열 때마다 넘겨받기만 하고 그 사이 요청들은
            //  전부 닫힌 계정으로 나가 "권한이 없습니다" 가 뜬다)
            // 발급된 지 하루 지난 토큰이면 서버가 새 30일 토큰도 준다(`renewed`) — 쓰는 동안엔 로그아웃되지 않게.
            if (data?.token) {
              const where = localStorage.getItem('auth_token') ? localStorage : sessionStorage;
              where.setItem('auth_token', data.token);
              console.info(data.merged
                ? '[Auth] 합쳐진 계정 → 살아 있는 계정으로 세션을 넘겼습니다'
                : '[Auth] 로그인 유효기간을 이어 받았습니다');
            }
            // 「최근 로그인」 배지용 — 이 기능 전에 로그인해 둔 사람도 다음 로그인 화면에서 배지가 보이게
            // 앱을 열 때마다 서버가 아는 로그인 방법을 적어 둔다(로그아웃해도 이 값은 지우지 않는다).
            // 단, **기록이 없을 때만** — 서버 값은 계정을 처음 만든 방법이라, 합친 계정이면 실제로 로그인한
            // 방법(로그인할 때 적은 값)과 다를 수 있다.
            if (data?.user?.provider) {
              try {
                if (!localStorage.getItem('cookmatch_last_login_method')) {
                  localStorage.setItem('cookmatch_last_login_method', data.user.provider);
                }
              } catch { /* 무시 */ }
            }
            if (data?.user) {
              // 서버 쪽 정보가 최신이므로 화면 표시도 맞춘다
              const fresh: User = {
                id: String(data.user.id),
                email: data.user.email || '',
                nickname: data.user.nickname || '',
                provider: data.user.provider,
              };
              setUser(fresh);
              localStorage.setItem('user', JSON.stringify(fresh));
            }
          })
          .catch(() => {
            // 네트워크가 끊긴 상태에서 로그아웃시키면 오히려 불편하다 → 그대로 둔다
          });
      } else {
        // 복원 불가능한 손상 데이터 정리
        localStorage.removeItem('auth_token');
        localStorage.removeItem('user');
        sessionStorage.removeItem('auth_token');
        sessionStorage.removeItem('user');
      }
    } catch (e) {
      console.error('[Auth] 초기 로그인 복원 실패:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  const login = async (email: string, password: string) => {
    try {
      // TODO: 실제 API 호출
      // const response = await api.post('/api/auth/login', { email, password });
      // const { token, user } = response.data;
      
      // 임시 구현
      const mockUser: User = {
        id: '1',
        email,
        nickname: email.split('@')[0],
      };
      
      localStorage.setItem('auth_token', 'mock_token');
      localStorage.setItem('user', JSON.stringify(mockUser));
      setUser(mockUser);
      
      // 마이그레이션 실행
      await migrateLocalDataToServer(mockUser.id);
    } catch (error) {
      console.error('Login failed:', error);
      throw error;
    }
  };

  const register = async (email: string, password: string, nickname: string) => {
    try {
      // TODO: 실제 API 호출
      // const response = await api.post('/api/auth/register', { email, password, nickname });
      // const { token, user } = response.data;
      
      // 임시 구현
      const mockUser: User = {
        id: '1',
        email,
        nickname,
      };
      
      localStorage.setItem('auth_token', 'mock_token');
      localStorage.setItem('user', JSON.stringify(mockUser));
      setUser(mockUser);
      
      // 마이그레이션 실행
      await migrateLocalDataToServer(mockUser.id);
    } catch (error) {
      console.error('Registration failed:', error);
      throw error;
    }
  };

  /**
   * 계정이 바뀌면 이전 계정의 로컬 데이터를 지운다.
   *
   * 왜 필요한가: 냉장고 재료는 `myfridge_ingredients` 한 칸에만 저장되고 계정별로
   * 나뉘어 있지 않다. 그런데 지우는 건 로그아웃할 때뿐이라, 비회원으로 쓰다가
   * 가입하거나 다른 계정으로 들어오면 **이전 재료가 그대로 남는다.**
   *
   * 그러면 내 냉장고 페이지는 DB(비어 있음)를 보여주는데 냉장고 요리·요즘 인기·
   * 챗봇은 localStorage 를 읽어서, 재료가 없는데도 매칭률이 100%/65% 처럼 뜬다.
   * 실제로 그렇게 보고됐다.
   */
  const clearDataOfOtherAccount = (userId?: string | number | null) => {
    const KEY = 'last_active_user_id';
    const current = userId ? String(userId) : 'guest';
    try {
      const prev = localStorage.getItem(KEY);
      if (prev === current) return;
      // **비회원 → 계정은 지우지 않고 넘겨준다**(2026-10-17). 예전엔 비회원('guest' 또는 기록 없음)도
      // "다른 사람" 으로 보고 지워서, 비회원 때 꾸민 냉장고·즐겨찾기·식단이 가입·로그인하는 순간 사라졌다.
      // 로그아웃은 기기 데이터를 비우고 'guest' 를 남기므로, 'guest' 상태의 기기 데이터는 지금 이 기기를
      // 쓰는 사람이 만든 것이다 — 로그인하는 그 사람에게 넘기는 게 맞다. 실제 다른 계정끼리 바뀔 때만 지운다.
      // (넘겨받은 냉장고를 계정에 올리는 일은 MyFridge loadData 가 한다.)
      if ((prev === null || prev === 'guest') && userId) {
        localStorage.setItem(KEY, current);
        return;
      }

      localStorage.removeItem('myfridge_ingredients');
      localStorage.removeItem('myfridge_synced_user'); // 이 목록이 어느 계정 것인지 표시(`MyFridge`)
      localStorage.removeItem('cookmatch_calendar_cache');
      localStorage.removeItem('my_recorded_recipes');
      localStorage.removeItem('my_completed_recipes');
      localStorage.removeItem('my_favorite_recipes');
      localStorage.removeItem('cookmatch_recent_recipes');   // 최근 본 레시피도 같은 기기 기록 — 다른 계정에 안 넘긴다
      // 장보기 메모(마이캘린더 하단)도 계정별로 나뉘지 않은 채 기기 한 칸에만
      // 저장된다 — 같은 기기에서 다른 계정으로 들어오면 앞 계정이 보던 메모가
      // 그대로 남아 "계획도 없는데 왜 뜨냐"는 문제가 생긴다(실사용 지적,
      // 2026-09-18, 가족 계정끼리 기기를 공유하다 발견됨). 위 재료 목록들과
      // 같은 이유로 같이 지운다.
      localStorage.removeItem('cooking_calendar_shopping_memos');
      // 요리 계획(`utils/mealPlan.ts`의 `cookmatch_meal_plan`)도 같은 문제가
      // 있다 — 비회원일 때는 기기 자체가 그 사람의 저장소라 이 방식이 맞지만,
      // 그 뒤 다른 계정으로 로그인하면(또는 다른 계정에서 다른 계정으로
      // 넘어가면) 앞사람이 짠 계획이 그대로 남는다. 서버에 이미 올라간
      // 계획은 화면에서 서버 값이 우선(`plans` 계산에서 `onServer`인 것은
      // 로컬을 무시)이라 덜 드러났을 뿐, 동기화 전 로컬 전용 계획은 새는
      // 경로가 있었다(2026-09-18, 같이 처리해 달라는 요청).
      localStorage.removeItem('cookmatch_meal_plan');
      // 홈 화면 달력 위젯 요약본(식구 기록·레시피 제목)도 앞 계정 것이라 지운다(2026-09-23).
      void clearCalendarWidgetSnapshot();
      // AI 식단 추천 결과도 같은 문제였다 — 다른 계정으로 들어오면 앞사람의 질문과 식단이 그대로 보였다(2026-09-20).
      // 2026-11-06 부터는 대화 화면이 없고 「마지막으로 AI 가 짠 식단」(`cookmatch_last_ai_plan`) 하나만 남는다.
      // 아래 `cookmatch_ai_chat*` 은 예전 대화 화면이 남긴 것이라 지우기만 한다.
      localStorage.removeItem('cookmatch_last_ai_plan');
      localStorage.removeItem('cookmatch_ai_chat');
      localStorage.removeItem('cookmatch_ai_chat_past');
      localStorage.removeItem('cookmatch_ai_chat_synced_at');
      // 목록 화면이 들고 있는 계산 결과(매칭률 포함) 캐시도 같이 버린다.
      sessionStorage.removeItem('recipe_list_state');
      sessionStorage.removeItem('recipe_list_ingredients_hash');
      localStorage.setItem(KEY, current);
    } catch {
      // localStorage 를 못 쓰는 환경이면 넘어간다.
      return;
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('localStorageChange', {
        detail: { key: 'myfridge_ingredients' }
      }));
    }
  };

  /**
   * 로그인한 사람이 정해지면 **즐겨찾기·완료·기록을 서버와 맞춘다.**
   *
   * 이게 없으면 기기와 서버가 따로 논다 — 냉장고 요리는 기기를 세고
   * 마이페이지·요리 캘린더는 서버를 세니, 로그인 전에 누른 것이나 반영이
   * 실패한 것만큼 숫자가 어긋난다. 자세한 것은 `utils/recipeSync.ts`.
   */
  useEffect(() => {
    if (!user?.id) return;
    void syncRecipeLists(user.id).then(report => {
      if (report) console.info('[Auth] 레시피 목록 맞춤:', report);
    });
  }, [user?.id]);

  const logout = () => {
    // 다음 사람이 들어오면 처음부터 다시 맞춰야 한다.
    resetRecipeSync();
    // 다음에 들어오는 사람은 비회원이다 (계정 전환 감지 기준값도 맞춰 둔다)
    try {
      localStorage.setItem('last_active_user_id', 'guest');
    } catch {
      // 무시
    }

    // 인증 정보 제거
    localStorage.removeItem('auth_token');
    localStorage.removeItem('user');
    sessionStorage.removeItem('auth_token');
    sessionStorage.removeItem('user');
    
    // 사용자 데이터 초기화 (비회원 상태로 복원)
    // 내냉장고 재료 초기화 (초기 재료가 자동으로 추가됨)
    localStorage.removeItem('myfridge_ingredients');
    localStorage.removeItem('myfridge_synced_user'); // 이 목록이 어느 계정 것인지 표시(`MyFridge`)
    localStorage.removeItem('cookmatch_calendar_cache');
    
    // 마이페이지 레시피 초기화
    localStorage.removeItem('my_recorded_recipes');
    localStorage.removeItem('my_completed_recipes');
    localStorage.removeItem('my_favorite_recipes');
    localStorage.removeItem('cookmatch_recent_recipes');

    // 마이캘린더 장보기 메모 초기화 — 위 `clearDataOfOtherAccount`와 같은 이유.
    localStorage.removeItem('cooking_calendar_shopping_memos');
    // 요리 계획도 같은 이유로 초기화(위 `clearDataOfOtherAccount` 설명 참고).
    localStorage.removeItem('cookmatch_meal_plan');
    // 홈 화면 달력 위젯 요약본도 — 안 지우면 로그아웃해도 위젯에 식구 기록이 남는다(2026-09-23 지적).
    void clearCalendarWidgetSnapshot();
    // AI 식단 추천 대화도 같은 이유로 초기화(위 `clearDataOfOtherAccount` 설명 참고).
    localStorage.removeItem('cookmatch_ai_chat');
    localStorage.removeItem('cookmatch_ai_chat_past');
    localStorage.removeItem('cookmatch_ai_chat_synced_at');

    // 세션 스토리지의 레시피 리스트 캐시도 초기화
    sessionStorage.removeItem('recipe_list_state');
    sessionStorage.removeItem('recipe_list_ingredients_hash');
    
    // localStorage 변경 이벤트 발생 (다른 컴포넌트에 알림)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('localStorageChange', {
        detail: { key: 'myfridge_ingredients' }
      }));
      window.dispatchEvent(new CustomEvent('localStorageChange', {
        detail: { key: 'my_recorded_recipes' }
      }));
      window.dispatchEvent(new CustomEvent('localStorageChange', {
        detail: { key: 'my_completed_recipes' }
      }));
      window.dispatchEvent(new CustomEvent('localStorageChange', {
        detail: { key: 'my_favorite_recipes' }
      }));
    }
    
    setUser(null);
  };

  const loginWithToken = async (token: string, rememberMe: boolean = true) => {
    try {
      const user = decodeUserFromToken(token);
      if (!user) {
        throw new Error('유효하지 않은 토큰입니다.');
      }
      
      // rememberMe에 따라 localStorage 또는 sessionStorage 사용
      if (rememberMe) {
        localStorage.setItem('auth_token', token);
        localStorage.setItem('user', JSON.stringify(user));
        // sessionStorage 정리 (혹시 남아있을 수 있음)
        sessionStorage.removeItem('auth_token');
        sessionStorage.removeItem('user');
      } else {
        sessionStorage.setItem('auth_token', token);
        sessionStorage.setItem('user', JSON.stringify(user));
        // localStorage 정리 (혹시 남아있을 수 있음)
        localStorage.removeItem('auth_token');
        localStorage.removeItem('user');
      }
      
      // 다른 계정(또는 비회원)으로 쓰던 로컬 데이터가 남아 있으면 지운다.
      clearDataOfOtherAccount(user.id);
      setUser(user);

      // 이 기기에서 마지막으로 로그인한 방법을 기억해 둔다.
      // 카카오/구글/네이버가 나란히 있으면 다음에 뭘로 로그인했었는지 헷갈리기
      // 쉬워서, 로그인 화면에 배지로 표시해 준다(Login.tsx). 기기별 표시라
      // (계정 정보가 아니라) localStorage 에 둔다.
      if (typeof window !== 'undefined') {
        localStorage.setItem('cookmatch_last_login_method', user.provider || 'email');
      }

      // 마이그레이션 실행
      await migrateLocalDataToServer(user.id);
    } catch (error) {
      console.error('Token login failed:', error);
      throw error;
    }
  };

  // 사용자 정보 업데이트
  const updateUser = (userData: Partial<User>) => {
    if (!user) return;
    
    const updatedUser = { ...user, ...userData };
    setUser(updatedUser);
    
    // localStorage/sessionStorage에도 업데이트
    const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
    if (token) {
      if (localStorage.getItem('auth_token')) {
        localStorage.setItem('user', JSON.stringify(updatedUser));
      } else {
        sessionStorage.setItem('user', JSON.stringify(updatedUser));
      }
    }
  };

  // 로컬 데이터를 서버로 마이그레이션
  const migrateLocalDataToServer = async (userId: string) => {
    try {
      // 재료 마이그레이션
      const localIngredients = JSON.parse(
        localStorage.getItem('myfridge_ingredients') || 'null'
      );
      if (localIngredients) {
        // TODO: API 호출
        // await api.post(`/api/users/${userId}/ingredients/migrate`, { ingredients: localIngredients });
        console.log('Migrating ingredients:', localIngredients);
      }

      const token =
        typeof window !== 'undefined'
          ? localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token')
          : null;
      if (!token) {
        return;
      }

      const apiUrl =
        (import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
        'https://refrigeratorcode-production.up.railway.app';

      const localRecorded = JSON.parse(
        localStorage.getItem('my_recorded_recipes') || '[]'
      ) as { id?: number }[];
      const localCompleted = JSON.parse(
        localStorage.getItem('my_completed_recipes') || '[]'
      ) as { id?: number }[];
      const localFavorite = JSON.parse(
        localStorage.getItem('my_favorite_recipes') || '[]'
      ) as { id?: number }[];

      const postRecipeIds = async (
        type: 'write' | 'done' | 'favorite',
        items: { id?: number; user_saved_at?: string; saved_at?: string }[]
      ) => {
        const endpoint = type === 'write'
          ? `${apiUrl}/api/users/${userId}/recorded-recipes`
          : type === 'done'
            ? `${apiUrl}/api/users/${userId}/completed-recipes`
            : `${apiUrl}/api/users/${userId}/favorite-recipes`;

        const hasSavedAt = items.some(item => item?.user_saved_at || item?.saved_at);
        const orderedItems = hasSavedAt
          ? [...items].sort((a, b) => {
              const aTime = new Date(a.user_saved_at || a.saved_at || 0).getTime();
              const bTime = new Date(b.user_saved_at || b.saved_at || 0).getTime();
              return aTime - bTime;
            })
          : items;

        for (const item of orderedItems) {
          const rid = item?.id;
          if (rid == null || Number.isNaN(Number(rid))) continue;
          try {
            await fetch(endpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ recipe_id: Number(rid) }),
            });
          } catch (e) {
            console.warn(`[migrateLocalDataToServer] ${type} recipe ${rid} sync failed`, e);
          }
        }
      };

      if (localRecorded.length > 0) {
        await postRecipeIds('write', localRecorded);
      }
      if (localCompleted.length > 0) {
        await postRecipeIds('done', localCompleted);
      }
      if (localFavorite.length > 0) {
        await postRecipeIds('favorite', localFavorite);
      }
    } catch (error) {
      console.error('Migration failed:', error);
    }
  };

  return (
    <AuthContext.Provider value={{ user, isLoggedIn: !!user, login, logout, register, loginWithToken, updateUser, loading }}>
      {children}
    </AuthContext.Provider>
  );
};

