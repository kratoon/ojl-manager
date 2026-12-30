import { useState, type FormEvent } from 'react';
import { employeeSchema, type Employee } from '../data/schema';
import { useT } from '../i18n/I18nProvider';
import type { Role } from '../schedule/roles';
import type { Shift } from '../schedule/shift';
import { ShiftField } from './ShiftField';

interface EmployeeFormProps {
  employee?: Employee;
  /** Show scheduling fields (first/last shift, overrides). Names only otherwise. Time off has its own table. */
  extended?: boolean;
  /** Role to show for an existing employee: the stored one, or the one derived for old files (extended form only). */
  role?: Role;
  /** Everybody else, to pick a pair from (extended form only). */
  others?: Employee[];
  onSubmit(employee: Employee): Promise<void>;
  onCancel(): void;
}

/** Shared by the create modal and the edit page. */
export function EmployeeForm({ employee, extended = false, role: initialRole, others = [], onSubmit, onCancel }: EmployeeFormProps) {
  const t = useT();
  const [name, setName] = useState(employee?.name ?? '');
  const [firstShift, setFirstShift] = useState<Shift | undefined>(employee?.firstShift);
  const [lastShift, setLastShift] = useState<Shift | undefined>(employee?.lastShift);
  const [partnerId, setPartnerId] = useState(employee?.partnerId ?? '');
  const [role, setRole] = useState<Role>(initialRole ?? employee?.role ?? 'shop');
  const [maxInRow, setMaxInRow] = useState(employee?.maxInRow?.toString() ?? '');
  const [allowMixedPair, setAllowMixedPair] = useState(employee?.allowMixedPair ?? false);
  const [error, setError] = useState(false);

  async function handle(e: FormEvent) {
    e.preventDefault();
    // Spread the existing employee so nothing this form does not edit is lost.
    const candidate = {
      ...employee,
      id: employee?.id ?? crypto.randomUUID(),
      name,
      ...(extended && {
        partnerId: partnerId || undefined,
        role,
        firstShift,
        lastShift,
        maxInRow: maxInRow === '' ? undefined : Number(maxInRow),
        allowMixedPair,
      }),
    };
    const parsed = employeeSchema.safeParse(candidate);
    if (!parsed.success) return setError(true);
    try {
      await onSubmit(parsed.data);
    } catch {
      setError(true);
    }
  }

  return (
    <form className="form" onSubmit={handle}>
      <label className="field">
        <span>{t.employees.name}</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>

      {extended && (
        <>
          <label className="field">
            <span>{t.employees.partner}</span>
            <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">{t.employees.noPartner}</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <span className="hint">{t.employees.partnerHint}</span>
          </label>
          <label className="field">
            <span>{t.employees.role}</span>
            <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="shop">{t.employees.roleShop}</option>
              <option value="snack">{t.employees.roleSnack}</option>
            </select>
            <span className="hint">{t.employees.roleHint}</span>
          </label>
          <ShiftField label={t.employees.firstShift} value={firstShift} onChange={setFirstShift} />
          <ShiftField label={t.employees.lastShift} value={lastShift} onChange={setLastShift} />

          <label className="field">
            <span>{t.employees.maxInRow}</span>
            <input type="number" min={1} step={1} value={maxInRow} onChange={(e) => setMaxInRow(e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={allowMixedPair} onChange={(e) => setAllowMixedPair(e.target.checked)} />
            <span>{t.employees.allowMixedPair}</span>
          </label>
        </>
      )}

      {error && (
        <p role="alert" className="error">
          {t.employees.saveError}
        </p>
      )}
      <div className="form__actions">
        <button type="button" className="button" onClick={onCancel}>
          {t.common.cancel}
        </button>
        <button type="submit" className="button button--primary">
          {t.common.save}
        </button>
      </div>
    </form>
  );
}

