import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { ShiftDialog } from '../src/components/calendar/ShiftDialog';
import { ShiftTile } from '../src/components/calendar/ShiftTile';
import { parseDataFile, serializeData } from '../src/data/dataFile';
import { dataSchema, TEMPORARY_ID } from '../src/data/schema';
import { buildCalendarPdf } from '../src/export/calendarPdf';
import { I18nProvider } from '../src/i18n/I18nProvider';
import { labels } from '../src/i18n/labels';
import { generate } from '../src/schedule/generator';
import { setMonthLock, shiftsOf, type Assignments } from '../src/schedule/locks';
import type { Shift } from '../src/schedule/shift';

const sh = (date: string, part: 'day' | 'night' = 'day'): Shift => ({ date, part });
const jana = { id: 'n1', name: 'Jana Brigádníková' };
const named = { employeeId: 'n1', source: 'manual' as const };
const team = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Employee ${i + 1}`, partnerId: `e${i % 2 === 0 ? i + 2 : i}` }));

describe('named brigádník in the data file', () => {
  it('loads an older file without nonEmployees as an empty list', () => {
    expect(dataSchema.parse({ employees: [{ id: 'a', name: 'A' }] }).nonEmployees).toEqual([]);
  });

  it('is saved and loaded again', () => {
    const data = dataSchema.parse({ nonEmployees: [jana], assignments: { '2026-12-01:day': [named] } });
    const text = serializeData(data, { updatedAt: '2026-12-01T00:00:00Z', version: '1.0.0' });
    expect(parseDataFile(text).data.nonEmployees).toEqual([jana]);
  });

  it('needs a name, a unique id that is not an employee id, and is always locked', () => {
    expect(dataSchema.safeParse({ nonEmployees: [{ id: 'n1', name: ' ' }] }).success).toBe(false);
    expect(dataSchema.safeParse({ nonEmployees: [{ id: TEMPORARY_ID, name: 'X' }] }).success).toBe(false);
    expect(dataSchema.safeParse({ nonEmployees: [jana, jana] }).success).toBe(false);
    expect(dataSchema.safeParse({ employees: [{ id: 'n1', name: 'E' }], nonEmployees: [jana] }).success).toBe(false);
    const auto = { employeeId: 'n1', source: 'auto' };
    expect(dataSchema.safeParse({ nonEmployees: [jana], assignments: { '2026-12-01:day': [auto] } }).success).toBe(false);
  });
});

describe('named brigádník and the generator', () => {
  const range = { from: sh('2026-11-02'), to: sh('2026-12-27', 'night') };

  it('is kept on regenerate and takes one seat', () => {
    const data = dataSchema.parse({ employees: team(8), nonEmployees: [jana], assignments: { '2026-11-10:day': [named] } });
    const { assignments, unfilled } = generate({ data, range, startAt: range.from });
    expect(unfilled).toEqual([]);
    const day = assignments['2026-11-10:day'] ?? [];
    expect(day).toHaveLength(2);
    expect(day.filter((a) => a.employeeId === 'n1')).toEqual([named]);
  });
});

describe('named brigádník and locks', () => {
  const base = (): Assignments => ({ '2026-12-01:day': [named, { employeeId: 'a', source: 'manual' }] });

  it('stays locked when the month is unlocked', () => {
    const next = setMonthLock(base(), '2026-12', false, new Set(['n1']));
    expect(next['2026-12-01:day']).toEqual([named, { employeeId: 'a', source: 'auto' }]);
  });

  it('lists the shifts it is assigned to', () => {
    expect(shiftsOf({ ...base(), '2026-12-02:night': [named] }, 'n1')).toEqual(['2026-12-01:day', '2026-12-02:night']);
    expect(shiftsOf(base(), 'zzz')).toEqual([]);
  });
});

describe('named brigádník in the UI', () => {
  const data = dataSchema.parse({ employees: [{ id: 'a', name: 'Hanka' }], nonEmployees: [jana], assignments: { '2026-12-01:day': [named] } });

  it('is shown on the tile by name, in italics', () => {
    const html = renderToString(
      <I18nProvider>
        <ShiftTile part="day" seats={2} closed={false} changed={false} entries={[{ assignment: named, employee: undefined, nonEmployee: jana, warnings: [] }]} />
      </I18nProvider>,
    );
    expect(html).toContain('Jana Brigádníková');
    expect(html).toContain('slot__name--temporary');
  });

  it('is listed in the picklist after the employees, behind the anonymous option', () => {
    const html = renderToString(
      <I18nProvider>
        <ShiftDialog shift={sh('2026-12-02')} data={data} onSave={async () => {}} onClose={() => {}} />
      </I18nProvider>,
    );
    const at = (text: string) => html.indexOf(`>${text}</option>`);
    expect(at('Hanka')).toBeGreaterThan(at('— Brigádník —'));
    expect(at('Jana Brigádníková')).toBeGreaterThan(at('Hanka'));
  });
});

describe('named brigádník in the PDF', () => {
  it('renders with its totals', async () => {
    const file = (n: string, style = 'normal') => new Uint8Array(readFileSync(`node_modules/@fontsource/open-sans/files/open-sans-${n}-${style}.woff`));
    const data = dataSchema.parse({ employees: [{ id: 'a', name: 'A' }], nonEmployees: [jana], assignments: { '2026-12-01:day': [named] } });
    const bytes = await buildCalendarPdf(
      { months: [{ year: 2026, month: 11 }], data, locale: 'cs', labels: labels.cs, today: new Date(2026, 10, 14) },
      { latinRegular: file('latin-400'), latinExtRegular: file('latin-ext-400'), latinBold: file('latin-700'), latinExtBold: file('latin-ext-700'), latinBoldItalic: file('latin-700', 'italic'), latinExtBoldItalic: file('latin-ext-700', 'italic') },
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
});
