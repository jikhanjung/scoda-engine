# SCODA Engine — Project Handoff Document

**Last updated:** 2026-12-11

---

## 1. Current Status

### Completed Milestones

| Milestone | Status | Commit / Doc |
|-----------|--------|--------------|
| Extract scoda-engine as independent repo from Trilobase | Done | `664965b` |
| P01: Future work roadmap | Done | `devlog/20260219_P01_future_roadmap.md` |
| S-1 Step 1: conftest.py generic fixture conversion | Done | `devlog/20260220_P02_S1_step1_plan.md` |
| S-1 Step 2: Full generic fixture conversion + release.py generalization | Done | `8cfa521` |
| MCP subprocess tests generic fixture conversion | Done | `df7c5f8` |
| P05: SCODA distribution strategy and architecture design | Done | `devlog/20260220_P05_*` |
| P06: scoda-engine-core separation plan | Done | `devlog/20260221_P06_core_separation_plan.md` |
| S-2: scoda-engine-core separation | Done | Monorepo `core/` + shim + import migration |
| P07: Version management strategy | Done | `devlog/20260221_P07_version_management_strategy.md` |
| P08/S-5: SCODA spec alignment | Done | `devlog/20260222_P08_scoda_spec_alignment.md` |
| S-3: validate_manifest dedup | Done | `0bd54ba`, core v0.1.1 |
| P10: trilobase validate_manifest cleanup | Done | trilobase repo에서 완료 |
| Boolean 표시 라벨 통일 | Done | `da362c8` |
| P11: Tree Snapshot Design v1 검토 | Done | `devlog/20260222_P11_tree_snapshot_design_review.md` |
| P12: GitHub Actions CI 테스트 자동화 | Done | `devlog/20260223_P12_github_actions_ci.md` |
| P13: Manual Release 워크플로우 | Done | `devlog/20260223_P13_manual_release_workflow.md` |
| P14: 임의 경로 .scoda 패키지 로딩 | Done | `devlog/20260224_012_arbitrary_scoda_path_loading.md` |
| Desktop v0.1.1 버전 업 | Done | `scoda_engine/__init__.py`, `pyproject.toml` |
| P15: SCODA Hub 정적 레지스트리 (scoda-engine 측) | Done | `devlog/20260224_P15_scoda_hub_static_registry.md` |
| P16: Hub 패키지 자동 체크 및 다운로드 | Done | `devlog/20260224_014_hub_client_and_gui.md` |
| Desktop v0.1.2 버전 업 | Done | `scoda_engine/__init__.py`, `pyproject.toml` |
| P15 후속: trilobase Hub manifest 연동 | Done | trilobase 측 완료 |
| Fix: Hub 업데이트 다운로드 버전 비교 버그 | Done | `devlog/20260224_016_fix_hub_update_download.md` |
| Hub Manifest Spec 문서 + 파일명 규칙 변경 | Done | `devlog/20260225_017_hub_manifest_spec.md` |
| Detail view redirect (데이터 필드 기반 뷰 분기) | Done | `8bf93f6` |
| P17: Hub Dependency UI + 다운로드 확인 다이얼로그 | Done | `devlog/20260225_P17_hub_dependency_ui.md` |
| Navbar subtitle 엔진 버전 동적 표시 | Done | `devlog/20260225_018_navbar_powered_by.md` |
| Release ZIP 파일명에 버전 태그 포함 | Done | `1aedc79` |
| Hub SSL fallback (기관 네트워크 대응) | Done | `devlog/20260225_019_hub_ssl_fallback.md` |
| P18: GUI 서버 포트 설정 및 자동 탐색 | Done | `devlog/20260226_P18_configurable_server_port.md` |
| P19: MkDocs + GitHub Pages 다국어 문서 사이트 | Done | `devlog/20260226_P19_mkdocs_github_pages.md` |
| P20: Radial hierarchy display mode | Done | `devlog/20260228_P20_radial_hierarchy_display.md` |
| Desktop v0.1.3 버전 업 | Done | `scoda_engine/__init__.py`, `pyproject.toml` |
| Radial tree 고도화 (subtree view, context menu) | Done | `devlog/20260301_024_radial_tree_enhancements.md` |
| Fix: 잘못된 .scoda 파일 BadZipFile 에러 처리 | Done | `devlog/20260301_025_fix_invalid_scoda_error_handling.md` |
| Desktop v0.1.4 버전 업 | Done | `62b736e` |
| Global controls (profile selector) | Done | `devlog/20260301_026_global_controls_framework.md` |
| Preferences API (overlay persistence) | Done | `devlog/20260301_027_preferences_api.md` |
| P21: Manifest-driven CRUD framework | Done | `devlog/20260301_028_crud_framework.md` |
| P22: Production web viewer (Docker deploy) | Done | `devlog/20260302_P22_production_web_viewer.md` |
| Collapsible view tab labels | Done | `9cc7c2d` |
| P23: Tree chart — radial + rectangular layout | Done | `devlog/20260302_P23_tree_chart_layout_mode.md` |
| Desktop v0.1.5 버전 업 | Done | `scoda_engine/__init__.py`, `pyproject.toml` |
| Docker nginx 제거, gunicorn 직접 서빙 | Done | `devlog/20260306_034_remove_nginx_from_docker.md` |
| Docker SSL 우회 + 엔진 이름 표시 | Done | `devlog/20260306_035_docker_ssl_and_engine_name.md` |
| Rectangular tree leaf 간격 축소 | Done | `devlog/20260306_036_tree_leaf_gap_reduction.md` |
| Desktop v0.1.6 ~ v0.1.9 버전 업 | Done | Docker Hub CI, bump_version 스크립트 등 |
| CI: Release workflow Docker Hub 빌드·push | Done | `devlog/20260306_037_release_docker_hub.md` |
| bump_version 스크립트 추가 | Done | `devlog/20260306_038_bump_version_script.md` |
| Compare mode UI (toggle, row color) | Done | `c4063f5` |
| P24: Side-by-Side Tree (TreeChartInstance 리팩토링) | Done | `devlog/20260307_P24_side_by_side_tree_refactoring.md` |
| Side-by-Side Tree — 듀얼 렌더링 + zoom/layout 동기화 | Done | `devlog/20260307_039_side_by_side_tree.md` |
| Side-by-Side sync 보강 + 성능 최적화 | Done | `devlog/20260307_040_sbs_sync_and_perf.md` |
| Diff Tree 시각화 (색상, 범례, 툴팁, moved re-parent) | Done | `devlog/20260307_041_diff_tree.md` |
| Desktop v0.2.0 버전 업 | Done | `scoda_engine/__init__.py`, `pyproject.toml` |
| P26: Tree Search 수정 + Watch 기능 + Removed Taxa 목록 | Done | `devlog/20260311_P26_impl_tree_search_watch_removed.md` |
| P27: Hub Refresh + 모바일 반응형 UI + Animation 동영상 다운로드 | Done | `devlog/20260312_P27_impl_hub_refresh_mobile_ui_video.md` |
| Composite detail bugfix + Tree chart visible depth slider | Done | `devlog/20260313_046_composite_bugfix_and_tree_depth_slider.md` |
| Tree 노드 라벨 폰트 크기 단축키 (`[`/`]` 키) | Done | `devlog/20260313_047_tree_text_scale_keyboard_shortcut.md` |
| P28: Timeline sub-view (지질시대/출판연도 타임라인) | Done | `devlog/20260314_048_timeline_subview_implementation.md` |
| Vendor JS/CSS 번들링 (오프라인 지원) | Done | `devlog/20260314_049_vendor_js_bundling.md` |
| Desktop v0.2.4 ~ v0.2.5 버전 업 | Done | `e7ab362`, `915acd6` |
| Fix: Timeline 축 전환 시 빈 트리 처리 | Done | `devlog/20260314_051_timeline_axis_switch_bugfix.md` |
| Fix: Timeline play 빈 스텝 무한 루프 방지 | Done | `devlog/20260314_052_timeline_empty_step_infinite_loop_fix.md` |
| P29: Multi-Package Serving | Done | `devlog/20260314_053_P29_multi_package_serving_impl.md` |
| Desktop v0.3.0 버전 업 | Done | `scoda_engine/__init__.py`, `pyproject.toml` |
| P30: 모바일 UI 개선 (Landing 스크롤 + Tree 드로어) | Done | `devlog/20260315_P30_mobile_ui_improvements.md` |
| Removed Taxa 패널 접기/펼치기 | Done | `devlog/20260315_055_removed_panel_collapsible.md` |
| Compound view 서브메뉴 모바일 수정 | Done | `devlog/20260315_056_compound_view_mobile_subtabs.md` |
| Navbar/Landing 엔진 버전 표시 | Done | `devlog/20260315_057_engine_version_in_navbar.md` |
| Desktop v0.3.1 ~ v0.3.3 버전 업 | Done | 모바일 반응형, 엔진 버전 표시 등 |
| Timeline UX 개선 + 툴바 모바일 정리 | Done | `devlog/20260317_058_timeline_mobile_ux_improvements.md` |
| 모바일 반응형 고도화 + Timeline 녹화 버튼 | Done | `devlog/20260317_059_mobile_responsive_and_timeline_record.md` |
| Bar chart 서브뷰 + Statistics 탭 구조 개편 | Done | `devlog/20260317_060_bar_chart_and_statistics_tab.md` |
| Desktop v0.3.4 버전 업 | Done | `scoda_engine/__init__.py`, `pyproject.toml` |
| P31: Meta-Package 지원 (paleobase) — 인식/로딩/API/UI | Done | `devlog/20260318_061_meta_package_support.md` |
| Meta-Package UI 개선 (라우트 순서, top-level 자동 진입, D3 radial tree) | Done | `devlog/20260318_062_meta_package_ui_polish.md` |
| Fix: meta-package `get_db()` ATTACH 제거 (SQLite 10-DB 제한) | Done | `e33aca0` |
| Desktop v0.3.5 버전 업 | Done | `bb79cfe` |
| Fix: Registry 반복 스캔 시 temp-dir 누수 | Done | `devlog/20260710_066_fix_temp_dir_leak_registry_scan.md` |
| 뷰어 타이틀 통일 + OpenGraph 메타태그 | Done | `devlog/20260710_067_og_meta_tags_and_title.md` |
| Desktop v0.3.7 버전 업 (0.3.6 태그 충돌 회피) | Done | `scoda_engine/__init__.py`, `pyproject.toml` |
| Correlation chart display type (kstrati) | Done | `devlog/20260415_063_correlation_chart_display.md` |
| Map selector view + supergroup control + rank_display | Done | `devlog/20260416_065_map_selector_and_rank_display.md` |
| v0.3.8: certifi>=2026.10.19 (emSign CA 침해), mcp<2 | Done | `54fd1f2` |
| v0.3.9: Docker 서버 Hub TLS 검증 복구 | Done | `1bfc820` |
| 운영 포트 127.0.0.1:8081 바인딩 + `DEPLOY.md` | Done | `d917ec4`, `21ebed9` |
| `.guides` 공용 가이드 링크 | Done | `9bdad22` |
| paleo-server 개발 환경 + MCP 테스트 `sys.executable` | Done | `devlog/20261211_068_security_deploy_hardening_and_env.md` |
| MCP 정상화: 여러 패키지 (`package` 인자, `list_packages`) + Streamable HTTP | Done | `devlog/20261211_069_mcp_multi_package.md` |
| v0.3.10 + paleo-server 컨테이너 교체 (MCP 켬, KOPRI 프록시 CA, 127.0.0.1) | Done | `devlog/20261211_070_paleo_server_deploy_0.3.10.md` |
| MCP: `params_json` 선언 처리 (paleocore 목록 형식 쿼리) + v0.3.11 paleo-server 배포 | Done | `devlog/20261211_071_mcp_params_json_declaration.md` |
| v0.3.12: overlay 읽기 전용 (`SCODA_OVERLAY_READONLY`, 운영 기본) + MCP SSE 제거, paleo-server 배포 | Done | `devlog/20261211_072_overlay_readonly_and_sse_removal.md` |
| v0.3.13: 쿼리 목록이 `id`·`created_at` 없는 `ui_queries` (허브 10개 패키지)와 meta-package 에서 깨지던 문제 | Done | `devlog/20261211_073_query_list_minimal_schema.md` |
| v0.3.14: taxon 이름 검색 `search_taxa` (MCP) + `/api/{pkg}/taxa/search` + 패키지 규약 `docs/TAXON_SEARCH.md` | Done | `devlog/20261211_074_taxon_name_search.md` |
| v0.3.15 (core 0.1.2): 같은 패키지 파일이 여럿이면 버전 번호로 최신 선택, 이전 파일은 열지 않음 | Done | `devlog/20261211_075_newest_package_version.md` |

### Test Status

- 369 tests passing: `.venv/bin/python -m pytest tests/` (2026-12-11 실측, paleo-server, Python 3.14.4)
- `tests/test_mcp_multi.py` (17 tests) — 여러 패키지 MCP dispatch, stdio, Streamable HTTP
- MCP 서브프로세스 테스트는 `sys.executable`로 서버를 띄움 → venv 활성화 없이도 통과
- `TestMetaPackage` (9 tests) in `tests/test_runtime.py` — kind 인식, meta/tree·bindings·composite-tree
- All fixtures converted to domain-independent generic data
- MCP subprocess tests support `SCODA_DB_PATH` environment variable
- CRUD tests: `tests/test_crud.py` (27 tests) — generic item/category fixture
- Tests use `/api/test/...` URL prefix (package name "test" registered by `_set_paths_for_testing`)

### In Progress

- 없음

### Recent Sessions (2026-03-14 ~ 2026-12-11) Summary

**2026-12-11: v0.3.14 — taxon 이름 검색**
1. MCP 기본 도구 `search_taxa`, 웹 API `/api/{pkg}/taxa/search`. 패키지는 `docs/TAXON_SEARCH.md` 규약(`taxon` 표, junior→senior `SYNONYM_OF`, `taxon_detail`)을 따르면 된다. PaperMeister 의 genera_list 캐시 프록시를 대체할 수 있다.
2. Treatise 4개 패키지 이명 방향 수정 배포 (trilobase v0.3.8: brachiopoda 0.2.8, graptolithina 0.1.4, mollusca 0.1.1, porifera 0.1.1).
3. trilobase v0.3.9 (패키지 10개)가 이름 규칙을 적용해 중복·키릴 글자·잔여물 taxon 을 정리했다. paleo-server 반영 완료. taxon id 는 패키지 버전마다 바뀐다.

**2026-12-11: v0.3.13 — 쿼리 목록 수정**
1. 10개 패키지의 `ui_queries` 에 `id`·`created_at` 이 없어 `list_available_queries`·`/queries` 가 오류 → 있는 칼럼만 읽음. meta-package 는 빈 목록. paleo-server 배포.
2. PaperMeister 0.22.3 이 SCODA MCP(`172.16.116.98:8080/mcp`, 읽기 전용) 사용 중.

**2026-12-11: v0.3.12 — overlay 읽기 전용 + SSE 제거**
1. 운영 웹 서버는 overlay(annotation, preference)를 방문자 모두가 공유 → `SCODA_OVERLAY_READONLY=1` 기본 (웹 API 403, 뷰어 폼 숨김, MCP 쓰기 도구 숨김). 데스크톱은 기본 0.
2. MCP SSE(`/mcp/sse`) 제거, `/mcp` Streamable HTTP만. paleo-server 0.3.12 배포.

**2026-12-11: v0.3.11 — MCP params_json 수정 배포**
1. MCP가 `params_json`(파라미터 선언)을 기본값으로 병합하던 것을 웹 API처럼 선언으로 처리 (devlog #071). paleo-server 0.3.11로 교체.
2. trilobase 세션이 trilobita 0.3.5 (나라별 쿼리 3개 수정) · paleocore 0.1.5 를 릴리스하고 paleo-server `/data`에 넣음.
3. **미결**: scoda-engine "Docs + Hub Pages" workflow가 2026-06-16부터 inactivity로 꺼져 Hub 인덱스가 갱신되지 않음 — jikhanjung 계정으로 Actions에서 Enable + Run 필요. dolfinid는 0.3.9 그대로.

**2026-12-11: v0.3.10 — paleo-server 배포**
1. paleo-server nginx(:8080)가 붙는 `scoda-server`는 이 저장소 `deploy/`의 compose 컨테이너였다. 0.3.5, `0.0.0.0:8081`, Hub TLS 검증 꺼짐 상태였음.
2. KOPRI TLS 검사 프록시(`KOPRI SSL` CA) 때문에 컨테이너 안 검증이 실패 → 호스트 CA 묶음을 빌드 secret `hub_ca` + 런타임 `SCODA_HUB_SSL_CERT`로 (gitignored `deploy/docker-compose.override.yml`).
3. 0.3.10 로컬 빌드로 교체: `127.0.0.1:8081`, `SCODA_ENABLE_MCP=1`, named volume `scoda-data`. 운영 기록은 `DEPLOY.md` (paleo-server 섹션 신설).
4. dolfinid는 0.3.9 그대로 (MCP 꺼짐). Docker Hub에는 0.3.10을 올리지 않음.

**2026-12-11: MCP 정상화 (여러 패키지)**
1. **원인**: MCP 도구가 '활성 패키지' 하나만 봐서, 디렉터리 스캔 서버에서는 legacy 경로(프로젝트 루트 DB)로 떨어졌다. `/mcp/messages`는 Route로 잘못 등록되어 매 POST가 500. SSE는 세션이 워커 메모리에 있어 gunicorn 워커 2개에서 실패.
2. **여러 패키지**: `list_packages` 도구, 모든 built-in에 선택 인자 `package`, 기본 패키지 규칙(활성 → legacy 단일 DB → 유일한 데이터 패키지), 모든 패키지의 dynamic 도구 수집(이름 충돌 시 `package` enum), meta-package는 조회 대상 제외.
3. **전송**: stateless Streamable HTTP를 `/mcp`·`/mcp/`에 추가(워커 수 무관), SSE 메시지는 `Mount`로 수정, MCP 라우트를 `/{package}/`보다 앞에.
4. **CLI**: `--scoda-path`가 여러 파일·디렉터리를 받음, `--package`로 기본 패키지.
5. paleo-server는 0.3.10으로 MCP를 켰다 (아래 항목). dolfinid는 아직 꺼져 있다.

**2026-12-11: paleo-server 개발 환경 + 문서 현행화**
1. **환경**: `.guides` → `../devdocs/guides` 링크, `.venv`(Python 3.14.4) 생성, `pip install -e ./core -e ".[dev]"`.
2. **테스트 수정**: `tests/test_mcp.py`, `tests/test_mcp_basic.py`가 `command="python3"`이라 venv 미활성 시 시스템 python(mcp 없음)이 잡혀 7개 실패 → `sys.executable`. 312 passed.
3. **문서**: HANDOFF, `devlog/DEVLOG_SUMMARY.md`(04월·10~12월 누락분 포함), devlog #068.

**2026-10-23 ~ 11-12: 보안·배포 정비 (v0.3.8 ~ v0.3.9)**
1. **v0.3.8**: emSign ECC Root CA - G3 침해 대응으로 `certifi>=2026.10.19`, 새 `python:3.12-slim`으로 재빌드. mcp 2.x가 `Server.list_tools`를 없애서 `mcp<2`.
2. **v0.3.9**: Dockerfile/compose의 `SCODA_HUB_SSL_VERIFY=0` 기본값 제거 (SHA-256은 같은 미검증 index에서 오므로 방어가 안 됨). 끄기는 opt-in build arg로만.
3. **운영 포트**: dolfinid 컨테이너가 `0.0.0.0:8081`로 노출돼 있던 것을 `127.0.0.1:8081`로 (compose 기본값 `${SCODA_PUBLIC_PORT:-127.0.0.1:8081}`). 운영 레이아웃·변경 기록은 `DEPLOY.md`.
4. **`.guides`**: 비공개 devdocs 가이드 링크 (gitignore, 커밋 금지).

**2026-04-15 ~ 04-16: kstrati 지원**
1. **Correlation chart**: 두 병렬 계층(Formation-Biozone)을 rowspan으로 나란히 보여주는 `correlation` display type.
2. **Map selector**: 배경 지도 + 마커 랜딩 뷰, `supergroup_map` global control, `variant_key`에 `supergroup_id`, `rank_display` suffix.
3. **버전**: 0.3.5 → 0.3.6 (Docker Hub 이미지 태그와 동기화).

**2026-07-10: temp-dir 누수 수정 + OpenGraph 메타태그**
1. **temp-dir 누수 수정**: `PackageRegistry.scan()`이 재빌드 시 이전 `ScodaPackage`를 닫지 않아 스캔마다 temp dir 고아화 (프로덕션 3.5개월 2.9G/3198개). 로컬 dict 원자적 swap 후 이전 패키지 close, per-instance `atexit.register` 제거, `__del__` 안전망 + `close_all()` atexit 1회 등록.
2. **OpenGraph 메타태그**: index.html title `SCODA Desktop` → `SCODA Engine`, og:title/description/type 추가 (링크 공유 미리보기).
3. **버전 업**: v0.3.5 → v0.3.7 (0.3.6은 03-26 빌드 태그가 이미 게시·배포 중이라 건너뜀). Docker 이미지 빌드/푸시 + 컨테이너 교체.

**2026-03-18: P31 Meta-Package 지원 (paleobase)**
1. **Core 인식**: `ScodaPackage.kind`/`is_meta_package`, `meta_tree.json`/`package_bindings.json` 로딩 (`data.db` 없는 패키지).
2. **API**: `/api/{pkg}/meta/tree`, `/meta/bindings`, `/meta/composite-tree` (바인딩 패키지 taxa lazy load), manifest는 meta 전용 필드 위해 JSONResponse 직접 반환.
3. **프론트엔드**: meta-package 감지 → D3 radial tree (Darwin tree-of-life 스타일, brownian motion, 줌/팬), Landing META 배지 + member packages, top-level 패키지 자동 리다이렉트.
4. **버그 수정**: meta 엔드포인트 라우트 순서(catch-all 앞으로), `get_db()` ATTACH 제거(SQLite 10-DB 제한 회피).
5. **버전 업**: v0.3.4 → v0.3.5.

**2026-03-17: Bar chart 서브뷰 + 모바일 고도화**
1. **Bar chart 서브뷰**: D3 stacked bar chart, "Group by" 드롭다운(rank 선택), 툴팁, 범례. `diversity_by_age` SQL 쿼리 (recursive CTE).
2. **Statistics 탭 구조 개편**: 단일 Timeline → 3개 서브탭 (Geologic Timeline, Publication Timeline, Diversity Chart).
3. **Timeline UX 개선**: 컨트롤 패널 위치 조정, axis mode를 compound 서브탭으로 승격, 툴바 버튼 기어 팝업 통합.
4. **Timeline 녹화**: Timeline 서브뷰에 동영상 녹화 기능 추가 (WebMWriter 오프라인 렌더 + Safari MediaRecorder fallback).
5. **모바일 반응형 고도화**: Profile 드롭다운 라벨 숨김, navbar 말줄임, 컨트롤 패널 뷰포트 제한, 검색 입력 `max-width: 30vw`.
6. **버전 업**: v0.3.3 → v0.3.4

**2026-03-15: P30 모바일 UI + 엔진 버전 표시**
1. **P30 모바일 UI**: Landing 스크롤 수정, tree 패널 slide-out 드로어, Removed Taxa 패널 접기/펼치기.
2. **Compound view 모바일 수정**: 서브탭 2행 레이아웃 (profile 드롭다운 + 서브탭 가로 스크롤).
3. **엔진 버전 표시**: Navbar + Landing에 "Powered by {engine_name} v{version}" 표시, `/healthz`에 `engine_name` 추가.
4. **버전 업**: v0.3.0 → v0.3.3

**2026-03-14: P29 Multi-Package Serving**
1. **APIRouter 리팩토링**: 모든 per-package 엔드포인트를 `pkg_router = APIRouter(prefix="/api/{package}")` 로 이동. `Depends(get_package_db)` dependency.
2. **글로벌 엔드포인트**: `GET /api/packages`, `GET /healthz`, `POST /api/hub/sync`.
3. **페이지 라우트**: `GET /` — 단일 패키지 시 302 redirect, 복수 시 `landing.html`. `GET /{package}/` — 뷰어.
4. **Frontend `API_BASE`**: `index.html`에 주입, `app.js`의 18개 fetch URL 교체. `resolveApiUrl()` 유틸.
5. **버전 업**: v0.2.5 → v0.3.0

---

## 2. Next Steps (by priority)

### Tree Snapshot 설계 심화 (P11 후속)

`design/Trilobase_Tree_Snapshot_Design_v1.md`의 설계를 구체화.
검토 결과 tree opinion 패턴은 SCODA 범용 메커니즘으로 설계 가능.
후속 검토 항목: `devlog/20260222_P11_tree_snapshot_design_review.md` Section 7 참조.

주요 미결 항목:
- 2-layer API 경계 (범용 framework + 도메인 plugin)
- Resolve 알고리즘 설계
- 기존 manifest/overlay와의 통합 시나리오
- Phase 0 POC 범위 확정

### S-4: SCODA Back-office (partially done)

P21 CRUD framework가 기반 작업 완료. 남은 항목:
- MCP 서버에 CRUD 도구 등록 (현재 보류)
- Overlay 기반 편집 (.scoda 불변 유지)
- `.scoda` 빌드 버튼 (편집 완료 후 패키징)
- ScodaDesktop GUI에 admin 모드 노출 (현재 CLI 전용)

### P27-4: Admin Backend — Profile 관리 (보류)

소스 txt 업로드 → 신규 profile 등록, addendum 병합.
기존 P21 CRUD는 개인 overlay 편집으로 유지, admin backend는 canonical DB 직접 편집 모드.
도메인 의존성 복잡도로 인해 보류 중.

---

## 3. Key Architecture

### Zero Domain Code Principle

scoda-engine contains no domain-specific code. All domain logic comes from `.scoda` packages.

### 3-DB Architecture

| DB | Role |
|----|------|
| Canonical (main) | Original data inside `.scoda` package |
| Overlay | User annotations and modifications |
| Dependency | Reference DBs connected via ATTACH |

### Multi-Package Serving (P29)

- All per-package API endpoints: `/api/{package}/...` (APIRouter with prefix)
- Global endpoints: `GET /api/packages`, `GET /healthz`, `POST /api/hub/sync`
- Page routes: `GET /` (landing/redirect), `GET /{package}/` (viewer)
- Frontend: `API_BASE = '/api/{package_name}'` injected by template, `resolveApiUrl()` for manifest source URLs
- `PackageRegistry.register_db()` for testing, `_set_paths_for_testing()` auto-registers as "test"

### Meta-Package

- Meta-package: `.scoda` 패키지 중 `kind: "meta-package"` — 자체 DB 없이 `meta_tree.json`과 `package_bindings.json`으로 하위 패키지를 논리적으로 집약
- API: `GET /api/{pkg}/meta/tree`, `/meta/bindings`, `/meta/composite-tree` (lazy-loading)
- Frontend: D3 radial tree 시각화, Brownian motion 애니메이션, lazy-loading 노드 확장
- Landing: top-level 패키지만 표시, META 뱃지, 단일 meta-package일 때 자동 redirect

### Manifest-driven UI

- `ui_manifest` table: defines views, detail modals, and actions
- `ui_queries` table: named SQL queries
- `/api/{package}/queries/<name>/execute`: query execution endpoint
- `/api/{package}/composite/<view>?id=N`: multi-query composite response
- Generic viewer supports: hierarchy (tree/nested_table/tree_chart with radial+rectangular+side-by-side+diff layout), table, detail modal, global search, annotations, compare mode, node watch, removed taxa panel, timeline sub-view
- Tree chart features: visible depth slider, text scale shortcut (`[`/`]`), morph animation video export (WebM)
- Timeline sub-view: `tree_chart_timeline` display type, multiple axis modes, step slider, playback controls, morph between steps, look-ahead caching, video recording
- Bar chart sub-view: D3 stacked bar chart, rank-based grouping, `diversity_by_age` query
- Statistics tab: 3 sub-tabs (Geologic Timeline, Publication Timeline, Diversity Chart)
- Boolean columns: customizable via `true_label`/`false_label`, defaults `BOOLEAN_TRUE_LABEL`/`BOOLEAN_FALSE_LABEL`
- `label_map` 동적 컬럼 label: 행 데이터의 특정 필드 값에 따라 테이블 헤더를 동적으로 결정 (혼합 시 fallback)
- `editable_entities`: admin 모드에서 CRUD UI 자동 생성 (FK autocomplete, readonly_on_edit, post-mutation hooks)
- `global_controls`: 전역 파라미터 셀렉터 (profile 등), overlay DB에 사용자 선택 저장
- Hub Refresh: 서버 재시작 없이 Hub 패키지 갱신 (`POST /api/hub/sync`)
- Mobile responsive: 768px 이하에서 햄버거 메뉴로 전환

### Meta-Package (P31)

- `.scoda` 패키지에 `kind: "meta-package"` — `data.db` 없이 `meta_tree.json` + `package_bindings.json`로 여러 하위 패키지를 하나의 통합 트리로 구성 (예: paleobase → trilobita/brachiopoda/…)
- `ScodaPackage.kind`/`is_meta_package`, `PackageRegistry`가 meta 및 member 패키지 함께 로드
- API: `/api/{pkg}/meta/tree`, `/meta/bindings`, `/meta/composite-tree` (member taxa lazy load)
- `get_db()`는 meta-package에서 ATTACH를 쓰지 않음 (SQLite 10-DB ATTACH 제한 회피)
- UI: D3 radial tree (Darwin tree-of-life 스타일), Landing META 배지, top-level 패키지 자동 리다이렉트

### MCP Tools

- 8 built-in tools (incl. `list_packages`) + dynamic tools from `mcp_tools.json` of every loaded package
- Every tool takes optional `package`; default = active package → legacy single DB → the only data package
- HTTP (`SCODA_ENABLE_MCP=1`): `/mcp` Streamable HTTP stateless (multi-worker safe). SSE removed in 0.3.12
- `SCODA_OVERLAY_READONLY=1` (serve_web default): annotation/preference writes refused (web API 403, MCP write tools hidden)

### Package Layout (Monorepo)

```
core/scoda_engine_core/     # PyPI: scoda-engine-core v0.1.1 (pure stdlib, zero deps)
├── __init__.py             # Public API re-exports
├── scoda_package.py        # Core: .scoda ZIP, DB access, PackageRegistry, register_path
├── hub_client.py           # Hub: fetch index, compare, download, SSL fallback
└── validate_manifest.py    # Manifest validator/linter (pure functions)

scoda_engine/               # PyPI: scoda-engine v0.3.15 (desktop/server)
├── scoda_package.py        # Backward-compat shim → scoda_engine_core
├── app.py                  # FastAPI web server (multi-package APIRouter + CRUD)
├── entity_schema.py        # P21: FieldDef/EntitySchema parser + validation
├── crud_engine.py          # P21: Generic CRUD engine (FK, constraints, hooks)
├── mcp_server.py           # MCP server (stdio/Streamable HTTP)
├── gui.py                  # Tkinter GUI (multi-package serving)
├── serve.py                # uvicorn launcher (--db-path, --mode admin|viewer)
├── serve_web.py            # Production web launcher (gunicorn/Docker)
├── templates/              # index.html (viewer) + landing.html (multi-package)
└── static/                 # Viewer assets (app.js, tree_chart.js, vendor/)
```

---

## 4. Development Setup

### Basic Setup

```bash
git clone <repo-url> scoda-engine
cd scoda-engine
python3 -m venv .venv            # .venv는 gitignore
.venv/bin/pip install -e ./core -e ".[dev,web]"   # web = gunicorn
ln -s ../devdocs/guides .guides  # devdocs 체크아웃이 옆에 있을 때 (gitignore, 커밋 금지)
```

paleo-server(`/home/paleoadmin/projects/scoda-engine`)에는 위 구성이 되어 있다 (2026-12-11).

### Running Tests

```bash
.venv/bin/python -m pytest tests/   # 또는 source .venv/bin/activate 후 pytest tests/
```

### Entry Points

| Purpose | Command |
|---------|---------|
| Web server | `python -m scoda_engine.serve` |
| Web server (임의 경로) | `python -m scoda_engine.serve --scoda-path /path/to/data.scoda` |
| Web server (admin 편집) | `python -m scoda_engine.serve --db-path /path/to/data.db --mode admin` |
| Web server (production) | `python -m scoda_engine.serve_web --scoda-path /path/to/data.scoda` |
| MCP server | `python -m scoda_engine.mcp_server` |
| GUI | `python launcher_gui.py` |
| GUI (임의 경로) | `python launcher_gui.py --scoda-path /path/to/data.scoda` |
| PyInstaller build | `python scripts/build.py` |
| Release packaging | `python scripts/release.py` |

### Version Management

- 두 패키지 독립 SemVer: `scoda-engine-core` (PyPI) / `scoda-engine` (Desktop)
- Git 태그: `core-v*` (Core), `desktop-v*` (Desktop)
- 런타임 접근: `from scoda_engine_core import __version__` / `from scoda_engine import __version__`
- 릴리스 시 `pyproject.toml` + `__init__.py`의 `__version__` 동기화 필수

### Conventions

- Core library: `from scoda_engine_core import ScodaPackage, get_db`
- Desktop/server modules: `from scoda_engine_core import ...` (absolute)
- External/test imports: `from scoda_engine.app import app`
- Backward-compat shim: `scoda_engine.scoda_package` still works via `sys.modules` redirect
- Subprocess calls: `-m` flag (`python -m scoda_engine.mcp_server`)

---

## 5. Key Document References

| Document | Location |
|----------|----------|
| Project setup and rules | `CLAUDE.md` |
| Production deploy (dolfinid) + ops change log | `DEPLOY.md` |
| Future roadmap | `devlog/20260219_P01_future_roadmap.md` |
| Distribution strategy | `devlog/20260220_P05_SCODA_Distribution_and_Architecture_Strategy.md` |
| Core separation plan | `devlog/20260221_P06_core_separation_plan.md` |
| Version management strategy | `devlog/20260221_P07_version_management_strategy.md` |
| Tree Snapshot design | `design/Trilobase_Tree_Snapshot_Design_v1.md` |
| Tree Snapshot review | `devlog/20260222_P11_tree_snapshot_design_review.md` |
| SCODA concepts | `design/SCODA_CONCEPT.md` |
| API reference | `docs/API_REFERENCE.md` |
| MCP guide | `docs/MCP_GUIDE.md` |
| CI workflow | `.github/workflows/test.yml` |
| Release workflow | `.github/workflows/release.yml` |
| Arbitrary path loading (P14) | `devlog/20260224_P14_arbitrary_scoda_path_loading.md` |
| Hub static registry (P15) | `devlog/20260224_P15_scoda_hub_static_registry.md` |
| Hub Manifest spec | `docs/HUB_MANIFEST_SPEC.md` |
| Docs + Hub Pages workflow | `.github/workflows/pages.yml` |
| Hub Dependency UI (P17) | `devlog/20260225_P17_hub_dependency_ui.md` |
| Hub SSL fallback | `devlog/20260225_019_hub_ssl_fallback.md` |
| Radial hierarchy display (P20) | `devlog/20260228_P20_radial_hierarchy_display.md` |
| Global controls framework | `devlog/20260301_026_global_controls_framework.md` |
| Preferences API | `devlog/20260301_027_preferences_api.md` |
| CRUD framework (P21) | `devlog/20260301_028_crud_framework.md` |
| Production web viewer (P22) | `devlog/20260302_P22_production_web_viewer.md` |
| Tree chart layout mode (P23) | `devlog/20260302_P23_tree_chart_layout_mode.md` |
| Side-by-Side Tree refactoring (P24) | `devlog/20260307_P24_side_by_side_tree_refactoring.md` |
| Diff Tree 시각화 | `devlog/20260307_041_diff_tree.md` |
| P26: Search + Watch + Removed | `devlog/20260311_P26_impl_tree_search_watch_removed.md` |
| P27 계획 | `devlog/20260312_P27_admin_backend_and_hub_refresh.md` |
| P27 구현 (Hub Refresh, 모바일 UI, 동영상) | `devlog/20260312_P27_impl_hub_refresh_mobile_ui_video.md` |
| Composite bugfix + depth slider | `devlog/20260313_046_composite_bugfix_and_tree_depth_slider.md` |
| Text scale keyboard shortcut | `devlog/20260313_047_tree_text_scale_keyboard_shortcut.md` |
| P28 계획 (Timeline) | `devlog/20260313_P28_geologic_time_and_publication_timeline.md` |
| P28 구현 (Timeline sub-view) | `devlog/20260314_048_timeline_subview_implementation.md` |
| Vendor JS 번들링 | `devlog/20260314_049_vendor_js_bundling.md` |
| Version bump + docker-compose 자동화 | `devlog/20260314_050_bump_version_docker_and_misc.md` |
| Timeline 축 전환 빈 트리 bugfix | `devlog/20260314_051_timeline_axis_switch_bugfix.md` |
| Timeline 빈 스텝 무한 루프 bugfix | `devlog/20260314_052_timeline_empty_step_infinite_loop_fix.md` |
| P29 구현 (Multi-Package Serving) | `devlog/20260314_053_P29_multi_package_serving_impl.md` |
| P30 모바일 UI 개선 | `devlog/20260315_P30_mobile_ui_improvements.md` |
| Removed Panel 접기/펼치기 | `devlog/20260315_055_removed_panel_collapsible.md` |
| Compound view 모바일 서브탭 | `devlog/20260315_056_compound_view_mobile_subtabs.md` |
| 엔진 버전 표시 (Navbar/Landing) | `devlog/20260315_057_engine_version_in_navbar.md` |
| Timeline 모바일 UX 개선 | `devlog/20260317_058_timeline_mobile_ux_improvements.md` |
| 모바일 반응형 + Timeline 녹화 | `devlog/20260317_059_mobile_responsive_and_timeline_record.md` |
| Bar chart + Statistics 탭 | `devlog/20260317_060_bar_chart_and_statistics_tab.md` |
| P31 계획 (Meta-Package 지원) | `devlog/20260318_P31_paleobase_meta_package_engine_support.md` |
| Meta-Package 구현 (Phase 1-4) | `devlog/20260318_061_meta_package_support.md` |
| Meta-Package UI 개선 + 버그 수정 | `devlog/20260318_062_meta_package_ui_polish.md` |
| temp-dir 누수 수정 | `devlog/20260710_066_fix_temp_dir_leak_registry_scan.md` |
| OpenGraph 메타태그 + 타이틀 | `devlog/20260710_067_og_meta_tags_and_title.md` |
| Correlation chart display | `devlog/20260415_063_correlation_chart_display.md` |
| Map selector + rank_display | `devlog/20260416_065_map_selector_and_rank_display.md` |
| 보안·배포 정비 + 개발 환경 (v0.3.8~0.3.9) | `devlog/20261211_068_security_deploy_hardening_and_env.md` |
| MCP 여러 패키지 + Streamable HTTP | `devlog/20261211_069_mcp_multi_package.md` |
| MCP guide | `docs/MCP_GUIDE.md` |
| paleo-server 배포 0.3.10 + KOPRI 프록시 CA | `devlog/20261211_070_paleo_server_deploy_0.3.10.md` |
