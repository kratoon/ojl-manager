import { useState, type FormEvent } from 'react';
import { EmployeeForm } from '../components/EmployeeForm';
import { Modal } from '../components/Modal';
import { RowActionsMenu } from '../components/RowActionsMenu';
import { useData } from '../data/DataProvider';
import { nonEmployeeSchema, type Employee, type NonEmployee } from '../data/schema';
import { useT } from '../i18n/I18nProvider';
import { usePermissions } from '../permissions/PermissionsProvider';
import { shiftsOf } from '../schedule/locks';
import { resolveRoles } from '../schedule/roles';
import { href } from '../router';

function CreateEmployeeDialog({ onSubmit, onClose }: { onSubmit(employee: Employee): Promise<void>; onClose(): void }) {
  const t = useT();
  return (
    <Modal title={t.employees.createTitle} onClose={onClose}>
      <EmployeeForm onSubmit={onSubmit} onCancel={onClose} />
    </Modal>
  );
}

/** Name-only form for a named brigádník (create and rename). */
function NonEmployeeDialog({ nonEmployee, onSubmit, onClose }: { nonEmployee?: NonEmployee; onSubmit(value: NonEmployee): Promise<void>; onClose(): void }) {
  const t = useT();
  const [name, setName] = useState(nonEmployee?.name ?? '');
  const [error, setError] = useState(false);
  async function handle(e: FormEvent) {
    e.preventDefault();
    const parsed = nonEmployeeSchema.safeParse({ id: nonEmployee?.id ?? crypto.randomUUID(), name });
    if (!parsed.success) return setError(true);
    try {
      await onSubmit(parsed.data);
    } catch {
      setError(true);
    }
  }
  return (
    <Modal title={nonEmployee ? t.employees.nonEmployeeEditTitle : t.employees.nonEmployeeCreateTitle} onClose={onClose}>
      <form className="form" onSubmit={handle}>
        <label className="field">
          <span>{t.employees.name}</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {error && (
          <p role="alert" className="error">
            {t.employees.nonEmployeeSaveError}
          </p>
        )}
        <div className="form__actions">
          <button type="button" className="button" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button type="submit" className="button button--primary">
            {t.common.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function EmployeesPage() {
  const t = useT();
  const { can } = usePermissions();
  const { state, save } = useData();
  const [creating, setCreating] = useState(false);
  // undefined: closed; null: adding a named brigádník; a value: renaming it.
  const [editingNamed, setEditingNamed] = useState<NonEmployee | null | undefined>(undefined);
  const [blocked, setBlocked] = useState<number | null>(null);
  const canEdit = can('employees:edit');

  if (state.status === 'loading') return <p>{t.common.loading}</p>;
  if (state.status === 'error') {
    return (
      <p role="alert" className="error">
        {t.employees.loadError}
      </p>
    );
  }

  const { data } = state;
  const roleOf = resolveRoles(data.employees);
  const partnerName = (employee: Employee) => {
    const partner = data.employees.find((e) => e.id === employee.partnerId);
    return partner?.name ?? '';
  };
  const create = async (employee: Employee) => {
    await save({ ...data, employees: [...data.employees, employee] });
    setCreating(false);
  };
  const remove = async (employee: Employee) => {
    if (!window.confirm(t.employees.deleteConfirm)) return;
    // Drop everything that refers to the removed employee.
    const assignments = Object.fromEntries(
      Object.entries(data.assignments)
        .map(([key, list]) => [key, list.filter((a) => a.employeeId !== employee.id)] as const)
        .filter(([, list]) => list.length > 0),
    );
    const forbiddenShifts = data.forbiddenShifts.filter((f) => f.employeeId !== employee.id);
    const employees = data.employees
      .filter((e) => e.id !== employee.id)
      .map((e) => (e.partnerId === employee.id ? { ...e, partnerId: undefined } : e));
    await save({ ...data, employees, assignments, forbiddenShifts });
  };

  const saveNamed = async (value: NonEmployee) => {
    const exists = data.nonEmployees.some((n) => n.id === value.id);
    const nonEmployees = exists ? data.nonEmployees.map((n) => (n.id === value.id ? value : n)) : [...data.nonEmployees, value];
    await save({ ...data, nonEmployees });
    setEditingNamed(undefined);
  };
  const removeNamed = async (value: NonEmployee) => {
    // A brigádník that is on a shift cannot be removed: it would leave a nameless seat.
    const used = shiftsOf(data.assignments, value.id).length;
    if (used > 0) return setBlocked(used);
    setBlocked(null);
    if (!window.confirm(t.employees.nonEmployeeDeleteConfirm)) return;
    await save({ ...data, nonEmployees: data.nonEmployees.filter((n) => n.id !== value.id) });
  };

  return (
    <section>
      <div className="page-header">
        <h1>{t.employees.title}</h1>
        {canEdit && (
          <button type="button" className="button button--primary" onClick={() => setCreating(true)}>
            {t.employees.add}
          </button>
        )}
      </div>
      {data.employees.length === 0 ? (
        <p>{t.employees.empty}</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.employees.name}</th>
                <th scope="col">{t.employees.partner}</th>
                <th scope="col">{t.employees.role}</th>
                {canEdit && (
                  <th scope="col" className="table__actions">
                    <span className="sr-only">{t.common.actions}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {data.employees.map((employee) => (
                <tr key={employee.id}>
                  <td>
                    {canEdit ? (
                      <a className="table-link" href={href({ name: 'employee', id: employee.id })}>
                        {employee.name}
                      </a>
                    ) : (
                      employee.name
                    )}
                  </td>
                  <td>{partnerName(employee)}</td>
                  <td>{roleOf.get(employee.id) === 'snack' ? t.employees.roleSnack : t.employees.roleShop}</td>
                  {canEdit && (
                    <td className="table__actions">
                      <RowActionsMenu
                        actions={[
                          { key: 'edit', icon: 'edit', label: t.common.edit, onSelect: () => {
                              window.location.hash = href({ name: 'employee', id: employee.id });
                            },
                          },
                          { key: 'delete', icon: 'delete', label: t.common.delete, danger: true, onSelect: () => remove(employee) },
                        ]}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="page-header page-header--section">
        <h2>{t.employees.nonEmployeesTitle}</h2>
        {canEdit && (
          <button type="button" className="button" onClick={() => setEditingNamed(null)}>
            {t.employees.nonEmployeeAdd}
          </button>
        )}
      </div>
      <p className="hint">{t.employees.nonEmployeesHint}</p>
      {blocked !== null && (
        <p role="alert" className="error">
          {`${t.employees.nonEmployeeInUse} ${blocked}`}
        </p>
      )}
      {data.nonEmployees.length === 0 ? (
        <p>{t.employees.nonEmployeesEmpty}</p>
      ) : (
        <div className="table-wrap">
          <table className="table" aria-label={t.employees.nonEmployeesTitle}>
            <thead>
              <tr>
                <th scope="col">{t.employees.name}</th>
                {canEdit && (
                  <th scope="col" className="table__actions">
                    <span className="sr-only">{t.common.actions}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {data.nonEmployees.map((n) => (
                <tr key={n.id}>
                  <td>{n.name}</td>
                  {canEdit && (
                    <td className="table__actions">
                      <RowActionsMenu
                        actions={[
                          { key: 'edit', icon: 'edit', label: t.common.edit, onSelect: () => setEditingNamed(n) },
                          { key: 'delete', icon: 'delete', label: t.common.delete, danger: true, onSelect: () => removeNamed(n) },
                        ]}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canEdit && creating && <CreateEmployeeDialog onSubmit={create} onClose={() => setCreating(false)} />}
      {canEdit && editingNamed !== undefined && (
        <NonEmployeeDialog nonEmployee={editingNamed ?? undefined} onSubmit={saveNamed} onClose={() => setEditingNamed(undefined)} />
      )}
    </section>
  );
}
