import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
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
  const [hashing, setHashing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const seqRef = useRef(0);

  async function hashFile(file: File): Promise<void> {
    const seq = ++seqRef.current;
    setError("");
    setComputedHash(null);
    setHashing(true);
    setFileName(file.name);
    setFileSize(file.size);
    try {
      const buf = await file.arrayBuffer();
      const digest = await sha256Hex(buf);
      if (seq !== seqRef.current) return;
      setComputedHash(digest);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setComputedHash(null);
      setError(err instanceof Error ? err.message : "Could not hash file.");
    } finally {
      if (seq === seqRef.current) setHashing(false);
    }
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file) void hashFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void hashFile(file);
  }

  const trimmedExpected = expectedHash.trim();
  const manualCheck = computedHash && trimmedExpected ? verifyFileHash(computedHash, trimmedExpected) : null;
  const projectMatches: HashMatch[] = computedHash && project ? matchAgainstProject(computedHash, project) : [];

  let resultTone = "result-neutral";
  let resultHeading = "SHA-256 computed locally";
  if (manualCheck) {
    if (!manualCheck.expected) {
      resultTone = "result-caution";
      resultHeading = "Enter a valid 64-character SHA-256 fingerprint";
    } else if (manualCheck.status === "match") {
      resultTone = "result-good";
      resultHeading = "✓ Matches the supplied fingerprint";
    } else {
      resultTone = "result-danger";
      resultHeading = "× Does not match the supplied fingerprint";
    }
  } else if (computedHash && project) {
    if (projectMatches.length > 0) {
      resultTone = "result-good";
      resultHeading = "✓ Matches on-chain record";
    } else {
      resultTone = "result-neutral";
      resultHeading = "No matching file in this project";
    }
  }

  return (
    <section className="panel">
      <h2>Verify a local file in your browser</h2>
      <p className="subtitle" style={{ marginBottom: "1rem" }}>
        Your file stays on this device. The browser computes its SHA-256 fingerprint locally and checks whether it
        matches a recorded on-chain hash.
      </p>

      <div
        className={dragging ? "dropzone dropzone-active" : "dropzone"}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={handleDrop}
      >
        <p style={{ marginTop: 0 }}>Drop a jar photo or trial plan PDF here, or pick a file:</p>
        <input type="file" onChange={handleChange} aria-label="Choose a local file to hash with SHA-256" />
      </div>

      <details className="hash-details" open={!project} style={{ marginTop: "1rem" }}>
        <summary>Compare against a specific SHA-256 fingerprint (optional)</summary>
        <label style={{ marginTop: "0.65rem" }}>
          Expected SHA-256
          <input
            value={expectedHash}
            onChange={(e) => setExpectedHash(e.target.value)}
            placeholder="0x..."
            className="mono"
          />
        </label>
      </details>

      {error && (
        <div className="result-box result-danger" role="alert">
          {error}
        </div>
      )}

      {hashing && (
        <div className="result-box result-neutral" aria-live="polite">
          Computing SHA-256 for {fileName}...
        </div>
      )}

      {computedHash && !hashing && (
        <div className={`result-box ${resultTone}`} aria-live="polite">
          <strong>{resultHeading}</strong>
          <div className="num" style={{ marginTop: "0.35rem" }}>
            File: {fileName} ({fileSize} bytes)
          </div>
          <div className="mono">Computed SHA-256: {computedHash}</div>
          {manualCheck && manualCheck.expected && (
            <div className="mono">Supplied SHA-256: {manualCheck.expected}</div>
          )}
          {!manualCheck && project && projectMatches.length > 0 && (
            <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem" }}>
              {projectMatches.map((m, idx) => (
                <li key={`${m.hash}-${idx}`}>{m.label}</li>
              ))}
            </ul>
          )}
          {!manualCheck && project && projectMatches.length === 0 && (
            <p className="subtitle" style={{ marginTop: "0.4rem" }}>
              Not proof of tampering: this fingerprint was simply not found among the plan, lot, or sample hashes on
              project #{project.id.toString()}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
