import { Capacitor } from '@capacitor/core';
import { SpeechRecognition } from '@capgo/capacitor-speech-recognition';
import type { PluginListenerHandle } from '@capacitor/core';

/**
 * 설치 앱(아이폰·안드로이드)의 말로 입력 — 2026-12-18.
 *
 * 왜 따로 있나: 마이크 버튼은 처음에 브라우저 음성인식(`SpeechRecognition`)만 썼다. 앱의 웹뷰에서는 그게
 * 동작하지 않는다(안드로이드는 객체가 없어 버튼이 숨고, 아이폰은 허용창까지만 뜨고 글자가 안 나온다).
 * 앱에서는 폰의 음성인식을 플러그인(`@capgo/capacitor-speech-recognition`)으로 부른다. 웹은 예전 그대로.
 *
 * 음성인식은 폰에 하나뿐이라 **한 번에 한 입력창만** 듣는다. 새로 시작하면 앞의 것은 버린다.
 *   - `stop()`   : 그만 듣되, 마지막 말은 마저 받는다(마이크를 다시 눌렀을 때).
 *   - `cancel()` : 뒤에 오는 말을 버린다(보냈거나, 사용자가 글자를 직접 고쳤거나, 화면을 닫았을 때).
 *     안 버리면 이미 보낸 말이 입력창에 다시 채워진다.
 */
export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

export const hasNativeDictation = (): boolean =>
  isNativeApp() && Capacitor.isPluginAvailable('SpeechRecognition');

export interface DictationHandlers {
  /** 지금까지 알아들은 말 전체. 들을 때마다 새 값으로 온다. */
  onText: (said: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}

export interface DictationSession {
  stop: () => void;
  cancel: () => void;
}

const DENIED = '휴대폰 설정에서 쿡매치의 마이크와 음성 인식을 켜 주세요.';
const UNAVAILABLE = '이 휴대폰에서는 음성 입력을 쓸 수 없어요. 글자로 적어 주세요.';
const FAILED = '음성을 알아듣지 못했어요. 다시 눌러 말해 주세요.';
/** 멈춰 달라고 한 뒤 마지막 말을 기다리는 시간. 끝났다는 신호가 안 와도 여기서 정리한다. */
const STOP_WAIT_MS = 2000;
/** 새 말이 이만큼 안 들어오면 스스로 끈다. 보통은 폰이 조용하면 먼저 끝내지만, 한국어 음성 데이터가 없는
 *  기기처럼 끝났다는 신호를 안 주는 경우가 있어 「듣는 중」에 갇히지 않게 한다. */
const IDLE_MS = 12000;

function messageFor(code: string): string {
  if (code === 'NO_MATCH' || code === 'SPEECH_TIMEOUT') return '말소리가 들리지 않았어요. 다시 눌러 말해 주세요.';
  if (code.startsWith('NETWORK') || code.startsWith('SERVER')) return '음성 인식 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.';
  if (code.includes('PERMISSION')) return DENIED;
  return FAILED;
}

let current: DictationSession | null = null;

export function startDictation(handlers: DictationHandlers): DictationSession {
  current?.cancel();

  let dead = false;       // 끝났거나 버려진 뒤
  let stopping = false;
  let heard = false;
  let started = false;    // 폰의 음성인식을 실제로 켰는가
  let stopTimer: number | null = null;
  let idleTimer: number | null = null;
  const listeners: PluginListenerHandle[] = [];

  const cleanup = () => {
    dead = true;
    if (stopTimer !== null) window.clearTimeout(stopTimer);
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    listeners.splice(0).forEach(l => { void l.remove(); });
    if (current === session) current = null;
  };

  const end = () => {
    if (dead) return;
    cleanup();
    handlers.onEnd();
  };

  const fail = (message: string) => {
    if (dead) return;
    handlers.onError(message);
    end();
  };

  const armIdle = () => {
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => {
      if (dead || stopping) return;
      if (heard) { session.stop(); return; }
      handlers.onError(messageFor('SPEECH_TIMEOUT'));
      session.cancel();
      handlers.onEnd();
    }, IDLE_MS);
  };

  const session: DictationSession = {
    stop: () => {
      if (dead || stopping) return;
      stopping = true;
      if (!started) { end(); return; }
      void SpeechRecognition.stop().catch(() => end());
      stopTimer = window.setTimeout(end, STOP_WAIT_MS);
    },
    cancel: () => {
      if (dead) return;
      cleanup();
      if (started) void SpeechRecognition.forceStop().catch(() => {});
    },
  };
  current = session;

  void (async () => {
    try {
      if (!(await SpeechRecognition.available()).available) { fail(UNAVAILABLE); return; }
      let permission = (await SpeechRecognition.checkPermissions()).speechRecognition;
      if (permission !== 'granted') permission = (await SpeechRecognition.requestPermissions()).speechRecognition;
      if (permission !== 'granted') { fail(DENIED); return; }
      if (dead) return;

      listeners.push(await SpeechRecognition.addListener('partialResults', e => {
        if (dead) return;
        const said = (e.accumulatedText || e.matches?.[0] || '').trim();
        if (!said) return;
        heard = true;
        armIdle();
        handlers.onText(said);
      }));
      listeners.push(await SpeechRecognition.addListener('listeningState', e => {
        if (e.state === 'stopped' || e.status === 'stopped') end();
      }));
      listeners.push(await SpeechRecognition.addListener('error', e => {
        // 멈추는 중이거나 이미 받은 말이 있으면 오류를 알리지 않는다 — 말은 입력창에 남아 있다.
        if (!stopping && !heard) fail(messageFor(String(e.code || '')));
        else end();
      }));
      if (dead) { listeners.splice(0).forEach(l => { void l.remove(); }); return; }

      started = true;
      armIdle();
      await SpeechRecognition.start({ language: 'ko-KR', partialResults: true, maxResults: 1, popup: false });
    } catch {
      fail(FAILED);
    }
  })();

  return session;
}
