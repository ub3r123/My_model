import { selectionReport, selectionSnapshot } from "../sim/selectionReport.js";

const el = id => document.getElementById(id);
const help = {
  current: "Полная оценка после каждой ссылки. Остановка, когда лучший балл ≤ −0,25.",
  uniform: "Перемешать локальных кандидатов и взять до k допустимых без повторов.",
  age: "Сначала те, о ком этот валидатор узнал раньше. Время получения измеряется в секундах.",
  weight: "Сначала наибольшая доля веса, уже известная этому валидатору.",
  static: "Один раз оценить каждого по формуле НИР. Затем идти по этому рейтингу.",
  cover: "Брать наибольший прирост числа обычных заявок без голоса этого валидатора.",
  full: "Полная оценка после каждой ссылки. Заполнять доступные места даже при отрицательных баллах.",
};
const scope = ["tipPolicy", "vbTips", "conflictVotesPerVB", "versionsPerInput", "seed"];
const policies = config => config.tipPolicy + " · k " + config.vbTips +
  " · B " + (config.conflictVotesPerVB ?? "∞") + " · q " + (config.versionsPerInput ?? "∞");
const saved = [];

export function validatePolicy() {
  return scope.every(id => el(id).reportValidity());
}

function table(node, headings, rows) {
  const view = document.createElement("table");
  for (const [i, values] of [headings, ...rows].entries()) {
    const row = view.insertRow();
    for (const text of values) {
      const cell = document.createElement(i ? "td" : "th");
      cell.textContent = text;
      row.append(cell);
    }
  }
  node.replaceChildren(view);
}

function showPolicy(sim) {
  el("policyHelp").textContent = help[el("tipPolicy").value];
  el("activePolicy").textContent = policies(sim.config);
  const dirty = scope.some(id => el(id).value !== String(sim.config[id] ?? ""));
  el("policyDirty").textContent = dirty ? "Изменения ждут кнопки «Применить и сбросить»." : "";
}

export function bindSelectorPanel(getSim, reset) {
  el("policyPanel").addEventListener("input", () => showPolicy(getSim()));
  el("quickTestBtn").addEventListener("click", async () => {
    if (!validatePolicy()) return;
    const preset = {
      nodeCount: 18, validatorCount: 5, txPerSlot: 4, attackNodeCount: 3,
      slotDuration: 4, validationDelay: 1.2, slotsPerEpoch: 6, finalityLag: 3,
      vbPerSlot: 2, conflictCount: 2, attackMode: "waves",
    };
    for (const [id, value] of Object.entries(preset)) el(id).value = value;
    el("autoEpochAttack").checked = true;
    el("presetText").textContent = "Проба · 5 валидаторов, 6 слотов, 3 волны по 2 версии";
    await reset();
  });
  el("groupDetails").addEventListener("toggle", () => {
    if (el("groupDetails").open) renderSelectorPanel(getSim());
  });
  el("keepRun").addEventListener("click", () => {
    const sim = getSim();
    const s = selectionReport(sim).summary;
    const attack = sim.autoEpochConflictAttack
      ? sim.autoEpochConflictMode + " × " + sim.autoEpochConflictPerSlot
      : sim.attackCampaigns.length ? "вручную" : "нет";
    saved.push([
      policies(sim.config), sim.config.seed, sim.config.nodeCount, attack, sim.slot,
      s.ordinaryExecuted + "/" + s.ordinaryPlanned, s.groups,
      [s.zero, s.one, s.several].join(" / "), s.overThreshold, s.dagAccepted,
      s.executed, s.newConflictVotes, s.pending,
    ]);
    table(el("runRows"), ["Метод", "Seed", "N", "Атака", "Слоты", "Обыч. / план",
      "Входы", "0 / 1 / 2+", "≥⅔", "В DAG", "Исп.", "Голоса", "Ждут"], saved);
    el("runCount").textContent = "Сравнение прогонов (" + saved.length + ")";
    el("runs").open = true;
  });
  el("saveRun").addEventListener("click", () => {
    const sim = getSim();
    const url = URL.createObjectURL(new Blob([JSON.stringify(selectionSnapshot(sim), null, 2)],
      { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = ["DAG", sim.config.tipPolicy, sim.config.seed, sim.slot].join("-") + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

export function renderSelectorPanel(sim) {
  showPolicy(sim);
  const { summary: s, groups } = selectionReport(sim);
  el("keepRun").disabled = sim.slot === 0;
  const stats = [
    ["Входы", s.groups], ["Версии", s.versions], ["С голосом", s.supported],
    ["Вес ≥ ⅔", s.overThreshold], ["В DAG", s.dagAccepted], ["Исполнены", s.executed],
    ["Проиграли", s.lost], ["Отказ", s.rejected], ["Ждут", s.pending],
  ];
  el("conflictStats").replaceChildren(...stats.map(([label, count]) => {
    const cell = document.createElement("div");
    const number = document.createElement("b");
    number.textContent = count;
    cell.append(label, number);
    return cell;
  }));
  el("localStats").textContent = [
    "Входы по числу версий с весом ≥ ⅔",
    "ни одной — " + s.zero, "одна — " + s.one, "две и более — " + s.several,
    "двойных исполнений — " + s.doubleExecuted,
  ].join("   ·   ") + "\n" + [
    "На момент выбора", "спорных ссылок — " + s.directConflicts,
    "охватов — " + s.coveredConflicts, "новых голосов — " + s.newConflictVotes,
    "VB с парой — " + s.blocksWithPair + "/" + s.blocks,
    "сверх двух — " + s.coveredBeyondTwo, "отсев B или q — " + s.blockedCandidates,
  ].join("   ·   ") + "\nОбычные заявки · исполнено " + s.ordinaryExecuted +
    " из " + s.ordinaryPlanned + " по плану · создано " + s.ordinaryIssued;
  if (el("groupDetails").open) {
    table(el("groupRows"), ["Эпоха", "Вход", "Версия", "Голосов", "Вес", "≥ ⅔", "Решение"],
      groups.flatMap(g => g.versions.map(v => [
        g.epoch, g.input, v.id, v.votes, (100 * v.support).toFixed(2) + "%",
        v.overThreshold ? "да" : "нет", v.status,
      ])));
  }
}

export function describeVB(item, vb) {
  const s = vb.selection;
  if (!s) return;
  const c = s.conflicts;
  const why = { k: "достигнут k", threshold: "порог оценки", budget: "лимит B или q",
    exhausted: "кандидаты закончились" };
  const details = document.createElement("details");
  const title = document.createElement("summary");
  title.textContent = "Разбор выбора · " + vb.tips.length + "/" + s.k +
    " · спорных голосов " + c.newConflictIds.length;
  const pre = document.createElement("pre");
  pre.textContent = [
    s.strategy + " · кандидатов " + s.candidates + " · " + why[s.stopReason],
    "Спорные ссылки / охват / новые голоса",
    [c.directConflictIds.length, c.coveredConflictIds.length, c.newConflictIds.length].join(" / "),
    ...s.steps.map((step, i) => (i + 1) + ". " + step.id +
      " · приоритет " + step.priority + " · обычных +" + step.newOrdinary +
      " · спорных +" + step.newConflictIds.length +
      (step.newConflictIds.length ? " (" + step.newConflictIds.join(", ") + ")" : "")),
    "Отсев по лимитам · " + c.blocked.length,
    ...c.blocked.map(t => t.id + " " + [t.B && "B", t.q && "q"].filter(Boolean).join(" и ")),
  ].join("\n");
  details.append(title, pre);
  item.append(details);
}
