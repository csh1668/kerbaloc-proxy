// kerbaloc-proxy — 계정 없는 번역팩 공유의 서버 측 대행자.
// Worker는 팩 내용을 파싱하지 않는다(표면 검증만) — 내용 검증은 kerbaloc-db CI 담당.

import { createBatchSubmissionPr, createSubmissionPr } from "./github";
import type { RateLimiter } from "./ratelimit";
import {
  LIMITS,
  validateBatch,
  validateSubmit,
  type BatchSubmitRequest,
  type SubmitRequest,
} from "./validate";

export { RateLimiter } from "./ratelimit";

export interface Env {
  REPO: string;
  GH_PAT: string;
  RATE_LIMITER: DurableObjectNamespace<RateLimiter>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
    },
  });
}

async function ipHash(ip: string): Promise<string> {
  // 원시 IP 미저장 — sha256 앞 16바이트만 (부록 C §4; pepper는 v1 생략)
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  return [...new Uint8Array(d).slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function ulid(): string {
  // 시간순 정렬 가능한 간이 ID (충돌 방지용 랜덤 6바이트)
  const t = Date.now().toString(36);
  const r = [...crypto.getRandomValues(new Uint8Array(6))]
    .map((b) => b.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 8);
  return `${t}-${r}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return json(204, {});

    if (request.method === "GET" && url.pathname === "/v1/health") {
      return json(200, {
        status: "ok",
        uploads_enabled: Boolean(env.GH_PAT),
        repo: env.REPO,
        limits: LIMITS,
      });
    }

    if (request.method === "POST" && url.pathname === "/v1/submit") {
      if (!env.GH_PAT) return json(503, { error: "uploads_disabled" });
      // 본문 크기 가드 (base64 팽창 고려 — 일괄 20MiB 디코드 기준 30MB)
      const len = Number(request.headers.get("content-length") ?? "0");
      if (len > 30_000_000) return json(413, { error: "too_large" });

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return json(400, { error: "invalid_json" });
      }
      const isBatch =
        typeof body === "object" &&
        body !== null &&
        (body as { schema?: unknown }).schema === "kerbaloc/submit-batch@1";
      if (!isBatch && len > 3_500_000) return json(413, { error: "too_large" });
      const errors = isBatch ? validateBatch(body) : validateSubmit(body);
      if (errors.length > 0) return json(400, { error: "validation_failed", details: errors });

      const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
      const limiter = env.RATE_LIMITER.getByName("global");
      const denied = await limiter.check(await ipHash(ip));
      if (denied) return json(429, { error: "rate_limited", message: denied });

      try {
        const result = isBatch
          ? await createBatchSubmissionPr(env.GH_PAT, env.REPO, body as BatchSubmitRequest, ulid())
          : await createSubmissionPr(env.GH_PAT, env.REPO, body as SubmitRequest, ulid());
        return json(201, result);
      } catch (e) {
        console.log("submit_failed", String(e).slice(0, 300));
        return json(502, { error: "github_error", message: String(e).slice(0, 200) });
      }
    }

    return json(404, { error: "not_found" });
  },
};
