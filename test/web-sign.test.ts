import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createEvidenceServer } from "../api/evidence-server.ts";
import { fetchAndVerifyEvidence, type ProjectRecord } from "../web/src/ledger.ts";
import {
  buildBatchPayload,
  detectRole,
  DILUTION_PRESETS,
  uploadEvidenceFile,
} from "../web/src/wallet.ts";

const huvudman = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const entreprenor = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const provtagare = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const stranger = privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const sampleProject: ProjectRecord = {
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
    planHash: `0x${"1".repeat(64)}`,
  },
  treatment: null,
  latestSamples: [],
  sampleHistory: [],
};

describe("Mobile signing helpers", () => {
  it("matches connected wallet address to the correct project role", () => {
    assert.equal(detectRole(huvudman.address, sampleProject), "huvudman");
    assert.equal(detectRole(entreprenor.address, sampleProject), "entreprenor");
    assert.equal(detectRole(provtagare.address, sampleProject), "provtagare");
    assert.equal(detectRole(stranger.address, sampleProject), "public");
    assert.equal(detectRole(null, sampleProject), "public");
  });

  it("exposes the five ordinal dilution presets in basis points", () => {
    assert.deepEqual(
      DILUTION_PRESETS.map((p) => [p.label, p.bps]),
      [
        ["100%", 10000n],
        ["50%", 5000n],
        ["25%", 2500n],
        ["12.5%", 1250n],
        ["0%", 0n],
      ],
    );
  });

  it("builds a clean batch payload and rejects incomplete or empty jars", () => {
    const h0 = `0x${"a".repeat(64)}` as Hex;
    const h3 = `0x${"b".repeat(64)}` as Hex;

    const payload = buildBatchPayload([
      { point: 0, valueText: "2500", evidenceHash: h0 },
      { point: 1, valueText: "" },
      { point: 3, valueText: "10000", evidenceHash: h3 },
    ]);
    assert.deepEqual(payload, {
      points: [0, 3],
      values: [2500n, 10000n],
      evidenceHashes: [h0, h3],
    });

    assert.throws(() => buildBatchPayload([{ point: 0, valueText: "" }]), /Add at least one/);
    assert.throws(() => buildBatchPayload([{ point: 0, valueText: "2500" }]), /needs both/);
    assert.throws(() => buildBatchPayload([{ point: 0, valueText: "-5", evidenceHash: h0 }]), /whole number/);
  });

  describe("Browser upload helper against live Evidence API", () => {
    let tmpDir: string;
    let apiUrl: string;
    let closeServer: () => Promise<void>;
    const nowSec = 1_766_000_000;

    beforeEach(async () => {
      tmpDir = mkdtempSync(path.join(os.tmpdir(), "anima-terra-sign-"));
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

    it("signs, uploads, and verifies a jar photo end to end", async () => {
      const result = await uploadEvidenceFile({
        apiUrl,
        projectId: 1n,
        bytes: JPEG_BYTES,
        nowSec,
        signMessage: (message) => provtagare.signMessage({ message }),
      });

      assert.equal(result.uploaded, true);
      const check = await fetchAndVerifyEvidence(apiUrl, result.sha256);
      assert.equal(check.status, "match");
      assert.equal(check.mime, "image/jpeg");
    });

    it("rejects upload signed by a non-role wallet", async () => {
      await assert.rejects(
        () =>
          uploadEvidenceFile({
            apiUrl,
            projectId: 1n,
            bytes: JPEG_BYTES,
            nowSec,
            signMessage: (message) => stranger.signMessage({ message }),
          }),
        /not a registered project role/,
      );
    });
  });
});
