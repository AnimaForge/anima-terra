import path from "node:path";
import { getAddress, isAddress } from "viem";
import { createEvidenceServer, createOnChainRoleLookup } from "./evidence-server.ts";

const rpcUrl = process.env.RPC_URL ?? process.env.CELO_SEPOLIA_RPC_URL ?? "http://127.0.0.1:8545";
const rawContract = process.env.CONTRACT_ADDRESS;
if (!rawContract || !isAddress(rawContract)) {
  console.error("Set CONTRACT_ADDRESS to a deployed AnimaTerraLedger address before starting.");
  process.exit(1);
}

const host = process.env.EVIDENCE_HOST ?? "127.0.0.1";
const port = Number(process.env.EVIDENCE_PORT ?? "8787");
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("EVIDENCE_PORT must be an integer between 1 and 65535.");
  process.exit(1);
}
const dataDir = path.resolve(process.env.EVIDENCE_DATA_DIR ?? "./data/evidence");
const corsOrigin = process.env.EVIDENCE_CORS_ORIGIN ?? "*";

const server = createEvidenceServer({
  dataDir,
  corsOrigin,
  getProjectRoles: createOnChainRoleLookup(rpcUrl, getAddress(rawContract)),
});

server.listen(port, host, () => {
  console.log(`Evidence API listening on http://${host}:${port} (data: ${dataDir})`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
