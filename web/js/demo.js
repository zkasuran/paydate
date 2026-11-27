// A sample treasury for trying Paydate without a real vault. The balances are made up and the address is not a real
// account. Prices, sale quotes, pool depth and Telegraph answers are all read live, so the plan is a real plan for these balances.
export const DEMO_VAULT = 'GPzj722JiYwgiM5hEs8Wpr7dJLQT9YjY5udNsZvHEp6H';
export const DEMO_NEED = 300_000;
export const DEMO_USDC_USD = 20_000;
// Dollar targets. The token amounts are worked out from the live price so the sample always totals the same.
export const DEMO_HOLDINGS = [
  { symbol: 'SOL', mint: 'So11111111111111111111111111111111111111112', decimals: 9, usd: 150_000 },
  { symbol: 'JitoSOL', mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', decimals: 9, usd: 120_000 },
  { symbol: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6, usd: 380_000 },
  { symbol: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', decimals: 5, usd: 250_000 },
];
