import { loadData, loadWarnings, type FileWarning } from './dataFile';
import type { RawData } from './migrations';
import { dataSchema, emptyData, type Data } from './schema';

/** What loading a file changed or could not understand, for the notice and the save guard. */
export interface LoadInfo {
  warnings: FileWarning[];
  /** Top-level keys the app does not know, written back on save. */
  extra: RawData;
  /** The file is from a newer schema: saving is blocked so nothing is dropped silently. */
  newerSchema: boolean;
}

/** Storage backend for app data (ADR-514da88, ADR-112163d). */
export interface DataStore {
  /** True when saved data survives a page reload. In-memory data is lost, so the user must download it. */
  readonly persistent: boolean;
  load(): Promise<Data>;
  /** Set by `load` when the stored data was migrated, repaired or is from a newer schema. */
  readonly loadInfo?: LoadInfo;
  save(data: Data): Promise<void>;
}

/** Talks to the dev-server-only local data API (data/local.json). Used by `npm run dev` only. */
export class LocalApiDataStore implements DataStore {
  readonly persistent = true;
  loadInfo?: LoadInfo;

  constructor(private readonly url = `${import.meta.env.BASE_URL}api/data`) {}

  async load(): Promise<Data> {
    const res = await fetch(this.url);
    if (!res.ok) throw new Error(`load failed: ${res.status}`);
    const file = loadData(await res.json());
    this.loadInfo = { warnings: loadWarnings(file), extra: file.extra, newerSchema: file.newerSchema };
    return file.data;
  }

  async save(data: Data): Promise<void> {
    const res = await fetch(this.url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(dataSchema.parse(data)),
    });
    if (!res.ok) throw new Error(`save failed: ${res.status}`);
  }
}

/**
 * Keeps data in memory only (ADR-112163d). Nothing is persisted: the user opens a data file
 * from their PC and downloads it again to keep changes.
 */
export class MemoryDataStore implements DataStore {
  readonly persistent = false;

  constructor(private data: Data = emptyData) {}

  async load(): Promise<Data> {
    return this.data;
  }

  async save(data: Data): Promise<void> {
    this.data = dataSchema.parse(data);
  }
}
