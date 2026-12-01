# Paydate for a local agent

An MCP server over stdio. Sixteen read tools (pool depth, balances, transactions, supply, prices, gas, validators, stablecoins, staking, payment rails and endpoint health) are forwarded to the hosted Paydate server. Two more exist only here because they need a key: `quote_intelligence` reads what the Telegraph network asks for an answer, and `buy_intelligence` buys one.

```json
{
  "mcpServers": {
    "paydate": { "command": "node", "args": ["/path/to/paydate/mcp/server.mjs"] }
  }
}
```

Buying is off by default. To turn it on, start the server with `PAYDATE_ALLOW_BUY=1` and `EVM_PRIVATE_KEY` set in its environment. The key is used to sign locally and is never sent anywhere. It spends Telegraph test USDC from your own escrow.

Spend controls, all enforced before anything is signed:

| Control | Value |
|---|---|
| Intents | Only the ten Paydate serves |
| Price per answer | At most $0.05 |
| Budget per run | At most $0.25 |
| Price check | `buy_intelligence` takes the price you saw and refuses if it changed |
| Receipts | One line per attempt in `paydate-receipts.jsonl` |
| Verification | A bought answer is checked against the node's record of it |

Run `node --test` at the repository root for the tests of this kit.
