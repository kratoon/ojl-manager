import type { Employee } from '../data/schema';
import { compareEmployees } from './order.ts';

/**
 * Shop / Snack role of an employee (OJL-b03c2e0). One member of every pair is Shop, the other Snack.
 *
 * The role is stored on both members and kept opposite (see `setRole`). Files saved before roles existed
 * have none: `resolveRoles` derives them from the existing order, so the first member of a pair by name
 * (then id) is Shop and the second Snack.
 *
 * An employee without a (mutual) partner, for example with an odd headcount, keeps their own role setting
 * and is Shop when there is none. In the calendar the role only decides the seat order; in the totals the
 * employee stands alone, after the pairs.
 */
export type Role = 'shop' | 'snack';
export const roles: Role[] = ['shop', 'snack'];

export const otherRole = (role: Role): Role => (role === 'shop' ? 'snack' : 'shop');

/** The partner when the pairing is mutual, otherwise undefined. */
function mutualPartnerOf(e: Employee, byId: Map<string, Employee>): Employee | undefined {
  const partner = e.partnerId ? byId.get(e.partnerId) : undefined;
  return partner && partner.id !== e.id && partner.partnerId === e.id ? partner : undefined;
}

/** The role of every employee, always defined and always opposite within a pair. */
export function resolveRoles(employees: readonly Employee[]): Map<string, Role> {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const result = new Map<string, Role>();
  for (const e of [...employees].sort(compareEmployees)) {
    if (result.has(e.id)) continue;
    const partner = mutualPartnerOf(e, byId);
    if (!partner) {
      result.set(e.id, e.role ?? 'shop');
      continue;
    }
    // e comes first by name. Keep stored roles when they are already opposite, else repair from one side.
    let first: Role;
    if (e.role && partner.role !== e.role) first = e.role;
    else if (partner.role && partner.role !== e.role) first = otherRole(partner.role);
    else first = 'shop';
    result.set(e.id, first);
    result.set(partner.id, otherRole(first));
  }
  return result;
}

/** Set the role of `id` and give the partner (if any) the other one. Everybody else is left alone. */
export function setRole(employees: Employee[], id: string, role: Role): Employee[] {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const self = byId.get(id);
  const partner = self ? mutualPartnerOf(self, byId) : undefined;
  return employees.map((e) => {
    if (e.id === id) return { ...e, role };
    if (e.id === partner?.id) return { ...e, role: otherRole(role) };
    return e;
  });
}

/** Store the resolved role on everybody, so a saved file always has opposite roles in each pair. */
export function normalizeRoles(employees: Employee[]): Employee[] {
  const resolved = resolveRoles(employees);
  return employees.map((e) => ({ ...e, role: resolved.get(e.id) as Role }));
}

/**
 * Employees grouped for the totals: each pair as [Shop, Snack], pairs ordered by their Shop employee,
 * then every employee without a pair on their own.
 */
export function pairGroups(employees: readonly Employee[]): Employee[][] {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const resolved = resolveRoles(employees);
  const pairs: Employee[][] = [];
  const singles: Employee[][] = [];
  const seen = new Set<string>();
  for (const e of [...employees].sort(compareEmployees)) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const partner = mutualPartnerOf(e, byId);
    if (!partner) {
      singles.push([e]);
      continue;
    }
    seen.add(partner.id);
    pairs.push(resolved.get(e.id) === 'shop' ? [e, partner] : [partner, e]);
  }
  pairs.sort((a, b) => compareEmployees(a[0] as Employee, b[0] as Employee));
  return [...pairs, ...singles];
}

/**
 * Seat order of a shift: Shop employees first, then Snack, then anybody who is not an employee (brigádník,
 * temporary worker). Stable: equal ranks keep the stored order.
 */
export function sortSeats<T extends { employeeId: string }>(list: readonly T[], roleOf: Map<string, Role>): T[] {
  const rank = (id: string) => {
    const role = roleOf.get(id);
    return role === 'shop' ? 0 : role === 'snack' ? 1 : 2;
  };
  return list
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item.employeeId) - rank(b.item.employeeId) || a.index - b.index)
    .map(({ item }) => item);
}
