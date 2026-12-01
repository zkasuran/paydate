import { h, $, clear, mountShell, boundary, copyButton } from './ui.js';
import { fill, problem } from './intel-ui.js';

mountShell('/agents');
const root = $('#root');
const origin = location.origin;

const code = (text, label = 'Copy') => h('div', { class: 'stack' }, h('div', { class: 'codebox scroll', tabindex: '0' }, h('pre', {}, text)), h('div', { class: 'row' }, copyButton(label, text, 'btn small-btn')));

const hostedConfig = JSON.stringify({ mcpServers: { paydate: { url: `${origin}/api/mcp` } } }, null, 2);
const localConfig = JSON.stringify({ mcpServers: { paydate: { command: 'node', args: ['/path/to/paydate/mcp/server.mjs'], env: { PAYDATE_ALLOW_BUY: '1', EVM_PRIVATE_KEY: '<your buyer key, stays on your machine>' } } } }, null, 2);
const curlRest = `curl "${origin}/api/miner/gas?chain=base"\ncurl "${origin}/api/intel/rails?amount=5000&recipients=20"`;
const curlMcp = `curl -s ${origin}/api/mcp -H 'content-type: application/json' \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"gas_price","arguments":{"chain":"base"}}}'`;

async function rpc(method, params) {
  const r = await fetch('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return r.json();
}

boundary(root, async () => {
  const toolBox = h('div', { class: 'toolgrid', 'aria-live': 'polite' }, h('p', { class: 'muted small' }, 'Loading tools…'));
  const sel = h('select', { class: 'field', 'aria-label': 'Tool' });
  const args = h('textarea', { class: 'field', rows: '4', spellcheck: 'false', 'aria-label': 'Arguments as JSON' }, '{}');
  const out = h('pre', { class: 'codebox scroll', 'aria-live': 'polite', tabindex: '0' }, 'Pick a tool and press Run.');
  const identity = h('div', { class: 'stack mt', 'aria-live': 'polite' }, h('p', { class: 'small muted' }, 'Loading the registration…'));
  let tools = [];
  const example = (t) => {
    const o = {};
    for (const [k, p] of Object.entries(t.inputSchema.properties)) if (t.inputSchema.required.includes(k)) o[k] = p.type === 'integer' || p.type === 'number' ? 1 : p.description.split(',')[0].replace(/^Symbol or mint.*/, 'JUP').slice(0, 30);
    return t.name === 'gas_price' ? { chain: 'base' } : t.name === 'stablecoin_watch' ? { asset: 'USDC' } : t.name === 'payment_rails' ? { amount: '5000', recipients: '20' } : t.name === 'rpc_health' ? { rpc: 'base' } : t.name === 'url_health' ? { url: 'https://example.com' } : t.name === 'ethereum_validator' ? { validator_index: '400000' } : t.name === 'token_price' ? { symbol: 'SOL' } : t.name === 'token_supply' ? { token: 'UNI' } : t.name === 'wallet_balance' ? { address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', chain: 'ethereum' } : o;
  };
  sel.addEventListener('change', () => { const t = tools.find((x) => x.name === sel.value); if (t) args.value = JSON.stringify(example(t), null, 2); });
  const run = async () => {
    let parsed;
    try { parsed = JSON.parse(args.value || '{}'); } catch { out.textContent = 'The arguments are not valid JSON.'; return; }
    out.textContent = 'Calling the tool…';
    try {
      const j = await rpc('tools/call', { name: sel.value, arguments: parsed });
      out.textContent = JSON.stringify(j.result?.structuredContent ?? j.error ?? j, null, 2);
    } catch { out.textContent = 'The server did not answer.'; }
  };

  clear(root).append(
    h('div', { class: 'dash-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'For agents'), h('h1', { class: 'h-app' }, 'Give your agent treasury eyes'))),
    h('p', { class: 'lede' }, 'Read-only tools for the questions a treasury agent asks before it sells, pays or stakes: pool depth, balances, transactions, supply, prices, gas, validators, stablecoin health, payment rails and endpoint health. Solana and seven EVM chains. No keys, no sign-in.'),
    h('div', { class: 'cols2' },
      h('div', { class: 'card' }, h('h3', {}, 'Connect any MCP client'), h('p', { class: 'small muted' }, 'Streamable HTTP. Works with clients that accept a server URL.'), h('div', { class: 'mt' }, code(hostedConfig, 'Copy config'))),
      h('div', { class: 'card' }, h('h3', {}, 'Or call it directly'), h('p', { class: 'small muted' }, 'Plain GET for each tool and JSON-RPC over POST.'), h('div', { class: 'mt stack' }, code(curlRest, 'Copy REST'), code(curlMcp, 'Copy MCP call')))),
    h('div', { class: 'card mt' }, h('h3', {}, 'Try a tool'),
      h('div', { class: 'inputs mt' }, h('label', {}, 'Tool', sel), h('label', {}, 'Arguments', args), h('button', { class: 'btn primary', type: 'button', onclick: run }, 'Run')), h('div', { class: 'mt' }, out)),
    h('h2', { class: 'mt' }, 'Sixteen tools'), h('div', { class: 'mt' }, toolBox),
    h('div', { class: 'cols2 mt' },
      h('div', { class: 'card' }, h('h3', {}, 'A local kit that can buy intelligence'),
        h('p', { class: 'small' }, 'The hosted server never spends anything. A local stdio server adds two tools: quote_intelligence reads what the Telegraph network asks for an answer. buy_intelligence buys one with your own key. Buying is off until you turn it on.'),
        h('table', { class: 'tbl' }, h('tbody', {}, [['Intents', 'Only the ten Paydate serves'], ['Price per answer', 'At most $0.05'], ['Budget per run', 'At most $0.25'], ['Price check', 'You pass the price you saw. It is refused if it changed'], ['Receipts', 'One line per attempt in a local file'], ['Verification', 'The answer is checked against the node\'s own record']].map(([k, v]) => h('tr', {}, h('td', {}, h('b', {}, k)), h('td', {}, v))))),
        h('div', { class: 'mt' }, code(localConfig, 'Copy local config')), h('p', { class: 'tiny muted mt' }, 'The key signs on your machine and is never sent. It spends Telegraph test USDC.')),
      h('div', { class: 'stack' },
        h('div', { class: 'card' }, h('h3', {}, 'Machine-readable'), h('div', { class: 'stack mt' }, h('a', { class: 'btn', href: '/openapi.json' }, 'OpenAPI 3.1 file'), h('a', { class: 'btn', href: '/agent-card.json' }, 'Agent card'), h('a', { class: 'btn', href: 'https://github.com/zkasuran/paydate/tree/main/mcp', rel: 'noopener' }, 'Local server source'))),
        h('div', { class: 'card' }, h('h3', {}, 'Identity'), identity))));

  try {
    const l = await rpc('tools/list');
    tools = l.result.tools;
    sel.append(...tools.map((t) => h('option', { value: t.name }, t.name)));
    args.value = JSON.stringify(example(tools.find((t) => t.name === 'gas_price') || tools[0]), null, 2);
    sel.value = tools.find((t) => t.name === 'gas_price') ? 'gas_price' : tools[0].name;
    fill(toolBox, ...tools.map((t) => h('div', { class: 'card' }, h('h3', {}, t.title), h('code', {}, t.name), h('p', { class: 'small muted mt' }, t.description.split('. ').slice(0, 2).join('. ').slice(0, 220)))));
  } catch { problem(toolBox, 'The tool list did not load. Reload to try again.'); }

  // The identity comes from the agent card, which is generated from the receipt in evidence/, so this page cannot disagree with the chain record.
  try {
    const card = await (await fetch('/agent-card.json')).json();
    const reg = card.registrations?.erc8004;
    if (reg?.status === 'registered') {
      fill(identity,
        h('p', { class: 'small' }, `Registered on chain as ERC-8004 agent ${reg.agentId}.`),
        h('p', { class: 'small muted' }, `${reg.network} Identity Registry ${reg.agentRegistry.split(':')[2]}. The token points at the registration file below. It lists the web app, the MCP server and the OpenAPI file.`),
        h('div', { class: 'stack' },
          h('a', { class: 'btn', href: reg.registrationFile, rel: 'noopener' }, 'Registration file'),
          h('a', { class: 'btn', href: `https://sepolia.etherscan.io/tx/${reg.transaction}`, rel: 'noopener' }, 'Registration transaction')),
        h('p', { class: 'tiny muted' }, 'A testnet registry with no reputation entries yet.'));
    } else {
      fill(identity, h('p', { class: 'small muted' }, 'The agent card is the document an ERC-8004 registration points at. It is not registered on chain yet.'));
    }
  } catch { fill(identity, h('p', { class: 'small muted' }, 'The registration did not load. Reload to try again.')); }
});
