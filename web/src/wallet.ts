import {
  createWalletClient,
  custom,
  getAddress,
  parseAbi,
  type Address,
  type Hex,
  type WalletClient,
} from "viem";
import { sha256Hex, type ProjectRecord } from "./ledger.ts";

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

export interface DiscoveredWallet {
  uuid: string;
  name: string;
  icon?: string;
  provider: Eip1193Provider;
}

export type RoleMatch = "huvudman" | "entreprenor" | "provtagare" | "public";

export interface DilutionPreset {
  label: string;
  bps: bigint;
}

export const DILUTION_PRESETS: readonly DilutionPreset[] = [
  { label: "100%", bps: 10000n },
  { label: "50%", bps: 5000n },
  { label: "25%", bps: 2500n },
  { label: "12.5%", bps: 1250n },
  { label: "0%", bps: 0n },
];

export const LEDGER_WRITE_ABI = parseAbi([
  "function createProject(string name, address entreprenor, address provtagare) returns (uint256)",
  "function lockGoal(uint256 id, uint256 maxValue, uint256 minControlValue, string unit, uint8 treatedPoints, uint8 controlPoints, uint8 referencePoints, uint64 lastDay, bytes32 planHash)",
  "function recordTreatment(uint256 id, bytes32 lotHash)",
  "function recordSample(uint256 id, uint8 point, uint256 value, bytes32 evidenceHash)",
  "function recordSamples(uint256 id, uint8[] points, uint256[] values, bytes32[] evidenceHashes)",
  "function close(uint256 id) returns (uint8)",
  "function abortProject(uint256 id, bytes32 reasonHash)",
]);

export interface StagedJar {
  point: number;
  valueText: string;
  file?: File;
  evidenceHash?: Hex;
}

export interface BatchPayload {
  points: number[];
  values: bigint[];
  evidenceHashes: Hex[];
}

export function detectRole(account: Address | null, project: ProjectRecord | null): RoleMatch {
  if (!account || !project) return "public";
  const a = account.toLowerCase();
  if (a === project.huvudman.toLowerCase()) return "huvudman";
  if (a === project.entreprenor.toLowerCase()) return "entreprenor";
  if (a === project.provtagare.toLowerCase()) return "provtagare";
  return "public";
}

export function buildBatchPayload(jars: StagedJar[]): BatchPayload {
  const points: number[] = [];
  const values: bigint[] = [];
  const evidenceHashes: Hex[] = [];

  for (const jar of jars) {
    const hasValue = jar.valueText.trim() !== "";
    const hasHash = Boolean(jar.evidenceHash);
    if (!hasValue && !hasHash) continue;
    if (!hasValue || !hasHash || !jar.evidenceHash) {
      throw new Error(`Point #${jar.point} needs both a value and a photo.`);
    }
    if (!/^\d+$/.test(jar.valueText.trim())) {
      throw new Error(`Point #${jar.point} value must be a non-negative whole number.`);
    }
    points.push(jar.point);
    values.push(BigInt(jar.valueText.trim()));
    evidenceHashes.push(jar.evidenceHash);
  }

  if (points.length === 0) {
    throw new Error("Add at least one jar reading with a photo before submitting.");
  }
  return { points, values, evidenceHashes };
}

export function discoverEip6963Wallets(onChange: (wallets: DiscoveredWallet[]) => void): () => void {
  const found = new Map<string, DiscoveredWallet>();

  const emit = () => onChange(Array.from(found.values()));

  const onAnnounce = (event: Event) => {
    const detail = (event as CustomEvent<{ info?: { uuid?: string; name?: string; icon?: string }; provider?: Eip1193Provider }>).detail;
    if (!detail?.info?.uuid || !detail.provider) return;
    found.set(detail.info.uuid, {
      uuid: detail.info.uuid,
      name: detail.info.name ?? "Browser wallet",
      icon: detail.info.icon,
      provider: detail.provider,
    });
    emit();
  };

  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));

  // Fallback for mobile wallet browsers that only expose legacy window.ethereum.
  const timer = window.setTimeout(() => {
    const legacy = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
    if (found.size === 0 && legacy) {
      found.set("injected-legacy", {
        uuid: "injected-legacy",
        name: "Browser wallet",
        provider: legacy,
      });
      emit();
    }
  }, 250);

  return () => {
    window.removeEventListener("eip6963:announceProvider", onAnnounce);
    window.clearTimeout(timer);
  };
}

export async function connectInjectedWallet(
  provider: Eip1193Provider,
): Promise<{ account: Address; chainId: number; walletClient: WalletClient }> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts || accounts.length === 0) {
    throw new Error("Wallet returned no accounts.");
  }
  const chainHex = (await provider.request({ method: "eth_chainId" })) as string;
  const chainId = Number.parseInt(chainHex, 16);
  const account = getAddress(accounts[0]);
  const walletClient = createWalletClient({
    account,
    transport: custom(provider),
  });
  return { account, chainId, walletClient };
}

export async function uploadEvidenceFile(params: {
  apiUrl: string;
  projectId: bigint;
  bytes: Uint8Array;
  signMessage: (message: string) => Promise<Hex>;
  nowSec?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ sha256: Hex; uploaded: boolean }> {
  const sha256 = await sha256Hex(params.bytes);
  const base = params.apiUrl.trim().replace(/\/+$/, "");
  if (!base) return { sha256, uploaded: false };

  const timestamp = params.nowSec ?? Math.floor(Date.now() / 1000);
  const message = [
    "Anima Terra evidence upload",
    `project: ${params.projectId.toString()}`,
    `sha256: ${sha256}`,
    `timestamp: ${timestamp}`,
  ].join("\n");

  const signature = await params.signMessage(message);
  const fetchFn = params.fetchImpl ?? fetch;
  const copy = new Uint8Array(params.bytes.byteLength);
  copy.set(params.bytes);

  const res = await fetchFn(`${base}/api/evidence`, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Project-Id": params.projectId.toString(),
      "X-Evidence-Sha256": sha256,
      "X-Evidence-Timestamp": String(timestamp),
      "X-Evidence-Signature": signature,
    },
    body: copy,
  });

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Evidence upload failed (HTTP ${res.status})`);
  }
  return { sha256, uploaded: true };
}
