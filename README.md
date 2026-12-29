# Withy

Five Stock Tokens in one basket token on Robinhood Chain, run from a terminal-style website, with a post-quantum lock for the basket.

**Website:** https://withyprotocol.xyz · **Docs:** https://withyprotocol.xyz/docs · **X:** https://x.com/withy_protocol

> **Status: live on Robinhood Chain (chain ID 4663).** The website uses real USDG and real Stock Tokens. The basket token is `0xB1D55aC6B2A59ab8390BDdB1Fa625f18e88cdd4b`, limited to 50 baskets. All addresses are in [docs/contracts.md](docs/contracts.md).

## What it does

- `weave` buys five Stock Tokens with USDG and mints one basket token: NVDA 30%, GOOGL 25%, MSFT 20%, AMZN 20%, IBM 5%, by value on the day of deployment.
- `redeem` burns basket tokens and sends the five Stock Tokens back.
- `tie` moves basket tokens into your own vault. Opening it with `untie` takes your wallet and an ML-DSA-65 key together.
- `recover` and `finish` replace a lost wallet or main key with an SLH-DSA recovery key, after a three-day wait.

The basket has no owner, upgrade, pause or fee. The supply limit was set at deployment: 50 baskets.

## Networks

| Network | Chain ID | Used for | Configuration |
| --- | --- | --- | --- |
| Robinhood Chain | **4663** | The live website, and the fork tests | [`tools/web/mainnet.mjs`](tools/web/mainnet.mjs), [`MainnetDeployment.sol`](contracts/src/MainnetDeployment.sol) |
| Robinhood Chain Testnet | 46630 | Trying changes with free test tokens | [`web/config.js`](web/config.js) |

`MainnetDeployment` refuses to deploy on any chain other than 4663, and `TestnetDeployment` refuses to deploy on 4663. Addresses are in [docs/contracts.md](docs/contracts.md).

## Layout

| Folder | Contents |
| --- | --- |
| `contracts/` | Solidity contracts and Foundry tests |
| `web/` | The website, as static files |
| `tools/web/` | Source of the website's wallet code, its tests, and the deployment tools |
| `tools/pq/` | Makes the post-quantum signatures used by the contract tests |
| `brand/` | Logo |

## Build and test

You need Git, Node.js and [Foundry](https://getfoundry.sh). On Windows, use Git Bash for these commands.

```bash
bash contracts/install-libs.sh       # libraries, at pinned commits
(cd contracts && forge build)
cd tools/web && npm ci
npm run build                        # writes web/withy.js and web/withy-worker.js
npm test                             # website code against a local chain
npm run test:mainnet                 # mainnet build against a fork of chain 4663
npm run serve                        # http://localhost:8000
```

All contract tests, in PowerShell: `contracts/test-all.ps1`. It runs the groups side by side and pins one fork block, because the public RPC limits requests.

## Risks

- Tested, not yet independently audited. This includes the post-quantum libraries.
- The issuer of the Stock Tokens can pause transfers, block addresses and remove tokens, including those in the basket. Withy cannot prevent that.
- Contracts cannot be changed after deployment, so neither can a bug in them.
- The lock protects the basket token in your vault. Robinhood Chain and the Stock Tokens have their own security.
- If both keys of a vault are lost, nobody can open it.
- There are no automatic alerts for a recovery. `watch` warns only while the site is open.
- Stock Tokens may not be sold to U.S. persons or in several other countries. Check the rules where you live.

## Security

Never post a private key, seed phrase, key file or passphrase in an issue. Withy will never ask for one. To report a vulnerability, message [@withy_protocol](https://x.com/withy_protocol) on X instead of opening a public issue.

## License

[MIT](LICENSE). Independent project, not affiliated with Robinhood.
