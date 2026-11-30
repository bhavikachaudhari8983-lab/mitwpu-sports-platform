// Which match results may be shown and counted. Kept separate (no imports) so any module can use it.

/** Statuses whose score may be shown publicly. DISPUTED and UNDER_REVIEW results are hidden until resolved. */
export const PUBLISHABLE_RESULTS = ["NONE", "LIVE", "PENDING_CONFIRMATION", "CONFIRMED", "CORRECTED"] as const;
export function isPublishable(resultStatus: string) {
  return (PUBLISHABLE_RESULTS as readonly string[]).includes(resultStatus);
}
/** Results that count in standings, medal tables and brackets: confirmed, corrected, or organiser-entered before confirmation existed (NONE). */
export function countsInStandings(m: { status: string; resultStatus: string }) {
  return (m.status === "COMPLETED" || m.status === "WALKOVER") && ["CONFIRMED", "CORRECTED", "NONE"].includes(m.resultStatus);
}
export const RESULT_STATUS_LABEL: Record<string, string> = {
  NONE: "", LIVE: "Live", PENDING_CONFIRMATION: "Awaiting confirmation", CONFIRMED: "Confirmed", UNDER_REVIEW: "Under review", DISPUTED: "Disputed", CORRECTED: "Corrected",
};
