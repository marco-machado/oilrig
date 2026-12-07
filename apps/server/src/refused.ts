import { RefusedReport } from '@oilrig/shared';

// The visitors the game's page turned away for want of WebGPU, one log line each. The log is the
// whole record: nothing is stored, and the line carries no address and no account.

/** Where the lines go, and how many. */
export interface RefusedLog {
  /** The most lines written in an hour. The route needs no sign-in, so a flood must not fill the log. */
  perHour: number;
  write(line: string): void;
}

export const REFUSED_LOG: RefusedLog = { perHour: 600, write: (line) => console.log(line) };
/** The most bytes of a report that are read. */
export const REFUSED_BODY_MAX = 2048;
const USER_AGENT_MAX = 300;

/** The log line for a report from the page, or null when what was sent is not one. */
export function refusedLine(report: unknown, userAgent: string | undefined): string | null {
  const r = RefusedReport.safeParse(report);
  if (!r.success) return null;
  // As JSON, so that whatever the two free strings hold stays on this one line.
  return `[refused] ${JSON.stringify({ ...r.data, ua: (userAgent ?? '').slice(0, USER_AGENT_MAX) })}`;
}

/** Lets `limit` through in each hour, the hour starting with the first one let through. */
export class HourlyBudget {
  private since = -Infinity;
  private used = 0;
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  take(now = Date.now()): boolean {
    if (now - this.since >= 3_600_000) {
      this.since = now;
      this.used = 0;
    }
    if (this.used >= this.limit) return false;
    this.used += 1;
    return true;
  }
}
