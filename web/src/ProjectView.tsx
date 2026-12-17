import { useEffect, useState } from "react";
import type { Hex } from "viem";
import {
  fetchAndVerifyEvidence,
  formatUtc,
  pointGroup,
  type ProjectRecord,
  type VerdictName,
} from "./ledger.ts";

interface VerifiedAsset {
  status: "checking" | "match" | "mismatch" | "missing" | "error";
  computedHash?: Hex;
  mime?: string;
  objectUrl?: string;
}

interface ProjectViewProps {
  project: ProjectRecord;
  apiUrl: string;
}

function verdictBadgeClass(verdict: VerdictName): string {
  if (verdict === "Uppfyllt") return "badge badge-ok";
  if (verdict === "EjUppfyllt" || verdict === "OgiltigKontroll") return "badge badge-bad";
  if (verdict === "Ofullstandig") return "badge badge-warn";
  return "badge badge-muted";
}

function EvidenceStatus({ hash, asset }: { hash: Hex; asset?: VerifiedAsset }) {
  if (!asset || asset.status === "checking") {
    return <span className="badge badge-muted">Checking...</span>;
  }
  if (asset.status === "match") {
    return (
      <div>
        <span className="badge badge-ok">Verified match</span>
        {asset.objectUrl && asset.mime?.startsWith("image/") && (
          <img className="thumb" src={asset.objectUrl} alt={`Evidence ${hash.slice(0, 10)}`} />
        )}
        {asset.objectUrl && asset.mime === "application/pdf" && (
          <div>
            <a href={asset.objectUrl} target="_blank" rel="noreferrer">
              Open verified PDF
            </a>
          </div>
        )}
      </div>
    );
  }
  if (asset.status === "mismatch") {
    return (
      <div>
        <span className="badge badge-bad">CHANGED ON SERVER</span>
        <div className="mono">File hash: {asset.computedHash}</div>
      </div>
    );
  }
  if (asset.status === "missing") {
    return <span className="badge badge-muted">No off-chain file (erased or not uploaded)</span>;
  }
  return <span className="badge badge-warn">Evidence API unreachable</span>;
}

export function ProjectView({ project, apiUrl }: ProjectViewProps) {
  const [assets, setAssets] = useState<Record<string, VerifiedAsset>>({});

  useEffect(() => {
    const hashes = new Set<Hex>();
    if (project.goal.locked) hashes.add(project.goal.planHash);
    if (project.treatment) hashes.add(project.treatment.lotHash);
    if (project.abortReasonHash) hashes.add(project.abortReasonHash);
    for (const sample of project.sampleHistory) hashes.add(sample.evidenceHash);

    let cancelled = false;
    const createdUrls: string[] = [];

    const initial: Record<string, VerifiedAsset> = {};
    for (const h of hashes) initial[h] = { status: "checking" };
    setAssets(initial);

    Promise.all(
      Array.from(hashes).map(async (hash) => {
        const res = await fetchAndVerifyEvidence(apiUrl, hash);
        let objectUrl: string | undefined;
        if (res.status === "match" && res.bytes && res.mime) {
          const copy = new Uint8Array(res.bytes.byteLength);
          copy.set(res.bytes);
          objectUrl = URL.createObjectURL(new Blob([copy], { type: res.mime }));
          createdUrls.push(objectUrl);
        }
        return [hash, { status: res.status, computedHash: res.computedHash, mime: res.mime, objectUrl }] as const;
      }),
    ).then((entries) => {
      if (cancelled) {
        for (const u of createdUrls) URL.revokeObjectURL(u);
        return;
      }
      setAssets(Object.fromEntries(entries));
    });

    return () => {
      cancelled = true;
      for (const u of createdUrls) URL.revokeObjectURL(u);
    };
  }, [project, apiUrl]);

  return (
    <>
      <section className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>
            #{project.id.toString()} {project.name}
          </h2>
          <span className={verdictBadgeClass(project.verdict)}>{project.verdict}</span>
        </div>
        <div className="grid" style={{ marginTop: "0.75rem" }}>
          <div>
            <strong>Huvudman</strong>
            <div className="mono">{project.huvudman}</div>
          </div>
          <div>
            <strong>Entreprenor</strong>
            <div className="mono">{project.entreprenor}</div>
          </div>
          <div>
            <strong>Provtagare</strong>
            <div className="mono">{project.provtagare}</div>
          </div>
        </div>
        {project.closedAt && (
          <p className="subtitle" style={{ marginTop: "0.75rem" }}>
            Closed {formatUtc(project.closedAt)} by <span className="mono">{project.closedBy}</span>
          </p>
        )}
        {project.abortReasonHash && (
          <div style={{ marginTop: "0.75rem" }}>
            <strong>Abort reason SHA-256</strong>
            <div className="mono">{project.abortReasonHash}</div>
            <EvidenceStatus hash={project.abortReasonHash} asset={assets[project.abortReasonHash]} />
          </div>
        )}
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>Locked goal</h3>
        {!project.goal.locked ? (
          <p className="subtitle">Goal not locked yet.</p>
        ) : (
          <div className="grid">
            <div>
              <strong>Max treated value</strong>
              <div>
                {project.goal.maxValue.toString()} {project.goal.unit}
              </div>
            </div>
            <div>
              <strong>Control floor (minControlValue)</strong>
              <div>
                {project.goal.minControlValue.toString()} {project.goal.unit}
              </div>
            </div>
            <div>
              <strong>Points</strong>
              <div>
                {project.goal.treatedPoints} treated / {project.goal.controlPoints} control /{" "}
                {project.goal.referencePoints} reference
              </div>
            </div>
            <div>
              <strong>Last day</strong>
              <div>{formatUtc(project.goal.lastDay)}</div>
            </div>
            <div>
              <strong>Trial plan SHA-256</strong>
              <div className="mono">{project.goal.planHash}</div>
              <EvidenceStatus hash={project.goal.planHash} asset={assets[project.goal.planHash]} />
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>Treatment</h3>
        {!project.treatment ? (
          <p className="subtitle">No fungal treatment recorded yet.</p>
        ) : (
          <div>
            <div>
              <strong>Recorded:</strong> {formatUtc(project.treatment.recordedAt)}
            </div>
            <div className="mono">Lot SHA-256: {project.treatment.lotHash}</div>
            <EvidenceStatus hash={project.treatment.lotHash} asset={assets[project.treatment.lotHash]} />
          </div>
        )}
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>Latest readings (used for verdict)</h3>
        {project.latestSamples.length === 0 ? (
          <p className="subtitle">No samples recorded yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Point</th>
                <th>Value</th>
                <th>Recorded</th>
                <th>On-chain SHA-256 & browser check</th>
              </tr>
            </thead>
            <tbody>
              {project.latestSamples.map((s) => (
                <tr key={s.point}>
                  <td>{pointGroup(s.point, project.goal)}</td>
                  <td>
                    {s.value.toString()} {project.goal.unit}
                  </td>
                  <td>{formatUtc(s.recordedAt)}</td>
                  <td>
                    <div className="mono">{s.evidenceHash}</div>
                    <EvidenceStatus hash={s.evidenceHash} asset={assets[s.evidenceHash]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>Full sample event log ({project.sampleHistory.length})</h3>
        {project.sampleHistory.length === 0 ? (
          <p className="subtitle">No sample events on chain.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Point</th>
                <th>Value</th>
                <th>Recorded</th>
                <th>Evidence SHA-256</th>
              </tr>
            </thead>
            <tbody>
              {project.sampleHistory.map((s, idx) => (
                <tr key={`${s.point}-${s.recordedAt}-${idx}`}>
                  <td>{pointGroup(s.point, project.goal)}</td>
                  <td>
                    {s.value.toString()} {project.goal.unit}
                  </td>
                  <td>{formatUtc(s.recordedAt)}</td>
                  <td className="mono">{s.evidenceHash}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card limits">
        <strong>Limits:</strong> This ledger proves which role address submitted each entry, when it was recorded,
        that the goal was locked before samples, that earlier readings stay in the event log, and that the verdict
        matches the locked rule. It cannot prove that a sampler measured honestly or that two addresses did not
        collude off chain.
      </section>
    </>
  );
}
