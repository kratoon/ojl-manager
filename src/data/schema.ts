import { z } from 'zod';
import { compareShifts, isoDatePattern, shiftKeyPattern } from '../schedule/shift.ts';

// Everything added after the first version has a default, so older data files keep loading.

export const shiftSchema = z.object({
  date: z.string().regex(isoDatePattern).refine((d) => !Number.isNaN(Date.parse(d)), 'invalid date'),
  part: z.enum(['day', 'night']),
});

export const weekdaySchema = z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
export type Weekday = z.infer<typeof weekdaySchema>;
export const allWeekdays: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

/** Vacation from one shift to another (inclusive). */
export const vacationSchema = z
  .object({
    id: z.string().min(1),
    from: shiftSchema,
    to: shiftSchema,
    /** On (default): the missed shifts are made up around the PTO. Off: fewer shifts are accepted (ADR-aaa3ccd). */
    compensate: z.boolean().default(true),
  })
  .refine((v) => compareShifts(v.from, v.to) <= 0, { message: 'from must not be after to' });

/** Older files stored firstName and lastName: they become a single name. */
function migrateName(value: unknown): unknown {
  if (value && typeof value === 'object' && !('name' in value)) {
    const { firstName, lastName, ...rest } = value as Record<string, unknown>;
    const parts = [firstName, lastName].filter((p): p is string => typeof p === 'string' && p.trim() !== '');
    return { ...rest, name: parts.join(' ') };
  }
  return value;
}

const employeeObject = z
  .object({
    id: z.string().min(1).refine((id) => id !== TEMPORARY_ID, 'reserved id'),
    name: z.string().trim().min(1),
    firstShift: shiftSchema.optional(),
    lastShift: shiftSchema.optional(),
    vacations: z.array(vacationSchema).default([]),
    /** Overrides the company "max shifts in a row" for this employee. */
    maxInRow: z.number().int().min(1).optional(),
    /** Allows exactly one day+night (or night+day) pair back to back (ADR-86a9b67). */
    allowMixedPair: z.boolean().default(false),
    /** The other member of this employee's fixed pair (kept mutual, ADR-a1cb97d). */
    partnerId: z.string().min(1).optional(),
    /** Shop or Snack: opposite within a pair. Older files have none, it is derived (OJL-b03c2e0). */
    role: z.enum(['shop', 'snack']).optional(),
  })
  .refine((e) => !e.firstShift || !e.lastShift || compareShifts(e.firstShift, e.lastShift) <= 0, {
    message: 'firstShift must not be after lastShift',
  });

export const employeeSchema = z.preprocess(migrateName, employeeObject);

/**
 * Reserved id of a temporary worker (brigádník): someone who is not an employee and is not tracked. It takes
 * a seat so the generator leaves it alone (OJL-b8cdc86). No employee can have this id.
 */
export const TEMPORARY_ID = 'temporary';

/**
 * A named brigádník (stand-in): someone who is not an employee, only a name (OJL-c623569). Unlike the anonymous
 * temporary worker it has its own id, so the shifts it takes are counted. It is always locked.
 */
export const nonEmployeeSchema = z.object({
  id: z.string().min(1).refine((id) => id !== TEMPORARY_ID, 'reserved id'),
  name: z.string().trim().min(1),
});

export const assignmentSchema = z
  .object({
    employeeId: z.string().min(1),
    /** Manual assignments are locked: the generator never changes them (ADR-fec8e13). */
    source: z.enum(['manual', 'auto']),
  })
  .refine((a) => a.employeeId !== TEMPORARY_ID || a.source === 'manual', {
    message: 'a temporary worker is always locked',
  });

/** The employees on one shift (one entry per seat). Older files stored a single assignment: it migrates. */
export const shiftAssignmentsSchema = z.preprocess(
  (value) => (Array.isArray(value) ? value : [value]),
  z.array(assignmentSchema).max(8).refine(
    (list) => {
      // Temporary workers are anonymous: several may share a shift.
      const ids = list.map((a) => a.employeeId).filter((id) => id !== TEMPORARY_ID);
      return new Set(ids).size === ids.length;
    },
    { message: 'an employee cannot take two seats of one shift' },
  ),
);

/** Start of block 0 of the long/short rotation: a Monday (ADR-a1cb97d). */
const mondaySchema = z
  .string()
  .regex(isoDatePattern)
  .refine((d) => {
    const [y, m, day] = d.split('-').map(Number) as [number, number, number];
    return new Date(y, m - 1, day).getDay() === 1;
  }, 'anchor must be a Monday');

export const patternSettingsSchema = z.object({
  anchor: mondaySchema.default('2026-11-02'),
  /** Weight of the pattern preference in the score. */
  weight: z.number().positive().default(40),
  /**
   * Compensation breaks the rotation: an employee at least this many shifts behind (after PTO) is not held
   * to the pattern until the gap is closed, then the rotation takes over again.
   */
  compensationGap: z.number().positive().default(4),
});

/**
 * Weights are ratios. They were first stored on a 0.5 to 10 scale (pattern 4, fairness 2, kind balance 1);
 * the scale is now 10 times finer so new rules fit below the existing ones. A company without
 * `weightsVersion` is on the old scale: its weights are multiplied by 10 once and the marker is set.
 */
export const currentWeightsVersion = 2;

function migrateWeights(value: unknown): unknown {
  if (!value || typeof value !== 'object' || 'weightsVersion' in value) return value;
  const company = { ...(value as Record<string, unknown>) };
  const scale = (n: unknown) => (typeof n === 'number' ? n * 10 : n);
  if ('fairnessWeight' in company) company.fairnessWeight = scale(company.fairnessWeight);
  if ('kindBalanceWeight' in company) company.kindBalanceWeight = scale(company.kindBalanceWeight);
  const pattern = company.pattern;
  if (pattern && typeof pattern === 'object' && 'weight' in pattern) {
    company.pattern = { ...(pattern as Record<string, unknown>), weight: scale((pattern as Record<string, unknown>).weight) };
  }
  return { ...company, weightsVersion: currentWeightsVersion };
}

const companyObject = z.object({
  /** Which weight scale the numbers below use (see migrateWeights). */
  weightsVersion: z.number().int().default(currentWeightsVersion),
  workingDays: z.array(weekdaySchema).default(allWeekdays),
  closedPeriods: z
    .array(
      z
        .object({ id: z.string().min(1), from: shiftSchema, to: shiftSchema })
        .refine((c) => compareShifts(c.from, c.to) <= 0, { message: 'from must not be after to' }),
    )
    .default([]),
  /** Max shifts of the same kind on consecutive dates. */
  maxInRow: z.number().int().min(1).default(3),
  /** Weight of the fairness rule in the score (ADR-aaa3ccd). */
  fairnessWeight: z.number().positive().default(20),
  /** Weight of the day/night balance rule: expected day (or night) shifts by now minus worked (OJL-ba0e2e7). */
  kindBalanceWeight: z.number().positive().default(10),
  /** Shifts above expected after which an employee is skipped while others remain (ADR-aaa3ccd). */
  fairnessCap: z.number().min(0).default(2),
  /** Employees per shift (ADR-a1cb97d). */
  seatsPerShift: z.number().int().min(1).max(4).default(2),
  pattern: patternSettingsSchema.default(() => patternSettingsSchema.parse({})),
});

export const companySchema = z.preprocess(migrateWeights, companyObject);

export const forbiddenShiftSchema = z.object({
  id: z.string().min(1),
  shift: shiftSchema,
  employeeId: z.string().min(1),
});

const dataObject = z.object({
  employees: z.array(employeeSchema).default([]),
  /** Named brigádník entries: not employees, offered in the shift picklist after the employees. */
  nonEmployees: z.array(nonEmployeeSchema).default([]),
  /** Assignments by shift key ("YYYY-MM-DD:day" or ":night"). */
  assignments: z.record(z.string().regex(shiftKeyPattern), shiftAssignmentsSchema).default({}),
  company: companySchema.default(() => companySchema.parse({})),
  /** Date-specific rule: an employee who must not work a given shift. */
  forbiddenShifts: z.array(forbiddenShiftSchema).default([]),
});

/** Top-level keys the schema owns. Any other key in a file is kept as is on save (see dataFile.ts). */
export const dataKeys: string[] = Object.keys(dataObject.shape);

export const dataSchema = dataObject.superRefine((data, ctx) => {
  const employeeIds = new Set(data.employees.map((e) => e.id));
  const named = new Set(data.nonEmployees.map((n) => n.id));
  if (named.size !== data.nonEmployees.length || data.nonEmployees.some((n) => employeeIds.has(n.id))) {
    ctx.addIssue({ code: 'custom', message: 'non-employee ids must be unique and not employee ids', path: ['nonEmployees'] });
  }
  for (const [key, list] of Object.entries(data.assignments)) {
    if (list.some((a) => named.has(a.employeeId) && a.source !== 'manual')) {
      ctx.addIssue({ code: 'custom', message: 'a named brigádník is always locked', path: ['assignments', key] });
    }
  }
});

export type Vacation = z.infer<typeof vacationSchema>;
export type NonEmployee = z.infer<typeof nonEmployeeSchema>;
export type Employee = z.infer<typeof employeeSchema>;
export type Assignment = z.infer<typeof assignmentSchema>;
export type Company = z.infer<typeof companySchema>;
export type ForbiddenShift = z.infer<typeof forbiddenShiftSchema>;
export type Data = z.infer<typeof dataSchema>;

export const emptyData: Data = dataSchema.parse({});
