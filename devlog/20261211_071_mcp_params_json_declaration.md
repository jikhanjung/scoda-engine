# 071. MCP named query: params_json을 선언으로 처리

**날짜:** 2026-12-11
**유형:** fix

## 문제

trilobase 세션이 paleocore 0.1.3/0.1.4의 파라미터 있는 쿼리(`country_regions`, `country_detail` 등 8개)를
MCP로 부르면 `'list' object is not a mapping` 으로 실패한다고 보고했다.

`params_json` 은 쿼리 파라미터 **선언**이다 — 이름 목록(`["country_id"]`) 또는 이름→타입(`{"country_name": "text"}`).
웹 API(`app.py` `_execute_query`)는 선언된 이름 중 빠진 것을 `None` 으로 채운다. MCP의
`_execute_named_query_internal` 은 이를 기본값 dict 로 보고 `{**db_params, **params}` 로 병합했다:

- 목록 형식: `TypeError` (paleocore 쿼리 8개 실패).
- 사전 형식: 파라미터를 빼면 타입 이름 `"text"` / `"integer"` 가 값으로 들어갔다.

(백서 `SCODA_WHITEPAPER.md` 의 스키마 주석은 "Default parameters" 라고 되어 있지만, 실제 패키지와 뷰어는 선언으로 쓴다.)

## 변경

`scoda_engine/mcp_server.py`: 웹 API와 같게 — 선언된 이름(목록 항목 또는 사전 키)마다 `setdefault(name, None)`.
JSON이 아니거나 형식이 다르면 무시.

## 검증

- `tests/test_mcp_multi.py::TestParamsJsonDeclaration` 4개 (목록, 사전, 생략 시 NULL, 잘못된 JSON). 전체 333 passed.
- 운영 컨테이너에서 복사한 paleocore 0.1.4 + trilobita 0.3.5 로 로컬 MCP: `country_regions(country_id=45)` 6건, trilobita `genera_by_country("South Korea")` 31건.
- 운영 반영은 엔진 이미지 재빌드·컨테이너 교체가 필요하다 (아직 안 함).
