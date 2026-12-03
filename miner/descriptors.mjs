// The miner descriptors this repository publishes. Each template under web/miner/ carries __BASE_URL__ and is rendered for
// the deployed host into the file a registration points at. A registered file must never change: the node re-reads it
// and compares its SHA-256 with the hash on chain. A new version gets a new file name.
export const DESCRIPTORS = [
  {
    template: 'liquidity-solana.yaml', rendered: 'paydate-solana-pool-depth.yaml',
    note: 'Registered as 6207 (LIQUIDITY_DEPTH_VERIFY_GENERAL). Frozen: do not edit or re-render with a different host.',
  },
  {
    template: 'treasury-solana.yaml', rendered: 'paydate-solana-treasury.yaml',
    note: 'Same slug and id, seven intents. Register with updateMiner on 6207 so the live miner gains the new intents.',
  },
  {
    template: 'treasury-multichain.yaml', rendered: 'paydate-treasury-multichain.yaml',
    note: 'Same slug and id, ten intents on Solana and seven EVM chains. Register with updateMiner on 6207 so the live miner gains them.',
  },
  {
    template: 'treasury-multichain-v2.yaml', rendered: 'paydate-treasury-multichain-v2.yaml',
    note: 'Registration 6301, 2026-12-03: eighteen chains for gas and named blocks, DefiLlama protocol directory for TVL, exchange prices for large coins, CoinGecko and CoinPaprika for market data. Register with updateMiner on 6301. The v1 file stays as registered.',
  },
];
