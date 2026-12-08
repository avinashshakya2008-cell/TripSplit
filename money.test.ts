import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../lib/money";

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const apply = (bal: Record<string, number>, pays: M.Payment[]) => {
  const b = { ...bal };
  for (const p of pays) { b[p.from] += p.amount; b[p.to] -= p.amount; }
  return b;
};
// Independent oracle: classic min-cash-flow backtracking
function minTx(vals: number[]): number {
  const a = vals.filter((v) => v !== 0);
  const go = (i: number): number => {
    while (i < a.length && a[i] === 0) i++;
    if (i === a.length) return 0;
    let best = Infinity;
    for (let j = i + 1; j < a.length; j++) {
      if (a[i] * a[j] < 0) {
        a[j] += a[i];
        best = Math.min(best, 1 + go(i + 1));
        a[j] -= a[i];
      }
    }
    return best;
  };
  return go(0);
}
let seed = 12345;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));

test("problem-statement Rajasthan scenario", () => {
  const A = "aman", R = "riya", K = "karan", N = "neha";
  const members: M.Member[] = [
    { id: A, joinedDay: "2026-12-01" }, { id: R, joinedDay: "2026-12-01" },
    { id: K, joinedDay: "2026-12-01" }, { id: N, joinedDay: "2026-12-04" },
  ];
  const mk = (paidBy: string, rupees: number, day: string, id: string) => {
    const amount = rupees * 100;
    return { paidBy, amount, shares: M.splitEqual(amount, M.eligibleIds(members, day), id) };
  };
  const ex = [mk(A, 9000, "2026-12-01", "h"), mk(R, 2400, "2026-12-02", "d"), mk(K, 1200, "2026-12-04", "s")];
  assert.equal(ex[0].shares[N], undefined);
  assert.equal(ex[1].shares[N], undefined);
  assert.equal(Object.keys(ex[2].shares).length, 4);
  const bal = M.balances(ex);
  assert.deepEqual(bal, { aman: 490000, riya: -170000, karan: -290000, neha: -30000 });
  const pays = M.settle(bal);
  assert.equal(pays.length, 3);
  assert.deepEqual(apply(bal, pays), { aman: 0, riya: 0, karan: 0, neha: 0 });
});

test("late joiner / leaver edges (inclusive boundaries, admin override)", () => {
  const m: M.Member = { id: "x", joinedDay: "2026-12-04", leftDay: "2026-12-06" };
  assert.equal(M.isEligible(m, "2026-12-03"), false);
  assert.equal(M.isEligible(m, "2026-12-04"), true);
  assert.equal(M.isEligible(m, "2026-12-06"), true);
  assert.equal(M.isEligible(m, "2026-12-07"), false);
  assert.equal(M.isEligible(m, "2026-12-03", ["x"]), true);
  assert.equal(M.isEligible(m, "2026-12-07", ["x"]), true);
});

test("rounding: 1 paise split, 100 / 3, huge totals, fairness of leftover", () => {
  assert.deepEqual(sum(M.splitEqual(1, ["a", "b", "c"])), 1);
  assert.equal(sum(M.splitEqual(10000, ["a", "b", "c"], "e1")), 10000);
  assert.equal(sum(M.splitEqual(99999999999, ["a", "b", "c", "d", "e", "f", "g"], "z")), 99999999999);
  const extra: Record<string, number> = { a: 0, b: 0, c: 0 };
  for (let i = 0; i < 300; i++) {
    const s = M.splitEqual(100, ["a", "b", "c"], "exp" + i); // 33,33,34
    for (const k in s) if (s[k] === 34) extra[k]++;
  }
  for (const k in extra) assert.ok(extra[k] > 50, `unfair leftover ${JSON.stringify(extra)}`);
  assert.deepEqual(M.splitEqual(100, ["b", "a", "a"], "q"), M.splitEqual(100, ["a", "b"], "q")); // dedupe
});

test("exact split validation", () => {
  assert.deepEqual(M.splitExact(1000, { a: 400, b: 600, c: 0 }), { a: 400, b: 600 });
  assert.throws(() => M.splitExact(1000, { a: 400, b: 500 }), M.MoneyError);
  assert.throws(() => M.splitExact(1000, { a: 1500, b: -500 }), M.MoneyError);
  assert.throws(() => M.splitExact(1000, { a: 500.5, b: 499.5 }), M.MoneyError);
  assert.throws(() => M.splitExact(1000, {}), M.MoneyError);
});

test("input validation", () => {
  assert.equal(M.toPaise("1234.5"), 123450);
  assert.equal(M.toPaise(0.29), 29); // float trap: 0.29*100 = 28.999..
  assert.equal(M.toPaise("19.99"), 1999);
  for (const bad of ["-5", "1.234", "abc", "", "1e3", NaN]) assert.throws(() => M.toPaise(bad as any), M.MoneyError);
  assert.throws(() => M.splitEqual(0, ["a"]), M.MoneyError);
  assert.throws(() => M.splitEqual(100, []), M.MoneyError);
  assert.throws(() => M.splitEqual(10.5, ["a"]), M.MoneyError);
});

test("payer pays but is not in split / is in split / pays only for self", () => {
  const e1 = { paidBy: "a", amount: 3000, shares: M.splitEqual(3000, ["b", "c"]) };
  assert.deepEqual(M.balances([e1]), { a: 3000, b: -1500, c: -1500 });
  const e2 = { paidBy: "a", amount: 3000, shares: M.splitEqual(3000, ["a", "b", "c"]) };
  assert.deepEqual(M.balances([e2]), { a: 2000, b: -1000, c: -1000 });
  const e3 = { paidBy: "a", amount: 500, shares: { a: 500 } };
  assert.deepEqual(M.balances([e3]), { a: 0 });
  assert.deepEqual(M.settle(M.balances([e3])), []);
});

test("circular debts A->B->C->A collapse to nothing", () => {
  const ex = [
    { paidBy: "a", amount: 1000, shares: { b: 1000 } },
    { paidBy: "b", amount: 1000, shares: { c: 1000 } },
    { paidBy: "c", amount: 1000, shares: { a: 1000 } },
  ];
  assert.deepEqual(M.settle(M.balances(ex)), []);
});

test("true minimum: two zero-sum groups {a,b} and {c,d,e} need only 3 payments", () => {
  const bal = { a: 5, b: -5, c: 3, d: 4, e: -7 };
  const p = M.settle(bal);
  assert.equal(p.length, 3);
  assert.deepEqual(apply(bal, p), { a: 0, b: 0, c: 0, d: 0, e: 0 });
  const bal2 = { a: 7, b: 3, c: -4, d: -6 }; // single group of 4 -> 3 tx
  assert.equal(M.settle(bal2).length, 3);
});

test("settle rejects unbalanced input; balances reject corrupt expense", () => {
  assert.throws(() => M.settle({ a: 5, b: -4 }), M.MoneyError);
  assert.throws(() => M.balances([{ paidBy: "a", amount: 100, shares: { a: 99 } }]), M.MoneyError);
});

test("FUZZ: 3000 random trips — zero-sum, settles to zero, count == oracle minimum", () => {
  for (let t = 0; t < 3000; t++) {
    const n = ri(2, 8);
    const ids = Array.from({ length: n }, (_, i) => "p" + i);
    const ex: M.ExpenseLike[] = [];
    for (let k = 0; k < ri(1, 12); k++) {
      const amount = ri(1, 2_000_000);
      const who = ids.filter(() => rnd() < 0.6);
      if (!who.length) who.push(ids[ri(0, n - 1)]);
      const shares = rnd() < 0.5
        ? M.splitEqual(amount, who, `t${t}k${k}`)
        : (() => { // random exact split
            const cuts = who.slice(1).map(() => ri(0, amount)).sort((a, b) => a - b);
            const parts = [...cuts, amount].map((c, i) => c - (i ? cuts[i - 1] : 0));
            return M.splitExact(amount, Object.fromEntries(who.map((w, i) => [w, parts[i]])));
          })();
      ex.push({ paidBy: ids[ri(0, n - 1)], amount, shares });
    }
    const bal = M.balances(ex, ids);
    assert.equal(sum(bal), 0);
    const pays = M.settle(bal);
    assert.ok(pays.every((p) => p.amount > 0 && p.from !== p.to));
    assert.ok(Object.values(apply(bal, pays)).every((v) => v === 0));
    assert.equal(pays.length, minTx(Object.values(bal)), `non-minimal at trial ${t}`);
    const pc = M.paidVsConsumed(ex);
    assert.equal(Object.values(pc).reduce((a, x) => a + x.paid, 0), Object.values(pc).reduce((a, x) => a + x.consumed, 0));
  }
});

test("scale: 20 people exact DP, 40 people greedy fallback still correct", () => {
  for (const n of [20, 40]) {
    const bal: Record<string, number> = {}; let s = 0;
    for (let i = 0; i < n - 1; i++) { bal["p" + i] = ri(-50000, 50000); s += bal["p" + i]; }
    bal["p" + (n - 1)] = -s;
    const t0 = Date.now();
    const p = M.settle(bal);
    assert.ok(Object.values(apply(bal, p)).every((v) => v === 0));
    assert.ok(p.length <= n - 1);
    console.log(`  n=${n}: ${p.length} payments in ${Date.now() - t0}ms`);
  }
});
