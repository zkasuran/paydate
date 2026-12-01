// VALIDATOR_PERFORMANCE_VERIFY_GENERAL for Ethereum: one validator's effective balance (the scored field, in gwei), status and how
// well it attested in the last finalized epoch against what a perfect validator of the same stake would have earned.
import * as beacon from '../beacon.js';
import { fail, round } from './common.js';

export const intent = 'VALIDATOR_PERFORMANCE_VERIFY_GENERAL';

export async function answer(q, deps = { beacon }) {
  const raw = String(q.validator_index ?? q.index ?? q.validator ?? q.pubkey ?? '').trim();
  const byKey = /^0x[0-9a-fA-F]{96}$/.test(raw);
  if (!byKey && !/^\d{1,9}$/.test(raw)) throw fail('bad_input', 'Send a validator index (a whole number) or a 0x public key of 96 hex characters.');
  const chain = String(q.chain ?? '').trim().toLowerCase();
  if (chain && !['ethereum', 'eth', 'mainnet', 'ethereum-mainnet', '1'].includes(chain)) throw fail('unsupported_chain', 'This miner reads Ethereum validators only.', { supported_chains: ['ethereum'] });

  const v = await deps.beacon.validator(raw);
  const index = Number(v.index);
  const eff = Number(v.validator.effective_balance);
  const status = v.status;
  const epoch = (await deps.beacon.finalizedEpoch()) - 1;
  // Only an active validator has duties to grade. Pending, exited and withdrawn ones have no attestation reward.
  const active = status.startsWith('active');
  const rw = active ? await deps.beacon.attestationRewards(epoch, index).catch(() => null) : null;
  const ideal = rw ? rw.ideal.find((x) => Number(x.effective_balance) === eff) : null;
  const idealSum = ideal ? rw.sum(ideal) : null;
  const efficiency = rw && idealSum > 0 ? round((rw.actual / idealSum) * 100, 2) : null;
  const cred = deps.beacon.credentialType(v.validator.withdrawal_credentials);
  return {
    validator_index: index, pubkey: v.validator.pubkey, chain: 'ethereum',
    effective_balance: eff, balance_gwei: Number(v.balance), status, slashed: !!v.validator.slashed,
    activation_epoch: deps.beacon.epochOrNull(v.validator.activation_epoch), exit_epoch: deps.beacon.epochOrNull(v.validator.exit_epoch),
    withdrawal_credentials_type: cred,
    attestation_epoch: rw ? epoch : null, attestation_reward_gwei: rw ? rw.actual : null, ideal_reward_gwei: idealSum, attestation_efficiency_pct: efficiency,
    reward_parts_gwei: rw ? rw.parts : null,
    as_of: new Date().toISOString(), confidence: 0.97, source: 'Ethereum beacon API (validators at head, attestation rewards at the last finalized epoch)',
    explorer: `https://beaconcha.in/validator/${index}`,
    summary: `Validator ${index} is ${status.replaceAll('_', ' ')} with ${eff / 1e9} ETH effective balance${v.validator.slashed ? ' and has been slashed' : ''}.${efficiency != null ? ` In epoch ${epoch} it earned ${rw.actual} gwei of ${idealSum} possible (${efficiency}%).` : ''}`,
  };
}
