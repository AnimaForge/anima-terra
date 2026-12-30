# Anima Terra

On-chain verification record for fungal clean-up trials on Celo Sepolia (Degree Project BCU25D, Medieinstitutet).

- **Live app:** [animaterra.se/ledger/](https://animaterra.se/ledger/) (public view works without a wallet)
- **Contract (Celo Sepolia, `chainId: 11142220`):** `0xCaf044B3C2585675825506A85c45E8Ec05535A37` (block `44692047`, tag `v0.1.0-freeze`)
- **Verified source:** [Blockscout](https://celo-sepolia.blockscout.com/address/0xCaf044B3C2585675825506A85c45E8Ec05535A37#code) | [Sourcify](https://sourcify.dev/server/repo-ui/11142220/0xCaf044B3C2585675825506A85c45E8Ec05535A37)
- **Docs:** [Limits](./docs/LIMITS.md) | [Huvudman](./docs/roles/huvudman.md) | [Entreprenör](./docs/roles/entreprenor.md) | [Provtagare](./docs/roles/provtagare.md)

## Architecture

- **`contracts/AnimaTerraLedger.sol`** — 341 lines, zero external contract dependencies. Enforces three distinct role addresses (`huvudman`, `entreprenor`, `provtagare`), one-time goal lock, append-only sample logs, and deterministic five-state verdicts (`Open`, `Uppfyllt`, `EjUppfyllt`, `OgiltigKontroll`, `Ofullstandig`).
- **`api/evidence-server.ts`** — `node:http` + `node:sqlite` + `viem`. Stores PDFs and photos off chain (with signed `DELETE /api/evidence/:hash` for GDPR Art. 17) and holds no private keys.
- **`web/`** — React + Vite + direct `viem` + EIP-6963. Reads logs in bounded block chunks pinned to one head block and re-hashes every downloaded file locally in the browser with Web Crypto.

## Live Celo Sepolia Projects

- **Project #1 (Rehearsal):** Synthetic end-to-end run closed on 30 Dec 2026 as **`Uppfyllt`** (`close` tx `0x5b949b39561540fe0680f723dbff6e4bfc460ae2e55e252bba61783b992e854c`).
- **Project #2 (Cup Trial 1):** *Pleurotus ostreatus* (lot `162021161`) tested against culinary blue food dye (`Dr. Oetker Colour Blue`, `E 133`) as a harmless stand-in. Locked with Day 0 readings and photos on 30 Dec 2026 (`lockGoal` tx `0x9cfdea28a2a5808c65bce369960479dbfc8f509ca2eaa6403b1796034f505802`, closes `2027-01-13 21:00 UTC`).

## Run & Test

Node.js 22+ required. Copy `.env.example` to `.env` for live RPC/API settings (never commit `.env` or wallet files).

```bash
npm install
npm run compile
npm test                  # 55 tests (contract, API, signing, web verification)
npm run check:variants    # 12 broken contract mutations (all 12 must fail tests)
npx tsc --noEmit
npm run build:web         # static bundle in dist-web/ (supports VITE_BASE_PATH)
npm run api               # Evidence API server
```

Deploy to Celo Sepolia:

```bash
npx hardhat ignition deploy ignition/modules/AnimaTerraLedger.ts --network celoSepolia
```

## Offline Fallback

Terminal 1:

```bash
npx hardhat node
```

Terminal 2:

```bash
npx hardhat run scripts/seed-local.ts --network localhost
npm run dev:web
```

`viem` and fonts are bundled locally with no CDN calls, so the app runs offline.

## AI Disclosure & License

Built with AI assistance for drafting and review; every contract rule, test, and deployment decision is mine and kept small enough to audit line by line.

MIT ([LICENSE](./LICENSE)).
