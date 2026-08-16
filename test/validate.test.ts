import { describe, expect, it } from "vitest";
import { prBody, sanitizeForPr, validateSubmit } from "../src/validate";

function goodReq() {
  return {
    schema: "kerbaloc/submit@1",
    modId: "CommunityResourcePack",
    variantId: "2026-08-16-gemini31flashlite-nick",
    nick: "홍길동",
    keysTranslated: 100,
    keysTarget: 120,
    srcSha256: `v1:sha256:${"a".repeat(64)}`,
    model: "gemini-3.1-flash-lite",
    files: [
      { path: "pack.json", contentBase64: btoa("{}") },
      { path: "Localization/ko.cfg", contentBase64: btoa("Localization {}") },
    ],
  };
}

describe("validateSubmit", () => {
  it("정상 요청 통과", () => {
    expect(validateSubmit(goodReq())).toEqual([]);
  });

  it("경로 이탈 거부", () => {
    const r = goodReq();
    r.files.push({ path: "../../.github/workflows/evil.yml", contentBase64: btoa("x") });
    expect(validateSubmit(r).some((e) => e.includes("허용되지 않은 경로"))).toBe(true);
  });

  it("절대경로·백슬래시 거부", () => {
    for (const p of ["C:\\evil.cfg", "/etc/passwd", "Localization\\ko.cfg"]) {
      const r = goodReq();
      r.files[1].path = p;
      expect(validateSubmit(r).length).toBeGreaterThan(0);
    }
  });

  it("pack.json·cfg 필수", () => {
    const r = goodReq();
    r.files = [r.files[1]];
    expect(validateSubmit(r).some((e) => e.includes("pack.json"))).toBe(true);
  });

  it("총 크기 상한", () => {
    const r = goodReq();
    r.files[1].contentBase64 = "A".repeat(3_000_000); // ≈2.25MB 디코드
    expect(validateSubmit(r).some((e) => e.includes("총 크기"))).toBe(true);
  });

  it("variantId·닉네임 형식", () => {
    const r1 = goodReq();
    (r1 as any).variantId = "UPPER-Case";
    expect(validateSubmit(r1).length).toBeGreaterThan(0);
    const r2 = goodReq();
    (r2 as any).nick = "";
    expect(validateSubmit(r2).length).toBeGreaterThan(0);
  });
});

describe("sanitizeForPr", () => {
  it("멘션·이슈 종료 키워드 무력화", () => {
    const out = sanitizeForPr("@everyone fixes #123 closes #4");
    expect(out).not.toContain("@everyone");
    expect(out).not.toMatch(/fixes #\d/);
  });

  it("마크다운 특수문자 이스케이프", () => {
    expect(sanitizeForPr("<img>[x](y)`z`")).not.toContain("<img>");
  });
});

describe("prBody", () => {
  it("닉네임이 새니타이즈되어 삽입", () => {
    const r = goodReq();
    (r as any).nick = "a@b";
    const body = prBody(r as any);
    expect(body).toContain("CommunityResourcePack");
    expect(body).not.toContain("a@b"); // ZWSP 삽입됨
  });
});
