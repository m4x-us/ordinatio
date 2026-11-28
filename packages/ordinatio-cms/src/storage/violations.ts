// Reads which columns a unique-violation failure is about. The engine needs
// this to tell a version-number collision (retry) from a name collision
// (report to the caller), and database clients do not agree on where they
// put it.

import { CMS_STORAGE_ERROR_CODES } from './types';

type Meta = {
  target?: unknown;
  driverAdapterError?: { cause?: { constraint?: { fields?: unknown } } };
};

const unquoted = (name: string) => name.replace(/^"(.*)"$/, '$1');

/**
 * The columns of the unique key a failure reports, or null when the failure
 * is not a unique violation or does not say. Understands the three shapes
 * in use: a list of columns, the fields a driver adapter reports (which may
 * be quoted), and a constraint name such as `Table_presetId_version_key`,
 * which is returned split at its underscores.
 */
export function uniqueViolationColumns(error: unknown): string[] | null {
  const failure = error as { code?: unknown; meta?: Meta } | null;
  if (failure?.code !== CMS_STORAGE_ERROR_CODES.uniqueViolation) return null;
  const strings = (value: unknown): string[] | null =>
    Array.isArray(value) && value.every(item => typeof item === 'string') ? (value as string[]).map(unquoted) : null;
  const target = failure.meta?.target;
  if (typeof target === 'string') return target.split('_');
  return strings(target) ?? strings(failure.meta?.driverAdapterError?.cause?.constraint?.fields);
}
