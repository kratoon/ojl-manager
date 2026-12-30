import { z } from 'zod';
import { CURRENT_SCHEMA_VERSION, readSchemaVersion, runMigrations, type AppliedMigration, type RawData } from './migrations.ts';
import { sanitizeData, type SanitizeItem } from './sanitize.ts';
import { dataSchema, type Data } from './schema.ts';

const pad = (n: number) => String(n).padStart(2, '0');

/** `rozvrh-smen-DD-MM-YYYY-HHmmss.json` in local time (ADR-112163d). */
export function dataFileName(date: Date): string {
  const day = `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `rozvrh-smen-${day}-${time}.json`;
}

/** Who wrote the file and when. Files from before this header existed have neither. */
export interface FileMeta {
  /** ISO timestamp of the save. */
  updatedAt?: string;
  /** App version (package.json) that wrote the file. */
  version?: string;
}

const metaSchema = z.object({
  updatedAt: z.string().optional().catch(undefined),
  version: z.string().optional().catch(undefined),
});

/**
 * Serializes the data with `updatedAt`, `version` and `schemaVersion` as the first keys. `extra` holds the
 * top-level keys the app does not know (from the file that was opened): they are written back unchanged.
 */
export function serializeData(data: Data, meta: Required<FileMeta>, extra: RawData = {}): string {
  const body = {
    updatedAt: meta.updatedAt,
    version: meta.version,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    ...extra,
    ...dataSchema.parse(data),
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

/** A data file after migration and sanitizing. */
export interface LoadedFile {
  data: Data;
  meta: FileMeta;
  /** `schemaVersion` of the file as it was read (1 when missing). */
  schemaVersion: number;
  /** The file is from a newer schema than this app: saving it would drop what the app does not know. */
  newerSchema: boolean;
  migrations: AppliedMigration[];
  sanitized: SanitizeItem[];
  /** Top-level keys the app does not know, to be written back on save. */
  extra: RawData;
}

/**
 * Loads a parsed JSON value: migrations first, then sanitizing (invalid entries are repaired or dropped, not
 * rejected). Throws only when `json` is not an object.
 */
export function loadData(json: unknown): LoadedFile {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new Error('data file is not an object');
  const raw = json as RawData;
  const { version, valid } = readSchemaVersion(raw);
  const newerSchema = version > CURRENT_SCHEMA_VERSION;
  // A newer file is not migrated (this app cannot know how); it is only read as far as it understands it.
  const migrated = newerSchema ? { raw, applied: [] } : runMigrations(raw, version);
  const { data, extra, items } = sanitizeData(migrated.raw);
  const sanitized: SanitizeItem[] = valid ? items : [{ code: 'schemaVersionInvalid', params: {} }, ...items];
  return {
    data,
    meta: metaSchema.parse(raw),
    schemaVersion: version,
    newerSchema,
    migrations: migrated.applied,
    sanitized,
    extra,
  };
}

/** Parses the text of a data file. Throws when it is not JSON or not an object; anything else is repaired. */
export function parseDataFile(text: string): LoadedFile {
  return loadData(JSON.parse(text));
}

/** Compares `major.minor.patch` versions (a pre-release suffix is ignored). Negative when a < b. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split('-')[0]!.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export type FileWarning =
  | { kind: 'newerVersion'; version: string }
  | { kind: 'olderFile' }
  | { kind: 'newerSchema'; schemaVersion: number }
  | { kind: 'migrated'; from: number; to: number }
  | { kind: 'sanitized'; items: SanitizeItem[] };

/** Notices about what loading changed: migrations that ran, a newer schema, repaired or dropped entries. */
export function loadWarnings(file: Pick<LoadedFile, 'newerSchema' | 'schemaVersion' | 'migrations' | 'sanitized'>): FileWarning[] {
  const warnings: FileWarning[] = [];
  if (file.newerSchema) warnings.push({ kind: 'newerSchema', schemaVersion: file.schemaVersion });
  const first = file.migrations[0];
  const last = file.migrations[file.migrations.length - 1];
  if (first && last) warnings.push({ kind: 'migrated', from: first.from, to: last.to });
  if (file.sanitized.length > 0) warnings.push({ kind: 'sanitized', items: file.sanitized });
  return warnings;
}

/**
 * Warnings (never errors) for a file that is about to replace the loaded data:
 * written by a newer app version, or saved earlier than the data currently loaded.
 */
export function fileWarnings(meta: FileMeta, appVersion: string, loadedUpdatedAt?: string): FileWarning[] {
  const warnings: FileWarning[] = [];
  if (meta.version && compareVersions(meta.version, appVersion) > 0) {
    warnings.push({ kind: 'newerVersion', version: meta.version });
  }
  if (meta.updatedAt && loadedUpdatedAt && meta.updatedAt < loadedUpdatedAt) {
    warnings.push({ kind: 'olderFile' });
  }
  return warnings;
}
