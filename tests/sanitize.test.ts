import { describe, expect, it } from 'vitest';
import { sanitizeData } from '../src/data/sanitize';
import { dataSchema } from '../src/data/schema';

const e = (id: string, extra: object = {}) => ({ id, name: `Name ${id}`, ...extra });
const shift = (date: string, part = 'day') => ({ date, part });

describe('sanitizeData', () => {
  it('only throws when the value is not an object', () => {
    for (const bad of [null, [], 'x', 3, undefined]) expect(() => sanitizeData(bad)).toThrow();
    expect(() => sanitizeData({})).not.toThrow();
  });

  it('leaves valid data exactly as the schema reads it and reports nothing', () => {
    const raw = {
      employees: [e('a', { partnerId: 'b', role: 'shop' }), e('b', { partnerId: 'a', role: 'snack' })],
      nonEmployees: [{ id: 'n', name: 'N' }],
      assignments: { '2026-12-01:day': [{ employeeId: 'a', source: 'auto' }, { employeeId: 'n', source: 'manual' }, { employeeId: 'temporary', source: 'manual' }] },
      forbiddenShifts: [{ id: 'f', shift: shift('2026-12-02'), employeeId: 'b' }],
    };
    const result = sanitizeData(raw);
    expect(result.items).toEqual([]);
    expect(result.data).toEqual(dataSchema.parse(raw));
  });

  it('drops assignments of unknown employees, invalid shift keys and impossible dates', () => {
    const raw = {
      employees: [e('a')],
      assignments: {
        '2026-12-01:day': [{ employeeId: 'a', source: 'auto' }, { employeeId: 'ghost', source: 'auto' }],
        '2026-12-02:day': [{ employeeId: 'ghost', source: 'auto' }],
        'garbage': [{ employeeId: 'a', source: 'manual' }],
        '2026-13-40:night': [{ employeeId: 'a', source: 'manual' }],
      },
    };
    const { data, items } = sanitizeData(raw);
    expect(Object.keys(data.assignments)).toEqual(['2026-12-01:day']);
    expect(data.assignments['2026-12-01:day']).toEqual([{ employeeId: 'a', source: 'auto' }]);
    expect(items.map((i) => i.code).sort()).toEqual(['assignmentDropped', 'assignmentDropped', 'assignmentKeyDropped', 'assignmentKeyDropped']);
    expect(items.find((i) => i.code === 'assignmentKeyDropped')?.params).toEqual({ key: 'garbage' });
  });

  it('drops an employee taking two seats of one shift, and an invalid assignment entry', () => {
    const raw = {
      employees: [e('a')],
      assignments: { '2026-12-01:day': [{ employeeId: 'a', source: 'auto' }, { employeeId: 'a', source: 'manual' }, { employeeId: 'a', source: 'weird' }, 5] },
    };
    const { data } = sanitizeData(raw);
    expect(data.assignments['2026-12-01:day']).toEqual([{ employeeId: 'a', source: 'auto' }]);
  });

  it('locks a temporary worker and a named brigádník instead of dropping them', () => {
    const raw = {
      nonEmployees: [{ id: 'n', name: 'N' }],
      assignments: { '2026-12-01:day': [{ employeeId: 'temporary', source: 'auto' }, { employeeId: 'n', source: 'auto' }] },
    };
    const { data, items } = sanitizeData(raw);
    expect(data.assignments['2026-12-01:day']).toEqual([
      { employeeId: 'temporary', source: 'manual' },
      { employeeId: 'n', source: 'manual' },
    ]);
    expect(items.map((i) => i.code)).toEqual(['assignmentLocked', 'assignmentLocked']);
  });

  it('clears partner links that point nowhere or are not mutual', () => {
    const { data, items } = sanitizeData({
      employees: [e('a', { partnerId: 'ghost' }), e('b', { partnerId: 'c' }), e('c'), e('d', { partnerId: 'd' })],
    });
    expect(data.employees.map((x) => x.partnerId)).toEqual([undefined, undefined, undefined, undefined]);
    expect(items.map((i) => i.code)).toEqual(['partnerReset', 'partnerReset', 'partnerReset']);
  });

  it('keeps a mutual pair, and makes equal roles opposite', () => {
    const { data, items } = sanitizeData({
      employees: [e('a', { partnerId: 'b', role: 'snack' }), e('b', { partnerId: 'a', role: 'snack' })],
    });
    expect(data.employees.map((x) => x.partnerId)).toEqual(['b', 'a']);
    expect(new Set(data.employees.map((x) => x.role))).toEqual(new Set(['shop', 'snack']));
    expect(items.map((i) => i.code)).toEqual(['rolesRepaired']);
  });

  it('does not invent roles for pairs that have none', () => {
    const { data, items } = sanitizeData({ employees: [e('a', { partnerId: 'b' }), e('b', { partnerId: 'a' })] });
    expect(data.employees.map((x) => x.role)).toEqual([undefined, undefined]);
    expect(items).toEqual([]);
  });

  it('removes duplicate and clashing named brigádníci', () => {
    const { data, items } = sanitizeData({
      employees: [e('a')],
      nonEmployees: [{ id: 'n', name: 'N' }, { id: 'n', name: 'Again' }, { id: 'a', name: 'Clash' }, { id: 'x', name: ' ' }],
    });
    expect(data.nonEmployees).toEqual([{ id: 'n', name: 'N' }]);
    expect(items.map((i) => i.code)).toEqual(['nonEmployeeDropped', 'nonEmployeeDropped', 'nonEmployeeDropped']);
  });

  it('repairs inside an employee before dropping it', () => {
    const { data, items } = sanitizeData({
      employees: [
        e('a', {
          vacations: [
            { id: 'v1', from: shift('2026-12-01'), to: shift('2026-12-03') },
            { id: 'v2', from: shift('2026-12-09'), to: shift('2026-12-03') },
            { id: 'v3', from: shift('2026-13-01'), to: shift('2026-12-03') },
          ],
          maxInRow: 0,
          firstShift: shift('2026-12-10'),
          lastShift: shift('2026-12-01'),
        }),
      ],
    });
    expect(data.employees).toHaveLength(1);
    expect(data.employees[0]?.vacations.map((v) => v.id)).toEqual(['v1']);
    expect(data.employees[0]?.maxInRow).toBeUndefined();
    expect(data.employees[0]?.firstShift).toBeUndefined();
    expect(items.map((i) => i.code).sort()).toEqual(['employeeFieldReset', 'employeeFieldReset', 'vacationDropped', 'vacationDropped']);
  });

  it('drops employees that cannot be repaired (no name, duplicate id, reserved id)', () => {
    const { data, items } = sanitizeData({ employees: [e('a'), { id: 'a', name: 'Dup' }, { id: 'b', name: ' ' }, { id: 'temporary', name: 'T' }, 'x'] });
    expect(data.employees.map((x) => x.id)).toEqual(['a']);
    expect(items).toHaveLength(4);
  });

  it('resets an invalid company field to its default and keeps the rest', () => {
    const { data, items } = sanitizeData({
      company: { weightsVersion: 2, maxInRow: 0, fairnessWeight: 33, closedPeriods: [{ id: 'c', from: shift('2026-12-05'), to: shift('2026-12-01') }, { id: 'd', from: shift('2026-12-01'), to: shift('2026-12-02') }] },
    });
    expect(data.company.maxInRow).toBe(3);
    expect(data.company.fairnessWeight).toBe(33);
    expect(data.company.closedPeriods.map((c) => c.id)).toEqual(['d']);
    expect(items.map((i) => i.code).sort()).toEqual(['closedPeriodDropped', 'companyFieldReset']);
  });

  it('drops forbidden shifts of unknown employees or with an invalid shift', () => {
    const { data } = sanitizeData({
      employees: [e('a')],
      forbiddenShifts: [
        { id: 'f1', shift: shift('2026-12-02'), employeeId: 'a' },
        { id: 'f2', shift: shift('2026-12-02'), employeeId: 'ghost' },
        { id: 'f3', shift: { date: 'x', part: 'day' }, employeeId: 'a' },
      ],
    });
    expect(data.forbiddenShifts.map((f) => f.id)).toEqual(['f1']);
  });

  it('resets a section of the wrong type', () => {
    const result = sanitizeData({ employees: 5, assignments: [], company: 'x', forbiddenShifts: {}, nonEmployees: 'n' });
    expect(result.items.map((i) => i.params.section).sort()).toEqual(['assignments', 'company', 'employees', 'forbiddenShifts', 'nonEmployees']);
    expect(result.data).toEqual(dataSchema.parse({}));
  });

  it('keeps unknown top-level keys apart from the header', () => {
    const result = sanitizeData({ updatedAt: 'x', version: '1', schemaVersion: 1, custom: { a: [1] }, employees: [] });
    expect(result.extra).toEqual({ custom: { a: [1] } });
  });

  it('is idempotent: sanitized data is valid and a second pass changes nothing', () => {
    const raw = {
      employees: [e('a', { partnerId: 'x', maxInRow: -1 }), e('a'), { id: 'z' }],
      assignments: { bad: [], '2026-12-01:day': [{ employeeId: 'q', source: 'auto' }] },
      company: { fairnessWeight: -5 },
    };
    const first = sanitizeData(raw);
    const second = sanitizeData(first.data);
    expect(second.items).toEqual([]);
    expect(second.data).toEqual(first.data);
  });
});
