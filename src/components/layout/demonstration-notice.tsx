import { Info } from "lucide-react";
import { isDemoMode, isPublicDemonstration } from "@/lib/env";

/** Slim strip on every page of the hosted demonstration (server component; renders nothing elsewhere). */
export function DemonstrationNotice() {
  if (!isPublicDemonstration() || isDemoMode()) return null;
  return (
    <div role="note" className="flex items-center justify-center gap-2 bg-tint px-4 py-1.5 text-center text-small font-medium text-tint-fg print:hidden">
      <Info className="size-4 shrink-0" aria-hidden />
      <span>Demonstration site with synthetic data. Please don&apos;t enter real personal information.</span>
    </div>
  );
}
