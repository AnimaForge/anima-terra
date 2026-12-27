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

export type EvidenceKind = "current" | "superseded" | "treatment" | "plan" | "abort";

export interface EvidenceItem {
  key: string;
  shortId: string;
  label: string;
  hash: Hex;
  kind: EvidenceKind;
  point?: number;
  detail: string;
}

export interface ClassifiedSample {
  sample: SampleRecord;
  idx: number;
  isCurrent: boolean;
  revision: number;
  evidenceKey: string;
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

export function pointShortId(point: number, goal: GoalRecord): string {
  if (point < goal.treatedPoints) return `T${point + 1}`;
  const controlEnd = goal.treatedPoints + goal.controlPoints;
  if (point < controlEnd) return `C${point - goal.treatedPoints + 1}`;
  return `R${point - controlEnd + 1}`;
}

export type JarGroupKind = "treated" | "control" | "reference";
export type JarOutcome = "missing" | "pass" | "fail" | "recorded";

export interface JarSlot {
  point: number;
  shortId: string;
  label: string;
  group: JarGroupKind;
  sample: SampleRecord | null;
  outcome: JarOutcome;
}

export function buildJarSlots(project: ProjectRecord): JarSlot[] {
  if (!project.goal.locked) return [];
  const { treatedPoints, controlPoints, referencePoints, maxValue, minControlValue } = project.goal;
  const total = treatedPoints + controlPoints + referencePoints;
  const byPoint = new Map(project.latestSamples.map((s) => [s.point, s]));
  const slots: JarSlot[] = [];

  for (let point = 0; point < total; point++) {
    const sample = byPoint.get(point) ?? null;
    const group: JarGroupKind =
      point < treatedPoints ? "treated" : point < treatedPoints + controlPoints ? "control" : "reference";

    let outcome: JarOutcome = "missing";
    if (sample) {
      if (group === "treated") {
        outcome = sample.value <= maxValue ? "pass" : "fail";
      } else if (group === "control") {
        outcome = sample.value >= minControlValue ? "pass" : "fail";
      } else {
        outcome = "recorded";
      }
    }

    slots.push({
      point,
      shortId: pointShortId(point, project.goal),
      label: pointGroup(point, project.goal),
      group,
      sample,
      outcome,
    });
  }
  return slots;
}

export function formatUtc(unixSec: number): string {
  if (!unixSec) return "-";
  return new Date(unixSec * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export function formatShortReading(value: bigint, unit: string): string {
  if (unit.trim().toLowerCase() !== "bps") {
    return `${value.toString()} ${unit}`.trim();
  }
  const whole = value / 100n;
  const frac = (value % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return frac ? `${whole.toString()}.${frac}%` : `${whole.toString()}%`;
}

export function formatReading(value: bigint, unit: string): string {
  if (unit.trim().toLowerCase() !== "bps") {
    return `${value.toString()} ${unit}`.trim();
  }
  return `${formatShortReading(value, unit)} (${value.toString()} bps)`;
}

export function shortHash(hash: Hex): string {
  return `${hash.slice(0, 10)} … ${hash.slice(-8)}`;
}

export function explainVerdict(project: ProjectRecord): { title: string; detail: string } {
  const { goal } = project;
  const slots = buildJarSlots(project);

  if (project.verdict === "Open") {
    if (!goal.locked) return { title: "Open", detail: "Project created. Waiting for huvudman to lock the trial goal." };
    if (!project.treatment) {
      return { title: "Open", detail: "Goal locked. Waiting for contractor lot record and sampler readings." };
    }
    return {
      title: "Open",
      detail: "Trial in progress. Final verdict is computed on chain when closed after the deadline.",
    };
  }

  if (project.verdict === "Uppfyllt") {
    return {
      title: "Goal met",
      detail: `Every treated point stayed at or below ${formatReading(goal.maxValue, goal.unit)} while every control held at or above ${formatReading(goal.minControlValue, goal.unit)}.`,
    };
  }

  if (project.verdict === "OgiltigKontroll") {
    const bad = slots.find((s) => s.group === "control" && s.outcome === "fail");
    const detail = bad?.sample
      ? `Control ${bad.shortId} read ${formatReading(bad.sample.value, goal.unit)}, below the ${formatReading(goal.minControlValue, goal.unit)} control floor.`
      : `An untreated control point dropped below the ${formatReading(goal.minControlValue, goal.unit)} control floor.`;
    return { title: "Invalid control", detail };
  }

  if (project.verdict === "EjUppfyllt") {
    const bad = slots.find((s) => s.group === "treated" && s.outcome === "fail");
    const detail = bad?.sample
      ? `Treated ${bad.shortId} read ${formatReading(bad.sample.value, goal.unit)}, above the ${formatReading(goal.maxValue, goal.unit)} cap.`
      : `A treated point stayed above the ${formatReading(goal.maxValue, goal.unit)} cap while controls held valid.`;
    return { title: "Goal missed", detail };
  }

  if (project.abortReasonHash) {
    return {
      title: "Aborted early",
      detail: "Stopped by huvudman before the closing deadline with a recorded reason hash.",
    };
  }
  if (!project.treatment) {
    return {
      title: "Incomplete",
      detail: "Closed without a recorded fungal treatment lot.",
    };
  }
  const missing = slots.filter((s) => s.outcome === "missing").map((s) => s.shortId);
  if (missing.length > 0) {
    return {
      title: "Incomplete",
      detail: `Closed with missing required point${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`,
    };
  }
  return {
    title: "Incomplete or aborted",
    detail: "Closed without all required records.",
  };
}

export function classifySampleHistory(project: ProjectRecord): ClassifiedSample[] {
  const latestByPoint = new Map(project.latestSamples.map((s) => [s.point, s]));
  const currentByPoint = new Map<number, number>();
  for (let idx = project.sampleHistory.length - 1; idx >= 0; idx--) {
    const s = project.sampleHistory[idx];
    if (currentByPoint.has(s.point)) continue;
    const latest = latestByPoint.get(s.point);
    if (
      latest &&
      latest.value === s.value &&
      latest.recordedAt === s.recordedAt &&
      latest.evidenceHash.toLowerCase() === s.evidenceHash.toLowerCase()
    ) {
      currentByPoint.set(s.point, idx);
    }
  }

  const currentIndices = new Set(currentByPoint.values());
  const earlierCountByPoint = new Map<number, number>();
  return project.sampleHistory.map((sample, idx) => {
    const isCurrent = currentIndices.has(idx);
    let revision = 0;
    if (!isCurrent) {
      revision = (earlierCountByPoint.get(sample.point) ?? 0) + 1;
      earlierCountByPoint.set(sample.point, revision);
    }
    return {
      sample,
      idx,
      isCurrent,
      revision,
      evidenceKey: isCurrent ? `sample-${sample.point}` : `history-${idx}`,
    };
  });
}

export function buildEvidenceItems(project: ProjectRecord): EvidenceItem[] {
  const items: EvidenceItem[] = [];

  for (const s of project.latestSamples) {
    const shortId = pointShortId(s.point, project.goal);
    items.push({
      key: `sample-${s.point}`,
      shortId,
      label: `${shortId} · ${pointGroup(s.point, project.goal)}`,
      hash: s.evidenceHash,
      kind: "current",
      point: s.point,
      detail: `${formatShortReading(s.value, project.goal.unit)} · ${s.value.toString()} ${project.goal.unit}`,
    });
  }

  for (const { sample: s, idx, isCurrent, revision } of classifySampleHistory(project)) {
    if (isCurrent) continue;
    const shortId = pointShortId(s.point, project.goal);
    items.push({
      key: `history-${idx}`,
      shortId: `${shortId} (earlier #${revision})`,
      label: `${shortId} · ${pointGroup(s.point, project.goal)} (Superseded #${revision} · ${formatShortReading(s.value, project.goal.unit)})`,
      hash: s.evidenceHash,
      kind: "superseded",
      point: s.point,
      detail: `${formatShortReading(s.value, project.goal.unit)} · ${s.value.toString()} ${project.goal.unit}`,
    });
  }

  if (project.treatment) {
    items.push({
      key: "treatment",
      shortId: "Lot",
      label: "Lot · Fungal treatment",
      hash: project.treatment.lotHash,
      kind: "treatment",
      detail: "Contractor lot record",
    });
  }

  if (project.goal.locked) {
    items.push({
      key: "plan",
      shortId: "Plan",
      label: "Plan · Written trial plan",
      hash: project.goal.planHash,
      kind: "plan",
      detail: `Cap ≤ ${formatShortReading(project.goal.maxValue, project.goal.unit)} · Floor ≥ ${formatShortReading(project.goal.minControlValue, project.goal.unit)}`,
    });
  }

  if (project.abortReasonHash) {
    items.push({
      key: "abort",
      shortId: "Abort",
      label: "Abort · Early stop reason",
      hash: project.abortReasonHash,
      kind: "abort",
      detail: "Recorded by huvudman",
    });
  }

  return items;
}

export function uniqueEvidenceHashes(items: EvidenceItem[]): Hex[] {
  return Array.from(new Set(items.map((item) => item.hash)));
}

export function findPrimaryMismatch(
  items: EvidenceItem[],
  statusByHash: Record<string, { status: string } | undefined>,
): EvidenceItem | undefined {
  return items.find((item) => statusByHash[item.hash]?.status === "mismatch");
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
  for (const { sample, isCurrent, revision } of classifySampleHistory(project)) {
    if (sample.evidenceHash.toLowerCase() === target) {
      const statusTag = isCurrent ? "Latest reading" : `Earlier event log (#${revision})`;
      matches.push({
        label: `${pointShortId(sample.point, project.goal)} (${pointGroup(sample.point, project.goal)}) · ${statusTag} · ${formatReading(sample.value, project.goal.unit)} · ${formatUtc(sample.recordedAt)}`,
        hash: sample.evidenceHash,
      });
    }
  }
  return matches;
}

export const MAX_LOG_BLOCK_SPAN = 90_000n;

export async function queryChunkedLogs<T>(
  fromBlock: bigint,
  toBlock: bigint,
  fetchChunk: (fromBlock: bigint, toBlock: bigint) => Promise<T[]>,
  maxSpan: bigint = MAX_LOG_BLOCK_SPAN,
): Promise<T[]> {
  if (maxSpan <= 0n) throw new RangeError("maxSpan must be positive");
  const out: T[] = [];
  for (let start = fromBlock; start <= toBlock; ) {
    const end = start + maxSpan - 1n < toBlock ? start + maxSpan - 1n : toBlock;
    out.push(...(await fetchChunk(start, end)));
    start = end + 1n;
  }
  return out;
}

export async function fetchProjectRecord(
  rpcUrl: string,
  contractAddress: Address,
  projectId: bigint,
  fromBlock: bigint = 0n,
): Promise<ProjectRecord> {
  const client = createPublicClient({ transport: http(rpcUrl) });

  const headBlock = await client.getBlockNumber();

  const [projectTuple, goalTuple, treatmentTuple] = await Promise.all([
    client.readContract({
      address: contractAddress,
      abi: LEDGER_ABI,
      functionName: "projects",
      args: [projectId],
      blockNumber: headBlock,
    }),
    client.readContract({
      address: contractAddress,
      abi: LEDGER_ABI,
      functionName: "goals",
      args: [projectId],
      blockNumber: headBlock,
    }),
    client.readContract({
      address: contractAddress,
      abi: LEDGER_ABI,
      functionName: "treatments",
      args: [projectId],
      blockNumber: headBlock,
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
          blockNumber: headBlock,
        }),
      ),
    );
    sampleTuples.forEach(([value, evidenceHash, recordedAt], point) => {
      if (evidenceHash !== zeroHash) {
        latestSamples.push({ point, value, evidenceHash, recordedAt: Number(recordedAt) });
      }
    });
  }

  const startBlock = fromBlock > headBlock ? 0n : fromBlock;
  const allLogs = await queryChunkedLogs(startBlock, headBlock, (start, end) =>
    client.getContractEvents({
      address: contractAddress,
      abi: LEDGER_ABI,
      fromBlock: start,
      toBlock: end,
    }),
  );

  const sampleHistory: SampleRecord[] = [];
  let closedBy: Address | undefined;
  let closedAt: number | undefined;
  let abortReasonHash: Hex | undefined;

  for (const log of allLogs) {
    if (log.args.id !== projectId) continue;
    if (log.eventName === "SampleRecorded") {
      sampleHistory.push({
        point: Number(log.args.point ?? 0),
        value: log.args.value ?? 0n,
        evidenceHash: (log.args.evidenceHash ?? zeroHash) as Hex,
        recordedAt: Number(log.args.recordedAt ?? 0n),
        txHash: log.transactionHash ?? undefined,
      });
    } else if (log.eventName === "TrialClosed") {
      closedBy = log.args.closedBy;
      closedAt = log.args.closedAt ? Number(log.args.closedAt) : undefined;
    } else if (log.eventName === "ProjectAborted") {
      abortReasonHash = log.args.reasonHash as Hex | undefined;
    }
  }

  const [lotHash, treatmentAt] = treatmentTuple;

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
    closedBy,
    closedAt,
    abortReasonHash,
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
