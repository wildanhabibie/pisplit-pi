// Minimal-transfer debt simplification algorithm (min-cash-flow greedy matching)
// Given expenses [{ paidBy, amount, splitAmong: [u1, u2, ...] }] and settlements [{ from, to, amount }],
// computes net balances and minimum number of Pi transfers to settle the entire group.

export function computeBalances(members, expenses, settlements = []) {
  const net = new Map();
  for (const m of members) net.set(m, 0);

  for (const exp of expenses) {
    const amount = Number(exp.amount) || 0;
    const participants = Array.isArray(exp.splitAmong) && exp.splitAmong.length > 0 ? exp.splitAmong : members;
    if (amount <= 0 || participants.length === 0) continue;

    if (!net.has(exp.paidBy)) net.set(exp.paidBy, 0);
    net.set(exp.paidBy, net.get(exp.paidBy) + amount);

    const share = amount / participants.length;
    for (const p of participants) {
      if (!net.has(p)) net.set(p, 0);
      net.set(p, net.get(p) - share);
    }
  }

  for (const s of settlements) {
    const amt = Number(s.amount) || 0;
    if (amt <= 0) continue;
    if (!net.has(s.from)) net.set(s.from, 0);
    if (!net.has(s.to)) net.set(s.to, 0);
    net.set(s.from, net.get(s.from) + amt);
    net.set(s.to, net.get(s.to) - amt);
  }

  const out = {};
  for (const [k, v] of net.entries()) {
    out[k] = Math.round(v * 10000) / 10000;
  }
  return out;
}

export function simplifyDebts(balances) {
  const debtors = [];
  const creditors = [];
  for (const [user, bal] of Object.entries(balances)) {
    if (bal < -0.0001) debtors.push({ user, amount: -bal });
    else if (bal > 0.0001) creditors.push({ user, amount: bal });
  }
  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const transfers = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amount, creditors[j].amount);
    const rounded = Math.round(pay * 10000) / 10000;
    if (rounded > 0) {
      transfers.push({
        from: debtors[i].user,
        to: creditors[j].user,
        amount: rounded,
      });
    }
    debtors[i].amount -= pay;
    creditors[j].amount -= pay;
    if (debtors[i].amount < 0.0001) i++;
    if (creditors[j].amount < 0.0001) j++;
  }
  return transfers;
}
