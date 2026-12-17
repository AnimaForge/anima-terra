import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildEvidenceMessage,
  createEvidenceServer,
  type ProjectRoles,
} from "../api/evidence-server.ts";

// Standard Hardhat local test accounts (never hold real funds).
const huvudman = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const entreprenor = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const provtagare = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const stranger = privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const WEBP_BYTES = Buffer.from("RIFF\x10\x00\x00\x00WEBPfake", "latin1");
const PDF_BYTES = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "utf8");

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

describe("Evidence API", () => {
  let tmpDir: string;
  let baseUrl: string;
  let closeServer: () => Promise<void>;
  let currentTime = 1_766_000_000;

  const projects = new Map<string, ProjectRoles>([
    [
      "1",
      {
        huvudman: huvudman.address,
        entreprenor: entreprenor.address,
        provtagare: provtagare.address,
      },
    ],
    [
      "2",
      {
        huvudman: huvudman.address,
        entreprenor: entreprenor.address,
        provtagare: provtagare.address,
      },
    ],
  ]);

  beforeEach(async () => {
    currentTime = 1_766_000_000;
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "anima-terra-api-"));
    const server = createEvidenceServer({
      dataDir: tmpDir,
      maxBytes: 1024,
      now: () => currentTime,
      getProjectRoles: async (id) => projects.get(id.toString()) ?? null,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(async () => {
    await closeServer();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  async function upload(
    account: typeof provtagare,
    projectId: bigint,
    body: Buffer,
    overrides: Record<string, string> = {},
  ): Promise<Response> {
    const hash = sha256Hex(body);
    const sig = await account.signMessage({
      message: buildEvidenceMessage("upload", projectId, hash, currentTime),
    });
    return fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Project-Id": projectId.toString(),
        "X-Evidence-Sha256": `0x${hash}`,
        "X-Evidence-Timestamp": String(currentTime),
        "X-Evidence-Signature": sig,
        ...overrides,
      },
      body: new Uint8Array(body),
    });
  }

  it("stores JPEG, PNG, WebP, and PDF from registered roles and serves exact bytes", async () => {
    const cases: Array<[Buffer, string, typeof provtagare]> = [
      [JPEG_BYTES, "image/jpeg", provtagare],
      [PNG_BYTES, "image/png", entreprenor],
      [WEBP_BYTES, "image/webp", huvudman],
      [PDF_BYTES, "application/pdf", huvudman],
    ];

    for (const [bytes, expectedMime, account] of cases) {
      const res = await upload(account, 1n, bytes);
      assert.equal(res.status, 201);
      const json = (await res.json()) as { sha256: string; mime: string; bytes: number; uploader: string };
      assert.equal(json.sha256, `0x${sha256Hex(bytes)}`);
      assert.equal(json.mime, expectedMime);
      assert.equal(json.bytes, bytes.length);
      assert.equal(json.uploader, account.address);

      const getRes = await fetch(`${baseUrl}/api/evidence/${json.sha256}`);
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get("content-type"), expectedMime);
      assert.equal(getRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(getRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");
      assert.equal(getRes.headers.get("cache-control"), "no-store");
      const downloaded = Buffer.from(await getRes.arrayBuffer());
      assert.deepEqual(downloaded, bytes);
    }
  });

  it("handles idempotent retry and blocks cross-project hash collision", async () => {
    const first = await upload(provtagare, 1n, JPEG_BYTES);
    assert.equal(first.status, 201);

    const retry = await upload(provtagare, 1n, JPEG_BYTES);
    assert.equal(retry.status, 200);

    const conflict = await upload(provtagare, 2n, JPEG_BYTES);
    assert.equal(conflict.status, 409);
  });

  it("exposes a tampered disk file when client re-hashes downloaded bytes", async () => {
    const res = await upload(provtagare, 1n, JPEG_BYTES);
    assert.equal(res.status, 201);
    const hash = sha256Hex(JPEG_BYTES);

    const filePath = path.join(tmpDir, "files", hash);
    const tampered = Buffer.from(readFileSync(filePath));
    tampered[tampered.length - 1] ^= 0xff;
    writeFileSync(filePath, tampered);

    const getRes = await fetch(`${baseUrl}/api/evidence/${hash}`);
    assert.equal(getRes.status, 200);
    const served = Buffer.from(await getRes.arrayBuffer());
    assert.notEqual(sha256Hex(served), hash);
  });

  it("rejects tampered hash, empty file, oversized file, and disguised non-image payloads", async () => {
    const badHash = await upload(provtagare, 1n, JPEG_BYTES, {
      "X-Evidence-Sha256": `0x${"a".repeat(64)}`,
    });
    assert.equal(badHash.status, 400);

    const empty = await upload(provtagare, 1n, Buffer.alloc(0));
    assert.equal(empty.status, 400);

    const tooBig = Buffer.concat([JPEG_BYTES, Buffer.alloc(1025)]);
    const over = await upload(provtagare, 1n, tooBig);
    assert.equal(over.status, 413);

    const htmlDisguised = Buffer.from("<script>alert(1)</script>", "utf8");
    const unsupported = await upload(provtagare, 1n, htmlDisguised, {
      "Content-Type": "image/jpeg",
    });
    assert.equal(unsupported.status, 415);
  });

  it("rejects stale timestamps, bad signatures, strangers, unknown projects, and bad hash paths", async () => {
    const staleSig = await provtagare.signMessage({
      message: buildEvidenceMessage("upload", 1n, sha256Hex(JPEG_BYTES), currentTime - 600),
    });
    const stale = await upload(provtagare, 1n, JPEG_BYTES, {
      "X-Evidence-Timestamp": String(currentTime - 600),
      "X-Evidence-Signature": staleSig,
    });
    assert.equal(stale.status, 401);

    const badSig = await upload(provtagare, 1n, JPEG_BYTES, {
      "X-Evidence-Signature": "0xnothex",
    });
    assert.equal(badSig.status, 401);

    const unauth = await upload(stranger, 1n, JPEG_BYTES);
    assert.equal(unauth.status, 403);

    const missingProject = await upload(provtagare, 999n, JPEG_BYTES);
    assert.equal(missingProject.status, 404);

    const traversal = await fetch(`${baseUrl}/api/evidence/..%2Fevidence.sqlite`);
    assert.equal(traversal.status, 400);
  });

  it("supports GDPR erasure by uploader or huvudman and rejects other roles", async () => {
    const uploadRes = await upload(provtagare, 1n, JPEG_BYTES);
    assert.equal(uploadRes.status, 201);
    const hash = sha256Hex(JPEG_BYTES);
    const filePath = path.join(tmpDir, "files", hash);
    assert.equal(existsSync(filePath), true);

    const wrongRoleSig = await entreprenor.signMessage({
      message: buildEvidenceMessage("delete", 1n, hash, currentTime),
    });
    const denied = await fetch(`${baseUrl}/api/evidence/0x${hash}`, {
      method: "DELETE",
      headers: {
        "X-Evidence-Timestamp": String(currentTime),
        "X-Evidence-Signature": wrongRoleSig,
      },
    });
    assert.equal(denied.status, 403);
    assert.equal(existsSync(filePath), true);

    const ownerSig = await huvudman.signMessage({
      message: buildEvidenceMessage("delete", 1n, hash, currentTime),
    });
    const erased = await fetch(`${baseUrl}/api/evidence/0x${hash}`, {
      method: "DELETE",
      headers: {
        "X-Evidence-Timestamp": String(currentTime),
        "X-Evidence-Signature": ownerSig,
      },
    });
    assert.equal(erased.status, 200);
    assert.equal(existsSync(filePath), false);

    const afterGet = await fetch(`${baseUrl}/api/evidence/0x${hash}`);
    assert.equal(afterGet.status, 404);

    // Upload again and erase as the original uploader.
    const secondUpload = await upload(provtagare, 1n, PNG_BYTES);
    assert.equal(secondUpload.status, 201);
    const pngHash = sha256Hex(PNG_BYTES);
    const uploaderSig = await provtagare.signMessage({
      message: buildEvidenceMessage("delete", 1n, pngHash, currentTime),
    });
    const erasedByUploader = await fetch(`${baseUrl}/api/evidence/${pngHash}`, {
      method: "DELETE",
      headers: {
        "X-Evidence-Timestamp": String(currentTime),
        "X-Evidence-Signature": uploaderSig,
      },
    });
    assert.equal(erasedByUploader.status, 200);
    assert.equal(existsSync(path.join(tmpDir, "files", pngHash)), false);
  });

  it("answers CORS preflight for browser uploads", async () => {
    const res = await fetch(`${baseUrl}/api/evidence`, { method: "OPTIONS" });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
  });
});
