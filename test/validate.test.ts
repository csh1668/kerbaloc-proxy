import { describe, expect, it } from "vitest";
import { batchPrBody, prBody, sanitizeForPr, validateBatch, validateSubmit } from "../src/validate";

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

function goodPack(modId = "CommunityResourcePack") {
  const { schema, nick, ...pack } = goodReq();
  return { ...pack, modId };
}

function goodBatch() {
  return {
    schema: "kerbaloc/submit-batch@1",
    nick: "홍길동",
    packs: [goodPack("ModA"), goodPack("ModB")],
  };
}

describe("validateBatch", () => {
  it("정상 일괄 요청 통과", () => {
    expect(validateBatch(goodBatch())).toEqual([]);
  });

  it("잘못된 schema 거부", () => {
    const r = goodBatch();
    (r as any).schema = "kerbaloc/submit@1";
    expect(validateBatch(r).some((e) => e.includes("schema"))).toBe(true);
  });

  it("packs 비어 있으면 거부", () => {
    const r = goodBatch();
    r.packs = [];
    expect(validateBatch(r).some((e) => e.includes("packs"))).toBe(true);
  });

  it("팩 수 상한", () => {
    const r = goodBatch();
    r.packs = Array.from({ length: 101 }, (_, i) => goodPack(`Mod${i}`));
    expect(validateBatch(r).some((e) => e.includes("팩 수 초과"))).toBe(true);
  });

  it("중복 (modId, variantId) 거부", () => {
    const r = goodBatch();
    r.packs = [goodPack("ModA"), goodPack("ModA")];
    expect(validateBatch(r).some((e) => e.includes("중복 팩"))).toBe(true);
  });

  it("팩별 오류에 모드 라벨 포함", () => {
    const r = goodBatch();
    (r.packs[1] as any).files = [r.packs[1].files[1]]; // pack.json 누락
    expect(validateBatch(r).some((e) => e.includes("packs[ModB]") && e.includes("pack.json"))).toBe(
      true,
    );
  });

  it("경로 이탈은 팩 내부에서도 거부", () => {
    const r = goodBatch();
    r.packs[0].files.push({ path: "../evil.cfg", contentBase64: btoa("x") });
    expect(validateBatch(r).some((e) => e.includes("허용되지 않은 경로"))).toBe(true);
  });
});

describe("batchPrBody", () => {
  it("모든 팩이 표에 나열되고 닉네임 새니타이즈", () => {
    const r = goodBatch();
    (r as any).nick = "a@b";
    const body = batchPrBody(r as any);
    expect(body).toContain("ModA");
    expect(body).toContain("ModB");
    expect(body).toContain("2개 모드");
    expect(body).not.toContain("a@b");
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
