import { useState, type FormEvent } from "react";
import { getAddress, isAddress } from "viem";
import { fetchProjectRecord, type ProjectRecord } from "./ledger.ts";
import { ProjectView } from "./ProjectView.tsx";
import { SignView } from "./SignView.tsx";
import { VerifyFileView } from "./VerifyFileView.tsx";

type Tab = "project" | "verify" | "sign";

const DEFAULT_RPC = import.meta.env.VITE_RPC_URL || "http://127.0.0.1:8545";
const DEFAULT_CONTRACT = import.meta.env.VITE_CONTRACT_ADDRESS || "";
const DEFAULT_API = import.meta.env.VITE_EVIDENCE_API_URL || "http://127.0.0.1:8787";
const DEPLOY_BLOCK = /^\d+$/.test(import.meta.env.VITE_DEPLOY_BLOCK || "")
  ? BigInt(import.meta.env.VITE_DEPLOY_BLOCK)
  : 0n;

export function App() {
  const [tab, setTab] = useState<Tab>("project");
  const [rpcUrl, setRpcUrl] = useState(DEFAULT_RPC);
  const [contractAddress, setContractAddress] = useState(DEFAULT_CONTRACT);
  const [projectId, setProjectId] = useState("1");
  const [apiUrl, setApiUrl] = useState(DEFAULT_API);

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadCurrentProject(): Promise<void> {
    setError("");

    const trimmedContract = contractAddress.trim();
    if (!isAddress(trimmedContract)) {
      setError("Enter a valid contract address (0x...).");
      return;
    }
    if (!/^[1-9][0-9]*$/.test(projectId.trim())) {
      setError("Project ID must be a positive integer.");
      return;
    }

    setLoading(true);
    try {
      const record = await fetchProjectRecord(
        rpcUrl.trim(),
        getAddress(trimmedContract),
        BigInt(projectId.trim()),
        DEPLOY_BLOCK,
      );
      setProject(record);
    } catch (err) {
      setProject(null);
      setError(err instanceof Error ? err.message : "Failed to load project from chain.");
    } finally {
      setLoading(false);
    }
  }

  async function handleLoad(event: FormEvent): Promise<void> {
    event.preventDefault();
    await loadCurrentProject();
  }

  return (
    <main className="shell">
      <header>
        <h1>Anima Terra</h1>
        <p className="subtitle">Public fungal trial ledger (read-only, no wallet required)</p>
      </header>

      <div className="notice">
        Pilot trials use ordinary food dye as a harmless stand-in for a pollutant. Dye fading tests the verification
        workflow only and makes no claim about cleaning contaminated soil.
      </div>

      <form className="card" onSubmit={handleLoad}>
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
            <input value={projectId} onChange={(e) => setProjectId(e.target.value)} required />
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
        <div style={{ marginTop: "0.85rem", display: "flex", gap: "0.75rem", alignItems: "center" }}>
          <button type="submit" disabled={loading}>
            {loading ? "Loading..." : "Load project"}
          </button>
          {error && <span className="badge badge-bad">{error}</span>}
        </div>
      </form>

      <nav className="tabs">
        <button
          type="button"
          className={tab === "project" ? "active" : "secondary"}
          onClick={() => setTab("project")}
        >
          Project record
        </button>
        <button
          type="button"
          className={tab === "verify" ? "active" : "secondary"}
          onClick={() => setTab("verify")}
        >
          Verify file (SHA-256)
        </button>
        <button
          type="button"
          className={tab === "sign" ? "active" : "secondary"}
          onClick={() => setTab("sign")}
        >
          Role sign (wallet)
        </button>
      </nav>

      {tab === "project" &&
        (project ? (
          <ProjectView project={project} apiUrl={apiUrl} />
        ) : (
          <section className="card">
            <p className="subtitle">Enter a deployed contract address and click Load project to inspect its record.</p>
          </section>
        ))}

      {tab === "verify" && <VerifyFileView project={project} />}

      {tab === "sign" && (
        <SignView
          rpcUrl={rpcUrl}
          contractAddress={contractAddress}
          apiUrl={apiUrl}
          project={project}
          onRefresh={loadCurrentProject}
        />
      )}
    </main>
  );
}
