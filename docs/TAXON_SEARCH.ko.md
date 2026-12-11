# Taxon 이름 검색 규약

엔진 0.3.14부터 SCODA Engine은 이 규약을 따르는 패키지에서 taxon을 이름으로 찾을 수 있다.

- **MCP:** 기본 도구 `search_taxa`. `package`를 빼면 모든 패키지를 검색한다.
- **웹 API:** `GET /api/{package}/taxa/search?q=<이름>`.

패키지가 따로 쿼리나 도구를 넣을 필요는 없다. 엔진이 아래 표를 직접 읽는다.

## 필수: `taxon` 표

| 칼럼 | 타입 | 필수 | 뜻 |
|---|---|---|---|
| `id` | INTEGER | 예 | taxon id. 다른 쿼리의 `taxon_id`로 쓰는 값 |
| `name` | TEXT | 예 | 발표된 그대로의 이름(`Šnajdria`). 저자·연도는 넣지 않는다 |
| `rank` | TEXT | 예 | `Genus`, `Family`, `Order` … (`rank` 필터는 대소문자 무시) |
| `author` | TEXT | 아니오 | 저자 |
| `year` | TEXT | 아니오 | 발표 연도(`1941a`처럼 글자가 붙어도 된다) |
| `year_suffix` | TEXT | 아니오 | |
| `is_valid` | INTEGER | 아니오 | `1` 유효, `0` 무효(하위 이명, nomen nudum 등). `valid_only`가 `0`을 뺀다 |
| `is_placeholder` | INTEGER | 아니오 | 구조용 자리 표시(예: "Uncertain")면 `1` |
| `family` | TEXT | 아니오 | |
| `temporal_code` | TEXT | 아니오 | |

선택 칼럼은 있으면 결과에 함께 나온다. 그 밖의 칼럼은 쓰지 않는다.

**`name`에는 taxon 이름 하나만 넣는다.** 검색은 대소문자·악센트·문장부호를 무시하지만, 다음 데이터 문제까지 고쳐 주지는 못한다.

- **약어·파서 잔여물:** `P.`, `=`, `scope:`, `Cryptostomata.]`, `uncertain),` 같은 행은 엉뚱한 taxon이 된다. 넣지 않는다.
- **철자 변형:** `Kloucekia`와 `Kloučekia`는 검색에서 같은 이름이지만, 행이 둘이면 둘 다 결과에 나온다. 이름당 한 행만 둔다. 진짜 철자 변형은 `SPELLING_OF` assertion으로 기록한다.
- **닮은 글자:** 라틴 글자처럼 보이는 키릴·그리스 글자(`Tetratоmia`의 키릴 `о`)는 검색에서는 라틴 글자로 본다. 하지만 다른 도구는 그렇게 보지 않는다. 이름은 라틴 글자로만 저장한다. 모든 이름이 `^[A-Za-zÀ-ÿĀ-žŠšŽž .()-]+$`에 맞는지 확인하면 대부분 잡힌다.

## 선택: 이명 관계 (`assertion` 표)

`assertion` 표에 `subject_taxon_id`, `predicate`, `object_taxon_id`가 있으면, 각 결과에 두 목록이 붙는다. `predicate`가 `SYNONYM_OF`인 행에서 만든다.

- `synonym_of`: 이 taxon이 하위 이명으로 딸린 이름
- `synonyms`: 이 taxon의 하위 이명들

항목은 `{id, name, synonym_type?}`이다. 표에 `synonym_type` 칼럼이 있으면 그 값이 함께 나온다(`j.s.s.`, `j.o.s.`, `suppressed` 등).

**방향:** 주어는 항상 하위 이명, 목적어는 선순위 이름이다. 예: *Pharetra SYNONYM_OF Lingula*. Treatise의 "Lingula [=Pharetra]"는 `subject = Pharetra, object = Lingula`로 넣는다. 하위 이명은 `is_valid = 0`이다.

같은 쌍을 여러 참고문헌이 주장하면 한 번만 나온다.

## 선택: `taxon_detail` named query

`ui_queries`에 `taxon_id`를 받는 `taxon_detail` 쿼리가 있으면, 결과마다 다음이 붙는다.
`"detail": {"query": "taxon_detail", "params": {"taxon_id": <id>}}`
LLM은 이것을 그대로 `execute_named_query`에 넘기면 된다.

## 이름 접기(folding)

검색어와 저장된 이름은 접은 형태가 하나라도 같으면 일치한다. 접는 방법은 다음과 같다.

- 대소문자를 무시한다.
- 악센트 등 발음 구별 기호를 뗀다: `Šnajdria` = `snajdria`, `Kloučekia` = `kloucekia`.
- `ä ö ü`는 `ae oe ue`와도, `a o u`와도 맞는다: `Müller` = `Mueller` = `Muller`.
- 그 밖의 글자는 풀어 쓴다: `ß` = `ss`, `æ` = `ae`, `œ` = `oe`, `ø` = `o`, `ł` = `l`.
- 라틴 글자처럼 보이는 키릴·그리스 글자는 그 라틴 글자로 본다.
- 문장부호와 겹친 공백은 공백 하나로 본다: `Aulacopleura (Paraaulacopleura)` = `aulacopleura paraaulacopleura`.

## 일치 방식

| `match` | 규칙 |
|---|---|
| `auto` (기본) | 정확히 같은 이름. 없으면 검색어로 시작하는 이름. 여러 패키지를 검색할 때는 한 패키지라도 정확히 맞으면 다른 패키지의 앞부분 일치는 뺀다 |
| `exact` | 접은 이름이 접은 검색어와 같다 |
| `prefix` | 접은 이름이 접은 검색어로 시작한다 |
| `contains` | 접은 이름에 접은 검색어가 들어 있다 |

정렬 순서는 정확히 맞는 이름, 짧은 이름, 이름 순이다. `limit`은 기본 20, 최대 200이다. `total`은 전체 일치 수이고, 잘렸으면 `truncated: true`가 붙는다.

## 응답

MCP `search_taxa`의 응답 예:

```json
{
  "query": "pharetra",
  "match": "exact",
  "searched": ["brachiopoda", "bryozoa", "...", "trilobita"],
  "total": 1,
  "results": [
    {"package": "brachiopoda", "id": 6, "name": "Pharetra", "rank": "Genus",
     "author": "BOLTON", "year": "1798", "is_valid": 0,
     "synonym_of": [{"id": 1, "name": "Lingula", "synonym_type": "j.s.s."}],
     "synonyms": [],
     "detail": {"query": "taxon_detail", "params": {"taxon_id": 6}}}
  ]
}
```

- `taxon` 표가 없는 패키지는 `not_searchable`에 나온다.
- 웹 API는 패키지 하나에 대해 `{match, total, results}`를 돌려준다. 결과에 `package` 필드는 없다.
- 오류:
  - 문자·숫자가 없는 이름이나 알 수 없는 `match`는 MCP에서 `{"error": …}`, 웹 API에서 400이다.
  - 규약을 따르지 않는 패키지를 지정하면 MCP에서 오류, 웹 API에서 404다.

## 패키지 빌드 점검표

- [ ] `taxon(id, name, rank)`가 있다. `is_valid`가 채워져 있다(하위 이명은 0).
- [ ] `name`에는 이름만 있다. 저자·연도·괄호·약어·파서 잔여물이 없다.
- [ ] 이름은 라틴 글자로만 되어 있다(닮은 키릴·그리스 글자 없음).
- [ ] 이름당 한 행이다. 철자 변형은 두 번째 유효 taxon이 아니라 assertion으로 기록한다.
- [ ] `SYNONYM_OF`는 하위 이명 → 선순위 이름 방향이다.
- [ ] `ui_queries`에 `taxon_detail(taxon_id)`가 있다.
