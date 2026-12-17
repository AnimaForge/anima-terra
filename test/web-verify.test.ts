import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildEvidenceMessage, createEvidenceServer } from "../api/evidence-server.ts";
import {
  fetchAndVerifyEvidence,
  matchAgainstProject,
  pointGroup,
  sha256Hex,
  verifyFileHash,
  type GoalRecord,
  type ProjectRecord,
} from "../web/src/ledger.ts";

const huvudman = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const entreprenor = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const provtagare = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe("Web verification helpers", () => {
  it("computes standard SHA-256 digests with Web Crypto", async () => {
    const empty = await sha256Hex(new Uint8Array(0));
    assert.equal(empty, "0xe3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

    const abc = await sha256Hex(new TextEncoder().encode("abc"));
    assert.equal(abc, "0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("maps point indices to Treated, Control, and Reference labels", () => {
    const goal: GoalRecord = {
      locked: true,
      maxValue: 2500n,
      minControlValue: 5000n,
      unit: "bps",
      treatedPoints: 3,
      controlPoints: 3,
      referencePoints: 6,
      lastDay: 1_800_000_000,
      planHash: `0x${"1".repeat(64)}`,
    };
    assert.equal(pointGroup(0, goal), "Treated #1");
    assert.equal(pointGroup(2, goal), "Treated #3");
    assert.equal(pointGroup(3, goal), "Control #1");
    assert.equal(pointGroup(5, goal), "Control #3");
    assert.equal(pointGroup(6, goal), "Reference #1");
    assert.equal(pointGroup(11, goal), "Reference #6");
  });

  it("verifies hashes against a pasted value and against a loaded project", async () => {
    const digest = await sha256Hex(JPEG_BYTES);
    assert.equal(verifyFileHash(digest, digest.slice(2).toUpperCase()).status, "match");
    assert.equal(verifyFileHash(digest, `0x${"f".repeat(64)}`).status, "mismatch");
    assert.equal(verifyFileHash(digest, "not-a-hash").status, "mismatch");

    const project: ProjectRecord = {
      id: 1n,
      name: "Jar pilot",
      huvudman: huvudman.address,
      entreprenor: entreprenor.address,
      provtagare: provtagare.address,
      verdict: "Open",
      goal: {
        locked: true,
        maxValue: 2500n,
        minControlValue: 5000n,
        unit: "bps",
        treatedPoints: 3,
        controlPoints: 3,
        referencePoints: 6,
        lastDay: 1_800_000_000,
        planHash: `0x${"a".repeat(64)}`,
      },
      treatment: { lotHash: `0x${"b".repeat(64)}`, recordedAt: 1_766_000_000 },
      latestSamples: [{ point: 0, value: 10000n, evidenceHash: digest, recordedAt: 1_766_000_100 }],
      sampleHistory: [{ point: 0, value: 10000n, evidenceHash: digest, recordedAt: 1_766_000_100 }],
    };

    const hits = matchAgainstProject(digest, project);
    assert.equal(hits.length, 1);
    assert.match(hits[0].label, /Treated #1/);

    const misses = matchAgainstProject(`0x${"c".repeat(64)}` as Hex, project);
    assert.equal(misses.length, 0);
  });

  describe("Live browser-style verification against Evidence API", () => {
    let tmpDir: string;
    let apiUrl: string;
    let closeServer: () => Promise<void>;
    const nowSec = 1_766_000_000;

    beforeEach(async () => {
      tmpDir = mkdtempSync(path.join(os.tmpdir(), "anima-terra-web-verify-"));
      const server = createEvidenceServer({
        dataDir: tmpDir,
        now: () => nowSec,
        getProjectRoles: async () => ({
          huvudman: huvudman.address,
          entreprenor: entreprenor.address,
          provtagare: provtagare.address,
        }),
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as AddressInfo;
      apiUrl = `http://127.0.0.1:${addr.port}`;
      closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
    });

    afterEach(async () => {
      await closeServer();
      rmSync(tmpDir, { recursive: true, force: true });
    });

    it("returns match for clean file, mismatch after disk tamper, and missing after GDPR delete", async () => {
      const digest = await sha256Hex(JPEG_BYTES);
      const rawHash = digest.slice(2);
      const uploadSig = await provtagare.signMessage({
        message: buildEvidenceMessage("upload", 1n, rawHash, nowSec),
      });

      const up = await fetch(`${apiUrl}/api/evidence`, {
        method: "POST",
        headers: {
          "X-Project-Id": "1",
          "X-Evidence-Sha256": digest,
          "X-Evidence-Timestamp": String(nowSec),
          "X-Evidence-Signature": uploadSig,
        },
        body: new Uint8Array(JPEG_BYTES),
      });
      assert.equal(up.status, 201);

      const clean = await fetchAndVerifyEvidence(apiUrl, digest);
      assert.equal(clean.status, "match");
      assert.equal(clean.mime, "image/jpeg");

      // Flip 1 byte on server disk to prove tamper detection catches it immediately.
      const filePath = path.join(tmpDir, "files", rawHash);
      const altered = Buffer.from(readFileSync(filePath));
      altered[altered.length - 1] ^= 0xff;
      writeFileSync(filePath, altered);

      const tampered = await fetchAndVerifyEvidence(apiUrl, digest);
      assert.equal(tampered.status, "mismatch");
      assert.notEqual(tampered.computedHash, digest);

      // GDPR erase removes the file; verification now reports missing.
      const delSig = await huvudman.signMessage({
        message: buildEvidenceMessage("delete", 1n, rawHash, nowSec),
      });
      const del = await fetch(`${apiUrl}/api/evidence/${digest}`, {
        method: "DELETE",
        headers: {
          "X-Evidence-Timestamp": String(nowSec),
          "X-Evidence-Signature": delSig,
        },
      });
      assert.equal(del.status, 200);

      const gone = await fetchAndVerifyEvidence(apiUrl, digest);
      assert.equal(gone.status, "missing");
    });
  });
});
