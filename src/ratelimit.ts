// 레이트리밋 Durable Object (SQLite 백엔드 — 무료 티어).
// KV는 쓰기 1000/일 + 최종적 일관성이라 부적합 (부록 C §4·H).
// 정책: IP해시 3/시간·10/일, 전역 30/시간·200/일 (GitHub 2차 제한 500/시 역산).

import { DurableObject } from "cloudflare:workers";

export const POLICY = {
  perIpPerHour: 3,
  perIpPerDay: 10,
  globalPerHour: 30,
  globalPerDay: 200,
} as const;

export class RateLimiter extends DurableObject {
  sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS events (ts INTEGER NOT NULL, ip_hash TEXT NOT NULL)",
    );
  }

  /** 허용되면 기록 후 null, 거부되면 사유 문자열. */
  check(ipHash: string): string | null {
    const now = Date.now();
    const hourAgo = now - 3600_000;
    const dayAgo = now - 86_400_000;
    this.sql.exec("DELETE FROM events WHERE ts < ?", dayAgo);

    const count = (where: string, ...args: unknown[]): number =>
      Number(this.sql.exec(`SELECT COUNT(*) AS n FROM events WHERE ${where}`, ...args).one().n);

    if (count("ip_hash = ? AND ts > ?", ipHash, hourAgo) >= POLICY.perIpPerHour)
      return "IP 시간당 한도 초과 — 잠시 후 다시 시도하세요";
    if (count("ip_hash = ? AND ts > ?", ipHash, dayAgo) >= POLICY.perIpPerDay)
      return "IP 일일 한도 초과";
    if (count("ts > ?", hourAgo) >= POLICY.globalPerHour) return "전체 시간당 한도 초과";
    if (count("ts > ?", dayAgo) >= POLICY.globalPerDay) return "전체 일일 한도 초과";

    this.sql.exec("INSERT INTO events (ts, ip_hash) VALUES (?, ?)", now, ipHash);
    return null;
  }
}
