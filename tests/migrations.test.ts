import { describe, expect, it } from 'vitest';
import { loadData } from '../src/data/dataFile';
import { CURRENT_SCHEMA_VERSION, migrations, readSchemaVersion, runMigrations, type Migration } from '../src/data/migrations';

const log: string[] = [];
const step = (from: number): Migration => ({
  from,
  migrate: (raw) => {
    log.push(`${from}->${from + 1}`);
    return { ...raw, trail: [...((raw.trail as string[] | undefined) ?? []), from] };
  },
});

describe('runMigrations', () => {
  it('applies the migrations in order, from the file version up to the target', () => {
    log.length = 0;
    const list = [step(3), step(1), step(2)]; // order in the list does not matter, `from` does
    const result = runMigrations({ a: 1 }, 1, list, 4);
    expect(log).toEqual(['1->2', '2->3', '3->4']);
    expect(result.raw).toEqual({ a: 1, trail: [1, 2, 3] });
    expect(result.applied).toEqual([
      { from: 1, to: 2 },
      { from: 2, to: 3 },
      { from: 3, to: 4 },
    ]);
  });

  it('starts at the version of the file', () => {
    log.length = 0;
    runMigrations({}, 3, [step(1), step(2), step(3)], 4);
    expect(log).toEqual(['3->4']);
  });

  it('does nothing for a file that is current, and does not mutate the input', () => {
    const input = { a: 1 };
    const result = runMigrations(input, 2, [step(1)], 2);
    expect(result.applied).toEqual([]);
    expect(result.raw).toBe(input);
    runMigrations(input, 1, [step(1)], 2);
    expect(input).toEqual({ a: 1 });
  });

  it('fails clearly when a migration is missing', () => {
    expect(() => runMigrations({}, 1, [step(1), step(3)], 4)).toThrow('missing migration from schema version 2');
  });
});

describe('readSchemaVersion', () => {
  it('treats a missing version as 1', () => {
    expect(readSchemaVersion({})).toEqual({ version: 1, valid: true });
    expect(readSchemaVersion({ schemaVersion: 2 })).toEqual({ version: 2, valid: true });
  });

  it('treats an unusable version as 1 and says so', () => {
    for (const bad of ['2', 0, -1, 1.5, null, {}]) {
      expect(readSchemaVersion({ schemaVersion: bad })).toEqual({ version: 1, valid: false });
    }
  });
});

describe('the real migration list', () => {
  it('has one migration per version step, without gaps', () => {
    expect(migrations.map((m) => m.from)).toEqual(Array.from({ length: CURRENT_SCHEMA_VERSION - 1 }, (_, i) => i + 1));
  });

  it('is reported by loadData for a file from an older version', () => {
    // A synthetic "older" file: only meaningful once CURRENT_SCHEMA_VERSION is above 1.
    const file = loadData({ schemaVersion: 1, employees: [] });
    expect(file.migrations).toHaveLength(CURRENT_SCHEMA_VERSION - 1);
    expect(file.schemaVersion).toBe(1);
  });
});

describe('newer schema', () => {
  const raw = { schemaVersion: CURRENT_SCHEMA_VERSION + 1, futureThing: { a: 1 }, employees: [{ id: 'e1', name: 'A' }] };

  it('is detected, not migrated, and its unknown keys are kept', () => {
    const file = loadData(raw);
    expect(file.newerSchema).toBe(true);
    expect(file.schemaVersion).toBe(CURRENT_SCHEMA_VERSION + 1);
    expect(file.migrations).toEqual([]);
    expect(file.extra).toEqual({ futureThing: { a: 1 } });
    expect(file.data.employees).toHaveLength(1);
  });

  it('is not flagged for the current version or older', () => {
    expect(loadData({ schemaVersion: CURRENT_SCHEMA_VERSION }).newerSchema).toBe(false);
    expect(loadData({}).newerSchema).toBe(false);
  });
});
