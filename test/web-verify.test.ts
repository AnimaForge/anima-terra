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
  buildEvidenceItems,
  buildJarSlots,
  classifySampleHistory,
  explainVerdict,
  fetchAndVerifyEvidence,
  findPrimaryMismatch,
  formatReading,
  matchAgainstProject,
  pointGroup,
  pointShortId,
  queryChunkedLogs,
  sha256Hex,
  shortHash,
  uniqueEvidenceHashes,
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

  it("formats basis-point readings as percentages alongside raw values", () => {
    assert.equal(formatReading(10000n, "bps"), "100% (10000 bps)");
    assert.equal(formatReading(2500n, "bps"), "25% (2500 bps)");
    assert.equal(formatReading(1250n, "bps"), "12.5% (1250 bps)");
    assert.equal(formatReading(0n, "bps"), "0% (0 bps)");
    assert.equal(formatReading(45n, "mg/kg"), "45 mg/kg");
    assert.equal(shortHash(`0x${"a".repeat(56)}12345678`), "0xaaaaaaaa … 12345678");
  });

  it("evaluates jar slots against thresholds and explains verdicts", () => {
    const h = `0x${"1".repeat(64)}` as Hex;
    const baseProject: ProjectRecord = {
      id: 1n,
      name: "Jar pilot",
      huvudman: huvudman.address,
      entreprenor: entreprenor.address,
      provtagare: provtagare.address,
      verdict: "Uppfyllt",
      goal: {
        locked: true,
        maxValue: 2500n,
        minControlValue: 5000n,
        unit: "bps",
        treatedPoints: 2,
        controlPoints: 2,
        referencePoints: 1,
        lastDay: 1_800_000_000,
        planHash: h,
      },
      treatment: { lotHash: h, recordedAt: 1_766_000_000 },
      latestSamples: [
        { point: 0, value: 2500n, evidenceHash: h, recordedAt: 1_766_000_100 },
        { point: 1, value: 0n, evidenceHash: h, recordedAt: 1_766_000_100 },
        { point: 2, value: 5000n, evidenceHash: h, recordedAt: 1_766_000_100 },
        { point: 3, value: 10000n, evidenceHash: h, recordedAt: 1_766_000_100 },
      ],
      sampleHistory: [],
    };

    assert.equal(pointShortId(0, baseProject.goal), "T1");
    assert.equal(pointShortId(2, baseProject.goal), "C1");
    assert.equal(pointShortId(4, baseProject.goal), "R1");

    const slots = buildJarSlots(baseProject);
    assert.equal(slots[0].outcome, "pass");
    assert.equal(slots[1].outcome, "pass");
    assert.equal(slots[2].outcome, "pass");
    assert.equal(slots[4].outcome, "missing");

    assert.match(explainVerdict(baseProject).detail, /at or above 50% \(5000 bps\)/);

    const invalidCtrl: ProjectRecord = {
      ...baseProject,
      verdict: "OgiltigKontroll",
      latestSamples: [
        ...baseProject.latestSamples.slice(0, 2),
        { point: 2, value: 2500n, evidenceHash: h, recordedAt: 1_766_000_100 },
        baseProject.latestSamples[3],
      ],
    };
    assert.match(explainVerdict(invalidCtrl).detail, /Control C1 read 25%/);

    const incomplete: ProjectRecord = { ...baseProject, verdict: "Ofullstandig" };
    assert.match(explainVerdict(incomplete).detail, /R1/);
  });

  it("keeps earlier readings inspectable without changing the verdict", () => {
    const hashPlan = `0x${"1".repeat(64)}` as Hex;
    const hashLot = `0x${"2".repeat(64)}` as Hex;
    const hashOldT1 = `0x${"3".repeat(64)}` as Hex;
    const hashNewT1 = `0x${"4".repeat(64)}` as Hex;
    const hashCtrl = `0x${"5".repeat(64)}` as Hex;

    const project: ProjectRecord = {
      id: 1n,
      name: "History test",
      huvudman: huvudman.address,
      entreprenor: entreprenor.address,
      provtagare: provtagare.address,
      verdict: "Uppfyllt",
      goal: {
        locked: true,
        maxValue: 2500n,
        minControlValue: 5000n,
        unit: "bps",
        treatedPoints: 1,
        controlPoints: 1,
        referencePoints: 0,
        lastDay: 1_800_000_000,
        planHash: hashPlan,
      },
      treatment: { lotHash: hashLot, recordedAt: 1_766_000_000 },
      latestSamples: [
        { point: 0, value: 1250n, evidenceHash: hashNewT1, recordedAt: 1_766_100_000 },
        { point: 1, value: 10000n, evidenceHash: hashCtrl, recordedAt: 1_766_100_000 },
      ],
      sampleHistory: [
        { point: 0, value: 10000n, evidenceHash: hashOldT1, recordedAt: 1_766_000_500 },
        { point: 1, value: 10000n, evidenceHash: hashCtrl, recordedAt: 1_766_000_600 },
        { point: 0, value: 1250n, evidenceHash: hashNewT1, recordedAt: 1_766_100_000 },
        { point: 1, value: 10000n, evidenceHash: hashCtrl, recordedAt: 1_766_100_000 },
      ],
    };

    const items = buildEvidenceItems(project);
    const currentT1 = items.find((i) => i.key === "sample-0");
    const supersededT1 = items.find((i) => i.key === "history-0");
    assert.equal(currentT1?.kind, "current");
    assert.equal(currentT1?.hash, hashNewT1);
    assert.equal(supersededT1?.kind, "superseded");
    assert.equal(supersededT1?.hash, hashOldT1);
    assert.match(supersededT1?.label ?? "", /Superseded/);

    const unique = uniqueEvidenceHashes(items);
    assert.equal(unique.length, 5);

    const mismatch = findPrimaryMismatch(items, {
      [hashPlan]: { status: "match" },
      [hashLot]: { status: "match" },
      [hashNewT1]: { status: "match" },
      [hashCtrl]: { status: "match" },
      [hashOldT1]: { status: "mismatch" },
    });
    assert.equal(mismatch?.key, "history-0");
    assert.equal(mismatch?.kind, "superseded");

    const slots = buildJarSlots(project);
    assert.equal(slots[0].sample?.value, 1250n);
    assert.equal(slots[0].outcome, "pass");
    assert.equal(explainVerdict(project).title, "Goal met");
  });

  it("marks only the latest event as current when a point is logged twice", () => {
    const hashPlan = `0x${"1".repeat(64)}` as Hex;
    const hashLot = `0x${"2".repeat(64)}` as Hex;
    const hashSharedT1 = `0x${"a".repeat(64)}` as Hex;
    const hashSharedC1 = `0x${"b".repeat(64)}` as Hex;
    const sameBlockTs = 1_766_200_000;

    const project: ProjectRecord = {
      id: 2n,
      name: "Batch repeat test",
      huvudman: huvudman.address,
      entreprenor: entreprenor.address,
      provtagare: provtagare.address,
      verdict: "Uppfyllt",
      goal: {
        locked: true,
        maxValue: 2500n,
        minControlValue: 5000n,
        unit: "bps",
        treatedPoints: 1,
        controlPoints: 1,
        referencePoints: 0,
        lastDay: 1_800_000_000,
        planHash: hashPlan,
      },
      treatment: { lotHash: hashLot, recordedAt: 1_766_100_000 },
      latestSamples: [
        { point: 0, value: 1250n, evidenceHash: hashSharedT1, recordedAt: sameBlockTs },
        { point: 1, value: 5000n, evidenceHash: hashSharedC1, recordedAt: sameBlockTs },
      ],
      sampleHistory: [
        { point: 0, value: 5000n, evidenceHash: hashSharedT1, recordedAt: sameBlockTs },
        { point: 0, value: 1250n, evidenceHash: hashSharedT1, recordedAt: sameBlockTs },
        { point: 1, value: 5000n, evidenceHash: hashSharedC1, recordedAt: sameBlockTs },
        { point: 1, value: 5000n, evidenceHash: hashSharedC1, recordedAt: sameBlockTs },
      ],
    };

    const classified = classifySampleHistory(project);
    assert.deepEqual(
      classified.map((c) => c.isCurrent),
      [false, true, false, true],
    );

    const items = buildEvidenceItems(project);
    assert.equal(items.filter((i) => i.kind === "current").length, 2);
    const superseded = items.filter((i) => i.kind === "superseded");
    assert.equal(superseded.length, 2);
    assert.equal(superseded[0].key, "history-0");
    assert.match(superseded[0].shortId, /T1 \(earlier #1\)/);
    assert.match(superseded[0].label, /50%/);
    assert.equal(superseded[1].key, "history-2");
    assert.match(superseded[1].shortId, /C1 \(earlier #1\)/);

    assert.equal(uniqueEvidenceHashes(items).length, 4);

    const t1Matches = matchAgainstProject(hashSharedT1, project);
    assert.equal(t1Matches.length, 2);
    assert.match(t1Matches[0].label, /Earlier event log \(#1\).*50%/);
    assert.match(t1Matches[1].label, /Latest reading.*12\.5%/);

    const c1Matches = matchAgainstProject(hashSharedC1, project);
    assert.equal(c1Matches.length, 2);
    assert.match(c1Matches[0].label, /Earlier event log \(#1\)/);
    assert.match(c1Matches[1].label, /Latest reading/);

    const slots = buildJarSlots(project);
    assert.equal(slots[0].outcome, "pass");
    assert.equal(slots[1].outcome, "pass");
    assert.equal(explainVerdict(project).title, "Goal met");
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

  it("reads wide block ranges in bounded consecutive chunks and keeps log order", async () => {
    const emptySeen: Array<[bigint, bigint]> = [];
    assert.deepEqual(
      await queryChunkedLogs(100n, 99n, async (from, to) => {
        emptySeen.push([from, to]);
        return ["unexpected"];
      }, 90_000n),
      [],
    );
    assert.deepEqual(emptySeen, []);

    const singleSeen: Array<[bigint, bigint]> = [];
    await queryChunkedLogs(44_692_047n, 44_692_047n, async (from, to) => {
      singleSeen.push([from, to]);
      return [];
    }, 90_000n);
    assert.deepEqual(singleSeen, [[44_692_047n, 44_692_047n]]);

    await assert.rejects(() => queryChunkedLogs(0n, 10n, async () => [], 0n), RangeError);

    const seen: Array<[bigint, bigint]> = [];
    const logs = await queryChunkedLogs(
      44_692_047n,
      44_900_000n,
      async (from, to) => {
        seen.push([from, to]);
        return [`${from.toString()}-${to.toString()}`];
      },
      90_000n,
    );

    assert.deepEqual(seen, [
      [44_692_047n, 44_782_046n],
      [44_782_047n, 44_872_046n],
      [44_872_047n, 44_900_000n],
    ]);
    assert.deepEqual(logs, [
      "44692047-44782046",
      "44782047-44872046",
      "44872047-44900000",
    ]);
  });
});
