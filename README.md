# kerbaloc-proxy

KerbaLoc 익명 업로드 프록시 — 사용자가 **계정·API 키 없이** 번역팩을 공유하면, 이 Cloudflare Worker가 운영자 자격증명으로 [kerbaloc-db](https://github.com/csh1668/kerbaloc-db)에 자동 PR을 생성합니다.

- `GET /v1/health` — 상태·한도
- `POST /v1/submit` — `kerbaloc/submit@1` JSON (파일별 base64) → 검증 → 레이트리밋(DO) → 브랜치+PR → `{prUrl}`
  - `kerbaloc/submit-batch@1` — 여러 팩(≤100개, 디코드 총 20MiB)을 한 브랜치·한 커밋·한 PR로 제출

원칙: Worker는 팩 내용을 파싱하지 않음(표면 검증만 — 경로 allowlist·크기·형식·PR 인젝션 새니타이즈). 내용 검증은 kerbaloc-db CI, 최종 게이트는 사람 검수.

## 운영

    npm test                # vitest (workers pool)
    npx wrangler deploy     # 배포
    npx wrangler secret put GH_PAT   # 운영자 fine-grained PAT (kerbaloc-db 한정, Contents/PR RW, 만료 없음)

레이트리밋: IP 3/시·10/일, 전역 30/시·200/일 (Durable Object SQLite).
설계: kerbaloc 레포 `docs/superpowers/specs/appendix/2026-08-16-C-upload-proxy.md`(원설계)·`H`(A′ 단순화) — v1은 요청 1회 = PR 1개(단일·일괄)로 축소.
