import { describe, expect, it } from 'vitest';
import { dataSchema, type Employee } from '../src/data/schema';
import { setPartner } from '../src/schedule/pattern';
import { normalizeRoles, pairGroups, resolveRoles, setRole, sortSeats } from '../src/schedule/roles';

const make = (list: Partial<Employee>[]): Employee[] => dataSchema.parse({ employees: list }).employees;
const roleList = (list: Employee[]) => Object.fromEntries(resolveRoles(list));

describe('roles', () => {
  it('loads an old file without roles and derives them from the order of each pair', () => {
    const data = dataSchema.parse({
      employees: [
        { id: 'b', name: 'Bára', partnerId: 'a' },
        { id: 'a', name: 'Anna', partnerId: 'b' },
      ],
    });
    expect(data.employees.every((e) => e.role === undefined)).toBe(true);
    expect(roleList(data.employees)).toEqual({ a: 'shop', b: 'snack' });
  });

  it('keeps stored opposite roles and repairs a broken pair from one side', () => {
    const pair = (a: object, b: object) => make([{ id: 'a', name: 'Anna', partnerId: 'b', ...a }, { id: 'b', name: 'Bára', partnerId: 'a', ...b }]);
    expect(roleList(pair({ role: 'snack' }, { role: 'shop' }))).toEqual({ a: 'snack', b: 'shop' });
    expect(roleList(pair({ role: 'shop' }, { role: 'shop' }))).toEqual({ a: 'shop', b: 'snack' });
    expect(roleList(pair({}, { role: 'shop' }))).toEqual({ a: 'snack', b: 'shop' });
  });

  it('switches the partner when one role is set', () => {
    const list = make([
      { id: 'a', name: 'Anna', partnerId: 'b' },
      { id: 'b', name: 'Bára', partnerId: 'a' },
      { id: 'c', name: 'Cyril' },
    ]);
    const next = setRole(list, 'a', 'snack');
    expect(next.map((e) => e.role)).toEqual(['snack', 'shop', undefined]);
    const back = setRole(next, 'b', 'snack');
    expect(back.map((e) => e.role)).toEqual(['shop', 'snack', undefined]);
  });

  it('gives a new partner the other role after pairing', () => {
    let list = make([{ id: 'a', name: 'Anna', role: 'snack' }, { id: 'b', name: 'Bára', role: 'snack' }]);
    list = setRole(setPartner(list, 'a', 'b'), 'a', 'snack');
    expect(list.map((e) => e.role)).toEqual(['snack', 'shop']);
  });

  it('normalizes: every pair stored with opposite roles', () => {
    const list = normalizeRoles(make([{ id: 'a', name: 'Anna', partnerId: 'b' }, { id: 'b', name: 'Bára', partnerId: 'a' }]));
    expect(list.map((e) => e.role)).toEqual(['shop', 'snack']);
  });

  it('an unpaired employee keeps their own role, Shop by default', () => {
    const list = make([{ id: 'a', name: 'Anna' }, { id: 'b', name: 'Bára', role: 'snack' }]);
    expect(roleList(list)).toEqual({ a: 'shop', b: 'snack' });
  });

  it('groups pairs as [Shop, Snack] ordered by their Shop employee, then single employees', () => {
    const list = make([
      { id: 'a', name: 'Anna', partnerId: 'b', role: 'snack' },
      { id: 'b', name: 'Zdena', partnerId: 'a', role: 'shop' },
      { id: 'c', name: 'Cyril', partnerId: 'd' },
      { id: 'd', name: 'Dana', partnerId: 'c' },
      { id: 'e', name: 'Adam' },
    ]);
    expect(pairGroups(list).map((g) => g.map((e) => e.id))).toEqual([['c', 'd'], ['b', 'a'], ['e']]);
  });

  it('orders seats Shop, Snack, then non-employees, keeping ties stable', () => {
    const list = make([{ id: 'a', name: 'Anna', partnerId: 'b' }, { id: 'b', name: 'Bára', partnerId: 'a' }]);
    const roles = resolveRoles(list);
    const seats = [{ employeeId: 'temporary' }, { employeeId: 'b' }, { employeeId: 'n1' }, { employeeId: 'a' }];
    expect(sortSeats(seats, roles).map((s) => s.employeeId)).toEqual(['a', 'b', 'temporary', 'n1']);
  });

  it('rejects an unknown role', () => {
    expect(dataSchema.safeParse({ employees: [{ id: 'a', name: 'A', role: 'boss' }] }).success).toBe(false);
  });
});
