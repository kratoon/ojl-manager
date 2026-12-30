import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadWarnings, parseDataFile, serializeData } from '../src/data/dataFile';
import { CURRENT_SCHEMA_VERSION } from '../src/data/migrations';
import { resolveRoles } from '../src/schedule/roles';

const dir = join(import.meta.dirname, 'fixtures');
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const load = (name: string) => parseDataFile(read(name));

describe('data file fixtures (one per released shape)', () => {
  it('has a fixture for every schema version up to the current one', () => {
    const files = readdirSync(dir);
    for (let v = 1; v <= CURRENT_SCHEMA_VERSION; v++) {
      expect(files.some((f) => f.startsWith(`v${v}-`)), `add a tests/fixtures/v${v}-*.json file for schema version ${v}`).toBe(true);
    }
  });

  it('every non-broken fixture loads without any change being reported', () => {
    for (const name of readdirSync(dir).filter((f) => /^v\d+-/.test(f) && !f.includes('broken'))) {
      const file = load(name);
      expect(file.sanitized, name).toEqual([]);
      expect(file.newerSchema, name).toBe(false);
    }
  });

  it('first release: first and last name become one name', () => {
    const file = load('v1-first-release.json');
    expect(file.schemaVersion).toBe(1);
    expect(file.meta).toEqual({});
    expect(file.data.employees.map((e) => [e.id, e.name])).toEqual([
      ['e1', 'Jana Nováková'],
      ['e2', 'Petr Svoboda'],
    ]);
    expect(file.data.nonEmployees).toEqual([]);
  });

  it('schedule era: a single assignment becomes a list and the weights scale is raised once', () => {
    const { data } = load('v1-schedule-era.json');
    expect(data.assignments['2026-12-01:day']).toEqual([{ employeeId: 'e1', source: 'manual' }]);
    expect(data.company).toMatchObject({ weightsVersion: 2, fairnessWeight: 20, kindBalanceWeight: 10, pattern: { weight: 40 } });
    expect(data.employees[0]?.vacations).toHaveLength(1);
    expect(data.employees[0]?.role).toBeUndefined();
    expect(Object.fromEntries(resolveRoles(data.employees))).toEqual({ e1: 'shop', e2: 'snack', e3: 'shop' });
  });

  it('with header: header is read, current weights are not scaled again', () => {
    const file = load('v1-with-header.json');
    expect(file.meta).toEqual({ updatedAt: '2026-11-30T10:00:00.000Z', version: '0.2.0' });
    expect(file.data.company.fairnessWeight).toBe(20);
    expect(file.data.company.workingDays).toEqual(['MON', 'TUE', 'WED', 'THU', 'FRI']);
    expect(file.data.assignments['2026-12-01:day']).toHaveLength(2);
    expect(file.data.forbiddenShifts).toHaveLength(1);
  });

  it('with roles and a named brigádník: loads as it is', () => {
    const { data } = load('v1-with-roles-and-brigadnik.json');
    expect(data.employees.map((e) => e.role)).toEqual(['shop', 'snack']);
    expect(data.nonEmployees).toEqual([{ id: 'n1', name: 'Karel Brigádník' }]);
    expect(data.assignments['2026-12-01:day']).toHaveLength(2);
  });

  it('saving writes schemaVersion and loads back to the same data', () => {
    for (const name of ['v1-first-release.json', 'v1-schedule-era.json', 'v1-with-header.json', 'v1-with-roles-and-brigadnik.json']) {
      const first = load(name);
      const text = serializeData(first.data, { updatedAt: '2027-01-01T00:00:00.000Z', version: '1.0.0' });
      expect(JSON.parse(text).schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      const again = parseDataFile(text);
      expect(again.data, name).toEqual(first.data);
      expect(again.sanitized, name).toEqual([]);
    }
  });

  it('a deliberately broken file loads, with a report', () => {
    const file = load('v1-broken.json');
    const codes = file.sanitized.map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining([
      'employeeDropped',
      'vacationDropped',
      'partnerReset',
      'rolesRepaired',
      'nonEmployeeDropped',
      'assignmentKeyDropped',
      'assignmentDropped',
      'assignmentLocked',
      'forbiddenShiftDropped',
      'companyFieldReset',
    ]));
    expect(loadWarnings(file).map((w) => w.kind)).toEqual(['sanitized']);
    expect(file.data.employees.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(file.extra).toEqual({ note: 'unknown key kept' });
  });

  it('a newer-schema file keeps its unknown keys through save', () => {
    const file = load('newer-schema.json');
    expect(file.newerSchema).toBe(true);
    expect(file.extra).toEqual({ futureThing: { a: 1 } });
    const body = JSON.parse(serializeData(file.data, { updatedAt: 'x', version: 'y' }, file.extra));
    expect(body.futureThing).toEqual({ a: 1 });
  });
});
