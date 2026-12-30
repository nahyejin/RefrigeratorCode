"""냉장고요리 검색어 풀기 — 맞춤법·표기 차이·붙여쓰기를 너그럽게(2026-12-30).

「된장찌게」「떡볶기」「육계장」은 0건, 「돈까스」 78건인데 「돈가스」 265건, 「소고기미역국」 38건인데 「소고기 미역국」 286건이었다.
글자를 그대로만 찾아서다. 여기서 검색어를 정규식 조건으로 바꾼다.

  1) 군더더기 말(레시피·만드는법·요리…)은 뺀다. 붙어 있어도(「두부요리」) 뗀다.
  2) 낱말 **안의** 표기 차이도 바꿔 본다(계란찜↔달걀찜, 찌게→찌개).
  3) 제목에 띄어 쓴 것도 찾는다(소고기미역국 → 「소고기 미역국」).
  4) 그래도 결과가 몇 건 안 되면 `broad=True` 로 — 붙은 말을 재료+요리로 가르고(참치마요덮밥 → 참치 + 마요덮밥), 꾸밈말을 뺀다.
"""
import re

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
    ('찌개', '찌게'), ('떡볶이', '떡볶기', '떡뽁이', '떡복이'), ('볶음', '복음'), ('돈가스', '돈까스', '돈카츠', '돈까츠', '돈가츠'),
    ('까르보나라', '카르보나라'), ('계란', '달걀'), ('주꾸미', '쭈꾸미', '쭈구미'), ('육개장', '육계장'), ('오므라이스', '오무라이스'),
    ('닭볶음탕', '닭도리탕'), ('스파게티', '스파게띠', '파스타'), ('소고기', '쇠고기'), ('어묵', '오뎅'), ('제육', '재육'), ('소시지', '소세지'),
    ('케첩', '케찹', '케챱'), ('카레', '커리'), ('샤브샤브', '샤부샤부'), ('리조또', '리소토', '리조토'), ('또띠아', '토르티야', '또띠야', '토르티아', '또르띠아'),
    ('고로케', '크로켓', '고로게'), ('케이크', '케익', '케잌'), ('초콜릿', '초콜렛', '초코렛'), ('크루아상', '크로와상'), ('바게트', '바게뜨'),
    ('깍두기', '깍뚜기'), ('장아찌', '짱아찌', '장아치'), ('겉절이', '겉저리'), ('무침', '묻힘'), ('짜장', '자장'), ('설렁탕', '설농탕'),
    ('도넛', '도너츠', '도너스'), ('브로콜리', '브로컬리'), ('야채', '채소'), ('후라이', '프라이'), ('팬케이크', '핫케이크', '팬케익', '핫케익'),
    ('만두국', '만둣국'), ('순대국', '순댓국'), ('북어국', '북엇국'), ('무국', '뭇국'), ('감자국', '감잣국'), ('고기국', '고깃국'), ('배추국', '배춧국'),
    ('김치국', '김칫국'), ('시래기국', '시래깃국'), ('우거지국', '우거짓국'), ('프렌치토스트', '프랜치토스트'), ('비프스튜', '비프스투'),
    ('가라아게', '카라아게', '가라야게'), ('김치볶음밥', '김볶밥'), ('뇨끼', '뇨키'), ('라자냐', '라자니아'), ('마라샹궈', '마라상궈'), ('밀푀유', '밀페유', '밀피유'),
    ('부침개', '부침게'), ('찹쌀', '찹살'), ('떡갈비', '떡깔비'), ('베이글', '배이글'), ('샐러드', '셀러드', '사라다'), ('수제비', '수재비'),
    ('낙지', '낚지'), ('콩국수', '콩국시'), ('스테이크', '스테이끼', '스테잌'), ('버터', '빠다'),
]
# 띄어쓰기를 넘어 찾을 때 뒤에 오면 다른 말이 되는 글자(「김치 전자레인지」 ≠ 김치전, 「무 국물」 ≠ 무국)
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


def _pattern(word, a2c, groups):
    names = []
    for v in spell_variants(word):
        for n in [v] + _aliases(v, a2c, groups):
            if n not in names:
                names.append(n)
    return pattern_of(names[:MAX_VARIANTS])


def pattern_of(names):
    """이름들 → 정규식 하나. 세 글자 이상 한글은 띄어 쓴 것도 찾고, 한 글자(전·국·죽)는 다른 말의 첫 글자를 뺀다."""
    names = list(dict.fromkeys(v for n in names for v in spell_variants(n)))[:MAX_VARIANTS * 2]
    parts = []
    for n in names:
        guard = _TAIL_GUARD.get(n)
        parts.append(_esc(n) + (f'(?![{guard}])' if guard else ''))
        if len(n) >= 3 and re.fullmatch(r'[가-힣]+', n):
            loose = n[:2] + ''.join(' ?' + ch for ch in n[2:])
            guard = _TAIL_GUARD.get(n[-1])
            parts.append(loose + (f'(?![{guard}])' if guard else ''))
    return '|'.join(parts)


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


def build(keyword, a2c, groups, column, broad=False):
    """(조건 목록, 값 목록). 조건끼리는 AND."""
    words = words_of(keyword)
    if broad:
        words = [w for w in words if w not in SOFT_WORDS] or words
    clauses, params = [], []
    for w in words:
        clause, vals = f'{column} REGEXP %s', [_pattern(w, a2c, groups)]
        pair = _split(w, a2c) if broad else None
        if pair:
            clause = f'({column} REGEXP %s OR ({column} REGEXP %s AND {column} REGEXP %s))'
            vals += [_pattern(p, a2c, groups) for p in pair]
        clauses.append(clause)
        params += vals
    return clauses, params


def broad_differs(keyword, a2c):
    """넓혀 봐야 달라질 게 있는지 — 없으면 두 번 찾지 않는다."""
    words = words_of(keyword)
    return any(w in SOFT_WORDS for w in words) and len(words) > 1 or any(_split(w, a2c) for w in words)
