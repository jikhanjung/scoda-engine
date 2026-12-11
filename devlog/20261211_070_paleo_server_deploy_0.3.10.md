# 070. paleo-server scoda-server 교체 (0.3.5 → 0.3.10) + KOPRI 프록시 CA

**날짜:** 2026-12-11
**유형:** chore + deploy

---

## 배경

paleo-server 의 nginx(:8080)가 프록시하는 `scoda-server` 컨테이너는 이 저장소 `deploy/` 에서 compose 로 띄운 것인데,
`DEPLOY.md` 에는 dolfinid 만 있어 10~11월 조치가 하나도 들어가지 않았다.

- 이미지 0.3.5 (temp-dir 누수, Hub TLS 검증 꺼짐 `SCODA_HUB_SSL_VERIFY=0`)
- `0.0.0.0:8081` — nginx 를 거치지 않고 외부 IP 로 접근 가능
- `/data` 가 컨테이너 안 (volume 없음), MCP 꺼짐

## TLS 검사 프록시

0.3.10 빌드가 `fetch_packages.py` 에서 `CERTIFICATE_VERIFY_FAILED: self-signed certificate in certificate chain` 으로 실패했다.
KOPRI 망은 github.io 를 `C=KR, O=KOPRI, CN=KOPRI SSL` 로 다시 서명한다 (raw.githubusercontent.com 은 Let's Encrypt 그대로).
호스트는 `/usr/local/share/ca-certificates/kopri_ssl_root.crt` 로 신뢰하지만 `python:3.12-slim` 은 모른다 — 0.3.5 컨테이너가
검증을 끄고 돌던 이유다.

검증을 끄지 않고 호스트 시스템 CA 묶음(공개 루트 + KOPRI)을 넘긴다:

- `deploy/Dockerfile`: fetch 단계에 `RUN --mount=type=secret,id=hub_ca,required=false`, 파일이 있으면 `SCODA_HUB_SSL_CERT` 로 쓴다.
- `deploy/docker-compose.override.yml` (gitignored, 이 호스트 전용): 빌드 secret `hub_ca` + 런타임 마운트
  `/etc/ssl/certs/ca-certificates.crt:/etc/scoda/hub-ca.pem:ro` + `SCODA_HUB_SSL_CERT`.
  KOPRI CA 하나만 넣으면 프록시를 거치지 않는 호스트(raw.githubusercontent.com)에서 실패하므로 전체 묶음을 쓴다.

## compose

- `SCODA_ENABLE_MCP=${SCODA_ENABLE_MCP:-0}` (기본 꺼짐), named volume `scoda-data:/data` (dolfinid 와 같게).
- `deploy/.env` 는 호스트 설정이라 gitignore 에 추가. paleo-server: `SCODA_PUBLIC_PORT=127.0.0.1:8081`, `SCODA_ENABLE_MCP=1`.

## 교체

1. 백업: 컨테이너 `/data` + `docker inspect` → `/home/paleoadmin/backups/scoda-server-20261211/`
   (overlay DB 4개는 `overlay_metadata` 2줄씩, annotation 0건 → 새 volume 에 복원 안 함).
2. `scripts/bump_version.py 0.3.10`, `docker compose build` (TLS 검증 켠 채 패키지 13개 fetch, ~4분).
3. 임시 컨테이너(127.0.0.1:18081)로 점검: healthz 0.3.10 · 패키지 13, `/mcp` 로 데이터 패키지 12개 조회, `paleobase`(meta) 는 enum 검증으로 거절.
4. `docker compose up -d` → healthy.

## 확인

- nginx :8080 → `/healthz` `engine_version 0.3.10, packages 13`, `/` 302, `/mcp/health` OK, `/mcp` Streamable HTTP 로 trilobita/brachiopoda/paleocore 메타데이터.
- `ss -ltn`: `127.0.0.1:8081` 만. 외부 IP(172.16.116.98):8081 연결 안 됨.
- 컨테이너 안 `fetch_hub_index()` (검증 켬) OK.
- Docker Hub 에는 올리지 않았다 (로컬 빌드). dolfinid 는 그대로 0.3.9.
