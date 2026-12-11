# 068. 보안·배포 정비 (v0.3.8 ~ v0.3.9) + 개발 환경 정비

**기간:** 2026-10-23 ~ 2026-12-11
**유형:** fix + chore + docs + test

2026-07-10 이후 HANDOFF/DEVLOG에 기록되지 않았던 변경을 한데 정리한다.

---

## 1. v0.3.8 — 의존성 고정 (2026-10-23, `54fd1f2`)

- **certifi>=2026.10.19**: 0.3.7 이미지가 침해된 emSign ECC Root CA - G3를 신뢰하고 있었다
  (OS `ca-certificates` 20250419, certifi 2026.6.17). 새 `python:3.12-slim`에서 다시 빌드.
- **mcp<2**: mcp 2.x에서 `Server.list_tools`가 제거되었는데 `app.py`가 이를 사용하므로 상한을 둔다.

## 2. v0.3.9 — Docker 서버 Hub TLS 검증 복구 (2026-10-23, `1bfc820`)

- Dockerfile ENV와 compose에 `SCODA_HUB_SSL_VERIFY=0`이 들어가 있어 매일 도는 Hub sync와
  빌드 중 fetch가 아무 인증서나 받아들였다.
- 패키지 SHA-256 검증으로는 막을 수 없다. 기대 해시가 같은 (검증 안 된) index에서 오기 때문이다.
- 검증 끄기는 프록시 점검용 opt-in build arg로만 남겼다.

## 3. 운영 포트 바인딩 127.0.0.1 (2026-11-06, `d917ec4`, `21ebed9`)

- dolfinid에서 컨테이너가 `0.0.0.0:8081`로 열려 있어 nginx(:8080)를 거치지 않고 외부 IP로 접근할 수 있었다.
- `deploy/docker-compose.yml` 기본값을 `${SCODA_PUBLIC_PORT:-127.0.0.1:8081}`으로 바꾸고
  `.env.example`과 README를 맞췄다. 모든 인터페이스에 열려면 `SCODA_PUBLIC_PORT=8081`.
- 운영 호스트 레이아웃과 변경 기록은 새 문서 `DEPLOY.md`에 둔다 (append-only 운영 변경 기록).

## 4. 공용 가이드 링크 `.guides` (2026-11-12, `9bdad22`)

- `.guides` → `../devdocs/guides` 상대 심볼릭 링크 (gitignore). devdocs는 비공개, 이 저장소는 공개이므로 커밋하지 않는다.

## 5. paleo-server 개발 환경 + MCP 테스트 인터프리터 수정 (2026-12-11)

- paleo-server 체크아웃에 `.guides` 링크와 `.venv`(Python 3.14.4)를 만들었다.
  `pip install -e ./core -e ".[dev]"` → mcp 1.30.0, fastapi 0.167.0, pydantic 2.14.4.
- `tests/test_mcp.py`, `tests/test_mcp_basic.py`가 MCP 서버 서브프로세스를 `command="python3"`으로
  띄우고 있어서, venv를 활성화하지 않고 `.venv/bin/python -m pytest`로 돌리면 시스템 python3
  (mcp 미설치)이 잡혀 7개가 `McpError: Connection closed`로 실패했다.
  → `command=sys.executable`로 바꿔 테스트를 돌리는 인터프리터를 그대로 쓰게 했다.
- 결과: **312 passed** (Python 3.14.4, venv 활성화 여부와 무관).

## 6. devlog 작업 로그 번호 재정렬 (2026-12-11)

- 작업 로그 번호가 03-13 이후 028부터 다시 시작되는 등 028~045가 두 번씩 쓰이고 있었다.
- 작업 로그(`YYYYMMDD_NNN_*`)를 날짜순(같은 날은 기존 번호순)으로 001부터 다시 매겼다.
  001~042는 그대로이고, 26개 파일이 043~068로 바뀌었다 (`git mv`, 파일 제목과 본문의 `#NNN` 참조,
  HANDOFF·DEVLOG_SUMMARY의 파일명과 표 번호를 함께 수정).
- `PNN` 계획 문서 번호는 그대로 둔다. P26~P29는 같은 프로젝트의 계획/구현 문서가 번호를 공유하는 것이다.
- 지난 커밋 메시지에 남은 옛 번호(예: `devlog (#044)`)는 바꿀 수 없으므로 파일명의 날짜로 찾는다.
