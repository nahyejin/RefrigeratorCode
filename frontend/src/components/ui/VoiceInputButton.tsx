import * as React from 'react';
import { hasNativeDictation, isNativeApp, startDictation, type DictationSession } from '../../utils/dictation';
import { isPWAInstalled } from '../../utils/pwa';

/**
 * 말로 입력하는 마이크 버튼. 눌러서 켜고, 다시 누르면 멈춘다.
 *
 * 왜 만들었나(2026-11-06): 요리하는 중이거나 손이 젖었을 때, 두 AI 채팅창(쿡 픽·AI 식단 추천)과 요리 한 건 전용 도우미(쿡 코치)에서
 * 글자를 치기 어렵다는 요청. 입력창이 같은 모양이라 버튼을 하나로 만들어 같이 쓴다.
 *
 * **들은 말은 입력창에 채우기만 한다. 보내기는 직접 누른다** — 잘못 알아들은 말이 자동으로 나가면 크레딧이 나간다.
 * 듣는 동안은 말이 들리는 대로 입력창이 바뀌고(`interimResults`), 멈추면 마지막 글자가 남는다.
 *
 * 음성인식을 쓸 수 없으면 **버튼 자체를 그리지 않는다**(눌러도 아무 일도 없는 버튼을 두지 않는다).
 * 웹은 브라우저 음성인식, 설치 앱은 폰의 음성인식 플러그인(`utils/dictation.ts`, 2026-12-18)을 쓴다 — 앱의 웹뷰에서는
 * 브라우저 방식이 동작하지 않는다. 아래 주석의 시작 신호 감시는 웹에만 해당한다.
 *
 * **켜진 채로 안 꺼지던 문제(2026-11-06 사용자 보고).** 일부 환경(Electron 기반 앱·마이크가 막힌 브라우저)은 음성인식 객체는 있는데
 * `start()` 를 불러도 **아무 이벤트도 안 오고 오류도 없다.** 예전 코드는 「끝났다」는 신호(`onend`)가 와야 꺼진 걸로 쳐서, 버튼은
 * 켜진 색으로 굳고 다시 눌러도(`stop()` 도 신호가 안 옴) 해제가 안 됐다. 그래서
 *  1) 다시 누르면 **신호를 기다리지 않고 바로** 꺼진 상태로 돌아가고,
 *  2) 켠 뒤 **시작 신호가 한참 안 오면** 이 환경에서는 안 되는 것으로 보고 끄고 안내한다(마이크 허용창이 떠 있을 때는 오래 기다린다).
 */
const getRecognition = (): any =>
  typeof window === 'undefined' || isNativeApp()
    ? null
    : (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;

const join = (base: string, said: string) => [base.trim(), said.trim()].filter(Boolean).join(' ');

/** 시작 신호를 기다리는 시간. 마이크 허용창이 떠 있으면 사람이 고르는 시간을 더 준다. */
const WAIT_START_MS = 5000;
const WAIT_START_PROMPT_MS = 25000;
/** 이만큼 말이 없으면(처음부터 또는 말한 뒤) 이어 듣기를 그만둔다. */
const IDLE_STOP_MS = 40000;

/**
 * 아이폰의 홈 화면 웹앱(2026-12-19 사용자 보고): 마이크를 켤 때마다 허용창이 다시 뜨고, 권한 조회(`permissions.query`)는
 * 「이미 허용」이라고 답하면서도 창을 또 띄운다. 그래서 5초만 기다리면 사용자가 허용창을 누르기 전에
 * 「이 화면에서는 음성 입력이 안 돼요」가 먼저 나왔다. 이 환경에서는 허용창이 떠 있을 수 있다고 보고 오래 기다린다.
 */
const maybeAsksEveryTime = (): boolean =>
  typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent) && (() => {
    try { return isPWAInstalled(); } catch { return false; }
  })();

/**
 * 듣는 동안 보이는 **음성 파형**(2026-12-18 사용자: 쿡 AI·식단 짜기·쿡 코치 마이크가 같은 모양이어야 한다).
 * 이 부품을 세 곳이 함께 쓰므로 여기 한 곳에서 맞춘다. 실제 소리 크기를 재는 게 아니라 「듣고 있다」를 보여 주는 움직임이다 —
 * 소리 크기를 재려면 마이크를 한 번 더 열어야 하는데, 음성 인식과 겹치면 폰에서 인식이 끊긴다.
 */
const WAVE_BARS = [0.45, 0.7, 1, 0.6, 0.85, 0.5, 0.95, 0.65, 0.4];
const WAVE_CSS = `
@keyframes cm-wave { 0%, 100% { transform: scaleY(.28); } 50% { transform: scaleY(1); } }
.cm-wave i { display: block; width: 3px; border-radius: 2px; background: currentColor; transform-origin: center; animation: cm-wave 0.9s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .cm-wave i { animation: none; transform: scaleY(.7); } }
`;

const VoiceInputButton: React.FC<{
  /** 지금 입력창에 들어 있는 글자. 듣기 시작할 때의 값 뒤에 들은 말을 이어 붙인다. */
  value: string;
  onText: (text: string) => void;
  onError?: (message: string) => void;
  disabled?: boolean;
  size?: number;
  /** 처음 그려질 때 바로 듣기 시작한다(다른 곳의 마이크를 눌러 이 입력창이 열린 경우). */
  autoStart?: boolean;
  /** 어두운 바탕(쿡 코치 카드) 위에 놓을 때. */
  dark?: boolean;
  /** 입력칸 **안**에 놓을 때 — 듣지 않는 동안 테두리·바탕을 그리지 않는다(쿡 AI). */
  bare?: boolean;
}> = ({ value, onText, onError, disabled = false, size = 40, autoStart = false, dark = false, bare = false }) => {
  const Recognition = getRecognition();
  const [listening, setListening] = React.useState(false);
  const recRef = React.useRef<any>(null);
  const baseRef = React.useRef('');
  const valueRef = React.useRef(value);
  valueRef.current = value;
  const watchRef = React.useRef<number | null>(null);
  /** 사용자가 아직 듣기를 멈추지 않았다(브라우저가 스스로 끝내도 이어 듣는다). */
  const wantRef = React.useRef(false);
  const activityRef = React.useRef(0);
  const failsRef = React.useRef(0);

  // ── 설치 앱 ──
  const native = hasNativeDictation();
  const sessionRef = React.useRef<DictationSession | null>(null);
  /** 마지막으로 우리가 입력창에 넣은 글자. 입력창이 이와 달라지면 남이(보내기·직접 타이핑) 바꾼 것이다. */
  const wroteRef = React.useRef<string | null>(null);
  const cancelNative = React.useCallback(() => {
    if (!sessionRef.current) return;
    sessionRef.current.cancel();
    sessionRef.current = null;
    setListening(false);
  }, []);

  // ── 웹 ──
  /** 아직 끝나지 않은 웹 음성인식. 보내기·직접 타이핑으로 입력창이 바뀌면 뒤에 오는 말을 버려야 한다(안 버리면 보낸 말이 입력창에 다시 채워진다). */
  const liveRecRef = React.useRef<any>(null);
  const discardWeb = React.useCallback(() => {
    const rec = liveRecRef.current;
    if (!rec) return;
    rec._dropped = true;
    wantRef.current = false;
    liveRecRef.current = null;
    if (recRef.current === rec) recRef.current = null;
    if (watchRef.current !== null) { window.clearTimeout(watchRef.current); watchRef.current = null; }
    setListening(false);
    try { rec.abort(); } catch { /* 이미 멈춘 상태 */ }
  }, []);

  React.useEffect(() => {
    if (sessionRef.current && value !== wroteRef.current) cancelNative();
    if (liveRecRef.current && value !== wroteRef.current) discardWeb();
  }, [value, cancelNative, discardWeb]);

  const clearWatch = () => {
    if (watchRef.current !== null) {
      window.clearTimeout(watchRef.current);
      watchRef.current = null;
    }
  };

  const stop = React.useCallback(() => {
    wantRef.current = false;
    clearWatch();
    // 「끝났다」는 신호(onend)를 기다리지 않는다 — 신호가 안 오는 환경이 있다.
    setListening(false);
    const rec = recRef.current;
    recRef.current = null;
    if (!rec) return;
    try { rec.stop(); } catch { /* 이미 멈춘 상태 */ }
    // stop() 은 마지막 말을 마저 넘겨 주려고 잠깐 더 기다린다. 그래도 안 끝나면 끊는다.
    window.setTimeout(() => { try { rec.abort(); } catch { /* ignore */ } }, 1500);
  }, []);

  // 화면을 떠나거나 입력이 막히면(보내는 중 등) 듣기를 끈다.
  React.useEffect(() => {
    if (disabled) { cancelNative(); discardWeb(); stop(); }
  }, [disabled, stop, cancelNative, discardWeb]);
  React.useEffect(() => () => {
    wantRef.current = false;
    clearWatch();
    try { recRef.current?.abort(); } catch { /* ignore */ }
    sessionRef.current?.cancel();
  }, []);

  const startRef = React.useRef<(() => void) | null>(null);
  const autoRef = React.useRef(autoStart);
  React.useEffect(() => {
    if (autoRef.current && !disabled) {
      autoRef.current = false;
      startRef.current?.();
    }
  }, [disabled]);

  if (!Recognition && !native) return null;

  const startNative = () => {
    baseRef.current = valueRef.current;
    wroteRef.current = valueRef.current;
    setListening(true);
    const session = startDictation({
      onText: said => {
        const next = join(baseRef.current, said);
        wroteRef.current = next;
        onText(next);
      },
      onError: message => onError?.(message),
      onEnd: () => {
        if (sessionRef.current === session) sessionRef.current = null;
        setListening(false);
      },
    });
    sessionRef.current = session;
  };

  const start = () => {
    if (native) { startNative(); return; }
    if (recRef.current) stop();
    onError?.(''); // 지난번 안내 문구가 남아 있으면 지운다(다시 눌렀는데 옛 오류가 그대로 보이던 문제)
    baseRef.current = valueRef.current;
    wroteRef.current = valueRef.current;
    wantRef.current = true;
    activityRef.current = Date.now();
    failsRef.current = 0;

    // **누른 사람이 멈출 때까지 듣는다**(2026-12-19 사용자: 2초만 말을 쉬어도 꺼졌다). 브라우저의 음성인식은 쉼이 있으면 스스로 끝내므로,
    // 끝났는데 사용자가 멈추지 않았으면 같은 자리에서 이어서 다시 듣는다(들은 말은 입력창에 그대로 두고 그 뒤에 이어 붙인다).
    const launch = (first: boolean): boolean => {
      const rec = new Recognition();
      rec.lang = 'ko-KR';
      rec.interimResults = true;
      rec.continuous = true;
      const startedAt = Date.now();
      let heard = false;
      liveRecRef.current = rec;
      rec.onstart = () => clearWatch();
      rec.onaudiostart = () => clearWatch();
      rec.onresult = (e: any) => {
        clearWatch();
        if (rec._dropped) return;
        heard = true;
        activityRef.current = Date.now();
        failsRef.current = 0;
        let said = '';
        for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript;
        const next = join(baseRef.current, said);
        wroteRef.current = next;
        onText(next);
      };
      rec.onerror = (e: any) => {
        clearWatch();
        // 말이 없어서 끝나는 것·우리가 끊은 것은 오류가 아니다 — 이어 듣기는 onend 가 정한다.
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        wantRef.current = false;
        if (recRef.current === rec) recRef.current = null;
        setListening(false);
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          onError?.('마이크를 쓸 수 있게 허용해 주세요.');
        } else if (e.error === 'network') {
          onError?.('음성 인식 서버에 연결하지 못했어요. 인터넷 연결을 확인하거나 글자로 적어 주세요.');
        } else {
          // 이유를 같이 보인다 — 폰에서만 생기는 끊김은 이 글자가 있어야 원인을 찾는다.
          onError?.(`음성이 끊겼어요(${e.error || '알 수 없음'}). 다시 눌러 이어 말해 주세요.`);
        }
      };
      rec.onend = () => {
        // 멈췄다가 바로 다시 눌렀으면 옛 것의 끝 신호가 늦게 온다 — 새 것이 이미 돌고 있으니 건드리지 않는다.
        const superseded = liveRecRef.current !== null && liveRecRef.current !== rec;
        if (superseded) return;
        clearWatch();
        if (liveRecRef.current === rec) liveRecRef.current = null;
        if (recRef.current === rec) recRef.current = null;
        if (!wantRef.current || rec._dropped) { setListening(false); return; }
        // 사용자가 멈추지 않았는데 끝났다 → 이어서 듣는다. 단, 계속 바로 끊기거나 한참 말이 없으면 그만둔다.
        failsRef.current = heard || Date.now() - startedAt > 1500 ? 0 : failsRef.current + 1;
        if (failsRef.current >= 3) {
          wantRef.current = false; setListening(false);
          onError?.('음성 인식이 자꾸 끊겨요. 다시 눌러 말해 주세요.');
          return;
        }
        if (Date.now() - activityRef.current > IDLE_STOP_MS) {
          wantRef.current = false; setListening(false);
          onError?.('말소리가 들리지 않았어요. 다시 눌러 말해 주세요.');
          return;
        }
        baseRef.current = wroteRef.current ?? valueRef.current;
        // 이어 켜기가 한 번에 안 되는 폰이 있다(막 끝난 직후라 마이크가 아직 비지 않은 경우 등). 조금 쉬었다가 세 번까지 다시 해 본다.
        const relaunch = (tries: number) => {
          if (!wantRef.current) return;
          if (launch(false)) return;
          if (tries < 3) { window.setTimeout(() => relaunch(tries + 1), 300); return; }
          wantRef.current = false;
          setListening(false);
          onError?.('음성 인식을 이어 켜지 못했어요. 말한 글은 남아 있어요. 다시 눌러 이어 말해 주세요.');
        };
        relaunch(0);
      };
      recRef.current = rec;
      try {
        rec.start();
        if (first) setListening(true);
        return true;
      } catch {
        recRef.current = null;
        liveRecRef.current = null;
        if (first) setListening(false);
        return false;
      }
    };
    if (!launch(true)) { wantRef.current = false; return; }
    const rec = recRef.current;

    // 시작 신호가 안 오면(음성인식 객체만 있고 실제로는 안 되는 환경) 켜진 채로 굳지 않게 끈다.
    void (async () => {
      let state = 'unknown';
      try {
        const p = await (navigator as any).permissions?.query({ name: 'microphone' });
        if (p?.state) state = p.state;
      } catch { /* 권한 조회를 못 하는 환경 */ }
      if (!rec || recRef.current !== rec) return;
      watchRef.current = window.setTimeout(() => {
        if (recRef.current !== rec) return;
        stop();
        onError?.('이 화면에서는 음성 입력이 안 돼요. 크롬이나 사파리에서 열거나 글자로 적어 주세요.');
      }, state === 'prompt' || maybeAsksEveryTime() ? WAIT_START_PROMPT_MS : WAIT_START_MS);
    })();
  };
  startRef.current = start;

  return (
    <>
      <style>{WAVE_CSS}</style>
      <button
        type="button"
        onClick={() => {
          if (!listening) { start(); return; }
          // 앱: 마지막 말을 마저 받고 꺼진다(onEnd). 웹: 바로 끈다.
          if (native) sessionRef.current?.stop();
          else stop();
        }}
        disabled={disabled}
        aria-pressed={listening}
        aria-label={listening ? '듣는 중이에요. 누르면 멈춰요' : '말로 입력하기'}
        style={{
          flex: 'none', height: size, borderRadius: size / 2, padding: listening ? '0 14px 0 12px' : 0,
          width: listening ? 'auto' : size, minWidth: size,
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          // 듣는 동안은 앱의 AI 아이콘과 같은 검정+노랑으로 켜진 걸 알린다(어두운 바탕에서는 흰 바탕+검정).
          border: dark
            ? (listening ? '1px solid #FFFFFF' : '1px solid rgba(255,255,255,0.12)')
            : (listening ? '1px solid #1A1A1E' : bare ? '1px solid transparent' : '1px solid var(--line-200)'),
          background: dark
            ? (listening ? '#FFFFFF' : '#2B2B31')
            : (listening ? '#1A1A1E' : bare ? 'transparent' : 'var(--surface)'),
          color: dark
            ? (listening ? '#1A1A1E' : '#FFFFFF')
            : (listening ? '#FFD600' : 'var(--ink-700)'),
          boxShadow: listening ? (dark ? '0 0 0 3px rgba(255,255,255,.35)' : '0 0 0 3px rgba(255,214,0,.45)') : 'none',
          cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
          transition: 'background .15s ease, color .15s ease, box-shadow .15s ease',
        }}
      >
        {listening ? (
          <>
            {/* ■ 정지 — 누르면 멈춘다는 것을 글자 없이 말한다 */}
            <span aria-hidden="true" style={{ width: 11, height: 11, borderRadius: 3, background: 'currentColor', flex: 'none' }} />
            <span className="cm-wave" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, height: Math.round(size * 0.5) }}>
              {WAVE_BARS.map((h, i) => (
                <i key={i} style={{ height: Math.round(size * 0.5 * h), animationDelay: `${(i % 5) * 0.12}s`, animationDuration: `${0.75 + (i % 4) * 0.12}s` }} />
              ))}
            </span>
          </>
        ) : (
          <svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24" fill="none" aria-hidden="true"
               stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
          </svg>
        )}
      </button>
    </>
  );
};

export default VoiceInputButton;
