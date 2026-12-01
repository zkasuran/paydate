// Ethereum consensus layer reads (beacon API). Public node, no key. beaconcha.in asks for a key, so it is not used.
import { getJson, HttpError } from './http.js';
import { fail } from './miners/common.js';

const base = () => (process.env.BEACON_API || 'https://ethereum-beacon-api.publicnode.com').replace(/\/$/, '');
const FAR = '18446744073709551615'; // the "never" epoch

const get = async (path, opts) => {
  try { return await getJson(`${base()}${path}`, { timeoutMs: 9000, retries: 1, ...opts }); }
  catch (e) {
    if (e instanceof HttpError && e.status === 404) throw fail('not_found', 'No validator with that index or key on Ethereum.');
    if (e instanceof HttpError && e.status === 400) throw fail('bad_input', 'Send a validator index (a whole number) or a 0x public key of 96 hex characters.');
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw fail('upstream_error', 'The beacon node wants a key for this request.');
    throw e;
  }
};

/** One validator record at the head state. id: index or 0x pubkey. */
export async function validator(id) {
  const r = await get(`/eth/v1/beacon/states/head/validators/${encodeURIComponent(id)}`);
  return r.data;
}

/** The latest finalized epoch. */
export async function finalizedEpoch() {
  const r = await get('/eth/v1/beacon/states/head/finality_checkpoints');
  return Number(r.data.finalized.epoch);
}

/** Attestation rewards of one validator for one epoch: {actual, ideal} in gwei, or null when it was not active then. */
export async function attestationRewards(epoch, index) {
  let r;
  try { r = await get(`/eth/v1/beacon/rewards/attestations/${epoch}`, { method: 'POST', body: [String(index)] }); }
  catch (e) { if (e.code === 'not_found' || e.code === 'bad_input') return null; throw e; }
  const mine = r.data.total_rewards.find((x) => String(x.validator_index) === String(index));
  if (!mine) return null;
  const sum = (o) => ['head', 'target', 'source', 'inactivity'].reduce((s, k) => s + Number(o[k] ?? 0), 0);
  return { epoch, parts: { head: Number(mine.head), target: Number(mine.target), source: Number(mine.source), inactivity: Number(mine.inactivity) }, actual: sum(mine), ideal: r.data.ideal_rewards, sum };
}

export const epochOrNull = (v) => (v == null || String(v) === FAR ? null : Number(v));
/** 0x00 BLS, 0x01 execution address, 0x02 compounding. Only 0x01 and 0x02 withdraw to an address. */
export const credentialType = (wc) => ({ '0x00': 'bls', '0x01': 'execution', '0x02': 'compounding' })[String(wc).slice(0, 4)] || 'unknown';
