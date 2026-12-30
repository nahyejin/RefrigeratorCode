"""
레시피 창의 **재료 목록(위)** 과 **재료 배지(아래)** 를 짝지어 준다.

왜 필요한가 (2026-12-30 사용자 지적):
  위 목록은 글에 적힌 그대로(「미림 2술」「참치 액 1술」「미박전지 넉넉히」)인데 배지는
  사전 대표어(「맛술」「액젓」)였고, 사전에 없는 이름(미박전지)은 배지에서 아예 빠졌다.
  반대로 배지에만 있고 목록에는 없는 재료도 있었다. 전체 4만 9천 건을 세어 보니 재료 줄
  4개 중 1개는 이름이 달랐고, 레시피 4개 중 1개는 배지에만 있는 재료가 있었다.
  쓰는 사람에게는 「위아래가 왜 달라?」 = 오류로 보인다.

무엇을 돌려주나 — `build_items(used, detail)`:
  items  배지로 그릴 것. 위 목록 순서대로
         {name: 글에 적힌 이름, key: 사전 대표어(냉장고 대조용), same: 둘이 누가 봐도 같은 말인가,
          alts: 「또는」으로 적힌 다른 선택지}
         `same` 이 거짓이면(참치액 ↔ 액젓) 냉장고에 액젓이 있어도 「있음」이 아니라
         「참치액 → 액젓」 으로 보여 준다.
  detail 화면에 보일 목록. 배지에만 있던 재료를 끝에 붙여 위아래가 같은 재료를 말하게 한다.

LLM 을 쓰지 않는다. 이미 저장된 글자만 보고 그때그때 맞춘다(레시피당 1ms 미만).
"""

import difflib
import re
import unicodedata

from ingredient_dictionary import get_alias_to_canonical, normalize_key, resolve_canonical

# ── 이름과 분량 가르기 ────────────────────────────────────────────────
_NUM = r"(?:\d|[¼½¾⅓⅔⅛⅙①-⑳])"
# 「따뜻한 물」의 「한 」, 「호두 」의 「두 」 에서 끊지 않으려고 앞에 빈칸이 있을 때만 센다.
_AMOUNT = re.compile(
    r"\s*[(\[{<（【]"
    r"|(?<=\S)\s*[:：=~≈]?\s*(?:약\s*)?" + _NUM +
    r"|\s+(?:약간|적당|적정|조금|넉넉|듬뿍|톡톡|취향|기호|소량|살짝|선택|원하는|종이컵|각각|솔솔|넣고|많이|아주|최소|듬성|충분|필요|생략|없으면|있으면|또\b)"
    r"|\s+(?:한|두|세|네|반|각|몇|다섯|여섯|열|일)\s*(?:개|큰|작은|술|스푼|숟|티|컵|줌|꼬집|바퀴|대|단|모|장|쪽|톨|알|봉|팩|캔|통|줄|포기|마리|근|국자|덩|조각|토막|방울|번|주먹|가닥|뿌리|송이|접시|공기|병|움큼|웅큼|작|밥|종이|소주|머그|T|t|C)"
    r"|\s+(?:반개|반컵|반큰술|반스푼|반모|반통|반단|반줌|한줌|한꼬집|한스푼|한큰술|한개|한컵|한대|한바퀴|두개|두대|세개|큰술|작은술|스푼)"
)
_LEAD = re.compile(r"^[\s\-–—·•*✔✓☑▪■□◆◇▶▷○●★☆※#>|~]+")
# 「양념장: 간장 2술」 「[양념] 간장」 — 앞의 묶음 이름은 재료가 아니다.
_GROUP = re.compile(r"^(?:[\[【(<][^\])】>]{1,14}[\])】>]\s*|[가-힣A-Za-z0-9 ]{1,14}\s*[:：]\s+(?=\S))")
_PAREN = re.compile(r"[(（\[【{<][^)）\]】}>]*[)）\]】}>]?")
# 이름에 붙여 쓴 분량·상태(「후추약간」「통깨솔솔」「썰은대파」). 사전에서 못 찾았을 때만 떼고 한 번 더 찾는다.
_TAIL_WORDS = re.compile(r"(?:약간|톡톡|솔솔|듬뿍|적당량|적당히|조금|한줌|한꼬집|한스푼|반큰술|송송|채|흰부분.*|초록부분.*|작은것|큰것|작은거|큰거|선택)$")
_HEAD_WORDS = re.compile(r"^(?:썰은|썬|작은|큰|중간|실온|상온|생|간|잘익은|남은|시판|저당|유기농|국산|손질한|녹인|데친|찐|마른|채썬)")
_ALT = re.compile(r"\s*(?:\s또는\s|\s혹은\s|\sor\s|\sOR\s|/|(?<=[가-힣])(?:이나|나)\s(?=[가-힣]))\s*")
_AND = re.compile(r"\s*(?:,|，|、|\+|&|\s및\s|\s그리고\s)\s*")

# 재료로 치지 않는 것 — 물은 누구나 있고, 도구는 재료가 아니다. 배지로 만들지 않는다.
_WATER = re.compile(
    r"^(?:추가|절임용|삶는|데치는|끓이는|불리는|반죽용?|육수용|조림|찜용?|양념용?)?"
    r"(?:물|생수|찬물|냉수|온수|정수|정수물|얼음물|얼음|뜨거운물|따뜻한물|미지근한물|차가운물|끓는물|끓인물|끓인생수|시원한물|수돗물|차가운생수|찬생수|맹물|더운물)$"
)
_NOT_FOOD = {
    "이쑤시개", "꼬치", "나무꼬치", "산적꼬치", "호일", "종이호일", "쿠킹호일", "랩", "비닐", "지퍼백", "유산지", "면보", "다시팩망",
    "재료", "주재료", "부재료", "양념", "양념장", "소스", "토핑", "고명", "육수재료", "기타", "반죽", "선택", "선택재료", "추가재료", "각종양념",
    "손질", "분량", "준비물", "채소", "야채", "각종채소", "각종야채", "고기", "과일", "버섯류", "국물", "육류",
    "약간", "추가", "마무리", "양조", "반대", "등급", "빨강", "노랑", "주황", "초록", "통조림", "통조림캔", "통조림국물", "파블럭",
}

# ── 「누가 봐도 같은 말」 ─────────────────────────────────────────────
# 철자·말버릇만 다른 것은 같은 글자로 맞춘 뒤 비교한다.
_SPELL = (
    ("계란", "달걀"), ("후춧가루", "후추"), ("후추가루", "후추"), ("고추가루", "고춧가루"), ("오일", "유"),
    ("케찹", "케첩"), ("케챱", "케첩"), ("머스타드", "머스터드"), ("마늘쫑", "마늘종"), ("쥬스", "주스"),
    ("소세지", "소시지"), ("모차렐라", "모짜렐라"), ("간마늘", "다진마늘"), ("갈은", "간"), ("깻가루", "깨가루"),
    ("딸기쨈", "딸기잼"), ("김밥용", "김밥"), ("김칫국", "김치국"), ("통조림", "캔"), ("다짐육", ""), ("다진", ""), ("다짐", ""),
    ("캐슈넛", "케쉬넛"), ("배춧잎", "배추"), ("알배기배추", "알배추"), ("돼지고기", "돼지"), ("소고기", "소"), ("쇠고기", "소"), ("닭고기", "닭"), ("찹쌀가루", "찹쌀분"), ("후라이", "프라이"),
    ("낫또", "낫토"), ("토르티야", "또띠아"), ("또르띠아", "또띠아"), ("요구르트", "요거트"), ("홀토마토", "토마토홀"), ("통삼겹", "삼겹"),
    ("파우더", "가루"), ("분말", "가루"), ("알배기", "알배추"), ("붉은고추", "홍고추"), ("렌틸콩", "렌즈콩"), ("바닐라에센스", "바닐라익스트랙"),
    ("파슬리가루", "파슬리"), ("시나몬", "계피"), ("멸치다시마", "다시마멸치"),
)
# 이 대표어들은 서로 다른 물건을 한데 묶어 둔 자리라, 이름이 똑같을 때만 같은 말로 본다.
_STRICT_KEYS = {"액젓", "식용유", "피자치즈", "치즈", "감미료", "육수", "초콜릿", "와인", "면", "허브", "빵"}
# 한쪽이 다른 쪽을 품고 있어도 다른 재료인 것 (글에 적힌 이름 기준, 빈칸 없이).
_NOT_SAME = {
    "양상추", "건고추", "마른고추", "베트남고추", "삭힌고추", "고추씨", "배음료", "건표고", "건표고버섯", "말린표고버섯",
    # 간장은 진간장·양조간장만 그냥 「간장」이다. 국간장은 따로 사는 물건이라 있다고 하면 안 된다.
    "국간장", "조선간장", "집간장", "한식간장", "재래간장", "전통간장", "맛간장", "어간장", "만능간장", "회간장", "백간장", "양념간장",
    "가츠오맛간장", "홍게간장", "홍게백간장", "대게백간장",
    "홀그레인머스터드", "디종머스터드", "허니머스터드", "허니머스터드소스", "김밥김", "알배추",
}


def _spell(name):
    s = re.sub(r"[()\[\]{}·,./'\"]", "", normalize_key(name)).lower()
    for a, b in _SPELL:
        s = s.replace(a, b)
    return s


def is_same_word(name, key):
    """글에 적힌 이름과 대표어가 읽는 사람에게 같은 재료로 보이는가.

    철자만 다르거나(계란/달걀) 한쪽이 다른 쪽을 품고 있으면(양조간장/간장, 무염버터/버터) 같다고 본다.
    이름이 아예 다르면(미림/맛술, 현미유/식용유) 화면에 화살표로 내 재료 이름을 같이 보여 준다.
    """
    n, k = normalize_key(name), normalize_key(key)
    if n == k:
        return True
    a, b = _spell(name), _spell(key)
    if not a or not b:
        return False
    if a == b:
        return True
    if key in _STRICT_KEYS or n in _NOT_SAME or a in _NOT_SAME:
        return False
    if a in b or b in a:
        return True
    # 낱자로 풀어 거의 같으면 철자 차이다(샐러리/셀러리, 쭈꾸미/주꾸미). 참깨/통깨처럼 뜻이 다른 것은 여기 못 미친다.
    return difflib.SequenceMatcher(None, unicodedata.normalize("NFD", a), unicodedata.normalize("NFD", b)).ratio() >= 0.83


# 사전에 줄이 따로 있을 뿐 파는 물건도 부르는 말도 하나인 것.
_ONE_THING = (
    {"참치", "참치캔", "캔참치"}, {"명란", "명란젓"}, {"숙주", "숙주나물"}, {"목살", "돼지목살"}, {"케첩", "토마토케첩"},
    {"불고깃감", "소고기불고기감"}, {"코코아파우더", "코코아가루"}, {"생콩가루", "날콩가루"}, {"미역", "자른미역", "불린미역"},
    {"체다슬라이스치즈", "슬라이스체다치즈"}, {"파", "대파"}, {"양파", "햇양파"}, {"코인육수", "멸치코인육수"},
)


def is_same_pair(need, mine):
    """「같음」 표로 이어진 두 재료가 화면에서도 같은 말인가 — 레시피는 `need`, 냉장고에는 `mine`.

    둘 다 냉장고에 **따로 담을 수 있는** 재료라 이름이 똑같을 때만 「있음」이다(2026-12-30 사용자:
    「완전 일치를 안 한다면 대체제식으로」). 애호박 ← 호박, 무염버터 ← 버터, 현미유 ← 식용유는 화살표로 보인다.
    """
    n, m = normalize_key(need), normalize_key(mine)
    return n == m or any(n in g and m in g for g in _ONE_THING)


# ── 줄 하나 읽기 ──────────────────────────────────────────────────────
def _name_of(text):
    """「간수 뺀 천일염 1컵 듬뿍」 → 「간수 뺀 천일염」"""
    t = _LEAD.sub("", text).strip()
    m = _AMOUNT.search(t, 1) if len(t) > 1 else None
    if m:
        t = t[:m.start()]
    t = _PAREN.sub(" ", t)
    return re.sub(r"\s+", " ", t).strip(" :：-–·*.,~=+")


def _short(name, key, alias):
    """배지에 쓸 짧은 이름. 앞의 꾸밈말은 같은 재료를 가리키는 한 떼어 낸다(「간수 뺀 천일염」 → 「천일염」)."""
    if normalize_key(name) == normalize_key(key):
        return key
    tokens = name.split()
    # 「홀그레인 머스터드」「동전 육수」처럼 앞말까지가 한 물건의 이름이면 떼지 않는다 — 떼면 「육수 있음」이 되어 버린다.
    whole = alias.get(normalize_key(name)) == key and not is_same_word(name, key)
    for i in range(len(tokens) - 1, 0 if not whole else len(tokens), -1):
        tail = " ".join(tokens[i:])
        if alias.get(normalize_key(tail)) == key:
            return key if normalize_key(tail) == normalize_key(key) else tail
    # 뒤에 붙은 설명도 뗀다(「양파 작은 것」 → 「양파」, 「대파 흰 부분」 → 「대파」).
    for i in range(1, len(tokens)):
        head = " ".join(tokens[:i])
        if alias.get(normalize_key(head)) == key:
            return key if normalize_key(head) == normalize_key(key) else head
    return name


def _resolve(name, alias):
    """사전에서 찾기. 못 찾으면 붙여 쓴 분량·상태를 떼고 한 번 더. → (다듬은 이름, 대표어 또는 None)"""
    if not name:
        return name, None
    k = resolve_canonical(name, alias)
    if k:
        return name, k
    t = name.strip(" )]}>.*")
    for _ in range(3):
        cut = _HEAD_WORDS.sub("", _TAIL_WORDS.sub("", t).strip()).strip()
        if not cut or cut == t:
            break
        t = cut
        k = resolve_canonical(t, alias)
        if k:
            return t, k
    return name.strip(" )]}>.*"), None


def _read_part(part, alias):
    """줄의 한 조각 → {name, key, alts} 또는 None"""
    found = []
    pieces = [p for p in _ALT.split(part) if p and p.strip()]
    whole = _name_of(part)
    # 「대파/흰부분」처럼 나눠 보니 재료가 아닌 조각이 생기면 통째로 읽는다.
    if len(pieces) > 1:
        for p in pieces:
            n, k = _resolve(_name_of(p), alias)
            if k:
                found.append({"name": _short(n, k, alias), "key": k})
    if not found:
        n, k = _resolve(whole, alias)
        whole = n
        if k:
            found.append({"name": _short(n, k, alias), "key": k})
    if found:
        out, seen = dict(found[0]), {found[0]["key"]}
        alts = []
        for f in found[1:]:
            if f["key"] not in seen:
                seen.add(f["key"])
                alts.append(f)
        if alts:
            out["alts"] = alts
        return out
    return {"name": whole, "key": None} if whole else None


def _is_noise(name):
    """배지로 만들지 않을 이름인가 (사전에 없는 이름에만 묻는다)."""
    k = normalize_key(name)
    if not k or len(k) < 2 or len(k) > 12 or k in _NOT_FOOD:
        return True
    if _WATER.match(k) or re.search(r"(?:물|생수)$", k) and re.search(r"(?:따뜻|미지근|차가|뜨거|끓|찬|정수|시원)", k):
        return True
    if not re.search(r"[가-힣]{2}|[A-Za-z]{4}", k) or re.match(r"\d", k) or re.search(r"(?:용|기준)$", k):
        return True
    # 「백설 육수에는」「노랑 각」「주황 하나씩」 — 재료 이름이 아니라 문장 조각
    if re.search(r"(?:에는|에서|으로|나물의|하나씩|머그컵|종류|류|번호|이|의)$", k) and " " in name or re.match(r"(?:노랑|빨강|주황|초록)", k):
        return True
    if len(name.split()) > 3 or re.search(r"(?:번호|머그컵|종류)$", k):
        return True
    if re.search(r"물$", k) and re.search(r"(?:삶|데칠|데친|불린|절임|밥물|끓|우린|헹)", k):
        return True
    # 「~하게」「~해서」처럼 재료가 아니라 설명으로 끝나는 조각
    return bool(re.search(r"(?:하게|해서|하기|준비|손질|썬것|기준|분량|정도|만큼|가능|없음|사용|제외|이상|이하|인분)$", k))


def build_items(used, detail):
    """(items, detail) — 모듈 설명 참고. `used` 는 저장된 대표어 목록, `detail` 은 분량이 붙은 줄 목록."""
    used = [u for u in dict.fromkeys(str(x).strip() for x in (used or [])) if u]
    detail = [x for x in (detail or []) if str(x).strip()]
    if not detail:
        return [{"name": u, "key": u, "same": True} for u in used], detail

    alias = get_alias_to_canonical()
    links = _links()
    names_of = {}
    for a, k in alias.items():
        names_of.setdefault(k, []).append(a)
    items, by_name, taken = [], {}, set()

    def push(name, key, alts=None):
        nk = normalize_key(name)
        if nk in by_name:                       # 「소금」이 두 줄이어도 배지는 하나
            return
        item = {"name": name, "key": key, "same": is_same_word(name, key)}
        if alts:
            item["alts"] = [{"name": a["name"], "key": a["key"], "same": is_same_word(a["name"], a["key"])} for a in alts]
        by_name[nk] = item
        items.append(item)

    unknown = []      # 사전에 없는 이름 — 자리를 잡아 두고 아래에서 한 번 더 맞춰 본다
    for line in detail:
        body = _GROUP.sub("", _LEAD.sub("", line)).strip() or line
        plain = _PAREN.sub(" ", body)
        for part in (_AND.split(plain) if _AND.search(plain) else [body]):
            r = _read_part(part, alias) if part and part.strip() else None
            if not r:
                continue
            if r["key"]:
                taken.update(x["key"] for x in [r] + (r.get("alts") or []))
                push(r["name"], r["key"], r.get("alts"))
            elif not _is_noise(r["name"]) and normalize_key(r["name"]) not in by_name:
                push(r["name"], r["name"])
                unknown.append(by_name[normalize_key(r["name"])])

    left = [u for u in used if u not in taken and normalize_key(u) not in by_name]
    # 사전에 없는 이름이지만 저장된 재료 중 짝이 있는 것(「9호닭」 ↔ 닭고기) — 글을 읽은 AI 가 그 재료라고 적어 둔 것이다.
    for item in unknown:
        n = normalize_key(item["name"])
        for u in left:
            if any((len(a) >= 2 and a in n) or n.endswith(a) for a in [normalize_key(u)] + names_of.get(u, [])):
                item.update(key=u, same=is_same_word(item["name"], u))
                left.remove(u)
                break

    # 배지에만 있던 재료 → 목록 끝에 이름만 붙인다. 이미 다른 이름으로 적혀 있으면(다진 파 ↔ 대파) 붙이지 않는다.
    flat = [normalize_key(x) for x in detail]
    extra = []
    for u in left:
        if any((t in links.get(u, ()) or u in links.get(t, ())) and t not in used for t in taken):
            continue
        aliases = [normalize_key(u)] + [a for a in names_of.get(u, []) if len(a) >= 2]
        if any(a in f for a in aliases for f in flat):
            continue
        extra.append(u)
        push(u, u)
    return items, detail + extra


def _links():
    try:
        from ingredient_equivalents import get_map
        return get_map()
    except Exception:  # noqa: BLE001 — 표가 없어도 목록은 나와야 한다
        return {}
