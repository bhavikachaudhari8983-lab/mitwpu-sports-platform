import Link from "next/link";
import { APP_NAME, CONTACT_EMAIL, CONTACT_PHONE } from "@/lib/constants";
import { Logo } from "./logo";
import { isDemoMode, isPublicDemonstration } from "@/lib/env";

const link = "inline-flex min-h-11 items-center text-stage-muted underline-offset-4 hover:text-stage-fg hover:underline";

export function SiteFooter() {
  return (
    <footer className="stage relative isolate overflow-hidden pb-20 md:pb-0">
      <div className="brand-stripe" aria-hidden />
      <div className="relative mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Logo tone="white" href="/" />
          <p className="mt-4 text-small text-stage-muted">
            The {APP_NAME} runs university sport at MIT World Peace University, Pune: trials, teams, inter-university games and the
            registration and results platform.
          </p>
        </div>
        <div className="text-small">
          <p className="eyebrow text-volt">Contact</p>
          {isPublicDemonstration() ? (
            <p className="mt-2 text-stage-muted">This is a demonstration site: no helpline is staffed. Contact details of the sports office appear here on the university&apos;s own deployment.</p>
          ) : (
            <>
              <p>
                <a className={link} href={`mailto:${CONTACT_EMAIL}`}>
                  {CONTACT_EMAIL}
                </a>
              </p>
              <p>
                <a className={link} href={`tel:${CONTACT_PHONE.replace(/\s/g, "")}`}>
                  {CONTACT_PHONE}
                </a>
              </p>
            </>
          )}
        </div>
        <nav aria-label="Footer" className="text-small">
          <p className="eyebrow text-volt">Quick links</p>
          <ul>
            <li>
              <Link className={link} href="/privacy">
                Privacy notice (DPDP Act)
              </Link>
            </li>
            <li>
              {isPublicDemonstration() ? (
                <Link className={link} href="/explore">
                  Explore the platform
                </Link>
              ) : (
                <Link className={link} href="/status">
                  Check registration status
                </Link>
              )}
            </li>
            <li>
              <Link className={link} href="/staff/login">
                Staff login
              </Link>
            </li>
          </ul>
        </nav>
      </div>
      <p className="relative border-t border-white/10 px-4 py-4 text-center text-small text-stage-muted">
        {isDemoMode()
          ? "Demo system — all names and records are fictional. External verifications are simulated."
          : isPublicDemonstration()
            ? "Demonstration site — all names and records are synthetic. Athlete SMS sign-in and external identity checks are not connected yet."
            : `© ${APP_NAME}`}
      </p>
    </footer>
  );
}
