import type { PrChecks } from '@/lib/github/pr-status-types';

/** A PR's CI checks as one short phrase, for the PR link's tooltip and label. */
export function checksSummary(checks: PrChecks): string {
  const of = (count: number, what: string) =>
    `${count} of ${checks.total} ${checks.total === 1 ? 'check' : 'checks'} ${what}`;
  switch (checks.state) {
    case 'passing':
      return checks.total === 1 ? '1 check passed' : `All ${checks.total} checks passed`;
    case 'failing':
      return of(checks.failed, 'failing');
    case 'pending':
      return of(checks.pending, 'running');
  }
}
