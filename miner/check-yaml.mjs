// Free local checks for the miner descriptors, taken from the registration rules in the Telegraph docs, plus checks
// against the live intent schemas (miner/intents.snapshot.json, refreshed with --live):
//   every intent is canonical and active; every intent_mapping input is a param the endpoint declares and comes from a
//   request param the intent has; every output is a field of the intent's response format, in that field's unit;
//   every endpoint is a path this repository serves.
//   node miner/check-yaml.mjs [base_url] [--live]
import { readFileSync } from 'node:fs';
import { load as yamlLoad } from 'js-yaml';
import { DESCRIPTORS } from './descriptors.mjs';
import { byName } from '../web/js/catalog.js';

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('https://')) || 'https://paydate.example.app';
const NODE = process.env.TELEGRAPH_NODE || 'https://devnode.telegraphprotocol.com';

let schemas = JSON.parse(readFileSync(new URL('./intents.snapshot.json', import.meta.url), 'utf8')).intents;
if (args.includes('--live')) {
  const live = {};
  for (const id of Object.keys(schemas)) {
    const d = await (await fetch(`${NODE}/engine/v1/intents/${id}`)).json();
    live[id] = { class: d.class, lifecycle: d.lifecycle?.state, request: d.request, response: d.response };
  }
  schemas = live;
}

const ROOT = new Set(['version', 'kind', 'id', 'slug', 'protocol', 'name', 'description', 'base_url', 'auth', 'docs', 'limitations', 'errors', 'endpoints', 'semantics', 'intent_mapping', 'input_schema', 'output_schema', 'on_chain', 'rate_limit_per_sec', 'cache_ttl_sec', 'circuit_threshold', 'circuit_cooldown_seconds']);
const ENDPOINT = ['path', 'external_path', 'method', 'description', 'intents', 'params', 'param_map', 'body_template', 'timeout_ms', 'headers', 'response_path', 'endpoint_base_url', 'content_type', 'multipart_fields'];

/** Problems with one parsed descriptor. Pure, so the tests can run it. */
export function checkDescriptor(y, intentSchemas = schemas) {
  const problems = [];
  const notes = [];
  for (const k of Object.keys(y)) if (!ROOT.has(k)) problems.push(`unknown top-level key ${k}`);
  for (const k of ['version', 'kind', 'id', 'slug', 'name', 'base_url']) if (y[k] == null || y[k] === '') problems.push(`${k} is required`);
  if (!/^https:\/\//.test(y.base_url)) problems.push('base_url must start with https://');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(y.slug)) problems.push('slug must be kebab-case');
  if (!y.auth || !y.auth.type) problems.push('declare auth: {type: none}, as every accepted Solana depth miner does');
  const intents = y.semantics?.supported_intents || [];
  if (!intents.length) problems.push('no supported_intents');
  if (new Set(intents).size !== intents.length) problems.push('an intent is listed twice');
  for (const i of intents) {
    const s = intentSchemas[i];
    if (!s) problems.push(`${i} is not in the intent snapshot, so it cannot be checked`);
    else if (s.lifecycle && s.lifecycle !== 'active') problems.push(`${i} is ${s.lifecycle} on the node, not active`);
  }
  const paths = new Set();
  for (const e of y.endpoints || []) {
    paths.add(e.path);
    if (!e.description) problems.push(`endpoint ${e.path} has no description`);
    if (!e.intents?.length) problems.push(`endpoint ${e.path} declares no intents`);
    for (const i of e.intents || []) if (!intents.includes(i)) problems.push(`endpoint ${e.path} declares ${i} which is not in supported_intents`);
    for (const k of Object.keys(e)) if (!ENDPOINT.includes(k)) problems.push(`endpoint ${e.path} has key ${k} that is not allowed`);
    const served = /^\/api\/miner\/([a-z-]+)$/.exec(e.external_path || '');
    if (!served || !byName[served[1]]) problems.push(`endpoint ${e.path} points at ${e.external_path}, which this repository does not serve`);
    else if (byName[served[1]].path !== e.path || !e.intents?.includes(byName[served[1]].intent)) problems.push(`endpoint ${e.path} does not match the catalog entry for ${served[1]}`);
    for (const group of Object.values(e.params || {})) for (const kind of ['required', 'optional']) for (const p of group[kind] || []) {
      if (!p.name || !p.type || !p.intents) problems.push(`param ${p.name} needs name, type and intents`);
      // The live node's schema says accepted_fields must be an object. The docs show a list, and the node rejected it (registration 6206).
      if ('accepted_fields' in p) problems.push(`param ${p.name}: accepted_fields is rejected by the live node, remove it`);
    }
  }
  for (const k of Object.keys(y.semantics?.signal_mapping || {})) if (!['confidence_field', 'label_field', 'reason_field'].includes(k)) problems.push(`signal_mapping.${k} is not allowed`);
  for (const i of intents) if (!y.intent_mapping?.[i]) notes.push(`${i} has no intent_mapping, so the node reads answers with its parser model`);
  for (const [intent, m] of Object.entries(y.intent_mapping || {})) {
    if (!intents.includes(intent)) problems.push(`intent_mapping ${intent} is not a supported intent`);
    const ep = (y.endpoints || []).find((e) => e.path === m.endpoint);
    if (!ep) { problems.push(`intent_mapping ${intent} points at an undeclared endpoint`); continue; }
    const s = intentSchemas[intent];
    const declared = new Set(Object.values(ep.params || {}).flatMap((g) => [...(g.required || []), ...(g.optional || [])]).map((p) => p.name));
    const requestParams = new Set((s?.request?.params || []).map((p) => p.name));
    const requiredParams = (s?.request?.params || []).filter((p) => p.required).map((p) => p.name);
    for (const r of requiredParams) if (!Object.values(m.input || {}).some((v) => [].concat(v.from).includes(r))) problems.push(`intent_mapping ${intent} never reads the required request param ${r}`);
    for (const [param, v] of Object.entries(m.input || {})) {
      if (!declared.has(param)) problems.push(`intent_mapping ${intent} fills ${param}, which ${ep.path} does not declare`);
      for (const f of [].concat(v.from)) if (f !== 'const' && !f.startsWith('time') && s && !requestParams.has(f)) problems.push(`intent_mapping ${intent} reads ${f}, which is not a request param of the intent`);
      if (v.how) notes.push(`${intent}.${param} has a "how", so the node fills it with its request builder (mapping llm), not in code`);
    }
    const fields = Object.fromEntries((s?.response?.fields || []).map((f) => [f.name, f]));
    for (const [f, o] of Object.entries(m.output || {})) {
      if (!o.path && !o.formula) problems.push(`output ${f} reads no path`);
      if (s && !fields[f]) { problems.push(`intent_mapping ${intent} maps ${f}, which is not a field of the intent's response format`); continue; }
      const fu = fields[f]?.unit;
      if (o.unit && fu && o.unit !== fu && !Object.keys(fields[f].unit_aliases || {}).includes(o.unit)) problems.push(`output ${intent}.${f} unit ${o.unit} is not the field's unit (${fu}) or one of its aliases`);
    }
    const scored = (s?.response?.fields || []).filter((f) => f.scored).map((f) => f.name);
    for (const f of scored) if (!m.output?.[f]) problems.push(`intent_mapping ${intent} does not map the scored field ${f}`);
  }
  if (!y.name || !y.description) problems.push('name and description are required');
  return { problems, notes, intents, endpoints: (y.endpoints || []).length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let failed = false;
  for (const d of DESCRIPTORS) {
    const text = readFileSync(new URL(`../web/miner/${d.template}`, import.meta.url), 'utf8').replaceAll('__BASE_URL__', base);
    const y = yamlLoad(text);
    const r = checkDescriptor(y);
    if (r.problems.length) { failed = true; console.log(`FAIL ${d.template}\n- ${r.problems.join('\n- ')}`); }
    else console.log(`descriptor ok: ${d.template} (${y.slug}), ${r.intents.length} intent(s), ${r.endpoints} endpoint(s), base ${y.base_url}`);
    for (const n of r.notes) console.log(`  note: ${n}`);
  }
  process.exit(failed ? 1 : 0);
}
