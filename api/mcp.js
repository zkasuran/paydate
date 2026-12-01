// Hosted MCP server (Streamable HTTP, JSON responses): every Paydate miner and intelligence module as a read-only tool.
// Nothing here spends money or signs anything. Buying intelligence from Telegraph needs a key, so it lives only in the
// local stdio server (mcp/server.mjs), where the key stays on the caller's machine.
import { TOOLS, callTool } from '../lib/tools.js';
import { cached, clientIp, limited } from './_guard.js';

export const config = { maxDuration: 30 };

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const INFO = { name: 'paydate', title: 'Paydate treasury intelligence', version: '1.0.0' };
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

const listed = () => TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true } }));

/** Handle one JSON-RPC message. Returns the response object, or null for a notification. */
export async function handle(msg, guard = { cached }) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Invalid request.');
  const { id, method, params } = msg;
  const notification = id === undefined;
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return { jsonrpc: '2.0', id, result: { protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: INFO, instructions: 'Read-only treasury intelligence for Solana and seven EVM chains. Every answer carries the block or time it was read at.' } };
    }
    case 'ping': return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list': return { jsonrpc: '2.0', id, result: { tools: listed() } };
    case 'tools/call': {
      const name = params?.name;
      const key = `mcp|${name}|${JSON.stringify(params?.arguments ?? {})}`;
      const r = await guard.cached(key, 5_000, () => callTool(name, params?.arguments));
      if (!r.ok && r.status === 404) return rpcError(id, -32602, r.error.message);
      const body = r.ok ? r.result : r.error;
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body, isError: !r.ok } };
    }
    default:
      return notification ? null : rpcError(id, -32601, `Method not found: ${String(method).slice(0, 40)}`);
  }
}

export default async function handler(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type, accept, mcp-session-id, mcp-protocol-version');
  res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') { res.setHeader('allow', 'POST, OPTIONS'); return res.status(405).json(rpcError(null, -32000, 'POST JSON-RPC messages to this URL.')); }
  if (limited(clientIp(req), 120)) return res.status(429).json(rpcError(null, -32000, 'Slow down.'));
  const body = req.body && typeof req.body === 'object' ? req.body : null;
  if (!body) return res.status(400).json(rpcError(null, -32700, 'Send a JSON body.'));
  try {
    if (Array.isArray(body)) {
      if (body.length > 10) return res.status(400).json(rpcError(null, -32600, 'At most 10 messages in a batch.'));
      // Each message in a batch is a request for the rate limit, because each one can call a tool.
      for (let i = 1; i < body.length; i++) if (limited(clientIp(req), 120)) return res.status(429).json(rpcError(null, -32000, 'Slow down.'));
      const out = (await Promise.all(body.map((m) => handle(m, { cached })))).filter(Boolean);
      return out.length ? res.status(200).json(out) : res.status(202).end();
    }
    const out = await handle(body, { cached });
    return out ? res.status(200).json(out) : res.status(202).end();
  } catch {
    return res.status(500).json(rpcError(body?.id, -32603, 'Internal error.'));
  }
}
