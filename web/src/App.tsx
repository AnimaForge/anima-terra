import { useEffect, useState, type FormEvent } from "react";
import { getAddress, isAddress } from "viem";
import { OysterMark } from "./JarArt.tsx";
import { fetchProjectRecord, type ProjectRecord } from "./ledger.ts";
import { ProjectView } from "./ProjectView.tsx";
import { SignView } from "./SignView.tsx";
import { VerifyFileView } from "./VerifyFileView.tsx";

type Tab = "project" | "verify" | "sign";

interface LoadedTarget {
  rpcUrl: string;
  contractAddress: string;
  apiUrl: string;
}

const DEFAULT_RPC = import.meta.env.VITE_RPC_URL || "http://127.0.0.1:8545";
const DEFAULT_CONTRACT = import.meta.env.VITE_CONTRACT_ADDRESS || "";
const DEFAULT_API = import.meta.env.VITE_EVIDENCE_API_URL || "http://127.0.0.1:8787";
const DEPLOY_BLOCK = /^\d+$/.test(import.meta.env.VITE_DEPLOY_BLOCK || "")
  ? BigInt(import.meta.env.VITE_DEPLOY_BLOCK)
  : 0n;

function initialQueryParam(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return new URLSearchParams(window.location.search).get(name)?.trim() || fallback;
}

export function App() {
  const [tab, setTab] = useState<Tab>("project");
  const [rpcUrl, setRpcUrl] = useState(DEFAULT_RPC);
  const [contractAddress, setContractAddress] = useState(() => initialQueryParam("contract", DEFAULT_CONTRACT));
  const [projectId, setProjectId] = useState(() => initialQueryParam("project", "1"));
  const [apiUrl, setApiUrl] = useState(DEFAULT_API);

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [loadedTarget, setLoadedTarget] = useState<LoadedTarget | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showLoader, setShowLoader] = useState(() => !isAddress(initialQueryParam("contract", DEFAULT_CONTRACT)));

  async function loadProject(
    targetRpc: string,
    targetContract: string,
    targetId: string,
    targetApi: string,
  ): Promise<void> {
    setError("");

    const trimmedRpc = targetRpc.trim();
    const trimmedContract = targetContract.trim();
    const trimmedApi = targetApi.trim();
    if (!isAddress(trimmedContract)) {
      setError("Enter a valid contract address (0x...).");
      setShowLoader(true);
      return;
    }
    if (!/^[1-9][0-9]*$/.test(targetId.trim())) {
      setError("Project ID must be a positive integer.");
      setShowLoader(true);
      return;
    }

    setLoading(true);
    try {
      const checksummed = getAddress(trimmedContract);
      const isDefaultDeployment =
        trimmedRpc === DEFAULT_RPC &&
        isAddress(DEFAULT_CONTRACT) &&
        checksummed.toLowerCase() === DEFAULT_CONTRACT.toLowerCase();
      const record = await fetchProjectRecord(
        trimmedRpc,
        checksummed,
        BigInt(targetId.trim()),
        isDefaultDeployment ? DEPLOY_BLOCK : 0n,
      );
      setProject(record);
      setLoadedTarget({ rpcUrl: trimmedRpc, contractAddress: checksummed, apiUrl: trimmedApi });
      setShowLoader(false);
    } catch (err) {
      setProject(null);
      setLoadedTarget(null);
      setError(err instanceof Error ? err.message : "Failed to load project from chain.");
      setShowLoader(true);
    } finally {
      setLoading(false);
    }
  }

  async function refreshLoadedProject(): Promise<void> {
    if (loadedTarget && project) {
      await loadProject(loadedTarget.rpcUrl, loadedTarget.contractAddress, project.id.toString(), loadedTarget.apiUrl);
    } else {
      await loadProject(rpcUrl, contractAddress, projectId, apiUrl);
    }
  }

  useEffect(() => {
    if (isAddress(contractAddress.trim()) && /^[1-9][0-9]*$/.test(projectId.trim())) {
      void loadProject(rpcUrl, contractAddress, projectId, apiUrl);
    }
  }, []);

  async function handleLoad(event: FormEvent): Promise<void> {
    event.preventDefault();
    await loadProject(rpcUrl, contractAddress, projectId, apiUrl);
  }

  const loaderOpen = showLoader || !project || error !== "";
  const activeRpc = loadedTarget?.rpcUrl ?? rpcUrl;
  const activeContract = loadedTarget?.contractAddress ?? contractAddress;
  const activeApi = loadedTarget?.apiUrl ?? apiUrl;
  const targetKey =
    loadedTarget && project ? `${loadedTarget.rpcUrl}|${loadedTarget.contractAddress}|${project.id.toString()}` : "none";

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand-lockup">
          <OysterMark />
          <h1>Anima Terra</h1>
          <p className="brand-tag brand-tag-desktop">Public ledger · No wallet needed</p>
          <p className="brand-tag brand-tag-phone">Wallet-free ledger</p>
        </div>
        <div className="topbar-controls">
          <nav className="tabs" role="tablist" aria-label="Ledger views">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "project"}
              className="tab"
              onClick={() => setTab("project")}
            >
              Ledger
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "verify"}
              className="tab"
              onClick={() => setTab("verify")}
            >
              Verify file
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "sign"}
              className="tab"
              onClick={() => setTab("sign")}
            >
              Sign
            </button>
          </nav>
          <button
            type="button"
            className="btn-pill"
            aria-expanded={loaderOpen}
            onClick={() => setShowLoader((v) => !v)}
          >
            Change project
          </button>
        </div>
      </header>

      <div className="pilot-note" role="note">
        <span className="pilot-note-label">PILOT NOTE</span>
        <span>
          This trial uses harmless food dye as a stand-in. It tests the verification process and makes no claim about
          cleaning contaminated soil.
        </span>
      </div>

      {loaderOpen && (
        <form className="panel loader-panel" onSubmit={handleLoad}>
          <div className="grid">
            <label>
              Contract address
              <input
                value={contractAddress}
                onChange={(e) => setContractAddress(e.target.value)}
                placeholder="0x..."
                className="mono"
                required
              />
            </label>
            <label>
              Project ID
              <input inputMode="numeric" value={projectId} onChange={(e) => setProjectId(e.target.value)} required />
            </label>
            <label>
              RPC URL
              <input value={rpcUrl} onChange={(e) => setRpcUrl(e.target.value)} required />
            </label>
            <label>
              Evidence API URL
              <input value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} />
            </label>
          </div>
          <div className="loader-actions">
            <button type="submit" disabled={loading}>
              {loading ? "Loading..." : "Load project"}
            </button>
            {error && (
              <span className="status-inline status-danger" role="alert">
                {error}
              </span>
            )}
          </div>
        </form>
      )}

      <div hidden={tab !== "project"}>
        {project ? (
          <ProjectView key={targetKey} project={project} apiUrl={activeApi} />
        ) : (
          <section className="panel empty-state">
            <p className="subtitle">
              {loading
                ? "Reading project record from chain..."
                : "Enter a deployed contract address above and load a project to inspect its record."}
            </p>
          </section>
        )}
      </div>

      <div hidden={tab !== "verify"}>
        <VerifyFileView project={project} />
      </div>

      <div hidden={tab !== "sign"}>
        <SignView
          key={targetKey}
          rpcUrl={activeRpc}
          contractAddress={activeContract}
          apiUrl={activeApi}
          project={project}
          onRefresh={refreshLoadedProject}
        />
      </div>
    </main>
  );
}
