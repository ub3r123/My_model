import test from "node:test";
import assert from "node:assert/strict";
import { readConfigFromForm } from "../src/sim/config.js";
import { conflictBudget } from "../src/sim/conflictBudget.js";
import { makeTransaction } from "../src/sim/ledger.js";
import { Simulator } from "../src/sim/simulator.js";
import { selectValidationTips, TIP_POLICIES } from "../src/sim/validatorSelection.js";
import { selectionSnapshot } from "../src/sim/selectionReport.js";
import { TxStatus } from "../src/sim/status.js";

function config(extra = {}) {
  const values = {
    nodeCount: 18, validatorCount: 5, txPerSlot: 4, attackNodeCount: 3,
    slotsPerEpoch: 6, finalityLag: 3, vbPerSlot: 2, ...extra,
  };
  return readConfigFromForm({ getElementById: id => ({ value: values[id] }) });
}

function example() {
  const sim = new Simulator(config({ vbTips: 2 }));
  const v = sim.validators[0];
  const add = (id, parents, receivedAt, support, input = id) => {
    const tx = { ...makeTransaction(sim, v.id, parents, { input }), id, support };
    sim.txs.set(id, tx);
    v.known.set(id, { receivedAt });
    return tx;
  };
  for (const id of "ABCDE") add(id, [], 0, 0);
  add("X", ["A", "B", "C"], 2, 0.1);
  add("Y", ["A", "B", "C"], 3, 0.6);
  add("Z", ["D", "E"], 1, 0.3);
  sim.canValidatorReference = (_, tx) => ["X", "Y", "Z"].includes(tx.id);
  sim.validatorOrdinaryCoverageWeight = () => 1;
  sim.localSupport = (_, tx) => tx.support;
  sim.tipScore = () => 0;
  sim.nodeTieBreak = (_, tx) => tx.id.charCodeAt(0);
  const select = mode => {
    sim.config.tipPolicy = mode;
    return selectValidationTips(sim, v, 0);
  };
  return { sim, v, add, select };
}

test("fields preserve zero, blank means unlimited, k does not change VB misses", () => {
  const old = config();
  assert.equal(old.tipPolicy, "current");
  assert.equal(old.vbTips, 8);
  assert.equal(old.conflictVotesPerVB, null);
  const cfg = config({ conflictVotesPerVB: "0", versionsPerInput: "", vbTips: 1, seed: 0 });
  assert.equal(cfg.conflictVotesPerVB, 0);
  assert.equal(cfg.versionsPerInput, null);
  assert.equal(cfg.seed, 0);
  assert.equal(cfg.validatorBlockMissChance, old.validatorBlockMissChance);
});

test("shared history: static ranks once, cover and full reconsider the second link", () => {
  const { select } = example();
  assert.deepEqual(select("age").tips, ["Z", "X"]);
  assert.deepEqual(select("weight").tips, ["Y", "Z"]);
  assert.deepEqual(select("static").tips, ["X", "Y"]);
  assert.deepEqual(select("static").debug.selectedEvaluations.map(t => t.newOrdinaryCoverage), [4, 1]);
  for (const mode of ["cover", "full", "current"]) {
    assert.deepEqual(select(mode).tips, ["X", "Z"]);
  }
});

test("uniform is reproducible and never consumes the simulator RNG", () => {
  const { sim, select } = example();
  sim.random = () => assert.fail("consumed network stream");
  const a = select("uniform").tips;
  assert.equal(new Set(a).size, 2);
  assert.deepEqual(select("uniform").tips, a);
});

test("only current has a minimum score", () => {
  const { sim, select } = example();
  sim.tipScore = () => -1000;
  assert.equal(select("current").debug.stopReason, "threshold");
  assert.deepEqual(select("current").tips, []);
  assert.equal(select("full").tips.length, 2);
});

test("two alternatives through one tip are atomic, and other candidates remain usable", () => {
  const { sim, select } = example();
  for (const id of ["A","B"]) sim.txs.get(id).input = "same";
  sim.config.conflictVotesPerVB = 1;
  const r = select("cover");
  assert.deepEqual(r.tips, ["Z"]);
  assert.equal(r.debug.stopReason, "budget");
  assert.deepEqual(r.debug.conflicts.blocked.map(t => t.id), ["X", "Y"]);
  sim.config.conflictVotesPerVB = 2;
  const s = select("static");
  assert.deepEqual(s.tips, ["X", "Y"]);
  assert.deepEqual(s.debug.conflicts.newConflictIds, ["A", "B"]);
  assert.equal(s.debug.conflicts.directConflictIds.length, 0);
  assert.equal(s.debug.conflicts.coveredPairs, 1);
  sim.config.versionsPerInput = 1;
  assert.deepEqual(select("cover").tips, ["Z"]);
});

test("a fresh B does not reset q, even for an initially unknown alternative", () => {
  const { sim, v, add } = example();
  Object.assign(sim.config, { conflictVotesPerVB: 0, versionsPerInput: 1 });
  const a = add("first", [], 0, 0, "fund");
  const b = add("second", [], 0, 0, "fund");
  b.slot = 1;
  const early = conflictBudget(sim, v, 0);
  assert.deepEqual(early.project("first", early.votesFor([a.id]), new Set()).conflicts, []);
  a.supportValidators.add(v.id);
  a.status = TxStatus.REJECTED;
  sim.config.conflictVotesPerVB = 8;
  const later = conflictBudget(sim, v, 1);
  assert.equal(later.project("second", later.votesFor([b.id]), new Set()), null);
  const other = sim.validators[1];
  other.known.set(b.id, { receivedAt: 1 });
  const independent = conflictBudget(sim, other, 1);
  assert.ok(independent.project(b.id, independent.votesFor([b.id]), new Set()));
});

test("weak versions can be covered without consuming a vote", () => {
  const { sim, v, add } = example();
  const a = add("weak", [], 0, 0, "fund");
  add("rival", [], 0, 0, "fund");
  a.conflictGroupId = "group";
  sim.canValidatorSupportConflict = () => false;
  sim.config.conflictVotesPerVB = 0;
  const budget = conflictBudget(sim, v, 0);
  assert.deepEqual(budget.votesFor([a.id]), []);
  assert.equal(budget.project("rival", budget.votesFor(["rival"]), new Set()), null);
  assert.deepEqual(budget.summary([], [a.id]).coveredConflictIds, [a.id]);
});

function epoch(options) {
  const sim = new Simulator(config(options));
  sim.setAutoEpochConflictAttack(true, 2, "waves");
  for (let i = 0; i < sim.config.slotsPerEpoch + sim.config.finalityLagSlots; i++) sim.stepSlot();
  assert.equal(sim.rotations, 1);
  return sim;
}

for (const mode of TIP_POLICIES) {
  test(mode + " keeps k, B and q across multiple VBs with waves", () => {
    const sim = epoch({ tipPolicy: mode, vbTips: 3, conflictVotesPerVB: 2, versionsPerInput: 1 });
    const voters = new Set();
    const snapshot = selectionSnapshot(sim);
    const s = snapshot.summary;
    assert.ok(s.blocks && s.groups && s.blockedCandidates);
    assert.equal(s.zero + s.one + s.several, s.groups);
    assert.equal(s.executed + s.lost, s.dagAccepted);
    assert.equal(s.dagAccepted + s.pending + s.rejected, s.versions);
    assert.equal(s.pending, 0);
    assert.equal(s.doubleExecuted, 0);
    assert.equal(s.several, 0);
    for (const vb of sim.validationBlocks) {
      assert.equal(vb.selection.strategy, mode);
      assert.ok(vb.tips.length <= 3);
      assert.equal(new Set(vb.tips).size, vb.tips.length);
      const c = vb.selection.conflicts;
      assert.ok(c.newConflictIds.length <= 2);
      assert.deepEqual(new Set(c.newConflictIds),
        new Set(vb.supported.filter(id => c.coveredConflictIds.includes(id))));
      for (const id of vb.supported) {
        const input = sim.txs.get(id).input;
        if (!input) continue;
        const key = [vb.epoch, vb.validatorId, input].join("/");
        assert.ok(!voters.has(key));
        voters.add(key);
      }
    }
    assert.doesNotThrow(() => JSON.stringify(snapshot));
  });
}

test("quick example without limits retains the baseline result", () => {
  const sim = epoch({});
  const { summary: s } = selectionSnapshot(sim);
  assert.deepEqual([s.ordinaryPlanned, s.ordinaryExecuted, s.versions, s.overThreshold,
    s.executed, s.lost, s.doubleExecuted], [24, 24, 36, 19, 6, 13, 0]);
});
