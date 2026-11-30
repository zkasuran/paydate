// The Solana miners Paydate serves, one entry per Telegraph intent. Shared by the API router, the descriptor checks,
// the evaluator tools and the Provider and Evaluator pages, so a capability is described in exactly one place.
export const CAPABILITIES = [
  {
    name: 'liquidity', intent: 'LIQUIDITY_DEPTH_VERIFY_GENERAL', path: '/liquidity', title: 'Pool depth',
    blurb: 'Total liquidity of one Solana DEX pool, read from its two vaults and priced by Jupiter.',
    use: 'Caps each day\'s sale at 10% of the pools it goes through.',
    field: 'liquidity_usd', unit: 'USD', kind: 'usd',
    params: [{ name: 'pool', required: true, hint: 'Pool address or a pair like SOL/USDC' }, { name: 'chain', required: true, hint: 'solana' }],
    demos: [['Orca SOL/USDC', { pool: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE' }], ['Raydium AMM SOL/USDC', { pool: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2' }], ['BisonFi SOL/USDC', { pool: '8FnX3xo2yYw3EUE6w3nQA4GfXGS9wpK6oj3veJpbFzLo' }], ['A pair: JUP/SOL', { pool: 'JUP/SOL' }]],
  },
  {
    name: 'balance', intent: 'WALLET_BALANCE_CHECK_GENERAL', path: '/balance', title: 'Wallet balance',
    blurb: 'SOL or one SPL token held by a Solana address, summed over every token account it has for that mint.',
    use: 'Confirms the vault still holds what a day\'s sale needs before you draft it.',
    field: 'balance', unit: 'whole token units', kind: 'amount',
    params: [{ name: 'address', required: true, hint: 'Solana address' }, { name: 'chain', required: true, hint: 'solana' }, { name: 'token', required: false, hint: 'Symbol or mint, empty for SOL' }],
    demos: [['USDC in the Orca SOL/USDC pool', { address: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', token: 'USDC' }], ['SOL of a pool vault owner', { address: '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1' }], ['A token account', { address: '2WLWEuKDgkDUccTpbwYp1GToYktiSB1cXvreHUwiSUVP' }]],
  },
  {
    name: 'tx', intent: 'ONCHAIN_TX_LOOKUP_GENERAL', path: '/tx', title: 'Transaction lookup',
    blurb: 'Status, slot, fee payer, SOL moved and token balance changes of one Solana signature.',
    use: 'Confirms that a sale your multisig executed landed, and how much USDC it brought in.',
    field: 'status', unit: null, kind: 'tx',
    params: [{ name: 'tx_hash', required: true, hint: 'Transaction signature' }, { name: 'chain', required: true, hint: 'solana' }],
    demos: [['A confirmed transaction', { tx_hash: '3UUEHFqQTo34ptzUXXTkizEF5um9LWX4CEYCraFBtXqLqFxSzRAwH7VVkMn1XAoxhp9P8vHmRhdC1Jc8rsRb9o6J' }], ['A failed transaction', { tx_hash: '2fpHZKj7gH7bNfq9snL1McXwWZynV9r9PaeTrb97JYUFjgf8pe6kVJdRt7YcgHoBnCQM8VqEoeMbtPmy8FKVEvRP' }], ['A signature that never landed', { tx_hash: '5VfYmGC8bvGj6tFzqQ2WYn8v2s5fCq6dXu3Lw5L7xQyHk7gq9yZbB8nC4mJ2nV3pR7tS1uW6xY9zA2bC3dE4fG5h' }]],
  },
  {
    name: 'supply', intent: 'TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL', path: '/supply', title: 'Token supply',
    blurb: 'Total supply recorded on the mint, decimals applied, with its mint and freeze authorities.',
    use: 'Shows what share of a token the treasury holds, and whether supply can still grow.',
    field: 'total_supply', unit: 'whole tokens', kind: 'amount',
    params: [{ name: 'token', required: true, hint: 'Symbol or mint' }],
    demos: [['JUP', { token: 'JUP' }], ['BONK by mint', { token: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' }], ['JitoSOL', { token: 'JitoSOL' }]],
  },
  {
    name: 'market', intent: 'FINANCIAL_DATA_GENERAL', path: '/market', title: 'Market data',
    blurb: 'Market cap and 24-hour volume of a Solana token, with the organic share of that volume.',
    use: 'Sizes each day\'s sale against the volume the token really trades.',
    field: 'market_cap_usd', unit: 'USD', kind: 'usd',
    params: [{ name: 'asset', required: true, hint: 'Symbol or mint' }],
    demos: [['JUP', { asset: 'JUP' }], ['BONK', { asset: 'BONK' }], ['JTO', { asset: 'JTO' }]],
  },
  {
    name: 'token-liquidity', intent: 'TVL_LOOKUP_GENERAL', path: '/token-liquidity', title: 'Token liquidity and TVL',
    blurb: 'A token\'s own DEX liquidity across its Solana pools, deepest pools re-read from chain. Protocols by name through DefiLlama.',
    use: 'Tells you how much of a token the market can absorb, beyond the pools one route touches.',
    field: 'tvl_usd', unit: 'USD', kind: 'usd',
    params: [{ name: 'protocol', required: true, hint: 'Token, pool address or protocol' }],
    demos: [['JUP token liquidity', { protocol: 'JUP token' }], ['Kamino (protocol)', { protocol: 'kamino' }], ['A pool address', { protocol: 'C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg' }]],
  },
  {
    name: 'price', intent: 'CRYPTO_PRICE_USD', path: '/price', title: 'Token price',
    blurb: 'USD price from Solana markets: Jupiter, checked against DexScreener pools. Refuses when they disagree by over 5%.',
    use: 'Checks the price every plan and draft is built on.',
    field: 'price_usd', unit: 'US dollars', kind: 'usd',
    params: [{ name: 'symbol', required: true, hint: 'Symbol or mint' }],
    demos: [['SOL', { symbol: 'SOL' }], ['JitoSOL', { symbol: 'JitoSOL' }], ['BTC through WBTC', { symbol: 'BTC' }]],
  },
];

export const byName = Object.fromEntries(CAPABILITIES.map((c) => [c.name, c]));
export const byIntent = Object.fromEntries(CAPABILITIES.map((c) => [c.intent, c]));
