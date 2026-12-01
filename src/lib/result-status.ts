// Which match results may be shown and counted. Kept separate (no imports) so any module can use it.

/** Statuses whose score may be shown publicly. DISPUTED and UNDER_REVIEW results are hidden until resolved. */
export const PUBLISHABLE_RESULTS = ["NONE", "LIVE", "PENDING_CONFIRMATION", "CONFIRMED", "CORRECTED", "FINALIZED"] as const;
export function isPublishable(resultStatus: string) {
  return (PUBLISHABLE_RESULTS as readonly string[]).includes(resultStatus);
}
/**
 * Results that count in standings, medal tables and brackets: approved (confirmed / corrected / finalised), or
 * organiser-entered before confirmation existed (NONE). A result with no winner at all (abandoned) never counts.
 */
export function countsInStandings(m: { status: string; resultStatus: string; winner?: string | null }) {
  if (m.winner === null) return false;
  return (m.status === "COMPLETED" || m.status === "WALKOVER") && ["CONFIRMED", "CORRECTED", "NONE", "FINALIZED"].includes(m.resultStatus);
}
export const RESULT_STATUS_LABEL: Record<string, string> = {
  NONE: "", LIVE: "Live", PENDING_CONFIRMATION: "Awaiting review", CONFIRMED: "Approved", UNDER_REVIEW: "Under review", DISPUTED: "Disputed", CORRECTED: "Corrected", FINALIZED: "Final",
};
