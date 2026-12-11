# 073. 쿼리 목록: `ui_queries` 최소 스키마 패키지 대응 (v0.3.13)

**날짜:** 2026-12-11
**유형:** fix

## 증상

pm 세션 보고: paleo-server MCP `list_available_queries` 가 13개 중 10개 패키지(brachiopoda, bryozoa, chelicerata,
coelenterata, echinodermata, graptolithina, hexapoda, mollusca, ostracoda, porifera)에서
`OperationalError: no such column: id`. 웹 `/api/{pkg}/queries` 도 같은 원인으로 500. paleobase(meta-package)는
`ui_queries` 테이블 자체가 없어 웹에서 500.

## 원인

이 패키지들의 `ui_queries` 는 `name, description, sql, params_json` 만 있다 (`id`, `created_at` 없음).
엔진은 두 칸을 늘 있다고 보고 SELECT 했다. trilobita·paleocore 만 전체 칼럼을 가진다.

## 변경

- `mcp_server.list_available_queries`: `PRAGMA table_info` 로 있는 칼럼만 고른다.
- `app._fetch_queries`: `SELECT *` 후 없는 칼럼은 None. `ui_queries` 가 없으면(meta-package) 빈 목록.
  `QueryItem.id`·`created_at` 은 Optional.

## 검증

- 테스트 339 passed (+1 `test_list_queries_minimal_schema`).
- paleo-server 0.3.13: 웹 13개 패키지 모두 200. MCP 12개 데이터 패키지 모두 목록 반환 (21~23개, paleocore 13, trilobita 53). traceback 0.
