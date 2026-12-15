import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("AnimaTerraLedgerModule", (m) => {
  const ledger = m.contract("AnimaTerraLedger");
  return { ledger };
});
