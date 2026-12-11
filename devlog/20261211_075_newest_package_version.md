# 075. 같은 패키지의 여러 버전: 버전 번호로 최신 선택 (v0.3.15, core 0.1.2)

**날짜:** 2026-12-11
**유형:** fix

## 문제

`/data` 에 같은 패키지의 파일이 둘 이상 있으면(trilobase v0.3.10 배치 때 이전 파일 4개가 남음), 레지스트리는
`*.scoda` 를 **파일 이름 문자열**로 정렬해 마지막 파일이 이름을 덮어쓰게 했다. 의존성(`name-*.scoda`, paleocore 자동 탐색)도
같은 방식이었다.
- `0.1.10` 보다 `0.1.9` 를 새것으로 고른다.
- 버려질 이전 파일도 `ScodaPackage` 로 열어 압축을 풀고(/tmp/scoda_*) 메모리를 쓴다.

## 변경 (`scoda_engine_core/scoda_package.py`)

- `_read_manifest()`: 압축을 풀지 않고 `manifest.json` 만 읽는다.
- `_newest_per_name()`: 패키지 이름마다 manifest 버전(semver, 숫자 비교)이 가장 높은 파일 하나만 남긴다.
  나머지는 경고 로그("is older than … ignoring")만 남기고 열지 않는다.
- `_latest_versioned()`: 의존성·paleocore 탐색도 버전 번호로 고른다.
- `PackageRegistry.scan()` 와 의존성 해석 세 곳에 적용했다. 레거시 단일 패키지 `_resolve_paths` 는 그대로다.

## 검증

- 테스트 369 passed (+1 `test_scan_keeps_newest_version_numerically`: 0.1.9 / 0.1.10 / 0.1.2 → 0.1.10).
- paleo-server 0.3.15 배포:
  - 로그에 이전 파일 4개를 무시했다는 경고가 남았다. 패키지 13개만 압축을 풀었다(/tmp/scoda_* 13개).
  - 버전은 bryozoa 0.1.2, ostracoda 0.1.5, paleocore 0.1.6, porifera 0.1.3 이다.
- 이전 파일 4개(porifera-0.1.2, paleocore-0.1.5, ostracoda-0.1.4, bryozoa-0.1.1)는 백업(`~/backups/scoda-server-20261211-v0310/data/`)과 sha256 이 같은 것을 확인한 뒤 `/data` 에서 지웠다.
  - 지금 `/data` 에는 패키지마다 파일이 하나다.
