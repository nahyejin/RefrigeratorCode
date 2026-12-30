"""냉장고요리 검색어 풀기 — 맞춤법·표기 차이·붙여쓰기를 너그럽게(2026-12-30).

「된장찌게」「떡볶기」「육계장」은 0건, 「돈까스」 78건인데 「돈가스」 265건, 「소고기미역국」 38건인데 「소고기 미역국」 286건이었다.
글자를 그대로만 찾아서다. 여기서 검색어를 정규식 조건으로 바꾼다.

  1) 군더더기 말(레시피·만드는법·요리…)은 뺀다. 붙어 있어도(「두부요리」) 뗀다.
  2) 낱말 **안의** 표기 차이도 바꿔 본다(계란찜↔달걀찜, 찌게→찌개).
  3) 제목에 띄어 쓴 것도 찾는다(소고기미역국 → 「소고기 미역국」).
  4) 그래도 결과가 몇 건 안 되면 `broad=True` 로 — 재료 사전의 같은 뜻 이름까지 찾고, 붙은 말을 재료+요리로 가르고
     (참치마요덮밥 → 참치 + 마요덮밥), 꾸밈말을 뺀다.
     사전 이름을 처음부터 쓰면 안 된다 — 사전은 「무생채 → 무」「냉면 → 면」「송편 → 떡」처럼 **재료로 볼 때** 같은 것이라
     「무생채」를 찾으면 「무」가 든 11,181건이 나왔다(2026-12-30). 늘 같이 찾을 진짜 같은 말은 SPELLINGS 에 적는다.
  5) 한 글자(무·배·파·전)와 헷갈리는 말(가지 ↔ 「3가지」, 배추 ↔ 양배추)은 요리 이름·재료 칸에서만, 뜻이 다른 글자를 걸러 찾는다.
  6) 한 건도 없으면 가장 비슷한 이름으로 고쳐 본다(`Speller` — 댄장찌개 → 된장찌개).

찾는 곳(scope): all = 제목 + 요리 이름(AI 가 뽑아 둔 recipe_name) + 재료, title = 제목 + 요리 이름, name = 요리 이름.
"""
import re
from collections import Counter

MAX_TERMS = 5
MAX_VARIANTS = 12

STOPWORDS = {
    '레시피', '레서피', '황금레시피', '만들기', '만드는', '만드는법', '만드는방법', '만들', '끓이는', '끓이는법', '하는법', '볶는법', '굽는법',
    '요리', '요리법', '방법', '법', '음식', '메뉴', '추천', '맛있는', '맛있게', '맛있는법', '하는', '잘',
}
# 결과가 적을 때만 빼는 말 — 평소에는 뜻이 있다(「아이 반찬」)
SOFT_WORDS = {
    '간단', '간단한', '간단하게', '간편한', '초간단', '쉬운', '쉽게', '빠른', '빨리', '반찬', '밑반찬', '저녁', '아침', '점심', '야식', '간식', '안주',
    '집밥', '자취', '자취생', '혼밥', '남은', '먹다남은', '얼큰한', '시원한', '매콤한', '달콤한', '바삭한', '부드러운', '건강한', '따뜻한',
}
SUFFIXES = ('황금레시피', '만드는방법', '만드는법', '끓이는법', '레시피', '만들기', '요리법', '요리')

# 같은 말의 다른 표기. 낱말 **일부**에 들어 있어도 서로 바꿔 찾는다.
SPELLINGS = [
    ('찌개', '찌게'), ('떡볶이', '떡볶기', '떡뽁이', '떡복이', '떡뽁기', '떡복기'), ('볶음', '복음'), ('돈가스', '돈까스', '돈카츠', '돈까츠', '돈가츠'),
    ('까르보나라', '카르보나라'), ('계란', '달걀'), ('주꾸미', '쭈꾸미', '쭈구미'), ('육개장', '육계장'), ('오므라이스', '오무라이스'),
    ('닭볶음탕', '닭도리탕'), ('스파게티', '스파게띠', '파스타'), ('소고기', '쇠고기'), ('어묵', '오뎅'), ('제육', '재육'), ('소시지', '소세지'),
    ('케첩', '케찹', '케챱'), ('카레', '커리'), ('샤브샤브', '샤부샤부'), ('리조또', '리소토', '리조토'), ('또띠아', '토르티야', '또띠야', '토르티아', '또르띠아'),
    ('고로케', '크로켓', '고로게'), ('케이크', '케익', '케잌'), ('초콜릿', '초콜렛', '초코렛'), ('크루아상', '크로와상'), ('바게트', '바게뜨'),
    ('깍두기', '깍뚜기', '깍뚝이'), ('장아찌', '짱아찌', '장아치'), ('겉절이', '겉저리'), ('무침', '묻힘'), ('짜장', '자장'), ('설렁탕', '설농탕'),
    ('도넛', '도너츠', '도너스'), ('브로콜리', '브로컬리'), ('야채', '채소'), ('후라이', '프라이'), ('팬케이크', '핫케이크', '팬케익', '핫케익'),
    ('만두국', '만둣국'), ('순대국', '순댓국'), ('북어국', '북엇국'), ('무국', '뭇국'), ('감자국', '감잣국'), ('고기국', '고깃국'), ('배추국', '배춧국'),
    ('김치국', '김칫국'), ('시래기국', '시래깃국'), ('우거지국', '우거짓국'), ('프렌치토스트', '프랜치토스트'), ('비프스튜', '비프스투'),
    ('가라아게', '카라아게', '가라야게'), ('김치볶음밥', '김볶밥'), ('뇨끼', '뇨키'), ('라자냐', '라자니아'), ('마라샹궈', '마라상궈'), ('밀푀유', '밀페유', '밀피유'),
    ('부침개', '부침게'), ('찹쌀', '찹살'), ('떡갈비', '떡깔비'), ('베이글', '배이글'), ('샐러드', '셀러드', '사라다'), ('수제비', '수재비'),
    ('낙지', '낚지'), ('콩국수', '콩국시'), ('스테이크', '스테이끼', '스테잌'), ('버터', '빠다'),
    # 이름이 둘인 것(2026-12-30, 실제 제목에 둘 다 쓰이는 것만 — 사전 대신 여기서 늘 같이 찾는다)
    ('알리오올리오', '알리올리오'), ('마늘쫑', '마늘종'), ('아귀', '아구'), ('모짜렐라', '모차렐라', '모짜랠라'), ('잼', '쨈'), ('스프', '수프'),
    ('꼬치', '꼬지'), ('전자레인지', '전자렌지'), ('la갈비', 'LA갈비', '엘에이갈비'), ('요거트', '요구르트', '요거드'), ('파절이', '파채무침'),
    ('머스터드', '머스타드'), ('바베큐', '바비큐'), ('코울슬로', '콜슬로', '코우슬로'), ('에그인헬', '샥슈카'), ('오코노미야끼', '오코노미야키'),
    ('야끼소바', '야키소바'), ('스키야키', '스끼야끼'), ('데리야끼', '데리야키'), ('타코야끼', '타코야키'), ('포카치아', '포카챠'),
    ('라따뚜이', '라타투이'), ('휘낭시에', '피낭시에'), ('참치캔', '캔참치'), ('알배추', '알배기배추', '알배기'), ('크래미', '크레미', '게맛살', '맛살'),
    ('진미채', '오징어채'), ('올리브유', '올리브오일'), ('메밀국수', '메밀소바', '메밀면', '모밀', '소바'), ('고구마순', '고구마줄기'), ('닭날개', '닭윙'),
    ('낫토', '나또'), ('돌나물', '돗나물'), ('총각김치', '알타리김치'), ('콩자반', '콩조림', '콩장'), ('까나페', '카나페'), ('브루스케타', '부르스케타'),
    ('쌈무', '무쌈'), ('그라탕', '그라탱'), ('토달볶', '토마토달걀볶음', '토마토계란볶음'), ('무말랭이', '무우말랭이'), ('닭개장', '닭계장'),
    ('볶음우동', '야끼우동'), ('간계밥', '간장계란밥'), ('오나오', '오버나이트오트밀'), ('두쫀쿠', '두바이쫀득쿠키'), ('콜리플라워', '컬리플라워'),
    ('명절음식', '설날음식', '추석음식', '설음식', '차례음식'), ('집들이', '손님초대', '손님상'), ('저탄고지', '키토'), ('나초', '나쵸'),
    ('매쉬드포테이토', '메쉬드포테이토', '매시드포테이토'), ('팟타이', '파타이'), ('동그랑땡', '고기완자'),
]
# 그 말이 다른 말의 조각일 때 빼는 글자 — 낱말: (앞에 오면 안 되는 글자들, 뒤에 오면 안 되는 말들). 2026-12-30 제목 48,874개에서 세어 정함.
_GUARD = {
    # 한 글자 — 요리 이름과 재료 칸에서만 찾는다
    '무': ('나스열', '침|화과|쳐|설탕|염|가당'), '배': ('담', '추|춧|기|터|달'), '파': ('양스소마짜', '스타|슷|프리|래|마산|이|인애플|르|니니|운드|치|우더'),
    '김': ('', '치|칫|장|강우'), '굴': ('', '소스|림|비'), '콩': ('땅', '나물'), '감': ('', '자|바스|태|칠맛|동|튀'), '밤': ('', '호박'),
    '게': ('하있맛멍르쉽드롭', '티|트|된|르|맛살'), '묵': ('어', '은'), '쑥': ('', '갓'), '햄': ('', '버거|벅'), '빵': ('', '가루|칼'), '꿀': ('', '팁|맛|조합'),
    '소': ('채미청', '(?!고기|불고기|갈비|머리|곱창|꼬리|막창|대창|등심|안심|양지)'),
    '마': ('가-힣', '(?!구이|즙|전|무침|죽|덮밥|장아찌| |$)'), '차': ('라', '돌|지|슈|즈|가|전|이|예|례'), '회': ('', '오리'),
    '떡': ('', '갈비'), '밥': ('', '없|솥|도둑|새우'), '면': ('', '역|접'), '국': ('중한태영외', '수|물|자|산|내|민|간장|식|인|가'),
    '전': ('오완충', '자|골|분|복|문|부|통|용|체|날|국|현|주|병|어|기|갱|에'), '죽': ('반', '순|염|이|통'), '찜': ('', '질|기'), '탕': ('탕라설', '수|후|종|탕|이'),
    '쌈': ('', '장|무'), '쌀': ('', '국수'),
    # 두 글자 이상
    '배추': ('양', ''), '상추': ('양', ''), '고추': ('', '장|참치|냉이|기름'), '새우': ('', '젓'), '참치': ('', '액|진국'), '감자': ('', '전분|탕|당면'),
    '조기': ('건', '입학|교육|마감|품절'), '토란': ('알', ''), '라면': ('이', ''), '오리': ('회', '엔탈|지널|온'), '두유': ('', '제조기|메이커'), '곱창': ('', '김'),
    '살구': ('', '이'), '고래': ('', '잇|사'), '소라': ('이', ''), '도미': ('', '나|노'), '튀김': ('', '가루|기'), '알탕': ('', '수육'), '카레': ('', '가루'),
    '맥주': ('', ' ?안주'), '와인': ('', ' ?안주'), '소주': ('', ' ?안주'), '치킨': ('', '스톡|무'), '수제비': ('', ' ?반죽'), '피자': ('', ' ?치즈| ?소스'), '우동': ('새', '그랑'), '육전': ('수', '골'), '떡국': ('', '떡'),
}
# 이 말로 시작하면 앞 글자도 본다 — 「배추전」 ≠ 양배추전
_HEAD_GUARD = {'배추': '양', '상추': '양', '토란': '알'}
# 끝 글자 뒤에 오면 다른 말이 되는 글자(「김치 전자레인지」 ≠ 김치전, 「무 국물」 ≠ 무국)
_TAIL_GUARD = {'전': '자골분복문통부용체날국현주', '국': '물수자산내민가', '탕': '수후종', '죽': '순염이', '찜': '질닭', '면': '역', '밥': '상솥'}


def _esc(s):
    return re.sub(r'([.^$*+?()\[\]{}|\\])', r'\\\1', s)


def spell_variants(word):
    """낱말 안의 표기를 바꾼 이름들(자기 자신이 맨 앞)."""
    out = [word]
    for group in SPELLINGS:
        for base in list(out):
            # 긴 표기부터 — 「까르보나라」 안의 「까르보」 를 먼저 바꾸면 「까르보나라나라」 가 된다
            hit = next((m for m in sorted(set(group), key=len, reverse=True) if m in base), None)
            if not hit:
                continue
            for other in group:
                v = base.replace(hit, other)
                if v not in out and len(out) < MAX_VARIANTS:
                    out.append(v)
    return out


def _strip_suffix(word):
    for s in SUFFIXES:
        if word.endswith(s) and len(word) - len(s) >= 2:
            return word[:-len(s)]
    return word


def _aliases(word, a2c, groups):
    """재료 사전의 같은 뜻 이름 — 짧은 것부터 몇 개만."""
    canon = a2c.get(word)
    if not canon:
        return []
    return ([canon] + sorted(groups.get(canon, ()), key=len))[:6]


def _guarded(name):
    """낱말 하나 → 정규식. 다른 말의 조각이면 걸리지 않게 앞뒤 글자를 본다."""
    if name == '가지':  # 「3가지 재료」「여러 가지」
        return '(?<![0-9한두세네러섯곱덟몇])(?<![0-9한두세네러섯곱덟몇] )가지'
    behind, ahead = _GUARD.get(name, ('', ''))
    if not ahead and len(name) > 1 and name[-1] in _TAIL_GUARD:   # 「감자전」 ≠ 감자전분, 「김치전」 ≠ 김치전골
        ahead = '[' + _TAIL_GUARD[name[-1]] + ']'
    if not behind:
        behind = next((b for head, b in _HEAD_GUARD.items() if name.startswith(head)), '')
    if ahead.startswith('(?!'):        # 뒤에 **와야만** 하는 말
        ahead = '(?=' + ahead[3:]
    elif ahead:
        ahead = f'(?!{ahead})'
    return (f'(?<![{behind}])' if behind else '') + _esc(name) + ahead


def _names(word, a2c, groups, alias):
    names = []
    for v in spell_variants(word):
        for n in [v] + (_aliases(v, a2c, groups) if alias else []):
            if n not in names:
                names.append(n)
    return names[:MAX_VARIANTS]


def pattern_of(names):
    """이름들 → 정규식 하나. 세 글자 이상 한글은 띄어 쓴 것도 찾고, 다른 말의 조각이면 뺀다(_GUARD)."""
    names = list(dict.fromkeys(v for n in names for v in spell_variants(n)))[:MAX_VARIANTS * 2]
    parts = []
    for n in names:
        parts.append(_guarded(n))
        if len(n) >= 3 and re.fullmatch(r'[가-힣]+', n):
            strict = _guarded(n)
            parts.append(strict.replace(n, n[:2] + ''.join(' ?' + ch for ch in n[2:])))
    return '|'.join(parts)


def _alternatives(word, a2c, groups, alias):
    """낱말 하나 → [(찾을 칸, 정규식), …] 중 하나만 맞으면 된다. 칸: text(범위대로) / name(요리 이름) / ing(재료 칸에 그 재료가 따로 있음)."""
    names = _names(word, a2c, groups, alias)
    if len(word) > 1:
        return [('text', pattern_of(names))]
    return [('name', pattern_of(names)), ('ing', '(^|,) *(' + '|'.join(_esc(n) for n in names) + ') *(,|$)')]


def _split(word, a2c):
    """붙은 말을 (재료, 나머지)로. 가장 긴 재료 이름을 앞에서 찾는다. 못 가르면 None."""
    if len(word) < 4:
        return None
    for i in range(len(word) - 2, 1, -1):
        head, tail = word[:i], word[i:]
        if head in a2c or any(v in a2c for v in spell_variants(head)):
            return head, tail
    return None


def words_of(keyword):
    raw = [w for w in re.split(r'[\s,()\[\]/·+&]+', (keyword or '').strip()) if w]
    words = [_strip_suffix(w) for w in raw if w not in STOPWORDS] or raw
    return list(dict.fromkeys(words))[:MAX_TERMS]


def plan(keyword, a2c, groups, broad=False):
    """검색어 → 낱말마다 [가지, …]. 가지 = [(칸, 정규식)의 목록, …](한 가지 안은 모두, 가지끼리는 하나만). 낱말끼리는 모두."""
    words = words_of(keyword)
    if broad:
        words = [w for w in words if w not in SOFT_WORDS] or words
    out = []
    for w in words:
        ways = [[alt] for alt in _alternatives(w, a2c, groups, broad)]
        pair = _split(w, a2c) if broad else None
        if pair:
            left, right = (_alternatives(p, a2c, groups, True) for p in pair)
            ways += [[a, b] for a in left for b in right]
        out.append(ways)
    return out


def to_sql(planned, scope='all'):
    """(조건 목록, 값 목록). 조건끼리는 AND."""
    title = "CONCAT(title, ' ', IFNULL(recipe_name, ''))"
    text = {'all': "CONCAT(title, ' ', IFNULL(recipe_name, ''), ' ', IFNULL(used_ingredients, ''))", 'title': title, 'name': "IFNULL(recipe_name, '')"}[scope]
    column = {'text': text, 'name': "IFNULL(recipe_name, '')", 'ing': "IFNULL(used_ingredients, '')"}
    clauses, params = [], []
    for ways in planned:
        if scope != 'all':
            ways = [w for w in ways if all(col != 'ing' for col, _p in w)] or [[('text', '$^')]]
        clauses.append('(' + ' OR '.join('(' + ' AND '.join(f'{column[c]} REGEXP %s' for c, _p in w) + ')' for w in ways) + ')')
        params += [p for w in ways for _c, p in w]
    return clauses, params


def _jamo(s):
    out = []
    for ch in s:
        c = ord(ch) - 0xAC00
        if 0 <= c < 11172:
            out += [('c', c // 588), ('v', c % 588 // 28)] + ([('t', c % 28)] if c % 28 else [])
        else:
            out.append(ch)
    return out


def _distance(a, b, limit):
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        if min(cur) > limit:
            return limit + 1
        prev = cur
    return prev[-1]


class Speller:
    """실제 제목·요리 이름에 나온 말로 오타를 고친다. 우리 글 어디에도 없는 낱말만 건드린다."""

    def __init__(self, titles, names):
        self.blob = '\n'.join(re.sub(r'\s+', '', t) for t in list(titles) + list(names) if t).lower()
        vocab = Counter(re.sub(r'\s+', '', n) for n in names if n)
        words = Counter(w for t in titles if t for w in re.findall(r'[가-힣]{2,}', t))
        self.vocab = {w: c for w, c in vocab.items() if c >= 2 and re.fullmatch(r'[가-힣]{2,12}', w)}
        for w, c in words.items():
            if c >= 10 and len(w) <= 8:
                self.vocab[w] = max(c, self.vocab.get(w, 0))
        self.jamo = {}

    def count(self, word):
        return max(self.blob.count(v.lower()) for v in spell_variants(re.sub(r'\s+', '', word)))

    def _closest(self, word):
        if not re.fullmatch(r'[가-힣]{2,12}', word):
            return None
        mine = _jamo(word)
        limit = 1 if len(mine) <= 6 else 2
        best = None
        for w, c in self.vocab.items():
            if abs(len(w) - len(word)) > 1 or not set(w) & set(word):
                continue
            theirs = self.jamo.get(w) or self.jamo.setdefault(w, _jamo(w))
            if abs(len(theirs) - len(mine)) > limit:
                continue
            d = _distance(mine, theirs, limit)
            if d <= limit and (best is None or (d, -c) < best[0]):
                best = ((d, -c), w)
        return best and best[1]

    def correct(self, keyword):
        """고친 검색어, 고칠 것이 없으면 None."""
        words = words_of(keyword)
        fixed = [w if self.count(w) else (self._closest(w) or w) for w in words]
        return ' '.join(fixed) if fixed != words else None
