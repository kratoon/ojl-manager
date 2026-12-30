import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EmployeeForm } from '../src/components/EmployeeForm';
import { PreviewBar } from '../src/components/calendar/PreviewBar';
import { dataSchema } from '../src/data/schema';
import { I18nProvider } from '../src/i18n/I18nProvider';
import type { Conflict } from '../src/schedule/conflicts';

const employees = dataSchema.parse({ employees: [{ id: 'a', name: 'Anna' }, { id: 'b', name: 'Bára' }] }).employees;
const saved: Conflict[] = [
  { shift: { date: '2099-12-07', part: 'day' }, employeeId: 'a', reasons: ['vacation'], source: 'manual' },
  { shift: { date: '2099-12-08', part: 'night' }, employeeId: 'b', reasons: ['vacation'], source: 'auto' },
];

const render = (conflicts: Conflict[]) =>
  renderToString(
    <I18nProvider>
      <PreviewBar
        groups={[employees]}
        months={[]}
        changed={1}
        unfilled={[]}
        conflicts={conflicts}
        startAt={{ date: '2026-11-16', part: 'day' }}
        minStart={{ date: '2026-11-16', part: 'day' }}
        canRegenerate
        today="2026-11-15"
        onRegenerate={() => {}}
        onApply={() => {}}
        onDiscard={() => {}}
      />
    </I18nProvider>,
  );

describe('preview bar', () => {
  it('shows the conflicts left in the preview, and the regenerate options', () => {
    const html = render(saved);
    expect(html).toContain('Konflikty: 2');
    expect(html).toContain('Konflikty v náhledu');
    expect(html).toContain('Přegenerovat náhled');
    expect(html).toContain('Anna');
    expect(html).toContain('Bára');
    expect(html).not.toContain('Nahradit i zamčené');
  });

  it('explains the start and what stays unchanged', () => {
    const html = render(saved);
    expect(html).toContain('Začít od směny');
    expect(html).toContain('Nejdříve od zítřejší denní směny');
    expect(html).not.toContain('Začátek nesmí být dříve');
  });

  it('says so when nothing is left', () => {
    const html = render([]);
    expect(html).toContain('Konflikty: 0');
    expect(html).toContain('V kalendáři nejsou žádné konflikty.');
  });
});

describe('role in the forms and totals', () => {
  it('offers Shop and Snack on the extended employee form, preselected', () => {
    const html = renderToString(
      <I18nProvider>
        <EmployeeForm extended role="snack" employee={employees[0]} others={[]} onSubmit={async () => {}} onCancel={() => {}} />
      </I18nProvider>,
    );
    expect(html).toContain('Role v páru');
    expect(html).toMatch(/<option value="shop">Shop<\/option>/);
    expect(html).toMatch(/<option value="snack" selected="">Snack<\/option>/);
  });

  it('keeps the groups in column order and marks where a pair starts', () => {
    const a = { id: 'a', name: 'Anna' };
    const b = { id: 'b', name: 'Bára' };
    const html = renderToString(
      <I18nProvider>
        <PreviewBar
          groups={[[b, a], [{ id: 'c', name: 'Cyril' }]]}
          months={[{ key: '2026-11', label: 'listopad', counts: {} }]}
          changed={0}
          unfilled={[]}
          conflicts={[]}
          startAt={{ date: '2026-11-16', part: 'day' }}
          minStart={{ date: '2026-11-16', part: 'day' }}
          canRegenerate
          today="2026-11-15"
          onRegenerate={() => {}}
          onApply={() => {}}
          onDiscard={() => {}}
        />
      </I18nProvider>,
    );
    const head = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    expect(head.indexOf('Bára')).toBeLessThan(head.indexOf('Anna'));
    expect(head.indexOf('Anna')).toBeLessThan(head.indexOf('Cyril'));
    expect(head.match(/preview__group-start/g)).toHaveLength(2);
  });
});
