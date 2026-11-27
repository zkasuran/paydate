// Free local checks for the miner descriptor, taken from the registration rules in the Telegraph docs.
//   node miner/check-yaml.mjs [base_url]
import { readFileSync } from 'node:fs';
import { load as yamlLoad } from 'js-yaml';

const base = process.argv[2] || 'https://paydate.example.app';
const text = readFileSync(new URL('../web/miner/liquidity-solana.yaml', import.meta.url), 'utf8').replaceAll('__BASE_URL__', base);
const y = yamlLoad(text);
const problems = [];
const ROOT = new Set(['version', 'kind', 'id', 'slug', 'protocol', 'name', 'description', 'base_url', 'auth', 'docs', 'limitations', 'errors', 'endpoints', 'semantics', 'intent_mapping', 'input_schema', 'output_schema', 'on_chain', 'rate_limit_per_sec', 'cache_ttl_sec', 'circuit_threshold', 'circuit_cooldown_seconds']);
for (const k of Object.keys(y)) if (!ROOT.has(k)) problems.push(`unknown top-level key ${k}`);
if (!/^https:\/\//.test(y.base_url)) problems.push('base_url must start with https://');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(y.slug)) problems.push('slug must be kebab-case');
const intents = y.semantics?.supported_intents || [];
if (!intents.length) problems.push('no supported_intents');
for (const e of y.endpoints || []) {
  if (!e.description) problems.push(`endpoint ${e.path} has no description`);
  if (!e.intents?.length) problems.push(`endpoint ${e.path} declares no intents`);
  for (const i of e.intents || []) if (!intents.includes(i)) problems.push(`endpoint ${e.path} declares ${i} which is not in supported_intents`);
  for (const k of Object.keys(e)) if (!['path', 'external_path', 'method', 'description', 'intents', 'params', 'param_map', 'body_template', 'timeout_ms', 'headers', 'response_path'].includes(k)) problems.push(`endpoint ${e.path} has key ${k} that may not be allowed`);
  for (const group of Object.values(e.params || {})) for (const kind of ['required', 'optional']) for (const p of group[kind] || []) {
    if (!p.name || !p.type || !p.intents) problems.push(`param ${p.name} needs name, type and intents`);
    // The live node's schema says accepted_fields must be an object. The docs show a list, and the node rejected it (registration 6206).
    if ('accepted_fields' in p) problems.push(`param ${p.name}: accepted_fields is rejected by the live node, remove it`);
  }
}
for (const k of Object.keys(y.semantics?.signal_mapping || {})) if (!['confidence_field', 'label_field', 'reason_field'].includes(k)) problems.push(`signal_mapping.${k} is not allowed`);
for (const [intent, m] of Object.entries(y.intent_mapping || {})) {
  if (!intents.includes(intent)) problems.push(`intent_mapping ${intent} is not a supported intent`);
  if (!(y.endpoints || []).some((e) => e.path === m.endpoint)) problems.push(`intent_mapping ${intent} points at an undeclared endpoint`);
  for (const [f, o] of Object.entries(m.output || {})) if (!o.path && !o.formula) problems.push(`output ${f} reads no path`);
}
if (!y.name || !y.description) problems.push('name and description are required');
if (!y.auth || !y.auth.type) problems.push('declare auth: {type: none}, as every accepted Solana depth miner does');
console.log(problems.length ? `FAIL\n- ${problems.join('\n- ')}` : `descriptor ok: ${y.slug}, ${intents.join(', ')}, ${y.endpoints.length} endpoint(s), base ${y.base_url}`);
process.exit(problems.length ? 1 : 0);
