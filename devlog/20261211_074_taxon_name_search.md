# 074. Taxon 이름 검색 (`search_taxa`) + 패키지 규약 (v0.3.14)

**날짜:** 2026-12-11
**유형:** feat

## 배경

SCODA에는 이름으로 taxon 을 찾는 수단이 없었다. PaperMeister 어시스턴트는 trilobita `genera_list`(약 900 KB)를 받아
캐시해 두고 `scoda_genus(name)` 프록시로 찾았다. 사용자 결정: 엔진에 넣고, 패키지마다 taxon 이름 검색을 표준화한다.

조사 결과 12개 데이터 패키지가 모두 trilobase 스키마(`taxon`, `assertion`, `taxon_detail` 쿼리)를 공유한다.
그래서 패키지 쪽에 새 쿼리를 넣는 대신 엔진이 그 표를 직접 읽고, 표의 모양을 규약으로 정했다.

## 변경

- `scoda_engine/taxon_search.py` (새 모듈):
  - 이름 접기: 대소문자, 악센트, `ä→ae/a`, `ß→ss`, 합자, 라틴 글자와 닮은 키릴·그리스 글자, 문장부호를 모두 무시한다.
  - DB 파일(mtime, size)별로 접은 이름 색인을 캐시한다.
  - `exact` / `prefix` / `contains` / `auto` 일치 방식.
  - `SYNONYM_OF` assertion 으로 `synonym_of`·`synonyms` 를 붙인다. 같은 쌍은 한 번만.
  - `taxon_detail` 쿼리가 있으면 결과에 `detail` 힌트를 붙인다.
- MCP 기본 도구 `search_taxa(name, package?, rank?, match?, valid_only?, limit?)`. 기본 도구는 9개가 됐다.
  - `package` 를 빼면 모든 데이터 패키지를 검색하고, 규약 밖 패키지는 `not_searchable` 로 알린다.
  - `auto` 에서 한 패키지라도 정확히 맞으면 다른 패키지의 앞부분 일치는 뺀다.
  - 잘못된 입력은 traceback 없이 `{"error"}` 로 돌려준다.
- 웹 API `GET /api/{package}/taxa/search?q=&rank=&match=&valid_only=&limit=`. 잘못된 입력은 400, 규약 밖 패키지는 404.
- 규약 문서 `docs/TAXON_SEARCH.md`·`.ko.md`: 필수·선택 칼럼, 이명 방향(junior → senior), 접기·일치 규칙, 패키지 빌드 점검표.
  - mkdocs nav, MCP_GUIDE(en/ko) 9번 도구, API_REFERENCE 에 반영.

## 검증

- 테스트 368 passed (+29 `tests/test_taxon_search.py`, 기본 도구 수 9).
- 실제 패키지 사본 13개로 로컬 확인:
  - `pharetra` → brachiopoda Pharetra (BOLTON 1798, is_valid 0, synonym_of Lingula).
  - Lingula 의 synonyms 4개, `snajdria` → Šnajdria, `didymograpt` → prefix 일치.
  - paleocore 는 `not_searchable`. 12개 패키지 검색은 첫 호출 0.16 s, 캐시 후 0.01 s 미만.

## 데이터 문제 (trilobase 쪽, 미수정)

검색이 결과를 보여 주지만 패키지에서 고쳐야 하는 것들이다.
- trilobita 에 `Kloucekia`/`Kloučekia` 중복.
- brachiopoda 에 키릴 글자가 섞인 이름 7개.
- mollusca 에 `Pfluckeria`/`Pflückeria` 중복.
- 여러 패키지에 `P.`, `=`, `scope:` 같은 잔여물 taxon.
