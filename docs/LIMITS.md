# Limits

## What the chain proves

- **Goal locked first:** `maxValue`, `minControlValue`, point counts, `lastDay`, and `planHash` cannot change after `lockGoal`.
- **Distinct keys per role:** `huvudman`, `entreprenor`, and `provtagare` must be three different addresses.
- **Full history:** Re-sampling a point updates `latestSamples`, while every earlier `SampleRecorded` event stays in the log.
- **Deterministic verdict:** After `lastDay`, anyone can call `close(id)` and get the same on-chain verdict without trusting a server.
- **File integrity:** Changing one byte of a stored PDF or photo breaks its SHA-256 match against the chain in the browser.

## What it does not prove

- **Honest sampling:** If `provtagare` misreads a cup or photographs the wrong sample before hashing, the chain records that bad input.
- **Real-world independence:** Three different addresses do not stop people from coordinating off chain. Production trials still need accredited labs and legal oversight.
- **File availability:** The chain stores hashes, not bytes. If the Evidence API is down or a file is deleted under GDPR Art. 17, the hash verifies local copies but the server cannot serve the file.
- **Lab precision:** Cup Trial 1 uses five visual dilution bands (`10000`, `5000`, `2500`, `1250`, `0` bps) plus `99999` for unreadable cups (Group B's steamed substrate turned opaque brown-black at Day 0). Visual bands are coarser than measuring `E 133` on a spectrophotometer at `629 nm`.
- **Soil remediation:** Cup Trial 1 uses culinary food dye (`E 133`) in water as a harmless stand-in. Real contaminated-site clean-up follows Naturvårdsverket rules and accredited laboratory testing.
