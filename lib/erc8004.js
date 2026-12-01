// ERC-8004 (Trustless Agents) identity for Paydate: the registration file an agent's on-chain handle resolves to.
// The registry is the reference deployment on Ethereum Sepolia, the network Telegraph's devnode runs on.
// Once the agent is registered, evidence/erc8004-registration.json holds its agentId and the file lists it under registrations.
import { readFileSync, existsSync } from 'node:fs';

export const BASE = process.env.PAYDATE_BASE || 'https://paydate.vercel.app';
export const REGISTRY = { network: 'Ethereum Sepolia', chainId: 11155111, identity: '0x8004A818BFB912233c491871b3d84c89A494BD9e', reputation: '0x8004B663056A597Dffe9eCcC1965A193B7388713' };
export const AGENT_REGISTRY = `eip155:${REGISTRY.chainId}:${REGISTRY.identity}`;
export const AGENT_URI = `${BASE}/.well-known/agent-registration.json`;
export const TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';

/** What the repository recorded when the agent was registered. It is null before that. */
export function recorded(file = new URL('../evidence/erc8004-registration.json', import.meta.url)) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

/** The registration file. Every field of a registrations entry is required by the ERC, so the list is empty until an agentId exists. */
export function registrationFile(rec = recorded()) {
  return {
    type: TYPE,
    name: 'Paydate treasury intelligence',
    description: 'Read-only treasury intelligence for DAOs that pay contributors in USDC: pool depth, balances, transactions, supply, prices and gas on Solana and seven EVM chains, stablecoin health, staking choices, payment rail costs and endpoint health. Sixteen tools over MCP and OpenAPI. It drafts and never signs or sends. Optional second opinions are bought from independent Telegraph miners.',
    image: `${BASE}/favicon.svg`,
    services: [
      { name: 'web', endpoint: `${BASE}/` },
      { name: 'MCP', endpoint: `${BASE}/api/mcp`, version: '2025-06-18' },
      { name: 'OpenAPI', endpoint: `${BASE}/openapi.json`, version: '3.1.0' },
    ],
    x402Support: false,
    active: true,
    registrations: rec?.agentId != null ? [{ agentId: Number(rec.agentId), agentRegistry: AGENT_REGISTRY }] : [],
    supportedTrust: [],
  };
}
