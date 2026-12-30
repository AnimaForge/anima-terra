# Huvudman (Project Owner)

Defines the project, locks the rule before treatment starts, and can abort an open trial before `lastDay`.

## Needed

- EIP-6963 browser wallet on Celo Sepolia (`chainId: 11142220`) with testnet CELO for gas.
- Distinct addresses for `entreprenor` and `provtagare`.
- Final Trial Plan PDF.

## Steps

1. Open [animaterra.se/ledger/](https://animaterra.se/ledger/) → **Sign** → connect `huvudman`.
2. **Create project:** enter name, `entreprenor`, and `provtagare` → submit `createProject`.
3. **Lock goal (irreversible):** pick the Trial Plan PDF (hashed locally to `planHash`), enter `maxValue`, `minControlValue` (`> maxValue`), `unit`, point counts (`<= 50`), and UTC `lastDay` → submit `lockGoal`, then sign the `/api/evidence` upload.
4. **Abort early (optional):** only before `lastDay`, attach a reason file and call `abortProject(id, reasonHash)` to close as `Ofullstandig`.
5. **Close:** once `block.timestamp > lastDay`, anyone can call `close(id)` to compute the verdict.

Cannot call `recordTreatment` or `recordSample(s)`.
