import hre from "hardhat";
import { sha256, toHex } from "viem";
import AnimaTerraLedgerModule from "../ignition/modules/AnimaTerraLedger.js";

const { ignition, viem } = await hre.network.create();
const [huvudman, entreprenor, provtagare] = await viem.getWalletClients();
const { ledger } = await ignition.deploy(AnimaTerraLedgerModule);

await ledger.write.createProject([
  "Oyster dye trial 1",
  entreprenor.account.address,
  provtagare.account.address,
]);

const id = await ledger.read.projectCount();
const lastDay = BigInt(Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60);
await ledger.write.lockGoal([
  id, 2500n, 7500n, "bps", 3, 3, 6, lastDay, sha256(toHex("trial plan")),
]);

console.log(`Seeded project ${id} on ${ledger.address}`);
console.log(`huvudman: ${huvudman.account.address}`);
console.log(`entreprenor: ${entreprenor.account.address}`);
console.log(`provtagare: ${provtagare.account.address}`);
