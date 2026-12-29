# Contracts and addresses

| Contract | Role |
| --- | --- |
| `WithyBasket` | The basket token. Holds the five stocks. `mint`, `redeem`, `redeemSkipping`, `claim`. |
| `WithyRouter` | Buys the stocks on Uniswap v3 with USDG and mints baskets in one transaction. Keeps no funds. |
| `KnotFactory`, `KnotVault` | One vault per tie. ML-DSA-65 main key together with the owner's wallet, SLH-DSA-SHA2-128s recovery key with a three-day wait. |
| `RecoveryVerifier` | Checks recovery signatures. |
| `MainnetDeployment`, `TestnetDeployment` | Deploy everything in one transaction. The testnet version adds stand-in tokens. |

## Withy on Robinhood Chain (chain ID 4663)

| | Address |
| --- | --- |
| Deployment | `0xA29bF356C39b99a1c3a1f12e412970c6EF5BE459` |
| Basket contract (not the $WITHY coin) | `0x3340044f1DC14ad8280beb19822d25806345bec3` |
| Router | `0x82662113E386D458c9a7982260C42B87887D399E` |
| Vault factory | `0x061937dD1827d8E96AD6da388E35F2a9d4136AdE` |
| Vault code | `0x3980F4bAcb98A47b512AE64cCbD79E9e68338bAB` |
| ML-DSA verifier | `0x157818a59447Bf5903A427a4b808808B3eDf7fD2` |
| SLH-DSA verifier | `0x3A7ED828A45D598fB4ECB36D4629033Cfc3605A9` |

The basket token is Withy Quantum Basket (WQB). Deployed on 29 December 2026, with a limit of 50 baskets. Built with Solidity 0.8.37, EVM cancun, optimizer at 200 runs and `via_ir`.

An earlier deployment from the same day, with the basket at `0xB1D55aC6B2A59ab8390BDdB1Fa625f18e88cdd4b`, is no longer used.

## Withy on Robinhood Chain Testnet (chain ID 46630)

| | Address |
| --- | --- |
| Deployment | `0x82a42da6cbc27a4c690eb642cc3dc3ded022439f` |
| Basket token | `0xF3Fff1e44C098A39fdA67cb7D05d93939237f98b` |
| Router | `0x8fa6901921C1514f31a4809987203AdF8312D8b9` |
| Vault factory | `0x6D74c898564Bd3DbFb7847c633a06B0d48D696a7` |
| Vault code | `0x3FdCA23eb540986b1C8a308D65AdB88D3eb92Be8` |
| ML-DSA verifier | `0x2d346F743330f117f22117e23502c17a7300f1F7` |
| SLH-DSA verifier | `0xcf4fff49D1c3eDfC5a191896a441f2B001BA9cCA` |

The stocks and USDG there are free stand-ins without value.

## External contracts on Robinhood Chain (chain ID 4663)

Withy uses these, or was tested against them:

| | Address |
| --- | --- |
| USDG | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` |
| Uniswap v3 factory | `0x1f7d7550b1b028f7571e69a784071f0205fd2efa` |
| QuoterV2 | `0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7` |
| SwapRouter02 | `0xcaf681a66d020601342297493863e78c959e5cb2` |
| Stock Token beacon | `0xe10b6f6b275de231345c20d14ab812db62151b00` |

| Stock | Token | Pool with USDG |
| --- | --- | --- |
| NVDA | `0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec` | `0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3` |
| GOOGL | `0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3` | `0x34D0dC122CF9A8Eb296fC5e0D3A233625D7d19b7` |
| MSFT | `0xe93237c50d904957cf27e7b1133b510c669c2e74` | `0xeb60bCD1D920ad6E102690CCFC6fB488899E1510` |
| AMZN | `0x12f190a9f9d7d37a250758b26824b97ce941bf54` | `0x8AC92DA74AB5F3b1d024Dc1943Ad7e15Dc4179Ef` |
| IBM | `0x980dcf6766fa79f5cf0c4aadb3ab477ff15a9619` | `0x8cD848ce18b829C5c769AFf27164078bB52e0E97` |

`tools/web/prepare-mainnet.mjs` checks these on chain again before a deployment.
