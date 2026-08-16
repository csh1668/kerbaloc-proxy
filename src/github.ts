// GitHub REST 시퀀스: base ref → blob들 → tree → commit → branch → PR (부록 C §3.2).
// 자격증명: 운영자 무기한 fine-grained PAT (A′안, 부록 H) — 레포 1개 스코프라
// 유출 시 피해가 브랜치·PR 생성에 국한된다.

import type { SubmitRequest } from "./validate";
import { prBody } from "./validate";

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
