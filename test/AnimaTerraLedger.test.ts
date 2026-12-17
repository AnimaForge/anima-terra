import assert from "node:assert/strict";
import { describe, it } from "node:test";
import hre from "hardhat";
import { getAddress, keccak256, toHex, zeroAddress, zeroHash } from "viem";

describe("AnimaTerraLedger - createProject", () => {
  async function deploy() {
    const { viem } = await hre.network.create();
    const [huvudman, entreprenor, provtagare] = await viem.getWalletClients();
    const ledger = await viem.deployContract("AnimaTerraLedger");
    return { viem, ledger, huvudman, entreprenor, provtagare };
  }

  it("creates a project with caller as huvudman and emits ProjectCreated", async () => {
    const { viem, ledger, huvudman, entreprenor, provtagare } = await deploy();

    const tx = ledger.write.createProject([
      "Oyster dye trial 1",
      entreprenor.account.address,
      provtagare.account.address,
    ]);

    await viem.assertions.emitWithArgs(tx, ledger, "ProjectCreated", [
      1n,
      "Oyster dye trial 1",
      getAddress(huvudman.account.address),
      getAddress(entreprenor.account.address),
      getAddress(provtagare.account.address),
    ]);

    assert.equal(await ledger.read.projectCount(), 1n);

    const [name, storedHuvudman, storedEntreprenor, storedProvtagare, verdict] =
      await ledger.read.projects([1n]);

    assert.equal(name, "Oyster dye trial 1");
    assert.equal(storedHuvudman, getAddress(huvudman.account.address));
    assert.equal(storedEntreprenor, getAddress(entreprenor.account.address));
    assert.equal(storedProvtagare, getAddress(provtagare.account.address));
    assert.equal(verdict, 0); // Verdict.Open
  });

  it("increments project IDs starting from 1", async () => {
    const { ledger, entreprenor, provtagare } = await deploy();

    await ledger.write.createProject([
      "Trial 1",
      entreprenor.account.address,
      provtagare.account.address,
    ]);
    await ledger.write.createProject([
      "Trial 2",
      entreprenor.account.address,
      provtagare.account.address,
    ]);

    assert.equal(await ledger.read.projectCount(), 2n);
    const [secondName] = await ledger.read.projects([2n]);
    assert.equal(secondName, "Trial 2");
  });

  it("rejects an empty project name", async () => {
    const { viem, ledger, entreprenor, provtagare } = await deploy();

    await viem.assertions.revertWithCustomError(
      ledger.write.createProject([
        "",
        entreprenor.account.address,
        provtagare.account.address,
      ]),
      ledger,
      "EmptyName",
    );
  });

  it("rejects a zero contractor or sampler address", async () => {
    const { viem, ledger, entreprenor, provtagare } = await deploy();

    await viem.assertions.revertWithCustomError(
      ledger.write.createProject(["Trial", zeroAddress, provtagare.account.address]),
      ledger,
      "ZeroAddress",
    );

    await viem.assertions.revertWithCustomError(
      ledger.write.createProject(["Trial", entreprenor.account.address, zeroAddress]),
      ledger,
      "ZeroAddress",
    );
  });

  it("rejects if contractor and sampler share an address", async () => {
    const { viem, ledger, entreprenor } = await deploy();

    await viem.assertions.revertWithCustomError(
      ledger.write.createProject([
        "Trial",
        entreprenor.account.address,
        entreprenor.account.address,
      ]),
      ledger,
      "DuplicateRole",
    );
  });

  it("rejects if huvudman also acts as contractor or sampler", async () => {
    const { viem, ledger, huvudman, entreprenor, provtagare } = await deploy();

    await viem.assertions.revertWithCustomError(
      ledger.write.createProject([
        "Trial",
        huvudman.account.address,
        provtagare.account.address,
      ]),
      ledger,
      "DuplicateRole",
    );

    await viem.assertions.revertWithCustomError(
      ledger.write.createProject([
        "Trial",
        entreprenor.account.address,
        huvudman.account.address,
      ]),
      ledger,
      "DuplicateRole",
    );
  });
});

describe("AnimaTerraLedger - lockGoal", () => {
  const samplePlanHash = keccak256(toHex("anima-terra-trial-plan-v1"));

  async function deployWithProject() {
    const { viem } = await hre.network.create();
    const publicClient = await viem.getPublicClient();
    const [huvudman, entreprenor, provtagare, stranger] =
      await viem.getWalletClients();
    const ledger = await viem.deployContract("AnimaTerraLedger");

    await ledger.write.createProject([
      "Oyster dye trial 1",
      entreprenor.account.address,
      provtagare.account.address,
    ]);

    const block = await publicClient.getBlock();
    const futureLastDay = block.timestamp + 7n * 24n * 60n * 60n;

    return {
      viem,
      publicClient,
      ledger,
      huvudman,
      entreprenor,
      provtagare,
      stranger,
      now: block.timestamp,
      futureLastDay,
    };
  }

  it("locks the goal once for huvudman and emits GoalLocked", async () => {
    const { viem, ledger, futureLastDay } = await deployWithProject();

    const tx = ledger.write.lockGoal([
      1n,
      2500n,
      7500n,
      "bps",
      3,
      3,
      6,
      futureLastDay,
      samplePlanHash,
    ]);

    await viem.assertions.emitWithArgs(tx, ledger, "GoalLocked", [
      1n,
      2500n,
      7500n,
      "bps",
      3,
      3,
      6,
      futureLastDay,
      samplePlanHash,
    ]);

    const [
      locked,
      maxValue,
      minControlValue,
      unit,
      treatedPoints,
      controlPoints,
      referencePoints,
      lastDay,
      planHash,
    ] = await ledger.read.goals([1n]);

    assert.equal(locked, true);
    assert.equal(maxValue, 2500n);
    assert.equal(minControlValue, 7500n);
    assert.equal(unit, "bps");
    assert.equal(treatedPoints, 3);
    assert.equal(controlPoints, 3);
    assert.equal(referencePoints, 6);
    assert.equal(lastDay, futureLastDay);
    assert.equal(planHash, samplePlanHash);
  });

  it("allows zero reference points for simpler future trials", async () => {
    const { ledger, futureLastDay } = await deployWithProject();

    await ledger.write.lockGoal([
      1n,
      100n,
      500n,
      "mg/kg",
      2,
      2,
      0,
      futureLastDay,
      samplePlanHash,
    ]);

    const [locked, , , unit, , , referencePoints] = await ledger.read.goals([1n]);
    assert.equal(locked, true);
    assert.equal(unit, "mg/kg");
    assert.equal(referencePoints, 0);
  });

  it("rejects unknown project IDs", async () => {
    const { viem, ledger, futureLastDay } = await deployWithProject();

    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([0n, 2500n, 7500n, "bps", 3, 3, 6, futureLastDay, samplePlanHash]),
      ledger,
      "ProjectNotFound",
    );
    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([99n, 2500n, 7500n, "bps", 3, 3, 6, futureLastDay, samplePlanHash]),
      ledger,
      "ProjectNotFound",
    );
  });

  it("rejects callers other than huvudman", async () => {
    const { viem, ledger, entreprenor, provtagare, stranger, futureLastDay } =
      await deployWithProject();

    for (const caller of [entreprenor, provtagare, stranger]) {
      await viem.assertions.revertWithCustomError(
        ledger.write.lockGoal(
          [1n, 2500n, 7500n, "bps", 3, 3, 6, futureLastDay, samplePlanHash],
          { account: caller.account },
        ),
        ledger,
        "NotHuvudman",
      );
    }
  });

  it("rejects locking a goal twice", async () => {
    const { viem, ledger, futureLastDay } = await deployWithProject();

    await ledger.write.lockGoal([
      1n,
      2500n,
      7500n,
      "bps",
      3,
      3,
      6,
      futureLastDay,
      samplePlanHash,
    ]);

    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([
        1n,
        5000n,
        7500n,
        "bps",
        3,
        3,
        6,
        futureLastDay,
        samplePlanHash,
      ]),
      ledger,
      "GoalAlreadyLocked",
    );
  });

  it("rejects empty unit or control floor not above treated max", async () => {
    const { viem, ledger, futureLastDay } = await deployWithProject();

    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 2500n, 7500n, "", 3, 3, 6, futureLastDay, samplePlanHash]),
      ledger,
      "EmptyUnit",
    );
    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 2500n, 2500n, "bps", 3, 3, 6, futureLastDay, samplePlanHash]),
      ledger,
      "InvalidThreshold",
    );
    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 5000n, 2500n, "bps", 3, 3, 6, futureLastDay, samplePlanHash]),
      ledger,
      "InvalidThreshold",
    );
  });

  it("rejects zero treated/control points and enforces the point cap", async () => {
    const { viem, ledger, futureLastDay } = await deployWithProject();

    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 2500n, 7500n, "bps", 0, 3, 6, futureLastDay, samplePlanHash]),
      ledger,
      "InvalidPointCount",
    );
    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 2500n, 7500n, "bps", 3, 0, 6, futureLastDay, samplePlanHash]),
      ledger,
      "InvalidPointCount",
    );
    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 2500n, 7500n, "bps", 25, 25, 1, futureLastDay, samplePlanHash]),
      ledger,
      "TooManyPoints",
    );
    // Sum > 255 must still hit TooManyPoints cleanly instead of uint8 overflow.
    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 2500n, 7500n, "bps", 200, 100, 0, futureLastDay, samplePlanHash]),
      ledger,
      "TooManyPoints",
    );
  });

  it("rejects non-future lastDay and zero planHash", async () => {
    const { viem, ledger, now, futureLastDay } = await deployWithProject();

    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 2500n, 7500n, "bps", 3, 3, 6, now, samplePlanHash]),
      ledger,
      "InvalidLastDay",
    );
    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([1n, 2500n, 7500n, "bps", 3, 3, 6, futureLastDay, zeroHash]),
      ledger,
      "EmptyHash",
    );
  });
});

describe("AnimaTerraLedger - recordTreatment", () => {
  const samplePlanHash = keccak256(toHex("anima-terra-trial-plan-v1"));
  const sampleLotHash = keccak256(toHex("pleurotus-ostreatus-lot-162021161"));

  async function deployWithLockedGoal() {
    const { viem } = await hre.network.create();
    const publicClient = await viem.getPublicClient();
    const testClient = await viem.getTestClient();
    const [huvudman, entreprenor, provtagare, stranger] =
      await viem.getWalletClients();
    const ledger = await viem.deployContract("AnimaTerraLedger");

    await ledger.write.createProject([
      "Oyster dye trial 1",
      entreprenor.account.address,
      provtagare.account.address,
    ]);

    const block = await publicClient.getBlock();
    const futureLastDay = block.timestamp + 7n * 24n * 60n * 60n;

    await ledger.write.lockGoal([
      1n,
      2500n,
      7500n,
      "bps",
      3,
      3,
      6,
      futureLastDay,
      samplePlanHash,
    ]);

    return {
      viem,
      publicClient,
      testClient,
      ledger,
      huvudman,
      entreprenor,
      provtagare,
      stranger,
      futureLastDay,
    };
  }

  it("records the fungal lot once for entreprenor and emits TreatmentRecorded", async () => {
    const { viem, publicClient, ledger, entreprenor } = await deployWithLockedGoal();

    const hash = await ledger.write.recordTreatment([1n, sampleLotHash], {
      account: entreprenor.account,
    });
    const receipt = await publicClient.getTransactionReceipt({ hash });
    const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });

    await viem.assertions.emitWithArgs(hash, ledger, "TreatmentRecorded", [
      1n,
      sampleLotHash,
      block.timestamp,
    ]);

    const [storedLotHash, recordedAt] = await ledger.read.treatments([1n]);
    assert.equal(storedLotHash, sampleLotHash);
    assert.equal(recordedAt, block.timestamp);
  });

  it("rejects unknown project IDs", async () => {
    const { viem, ledger, entreprenor } = await deployWithLockedGoal();

    await viem.assertions.revertWithCustomError(
      ledger.write.recordTreatment([99n, sampleLotHash], {
        account: entreprenor.account,
      }),
      ledger,
      "ProjectNotFound",
    );
  });

  it("rejects callers other than entreprenor", async () => {
    const { viem, ledger, huvudman, provtagare, stranger } =
      await deployWithLockedGoal();

    for (const caller of [huvudman, provtagare, stranger]) {
      await viem.assertions.revertWithCustomError(
        ledger.write.recordTreatment([1n, sampleLotHash], {
          account: caller.account,
        }),
        ledger,
        "NotEntreprenor",
      );
    }
  });

  it("rejects recording treatment before the goal is locked", async () => {
    const { viem } = await hre.network.create();
    const [, entreprenor, provtagare] = await viem.getWalletClients();
    const ledger = await viem.deployContract("AnimaTerraLedger");

    await ledger.write.createProject([
      "Unlocked trial",
      entreprenor.account.address,
      provtagare.account.address,
    ]);

    await viem.assertions.revertWithCustomError(
      ledger.write.recordTreatment([1n, sampleLotHash], {
        account: entreprenor.account,
      }),
      ledger,
      "GoalNotLocked",
    );
  });

  it("rejects recording treatment twice or with a zero hash", async () => {
    const { viem, ledger, entreprenor } = await deployWithLockedGoal();

    await viem.assertions.revertWithCustomError(
      ledger.write.recordTreatment([1n, zeroHash], {
        account: entreprenor.account,
      }),
      ledger,
      "EmptyHash",
    );

    await ledger.write.recordTreatment([1n, sampleLotHash], {
      account: entreprenor.account,
    });

    await viem.assertions.revertWithCustomError(
      ledger.write.recordTreatment([1n, sampleLotHash], {
        account: entreprenor.account,
      }),
      ledger,
      "TreatmentAlreadyRecorded",
    );
  });

  it("rejects recording treatment after lastDay has passed", async () => {
    const { viem, testClient, ledger, entreprenor, futureLastDay } =
      await deployWithLockedGoal();

    await testClient.setNextBlockTimestamp({ timestamp: futureLastDay + 1n });
    await testClient.mine({ blocks: 1 });

    await viem.assertions.revertWithCustomError(
      ledger.write.recordTreatment([1n, sampleLotHash], {
        account: entreprenor.account,
      }),
      ledger,
      "TrialEnded",
    );
  });
});

describe("AnimaTerraLedger - recordSample", () => {
  const samplePlanHash = keccak256(toHex("anima-terra-trial-plan-v1"));
  const photoHash1 = keccak256(toHex("jar-photo-day0-p0"));
  const photoHash2 = keccak256(toHex("jar-photo-day4-p0"));
  const photoHash3 = keccak256(toHex("jar-photo-day4-group-a"));

  async function deployWithLockedGoal() {
    const { viem } = await hre.network.create();
    const publicClient = await viem.getPublicClient();
    const testClient = await viem.getTestClient();
    const [huvudman, entreprenor, provtagare, stranger] =
      await viem.getWalletClients();
    const ledger = await viem.deployContract("AnimaTerraLedger");

    await ledger.write.createProject([
      "Oyster dye trial 1",
      entreprenor.account.address,
      provtagare.account.address,
    ]);

    const block = await publicClient.getBlock();
    const futureLastDay = block.timestamp + 7n * 24n * 60n * 60n;

    await ledger.write.lockGoal([
      1n,
      2500n,
      7500n,
      "bps",
      3,
      3,
      6,
      futureLastDay,
      samplePlanHash,
    ]);

    return {
      viem,
      publicClient,
      testClient,
      ledger,
      huvudman,
      entreprenor,
      provtagare,
      stranger,
      futureLastDay,
    };
  }

  it("records a sample for provtagare, updates latestSamples, and keeps older readings in events", async () => {
    const { viem, publicClient, ledger, provtagare } = await deployWithLockedGoal();

    const firstHash = await ledger.write.recordSample([1n, 0, 10000n, photoHash1], {
      account: provtagare.account,
    });
    const firstReceipt = await publicClient.getTransactionReceipt({ hash: firstHash });
    const firstBlock = await publicClient.getBlock({
      blockNumber: firstReceipt.blockNumber,
    });

    await viem.assertions.emitWithArgs(firstHash, ledger, "SampleRecorded", [
      1n,
      0,
      10000n,
      photoHash1,
      firstBlock.timestamp,
    ]);

    // Newer reading on the same point (including 0 bps) updates latestSamples while preserving history.
    const secondHash = await ledger.write.recordSample([1n, 0, 0n, photoHash2], {
      account: provtagare.account,
    });
    const secondReceipt = await publicClient.getTransactionReceipt({ hash: secondHash });
    const secondBlock = await publicClient.getBlock({
      blockNumber: secondReceipt.blockNumber,
    });

    await viem.assertions.emitWithArgs(secondHash, ledger, "SampleRecorded", [
      1n,
      0,
      0n,
      photoHash2,
      secondBlock.timestamp,
    ]);

    const [latestValue, latestHash, recordedAt] = await ledger.read.latestSamples([
      1n,
      0,
    ]);
    assert.equal(latestValue, 0n);
    assert.equal(latestHash, photoHash2);
    assert.equal(recordedAt, secondBlock.timestamp);

    const logs = await ledger.getEvents.SampleRecorded({ id: 1n }, { fromBlock: 0n });
    assert.equal(logs.length, 2);
    assert.equal(logs[0].args.value, 10000n);
    assert.equal(logs[1].args.value, 0n);
  });

  it("records a checkpoint batch in one transaction via recordSamples", async () => {
    const { ledger, provtagare } = await deployWithLockedGoal();

    await ledger.write.recordSamples(
      [
        1n,
        [0, 3, 11],
        [2500n, 10000n, 0n],
        [photoHash1, photoHash3, photoHash2],
      ],
      { account: provtagare.account },
    );

    const [treatedVal, treatedHash] = await ledger.read.latestSamples([1n, 0]);
    const [controlVal, controlHash] = await ledger.read.latestSamples([1n, 3]);
    const [refVal, refHash] = await ledger.read.latestSamples([1n, 11]);

    assert.equal(treatedVal, 2500n);
    assert.equal(treatedHash, photoHash1);
    assert.equal(controlVal, 10000n);
    assert.equal(controlHash, photoHash3);
    assert.equal(refVal, 0n);
    assert.equal(refHash, photoHash2);

    const logs = await ledger.getEvents.SampleRecorded({ id: 1n }, { fromBlock: 0n });
    assert.equal(logs.length, 3);
  });

  it("rejects callers other than provtagare and unknown projects", async () => {
    const { viem, ledger, huvudman, entreprenor, provtagare, stranger } =
      await deployWithLockedGoal();

    await viem.assertions.revertWithCustomError(
      ledger.write.recordSample([99n, 0, 5000n, photoHash1], {
        account: provtagare.account,
      }),
      ledger,
      "ProjectNotFound",
    );

    for (const caller of [huvudman, entreprenor, stranger]) {
      await viem.assertions.revertWithCustomError(
        ledger.write.recordSample([1n, 0, 5000n, photoHash1], {
          account: caller.account,
        }),
        ledger,
        "NotProvtagare",
      );
    }
  });

  it("rejects sampling before goal is locked or after lastDay", async () => {
    const { viem, testClient, ledger, provtagare, futureLastDay } =
      await deployWithLockedGoal();

    const [, entreprenor2, provtagare2] = await viem.getWalletClients();
    await ledger.write.createProject([
      "Unlocked trial",
      entreprenor2.account.address,
      provtagare2.account.address,
    ]);

    await viem.assertions.revertWithCustomError(
      ledger.write.recordSample([2n, 0, 5000n, photoHash1], {
        account: provtagare2.account,
      }),
      ledger,
      "GoalNotLocked",
    );

    await testClient.setNextBlockTimestamp({ timestamp: futureLastDay + 1n });
    await testClient.mine({ blocks: 1 });

    await viem.assertions.revertWithCustomError(
      ledger.write.recordSample([1n, 0, 5000n, photoHash1], {
        account: provtagare.account,
      }),
      ledger,
      "TrialEnded",
    );
  });

  it("rejects out-of-range point indexes and zero evidence hashes", async () => {
    const { viem, ledger, provtagare } = await deployWithLockedGoal();

    // 3 treated + 3 control + 6 reference = 12 points (valid indexes 0..11).
    await viem.assertions.revertWithCustomError(
      ledger.write.recordSample([1n, 12, 5000n, photoHash1], {
        account: provtagare.account,
      }),
      ledger,
      "InvalidPoint",
    );

    await viem.assertions.revertWithCustomError(
      ledger.write.recordSample([1n, 0, 5000n, zeroHash], {
        account: provtagare.account,
      }),
      ledger,
      "EmptyHash",
    );
  });

  it("rejects empty, mismatched, or oversized batches in recordSamples", async () => {
    const { viem, ledger, provtagare } = await deployWithLockedGoal();

    await viem.assertions.revertWithCustomError(
      ledger.write.recordSamples([1n, [], [], []], {
        account: provtagare.account,
      }),
      ledger,
      "EmptyBatch",
    );

    await viem.assertions.revertWithCustomError(
      ledger.write.recordSamples([1n, [0, 1], [5000n], [photoHash1, photoHash2]], {
        account: provtagare.account,
      }),
      ledger,
      "LengthMismatch",
    );

    const overPoints = Array.from({ length: 51 }, () => 0);
    const overValues = Array.from({ length: 51 }, () => 5000n);
    const overHashes = Array.from({ length: 51 }, () => photoHash1);

    await viem.assertions.revertWithCustomError(
      ledger.write.recordSamples([1n, overPoints, overValues, overHashes], {
        account: provtagare.account,
      }),
      ledger,
      "TooManyPoints",
    );

    // An invalid item mid-batch must revert the whole transaction with no partial writes.
    await viem.assertions.revertWithCustomError(
      ledger.write.recordSamples(
        [1n, [0, 12], [2500n, 5000n], [photoHash1, photoHash2]],
        { account: provtagare.account },
      ),
      ledger,
      "InvalidPoint",
    );
    const [, hashAfterRevert] = await ledger.read.latestSamples([1n, 0]);
    assert.equal(hashAfterRevert, zeroHash);
  });
});

describe("AnimaTerraLedger - close and abortProject", () => {
  const samplePlanHash = keccak256(toHex("anima-terra-trial-plan-v1"));
  const sampleLotHash = keccak256(toHex("pleurotus-ostreatus-lot-162021161"));
  const samplePhotoHash = keccak256(toHex("jar-photo-checkpoint"));
  const abortReasonHash = keccak256(toHex("jar-broken-mid-trial"));

  // 2 treated (0..1), 2 control (2..3), 2 reference (4..5) = 6 points.
  async function deployTrial({ treated = true } = {}) {
    const { viem } = await hre.network.create();
    const publicClient = await viem.getPublicClient();
    const testClient = await viem.getTestClient();
    const [, entreprenor, provtagare, stranger] =
      await viem.getWalletClients();
    const ledger = await viem.deployContract("AnimaTerraLedger");

    await ledger.write.createProject([
      "Verdict trial",
      entreprenor.account.address,
      provtagare.account.address,
    ]);

    const block = await publicClient.getBlock();
    const futureLastDay = block.timestamp + 7n * 24n * 60n * 60n;

    await ledger.write.lockGoal([
      1n,
      2500n,
      7500n,
      "bps",
      2,
      2,
      2,
      futureLastDay,
      samplePlanHash,
    ]);

    if (treated) {
      await ledger.write.recordTreatment([1n, sampleLotHash], {
        account: entreprenor.account,
      });
    }

    async function warpPastLastDay() {
      await testClient.setNextBlockTimestamp({ timestamp: futureLastDay + 1n });
      await testClient.mine({ blocks: 1 });
    }

    return {
      viem,
      publicClient,
      ledger,
      entreprenor,
      provtagare,
      stranger,
      futureLastDay,
      warpPastLastDay,
    };
  }

  it("lets anyone close after lastDay and returns Uppfyllt on exact boundary values", async () => {
    const { viem, publicClient, ledger, provtagare, stranger, warpPastLastDay } =
      await deployTrial();

    // Treated at 2500 and 0 (<= maxValue 2500), controls at 7500 and 10000 (>= minControl 7500),
    // reference jars at 0 (blank water jar) must not trip the control floor.
    await ledger.write.recordSamples(
      [
        1n,
        [0, 1, 2, 3, 4, 5],
        [2500n, 0n, 7500n, 10000n, 5000n, 0n],
        Array.from({ length: 6 }, () => samplePhotoHash),
      ],
      { account: provtagare.account },
    );

    await warpPastLastDay();

    const hash = await ledger.write.close([1n], { account: stranger.account });
    const receipt = await publicClient.getTransactionReceipt({ hash });
    const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });

    await viem.assertions.emitWithArgs(hash, ledger, "TrialClosed", [
      1n,
      1, // Verdict.Uppfyllt
      getAddress(stranger.account.address),
      block.timestamp,
    ]);

    const [, , , , verdict] = await ledger.read.projects([1n]);
    assert.equal(verdict, 1);

    // Further writes and double close are rejected once closed.
    await viem.assertions.revertWithCustomError(
      ledger.write.close([1n], { account: stranger.account }),
      ledger,
      "ProjectClosed",
    );
    await viem.assertions.revertWithCustomError(
      ledger.write.recordSample([1n, 0, 0n, samplePhotoHash], {
        account: provtagare.account,
      }),
      ledger,
      "ProjectClosed",
    );
  });

  it("returns EjUppfyllt when controls hold but any treated jar exceeds maxValue", async () => {
    const { ledger, provtagare, stranger, warpPastLastDay } = await deployTrial();

    await ledger.write.recordSamples(
      [
        1n,
        [0, 1, 2, 3, 4, 5],
        [1250n, 2501n, 10000n, 10000n, 5000n, 0n],
        Array.from({ length: 6 }, () => samplePhotoHash),
      ],
      { account: provtagare.account },
    );

    await warpPastLastDay();
    await ledger.write.close([1n], { account: stranger.account });

    const [, , , , verdict] = await ledger.read.projects([1n]);
    assert.equal(verdict, 2); // Verdict.EjUppfyllt
  });

  it("returns OgiltigKontroll when a positive control drops below floor even if treated passed", async () => {
    const { ledger, provtagare, stranger, warpPastLastDay } = await deployTrial();

    await ledger.write.recordSamples(
      [
        1n,
        [0, 1, 2, 3, 4, 5],
        [0n, 1250n, 7499n, 10000n, 5000n, 0n],
        Array.from({ length: 6 }, () => samplePhotoHash),
      ],
      { account: provtagare.account },
    );

    await warpPastLastDay();
    await ledger.write.close([1n], { account: stranger.account });

    const [, , , , verdict] = await ledger.read.projects([1n]);
    assert.equal(verdict, 3); // Verdict.OgiltigKontroll
  });

  it("returns Ofullstandig if any treated, control, or reference point was never sampled", async () => {
    const allPoints = [0, 1, 2, 3, 4, 5];
    const passingValues = [1250n, 1250n, 10000n, 10000n, 5000n, 0n];

    // Omit one treated (0), one control (2), and one reference (5) point in separate trials.
    for (const omitted of [0, 2, 5]) {
      const { ledger, provtagare, stranger, warpPastLastDay } = await deployTrial();
      const points = allPoints.filter((p) => p !== omitted);
      const values = points.map((p) => passingValues[p]);

      await ledger.write.recordSamples(
        [1n, points, values, Array.from({ length: points.length }, () => samplePhotoHash)],
        { account: provtagare.account },
      );

      await warpPastLastDay();
      await ledger.write.close([1n], { account: stranger.account });

      const [, , , , verdict] = await ledger.read.projects([1n]);
      assert.equal(verdict, 4); // Verdict.Ofullstandig
    }
  });

  it("returns Ofullstandig when no treatment was recorded even if all samples pass", async () => {
    const { ledger, provtagare, stranger, warpPastLastDay } = await deployTrial({
      treated: false,
    });

    await ledger.write.recordSamples(
      [
        1n,
        [0, 1, 2, 3, 4, 5],
        [1250n, 1250n, 10000n, 10000n, 5000n, 0n],
        Array.from({ length: 6 }, () => samplePhotoHash),
      ],
      { account: provtagare.account },
    );

    await warpPastLastDay();
    await ledger.write.close([1n], { account: stranger.account });

    const [, , , , verdict] = await ledger.read.projects([1n]);
    assert.equal(verdict, 4); // Verdict.Ofullstandig
  });

  it("rejects closing unknown projects, unlocked goals, or before lastDay passes", async () => {
    const { viem, ledger, stranger, entreprenor, provtagare } = await deployTrial();

    await viem.assertions.revertWithCustomError(
      ledger.write.close([99n], { account: stranger.account }),
      ledger,
      "ProjectNotFound",
    );

    await viem.assertions.revertWithCustomError(
      ledger.write.close([1n], { account: stranger.account }),
      ledger,
      "TrialNotEnded",
    );

    await ledger.write.createProject([
      "Unlocked trial",
      entreprenor.account.address,
      provtagare.account.address,
    ]);
    await viem.assertions.revertWithCustomError(
      ledger.write.close([2n], { account: stranger.account }),
      ledger,
      "GoalNotLocked",
    );
  });

  it("lets only huvudman abort an open project into Ofullstandig and blocks further writes", async () => {
    const {
      viem,
      publicClient,
      ledger,
      entreprenor,
      provtagare,
      stranger,
      futureLastDay,
    } = await deployTrial({ treated: false });

    for (const caller of [entreprenor, provtagare, stranger]) {
      await viem.assertions.revertWithCustomError(
        ledger.write.abortProject([1n, abortReasonHash], {
          account: caller.account,
        }),
        ledger,
        "NotHuvudman",
      );
    }

    await viem.assertions.revertWithCustomError(
      ledger.write.abortProject([1n, zeroHash]),
      ledger,
      "EmptyHash",
    );

    const hash = await ledger.write.abortProject([1n, abortReasonHash]);
    const receipt = await publicClient.getTransactionReceipt({ hash });
    const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });

    await viem.assertions.emitWithArgs(hash, ledger, "ProjectAborted", [
      1n,
      abortReasonHash,
      block.timestamp,
    ]);

    const [, , , , verdict] = await ledger.read.projects([1n]);
    assert.equal(verdict, 4); // Verdict.Ofullstandig

    await viem.assertions.revertWithCustomError(
      ledger.write.recordTreatment([1n, abortReasonHash], {
        account: entreprenor.account,
      }),
      ledger,
      "ProjectClosed",
    );

    // Aborting before lockGoal also blocks locking a goal later.
    await ledger.write.createProject([
      "Typo trial",
      entreprenor.account.address,
      provtagare.account.address,
    ]);
    await ledger.write.abortProject([2n, abortReasonHash]);

    await viem.assertions.revertWithCustomError(
      ledger.write.lockGoal([
        2n,
        2500n,
        7500n,
        "bps",
        2,
        2,
        0,
        futureLastDay,
        samplePlanHash,
      ]),
      ledger,
      "ProjectClosed",
    );
  });

  it("rejects abort after lastDay so a failed trial can only be closed", async () => {
    const { viem, ledger, provtagare, stranger, warpPastLastDay } = await deployTrial();

    await ledger.write.recordSamples(
      [
        1n,
        [0, 1, 2, 3, 4, 5],
        [1250n, 2501n, 10000n, 10000n, 5000n, 0n],
        Array.from({ length: 6 }, () => samplePhotoHash),
      ],
      { account: provtagare.account },
    );

    await warpPastLastDay();
    await viem.assertions.revertWithCustomError(
      ledger.write.abortProject([1n, abortReasonHash]),
      ledger,
      "TrialEnded",
    );

    await ledger.write.close([1n], { account: stranger.account });
    const [, , , , verdict] = await ledger.read.projects([1n]);
    assert.equal(verdict, 2); // Verdict.EjUppfyllt
  });
});
