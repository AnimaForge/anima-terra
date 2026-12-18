import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { createPublicClient, getAddress, http, isAddress, type Address, type Hex, type WalletClient } from "viem";
import { pointGroup, sha256Hex, type ProjectRecord } from "./ledger.ts";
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

export function SignView({ rpcUrl, contractAddress, apiUrl, project, onRefresh }: SignViewProps) {
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  const [activeProvider, setActiveProvider] = useState<Eip1193Provider | null>(null);
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [walletClient, setWalletClient] = useState<WalletClient | null>(null);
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

  // Sampler (Claire) staged jars
  const [jars, setJars] = useState<StagedJar[]>([]);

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
    if (!project || !project.goal.locked) {
      setJars([]);
      return;
    }
    const total = project.goal.treatedPoints + project.goal.controlPoints + project.goal.referencePoints;
    setJars(Array.from({ length: total }, (_, point) => ({ point, valueText: "" })));
  }, [project?.id, project?.goal.locked, project?.goal.treatedPoints, project?.goal.controlPoints, project?.goal.referencePoints]);

  const role = detectRole(account, project);

  function requireContract(): Address {
    if (!isAddress(contractAddress.trim())) {
      throw new Error("Enter a valid contract address at the top first.");
    }
    return getAddress(contractAddress.trim());
  }

  async function handleConnect(wallet: DiscoveredWallet): Promise<void> {
    setError("");
    setStatus("");
    try {
      const connected = await connectInjectedWallet(wallet.provider);
      setActiveProvider(wallet.provider);
      setAccount(connected.account);
      setChainId(connected.chainId);
      setWalletClient(connected.walletClient);
      setStatus(`Connected ${wallet.name} on chain ${connected.chainId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect wallet.");
    }
  }

  function handleDisconnect(): void {
    setActiveProvider(null);
    setAccount(null);
    setChainId(null);
    setWalletClient(null);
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
    setStatus(label);
    try {
      const contract = requireContract();
      const publicClient = createPublicClient({ transport: http(rpcUrl.trim()) });
      const rpcChainId = await publicClient.getChainId();
      if (chainId !== null && chainId !== rpcChainId) {
        throw new Error(`Wallet is on chain ${chainId}, but RPC is chain ${rpcChainId}. Switch network first.`);
      }
      const txHash = await fn(walletClient, account, contract);
      setStatus(`Waiting for confirmation (${txHash.slice(0, 12)}...)`);
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setStatus(`Confirmed: ${txHash}`);
      onConfirmed?.();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transaction failed.");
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
    await runAction("Sending createProject...", (client, addr, contract) =>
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
    await runAction("Hashing and uploading trial plan...", async (client, addr, contract) => {
      const sha256 = await uploadFile(client, addr, project.id, planFile);
      setStatus("Signing lockGoal transaction...");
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
    });
  }

  async function handleRecordTreatment(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!project || !lotFile) {
      setError("Load a project and attach the fungal lot photo or PDF first.");
      return;
    }
    await runAction("Hashing and uploading lot record...", async (client, addr, contract) => {
      const sha256 = await uploadFile(client, addr, project.id, lotFile);
      setStatus("Signing recordTreatment transaction...");
      return client.writeContract({
        address: contract,
        abi: LEDGER_WRITE_ABI,
        functionName: "recordTreatment",
        args: [project.id, sha256],
        account: addr,
        chain: null,
      });
    });
  }

  async function handleJarPhoto(point: number, event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const hash = await sha256Hex(await file.arrayBuffer());
      setJars((prev) => prev.map((j) => (j.point === point ? { ...j, file, evidenceHash: hash } : j)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read photo.");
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

    await runAction("Uploading jar photos...", async (client, addr, contract) => {
      const stagedByPoint = new Map(jars.map((j) => [j.point, j]));
      for (let i = 0; i < payload.points.length; i++) {
        const jar = stagedByPoint.get(payload.points[i]);
        if (jar?.file && apiUrl.trim()) {
          setStatus(`Uploading photo ${i + 1} of ${payload.points.length}...`);
          await uploadFile(client, addr, project.id, jar.file);
        }
      }

      setStatus(`Signing on-chain batch (${payload.points.length} reading(s))...`);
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
    }, () => {
      setJars((prev) => prev.map((j) => ({ point: j.point, valueText: "" })));
    });
  }

  async function handleClose(): Promise<void> {
    if (!project) return;
    await runAction("Signing close() to compute verdict...", (client, addr, contract) =>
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
    await runAction("Uploading abort reason and signing...", async (client, addr, contract) => {
      const sha256 = await uploadFile(client, addr, project.id, abortFile);
      return client.writeContract({
        address: contract,
        abi: LEDGER_WRITE_ABI,
        functionName: "abortProject",
        args: [project.id, sha256],
        account: addr,
        chain: null,
      });
    });
  }

  const readyCount = jars.filter((j) => j.valueText.trim() !== "" && Boolean(j.evidenceHash)).length;

  return (
    <>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Connect wallet (EIP-6963)</h2>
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
              <span className="badge badge-ok">Role: {role}</span>{" "}
              <span className="badge badge-muted">Chain {chainId}</span>
              <div className="mono" style={{ marginTop: "0.3rem" }}>
                {account}
              </div>
            </div>
            <button type="button" className="secondary" onClick={handleDisconnect}>
              Disconnect
            </button>
          </div>
        )}
        {status && <div className="result-box result-match">{status}</div>}
        {error && <div className="result-box result-mismatch">{error}</div>}
      </section>

      {account && project && project.goal.locked && project.verdict === "Open" && role === "provtagare" && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Sampler readings (batch photo + value)</h3>
          <p className="subtitle" style={{ marginBottom: "0.9rem" }}>
            Snap each jar photo with your phone camera and tap the matching dilution band. Between two bands? Pick the
            higher (darker) band for the conservative round-up rule.
          </p>
          <div className="jar-list">
            {jars.map((jar) => (
              <div key={jar.point} className="jar-card">
                <strong>{pointGroup(jar.point, project.goal)}</strong>
                <div className="preset-row">
                  {DILUTION_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className={jar.valueText === preset.bps.toString() ? "preset active" : "preset secondary"}
                      onClick={() => handleJarValue(jar.point, preset.bps.toString())}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="jar-inputs">
                  <label>
                    Value ({project.goal.unit})
                    <input
                      inputMode="numeric"
                      value={jar.valueText}
                      onChange={(e) => handleJarValue(jar.point, e.target.value)}
                      placeholder="e.g. 2500"
                    />
                  </label>
                  <label>
                    Jar photo (camera or file)
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      capture="environment"
                      onChange={(e) => void handleJarPhoto(jar.point, e)}
                    />
                  </label>
                </div>
                {jar.evidenceHash && <div className="mono">SHA-256: {jar.evidenceHash}</div>}
              </div>
            ))}
          </div>
          <div style={{ marginTop: "1rem" }}>
            <button type="button" disabled={busy || readyCount === 0} onClick={() => void handleSubmitBatch()}>
              {busy ? "Working..." : `Upload photos & sign batch (${readyCount} ready)`}
            </button>
          </div>
        </section>
      )}

      {account && project && project.verdict === "Open" && role === "entreprenor" && !project.treatment && (
        <form className="card" onSubmit={handleRecordTreatment}>
          <h3 style={{ marginTop: 0 }}>Contractor: record fungal treatment</h3>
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
              Upload & recordTreatment
            </button>
          </div>
        </form>
      )}

      {account && project && project.verdict === "Open" && role === "huvudman" && !project.goal.locked && (
        <form className="card" onSubmit={handleLockGoal}>
          <h3 style={{ marginTop: 0 }}>Huvudman: lock measurable goal</h3>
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
              Upload plan & lockGoal
            </button>
          </div>
        </form>
      )}

      {account && project && project.verdict === "Open" && project.goal.locked && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Close trial (anyone after lastDay)</h3>
          <p className="subtitle" style={{ marginBottom: "0.75rem" }}>
            Once the closing timestamp has passed, any wallet can trigger the smart contract to compute the final
            verdict from the locked goal and latest readings.
          </p>
          <button type="button" disabled={busy} onClick={() => void handleClose()}>
            Trigger close()
          </button>
        </section>
      )}

      {account && project && project.verdict === "Open" && role === "huvudman" && (
        <form className="card" onSubmit={handleAbort}>
          <h3 style={{ marginTop: 0 }}>Huvudman: abort trial early</h3>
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
            <button type="submit" className="secondary" disabled={busy}>
              Upload reason & abortProject
            </button>
          </div>
        </form>
      )}

      {account && (
        <form className="card" onSubmit={handleCreateProject}>
          <h3 style={{ marginTop: 0 }}>Create new project (caller becomes huvudman)</h3>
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
