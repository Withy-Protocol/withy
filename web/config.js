// Where the terminal finds the contracts. Set to null for the demo without a wallet.
// The addresses are written out because the site never asks a server for them. For a testnet
// deployment, get them with: node tools/web/addresses.mjs <deployment>
window.WITHY_CONFIG = {
  testnet: true,
  chainId: 46630,
  chainName: 'Robinhood Chain Testnet',
  rpc: 'https://rpc.testnet.chain.robinhood.com',
  explorer: 'https://explorer.testnet.chain.robinhood.com',
  deployment: '0x82a42da6cbc27a4c690eb642cc3dc3ded022439f',
  contracts: {
    basket: '0xF3Fff1e44C098A39fdA67cb7D05d93939237f98b',
    router: '0x8fa6901921C1514f31a4809987203AdF8312D8b9',
    knots: '0x6D74c898564Bd3DbFb7847c633a06B0d48D696a7',
    implementation: '0x3FdCA23eb540986b1C8a308D65AdB88D3eb92Be8',
    mldsa: '0x2d346F743330f117f22117e23502c17a7300f1F7',
    slhdsa: '0xcf4fff49D1c3eDfC5a191896a441f2B001BA9cCA',
    quoter: '0xdBC2b716c8deEd09261Cd87b74053f2249B16A95',
    usdg: '0x3c874D66A29aAAc509a6424C18f05EADAe68FA95',
    tokens: [
      '0x17C6148bd97b4D66cAAfA5F1bc72B7200fdFB28E',
      '0x85AD1bb28cf7d799b03b15A9Cf2ca5aF37698e32',
      '0x6AB8886b6d213DDaB40c21Fdb1f1C949C688E9Ec',
      '0x0256869c969f5e00f9b6F1151cb8F97B18b48d0D',
      '0xc772245248527C88bb6c814B6c377e798f3EfCeF'
    ]
  },
  note: 'Live on testnet. Try it with free test tokens.',
};
