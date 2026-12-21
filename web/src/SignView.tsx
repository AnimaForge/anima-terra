import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createPublicClient, getAddress, http, isAddress, type Address, type Hex, type WalletClient } from "viem";
import { BAND_COLORS } from "./JarArt.tsx";
import { pointGroup, pointShortId, sha256Hex, type ProjectRecord } from "./ledger.ts";
import {
  buildBatchPayload,
  connectInjectedWallet,
  detectRole,
  DILUTION_PRESETS,
  discoverEip6963Wallets,
  LEDGER_WRITE_ABI,
  uploadEvidenceFile,
  type DiscoveredWallet,
  type Eip1193Provider,
  type StagedJar,
} from "./wallet.ts";

interface SignViewProps {
  rpcUrl: string;
  contractAddress: string;
  apiUrl: string;
  project: ProjectRecord | null;
  onRefresh: () => Promise<void>;
}

type JarState = "empty" | "checking" | "needs-photo" | "needs-band" | "invalid" | "ready";

function jarState(jar: StagedJar, hashing: boolean): JarState {
  if (hashing) return "checking";
  const text = jar.valueText.trim();
  const hasVal = text !== "";
  const hasHash = Boolean(jar.evidenceHash);
  if (!hasVal && !hasHash) return "empty";
  if (hasVal && !/^\d+$/.test(text)) return "invalid";
  if (!hasHash) return "needs-photo";
  if (!hasVal) return "needs-band";
  return "ready";
}

const JAR_STATE_LABELS: Record<JarState, string> = {
  empty: "Skipped",
  checking: "Checking",
  "needs-photo": "Needs photo",
  "needs-band": "Choose band",
  invalid: "Check number",
  ready: "✓ Ready",
};

export function SignView({ rpcUrl, contractAddress, apiUrl, project, onRefresh }: SignViewProps) {
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  const [activeProvider, setActiveProvider] = useState<Eip1193Provider | null>(null);
  const [walletName, setWalletName] = useState("");
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [walletClient, setWalletClient] = useState<WalletClient | null>(null);
  const [statusOk, setStatusOk] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Create project form
  const [newName, setNewName] = useState("");
  const [newEntreprenor, setNewEntreprenor] = useState("");
  const [newProvtagare, setNewProvtagare] = useState("");

  // Lock goal form
  const [maxValue, setMaxValue] = useState("2500");
  const [minControl, setMinControl] = useState("5000");
  const [unit, setUnit] = useState("bps");
  const [treatedPts, setTreatedPts] = useState("3");
  const [controlPts, setControlPts] = useState("3");
  const [refPts, setRefPts] = useState("6");
  const [lastDayIso, setLastDayIso] = useState("");
  const [planFile, setPlanFile] = useState<File | null>(null);

  // Treatment & abort files
  const [lotFile, setLotFile] = useState<File | null>(null);
  const [abortFile, setAbortFile] = useState<File | null>(null);

  // Sampler staged jars and photo previews
  const [jars, setJars] = useState<StagedJar[]>([]);
  const [previews, setPreviews] = useState<Record<number, string>>({});
  const [hashingPoints, setHashingPoints] = useState<Record<number, boolean>>({});
  const previewsRef = useRef<Record<number, string>>({});
  const nextPhotoSeqRef = useRef(0);
  const activePhotoSeqRef = useRef<Record<number, number>>({});

  function clearPreviews(resetState = true): void {
    activePhotoSeqRef.current = {};
    for (const url of Object.values(previewsRef.current)) URL.revokeObjectURL(url);
    previewsRef.current = {};
    if (resetState) setPreviews({});
  }

  useEffect(() => () => clearPreviews(false), []);

  useEffect(() => discoverEip6963Wallets(setWallets), []);

  useEffect(() => {
    if (!activeProvider?.on || !activeProvider.removeListener) return;
    const onAccounts = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      if (list.length === 0) {
        setAccount(null);
        setWalletClient(null);
        return;
      }
      void connectInjectedWallet(activeProvider).then((c) => {
        setAccount(c.account);
        setChainId(c.chainId);
        setWalletClient(c.walletClient);
      });
    };
    const onChain = (hexId: unknown) => {
      if (typeof hexId === "string") setChainId(Number.parseInt(hexId, 16));
    };
    activeProvider.on("accountsChanged", onAccounts);
    activeProvider.on("chainChanged", onChain);
    return () => {
      activeProvider.removeListener?.("accountsChanged", onAccounts);
      activeProvider.removeListener?.("chainChanged", onChain);
    };
  }, [activeProvider]);

  useEffect(() => {
    clearPreviews();
    setHashingPoints({});
    if (!project || !project.goal.locked) {
      setJars([]);
      return;
    }
    const total = project.goal.treatedPoints + project.goal.controlPoints + project.goal.referencePoints;
    setJars(Array.from({ length: total }, (_, point) => ({ point, valueText: "" })));
  }, [
    rpcUrl,
    contractAddress,
    project?.id,
    project?.goal.locked,
    project?.goal.treatedPoints,
    project?.goal.controlPoints,
    project?.goal.referencePoints,
  ]);

  const role = detectRole(account, project);

  function requireContract(): Address {
    if (!isAddress(contractAddress.trim())) {
      throw new Error("Enter a valid contract address in Change project first.");
    }
    return getAddress(contractAddress.trim());
  }

  async function handleConnect(wallet: DiscoveredWallet): Promise<void> {
    setError("");
    setStatus("");
    try {
      const connected = await connectInjectedWallet(wallet.provider);
      setActiveProvider(wallet.provider);
      setWalletName(wallet.name);
      setAccount(connected.account);
      setChainId(connected.chainId);
      setWalletClient(connected.walletClient);
      setStatusOk(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect wallet.");
    }
  }

  function handleDisconnect(): void {
    setActiveProvider(null);
    setWalletName("");
    setAccount(null);
    setChainId(null);
    setWalletClient(null);
    setStatusOk(false);
    setStatus("Wallet disconnected.");
    setError("");
  }

  async function runAction(
    label: string,
    fn: (client: WalletClient, addr: Address, contract: Address) => Promise<Hex>,
    onConfirmed?: () => void,
  ): Promise<void> {
    if (!walletClient || !account) {
      setError("Connect a browser wallet first.");
      return;
    }
    setBusy(true);
    setError("");
    setStatusOk(false);
    setStatus(label);
    try {
      const contract = requireContract();
      const publicClient = createPublicClient({ transport: http(rpcUrl.trim()) });
      const rpcChainId = await publicClient.getChainId();
      if (chainId !== null && chainId !== rpcChainId) {
        throw new Error(`Wallet is on chain ${chainId}, but RPC is chain ${rpcChainId}. Switch network first.`);
      }
      const txHash = await fn(walletClient, account, contract);
      setStatus(`Waiting for receipt (${txHash.slice(0, 12)}...)`);
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success") {
        throw new Error(`Transaction reverted on chain (${txHash.slice(0, 12)}...). Your inputs were kept.`);
      }
      setStatusOk(true);
      setStatus(`Recorded (${txHash.slice(0, 12)}...)`);
      onConfirmed?.();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transaction failed. Your inputs were kept.");
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateProject(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!isAddress(newEntreprenor.trim()) || !isAddress(newProvtagare.trim())) {
      setError("Enter valid Ethereum addresses for entreprenor and provtagare.");
      return;
    }
    await runAction("Confirm createProject in wallet...", (client, addr, contract) =>
      client.writeContract({
        address: contract,
        abi: LEDGER_WRITE_ABI,
        functionName: "createProject",
        args: [newName.trim(), getAddress(newEntreprenor.trim()), getAddress(newProvtagare.trim())],
        account: addr,
        chain: null,
      }),
    );
  }

  async function uploadFile(client: WalletClient, addr: Address, projectId: bigint, file: File): Promise<Hex> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { sha256 } = await uploadEvidenceFile({
      apiUrl,
      projectId,
      bytes,
      signMessage: (message) => client.signMessage({ account: addr, message }),
    });
    return sha256;
  }

  async function handleLockGoal(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!project || !planFile) {
      setError("Load a project and choose the written trial plan PDF/image first.");
      return;
    }
    const nums = [maxValue, minControl, treatedPts, controlPts, refPts];
    if (nums.some((n) => !/^\d+$/.test(n.trim()))) {
      setError("Thresholds and point counts must be non-negative whole numbers.");
      return;
    }
    const lastDaySec = Math.floor(new Date(lastDayIso).getTime() / 1000);
    if (!Number.isFinite(lastDaySec) || lastDaySec <= 0) {
      setError("Choose a valid closing date and time.");
      return;
    }
    await runAction(
      apiUrl.trim() ? "Approve trial plan upload in wallet..." : "Hashing plan (uploads off)...",
      async (client, addr, contract) => {
        const sha256 = await uploadFile(client, addr, project.id, planFile);
        setStatus("Confirm lockGoal in wallet...");
        return client.writeContract({
          address: contract,
          abi: LEDGER_WRITE_ABI,
          functionName: "lockGoal",
          args: [
            project.id,
            BigInt(maxValue.trim()),
            BigInt(minControl.trim()),
            unit.trim(),
            Number(treatedPts),
            Number(controlPts),
            Number(refPts),
            BigInt(lastDaySec),
            sha256,
          ],
          account: addr,
          chain: null,
        });
      },
    );
  }

  async function handleRecordTreatment(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!project || !lotFile) {
      setError("Load a project and attach the fungal lot photo or PDF first.");
      return;
    }
    await runAction(
      apiUrl.trim() ? "Approve lot photo upload in wallet..." : "Hashing lot record (uploads off)...",
      async (client, addr, contract) => {
        const sha256 = await uploadFile(client, addr, project.id, lotFile);
        setStatus("Confirm recordTreatment in wallet...");
        return client.writeContract({
          address: contract,
          abi: LEDGER_WRITE_ABI,
          functionName: "recordTreatment",
          args: [project.id, sha256],
          account: addr,
          chain: null,
        });
      },
    );
  }

  async function handleJarPhoto(point: number, event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const seq = ++nextPhotoSeqRef.current;
    activePhotoSeqRef.current[point] = seq;
    setError("");
    setHashingPoints((prev) => ({ ...prev, [point]: true }));
    try {
      const hash = await sha256Hex(await file.arrayBuffer());
      if (activePhotoSeqRef.current[point] !== seq) return;
      if (previewsRef.current[point]) URL.revokeObjectURL(previewsRef.current[point]);
      const nextPreviews = { ...previewsRef.current };
      if (file.type.startsWith("image/")) {
        nextPreviews[point] = URL.createObjectURL(file);
      } else {
        delete nextPreviews[point];
      }
      previewsRef.current = nextPreviews;
      setPreviews(nextPreviews);
      setJars((prev) => prev.map((j) => (j.point === point ? { ...j, file, evidenceHash: hash } : j)));
    } catch (err) {
      if (activePhotoSeqRef.current[point] !== seq) return;
      setError(err instanceof Error ? err.message : "Could not read photo.");
    } finally {
      if (activePhotoSeqRef.current[point] === seq) {
        setHashingPoints((prev) => ({ ...prev, [point]: false }));
      }
    }
  }

  function handleJarValue(point: number, valueText: string): void {
    setJars((prev) => prev.map((j) => (j.point === point ? { ...j, valueText } : j)));
  }

  async function handleSubmitBatch(): Promise<void> {
    if (!project) return;
    let payload;
    try {
      payload = buildBatchPayload(jars);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check jar inputs.");
      return;
    }

    const uploadsEnabled = Boolean(apiUrl.trim());
    await runAction(
      uploadsEnabled
        ? `Approve photo 1 of ${payload.points.length}...`
        : "No Evidence API URL. Confirm batch in wallet...",
      async (client, addr, contract) => {
        const stagedByPoint = new Map(jars.map((j) => [j.point, j]));
        if (uploadsEnabled) {
          for (let i = 0; i < payload.points.length; i++) {
            const jar = stagedByPoint.get(payload.points[i]);
            if (jar?.file) {
              setStatus(`Approve photo ${i + 1} of ${payload.points.length}...`);
              await uploadFile(client, addr, project.id, jar.file);
            }
          }
        }

        setStatus(`Confirm batch in wallet (${payload.points.length} reading${payload.points.length === 1 ? "" : "s"})...`);
        if (payload.points.length === 1) {
          return client.writeContract({
            address: contract,
            abi: LEDGER_WRITE_ABI,
            functionName: "recordSample",
            args: [project.id, payload.points[0], payload.values[0], payload.evidenceHashes[0]],
            account: addr,
            chain: null,
          });
        }
        return client.writeContract({
          address: contract,
          abi: LEDGER_WRITE_ABI,
          functionName: "recordSamples",
          args: [project.id, payload.points, payload.values, payload.evidenceHashes],
          account: addr,
          chain: null,
        });
      },
      () => {
        clearPreviews();
        setJars((prev) => prev.map((j) => ({ point: j.point, valueText: "" })));
      },
    );
  }

  async function handleClose(): Promise<void> {
    if (!project) return;
    await runAction("Confirm close() in wallet...", (client, addr, contract) =>
      client.writeContract({
        address: contract,
        abi: LEDGER_WRITE_ABI,
        functionName: "close",
        args: [project.id],
        account: addr,
        chain: null,
      }),
    );
  }

  async function handleAbort(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!project || !abortFile) {
      setError("Attach an abort reason note/PDF before calling abortProject.");
      return;
    }
    await runAction(
      apiUrl.trim() ? "Approve abort document upload in wallet..." : "Hashing abort document (uploads off)...",
      async (client, addr, contract) => {
        const sha256 = await uploadFile(client, addr, project.id, abortFile);
        setStatus("Confirm abortProject in wallet...");
        return client.writeContract({
          address: contract,
          abi: LEDGER_WRITE_ABI,
          functionName: "abortProject",
          args: [project.id, sha256],
          account: addr,
          chain: null,
        });
      },
    );
  }

  const jarStatuses = jars.map((jar) => ({ jar, state: jarState(jar, Boolean(hashingPoints[jar.point])) }));
  const readyCount = jarStatuses.filter((x) => x.state === "ready").length;
  const anyChecking = jarStatuses.some((x) => x.state === "checking");
  const hasIncomplete = jarStatuses.some(
    (x) => x.state === "needs-photo" || x.state === "needs-band" || x.state === "invalid",
  );
  const canSubmitBatch = !busy && !anyChecking && !hasIncomplete && readyCount > 0;
  const isBps = project ? project.goal.unit.trim().toLowerCase() === "bps" : true;
  const isSamplerView = Boolean(
    account && project?.goal.locked && project.verdict === "Open" && role === "provtagare",
  );

  return (
    <>
      {!isSamplerView && (
        <section className="panel">
          <div className="wallet-bar">
            <div>
              <h2>Role signing (EIP-6963)</h2>
              {project && (
                <p className="subtitle num">
                  Trial {project.id.toString().padStart(2, "0")} · {project.name}
                </p>
              )}
            </div>
            {!account ? (
              wallets.length === 0 ? (
                <p className="subtitle">
                  No browser wallet found. On a phone, open this page inside your wallet app's built-in browser.
                </p>
              ) : (
                <div className="wallet-list">
                  {wallets.map((w) => (
                    <button key={w.uuid} type="button" onClick={() => void handleConnect(w)}>
                      {w.icon && <img src={w.icon} alt="" className="wallet-icon" />}
                      Connect {w.name}
                    </button>
                  ))}
                </div>
              )
            ) : (
              <div className="wallet-connected">
                <div>
                  <span className="tag tag-good">Role: {role}</span>{" "}
                  <span className="tag tag-neutral num">Chain {chainId}</span>
                  <div className="mono" style={{ marginTop: "0.25rem" }}>
                    {account}
                  </div>
                </div>
                <button type="button" className="btn-secondary" onClick={handleDisconnect}>
                  Disconnect
                </button>
              </div>
            )}
          </div>
          {status && (
            <div className={`result-box ${statusOk ? "result-good" : "result-neutral"}`} aria-live="polite">
              {status}
            </div>
          )}
          {error && (
            <div className="result-box result-danger" role="alert">
              {error}
            </div>
          )}
        </section>
      )}

      {isSamplerView && project && (
        <section className="field-sheet">
          <header className="sheet-header">
            <div>
              <p className="sheet-eyebrow num">SAMPLER / TRIAL {project.id.toString().padStart(2, "0")}</p>
              <h2 className="sheet-title">Field sheet</h2>
              <div className="sheet-wallet-line">
                <span className="sheet-dot" aria-hidden="true" />
                <span className="num">
                  {walletName || "Wallet"} · Chain {chainId}
                </span>
                <button type="button" className="btn-link sheet-disconnect" onClick={handleDisconnect}>
                  Disconnect
                </button>
              </div>
            </div>
          </header>

          {!apiUrl.trim() && (
            <p className="tag tag-caution" style={{ marginBottom: "0.75rem" }}>
              No Evidence API URL set. Photos are hashed locally only.
            </p>
          )}

          <div className="jar-sheet-list">
            {jarStatuses.map(({ jar, state }) => {
              const shortId = pointShortId(jar.point, project.goal);
              const fullLabel = pointGroup(jar.point, project.goal);
              return (
                <article key={jar.point} className="sheet-jar">
                  <div className="sheet-jar-head">
                    <div className="sheet-jar-title">
                      <span className="jar-pill">{shortId}</span>
                      <strong>{fullLabel}</strong>
                    </div>
                    <span className={`sheet-state sheet-state-${state}`}>{JAR_STATE_LABELS[state]}</span>
                  </div>

                  <label className="camera-label">
                    {previews[jar.point] ? (
                      <>
                        <img className="camera-preview-img" src={previews[jar.point]} alt={`${fullLabel} preview`} />
                        <span className="camera-sub">{jar.file?.name} · Tap to replace</span>
                      </>
                    ) : (
                      <>
                        <span className="camera-cta">{jar.file ? jar.file.name : "Take or choose jar photo"}</span>
                        <span className="camera-sub">{jar.file ? "Tap to replace" : "JPEG, PNG, WebP or PDF"}</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      aria-label={`Photo for ${fullLabel}`}
                      onChange={(e) => void handleJarPhoto(jar.point, e)}
                    />
                  </label>

                  {isBps ? (
                    <div className="band-picker">
                      <span className="subtitle">Match the physical standard (between bands, pick darker).</span>
                      <div className="preset-row" role="group" aria-label={`Dilution band for ${fullLabel}`}>
                        {DILUTION_PRESETS.map((preset) => {
                          const selected = jar.valueText === preset.bps.toString();
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              aria-pressed={selected}
                              className="preset"
                              onClick={() => handleJarValue(jar.point, preset.bps.toString())}
                            >
                              <span
                                className="band-swatch"
                                style={{ background: BAND_COLORS[preset.bps.toString()] ?? "#7995C9" }}
                                aria-hidden="true"
                              />
                              <span className="preset-label num">{preset.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      <details className="hash-details">
                        <summary>Raw bps &amp; fingerprint</summary>
                        <div className="sheet-details-body">
                          <label>
                            Value ({project.goal.unit})
                            <input
                              inputMode="numeric"
                              value={jar.valueText}
                              onChange={(e) => handleJarValue(jar.point, e.target.value)}
                              placeholder="e.g. 2500"
                            />
                          </label>
                          {jar.evidenceHash && <div className="mono">SHA-256: {jar.evidenceHash}</div>}
                        </div>
                      </details>
                    </div>
                  ) : (
                    <div className="sheet-details-body">
                      <label>
                        Reading ({project.goal.unit})
                        <input
                          inputMode="numeric"
                          value={jar.valueText}
                          onChange={(e) => handleJarValue(jar.point, e.target.value)}
                          placeholder={`Whole number (${project.goal.unit})`}
                        />
                      </label>
                      {jar.evidenceHash && <div className="mono">SHA-256: {jar.evidenceHash}</div>}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          <div className="sticky-footer" role="region" aria-label="Batch submission" aria-live="polite">
            <div className="sticky-meta">
              <strong className="sticky-count num">
                {readyCount} of {jars.length}
              </strong>
              <span className="sticky-sub">
                {error ||
                  status ||
                  (anyChecking
                    ? "Checking photo..."
                    : hasIncomplete
                      ? "Finish incomplete jars first"
                      : canSubmitBatch
                        ? "Ready to sign on chain"
                        : "Add a photo and band")}
              </span>
            </div>

            <button
              type="button"
              className="btn-brass"
              disabled={!canSubmitBatch}
              onClick={() => void handleSubmitBatch()}
            >
              {busy ? "Working..." : `Sign ${readyCount} reading${readyCount === 1 ? "" : "s"}`}
            </button>
          </div>
        </section>
      )}

      {account && project && project.verdict === "Open" && role === "entreprenor" && !project.treatment && (
        <form className="panel" onSubmit={handleRecordTreatment}>
          <h3>Contractor: record fungal treatment</h3>
          <label>
            Fungal lot photo or PDF
            <input
              type="file"
              accept="image/*,application/pdf"
              capture="environment"
              onChange={(e) => setLotFile(e.target.files?.[0] ?? null)}
              required
            />
          </label>
          <div style={{ marginTop: "0.75rem" }}>
            <button type="submit" disabled={busy}>
              Upload &amp; recordTreatment
            </button>
          </div>
        </form>
      )}

      {account && project && project.verdict === "Open" && role === "huvudman" && !project.goal.locked && (
        <form className="panel" onSubmit={handleLockGoal}>
          <h3>Huvudman: lock measurable goal</h3>
          <div className="grid">
            <label>
              Max treated value
              <input value={maxValue} onChange={(e) => setMaxValue(e.target.value)} required />
            </label>
            <label>
              Control floor (minControlValue)
              <input value={minControl} onChange={(e) => setMinControl(e.target.value)} required />
            </label>
            <label>
              Unit
              <input value={unit} onChange={(e) => setUnit(e.target.value)} required />
            </label>
            <label>
              Treated points
              <input value={treatedPts} onChange={(e) => setTreatedPts(e.target.value)} required />
            </label>
            <label>
              Control points
              <input value={controlPts} onChange={(e) => setControlPts(e.target.value)} required />
            </label>
            <label>
              Reference points
              <input value={refPts} onChange={(e) => setRefPts(e.target.value)} required />
            </label>
            <label>
              Last day (local time)
              <input type="datetime-local" value={lastDayIso} onChange={(e) => setLastDayIso(e.target.value)} required />
            </label>
            <label>
              Written trial plan (PDF/image)
              <input
                type="file"
                accept="application/pdf,image/*"
                onChange={(e) => setPlanFile(e.target.files?.[0] ?? null)}
                required
              />
            </label>
          </div>
          <div style={{ marginTop: "0.75rem" }}>
            <button type="submit" disabled={busy}>
              Upload plan &amp; lockGoal
            </button>
          </div>
        </form>
      )}

      {account && project && project.verdict === "Open" && project.goal.locked && (
        <section className="panel">
          <h3>Close trial (anyone after lastDay)</h3>
          <p className="subtitle" style={{ marginBottom: "0.75rem" }}>
            After the closing date, any wallet can close the trial and compute the final verdict.
          </p>
          <button type="button" disabled={busy} onClick={() => void handleClose()}>
            Trigger close()
          </button>
        </section>
      )}

      {account && project && project.verdict === "Open" && role === "huvudman" && (
        <form className="panel" onSubmit={handleAbort}>
          <h3>Huvudman: abort trial early</h3>
          <label>
            Reason document (PDF/image)
            <input
              type="file"
              accept="application/pdf,image/*"
              onChange={(e) => setAbortFile(e.target.files?.[0] ?? null)}
              required
            />
          </label>
          <div style={{ marginTop: "0.75rem" }}>
            <button type="submit" className="btn-secondary" disabled={busy}>
              Upload reason &amp; abortProject
            </button>
          </div>
        </form>
      )}

      {account && (
        <form className="panel" onSubmit={handleCreateProject}>
          <h3>Create new project (caller becomes huvudman)</h3>
          <div className="grid">
            <label>
              Project name
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Jar pilot 1" required />
            </label>
            <label>
              Entreprenor address
              <input
                value={newEntreprenor}
                onChange={(e) => setNewEntreprenor(e.target.value)}
                placeholder="0x..."
                className="mono"
                required
              />
            </label>
            <label>
              Provtagare address
              <input
                value={newProvtagare}
                onChange={(e) => setNewProvtagare(e.target.value)}
                placeholder="0x..."
                className="mono"
                required
              />
            </label>
          </div>
          <div style={{ marginTop: "0.75rem" }}>
            <button type="submit" disabled={busy}>
              Create project
            </button>
          </div>
        </form>
      )}
    </>
  );
}
