# 072. 운영 서버 overlay 읽기 전용 + MCP SSE 제거 (v0.3.12)

**날짜:** 2026-12-11
**유형:** feat + chore

## 배경

paleo-server `/mcp`·웹 API 모두 인증이 없고 `:8080` 은 모든 인터페이스에 열려 있다. overlay DB(annotation, preference)는
방문자 모두가 공유하므로, 누구나 annotation 을 쓰고 지우거나 서버 전체의 기본 preference 를 바꿀 수 있었다.
사용자 결정: overlay 는 일단 읽기 전용. SSE 는 필요 없음.

## 변경

### overlay 읽기 전용 — `SCODA_OVERLAY_READONLY`

- `1` 이면 overlay 쓰기 거절. `serve_web` (운영 웹 서버) 기본값 `1` (`setdefault`, compose 에서 `SCODA_OVERLAY_READONLY=${SCODA_OVERLAY_READONLY:-1}`).
  데스크톱(`serve.py`, GUI)·MCP stdio 는 기본 `0` — 로컬 annotation 은 그대로.
- 웹 API: `POST /annotations`, `DELETE /annotations/{id}`, `PUT /preferences/{key}` → 403 (`_require_overlay_writable()`).
  manifest 응답에 `overlay_readonly` (ManifestResponse 필드 추가).
- 뷰어: `overlay_readonly` 이면 annotation 입력 폼과 삭제 버튼을 그리지 않는다. preference 저장은 원래 fire-and-forget 이라 403 이어도 화면 동작은 같다 (선택은 그 탭 안에서만 유지).
- MCP: `add_annotation`·`delete_annotation` 을 도구 목록에서 빼고, 호출되면 오류. `list_packages`·`/mcp/health` 에 `overlay_readonly`.

### SSE 제거

- `/mcp/sse`, `/mcp/messages/` 와 `SseServerTransport` 제거. `/mcp` (Streamable HTTP, stateless) 만.
- CLI `--mode http` (Streamable HTTP 단독 서버). `--mode sse` 는 옛 이름으로 받아 http 로 돈다. `run_sse` 는 `run_http` 별칭.

## 검증

- 테스트 338 passed (+5: `TestOverlayReadonly`; `test_mcp_messages_rejects_get` → `test_mcp_sse_endpoints_removed`).
- paleo-server 0.3.12 교체 후 (nginx :8080):
  - manifest `overlay_readonly: true`, POST/DELETE annotation·PUT preference 403, GET annotations 200.
  - `/mcp/health` `transports: ["streamable-http"]`, `/mcp/sse` 404.
  - MCP 도구 6개 (쓰기 2개 빠짐), `add_annotation` 직접 호출 → read-only 오류, trilobita `genera_by_country("South Korea")` 31건, traceback 0.
