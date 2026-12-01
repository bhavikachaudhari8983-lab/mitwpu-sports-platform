import { isPublicDemonstration } from "@/lib/env";
import { DemonstrationNotice } from "@/components/layout/demonstration-notice";
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { BottomNav } from "@/components/layout/bottom-nav";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <DemonstrationNotice />
      <SiteHeader demonstration={isPublicDemonstration()} />
      <main id="main" className="flex-1">
        {children}
      </main>
      <SiteFooter />
      <BottomNav demonstration={isPublicDemonstration()} />
    </div>
  );
}
