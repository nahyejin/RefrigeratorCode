import React from "react";
import { AbsoluteFill, Easing, Img, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT_FAMILY, INK, WHITE, YELLOW, LINE, useCustomFont, CtaOutro, Caption } from "./shared";
import { Intro, INTRO, CTA_LEN, Mark } from "./ReelOverview";
import { SearchBanner } from "./TalkReels";

// 요리 릴스 6편 — 들기름 들깨 파스타(2026-12-08 아침). 쿡매치에서 꼭 넣을 재료 「들기름·들깨가루」로 「파스타」를 찾으니 깻잎 파스타가 내 재료 6/9.
// 없는 재료는 있는 걸로 바꿔서 만들었다(사용자 2026-12-08: 「없는 재료 대신 있는 걸로 바꿨다는 게 눈에 띄어야 한다, 메모 레시피는 이상하다」 → 메모 사진 장면 뺌).
// ① 후킹(완성 사진) → ② 쿡매치(꼭 넣을 재료 → 검색 → 6/9) → ③ 레시피 화면 + 「이렇게 바꿨어요」 카드 → ④ 요리 → ⑤ 완성 → ⑥ 먹는 아이 → ⑦ 슬로건(대체 재료) → 그 밖에도.
// 원본은 public/cooking/들기름들깨파스타_20261208/ (git 제외). 작업본은 work/.

const DIR = "cooking/들기름들깨파스타_20261208/work/";
const f = (s: number) => Math.round(s * 30);

type PackList = { title: string; items: { at: number; text: string; head?: boolean }[]; bottom?: boolean; small?: boolean; hint?: string };

const FAST = 1.15; // 요리·앱 장면만 살짝 빠르게(말소리 장면은 1배)
type Shot =
  | { kind: "video"; src: string; from: number; to: number; rate?: number; fast?: boolean; audio?: boolean; step?: string; app?: boolean; list?: PackList; dir?: string; lines?: { at: number; len: number; text: string }[]; talk?: { at: number; len: number; text: string; who: string }[]; think?: { at: number; len: number; text: string }[] }
  | { kind: "photo"; src: string; len: number; caption?: string; origin?: string; pan?: boolean; list?: PackList; dir?: string; lines?: { at: number; len: number; text: string }[] }
  | { kind: "cta"; len: number }
  | { kind: "transition"; len: number };

const shotLen = (s: Shot) => (s.kind === "video" ? Math.round((f(s.to) - f(s.from)) / ((s.rate ?? 1) * (s.fast ? FAST : 1))) : s.len);

// 첫 장면 = 완성 접시 사진 + 큰 노란 후킹(썸네일 겸용)
const HOOK = { at: 0, len: 3.4, text: "들깨가루 한 줌으로\n아이 입맛 잡은 날", sub: "없는 재료는 있는 걸로 바꿔서" };
const OPEN: Shot[] = [{ kind: "photo", src: "hook.jpg", len: f(3.4), origin: "50% 55%" }];

// 쿡매치 앱 녹화(상태 표시줄 잘라 낸 작업본 884x1790, 원본과 같은 시각). 12.5~15.2초 알림 배너 구간은 쓰지 않는다
const APP: Shot[] = [
  { kind: "video", fast: true, src: "app_raw.mp4", from: 0.0, to: 2.4, app: true, step: "집에 들기름 · 들깨가루가 있어서\n꼭 넣을 재료로" },
  { kind: "video", fast: true, src: "app_raw.mp4", from: 7.6, to: 11.6, app: true, step: "쿡매치에서 「파스타」 검색" },
  { kind: "video", fast: true, src: "a3.mp4", from: 0, to: 4.5, app: true, step: "깻잎 파스타가 내 재료 6/9!" },
];
// 레시피 화면(재료 목록) 위에 「이렇게 바꿨어요」 — 실제로 쓴 재료 기준(사용자 메모·영상)
const RECIPE: Shot[] = [
  { kind: "video", src: "app_raw.mp4", from: 21.0, to: 27.8, app: true, list: { title: "없는 재료는 있는 걸로", bottom: true, small: true, items: [
    { at: 0.3, text: "카펠리니 → 집에 있던 얇은 파스타면" },
    { at: 1.1, text: "참치액 · 올리고당 · 레몬즙 → 없어서 빼고" },
    { at: 1.9, text: "대신 구운 고기 · 노른자 · 방울토마토" },
  ] } },
];

// 요리 — 단계 자막은 사용자 메모 순서
const COOK: Shot[] = [
  { kind: "video", fast: true, src: "c1.mp4", from: 0, to: 5.5, step: "물에 소금 넣고 끓으면\n얇은 파스타면 7분 삶기" },
  { kind: "video", fast: true, src: "c2.mp4", from: 0, to: 4.0, step: "방울토마토도 같이 퐁당" },
  { kind: "video", fast: true, src: "c3.mp4", from: 0, to: 4.0, step: "면수는 조금만 남기고 물 빼기" },
  { kind: "video", fast: true, src: "c5.mp4", from: 0, to: 4.3, step: "간장 조금, 들기름 듬뿍" },
  { kind: "video", fast: true, src: "c6.mp4", from: 0, to: 6.2, step: "들깨가루도 듬뿍 넣고 비비기" },
  { kind: "video", fast: true, src: "c7.mp4", from: 0, to: 5.0, step: "아이 그릇에 먼저 덜어 주고" },
  { kind: "video", fast: true, src: "c8.mp4", from: 0, to: 7.2, step: "깻잎은 잘라서 얹고\n구운 고기도 올리고" },
  { kind: "video", fast: true, src: "c9.mp4", from: 0, to: 4.0, step: "마지막에 노른자 톡" },
];
// 사용자 2026-12-08: 담음새가 안 예뻐서 이유를 괄호로(실제 상황). 완성은 접시만 확대(간장 병 안 보이게) — done_zoom.jpg
const PLATE: Shot[] = [{ kind: "photo", src: "done_zoom.jpg", len: f(5.2), origin: "50% 45%", lines: [
  { at: 0.2, len: 1.7, text: "들기름 들깨 파스타 완성!" },
  { at: 2.0, len: 3.1, text: "(아이가 배고프다고 보채서\n대충 담음 ㅋㅋ 실용주의..)" },
] }];
// 먹는 아이(원래 소리) — 말 자막은 달지 않는다(누가 한 말인지 확실하지 않고, 엄마 말은 최소화)
const EAT: Shot[] = [
  { kind: "video", src: "ea.mp4", from: 0, to: 12.5, audio: true, lines: [{ at: 1.2, len: 4.0, text: "얼굴을 파묻고 후루룩 😋" }] },
  { kind: "video", src: "eb.mp4", from: 0, to: 8.0, audio: true, lines: [{ at: 1.0, len: 4.0, text: "아이도 잘 먹는 한식 파스타" }] },
];

const OUTRO_LEN = INTRO + 75;
const TAIL: Shot[] = [
  { kind: "cta", len: CTA_LEN },
  { kind: "transition", len: OUTRO_LEN },
];
const SHOTS: Shot[] = [...OPEN, ...APP, ...RECIPE, ...COOK, ...PLATE, ...EAT, ...TAIL];
export const COOKING_PERILLA_PASTA_TOTAL = SHOTS.reduce((a, s) => a + shotLen(s), 0);
const TITLE_LEN = f(4.2);
const COOK_START = [...OPEN, ...APP, ...RECIPE].reduce((a, s) => a + shotLen(s), 0);
const BANNER_FROM = [...OPEN].reduce((a, s) => a + shotLen(s), 0);
const CTA_AT = BANNER_FROM + [...APP, ...RECIPE].reduce((a, s) => a + shotLen(s), 0); // 검색 안내는 앱 장면 동안만

const fadeInOut = (frame: number, len: number, k = 5) =>
  Math.min(
    interpolate(frame, [0, k], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
    interpolate(frame, [len - k, len], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })
  );

const Video: React.FC<{ s: Extract<Shot, { kind: "video" }>; len: number }> = ({ s, len }) => {
  const video = (
    <OffthreadVideo
      src={staticFile((s.dir ?? DIR) + s.src)}
      trimBefore={f(s.from)}
      trimAfter={f(s.to)}
      playbackRate={(s.rate ?? 1) * (s.fast ? FAST : 1)}
      muted={!s.audio}
      volume={s.audio ? 1 : 0}
      style={{ width: "100%", height: "100%", objectFit: s.app ? "contain" : "cover" }}
    />
  );
  return (
    <AbsoluteFill style={{ backgroundColor: s.app ? WHITE : "#000" }}>
      {s.app ? (
        // 앱 녹화 — 높이에 맞춰 가운데, 얇은 테두리
        <div style={{ position: "absolute", top: 0, left: (1080 - 956) / 2, width: 956, height: 1920, border: `1px solid ${LINE}` }}>{video}</div>
      ) : (
        video
      )}
      {s.step && <Caption from={6} len={len - 8} text={s.step} />}
      {s.lines?.map((l, k) => <Caption key={k} from={f(l.at)} len={f(l.len)} text={l.text} />)}
      {s.talk?.map((t, k) => <Sequence key={k} from={f(t.at)} durationInFrames={f(t.len)}><Talk text={t.text} who={t.who} len={f(t.len)} /></Sequence>)}
      {s.think?.map((t, k) => <Sequence key={"t" + k} from={f(t.at)} durationInFrames={f(t.len)}><Think text={t.text} len={f(t.len)} /></Sequence>)}
      {s.list && <PackCard list={s.list} />}
    </AbsoluteFill>
  );
};

// 사람이 실제로 한 말 — 요즘 릴스식 말 자막(사용자 2026-11-01: 말풍선이 촌스럽다). 상자 없이 굵은 흰 글씨 + 검은 외곽선,
// 단어가 하나씩 톡톡 튀어나오고 지금 단어만 노랗게(캡컷 자동 자막 느낌). 말한 사람 이름은 쓰지 않는다(사용자 2026-11-01)
const Talk: React.FC<{ text: string; who: string; len: number }> = ({ text, who, len }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // 긴 말은 「 / 」로 나눈 덩어리를 한 번에 하나씩(요즘 릴스 자막처럼 한 줄씩 바뀜)
  const chunks = text.split(" / ");
  const per = len / chunks.length;
  const ci = Math.min(chunks.length - 1, Math.floor(frame / per));
  const local = frame - ci * per;
  const words = chunks[ci].split(" ");
  const span = Math.max(8, Math.min(per * 0.6, words.length * 8));
  const o = interpolate(frame, [len - 5, len], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const cur = Math.min(words.length - 1, Math.floor((local / span) * words.length));
  const stroke = { WebkitTextStroke: "14px #000", paintOrder: "stroke fill" } as React.CSSProperties;
  return (
    <div style={{ position: "absolute", top: 470, left: 60, right: 60, textAlign: "center", opacity: o, fontFamily: FONT_FAMILY }}>
      <div style={{ fontSize: 84, fontWeight: 900, lineHeight: 1.22, wordBreak: "keep-all" }}>
        {words.map((w, k) => {
          const at = (k / words.length) * span;
          const p = spring({ frame: local - at, fps, config: { damping: 11, mass: 0.45 } });
          return (
            <span key={`${ci}-${k}`} style={{ display: "inline-block", margin: "0 12px", color: k === cur ? YELLOW : WHITE, opacity: local >= at ? 1 : 0, transform: `scale(${interpolate(p, [0, 1], [0.5, 1])}) rotate(${k === cur ? -2 : 0}deg)`, filter: "drop-shadow(0 6px 10px rgba(0,0,0,0.45))", ...stroke }}>
              {w}
            </span>
          );
        })}
      </div>
    </div>
  );
};

// 아이 속마음 — 엄마 말 아래에 괄호로(사용자 2026-11-01: 엄마는 신나서 설명하는데 아이는 한마디도 없다 → 「허탕 친 캠핑」 이야기).
// 말 자막과 구분되게 연한 하늘색, 단어 튀기 없이 살짝 떠오름
const Think: React.FC<{ text: string; len: number }> = ({ text, len }) => {
  const frame = useCurrentFrame();
  const o = Math.min(interpolate(frame, [0, 8], [0, 1], { extrapolateRight: "clamp" }), interpolate(frame, [len - 6, len], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const y = interpolate(frame, [0, 10], [14, 0], { extrapolateRight: "clamp" });
  return (
    <div style={{ position: "absolute", top: 700, left: 60, right: 60, textAlign: "center", opacity: o, transform: `translateY(${y}px)`, fontFamily: FONT_FAMILY }}>
      <span style={{ fontSize: 74, fontWeight: 900, color: "#BFE6FF", WebkitTextStroke: "12px #000", paintOrder: "stroke fill", whiteSpace: "pre-line", wordBreak: "keep-all", lineHeight: 1.25 } as React.CSSProperties}>{text}</span>
    </div>
  );
};

// 사진 — 천천히 다가간다. 첫 장면(후킹)은 첫 프레임부터 보이게 페이드 없이 시작.
// pan: 가로 사진을 높이에 맞추고 왼쪽 끝 → 오른쪽 끝으로 훑어 사진 전체를 보여 준다
const Photo: React.FC<{ s: Extract<Shot, { kind: "photo" }>; len: number; first: boolean }> = ({ s, len, first }) => {
  const frame = useCurrentFrame();
  const z = interpolate(frame, [0, len], [1.0, 1.12], { easing: Easing.inOut(Easing.cubic) });
  const x = interpolate(frame, [4, len - 4], [0, 100], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.sin) });
  const o = first ? interpolate(frame, [len - 4, len], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) : fadeInOut(frame, len, 4);
  return (
    <AbsoluteFill style={{ backgroundColor: "#000", opacity: o }}>
      {s.pan ? (
        <Img src={staticFile((s.dir ?? DIR) + s.src)} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: `${x}% 50%` }} />
      ) : (
        <Img src={staticFile((s.dir ?? DIR) + s.src)} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: s.origin ?? "50% 50%", transform: `scale(${z})`, transformOrigin: s.origin ?? "50% 50%" }} />
      )}
      {s.caption && <Caption from={6} len={len - 8} text={s.caption} />}
      {s.lines?.map((l, k) => <Caption key={k} from={f(l.at)} len={f(l.len)} text={l.text} />)}
      {s.list && <PackCard list={s.list} />}
    </AbsoluteFill>
  );
};

const PackCard: React.FC<{ list: PackList }> = ({ list }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 16, mass: 0.6 } });
  const h = spring({ frame: frame - 20, fps, config: { damping: 14, mass: 0.6 } });
  return (
    <>
    {list.hint && (
      // 댓글 유도 — 카드 반대편(카드가 아래면 위, 위면 아래 자막 자리)
      <div style={{ position: "absolute", left: 70, right: 70, top: list.bottom ? 210 : 1360, padding: "22px 30px 26px", borderRadius: 30, backgroundColor: YELLOW, color: INK, textAlign: "center", whiteSpace: "pre-line", fontFamily: FONT_FAMILY, fontSize: 46, fontWeight: 900, lineHeight: 1.3, boxShadow: "0 10px 28px rgba(0,0,0,0.35)", opacity: h, transform: `scale(${interpolate(h, [0, 1], [0.9, 1])})` }}>
        {list.hint}
      </div>
    )}
    <div style={{ position: "absolute", top: list.bottom ? 960 : 150, left: 56, right: 56, padding: "30px 40px 34px", borderRadius: 36, backgroundColor: list.bottom ? "rgba(0,0,0,0.86)" : "rgba(0,0,0,0.62)", opacity: p, transform: `translateY(${(1 - p) * -20}px)`, fontFamily: FONT_FAMILY }}>
      <div style={{ color: YELLOW, fontSize: 62, fontWeight: 900, marginBottom: 14 }}>{list.title}</div>
      {list.items.map((it, k) => {
        const q = spring({ frame: frame - f(it.at), fps, config: { damping: 14, mass: 0.5 } });
        return (
          <div key={k} style={{ display: "flex", alignItems: "center", gap: 18, color: it.head ? YELLOW : WHITE, fontSize: it.head ? 40 : list.small ? 46 : 54, fontWeight: 800, lineHeight: 1.45, marginTop: it.head && k > 0 ? 14 : 0, opacity: q, transform: `translateX(${(1 - q) * -30}px)` }}>
            {!it.head && <span style={{ color: YELLOW }}>✓</span>}
            {it.head ? `― ${it.text}` : it.text}
          </div>
        );
      })}
    </div>
    </>
  );
};

// 오늘의 레시피 제목 — 요리 첫 장면 위쪽
const RecipeTitle: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame: frame - 2, fps, config: { damping: 15, mass: 0.7 } });
  const out = interpolate(frame, [TITLE_LEN - 8, TITLE_LEN], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <>
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 760, background: "linear-gradient(rgba(0,0,0,0.55), rgba(0,0,0,0))", opacity: Math.min(p, out) }} />
      <div style={{ position: "absolute", top: 210, left: 0, right: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 18, opacity: Math.min(p, out), transform: `translateY(${(1 - p) * -24}px)`, fontFamily: FONT_FAMILY }}>
        <div style={{ backgroundColor: YELLOW, color: INK, fontSize: 52, fontWeight: 800, padding: "10px 34px", borderRadius: 999, boxShadow: "0 10px 26px rgba(0,0,0,0.25)" }}>없는 재료는 있는 걸로</div>
        <div style={{ color: WHITE, fontSize: 92, fontWeight: 900, lineHeight: 1.15, textAlign: "center", whiteSpace: "pre-line", textShadow: "0 4px 18px rgba(0,0,0,0.7), 0 0 4px rgba(0,0,0,0.6)" }}>
          {"들기름\n들깨 파스타"}
        </div>
      </div>
    </>
  );
};

const Shots: React.FC = () => {
  let cursor = 0;
  return (
    <>
      {SHOTS.map((s, i) => {
        const from = cursor;
        const len = shotLen(s);
        cursor += len;
        let body: React.ReactNode;
        if (s.kind === "video") body = <Video s={s} len={len} />;
        else if (s.kind === "photo") body = <Photo s={s} len={len} first={i === 0} />;
        else if (s.kind === "cta")
          body = (
            <CtaOutro
              payoffLine={
                <>
                  없는 재료 대신, <span style={{ color: "#D99A00" }}>있는 걸로 바꿔드려요</span>
                </>
              }
            />
          );
        else if (s.kind === "transition")
          body = (
            <Intro
              outro={OUTRO_LEN}
              line1="그 밖에도"
              line2={
                <>
                  이런 <Mark>기능</Mark>이 있어요
                </>
              }
            />
          );
        else body = null;
        return (
          <Sequence key={i} from={from} durationInFrames={len} name={`${i + 1}-${s.kind}${s.kind === "video" || s.kind === "photo" ? "-" + s.src : ""}`}>
            {body}
          </Sequence>
        );
      })}
    </>
  );
};

const Hook: React.FC = () => {
  const frame = useCurrentFrame();
  const len = f(HOOK.len);
  // 썸네일로 쓰므로 첫 프레임부터 꽉 보이게 — 사라질 때만 페이드(COOKING_REEL_GUIDE 0-1)
  const o = interpolate(frame, [len - 6, len], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{ position: "absolute", top: 930, left: 30, right: 30, textAlign: "center", opacity: o, fontFamily: FONT_FAMILY }}>
      <span style={{ display: "inline-block", whiteSpace: "pre-line", wordBreak: "keep-all", fontSize: 108, fontWeight: 900, lineHeight: 1.16, color: YELLOW, textShadow: "0 6px 22px rgba(0,0,0,0.8), 0 0 6px rgba(0,0,0,0.8)" }}>{HOOK.text}</span>
      <div style={{ marginTop: 26 }}>
        <span style={{ display: "inline-block", backgroundColor: WHITE, color: INK, fontSize: 64, fontWeight: 900, padding: "10px 36px", borderRadius: 999, boxShadow: "0 10px 26px rgba(0,0,0,0.35)" }}>{HOOK.sub}</span>
      </div>
    </div>
  );
};

export const CookingPerillaPasta: React.FC = () => {
  useCustomFont();
  return (
    <AbsoluteFill style={{ backgroundColor: "#000", fontFamily: FONT_FAMILY }}>
      <Shots />
      <Sequence from={COOK_START} durationInFrames={TITLE_LEN}>
        <RecipeTitle />
      </Sequence>
      <Sequence from={f(HOOK.at)} durationInFrames={f(HOOK.len)}>
        <Hook />
      </Sequence>
      <Sequence from={BANNER_FROM} durationInFrames={CTA_AT - BANNER_FROM}>
        <SearchBanner bottom={120} scale={0.82} panel />
      </Sequence>
    </AbsoluteFill>
  );
};
