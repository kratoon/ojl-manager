// Versioned data file (ADR-e895414).
//
// The file carries an integer `schemaVersion`. A file without it is version 1 (every file written before
// versioning). On load the raw JSON runs through the migrations below, in order, before it is validated.
//
// Changing the data model? Ask: can an old file still be read as it is?
// - Additive (new optional field, or a field with a zod default): nothing to do, keep the version.
// - Anything else (rename, removal, new meaning or format of a field): bump CURRENT_SCHEMA_VERSION to N+1,
//   add `{ from: N, migrate }` to `migrations` below (pure, on the raw JSON), add a migration test and a
//   `tests/fixtures/vN-*.json` file with the old shape (the fixture test fails without it).
// What is still invalid afterwards is repaired or dropped by sanitize.ts, never rejected.

/**
 * The schema version this app reads and writes.
 *
 * It is 1 because no released change so far needed a real migration: every change was additive (a new field
 * with a zod default) or handled inside the schema (`firstName`/`lastName` -> `name`, a single assignment ->
 * a list, the weights scale). Those stay in schema.ts and keep working for version 1 files. The first change
 * that is not additive (rename, removal, a new meaning of a field) bumps this to 2 and adds migration 1 -> 2.
 */
export const CURRENT_SCHEMA_VERSION = 1;

export type RawData = Record<string, unknown>;

export interface Migration {
  /** Version this migration reads. It produces `from + 1`. */
  from: number;
  /** Pure: returns a new object, never mutates the input. Must tolerate sloppy input (it is not validated yet). */
  migrate(raw: RawData): RawData;
}

/** Ordered by `from`, with no gaps: migrations[i].from === i + 1. */
export const migrations: Migration[] = [];

export interface AppliedMigration {
  from: number;
  to: number;
}

/** Applies every migration from `fromVersion` up to `target`, in order. */
export function runMigrations(
  raw: RawData,
  fromVersion: number,
  list: readonly Migration[] = migrations,
  target: number = CURRENT_SCHEMA_VERSION,
): { raw: RawData; applied: AppliedMigration[] } {
  const applied: AppliedMigration[] = [];
  let current = raw;
  for (let v = fromVersion; v < target; v++) {
    const step = list.find((m) => m.from === v);
    if (!step) throw new Error(`missing migration from schema version ${v}`);
    current = step.migrate(current);
    applied.push({ from: v, to: v + 1 });
  }
  return { raw: current, applied };
}

/** The version of a raw file: a missing or invalid `schemaVersion` means 1. `valid` is false when it was present but unusable. */
export function readSchemaVersion(raw: RawData): { version: number; valid: boolean } {
  const v = raw.schemaVersion;
  if (v === undefined) return { version: 1, valid: true };
  if (typeof v === 'number' && Number.isInteger(v) && v >= 1) return { version: v, valid: true };
  return { version: 1, valid: false };
}
