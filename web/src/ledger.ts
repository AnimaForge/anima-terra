import {
  createPublicClient,
  http,
  parseAbi,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";

export const VERDICT_NAMES = [
  "Open",
  "Uppfyllt",
  "EjUppfyllt",
  "OgiltigKontroll",
  "Ofullstandig",
] as const;

export type VerdictName = (typeof VERDICT_NAMES)[number];

export interface GoalRecord {
  locked: boolean;
  maxValue: bigint;
  minControlValue: bigint;
  unit: string;
  treatedPoints: number;
  controlPoints: number;
  referencePoints: number;
  lastDay: number;
  planHash: Hex;
}

export interface SampleRecord {
  point: number;
  value: bigint;
  evidenceHash: Hex;
  recordedAt: number;
  txHash?: Hex;
}

export interface ProjectRecord {
  id: bigint;
  name: string;
  huvudman: Address;
  entreprenor: Address;
  provtagare: Address;
  verdict: VerdictName;
  goal: GoalRecord;
  treatment: { lotHash: Hex; recordedAt: number } | null;
  latestSamples: SampleRecord[];
  sampleHistory: SampleRecord[];
  closedBy?: Address;
  closedAt?: number;
  abortReasonHash?: Hex;
}

export interface EvidenceCheck {
  status: "match" | "mismatch" | "missing" | "error";
  computedHash?: Hex;
  mime?: string;
  bytes?: Uint8Array;
}

export interface HashMatch {
  label: string;
  hash: Hex;
}

export const LEDGER_ABI = parseAbi([
  "function projects(uint256) view returns (string name, address huvudman, address entreprenor, address provtagare, uint8 verdict)",
  "function goals(uint256) view returns (bool locked, uint256 maxValue, uint256 minControlValue, string unit, uint8 treatedPoints, uint8 controlPoints, uint8 referencePoints, uint64 lastDay, bytes32 planHash)",
  "function treatments(uint256) view returns (bytes32 lotHash, uint64 recordedAt)",
  "function latestSamples(uint256, uint8) view returns (uint256 value, bytes32 evidenceHash, uint64 recordedAt)",
  "event SampleRecorded(uint256 indexed id, uint8 indexed point, uint256 value, bytes32 evidenceHash, uint64 recordedAt)",
  "event TrialClosed(uint256 indexed id, uint8 verdict, address indexed closedBy, uint64 closedAt)",
  "event ProjectAborted(uint256 indexed id, bytes32 reasonHash, uint64 abortedAt)",
]);

export function pointGroup(point: number, goal: GoalRecord): string {
  if (point < goal.treatedPoints) return `Treated #${point + 1}`;
  const controlEnd = goal.treatedPoints + goal.controlPoints;
  if (point < controlEnd) return `Control #${point - goal.treatedPoints + 1}`;
  return `Reference #${point - controlEnd + 1}`;
}

export function formatUtc(unixSec: number): string {
  if (!unixSec) return "-";
  return new Date(unixSec * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export function normalizeHexHash(raw: string): Hex | null {
  const cleaned = raw.trim().toLowerCase().replace(/^0x/, "");
  return /^[0-9a-f]{64}$/.test(cleaned) ? (`0x${cleaned}` as Hex) : null;
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<Hex> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return `0x${hex}`;
}

export function verifyFileHash(
  computedHash: Hex,
  expectedHash: string,
): { status: "match" | "mismatch"; expected: Hex | null } {
  const expected = normalizeHexHash(expectedHash);
  if (!expected) return { status: "mismatch", expected: null };
  return {
    status: computedHash.toLowerCase() === expected ? "match" : "mismatch",
    expected,
  };
}

export function matchAgainstProject(computedHash: Hex, project: ProjectRecord): HashMatch[] {
  const target = computedHash.toLowerCase();
  const matches: HashMatch[] = [];

  if (project.goal.locked && project.goal.planHash.toLowerCase() === target) {
    matches.push({ label: "Trial plan (lockGoal)", hash: project.goal.planHash });
  }
  if (project.treatment && project.treatment.lotHash.toLowerCase() === target) {
    matches.push({ label: "Fungal treatment lot (recordTreatment)", hash: project.treatment.lotHash });
  }
  if (project.abortReasonHash && project.abortReasonHash.toLowerCase() === target) {
    matches.push({ label: "Abort reason (abortProject)", hash: project.abortReasonHash });
  }
  for (const sample of project.sampleHistory) {
    if (sample.evidenceHash.toLowerCase() === target) {
      matches.push({
        label: `Sample ${pointGroup(sample.point, project.goal)} (${sample.value} ${project.goal.unit}, ${formatUtc(sample.recordedAt)})`,
        hash: sample.evidenceHash,
      });
    }
  }
  return matches;
}

export async function fetchProjectRecord(
  rpcUrl: string,
  contractAddress: Address,
  projectId: bigint,
  fromBlock: bigint = 0n,
): Promise<ProjectRecord> {
  const client = createPublicClient({ transport: http(rpcUrl) });

  const [projectTuple, goalTuple, treatmentTuple] = await Promise.all([
    client.readContract({
      address: contractAddress,
      abi: LEDGER_ABI,
      functionName: "projects",
      args: [projectId],
    }),
    client.readContract({
      address: contractAddress,
      abi: LEDGER_ABI,
      functionName: "goals",
      args: [projectId],
    }),
    client.readContract({
      address: contractAddress,
      abi: LEDGER_ABI,
      functionName: "treatments",
      args: [projectId],
    }),
  ]);

  const [name, huvudman, entreprenor, provtagare, verdictIdx] = projectTuple;
  if (huvudman === zeroAddress) {
    throw new Error(`Project ${projectId.toString()} does not exist on this contract.`);
  }

  const goal: GoalRecord = {
    locked: goalTuple[0],
    maxValue: goalTuple[1],
    minControlValue: goalTuple[2],
    unit: goalTuple[3],
    treatedPoints: Number(goalTuple[4]),
    controlPoints: Number(goalTuple[5]),
    referencePoints: Number(goalTuple[6]),
    lastDay: Number(goalTuple[7]),
    planHash: goalTuple[8],
  };

  const totalPoints = goal.locked ? goal.treatedPoints + goal.controlPoints + goal.referencePoints : 0;
  const latestSamples: SampleRecord[] = [];

  if (totalPoints > 0) {
    const sampleTuples = await Promise.all(
      Array.from({ length: totalPoints }, (_, i) =>
        client.readContract({
          address: contractAddress,
          abi: LEDGER_ABI,
          functionName: "latestSamples",
          args: [projectId, i],
        }),
      ),
    );
    sampleTuples.forEach(([value, evidenceHash, recordedAt], point) => {
      if (evidenceHash !== zeroHash) {
        latestSamples.push({ point, value, evidenceHash, recordedAt: Number(recordedAt) });
      }
    });
  }

  const [sampleLogs, closeLogs, abortLogs] = await Promise.all([
    client.getContractEvents({
      address: contractAddress,
      abi: LEDGER_ABI,
      eventName: "SampleRecorded",
      args: { id: projectId },
      fromBlock,
    }),
    client.getContractEvents({
      address: contractAddress,
      abi: LEDGER_ABI,
      eventName: "TrialClosed",
      args: { id: projectId },
      fromBlock,
    }),
    client.getContractEvents({
      address: contractAddress,
      abi: LEDGER_ABI,
      eventName: "ProjectAborted",
      args: { id: projectId },
      fromBlock,
    }),
  ]);

  const sampleHistory: SampleRecord[] = sampleLogs.map((log) => ({
    point: Number(log.args.point ?? 0),
    value: log.args.value ?? 0n,
    evidenceHash: (log.args.evidenceHash ?? zeroHash) as Hex,
    recordedAt: Number(log.args.recordedAt ?? 0n),
    txHash: log.transactionHash ?? undefined,
  }));

  const [lotHash, treatmentAt] = treatmentTuple;
  const closeEvent = closeLogs.at(-1);
  const abortEvent = abortLogs.at(-1);

  return {
    id: projectId,
    name,
    huvudman,
    entreprenor,
    provtagare,
    verdict: VERDICT_NAMES[Number(verdictIdx)] ?? "Open",
    goal,
    treatment: lotHash !== zeroHash ? { lotHash, recordedAt: Number(treatmentAt) } : null,
    latestSamples,
    sampleHistory,
    closedBy: closeEvent?.args.closedBy,
    closedAt: closeEvent?.args.closedAt ? Number(closeEvent.args.closedAt) : undefined,
    abortReasonHash: abortEvent?.args.reasonHash as Hex | undefined,
  };
}

export async function fetchAndVerifyEvidence(
  apiUrl: string,
  expectedHash: Hex,
  fetchImpl: typeof fetch = fetch,
): Promise<EvidenceCheck> {
  const base = apiUrl.replace(/\/+$/, "");
  if (!base) return { status: "missing" };
  try {
    const res = await fetchImpl(`${base}/api/evidence/${expectedHash}`, { cache: "no-store" });
    if (res.status === 404) return { status: "missing" };
    if (!res.ok) return { status: "error" };
    const bytes = new Uint8Array(await res.arrayBuffer());
    const computedHash = await sha256Hex(bytes);
    const mime = res.headers.get("content-type") ?? "application/octet-stream";
    return {
      status: computedHash.toLowerCase() === expectedHash.toLowerCase() ? "match" : "mismatch",
      computedHash,
      mime,
      bytes,
    };
  } catch {
    return { status: "error" };
  }
}
