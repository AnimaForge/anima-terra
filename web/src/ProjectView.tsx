import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { Hex } from "viem";
import intactSealUrl from "./assets/intact-seal.svg";
import oysterUrl from "./assets/oyster.svg";
import splitSealUrl from "./assets/split-seal.svg";
import { bandLiquidColor, JarSpecimen } from "./JarArt.tsx";
import {
  buildEvidenceItems,
  buildJarSlots,
  classifySampleHistory,
  explainVerdict,
  fetchAndVerifyEvidence,
  findPrimaryMismatch,
  formatReading,
  formatShortReading,
  formatUtc,
  pointGroup,
  pointShortId,
  shortHash,
  uniqueEvidenceHashes,
  type EvidenceItem,
  type JarSlot,
  type ProjectRecord,
} from "./ledger.ts";

interface VerifiedAsset {
  status: "checking" | "match" | "mismatch" | "missing" | "error";
  computedHash?: Hex;
  objectUrl?: string;
}

interface ProjectViewProps {
  project: ProjectRecord;
  apiUrl: string;
}

function outcomeText(slot: JarSlot): string {
  if (slot.outcome === "pass") return "✓ Pass";
  if (slot.outcome === "fail") return "× Fail";
  if (slot.outcome === "recorded") return "✓ Logged";
  return "Missing";
}

function EvidenceInlineStatus({ asset }: { asset?: VerifiedAsset }) {
  if (!asset || asset.status === "checking") {
    return <span className="status-inline subtitle">Checking…</span>;
  }
  if (asset.status === "match") {
    return (
      <span className="status-inline">
        ✓ Verified{" "}
        {asset.objectUrl && (
          <a href={asset.objectUrl} target="_blank" rel="noreferrer">
            Open file ↗
          </a>
        )}
      </span>
    );
  }
  if (asset.status === "mismatch") {
    return <span className="status-inline status-danger">× Changed on server</span>;
  }
  if (asset.status === "missing") {
    return <span className="status-inline subtitle">No file on server</span>;
  }
  return <span className="status-inline subtitle">Server unreachable</span>;
}

function PlateJarButton({
  slot,
  unit,
  selected,
  fileStatus,
  onSelect,
}: {
  slot: JarSlot;
  unit: string;
  selected: boolean;
  fileStatus?: VerifiedAsset["status"];
  onSelect: () => void;
}) {
  const reading = slot.sample ? formatShortReading(slot.sample.value, unit) : "missing";
  const fileNote =
    fileStatus === "mismatch"
      ? ", file changed on server"
      : fileStatus === "match"
        ? ", file verified"
        : "";

  return (
    <button
      type="button"
      className={`jar-cell ${selected ? "jar-selected" : ""} ${slot.outcome === "fail" ? "jar-fail" : ""}`}
      aria-pressed={selected}
      aria-label={`${slot.shortId}, ${reading}, ${outcomeText(slot)}${fileNote}`}
      disabled={!slot.sample}
      onClick={onSelect}
    >
      <span className="jar-frame">
        <JarSpecimen
          shortId={slot.shortId}
          liquidColor={bandLiquidColor(slot.sample ? slot.sample.value : null, unit)}
          missing={!slot.sample}
        />
      </span>
      <span className="jar-value num">{slot.sample ? formatShortReading(slot.sample.value, unit) : "-"}</span>
      <span className="jar-outcome">{outcomeText(slot)}</span>
    </button>
  );
}

export function ProjectView({ project, apiUrl }: ProjectViewProps) {
  const [assets, setAssets] = useState<Record<string, VerifiedAsset>>({});
  const [recheckSeq, setRecheckSeq] = useState(0);
  const [selectedKey, setSelectedKey] = useState("");
  const [copiedHash, setCopiedHash] = useState("");

  const evidenceRef = useRef<HTMLElement | null>(null);
  const jarsTopRef = useRef<HTMLDivElement | null>(null);

  const slots = buildJarSlots(project);
  const verdict = explainVerdict(project);
  const evidenceItems = useMemo(() => buildEvidenceItems(project), [project]);
  const classifiedHistory = classifySampleHistory(project);
  const uniqueHashes = useMemo(() => uniqueEvidenceHashes(evidenceItems), [evidenceItems]);

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];

    const checking: Record<string, VerifiedAsset> = {};
    for (const hash of uniqueHashes) checking[hash] = { status: "checking" };
    setAssets(checking);

    for (const hash of uniqueHashes) {
      void fetchAndVerifyEvidence(apiUrl, hash).then((res) => {
        if (cancelled) return;
        let objectUrl: string | undefined;
        if (res.status === "match" && res.bytes && res.mime) {
          objectUrl = URL.createObjectURL(new Blob([new Uint8Array(res.bytes)], { type: res.mime }));
          urls.push(objectUrl);
        }
        setAssets((prev) => ({
          ...prev,
          [hash]: { status: res.status, computedHash: res.computedHash, objectUrl },
        }));
      });
    }

    return () => {
      cancelled = true;
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [uniqueHashes, apiUrl, recheckSeq]);

  const mismatchItem = findPrimaryMismatch(evidenceItems, assets);
  const activeItem: EvidenceItem | null =
    evidenceItems.find((item) => item.key === selectedKey) ?? mismatchItem ?? evidenceItems[0] ?? null;
  const activeIndex = activeItem ? evidenceItems.findIndex((item) => item.key === activeItem.key) : -1;
  const activeAsset = activeItem ? assets[activeItem.hash] : undefined;
  const computedHash = activeAsset?.computedHash;

  const counts = { checking: 0, match: 0, mismatch: 0, missing: 0, error: 0 };
  for (const hash of uniqueHashes) {
    counts[assets[hash]?.status ?? "checking"] += 1;
  }

  const plateGroups = [
    {
      title: "Treated",
      rule: `each ≤ ${formatShortReading(project.goal.maxValue, project.goal.unit)}`,
      items: slots.filter((s) => s.group === "treated"),
    },
    {
      title: "Control",
      rule: `each ≥ ${formatShortReading(project.goal.minControlValue, project.goal.unit)}`,
      items: slots.filter((s) => s.group === "control"),
    },
  ];
  const refSlots = slots.filter((s) => s.group === "reference");
  const trialNum = project.id.toString().padStart(2, "0");

  function selectEvidenceAndScroll(key: string, alwaysScroll = false): void {
    setSelectedKey(key);
    if (alwaysScroll || (typeof window !== "undefined" && window.innerWidth <= 960)) {
      evidenceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function stepEvidence(delta: number): void {
    if (evidenceItems.length === 0 || activeIndex < 0) return;
    setSelectedKey(evidenceItems[(activeIndex + delta + evidenceItems.length) % evidenceItems.length].key);
  }

  async function copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedHash(text);
      window.setTimeout(() => setCopiedHash((prev) => (prev === text ? "" : prev)), 1800);
    } catch {
      // Clipboard may be unavailable on non-HTTPS local previews; full text remains selectable.
    }
  }

  const countParts: string[] = [];
  if (counts.mismatch > 0) countParts.push(`${counts.mismatch} changed`);
  if (counts.match > 0) countParts.push(`${counts.match}/${uniqueHashes.length} verified`);
  if (counts.checking > 0) countParts.push(`${counts.checking} checking`);
  if (counts.missing > 0) countParts.push(`${counts.missing} missing`);
  if (counts.error > 0) countParts.push(`${counts.error} unreachable`);
  const countText = uniqueHashes.length === 0 ? "No files on chain" : countParts.join(" · ");

  return (
    <>
      <section className="hero-grid">
        <div className="pine-plate" ref={jarsTopRef}>
          <img className="plate-oyster" src={oysterUrl} alt="" aria-hidden="true" />

          <div className="plate-head">
            <p className="plate-eyebrow num">
              PLATE {trialNum} · {project.name.toUpperCase()}
            </p>
            <div className="plate-verdict-row">
              <h2 className="verdict-title">{verdict.title}</h2>
              <span className="verdict-code">{project.verdict}</span>
            </div>
            <p className="verdict-detail">{verdict.detail}</p>
            <p className="verdict-time num">
              {project.closedAt
                ? `Closed ${formatUtc(project.closedAt)}`
                : project.goal.locked
                  ? `Closes after ${formatUtc(project.goal.lastDay)}`
                  : "Goal not locked yet"}
            </p>
            {counts.mismatch > 0 && (
              <a className="plate-mismatch-link" href="#server-evidence">
                {counts.mismatch} {counts.mismatch === 1 ? "file" : "files"} changed · Check evidence ↓
              </a>
            )}
          </div>

          {!project.goal.locked ? (
            <div className="plate-unlocked">
              <p>Huvudman has not locked the measurable goal yet. Jars appear here once lockGoal is recorded.</p>
            </div>
          ) : (
            <div className="plate-jars">
              {plateGroups.map((group, idx) => (
                <Fragment key={group.title}>
                  {idx > 0 && <div className="plate-divider" aria-hidden="true" />}
                  <div className="plate-group">
                    <div className="plate-group-head">
                      <h3>{group.title}</h3>
                      <span className="brass-rule-label num">{group.rule}</span>
                    </div>
                    <div className="brass-rule" aria-hidden="true" />
                    <div className="jar-grid">
                      {group.items.map((slot) => {
                        const key = `sample-${slot.point}`;
                        return (
                          <PlateJarButton
                            key={slot.point}
                            slot={slot}
                            unit={project.goal.unit}
                            selected={activeItem?.key === key}
                            fileStatus={slot.sample ? assets[slot.sample.evidenceHash]?.status : undefined}
                            onSelect={() => slot.sample && selectEvidenceAndScroll(key, false)}
                          />
                        );
                      })}
                    </div>
                  </div>
                </Fragment>
              ))}
            </div>
          )}

          <div className="plate-foot">
            <span>Dye bands are schematic. Compare with physical standards.</span>
            {refSlots.length > 0 && (
              <a className="plate-link num" href="#references-section">
                {refSlots.length} reference{refSlots.length === 1 ? "" : "s"} ↓
              </a>
            )}
          </div>
        </div>

        <aside id="server-evidence" className="evidence-slip" ref={evidenceRef} aria-label="Server evidence verification">
          <div className="slip-head">
            <span className="slip-kicker">SERVER EVIDENCE</span>
            <span className={`slip-count num ${counts.mismatch > 0 ? "slip-count-danger" : ""}`}>{countText}</span>
          </div>

          {evidenceItems.length > 0 && (
            <div className="slip-selector">
              <label className="sr-only" htmlFor="evidence-select">
                Select recorded file to inspect
              </label>
              <select
                id="evidence-select"
                className="slip-select"
                value={activeItem?.key ?? ""}
                onChange={(e) => setSelectedKey(e.target.value)}
              >
                {evidenceItems.map((item) => {
                  const st = assets[item.hash]?.status;
                  const mark = st === "mismatch" ? "× " : st === "match" ? "✓ " : "";
                  return (
                    <option key={item.key} value={item.key}>
                      {mark}
                      {item.label}
                    </option>
                  );
                })}
              </select>
              <div className="slip-nav">
                <button
                  type="button"
                  className="circle-btn"
                  aria-label="Previous recorded file"
                  onClick={() => stepEvidence(-1)}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="circle-btn"
                  aria-label="Next recorded file"
                  onClick={() => stepEvidence(1)}
                >
                  ›
                </button>
              </div>
            </div>
          )}

          {mismatchItem && activeItem?.key !== mismatchItem.key && (
            <div className="mismatch-jump" role="alert">
              <span>× Changed file on {mismatchItem.shortId}</span>
              <button type="button" className="btn-link" onClick={() => setSelectedKey(mismatchItem.key)}>
                Jump to {mismatchItem.shortId}
              </button>
            </div>
          )}

          <div className="seal-stage" role="status" aria-live="polite">
            {!activeItem ? (
              <p className="subtitle">Recorded plans, treatment lots, and jar photos will verify here.</p>
            ) : activeAsset?.status === "mismatch" ? (
              <div className="seal-block">
                <img className="seal-art" src={splitSealUrl} alt="" aria-hidden="true" />
                <p className="seal-kicker seal-kicker-danger">CHANGED ON SERVER</p>
                <p className="seal-headline">Same record. Different file.</p>
                <p className="seal-sub">
                  {activeItem.kind === "superseded"
                    ? "Earlier superseded reading file differs. Current verdict is unchanged."
                    : "The on-chain verdict is unchanged."}
                </p>
              </div>
            ) : activeAsset?.status === "match" ? (
              <div className="seal-block">
                <img className="seal-art" src={intactSealUrl} alt="" aria-hidden="true" />
                <p className="seal-kicker">VERIFIED MATCH</p>
                <p className="seal-headline">Same record. Same file.</p>
                <p className="seal-sub num">
                  {activeItem.detail}
                  {activeItem.kind === "superseded" ? " · Superseded" : ""}
                  {activeAsset.objectUrl && (
                    <>
                      {" / "}
                      <a href={activeAsset.objectUrl} target="_blank" rel="noreferrer">
                        View original ↗
                      </a>
                    </>
                  )}
                </p>
              </div>
            ) : activeAsset?.status === "checking" || !activeAsset ? (
              <div className="seal-block">
                <p className="seal-kicker">CHECKING SERVER FILE</p>
                <p className="seal-headline">Computing SHA-256…</p>
                <p className="seal-sub num">{activeItem.label}</p>
              </div>
            ) : activeAsset.status === "missing" ? (
              <div className="seal-block">
                <p className="seal-kicker">NO OFF-CHAIN FILE</p>
                <p className="seal-headline">Fingerprint on chain only.</p>
                <p className="seal-sub">File was erased or not uploaded to this Evidence API.</p>
              </div>
            ) : (
              <div className="seal-block">
                <p className="seal-kicker seal-kicker-caution">SERVER UNREACHABLE</p>
                <p className="seal-headline">Could not reach Evidence API.</p>
                <p className="seal-sub">On-chain fingerprint remains intact; use Verify file offline.</p>
              </div>
            )}
          </div>

          {activeItem && (
            <div className="slip-hashes">
              <dl className="hash-rows">
                <div>
                  <dt>On chain</dt>
                  <dd className="mono">{shortHash(activeItem.hash)}</dd>
                </div>
                <div>
                  <dt>In browser</dt>
                  <dd
                    className={`mono ${
                      activeAsset?.status === "mismatch"
                        ? "hash-danger"
                        : activeAsset?.status === "match"
                          ? "hash-match"
                          : ""
                    }`}
                  >
                    {activeAsset?.status === "checking" || !activeAsset
                      ? "Checking…"
                      : activeAsset.computedHash
                        ? shortHash(activeAsset.computedHash)
                        : activeAsset.status === "missing"
                          ? "Not served (404)"
                          : "Unavailable"}
                  </dd>
                </div>
              </dl>

              <details className="hash-details">
                <summary>Full SHA-256 fingerprints</summary>
                <div className="hash-full">
                  <div>
                    <strong>On chain:</strong> <span className="mono">{activeItem.hash}</span>{" "}
                    <button type="button" className="btn-link" onClick={() => void copyText(activeItem.hash)}>
                      {copiedHash === activeItem.hash ? "Copied" : "Copy"}
                    </button>
                  </div>
                  {computedHash && (
                    <div>
                      <strong>In browser:</strong> <span className="mono">{computedHash}</span>{" "}
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => void copyText(computedHash)}
                      >
                        {copiedHash === computedHash ? "Copied" : "Copy"}
                      </button>
                    </div>
                  )}
                </div>
              </details>
            </div>
          )}

          <div className="slip-actions">
            <button
              type="button"
              className="btn-recheck"
              disabled={uniqueHashes.length === 0 || counts.checking > 0}
              onClick={() => setRecheckSeq((n) => n + 1)}
            >
              {counts.checking > 0 ? "Checking server files…" : "Recheck server files"}
            </button>
            <button
              type="button"
              className="btn-link phone-back-link"
              onClick={() => jarsTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              ↑ Back to jars
            </button>
          </div>
        </aside>
      </section>

      {refSlots.length > 0 && (
        <section className="panel ref-panel" id="references-section">
          <div className="section-head">
            <div>
              <h3>Reference jars</h3>
              <p className="subtitle">All {refSlots.length} required on chain before closing; no pass/fail cutoff.</p>
            </div>
          </div>
          <div className="ref-grid">
            {refSlots.map((slot) => {
              const key = `sample-${slot.point}`;
              const st = slot.sample ? assets[slot.sample.evidenceHash]?.status : undefined;
              const isSelected = activeItem?.key === key;
              return (
                <button
                  key={slot.point}
                  type="button"
                  className={`ref-jar-card ${isSelected ? "ref-jar-selected" : ""}`}
                  aria-pressed={isSelected}
                  disabled={!slot.sample}
                  onClick={() => slot.sample && selectEvidenceAndScroll(key, true)}
                >
                  <JarSpecimen
                    shortId={slot.shortId}
                    liquidColor={bandLiquidColor(slot.sample ? slot.sample.value : null, project.goal.unit)}
                    missing={!slot.sample}
                  />
                  <span className="ref-value num">
                    {slot.sample ? formatShortReading(slot.sample.value, project.goal.unit) : "-"}
                  </span>
                  <span className="subtitle">{outcomeText(slot)}</span>
                  {st === "mismatch" && <span className="tag tag-danger">× Changed</span>}
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="panel" id="audit-details">
        <h3>Separated roles &amp; recorded custody</h3>
        <div className="roles-grid">
          <div className="role-col">
            <div className="role-title">
              <strong>Huvudman</strong>
              <span className="subtitle">sets goal</span>
            </div>
            <div className="mono">{project.huvudman}</div>
            <p className="subtitle">{project.goal.locked ? "Goal locked on chain." : "Goal not locked yet."}</p>
          </div>
          <div className="role-col">
            <div className="role-title">
              <strong>Entreprenor</strong>
              <span className="subtitle">records lot</span>
            </div>
            <div className="mono">{project.entreprenor}</div>
            <p className="subtitle">
              {project.treatment ? `Lot recorded ${formatUtc(project.treatment.recordedAt)}.` : "No treatment recorded yet."}
            </p>
          </div>
          <div className="role-col">
            <div className="role-title">
              <strong>Provtagare</strong>
              <span className="subtitle">records readings</span>
            </div>
            <div className="mono">{project.provtagare}</div>
            <p className="subtitle num">
              {project.sampleHistory.length > 0
                ? `${project.sampleHistory.length} sample event${project.sampleHistory.length === 1 ? "" : "s"} recorded.`
                : "No readings recorded yet."}
            </p>
          </div>
        </div>
        {project.closedBy && (
          <p className="subtitle" style={{ marginTop: "0.75rem" }}>
            Closed {formatUtc(project.closedAt ?? 0)} by <span className="mono">{project.closedBy}</span>
          </p>
        )}
      </section>

      <section className="panel">
        <h3>Sample event log ({project.sampleHistory.length})</h3>
        <p className="subtitle" style={{ marginBottom: "0.75rem" }}>
          Immutable on-chain history. Current readings decide the verdict; earlier superseded readings stay visible.
        </p>
        {project.sampleHistory.length === 0 ? (
          <p className="subtitle">No sample events on chain.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Point</th>
                  <th>Status</th>
                  <th>Value</th>
                  <th>Recorded</th>
                  <th>Evidence SHA-256 &amp; server check</th>
                </tr>
              </thead>
              <tbody>
                {classifiedHistory.map(({ sample: s, idx, isCurrent, revision, evidenceKey }) => (
                  <tr key={`${s.point}-${s.recordedAt}-${idx}`}>
                    <td>
                      <strong>{pointShortId(s.point, project.goal)}</strong> · {pointGroup(s.point, project.goal)}
                    </td>
                    <td>
                      <span className={isCurrent ? "tag tag-good" : "tag tag-caution"}>
                        {isCurrent ? "Current" : `Superseded #${revision}`}
                      </span>
                    </td>
                    <td className="num">{formatReading(s.value, project.goal.unit)}</td>
                    <td className="num">{formatUtc(s.recordedAt)}</td>
                    <td>
                      <div className="mono">{s.evidenceHash}</div>
                      <EvidenceInlineStatus asset={assets[s.evidenceHash]} />{" "}
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => selectEvidenceAndScroll(evidenceKey, true)}
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel limits">
        <strong>Limits:</strong> The ledger can show which role address submitted each entry, when it was recorded, that
        the goal was locked before samples, that earlier readings stay in the event log, and that a photograph changed.
        It cannot tell us whether the person holding the camera measured honestly or whether two addresses colluded off
        chain.
      </section>
    </>
  );
}
