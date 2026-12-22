import { TxStatus } from "./status.js";

// A retrospective breakdown. This information is never fed to the selector.
export function selectionReport(sim) {
  const inputs = new Map();
  const summary = {
    ordinaryPlanned: (sim.rotations * sim.config.slotsPerEpoch + sim.epochSlot) * sim.config.txPerSlot,
    ordinaryIssued: 0, ordinaryExecuted: 0, groups: 0, versions: 0,
    supported: 0, overThreshold: 0, dagAccepted: 0, executed: 0,
    lost: 0, rejected: 0, pending: 0, zero: 0, one: 0, several: 0,
    doubleExecuted: 0, blocks: sim.validationBlocks.length,
    directConflicts: 0, coveredConflicts: 0, coveredBeyondTwo: 0, blocksWithPair: 0,
    newConflictVotes: 0, blockedCandidates: 0, directLinks: 0,
  };
  for (const tx of sim.txs.values()) {
    if (sim.isOrdinaryTx(tx)) {
      summary.ordinaryIssued++;
      if (tx.status === TxStatus.ACCEPTED) summary.ordinaryExecuted++;
    }
    if (!tx.input) continue;
    const key = JSON.stringify([tx.epoch, tx.input]);
    if (!inputs.has(key)) inputs.set(key, []);
    inputs.get(key).push(tx);
  }
  const groups = [];
  for (const txs of inputs.values()) {
    if (txs.length < 2) continue;
    const versions = txs.map(tx => ({
      id: tx.id, slot: tx.localSlot, support: tx.support, votes: tx.supportValidators.size,
      overThreshold: tx.support >= sim.config.supportThreshold, status: tx.status,
    }));
    const overThreshold = versions.filter(t => t.overThreshold).length;
    const executed = versions.filter(t => t.status === TxStatus.ACCEPTED).length;
    const lost = versions.filter(t => t.status === TxStatus.CONFLICT_LOST).length;
    summary.groups++;
    summary.versions += versions.length;
    summary.supported += versions.filter(t => t.votes > 0).length;
    summary.overThreshold += overThreshold;
    summary[overThreshold === 0 ? "zero" : overThreshold === 1 ? "one" : "several"]++;
    summary.executed += executed;
    summary.lost += lost;
    summary.dagAccepted += executed + lost;
    summary.pending += versions.filter(t => t.status === TxStatus.PENDING).length;
    summary.rejected += versions.filter(t => t.status === TxStatus.REJECTED).length;
    if (executed > 1) summary.doubleExecuted++;
    groups.push({ epoch: txs[0].epoch, input: txs[0].input, versions, overThreshold, executed });
  }
  for (const vb of sim.validationBlocks) {
    summary.directLinks += vb.tips.length;
    const c = vb.selection?.conflicts;
    if (!c) continue;
    summary.directConflicts += c.directConflictIds.length;
    summary.coveredConflicts += c.coveredConflictIds.length;
    summary.blocksWithPair += Number(c.coveredPairs > 0);
    summary.coveredBeyondTwo += c.coveredBeyondTwo;
    summary.newConflictVotes += c.newConflictIds.length;
    summary.blockedCandidates += c.blocked.length;
  }
  return { summary, groups };
}

export function selectionSnapshot(sim) {
  return {
    format: "vb-selection-v1",
    config: sim.config, epoch: sim.epoch, slot: sim.slot,
    attack: {
      enabled: sim.autoEpochConflictAttack,
      mode: sim.autoEpochConflictMode,
      perSlot: sim.autoEpochConflictPerSlot,
      campaigns: sim.attackCampaigns,
    },
    ...selectionReport(sim),
    blocks: sim.validationBlocks.map(vb => ({
      id: vb.id, epoch: vb.epoch, slot: vb.localSlot, validatorId: vb.validatorId,
      stake: vb.stake, tips: vb.tips, covered: vb.covered,
      supported: vb.supported, selection: vb.selection,
    })),
  };
}
