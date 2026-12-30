# Entreprenör (Contractor)

Logs the fungal material lot once after the goal is locked.

## Needed

- Dedicated `entreprenor` browser wallet on Celo Sepolia (`chainId: 11142220`) with testnet CELO.
- Clean photo of the lot label with no shipping address, personal name, or GPS metadata (Cup Trial 1: lot `162021161`).

## Steps

1. Confirm `huvudman` has locked the goal and `lastDay` has not passed.
2. Open [animaterra.se/ledger/](https://animaterra.se/ledger/) → **Sign** → connect `entreprenor` and select the project.
3. Attach the lot photo (browser computes `lotHash` locally), submit `recordTreatment(id, lotHash)`, then sign the `/api/evidence` upload.

One call per project. Cannot edit the goal or submit samples.
