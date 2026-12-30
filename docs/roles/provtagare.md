# Provtagare (Independent Sampler)

Records readings and hashed cup photos at each checkpoint before `lastDay`. Only this address can log samples.

## Needed

- `provtagare` browser wallet on Celo Sepolia (`chainId: 11142220`) with testnet CELO.
- Phone camera with location tags off.

## Reading Scale (Cup Trial 1)

Match each readable cup on a white background against the 5-cup dilution row under steady indoor light. If a cup falls between two bands, round **up** to the darker band.

| Match | `bps` |
|---|---:|
| `100%` stock blue | `10000` |
| `50%` | `5000` |
| `25%` | `2500` |
| `12.5%` | `1250` |
| `0%` plain water | `0` |
| Unreadable reference (Group B brown extract) | `99999` |

Track natural substrate browning against Group D (`D1–D3`) so brown tint in Group C is not misread as blue dye.

## Steps

1. Open [animaterra.se/ledger/](https://animaterra.se/ledger/) in your wallet browser → **Sign** → select the project.
2. For each cup (`0..2` = `C1–C3`, `3..5` = `A1–A3`, `6..8` = `B1–B3`, `9..11` = `D1–D3`), pick the band (or enter `99999` for `B1–B3`) and attach its photo.
3. Tap **Submit batch** (`recordSamples`) once for the whole checkpoint, then confirm the signed `/api/evidence` uploads.

Every point `0..11` needs at least one sample before `lastDay` (`2027-01-13 21:00 UTC`), or `close()` returns `Ofullstandig`.
