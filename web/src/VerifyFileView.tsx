import { useState, type ChangeEvent, type DragEvent } from "react";
import type { Hex } from "viem";
import {
  matchAgainstProject,
  sha256Hex,
  verifyFileHash,
  type HashMatch,
  type ProjectRecord,
} from "./ledger.ts";

interface VerifyFileViewProps {
  project: ProjectRecord | null;
}

export function VerifyFileView({ project }: VerifyFileViewProps) {
  const [expectedHash, setExpectedHash] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileSize, setFileSize] = useState(0);
  const [computedHash, setComputedHash] = useState<Hex | null>(null);
  const [error, setError] = useState("");

  async function hashFile(file: File): Promise<void> {
    setError("");
    setFileName(file.name);
    setFileSize(file.size);
    try {
      const buf = await file.arrayBuffer();
      const digest = await sha256Hex(buf);
      setComputedHash(digest);
    } catch (err) {
      setComputedHash(null);
      setError(err instanceof Error ? err.message : "Could not hash file");
    }
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file) void hashFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (file) void hashFile(file);
  }

  const manualCheck = computedHash && expectedHash.trim() ? verifyFileHash(computedHash, expectedHash) : null;
  const projectMatches: HashMatch[] = computedHash && project ? matchAgainstProject(computedHash, project) : [];

  const isMatch = manualCheck ? manualCheck.status === "match" : projectMatches.length > 0;
  const hasComparison = Boolean(manualCheck || project);

  return (
    <section className="card">
      <h2 style={{ marginTop: 0 }}>Verify a local file (in your browser)</h2>
      <p className="subtitle" style={{ marginBottom: "1rem" }}>
        The file never leaves your device. Your browser computes its SHA-256 fingerprint locally and compares it
        against the on-chain hash.
      </p>

      <label style={{ marginBottom: "1rem" }}>
        Expected on-chain SHA-256 (optional if a project is loaded above)
        <input
          value={expectedHash}
          onChange={(e) => setExpectedHash(e.target.value)}
          placeholder="0x..."
          className="mono"
        />
      </label>

      <div
        className="dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
      >
        <p style={{ marginTop: 0 }}>Drop a photo or PDF here, or pick a file:</p>
        <input type="file" onChange={handleChange} />
      </div>

      {error && <div className="result-box result-mismatch">{error}</div>}

      {computedHash && (
        <div
          className={`result-box ${
            !hasComparison ? "badge-muted" : isMatch ? "result-match" : "result-mismatch"
          }`}
        >
          <strong>
            {!hasComparison
              ? "SHA-256 computed"
              : isMatch
                ? "MATCH: file matches the on-chain hash"
                : "CHANGED / NO MATCH: file does not match the on-chain hash"}
          </strong>
          <div style={{ marginTop: "0.4rem" }}>
            File: {fileName} ({fileSize} bytes)
          </div>
          <div className="mono">Computed SHA-256: {computedHash}</div>
          {manualCheck && manualCheck.expected && (
            <div className="mono">Expected SHA-256: {manualCheck.expected}</div>
          )}
          {manualCheck && !manualCheck.expected && (
            <div>Expected hash is not a valid 64-character hex SHA-256.</div>
          )}
          {!manualCheck && project && projectMatches.length > 0 && (
            <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem" }}>
              {projectMatches.map((m, idx) => (
                <li key={`${m.hash}-${idx}`}>{m.label}</li>
              ))}
            </ul>
          )}
          {!manualCheck && project && projectMatches.length === 0 && (
            <div style={{ marginTop: "0.4rem" }}>
              No plan, treatment, or sample hash on project #{project.id.toString()} matched this file.
            </div>
          )}
        </div>
      )}
    </section>
  );
}
