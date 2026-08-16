// 제출 요청 검증 — 순수 함수만 (단위 테스트 대상).
//
// v1 의도적 축소 (부록 C 대비): 3단계 API 대신 단일 JSON 제출(파일별 base64 —
// 팩이 수 KB~수백 KB라 스트리밍 불필요), PoW/Turnstile 미구현(TODO — 남용 급증 시
// 부록 C §4의 hashcash 설계를 적용), 내용(cfg) 검증은 CI 담당(Worker 무파싱 원칙).

export interface SubmitFile {
  path: string;
  contentBase64: string;
}

export interface SubmitRequest {
  schema: string; // "kerbaloc/submit@1"
  modId: string;
  variantId: string;
  nick: string;
  note?: string;
  keysTranslated: number;
  keysTarget: number;
  srcSha256: string;
  model?: string;
  files: SubmitFile[];
}

export const LIMITS = {
  maxFiles: 8,
  maxTotalDecodedBytes: 2 * 1024 * 1024, // 2 MiB
  maxNoteChars: 500,
} as const;

const PATH_RE = /^(pack\.json|Localization\/[A-Za-z0-9._-]+\.cfg|Patches\/[A-Za-z0-9._-]+\.cfg)$/;
const NICK_RE = /^[A-Za-z0-9가-힣][A-Za-z0-9가-힣 _.-]{0,23}$/;
const MOD_ID_RE = /^(local\.)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const VARIANT_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]{1,50}$/;
const SRC_HASH_RE = /^v\d+:sha256:[0-9a-f]{64}$/;

function decodedLen(b64: string): number {
  // base64 길이로 디코드 크기 추정 (패딩 보정)
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** 오류 메시지 목록 반환. 빈 배열 = 통과. */
export function validateSubmit(req: unknown): string[] {
  const errors: string[] = [];
  if (typeof req !== "object" || req === null) return ["본문이 JSON 객체가 아님"];
  const r = req as Partial<SubmitRequest>;

  if (r.schema !== "kerbaloc/submit@1") errors.push("schema는 kerbaloc/submit@1 이어야 함");
  if (typeof r.modId !== "string" || !MOD_ID_RE.test(r.modId)) errors.push("modId 형식 위반");
  if (typeof r.variantId !== "string" || !VARIANT_RE.test(r.variantId))
    errors.push("variantId 형식 위반 (YYYY-MM-DD-method-nick)");
  if (typeof r.nick !== "string" || !NICK_RE.test(r.nick)) errors.push("닉네임 형식 위반 (1~24자)");
  if (r.note !== undefined && (typeof r.note !== "string" || r.note.length > LIMITS.maxNoteChars))
    errors.push(`note는 ${LIMITS.maxNoteChars}자 이하`);
  if (typeof r.srcSha256 !== "string" || !SRC_HASH_RE.test(r.srcSha256))
    errors.push("srcSha256 형식 위반");
  if (!Number.isInteger(r.keysTranslated) || !Number.isInteger(r.keysTarget))
    errors.push("keysTranslated/keysTarget는 정수");

  if (!Array.isArray(r.files) || r.files.length === 0) {
    errors.push("files 비어 있음");
    return errors;
  }
  if (r.files.length > LIMITS.maxFiles) errors.push(`파일 수 초과 (≤${LIMITS.maxFiles})`);
  let total = 0;
  const seen = new Set<string>();
  let hasPackJson = false;
  let hasCfg = false;
  for (const f of r.files) {
    if (typeof f?.path !== "string" || !PATH_RE.test(f.path)) {
      errors.push(`허용되지 않은 경로: ${String(f?.path).slice(0, 80)}`);
      continue;
    }
    if (seen.has(f.path)) errors.push(`중복 경로: ${f.path}`);
    seen.add(f.path);
    if (f.path === "pack.json") hasPackJson = true;
    if (f.path.startsWith("Localization/")) hasCfg = true;
    if (typeof f.contentBase64 !== "string" || !B64_RE.test(f.contentBase64)) {
      errors.push(`${f.path}: base64 아님`);
      continue;
    }
    total += decodedLen(f.contentBase64);
  }
  if (!hasPackJson) errors.push("pack.json 필수");
  if (!hasCfg) errors.push("Localization/*.cfg 필수");
  if (total > LIMITS.maxTotalDecodedBytes)
    errors.push(`총 크기 초과: ${total}B > ${LIMITS.maxTotalDecodedBytes}B`);
  return errors;
}

/** PR 본문 인젝션 방어: 멘션·이슈 자동 종료·마크다운 특수문자 무력화 (부록 C §3.4). */
export function sanitizeForPr(s: string): string {
  const ZWSP = "​";
  return s
    .replace(/[\u0000-\u001f\u202a-\u202e]/g, "") // 제어·RTL 오버라이드 제거
    .replace(/@/g, `@${ZWSP}`)
    .replace(/#(\d)/g, `#${ZWSP}$1`)
    .replace(/(close[sd]?|fix(e[sd])?|resolve[sd]?)(\s+#)/gi, `$1${ZWSP}$3`)
    .replace(/[`<>|[\]]/g, (c) => `\\${c}`)
    .slice(0, 1000);
}

export function prBody(r: SubmitRequest): string {
  const nick = sanitizeForPr(r.nick);
  const note = r.note ? `\n### 기여자 메모\n> ${sanitizeForPr(r.note)}\n` : "";
  return `## 번역팩 업로드 (익명 프록시 자동 생성)

| 항목 | 값 |
|---|---|
| 모드 | \`${r.modId}\` |
| 변형 | \`${r.variantId}\` |
| 기여자 닉네임 | ${nick} |
| 모델 | \`${r.model ?? "unknown"}\` |
| 커버리지 (신고값·미검증) | ${r.keysTranslated} / ${r.keysTarget} |
| 소스 해시 | \`${r.srcSha256}\` |
${note}
### 검수자 안내
- 익명 프록시 경유 제출 — 닉네임은 자기 신고값입니다.
- CI 검증(cfg 라운드트립·스키마) 통과 후 머지하세요. 부적절하면 브랜치째 닫으면 됩니다.
`;
}
