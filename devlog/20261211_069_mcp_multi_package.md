# 069. MCP 정상화 — 여러 패키지 지원 + Streamable HTTP

**날짜:** 2026-12-11
**유형:** fix + feat

---

## 문제

1. **여러 패키지를 로드하면 MCP가 엉뚱한 DB를 본다.** 모든 도구가 `get_db()` / `get_mcp_tools()`를
   썼는데, 이 둘은 "활성 패키지" 하나만 본다. 운영 서버(`serve_web`, 디렉터리 스캔)는 활성 패키지를
   정하지 않으므로 legacy 경로 탐색(`_resolve_paths()` — 프로젝트 루트의 첫 `.scoda`/`.db`)으로 떨어졌다.
   패키지를 고를 방법도 없었다.
2. **SSE 메시지 POST가 매번 500.** `/mcp/messages`가 일반 `Route`로 등록되어 있었는데
   `SseServerTransport.handle_post_message`는 응답을 직접 보내고 `None`을 돌려주므로 Starlette가
   `TypeError: 'NoneType' object is not callable`을 냈다. 클라이언트는 응답을 못 받고 멈췄다.
3. **SSE는 워커 여러 개에서 동작하지 않는다.** 세션이 워커 메모리에 있어 `POST /messages`가 다른
   워커로 가면 404. 운영 gunicorn은 워커 2개다.
4. `/mcp/`가 뷰어의 `/{package}/` 라우트보다 뒤에 등록되어 있었다.

## 변경

### 패키지 선택 (`scoda_engine/mcp_server.py`)

- 새 built-in 도구 **`list_packages`**: 로드된 패키지, 기본 패키지, 패키지별 dynamic 도구.
  meta-package는 `queryable: false`로 나온다.
- built-in 7개 도구에 선택 인자 **`package`**. 패키지가 2개 이상이면 schema에 `enum`.
- `package`가 없을 때 기본 패키지: 활성 패키지 → legacy 단일 DB(`SCODA_DB_PATH`, `--db-path`, 테스트)
  → 레지스트리에 데이터 패키지가 하나뿐이면 그것 → 없으면 legacy 자동 탐색.
  여럿인데 기본이 없으면 `{"error": "Several packages are loaded; pass 'package'. Available: ..."}`.
- meta-package를 지정하면 member 패키지 목록과 함께 오류.
- **dynamic 도구는 모든 패키지에서 모은다** (`_dynamic_catalog()` → `{tool: {pkg: def}}`).
  한 패키지만 정의한 도구는 설명 앞에 `[pkg]`, `package` 불필요. 여러 패키지가 같은 이름으로 정의하면
  `package` enum이 붙고, 기본 패키지가 정의하지 않았다면 `package`가 필요하다.
  built-in과 이름이 겹치는 dynamic 도구는 건너뛴다(경고 로그).
- 도구 예외는 `{"error": "..."}`로 돌려준다 (이전에는 MCP 프로토콜 오류로 끊겼다).
- handler 함수들은 `package` 인자를 받고 연결을 `try/finally`로 닫는다.
  `_execute_dynamic_tool(tool_def, arguments, conn=None)` — 기존 호출(2인자)은 그대로 동작.
- 시작 시 `ensure_overlay_db()` 호출 제거 — 여러 패키지 모드에서 legacy 경로를 건드렸다.
  overlay는 `get_db()` / `PackageRegistry.get_db()`가 연결 때 만든다.

### CLI

- `--scoda-path`가 여러 값과 디렉터리를 받는다 (디렉터리는 스캔, 최대 1개). 파일 하나면 예전처럼 활성 패키지.
- `--package`: 기본 패키지 지정.

### HTTP 전송 (`create_mcp_app()`, `app.py`)

- **Streamable HTTP, stateless** (`StreamableHTTPApp`): `/mcp`, `/mcp/`. 요청마다 독립이라 워커 수와
  무관하다. 요청마다 `StreamableHTTPSessionManager(stateless=True, json_response=True)`를 만들어
  `run()` 안에서 처리 — 마운트된 sub-app은 FastAPI lifespan을 받지 못하므로.
- SSE 메시지 엔드포인트를 `Mount("/messages", app=sse.handle_post_message)`로 (SDK 권장 형태).
  SSE는 워커 1개에서만 쓸 수 있다는 점을 문서에 적었다.
- MCP 라우트를 `app.router.routes` 맨 앞에 넣어 `/{package}/`보다 먼저 매칭.
- `/mcp/health`에 `transports` 필드.

## 검증

- 테스트 329 passed (기존 312 + `tests/test_mcp_multi.py` 17).
  두 패키지(alpha/beta, 같은 이름의 dynamic 도구 포함)로 dispatch, 기본 패키지, 단일 파일 하위 호환,
  stdio 서브프로세스(디렉터리 / 여러 파일 + `--package`), Streamable HTTP(`/mcp`, `/mcp/`).
- 로컬 gunicorn(`deploy/gunicorn.conf.py`에서 user/group만 뺀 설정), `serve_web` 디렉터리 모드:
  - 워커 2개, Streamable HTTP: `/mcp`, `/mcp/` 각각 alpha/beta 교대 20회 모두 올바른 패키지, traceback 0.
  - 워커 2개, SSE: 4회 중 3회 timeout (`/mcp/messages` 404 — 다른 워커). 예상된 한계.
  - 워커 1개, SSE: 3/3 성공, traceback 0 (메시지 Mount 수정 전에는 매 POST가 500).

## 남은 것

- 운영(dolfinid)은 `SCODA_ENABLE_MCP`를 켜지 않아 `/mcp`가 마운트되지 않는다 (nginx는 `/mcp`를 프록시함).
  켤지는 결정 필요: viewer 모드에서도 `add_annotation` / `delete_annotation`이 overlay에 쓴다
  (웹 API `/api/{pkg}/annotations`도 마찬가지).
- 개발 venv에 `gunicorn` (`.[web]` extra) 설치.
