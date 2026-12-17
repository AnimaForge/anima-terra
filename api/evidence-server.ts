import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createPublicClient,
  getAddress,
  http as viemHttp,
  isHex,
  parseAbi,
  recoverMessageAddress,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";

export interface ProjectRoles {
  huvudman: Address;
  entreprenor: Address;
  provtagare: Address;
}

export type RoleLookup = (projectId: bigint) => Promise<ProjectRoles | null>;

export interface EvidenceServerOptions {
  dataDir: string;
  getProjectRoles: RoleLookup;
  maxBytes?: number;
  maxClockSkewSec?: number;
  corsOrigin?: string;
  now?: () => number;
}

interface EvidenceRow {
  sha256: string;
  project_id: string;
  uploader: string;
  mime: string;
  bytes: number;
  created_at: number;
}

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_SKEW_SEC = 300;
const HASH_RE = /^[0-9a-f]{64}$/;
const POS_INT_RE = /^[1-9][0-9]*$/;
const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const LEDGER_ABI = parseAbi([
  "function projects(uint256) view returns (string, address, address, address, uint8)",
]);

export function normalizeSha256(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/^0x/, "");
  return HASH_RE.test(cleaned) ? cleaned : null;
}

export function buildEvidenceMessage(
  action: "upload" | "delete",
  projectId: bigint,
  sha256: string,
  timestamp: number,
): string {
  return `Anima Terra evidence ${action}\nproject: ${projectId}\nsha256: 0x${sha256}\ntimestamp: ${timestamp}`;
}

export function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 3 && buf.subarray(0, 3).equals(JPEG_SIG)) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIG)) return "image/png";
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}

export function createOnChainRoleLookup(rpcUrl: string, contractAddress: Address): RoleLookup {
  const client = createPublicClient({ transport: viemHttp(rpcUrl) });
  return async (projectId: bigint): Promise<ProjectRoles | null> => {
    const [, huvudman, entreprenor, provtagare] = await client.readContract({
      address: contractAddress,
      abi: LEDGER_ABI,
      functionName: "projects",
      args: [projectId],
    });
    if (huvudman === zeroAddress) return null;
    return {
      huvudman: getAddress(huvudman),
      entreprenor: getAddress(entreprenor),
      provtagare: getAddress(provtagare),
    };
  };
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function readAuthHeaders(
  req: IncomingMessage,
  nowSec: number,
  maxSkewSec: number,
): { timestamp: number; signature: Hex } | { error: string } {
  const rawTs = headerValue(req, "x-evidence-timestamp")?.trim();
  const ts = rawTs && POS_INT_RE.test(rawTs) ? Number(rawTs) : NaN;
  if (!Number.isSafeInteger(ts) || Math.abs(nowSec - ts) > maxSkewSec) {
    return { error: "Missing or stale X-Evidence-Timestamp" };
  }
  const rawSig = headerValue(req, "x-evidence-signature")?.trim();
  if (!rawSig || !isHex(rawSig) || rawSig.length !== 132) {
    return { error: "Invalid X-Evidence-Signature" };
  }
  return { timestamp: ts, signature: rawSig };
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let rejected = false;
    req.on("data", (chunk: Buffer) => {
      if (rejected) return;
      total += chunk.length;
      if (total > maxBytes) {
        rejected = true;
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!rejected) resolve(Buffer.concat(chunks));
    });
    req.on("error", (err) => {
      if (!rejected) reject(err);
    });
  });
}

function formatEvidence(row: EvidenceRow) {
  return {
    sha256: `0x${row.sha256}`,
    projectId: row.project_id,
    uploader: row.uploader,
    mime: row.mime,
    bytes: row.bytes,
  };
}

export function createEvidenceServer(options: EvidenceServerOptions): http.Server {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxSkewSec = options.maxClockSkewSec ?? DEFAULT_MAX_SKEW_SEC;
  const corsOrigin = options.corsOrigin ?? "*";
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));

  const filesDir = path.join(options.dataDir, "files");
  mkdirSync(filesDir, { recursive: true });

  const db = new DatabaseSync(path.join(options.dataDir, "evidence.sqlite"));
  db.exec(`
    CREATE TABLE IF NOT EXISTS evidence (
      sha256 TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      uploader TEXT NOT NULL,
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);

  const selectStmt = db.prepare(
    "SELECT sha256, project_id, uploader, mime, bytes, created_at FROM evidence WHERE sha256 = ?",
  );
  const insertStmt = db.prepare(
    "INSERT OR IGNORE INTO evidence (sha256, project_id, uploader, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const deleteStmt = db.prepare("DELETE FROM evidence WHERE sha256 = ?");

  function json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": corsOrigin,
    });
    res.end(JSON.stringify(body));
  }

  function respondExisting(res: ServerResponse, row: EvidenceRow, projectId: bigint, signer: Address): void {
    if (row.project_id === projectId.toString() && row.uploader === signer) {
      return json(res, 200, formatEvidence(row));
    }
    return json(res, 409, { error: "Evidence hash already stored under another project or uploader" });
  }

  async function handlePost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawProjectId = headerValue(req, "x-project-id")?.trim();
    if (!rawProjectId || !POS_INT_RE.test(rawProjectId)) return json(res, 400, { error: "Invalid X-Project-Id" });
    const projectId = BigInt(rawProjectId);

    const expectedSha = normalizeSha256(headerValue(req, "x-evidence-sha256"));
    if (!expectedSha) return json(res, 400, { error: "Invalid X-Evidence-Sha256" });

    const nowSec = now();
    const auth = readAuthHeaders(req, nowSec, maxSkewSec);
    if ("error" in auth) return json(res, 401, auth);

    let body: Buffer;
    try {
      body = await readBody(req, maxBytes);
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode === 413 ? 413 : 400;
      return json(res, code, { error: code === 413 ? "File exceeds size limit" : "Invalid request body" });
    }
    if (body.length === 0) return json(res, 400, { error: "Empty file" });

    const mime = sniffMime(body);
    if (!mime) return json(res, 415, { error: "Unsupported file type (allowed: JPEG, PNG, WebP, PDF)" });

    const actualSha = createHash("sha256").update(body).digest("hex");
    if (actualSha !== expectedSha) return json(res, 400, { error: "SHA-256 mismatch" });

    let signer: Address;
    try {
      const message = buildEvidenceMessage("upload", projectId, actualSha, auth.timestamp);
      signer = getAddress(await recoverMessageAddress({ message, signature: auth.signature }));
    } catch {
      return json(res, 401, { error: "Invalid signature" });
    }

    const roles = await options.getProjectRoles(projectId);
    if (!roles) return json(res, 404, { error: "Project not found" });
    const allowed = [roles.huvudman, roles.entreprenor, roles.provtagare].map((a) => getAddress(a));
    if (!allowed.includes(signer)) return json(res, 403, { error: "Signer is not a registered project role" });

    const existing = selectStmt.get(actualSha) as EvidenceRow | undefined;
    if (existing) return respondExisting(res, existing, projectId, signer);

    const targetPath = path.join(filesDir, actualSha);
    const tmpPath = `${targetPath}.${randomBytes(6).toString("hex")}.tmp`;
    writeFileSync(tmpPath, body);
    renameSync(tmpPath, targetPath);

    const inserted = insertStmt.run(actualSha, projectId.toString(), signer, mime, body.length, nowSec);
    if (inserted.changes === 0) {
      const winner = selectStmt.get(actualSha) as EvidenceRow | undefined;
      if (winner) return respondExisting(res, winner, projectId, signer);
      return json(res, 409, { error: "Evidence hash already stored" });
    }

    json(res, 201, {
      sha256: `0x${actualSha}`,
      projectId: projectId.toString(),
      uploader: signer,
      mime,
      bytes: body.length,
    });
  }

  function handleGet(shaParam: string, res: ServerResponse): void {
    const sha256 = normalizeSha256(shaParam);
    if (!sha256) return json(res, 400, { error: "Invalid SHA-256" });

    const row = selectStmt.get(sha256) as EvidenceRow | undefined;
    if (!row) return json(res, 404, { error: "Evidence not found" });

    let bytes: Buffer;
    try {
      bytes = readFileSync(path.join(filesDir, sha256));
    } catch {
      return json(res, 404, { error: "Evidence file missing" });
    }

    res.writeHead(200, {
      "Content-Type": row.mime,
      "Content-Length": bytes.length,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": corsOrigin,
    });
    res.end(bytes);
  }

  async function handleDelete(shaParam: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const sha256 = normalizeSha256(shaParam);
    if (!sha256) return json(res, 400, { error: "Invalid SHA-256" });

    const auth = readAuthHeaders(req, now(), maxSkewSec);
    if ("error" in auth) return json(res, 401, auth);

    const row = selectStmt.get(sha256) as EvidenceRow | undefined;
    if (!row) return json(res, 404, { error: "Evidence not found" });

    const projectId = BigInt(row.project_id);
    let signer: Address;
    try {
      const message = buildEvidenceMessage("delete", projectId, sha256, auth.timestamp);
      signer = getAddress(await recoverMessageAddress({ message, signature: auth.signature }));
    } catch {
      return json(res, 401, { error: "Invalid signature" });
    }

    const roles = await options.getProjectRoles(projectId);
    const huvudman = roles ? getAddress(roles.huvudman) : null;
    if (signer !== row.uploader && signer !== huvudman) {
      return json(res, 403, { error: "Only the uploader or huvudman may erase evidence" });
    }

    rmSync(path.join(filesDir, sha256), { force: true });
    deleteStmt.run(sha256);
    json(res, 200, { deleted: true, sha256: `0x${sha256}` });
  }

  const server = http.createServer((req, res) => {
    const method = req.method ?? "GET";
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": corsOrigin,
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type, X-Project-Id, X-Evidence-Sha256, X-Evidence-Timestamp, X-Evidence-Signature",
        "Access-Control-Max-Age": "600",
      });
      res.end();
      return;
    }

    const run = async (): Promise<void> => {
      if (method === "POST" && pathname === "/api/evidence") return handlePost(req, res);
      if (pathname.startsWith("/api/evidence/")) {
        const shaParam = pathname.slice("/api/evidence/".length);
        if (method === "GET") return handleGet(shaParam, res);
        if (method === "DELETE") return handleDelete(shaParam, req, res);
      }
      json(res, 404, { error: "Not found" });
    };

    run().catch(() => {
      if (!res.headersSent) json(res, 500, { error: "Internal server error" });
    });
  });

  server.on("close", () => db.close());
  return server;
}
