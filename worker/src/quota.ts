// YouTube counts API requests (including failed requests) in Pacific time.
// Each playlist page costs one request. Leave headroom for other project use.
export const limits = { imports: 20, pages: 200, total: 9000 };
export function quotaDay(now: Date) {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
}

export function allowed(total: number, pages: number, imports: number, first: boolean) {
  return total < limits.total && pages < limits.pages && (!first || imports < limits.imports);
}
