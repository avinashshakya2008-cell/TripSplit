
/**
 * TripSplit money engine. Pure, deterministic, no I/O, no floats.
 * All amounts are INTEGER PAISE. Dates are 'YYYY-MM-DD' strings (day granularity).
 */
export type Id = string;
export type Shares = Record<Id, number>;

export class MoneyError extends Error {}

const assertPaise = (n: number, what = "amount") => {
  if (!Number.isSafeInteger(n)) throw new MoneyError(`${what} must be an integer number of paise`);
};

/** "1234.5" | 1234.5 -> 123450 paise. Rejects >2 decimals, negatives, NaN. */
export function toPaise(input: string | number): number {
  const s = String(input).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new MoneyError(`Invalid amount: "${s}"`);
  const [r, p = ""] = s.split(".");
  const v = Number(r) * 100 + Number(p.padEnd(2, "0"));
  assertPaise(v);
  return v;
}
export const fromPaise = (p: number) => (p / 100).toFixed(2);

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Equal split. Leftover paise are spread one each, starting at a seed-derived
 *  offset (use the expense id) so the same person isn't always the one paying extra. */
export function splitEqual(total: number, ids: Id[], seed = ""): Shares {
  assertPaise(total);
  if (total <= 0) throw new MoneyError("Amount must be positive");
  const uniq = [...new Set(ids)].sort();
  if (uniq.length === 0) throw new MoneyError("Select at least one person");
  const base = Math.floor(total / uniq.length);
  const rem = total - base * uniq.length;
  const start = hash(seed) % uniq.length;
  const out: Shares = {};
  uniq.forEach((id, i) => {
    const k = (i - start + uniq.length) % uniq.length;
    out[id] = base + (k < rem ? 1 : 0);
  });
  return out;
}

/** Exact split: shares must be non-negative integers summing to total. */
export function splitExact(total: number, exact: Shares): Shares {
  assertPaise(total);
  if (total <= 0) throw new MoneyError("Amount must be positive");
  let sum = 0;
  const out: Shares = {};
  for (const [id, v] of Object.entries(exact)) {
    assertPaise(v, `share of ${id}`);
    if (v < 0) throw new MoneyError("Shares cannot be negative");
    if (v > 0) out[id] = v;
    sum += v;
  }
  if (Object.keys(out).length === 0) throw new MoneyError("Select at least one person");
  if (sum !== total)
    throw new MoneyError(`Shares add up to ${fromPaise(sum)} but total is ${fromPaise(total)}`);
  return out;
}

export interface Member { id: Id; joinedDay: string; leftDay?: string | null; }

/** Late-joiner / early-leaver rule. Inclusive on both ends: you are charged on
 *  the day you join and on the day you leave. Admin can force-include. */
export function isEligible(m: Member, expenseDay: string, forceInclude: Id[] = []): boolean {
  if (forceInclude.includes(m.id)) return true;
  if (expenseDay < m.joinedDay) return false;
  if (m.leftDay && expenseDay > m.leftDay) return false;
  return true;
}
export const eligibleIds = (ms: Member[], day: string, force: Id[] = []) =>
  ms.filter((m) => isEligible(m, day, force)).map((m) => m.id);

export interface ExpenseLike { paidBy: Id; amount: number; shares: Shares; }

/** Net balance per person. + = is owed, - = owes. Payer's own share cancels itself.
 *  Throws if any expense is internally inconsistent (shares != amount). */
export function balances(expenses: ExpenseLike[], memberIds: Id[] = []): Record<Id, number> {
  const bal: Record<Id, number> = {};
  for (const id of memberIds) bal[id] = 0;
  for (const e of expenses) {
    assertPaise(e.amount);
    const sum = Object.values(e.shares).reduce((a, b) => a + b, 0);
    if (sum !== e.amount) throw new MoneyError("Expense shares do not add up to amount");
    bal[e.paidBy] = (bal[e.paidBy] ?? 0) + e.amount;
    for (const [id, s] of Object.entries(e.shares)) bal[id] = (bal[id] ?? 0) - s;
  }
  return bal;
}

/** Per-person: paid vs consumed (their shares). */
export function paidVsConsumed(expenses: ExpenseLike[]) {
  const r: Record<Id, { paid: number; consumed: number }> = {};
  const g = (id: Id) => (r[id] ??= { paid: 0, consumed: 0 });
  for (const e of expenses) {
    g(e.paidBy).paid += e.amount;
    for (const [id, s] of Object.entries(e.shares)) g(id).consumed += s;
  }
  return r;
}

export interface Payment { from: Id; to: Id; amount: number; }

function greedy(items: [Id, number][]): Payment[] {
  const cr = items.filter(([, v]) => v > 0).map(([k, v]) => [k, v] as [Id, number]);
  const db = items.filter(([, v]) => v < 0).map(([k, v]) => [k, -v] as [Id, number]);
  const cmp = (a: [Id, number], b: [Id, number]) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);
  cr.sort(cmp); db.sort(cmp);
  const out: Payment[] = [];
  let i = 0, j = 0;
  while (i < db.length && j < cr.length) {
    const amt = Math.min(db[i][1], cr[j][1]);
    out.push({ from: db[i][0], to: cr[j][0], amount: amt });
    db[i][1] -= amt; cr[j][1] -= amt;
    if (db[i][1] === 0) i++;
    if (cr[j][1] === 0) j++;
  }
  return out;
}

const EXACT_LIMIT = 20;

/** Debt simplification. Finds the maximum number of disjoint zero-sum groups
 *  (each group of k people needs only k-1 payments) via bitmask DP, which gives
 *  the true minimum transaction count for up to 20 non-zero balances; beyond
 *  that it falls back to the standard greedy (<= n-1 payments). */
export function settle(bal: Record<Id, number>): Payment[] {
  const total = Object.values(bal).reduce((a, b) => a + b, 0);
  if (total !== 0) throw new MoneyError("Balances do not sum to zero");
  const items = Object.entries(bal).filter(([, v]) => v !== 0).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const m = items.length;
  if (m === 0) return [];
  if (m > EXACT_LIMIT) return greedy(items);

  const N = 1 << m;
  const sums = new Float64Array(N);
  const dp = new Int16Array(N);
  const last = new Int8Array(N);
  for (let mask = 1; mask < N; mask++) {
    const low = 31 - Math.clz32(mask & -mask);
    sums[mask] = sums[mask & (mask - 1)] + items[low][1];
    let best = -1, arg = 0;
    for (let i = 0; i < m; i++) {
      if (mask & (1 << i)) {
        const v = dp[mask ^ (1 << i)];
        if (v > best) { best = v; arg = i; }
      }
    }
    dp[mask] = best + (sums[mask] === 0 ? 1 : 0);
    last[mask] = arg;
  }
  // Reconstruct elimination order, cut into groups where running sum hits 0.
  const order: number[] = [];
  for (let mask = N - 1; mask > 0; mask ^= 1 << last[mask]) order.push(last[mask]);
  const payments: Payment[] = [];
  let group: [Id, number][] = [], run = 0;
  for (const idx of order.reverse()) {
    group.push(items[idx]); run += items[idx][1];
    if (run === 0) { payments.push(...greedy(group)); group = []; }
  }
  return payments;
}

/** Day-wise / category-wise helpers for the analysis screen. */
export function groupTotals<T extends { amount: number }>(xs: T[], key: (x: T) => string) {
  const r: Record<string, number> = {};
  for (const x of xs) r[key(x)] = (r[key(x)] ?? 0) + x.amount;
  return r;
}
