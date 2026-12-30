import { resolveRoles } from '../schedule/roles.ts';
import { compareShifts, parseShiftKey } from '../schedule/shift.ts';
import type { RawData } from './migrations.ts';
import {
  assignmentSchema,
  companySchema,
  dataSchema,
  dataKeys,
  employeeSchema,
  forbiddenShiftSchema,
  nonEmployeeSchema,
  shiftSchema,
  TEMPORARY_ID,
  vacationSchema,
  type Data,
  type Employee,
} from './schema.ts';

/** What the sanitize step changed. Every code has a text in labels.ts (`file.sanitize`). */
export type SanitizeCode =
  | 'schemaVersionInvalid'
  | 'sectionReset'
  | 'employeeDropped'
  | 'employeeFieldReset'
  | 'vacationDropped'
  | 'partnerReset'
  | 'rolesRepaired'
  | 'nonEmployeeDropped'
  | 'assignmentKeyDropped'
  | 'assignmentDropped'
  | 'assignmentLocked'
  | 'forbiddenShiftDropped'
  | 'closedPeriodDropped'
  | 'companyFieldReset';

export interface SanitizeItem {
  code: SanitizeCode;
  /** Values for the `{placeholders}` in the label. */
  params: Record<string, string>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' && v.trim() !== '' ? v : '?');

/** Collects items; `item(code, params)` keeps the call sites short. */
class Report {
  readonly items: SanitizeItem[] = [];
  add(code: SanitizeCode, params: Record<string, string> = {}) {
    this.items.push({ code, params });
  }
}

function sanitizeEmployees(value: unknown, report: Report): Employee[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    report.add('sectionReset', { section: 'employees' });
    return [];
  }
  const result: Employee[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isObject(entry)) {
      report.add('employeeDropped', { name: '?' });
      continue;
    }
    // Repair what can be repaired inside the entry before giving up on the whole employee.
    const e: Record<string, unknown> = { ...entry };
    const label = text(e.name ?? [e.firstName, e.lastName].filter((p) => typeof p === 'string').join(' '));
    if (Array.isArray(e.vacations)) {
      const good = e.vacations.filter((v) => vacationSchema.safeParse(v).success);
      for (let i = good.length; i < e.vacations.length; i++) report.add('vacationDropped', { name: label });
      e.vacations = good;
    } else if (e.vacations !== undefined) {
      delete e.vacations;
      report.add('employeeFieldReset', { name: label, field: 'vacations' });
    }
    for (const field of ['firstShift', 'lastShift'] as const) {
      if (e[field] !== undefined && !shiftSchema.safeParse(e[field]).success) {
        delete e[field];
        report.add('employeeFieldReset', { name: label, field });
      }
    }
    if (e.firstShift && e.lastShift && compareShifts(e.firstShift as never, e.lastShift as never) > 0) {
      delete e.firstShift;
      delete e.lastShift;
      report.add('employeeFieldReset', { name: label, field: 'firstShift, lastShift' });
    }
    for (const field of ['maxInRow', 'allowMixedPair', 'partnerId', 'role'] as const) {
      if (e[field] !== undefined && !employeeSchema.safeParse({ id: 'x', name: 'x', [field]: e[field] }).success) {
        delete e[field];
        report.add('employeeFieldReset', { name: label, field });
      }
    }
    const parsed = employeeSchema.safeParse(e);
    if (!parsed.success || seen.has(parsed.data.id)) {
      report.add('employeeDropped', { name: label });
      continue;
    }
    seen.add(parsed.data.id);
    result.push(parsed.data);
  }
  return result;
}

/** Partner links that point nowhere or are not mutual are removed; roles of a pair are made opposite. */
function repairPairs(employees: Employee[], report: Report): Employee[] {
  const byId = new Map(employees.map((e) => [e.id, e]));
  let result = employees.map((e) => {
    if (!e.partnerId) return e;
    const partner = byId.get(e.partnerId);
    if (partner && partner.id !== e.id && partner.partnerId === e.id) return e;
    report.add('partnerReset', { name: e.name });
    const rest: Employee = { ...e };
    delete rest.partnerId;
    return rest;
  });
  const resolved = resolveRoles(result);
  const names = new Map(result.map((e) => [e.id, e.name]));
  const done = new Set<string>();
  result = result.map((e) => {
    if (!e.partnerId || !e.role) return e;
    const partner = result.find((p) => p.id === e.partnerId);
    if (partner?.role && partner.role === e.role) {
      // Both members have the same stored role: use the repaired (opposite) roles.
      if (!done.has(e.id)) {
        done.add(e.id).add(partner.id);
        report.add('rolesRepaired', { name: e.name, partner: names.get(partner.id) ?? '?' });
      }
      return { ...e, role: resolved.get(e.id) };
    }
    return e;
  });
  return result;
}

function sanitizeNonEmployees(value: unknown, employeeIds: Set<string>, report: Report): Data['nonEmployees'] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    report.add('sectionReset', { section: 'nonEmployees' });
    return [];
  }
  const seen = new Set<string>();
  const result: Data['nonEmployees'] = [];
  for (const entry of value) {
    const parsed = nonEmployeeSchema.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.id) || employeeIds.has(parsed.data.id)) {
      report.add('nonEmployeeDropped', { name: text(isObject(entry) ? entry.name : undefined) });
      continue;
    }
    seen.add(parsed.data.id);
    result.push(parsed.data);
  }
  return result;
}

function sanitizeAssignments(
  value: unknown,
  nonEmployees: Data['nonEmployees'],
  employees: Employee[],
  report: Report,
): Data['assignments'] {
  if (value === undefined) return {};
  if (!isObject(value)) {
    report.add('sectionReset', { section: 'assignments' });
    return {};
  }
  const names = new Map([...employees, ...nonEmployees].map((e) => [e.id, e.name]));
  const named = new Set(nonEmployees.map((n) => n.id));
  const known = new Set([...names.keys(), TEMPORARY_ID]);
  const result: Data['assignments'] = {};
  for (const [key, raw] of Object.entries(value)) {
    const shift = parseShiftKey(key);
    if (!shift || !shiftSchema.safeParse(shift).success) {
      report.add('assignmentKeyDropped', { key });
      continue;
    }
    const list = Array.isArray(raw) ? raw : [raw];
    const kept: Data['assignments'][string] = [];
    const used = new Set<string>();
    for (const entry of list) {
      const parsed = assignmentSchema.safeParse(entry);
      let a = parsed.success ? parsed.data : undefined;
      // A temporary worker or a named brigádník is always locked: repair instead of dropping.
      if (!a && isObject(entry) && typeof entry.employeeId === 'string' && (entry.employeeId === TEMPORARY_ID || named.has(entry.employeeId))) {
        a = { employeeId: entry.employeeId, source: 'manual' };
        report.add('assignmentLocked', { key, name: names.get(entry.employeeId) ?? entry.employeeId });
      }
      if (a && named.has(a.employeeId) && a.source !== 'manual') {
        a = { ...a, source: 'manual' };
        report.add('assignmentLocked', { key, name: names.get(a.employeeId) ?? a.employeeId });
      }
      const id = isObject(entry) ? text(entry.employeeId) : '?';
      if (!a || !known.has(a.employeeId) || (a.employeeId !== TEMPORARY_ID && used.has(a.employeeId)) || kept.length >= 8) {
        report.add('assignmentDropped', { key, name: names.get(id) ?? id });
        continue;
      }
      used.add(a.employeeId);
      kept.push(a);
    }
    // A shift that only had broken entries is removed; one that was empty in the file stays as it was.
    if (kept.length > 0 || list.length === 0) result[key] = kept;
  }
  return result;
}

function sanitizeForbidden(value: unknown, known: Set<string>, report: Report): Data['forbiddenShifts'] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    report.add('sectionReset', { section: 'forbiddenShifts' });
    return [];
  }
  const result: Data['forbiddenShifts'] = [];
  for (const entry of value) {
    const parsed = forbiddenShiftSchema.safeParse(entry);
    if (!parsed.success || !known.has(parsed.data.employeeId)) {
      report.add('forbiddenShiftDropped', { key: isObject(entry) && isObject(entry.shift) ? `${text(entry.shift.date)}` : '?' });
      continue;
    }
    result.push(parsed.data);
  }
  return result;
}

/** Keeps the company as raw JSON (the schema migrates the weights scale itself), removing what does not validate. */
function sanitizeCompany(value: unknown, report: Report): unknown {
  if (value === undefined) return {};
  if (!isObject(value)) {
    report.add('sectionReset', { section: 'company' });
    return {};
  }
  const company: Record<string, unknown> = { ...value };
  if (Array.isArray(company.closedPeriods)) {
    const periods = company.closedPeriods as unknown[];
    const good = periods.filter((p) => companySchema.safeParse({ closedPeriods: [p] }).success);
    for (let i = good.length; i < periods.length; i++) report.add('closedPeriodDropped');
    company.closedPeriods = good;
  }
  // Each failing field falls back to its default, one at a time.
  for (let i = 0; i < 20; i++) {
    const result = companySchema.safeParse(company);
    if (result.success) return company;
    const field = result.error.issues[0]?.path[0];
    if (typeof field !== 'string' || !(field in company)) break;
    delete company[field];
    report.add('companyFieldReset', { field });
  }
  report.add('sectionReset', { section: 'company' });
  return {};
}

export interface Sanitized {
  /** Valid data. */
  data: Data;
  /** Top-level keys the schema does not know: kept so saving does not drop them. */
  extra: RawData;
  items: SanitizeItem[];
}

/**
 * Repairs or drops what is invalid instead of rejecting the file. It only throws when `raw` is not an object.
 * Valid entries are left exactly as they are.
 */
export function sanitizeData(raw: unknown): Sanitized {
  if (!isObject(raw)) throw new Error('data file is not an object');
  const report = new Report();
  const employees = repairPairs(sanitizeEmployees(raw.employees, report), report);
  const employeeIds = new Set(employees.map((e) => e.id));
  const nonEmployees = sanitizeNonEmployees(raw.nonEmployees, employeeIds, report);
  const named = new Set(nonEmployees.map((n) => n.id));
  const assembled = {
    employees,
    nonEmployees,
    assignments: sanitizeAssignments(raw.assignments, nonEmployees, employees, report),
    company: sanitizeCompany(raw.company, report),
    forbiddenShifts: sanitizeForbidden(raw.forbiddenShifts, new Set([...employeeIds, ...named]), report),
  };
  const parsed = dataSchema.safeParse(assembled);
  if (!parsed.success) {
    // Backstop: the steps above should make this unreachable. Reset the offending sections rather than fail.
    const bad = new Set(parsed.error.issues.map((i) => i.path[0]).filter((p): p is string => typeof p === 'string'));
    const fixed: Record<string, unknown> = { ...assembled };
    for (const section of bad) {
      delete fixed[section];
      report.add('sectionReset', { section });
    }
    const retry = dataSchema.parse(fixed);
    return { data: retry, extra: extraKeys(raw), items: report.items };
  }
  return { data: parsed.data, extra: extraKeys(raw), items: report.items };
}

const headerKeys = ['updatedAt', 'version', 'schemaVersion'];

function extraKeys(raw: Record<string, unknown>): RawData {
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !dataKeys.includes(k) && !headerKeys.includes(k)));
}
