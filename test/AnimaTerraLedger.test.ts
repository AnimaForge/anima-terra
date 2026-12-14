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
