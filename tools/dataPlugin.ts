import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { CURRENT_SCHEMA_VERSION } from '../src/data/migrations.ts';
import { dataKeys, dataSchema, emptyData } from '../src/data/schema.ts';

const MAX_BYTES = 1_000_000;

function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin requests may omit it
  try {
    const { hostname } = new URL(origin);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BYTES) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Dev-server-only API that reads/writes the gitignored data/local.json (ADR-514da88).
 * It does not exist in the production build, so it never ships to GitHub Pages.
 */
export function localDataPlugin(): Plugin {
  const dir = join(process.cwd(), 'data');
  const local = join(dir, 'local.json');

  return {
    name: 'local-data-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/data', async (req, res) => {
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(body));
        };
        try {
          if (!originAllowed(req)) return send(403, { error: 'forbidden origin' });
          if (req.method === 'GET') {
            // Sent as it is: the app migrates and sanitizes it and tells the user what changed.
            return send(200, existsSync(local) ? JSON.parse(await readFile(local, 'utf8')) : emptyData);
          }
          if (req.method === 'PUT') {
            const data = dataSchema.parse(JSON.parse(await readBody(req)));
            const existing: Record<string, unknown> = existsSync(local) ? JSON.parse(await readFile(local, 'utf8')) : {};
            const existingVersion = typeof existing.schemaVersion === 'number' ? existing.schemaVersion : 1;
            // Never overwrite a file from a newer schema: this app would drop what it does not know.
            if (existingVersion > CURRENT_SCHEMA_VERSION) return send(409, { error: 'file is from a newer schema' });
            // Keep header keys and keys this app does not know; the data itself is replaced.
            const kept = Object.fromEntries(Object.entries(existing).filter(([k]) => !dataKeys.includes(k)));
            await mkdir(dir, { recursive: true });
            const tmp = `${local}.tmp`;
            await writeFile(tmp, `${JSON.stringify({ ...kept, schemaVersion: CURRENT_SCHEMA_VERSION, ...data }, null, 2)}\n`);
            await rename(tmp, local);
            return send(200, { ok: true });
          }
          return send(405, { error: 'method not allowed' });
        } catch {
          return send(400, { error: 'invalid request or data' });
        }
      });
    },
  };
}
