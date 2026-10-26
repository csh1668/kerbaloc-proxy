// GitHub REST 시퀀스: base ref → blob들 → tree → commit → branch → PR (부록 C §3.2).
// 자격증명: 운영자 무기한 fine-grained PAT (A′안, 부록 H) — 레포 1개 스코프라
// 유출 시 피해가 브랜치·PR 생성에 국한된다.

import type { BatchSubmitRequest, SubmitRequest } from "./validate";
import { batchPrBody, prBody } from "./validate";

const API = "https://api.github.com";

async function gh(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<any> {
  const resp = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "kerbaloc-proxy/0.1",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`GitHub ${method} ${path} → ${resp.status}: ${text.slice(0, 300)}`);
  }
  return resp.json();
}

export interface SubmitResult {
  prUrl: string;
  prNumber: number;
  branch: string;
}

export async function createSubmissionPr(
  token: string,
  repo: string,
  req: SubmitRequest,
  submissionId: string,
): Promise<SubmitResult> {
  const base = await gh(token, "GET", `/repos/${repo}/git/ref/heads/main`);
  const baseSha: string = base.object.sha;
  const baseCommit = await gh(token, "GET", `/repos/${repo}/git/commits/${baseSha}`);
  const baseTree: string = baseCommit.tree.sha;

  const prefix = `packs/${req.modId}/ko/variants/${req.variantId}/`;
  const treeItems = [];
  for (const f of req.files) {
    const blob = await gh(token, "POST", `/repos/${repo}/git/blobs`, {
      content: f.contentBase64,
      encoding: "base64",
    });
    treeItems.push({ path: prefix + f.path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const tree = await gh(token, "POST", `/repos/${repo}/git/trees`, {
    base_tree: baseTree,
    tree: treeItems,
  });
  const commit = await gh(token, "POST", `/repos/${repo}/git/commits`, {
    message: `feat(ko/${req.modId}): ${req.variantId} 업로드 (익명 제출 ${submissionId})`,
    tree: tree.sha,
    parents: [baseSha],
  });
  const branch = `upload/ko/${req.modId}/${submissionId}`;
  await gh(token, "POST", `/repos/${repo}/git/refs`, {
    ref: `refs/heads/${branch}`,
    sha: commit.sha,
  });
  const pr = await gh(token, "POST", `/repos/${repo}/pulls`, {
    title: `[팩] ${req.modId} / ${req.variantId}`,
    head: branch,
    base: "main",
    body: prBody(req) + `\n<!-- kerbaloc-proxy: submissionId=${submissionId} -->\n`,
    maintainer_can_modify: true,
  });
  return { prUrl: pr.html_url, prNumber: pr.number, branch };
}

/** base64 → UTF-8 문자열. 유효하지 않은 UTF-8이면 throw (fatal). */
function b64ToUtf8(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
}

/** 여러 팩을 한 브랜치·한 커밋·한 PR로 제출.
 *  파일은 blob API 대신 tree의 인라인 content로 올린다 — 팩이 100개라도
 *  GitHub 호출이 6회로 고정된다 (Workers 서브리퀘스트 상한 대응).
 *  팩 파일(pack.json·cfg)은 항상 UTF-8이므로 인라인 가능. */
export async function createBatchSubmissionPr(
  token: string,
  repo: string,
  req: BatchSubmitRequest,
  submissionId: string,
): Promise<SubmitResult> {
  const base = await gh(token, "GET", `/repos/${repo}/git/ref/heads/main`);
  const baseSha: string = base.object.sha;
  const baseCommit = await gh(token, "GET", `/repos/${repo}/git/commits/${baseSha}`);
  const baseTree: string = baseCommit.tree.sha;

  const treeItems = [];
  for (const p of req.packs) {
    const prefix = `packs/${p.modId}/ko/variants/${p.variantId}/`;
    for (const f of p.files) {
      treeItems.push({
        path: prefix + f.path,
        mode: "100644",
        type: "blob",
        content: b64ToUtf8(f.contentBase64),
      });
    }
  }
  const tree = await gh(token, "POST", `/repos/${repo}/git/trees`, {
    base_tree: baseTree,
    tree: treeItems,
  });
  const commit = await gh(token, "POST", `/repos/${repo}/git/commits`, {
    message: `feat(ko): ${req.packs.length}개 팩 일괄 업로드 (익명 제출 ${submissionId})`,
    tree: tree.sha,
    parents: [baseSha],
  });
  const branch = `upload/ko/batch/${submissionId}`;
  await gh(token, "POST", `/repos/${repo}/git/refs`, {
    ref: `refs/heads/${branch}`,
    sha: commit.sha,
  });
  const pr = await gh(token, "POST", `/repos/${repo}/pulls`, {
    title: `[팩] 일괄 업로드 — ${req.packs.length}개 모드`,
    head: branch,
    base: "main",
    body: batchPrBody(req) + `\n<!-- kerbaloc-proxy: submissionId=${submissionId} -->\n`,
    maintainer_can_modify: true,
  });
  return { prUrl: pr.html_url, prNumber: pr.number, branch };
}
