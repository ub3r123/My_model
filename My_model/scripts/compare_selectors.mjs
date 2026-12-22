// Same quick setup as the browser. Results are exploratory, not paired replays.
import { readConfigFromForm } from "../src/sim/config.js";
import { Simulator } from "../src/sim/simulator.js";
import { selectionReport } from "../src/sim/selectionReport.js";
import { TIP_POLICIES } from "../src/sim/validatorSelection.js";
import assert from "node:assert/strict";

const parse = (argument, min, max, optional = false) => argument.split(",").map(token => {
  if (optional && token === "-") return null;
  const n = Number(token);
  if (!/^\d+$/.test(token) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error("Invalid parameter: " + token);
  }
  return n;
});
const [seeds = "42", ks = "8", Bs = "-", qs = "-"] = process.argv.slice(2);
let first = true;
for (const seed of parse(seeds, 0, 4294967295)) {
  for (const vbTips of parse(ks, 1, 64)) {
    for (const conflictVotesPerVB of parse(Bs, 0, Number.MAX_SAFE_INTEGER, true)) {
      for (const versionsPerInput of parse(qs, 1, Number.MAX_SAFE_INTEGER, true)) {
        for (const tipPolicy of TIP_POLICIES) {
          const values = {
            nodeCount: 18, validatorCount: 5, txPerSlot: 4, attackNodeCount: 3,
            slotsPerEpoch: 6, finalityLag: 3, vbPerSlot: 2, slotDuration: 4, validationDelay: 1.2,
            seed, vbTips, tipPolicy, conflictVotesPerVB, versionsPerInput,
          };
          const sim = new Simulator(readConfigFromForm({ getElementById: id => ({ value: values[id] }) }));
          sim.setAutoEpochConflictAttack(true, 2, "waves");
          for (let i = 0; i < sim.config.slotsPerEpoch + sim.config.finalityLagSlots; i++) sim.stepSlot();
          const { summary } = selectionReport(sim);
          assert.equal(sim.rotations, 1);
          assert.equal(summary.pending, 0);
          const result = {
            seed, tipPolicy, k: vbTips, B: conflictVotesPerVB ?? "-", q: versionsPerInput ?? "-",
            ...summary,
          };
          if (first) console.log(Object.keys(result).join(","));
          first = false;
          console.log(Object.values(result).join(","));
        }
      }
    }
  }
}
