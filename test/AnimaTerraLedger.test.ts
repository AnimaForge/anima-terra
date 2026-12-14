import assert from "node:assert/strict";
import { describe, it } from "node:test";
import hre from "hardhat";
import { getAddress, zeroAddress } from "viem";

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
