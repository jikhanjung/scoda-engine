# scoda-server 운영 배포 (dolfinid, paleo-server)

일반 Docker 사용법은 `deploy/README.md`. 이 문서는 운영 호스트의 레이아웃과 운영 변경 기록이다.
운영 호스트는 둘이다: **dolfinid** (GCP) 와 **paleo-server** (KOPRI 내부).

## paleo-server

- 호스트: **paleo-server** (KOPRI 내부망). 컨테이너 `scoda-server`.
- compose: 이 저장소 체크아웃 `/home/paleoadmin/projects/scoda-engine/deploy/` 에서 직접 빌드·실행한다
  (`docker compose build && docker compose up -d`). 이미지 `honestjung/scoda-server:<버전>` 은 로컬 빌드이고 Docker Hub 에 올리지 않는다.
  - `deploy/.env` (gitignored): `SCODA_PUBLIC_PORT=127.0.0.1:8081`, `SCODA_ENABLE_MCP=1`, `SCODA_WORKERS=2`, `SCODA_LOG_LEVEL=info`.
  - `deploy/docker-compose.override.yml` (gitignored): KOPRI TLS 검사 프록시용 CA. 호스트 `/etc/ssl/certs/ca-certificates.crt`
    (공개 루트 + `KOPRI SSL`) 를 빌드 secret `hub_ca` 와 런타임 `SCODA_HUB_SSL_CERT=/etc/scoda/hub-ca.pem` 으로 넘긴다.
    github.io 는 프록시가 `KOPRI SSL` 로 다시 서명하고, raw.githubusercontent.com 은 그대로 온다 — 그래서 KOPRI CA 만으로는 안 된다.
- 데이터: named volume `scoda-server_scoda-data` → `/data`.
- 앞단: 호스트 nginx `/etc/nginx/sites-enabled/scoda-server` 가 **:8080** 에서 받아 `127.0.0.1:8081` 로 프록시 (`/mcp` 포함, HTTP/1.0 프록시라 SSE 는 버퍼링될 수 있다 — MCP 는 `/mcp` Streamable HTTP 를 쓴다).
- 배포:

```bash
cd /home/paleoadmin/projects/scoda-engine/deploy
docker compose build        # Hub 패키지를 빌드 중에 받는다 (~4분)
docker compose up -d
docker ps --filter name=scoda-server --format "{{.Image}} {{.Ports}} {{.Status}}"
curl -s http://127.0.0.1:8080/healthz
```

## dolfinid

- 호스트: **dolfinid** (GCP, 외부 IP 34.64.158.160). 컨테이너 `scoda-server`.
- 디렉토리: `/srv/scoda-server/`
  - `docker-compose.yml`: 운영 compose. 저장소 `deploy/docker-compose.yml` 과 같은 꼴이지만, 이미지는 `honestjung/scoda-server:${IMAGE_TAG}` 이고 `build:` 가 없다.
  - `.env`: `IMAGE_TAG` (deploy.sh 가 바꿈) · `SCODA_PUBLIC_PORT=127.0.0.1:8081`.
  - `deploy.sh <버전>`: `.env` 의 `IMAGE_TAG` 를 바꾸고 `docker compose pull` → `down` → `up -d`. 저장소에는 없고 서버에만 있다.
- 데이터: named volume `scoda-data` → `/data` (Hub 패키지, `SCODA_HUB_SYNC=1`).
- 앞단: 호스트 nginx `/etc/nginx/sites-enabled/scoda-server` 가 **:8080** 에서 받아 `127.0.0.1:8081` 로 프록시한다 (`/mcp` 포함).
- 이미지: GitHub Actions `release.yml` 이 `honestjung/scoda-server:<버전>` 과 `:latest` 를 Docker Hub 에 올린다.

### 배포 (dolfinid)

```bash
ssh dolfinid '/srv/scoda-server/deploy.sh 0.3.9'
ssh dolfinid 'docker ps --filter name=scoda-server --format "{{.Image}} {{.Ports}} {{.Status}}"'
```

⚠️ **deploy.sh 는 compose 파일을 덮어쓰지 않는다.** 저장소의 `deploy/docker-compose.yml` 을 고쳐도 운영에는 들어가지 않으므로, 운영 compose 는 손으로 맞춘다.

## 운영 변경 기록 (append-only)

- **2026-11-06 포트 바인딩 127.0.0.1 로**
  - 컨테이너가 `0.0.0.0:8081` 로 열려 있어, nginx(:8080) 를 거치지 않고 외부 IP 의 :8081 로 바로 들어올 수 있었다.
  - 운영 `.env` 에 `SCODA_PUBLIC_PORT=127.0.0.1:8081` 을 넣었다. 그 전 `.env` 는 남기지 않았다.
  - 저장소 `deploy/docker-compose.yml` 기본값을 `${SCODA_PUBLIC_PORT:-127.0.0.1:8081}` 로 바꾸고 `.env.example` · README 를 맞췄다 (d917ec4). 모든 인터페이스에 열려면 `SCODA_PUBLIC_PORT=8081`.
  - 운영 compose 의 기본값도 같게 맞췄다. 백업은 `docker-compose.yml.bak-20261106`. 렌더 결과가 같아 컨테이너는 재시작되지 않았다. `.env` 줄이 빠져도 127.0.0.1 로 열린다.
  - Portainer 는 10-24 에 지웠다. 남아 있던 `portainer-stack.yml` · `portainer-stack.yml.bak-20261023` 과 빈 `test.txt` 를 지웠다.
  - 버전은 0.3.9 그대로 (코드 변경 없음, 새 판 안 냄).
  - 확인: `ss -ltn | grep :8081` → `127.0.0.1:8081` 만, 외부 IP 에서 :8081 닫힘, 컨테이너 healthy.
  - 같은 날 같은 이유로 fcmanager 도 바꿨다 (0.6.28, `BIND_ADDR`).
- **2026-12-11 paleo-server: 0.3.5 → 0.3.10, MCP 켬** (이 서버는 이전까지 이 문서에 없었다)
  - 이전 상태: 이미지 0.3.5 (3월), `0.0.0.0:8081` (외부 IP 로 직접 접근 가능), `SCODA_HUB_SSL_VERIFY=0`, volume 없음 (`/data` 가 컨테이너 안).
  - 원인: KOPRI TLS 검사 프록시 때문에 컨테이너 안 Hub TLS 검증이 실패해 검증을 꺼 두었던 것. → 호스트 CA 묶음을 빌드 secret · 런타임 마운트로 넘겨 검증을 켠 채로 빌드·동기화 (Dockerfile `--mount=type=secret,id=hub_ca`).
  - 바꾼 것: 0.3.10 로컬 빌드, `127.0.0.1:8081`, `SCODA_ENABLE_MCP=1`, `SCODA_HUB_SSL_CERT`, named volume `scoda-data`.
  - 백업: 교체 전 컨테이너 `/data` (패키지 13개 + overlay DB 4개, annotation 0건) 와 `docker inspect` → `/home/paleoadmin/backups/scoda-server-20261211/`. overlay 는 새 volume 에 복원하지 않았다 (메타데이터 2줄씩뿐).
  - 확인: healthy, nginx :8080 → `/healthz` 0.3.10 · 패키지 13, `/mcp` 로 12개 데이터 패키지 조회, `ss` 에 `127.0.0.1:8081` 만, 외부 IP :8081 닫힘, 컨테이너 안 Hub index 검증 fetch OK.
- **2026-12-11 paleo-server: 0.3.10 → 0.3.11** (MCP `params_json` 선언 처리, devlog #071)
  - 같은 날 trilobase 세션이 `/data` 볼륨의 패키지를 trilobita 0.3.5 · paleocore 0.1.5 로 바꿨다 (나라별 쿼리 수정, trilobase 릴리스 v0.3.5 · v0.3.6). 옛 파일은 `/home/paleoadmin/backups/scoda-server-20261211/data`.
  - Hub 인덱스는 아직 trilobita 0.3.4 · paleocore 0.1.3 을 가리킨다 — scoda-engine "Docs + Hub Pages" workflow 가 2026-06-16 부터 `disabled_inactivity`. 동기화는 더 새 버전만 받으므로 되돌아가지 않는다.
  - `docker compose build && docker compose up -d`. 0.3.10 이미지는 롤백용으로 남겨 둠.
  - 확인: healthy, `/healthz` 0.3.11 · 패키지 13, MCP 로 paleocore `country_regions(45)` 6건 · `country_detail(3)` China region_count 48, trilobita `genera_by_country("South Korea")` 31건 · `country_detail(45)` taxa_count 31, traceback 0, `127.0.0.1:8081` 만.
- **2026-12-11 paleo-server: 0.3.11 → 0.3.12** (overlay 읽기 전용, MCP SSE 제거, devlog #072)
  - `SCODA_OVERLAY_READONLY=1` (compose 기본): annotation·preference 쓰기 403, MCP 쓰기 도구 숨김. 풀려면 `deploy/.env` 에 `SCODA_OVERLAY_READONLY=0`.
  - `/mcp/sse` 없음 — MCP 는 `/mcp` (Streamable HTTP) 만.
  - 확인: healthy 0.3.12, 쓰기 3종 403, GET 200, MCP 도구 6개, trilobita South Korea 31건.
- **2026-12-11 paleo-server: 0.3.12 → 0.3.13** (쿼리 목록 최소 스키마 대응, devlog #073)
  - 10개 패키지 `list_available_queries` "no such column: id" 와 웹 `/queries` 500 해결, paleobase `/queries` 빈 목록.
  - 확인: 웹 13개 200, MCP 12개 목록 반환, traceback 0.
- **2026-12-11 paleo-server: 0.3.13 → 0.3.14** (taxon 이름 검색 `search_taxa`, devlog #074)
  - 같은 날 trilobase v0.3.8 패키지 반영 (brachiopoda 0.2.8, graptolithina 0.1.4, mollusca 0.1.1, porifera 0.1.1; trilobase 세션이 `/data` 에 배치, 이전 파일은 `~/backups/scoda-server-20261211/data/`).
  - 확인: MCP 도구 7개 (읽기 전용이라 쓰기 2개 숨김), `pharetra` → brachiopoda (is_valid 0, synonym_of Lingula), `cladograptus` → Didymograptus, `snajdria` → Šnajdria, 웹 `/api/graptolithina/taxa/search` 200, traceback 0.
- **2026-12-11 paleo-server: trilobase v0.3.9 패키지 10개** (엔진 0.3.14 그대로, 컨테이너 재시작만)
  - trilobita 0.3.7, brachiopoda 0.2.9, graptolithina 0.1.5, mollusca 0.1.2, porifera 0.1.2, bryozoa 0.1.1, echinodermata 0.1.1, hexapoda 0.1.1, ostracoda 0.1.4, chelicerata 0.1.4 — `docs/TAXON_SEARCH.md` 이름 규칙 적용 (중복·키릴 글자·잔여물 taxon 정리). trilobase 세션이 `/data` 배치, 이전 파일은 `~/backups/scoda-server-20261211-v039/data/`.
  - 확인 (`search_taxa`): Kloucekia/Kloučekia → 1행 (id 2514), Tetratomia·Piarorhynchiinae·Pfluckeria 검색됨, "P."·"and"·"scope:" 없음, Pharetra synonym_of Lingula 유지, traceback 0. taxon id 는 패키지 버전마다 바뀐다.
- **2026-12-11 paleo-server: trilobase v0.3.10 패키지 4개** (엔진 0.3.14 그대로, 재시작만)
  - porifera 0.1.3 (분류 프로필 3개), paleocore 0.1.6 (PRECAM), ostracoda 0.1.5, bryozoa 0.1.2. 백업 `~/backups/scoda-server-20261211-v0310/data/`.
  - 이전 파일(porifera-0.1.2, paleocore-0.1.5, ostracoda-0.1.4, bryozoa-0.1.1)이 `/data` 에 남아 있음 — 삭제는 사용자 결정. 레지스트리는 파일 이름 정렬의 마지막을 쓰므로 지금은 새 버전이 로드됨 (확인). 단 정렬이 문자열 기준이라 `0.1.10` < `0.1.9` 로 잘못 고를 수 있음 (엔진 미수정).
  - 확인: porifera 프로필 3개, Valhalla DELAUB. 1955, Girtyocoelia 프로필 3 Enoplocoeliinae, paleocore `temporal_ranges_list` PRECAM, Hesperidella·Arthrostylus 검색됨, trilobita 한국 31건, traceback 0.
- **2026-12-11 paleo-server: 0.3.14 → 0.3.15** (core 0.1.2: 같은 패키지 여러 파일이면 버전 번호로 최신 선택, devlog #075)
  - 이전 파일 4개(porifera-0.1.2, paleocore-0.1.5, ostracoda-0.1.4, bryozoa-0.1.1) 삭제 — 백업 `~/backups/scoda-server-20261211-v0310/data/` 와 sha256 일치 확인 후. `/data` 는 패키지당 파일 하나.
  - 확인: 13개 패키지 최신 버전 로드, 이전 파일은 열지 않음 (경고 로그), MCP 검색·쿼리 정상, traceback 0.
- **2026-12-11 paleo-server: trilobase v0.3.11 패키지 6개** (엔진 0.3.15 그대로, 재시작만)
  - brachiopoda 0.2.10, bryozoa 0.1.3, coelenterata 0.1.1, echinodermata 0.1.2, graptolithina 0.1.6, mollusca 0.1.3 — Treatise 저자·연도 분리. 백업 `~/backups/scoda-server-20261211-v0311/data/`.
  - 이전 파일 6개는 0.3.15 가 무시함 (로그 "older than … ignoring", brachiopoda 0.2.9/0.2.10 숫자 비교 확인). 백업과 sha256 일치 확인 후 `/data` 에서 삭제 — 패키지당 파일 하나.
  - 확인: Arctomeristina AMSDEN 1978, Eurythyris CLOUD 1942, Nimbella JULLIEN 1903, Vacekia BUCKMAN 1899, trilobita 한국 31건, traceback 0.
