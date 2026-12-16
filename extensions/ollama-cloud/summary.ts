/** Result of one sync run, used by the command output and startup log. */

import type { ResolvedMode } from "./config.ts";

export interface SyncSummary {
  mode: ResolvedMode;
  /** Provider this run registered (local) or wrote overrides for (exe). */
  providerId: string;
  /** Models registered in local mode, or overrides written in exe mode. */
  modelCount: number;
  addedIds: string[];
  changedIds: string[];
  unresolvedIds: string[];
  /** Models whose metadata came from a fresh or cached `/api/show` answer. */
  showCount: number;
  skippedReason?: string;
}
