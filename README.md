# Anima Terra

Field record for fungal remediation trials on Celo Sepolia (Degree Project BCU25D, Medieinstitutet).

## Setup

```bash
npm install
npm run compile
npm test
```

Copy `.env.example` to `.env` before deploying to Celo Sepolia. Never commit `.env` or private keys.

## Celo Sepolia

Frozen contract deployed 2026-12-22 on Celo Sepolia (`chainId: 11142220`):

- Address: `0xCaf044B3C2585675825506A85c45E8Ec05535A37`
- Deploy block: `44692047`
- Verified source: [Blockscout](https://celo-sepolia.blockscout.com/address/0xCaf044B3C2585675825506A85c45E8Ec05535A37), [Sourcify](https://sourcify.dev/server/repo-ui/11142220/0xCaf044B3C2585675825506A85c45E8Ec05535A37)

## Local fallback

Terminal 1 (leave running):

```bash
npx hardhat node
```

Terminal 2:

```bash
npx hardhat run scripts/seed-local.ts --network localhost
npm run dev:web
```

## License

MIT (see [LICENSE](./LICENSE)).
