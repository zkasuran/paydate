import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registrationFile, recorded, AGENT_REGISTRY, AGENT_URI, REGISTRY, TYPE } from '../lib/erc8004.js';
import { TOOLS } from '../lib/tools.js';

test('the registration file has every field the ERC requires and describes where the tools live', () => {
  const f = registrationFile(null);
  assert.equal(f.type, TYPE);
  assert.match(f.type, /eip-8004#registration-v1$/);
  for (const k of ['name', 'description', 'image', 'services', 'x402Support', 'active', 'registrations', 'supportedTrust']) assert.ok(k in f, k);
  const by = Object.fromEntries(f.services.map((s) => [s.name, s]));
  assert.equal(by.MCP.endpoint, 'https://paydate.vercel.app/api/mcp');
  assert.equal(by.OpenAPI.endpoint, 'https://paydate.vercel.app/openapi.json');
  assert.equal(by.web.endpoint, 'https://paydate.vercel.app/');
  assert.equal(f.x402Support, false); // Paydate does not take x402 payments, so it does not say it does
  assert.deepEqual(f.registrations, []); // an entry needs an agentId. None exists before registration
  assert.equal(AGENT_URI, 'https://paydate.vercel.app/.well-known/agent-registration.json');
});

test('after registration the file lists the agent under the registry it was minted in', () => {
  const f = registrationFile({ agentId: '42' });
  assert.deepEqual(f.registrations, [{ agentId: 42, agentRegistry: AGENT_REGISTRY }]);
  assert.equal(AGENT_REGISTRY, `eip155:11155111:${REGISTRY.identity}`);
  assert.equal(REGISTRY.identity, '0x8004A818BFB912233c491871b3d84c89A494BD9e'); // the Sepolia Identity Registry in the ERC-8004 contracts repository
});

test('the published files are the ones the generator makes from the repository', () => {
  const published = JSON.parse(readFileSync(new URL('../web/agent-registration.json', import.meta.url), 'utf8'));
  assert.deepEqual(published, registrationFile(recorded()));
  const card = JSON.parse(readFileSync(new URL('../web/agent-card.json', import.meta.url), 'utf8'));
  assert.equal(card.skills.length, TOOLS.length);
  assert.equal(card.registrations.erc8004.status, recorded() ? 'registered' : 'not registered');
});
