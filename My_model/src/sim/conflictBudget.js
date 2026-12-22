import { TxStatus } from "./status.js";

// A vote is new only once per validator. Coverage and support are distinct.
export function eligibleForSupport(sim, validator, tx, slot) {
  return tx.status === TxStatus.PENDING &&
    (!tx.conflictGroupId || sim.canValidatorSupportConflict(validator, tx, slot));
}

// Local snapshot taken immediately before a single VB. No future siblings or
// other validators' unpublished votes are used to detect contested inputs.
export function conflictBudget(sim, validator, slot) {
  const visible = new Map();
  const voted = new Map();
  const increment = (map, input) => map.set(input, (map.get(input) || 0) + 1);
  for (const id of validator.known.keys()) {
    const tx = sim.txs.get(id);
    if (!tx?.input || tx.epoch !== sim.epoch || tx.gref !== sim.genesis.id) continue;
    // Keep own past votes even after rejection or a later arrival of a sibling.
    if (tx.supportValidators.has(validator.id)) increment(voted, tx.input);
    if (tx.slot <= slot && tx.status !== TxStatus.REJECTED) increment(visible, tx.input);
  }

  const B = sim.config.conflictVotesPerVB ?? Infinity;
  const q = sim.config.versionsPerInput ?? Infinity;
  const isConflict = id => (visible.get(sim.txs.get(id)?.input) || 0) > 1;
  const newConflicts = [];
  const blocked = new Map();
  const eligible = new Map();

  function votesFor(cone) {
    return cone.filter(id => {
      if (!eligible.has(id)) {
        const tx = sim.txs.get(id);
        eligible.set(id, Boolean(tx?.input && !tx.supportValidators.has(validator.id) &&
          eligibleForSupport(sim, validator, tx, slot)));
      }
      return eligible.get(id);
    });
  }

  // Test a whole reference atomically. Shared ancestors already counted for
  // this VB cannot increase either budget a second time.
  function project(candidateId, votes, covered) {
    const delta = new Map();
    const conflicts = [];
    for (const id of votes) {
      if (covered.has(id)) continue;
      const input = sim.txs.get(id).input;
      increment(delta, input);
      if (isConflict(id)) conflicts.push(id);
    }
    const tooManyVotes = newConflicts.length + conflicts.length > B;
    const tooManyVersions = [...delta].some(([key, n]) => (voted.get(key) || 0) + n > q);
    if (tooManyVotes || tooManyVersions) {
      blocked.set(candidateId, { id: candidateId, B: tooManyVotes, q: tooManyVersions });
      return null;
    }
    return { delta, conflicts };
  }

  function accept({ delta, conflicts }) {
    for (const [input, added] of delta) voted.set(input, (voted.get(input) || 0) + added);
    newConflicts.push(...conflicts);
  }

  function summary(tips, covered) {
    const groups = new Map();
    const coveredConflictIds = [];
    for (const id of covered) {
      const tx = sim.txs.get(id);
      if (tx.status !== TxStatus.PENDING || !isConflict(id)) continue;
      increment(groups, tx.input);
      coveredConflictIds.push(id);
    }
    return {
      directConflictIds: tips.filter(isConflict),
      coveredConflictIds,
      coveredPairs: [...groups.values()].filter(n => n >= 2).length,
      coveredBeyondTwo: [...groups.values()].reduce((acc, n) => acc + Math.max(0, n - 2), 0),
      newConflictIds: newConflicts,
      blocked: [...blocked.values()],
    };
  }
  return { votesFor, project, accept, summary };
}
