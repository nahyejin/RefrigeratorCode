# 데이터 릴스 매일 만들기 (2026-12-30 사용자: 「매일매일 스레드 → 인스타 영상, 너가 매번 만들어 줘. 쿡매치 데이터를 분석한 값이 기반」)

형식·금지는 `REEL_FORMATS.md` ④ 를 먼저 읽는다. **영상과 본문을 한 벌로 만든다. 올리기는 9번(처음 3편은 허락, 그 뒤 자동).**

1. **글 고르기** — `threads_queue.json` 에서 가장 최근 posted 중 데이터 글(숫자가 있는 글)이고 `store/data_reels/` 에 아직 없는 것. 질문 글뿐이면 다음 데이터 글이 올라갈 때까지 쉰다(억지로 만들지 않는다).
2. **깊이 더하기** — 사실 하나로 끝내지 않는다. `scripts/threads_tips.py ask` 로 저장할 공식·비율·순위를 하나 더 뽑는다. n 50 밑이면 안 쓴다. 숫자는 글과 똑같이.
3. **첫 화면** — `REEL_FORMATS.md` ④ 의 틀 7가지에서 **바로 앞 편과 다른 것**. `store/data_reels/` 의 앞 편을 보고 고른다.
4. **화면** — Pexels 무료 영상만. 재료·요리가 맞는지 프레임을 눈으로 본다(이름과 다른 음식이면 버린다). 사용자가 찍은 영상, 남의 영상·연예인 사진 금지.
5. **목소리** — 앞부분만 `gen_tts_shock.py` 로(요청 1번). 끝의 앱 소개는 공통 컴포넌트 `Ad`(10초)가 알아서 붙는다 — spec 의 `ad` 에 앞부분 말이 끝나는 초를 적고 `total = ad + 10.5`. 무료 한도(429)면 멈추고 알린다.
6. **끝 소개의 출처 문구** — 유튜브 명단은 구독자 50만 이상 요리 채널 49곳(2025-05 기록, `frontend/public/YouTube_Cooking_influencer.csv`), 네이버는 인플루언서 핫토픽(약 1만)과 블로그 요리 주제판(약 3만 4천). 「5만 개 모두 상위 레시피」라고는 쓰지 않는다(주제판 글은 순위로 고른 게 아니다).
   - 도구(PC·클라우드 공통): 영상 자르기 `python scripts/shock_build.py clips shock_<편>`(`public/shock_<편>/clips.json`), 목소리 `python scripts/gen_tts_shock.py shock_<편>`, 그리기 `python scripts/shock_build.py render <컴포지션 id> out/<편>.mp4` — 모두 `my-video/` 에서. 클라우드는 `npm ci` 와 `pip install faster-whisper` 를 먼저.
6-1. **음악** — 렌더 뒤 `REEL_FORMATS.md` ④ 의 5곡 중 POSTED.md 에서 마지막에 쓴 곡 다음 것을 깐다(첫 편은 음악 없음 → 다음은 1번 곡).
7. **확인** — 첫 프레임, 글자 잘림, 숫자, 자막 시각. 렌더는 앞·뒤 둘로 나눠 동시에 돌리고 이어 붙이면 빠르다.
8. **한 벌로 전달** — 영상 + `store/data_reels/<날짜>_<주제>.md`(근거·인스타 본문·첫 댓글). 본문에 URL 을 넣지 않고 끝 두 줄은 공통 문구. 첫 예: `store/data_reels/20261230_김치찌개_설탕.md`.
9. **인스타 올리기** — `python scripts/instagram_bot.py upload 영상 글.md` 로 비공개로 올려 둔다(24시간 유효). `store/data_reels/POSTED.md` 의 사용자 허락이 3편 미만이면 영상·본문을 보여 주고 허락을 받은 뒤 `publish <id>`. 3편이 되면 7번 확인을 통과한 영상은 바로 `publish`. 하루 1편, 같은 편을 두 번 올리지 않는다. 올리면 POSTED.md 에 한 줄 적는다. 첫 댓글은 권한이 없어 사용자가 단다.
