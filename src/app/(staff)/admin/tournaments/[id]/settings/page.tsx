import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTournamentPage } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { can, isGlobalAdmin, type Permission } from "@/lib/permissions";
import { formatIst } from "@/lib/tournaments";
import { SCOPE_LABEL, type TournamentScope } from "@/lib/tournaments";
import { DOC_LABEL, DOC_TYPES } from "@/lib/constants";
import { fromLegacyStatus, phaseOf } from "@/lib/tournament-lifecycle";
import { toLocalInZone } from "@/lib/tournament-workflows";
import {
  COMPETITION_FORMATS, CRITERION_CATEGORIES, CRITERION_KINDS, DEADLINE_KINDS, FAILURE_HANDLING, GOVERNING_ROLES, INSTITUTION_TYPES_ALLOWED, PARTICIPANT_CATEGORIES, PROFILE_FIELDS,
  REGISTRATION_MODES, REQUIREMENT_KINDS, RULEBOOK_STATUSES, RULE_CATEGORIES, VALIDATION_METHODS, VERIFIERS, ensureSettings, readSection,
  APPROVAL_STEPS, WAITLIST_PROMOTION, WITHDRAWAL_RULES, INSTITUTION_CONFIRMATION,
} from "@/lib/tournament-settings";
import { FIELD_APPLIES, FIELD_TYPES, FIELD_VISIBILITY, TEXT_FORMATS, toFormField } from "@/lib/registration-forms";
import { buildSnapshot, configProblems, diffSnapshots, latestPublished, type ConfigSnapshot } from "@/lib/tournament-config-versions";
import { PageHeader } from "@/components/ui/card";
import { Alert, Badge } from "@/components/ui/badge";
import { ActButton, EntityList, PublishPanel, RulebookUpload, SectionForm, type SField } from "@/components/tournaments/settings-panels";

export const metadata: Metadata = { title: "Settings & rules" };
export const dynamic = "force-dynamic";

const TABS = [["general", "General"], ["governing", "Governing body & rulebooks"], ["rules", "Rules"], ["events", "Sports & events"], ["eligibility", "Eligibility"], ["registration", "Registration"], ["teams", "Teams"], ["format", "Format"], ["documents", "Documents"], ["deadlines", "Deadlines"], ["review", "Review & publish"], ["history", "History"]] as const;
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
const yes = (b: boolean) => (b ? "yes" : "no");

export default async function SettingsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; v?: string }> }) {
  const { id } = await params;
  const { tab = "general", v } = await searchParams;
  const me = await requireTournamentPage(["tournament_settings.view"], id, `/admin/tournaments/${id}/settings`);
  const t = await prisma.tournament.findUnique({ where: { id }, include: { hostInstitutionRef: { select: { officialName: true } } } });
  if (!t) notFound();
  const s = await ensureSettings(id);
  const ep = `/api/admin/tournaments/${id}/settings`;
  const phase = phaseOf(fromLegacyStatus(t.status, t.registrationClosesAt));
  const closed = ["COMPLETED", "CANCELLED", "ARCHIVED"].includes(phase);
  const lockMsg = closed ? "The tournament is closed; its settings are kept as they were." : s.state === "PENDING_APPROVAL" ? "Waiting for approval: changes are paused until it is decided or withdrawn." : null;
  const may = async (p: Permission) => (lockMsg ? lockMsg : (await can(me, p, { tournamentId: id })) ? null : "You can view these settings but not change them.");
  const published = await latestPublished(id);
  const [sports, events, rulebookLinks] = await Promise.all([
    prisma.sport.findMany({ where: { OR: [{ id: { in: (await prisma.tournamentSport.findMany({ where: { tournamentId: id }, select: { sportId: true } })).map((x) => x.sportId) } }, { events: { some: { tournamentId: id } } }] }, select: { id: true, name: true, isTeam: true }, orderBy: { name: "asc" } }),
    prisma.event.findMany({ where: { tournamentId: id }, include: { sport: true, ageCategory: true, _count: { select: { registrations: true, teams: true } } }, orderBy: [{ sport: { name: "asc" } }, { name: "asc" }] }),
    prisma.tournamentRulebook.findMany({ where: { tournamentId: id }, include: { rulebook: { select: { id: true, status: true, fileKey: true, sourceUrl: true, governingBody: { select: { name: true } } } } }, orderBy: { attachedAt: "asc" } }),
  ]);
  const sportOpts = sports.map((x) => ({ value: x.id, label: x.name }));
  const eventOpts = events.map((e) => ({ value: e.id, label: `${e.sport.name} · ${e.name}` }));
  const rbOpts = rulebookLinks.filter((l) => !l.detachedAt).map((l) => ({ value: l.rulebookId, label: `${l.snapshotTitle} v${l.snapshotVersion}` }));
  const scopeFields: SField[] = [
    { name: "participantCategory", label: "Applies to", type: "select", options: opts(PARTICIPANT_CATEGORIES) },
    { name: "sportId", label: "Only for sport", type: "select", options: sportOpts },
    { name: "eventId", label: "Only for event", type: "select", options: eventOpts },
  ];
  const nameOf = (x: string | null, list: Array<{ value: string; label: string }>) => (x ? list.find((o) => o.value === x)?.label ?? "—" : null);
  const appliesText = (x: { participantCategory: string; sportId: string | null; eventId: string | null }) => [PARTICIPANT_CATEGORIES[x.participantCategory as keyof typeof PARTICIPANT_CATEGORIES], nameOf(x.sportId, sportOpts), nameOf(x.eventId, eventOpts)].filter(Boolean).join(" · ");
  const sec = <K extends Parameters<typeof readSection>[1]>(k: K) => readSection(s, k) as Record<string, unknown>;

  let body: React.ReactNode = null;
  if (tab === "general") {
    const [roles, insts] = await Promise.all([
      prisma.tournamentInstitutionRole.findMany({ where: { tournamentId: id } }),
      prisma.institution.findMany({ where: { status: { notIn: ["MERGED", "ARCHIVED", "REJECTED"] } }, select: { id: true, officialName: true }, orderBy: { officialName: "asc" } }),
    ]);
    const instName = new Map(insts.map((i) => [i.id, i.officialName]));
    const external = t.scope !== "INTERNAL";
    body = (
      <div className="space-y-8">
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Identity and scope</h2>
          <p className="text-small">{t.name} · {t.code} · {SCOPE_LABEL[t.scope as TournamentScope] ?? t.scope} · host: {t.hostInstitutionRef?.officialName ?? "not set"} · visibility: {t.visibility.toLowerCase().replace("_", "-")}</p>
          <p className="text-small text-muted">Name, participation scope, host, dates, venue and visibility are edited in the tournament itself (<Link className="underline" href={`/admin/tournaments/${id}/edit`}>Edit tournament</Link>, Change dates, Visibility). They are independent of the governing body and the format.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Participation</h2>
          {!external && <Alert tone="info">MIT-WPU internal: other institutions can&apos;t take part, so invitation, delegation and institution options are off. Change the scope to allow them.</Alert>}
          <SectionForm endpoint={ep} body={{ op: "section", section: "participation" }} disabled={await may("tournament_settings.update")} initial={sec("participation")} fields={[
            ...(t.scope === "OTHER" ? [{ name: "customScopeLabel", label: "Describe the scope", type: "text" as const, required: true }] : []),
            ...(external ? [
              { name: "eligibleInstitutionTypes", label: "Which kinds of institutions may take part", type: "multi" as const, options: opts(INSTITUTION_TYPES_ALLOWED), hint: "None ticked = any kind" },
              { name: "allowedInstitutionIds", label: "Only these institutions (optional)", type: "multi" as const, options: insts.map((i) => ({ value: i.id, label: i.officialName })), hint: "None ticked = any eligible institution" },
              { name: "invitationRequired", label: "Institutions must be invited", type: "checkbox" as const },
              { name: "delegationRequired", label: "Institutions take part through a delegation", type: "checkbox" as const },
              { name: "institutionApprovalRequired", label: "Each participant needs their institution's approval", type: "checkbox" as const },
              { name: "separateWorkflows", label: "MIT-WPU and external participants follow different steps", type: "checkbox" as const },
            ] : []),
            { name: "publicRegistration", label: "Registration is open to the public", type: "checkbox" },
            { name: "notes", label: "Who can take part (in words)", type: "textarea" },
          ]} />
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Host and organisers</h2>
          <p className="text-small">Co-hosts / organising institutions: {roles.length ? roles.map((r) => `${instName.get(r.institutionId) ?? "?"} (${r.role === "CO_HOST" ? "co-host" : "organising"})`).join(", ") : "none"}. Missing institutions are added through the {isGlobalAdmin(me) ? <Link className="underline" href="/admin/institutions">institution registry</Link> : "institution registry (sports office)"}, never typed here.</p>
          {!(await may("tournament_settings.update")) && (
            <div className="flex flex-wrap gap-2">
              {roles.map((r) => <ActButton key={`${r.institutionId}${r.role}`} endpoint={ep} body={{ op: "institution-role", institutionId: r.institutionId, role: r.role, add: false }} label={`Remove ${instName.get(r.institutionId) ?? "institution"}`} done="Removed" variant="ghost" />)}
            </div>
          )}
          <SectionForm endpoint={ep} body={{ op: "institution-role", add: true }} disabled={await may("tournament_settings.update")} initial={{ role: "CO_HOST" }} submitLabel="Add institution" fields={[{ name: "institutionId", label: "Institution", type: "select", required: true, options: insts.map((i) => ({ value: i.id, label: i.officialName })) }, { name: "role", label: "Role", type: "select", required: true, options: [{ value: "CO_HOST", label: "Co-host" }, { value: "ORGANISING", label: "Organising institution" }] }]} />
          <SectionForm endpoint={ep} body={{ op: "section", section: "host" }} disabled={await may("tournament_settings.update")} initial={sec("host")} fields={[
            { name: "organiserName", label: "Organiser", type: "text" }, { name: "organiserEmail", label: "Organiser email", type: "text" }, { name: "organiserPhone", label: "Organiser phone", type: "text" },
            { name: "sportsDeptContactName", label: "Sports department contact", type: "text" }, { name: "sportsDeptContactEmail", label: "Sports department email", type: "text" }, { name: "sportsDeptContactPhone", label: "Sports department phone", type: "text" },
            { name: "hostNotes", label: "Host information", type: "textarea" },
          ]} />
        </section>
      </div>
    );
  } else if (tab === "governing") {
    const rulesLock = await may("tournament_settings.manage_rules");
    const [links, bodies, library] = await Promise.all([
      prisma.tournamentGoverningBody.findMany({ where: { tournamentId: id }, include: { governingBody: true } }),
      prisma.governingBody.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
      prisma.rulebook.findMany({ where: { status: { notIn: ["DRAFT", "ARCHIVED", "SUPERSEDED"] } }, include: { governingBody: { select: { name: true } } }, orderBy: [{ title: "asc" }, { createdAt: "desc" }] }),
    ]);
    const myDrafts = await prisma.rulebook.findMany({ where: { uploadedById: me.id, status: { in: ["DRAFT", "UPLOADED", "UNDER_REVIEW"] } }, orderBy: { createdAt: "desc" } });
    body = (
      <div className="space-y-8">
        <Alert tone="info" title="A governing body implies no rules">Linking AIU, a federation or any other body adds no requirement by itself. Apply the official rulebook for this competition, confirm its version, and configure eligibility and documents from it. The platform never claims approval or affiliation.</Alert>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Governing bodies</h2>
          <EntityList endpoint={ep} op="governing-body" removeOp="governing-body" idKey="governingBodyId" removeExtra={{ link: false, role: "PRIMARY" }} fields={[{ name: "governingBodyId", label: "Governing body", type: "select", required: true, options: bodies.map((b) => ({ value: b.id, label: b.name })) }, { name: "role", label: "Role", type: "select", required: true, options: opts(GOVERNING_ROLES) }, { name: "reference", label: "Reference (e.g. sanction number)", type: "text" }, { name: "notes", label: "Notes", type: "textarea" }, { name: "link", label: "Linked", type: "checkbox" }]}
            rows={links.map((l) => ({ id: l.governingBodyId, title: l.governingBody.name, subtitle: [GOVERNING_ROLES[l.role as keyof typeof GOVERNING_ROLES], l.reference, l.governingBody.website].filter(Boolean).join(" · "), values: { governingBodyId: l.governingBodyId, role: l.role, reference: l.reference ?? "", notes: l.notes ?? "", link: true } }))}
            empty="No governing body: the tournament's own rules apply." addLabel="Link a governing body" disabled={await may("tournament_settings.update")} />
          <p className="text-small text-muted">New links: choose the body and tick “Linked”. Governing bodies themselves are managed in the {isGlobalAdmin(me) ? <Link className="underline" href="/admin/rulebooks">rulebook library</Link> : "rulebook library (platform administrators)"}.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Applied rulebooks</h2>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {rulebookLinks.length === 0 && <li className="p-3 text-small text-muted">None applied.</li>}
            {rulebookLinks.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span><span className="font-semibold">{l.snapshotTitle}</span> v{l.snapshotVersion}{l.snapshotEdition ? ` (${l.snapshotEdition})` : ""}{l.rulebook.governingBody ? ` · ${l.rulebook.governingBody.name}` : ""}{l.sportId ? ` · ${nameOf(l.sportId, sportOpts)}` : ""}
                  {" "}<Badge tone={l.detachedAt ? "neutral" : l.confirmedAt ? "success" : "warning"}>{l.detachedAt ? "removed" : l.confirmedAt ? "confirmed" : "not confirmed"}</Badge> <Badge tone={["VERIFIED", "APPROVED"].includes(l.rulebook.status) ? "success" : "warning"}>{RULEBOOK_STATUSES[l.rulebook.status as keyof typeof RULEBOOK_STATUSES]}</Badge>
                  <span className="block text-small text-muted">Applied {formatIst(l.attachedAt)}{l.snapshotSha256 ? ` · file fingerprint ${l.snapshotSha256.slice(0, 12)}…` : ""}{l.detachedReason ? ` · removed: ${l.detachedReason}` : ""}{l.rulebook.fileKey ? "" : l.rulebook.sourceUrl ? ` · source: ${l.rulebook.sourceUrl}` : ""}</span>
                </span>
                <span className="flex gap-1">
                  {l.rulebook.fileKey && <a className="text-small underline" href={`/api/admin/rulebooks/${l.rulebookId}/file`} target="_blank" rel="noreferrer">Open</a>}
                  {!l.detachedAt && !l.confirmedAt && !rulesLock && <ActButton endpoint={ep} body={{ op: "confirm-rulebook", linkId: l.id }} label="Confirm this is the applicable version" done="Confirmed" variant="primary" />}
                  {!l.detachedAt && !rulesLock && <ActButton endpoint={ep} body={{ op: "detach-rulebook", linkId: l.id }} label="Remove" done="Removed" variant="ghost" prompt="Why is this rulebook removed?" />}
                </span>
              </li>
            ))}
          </ul>
          <SectionForm endpoint={ep} body={{ op: "attach-rulebook" }} disabled={await may("tournament_settings.manage_rules")} initial={{}} submitLabel="Apply rulebook" fields={[{ name: "rulebookId", label: "Rulebook from the library", type: "select", required: true, options: library.map((r) => ({ value: r.id, label: `${r.title} v${r.version}${r.edition ? ` (${r.edition})` : ""}${r.governingBody ? ` · ${r.governingBody.name}` : ""} — ${RULEBOOK_STATUSES[r.status as keyof typeof RULEBOOK_STATUSES]}` })) }, { name: "sportId", label: "Only for sport", type: "select", options: sportOpts }]} />
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Add a rulebook that isn&apos;t in the library</h2>
          <p className="text-small text-muted">It starts unverified. Upload the official document (or give its source), then a platform administrator verifies it. If the official rules aren&apos;t available, say so in the Format tab: nothing is guessed.</p>
          <SectionForm endpoint={ep} body={{ op: "create-rulebook" }} disabled={await may("tournament_settings.manage_rules")} initial={{ documentType: "OFFICIAL_RULEBOOK" }} submitLabel="Add rulebook" fields={[
            { name: "title", label: "Title", type: "text", required: true }, { name: "governingBodyId", label: "Governing organisation", type: "select", options: bodies.map((b) => ({ value: b.id, label: b.name })) },
            { name: "version", label: "Version", type: "text", required: true }, { name: "edition", label: "Year / edition", type: "text" }, { name: "documentType", label: "Document type", type: "select", required: true, options: opts({ OFFICIAL_RULEBOOK: "Official rulebook", REGULATIONS: "Regulations", CIRCULAR: "Circular / notice", ORGANISER_RULES: "Organiser's rules", OTHER: "Other" }) },
            { name: "sportId", label: "Sport", type: "select", options: sportOpts }, { name: "effectiveDate", label: "Effective from", type: "date" }, { name: "expiryDate", label: "Expires / superseded on", type: "date" },
            { name: "sourceUrl", label: "Official source (web address)", type: "text" }, { name: "applicability", label: "Applies to", type: "text" }, { name: "notes", label: "Notes", type: "textarea" },
          ]} />
          {myDrafts.length > 0 && <ul className="space-y-2">{myDrafts.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2 text-small"><span>{r.title} v{r.version} — {RULEBOOK_STATUSES[r.status as keyof typeof RULEBOOK_STATUSES]}{r.fileName ? ` (${r.fileName})` : ""}</span>{["DRAFT", "UPLOADED"].includes(r.status) && <RulebookUpload rulebookId={r.id} />}{["DRAFT", "UPLOADED"].includes(r.status) && <ActButton endpoint="/api/admin/rulebooks" body={{ op: "status", id: r.id, to: "UNDER_REVIEW" }} label="Send for verification" done="Sent for verification" />}</li>)}</ul>}
        </section>
      </div>
    );
  } else if (tab === "rules") {
    const rules = await prisma.tournamentRule.findMany({ where: { tournamentId: id, active: true }, orderBy: { sortOrder: "asc" } });
    body = (
      <div className="space-y-3">
        <p className="text-small text-muted">Written rules are for people to read; the platform doesn&apos;t treat them as automatic checks. Rules the platform enforces are set in Eligibility, Registration, Teams and Documents.</p>
        <EntityList endpoint={ep} op="rule" removeOp="remove-rule" moveOp="move-rule" disabled={await may("tournament_settings.manage_rules")} empty="No written rules yet." addLabel="Add a rule"
          fields={[{ name: "category", label: "Category", type: "select", required: true, options: opts(RULE_CATEGORIES) }, { name: "title", label: "Title", type: "text", required: true }, { name: "body", label: "Rule", type: "textarea", required: true }, { name: "mandatory", label: "Mandatory", type: "checkbox" }, { name: "published", label: "Shown publicly", type: "checkbox" }, { name: "rulebookId", label: "From rulebook", type: "select", options: rbOpts }, { name: "rulebookSection", label: "Rulebook section", type: "text" }, { name: "sportId", label: "Only for sport", type: "select", options: sportOpts }, { name: "eventId", label: "Only for event", type: "select", options: eventOpts }]}
          rows={rules.map((r) => ({ id: r.id, title: r.title, subtitle: `${RULE_CATEGORIES[r.category as keyof typeof RULE_CATEGORIES]}${r.rulebookSection ? ` · rulebook ${r.rulebookSection}` : ""}${r.sportId ? ` · ${nameOf(r.sportId, sportOpts)}` : ""}\n${r.body}`, badges: [...(r.mandatory ? [{ label: "mandatory", tone: "info" as const }] : []), ...(r.published ? [] : [{ label: "internal", tone: "neutral" as const }])], values: { category: r.category, title: r.title, body: r.body, mandatory: r.mandatory, published: r.published, rulebookId: r.rulebookId ?? "", rulebookSection: r.rulebookSection ?? "", sportId: r.sportId ?? "", eventId: r.eventId ?? "" } }))} />
      </div>
    );
  } else if (tab === "events") {
    const ageCats = await prisma.ageCategory.findMany({ orderBy: { sortOrder: "asc" } });
    const evDisabled = await may("tournament_settings.manage_events");
    body = (
      <div className="space-y-3">
        <p className="text-small text-muted">Sports come from the shared <Link className="underline" href="/admin/sports">sports catalogue</Link> (platform administrators add sports). Each event sets its own category, capacity, age group and squad sizes.</p>
        <EntityList endpoint={ep} op="event" removeOp="event" idKey="eventId" allowRemove={false} allowAdd={false} fields={[{ name: "name", label: "Event name", type: "text", required: true }, { name: "gender", label: "Category", type: "select", required: true, options: [{ value: "MALE", label: "Men" }, { value: "FEMALE", label: "Women" }, { value: "MIXED", label: "Mixed / open" }] }, { name: "ageCategoryId", label: "Age group", type: "select", options: ageCats.map((a) => ({ value: a.id, label: `${a.name}${a.maxAge != null ? ` (under ${a.maxAge})` : ""}` })) }, { name: "maxEntries", label: "Capacity (entries / teams)", type: "number" }, { name: "rosterMin", label: "Squad minimum (team events)", type: "number" }, { name: "rosterMax", label: "Squad maximum (team events)", type: "number" }, { name: "substitutesMax", label: "Substitutes (team events)", type: "number" }, { name: "active", label: "Active", type: "checkbox" }]}
          rows={events.map((e) => ({ id: e.id, title: `${e.sport.name} · ${e.name}`, subtitle: `${e.gender.toLowerCase()} · ${e.sport.isTeam ? "team" : "individual"} · capacity ${e.maxEntries ?? "unlimited"}${e.ageCategory ? ` · ${e.ageCategory.name}` : ""}${e.sport.isTeam ? ` · squad ${e.rosterMin ?? "?"}–${e.rosterMax ?? "?"}` : ""} · ${e.sport.isTeam ? e._count.teams : e._count.registrations} so far`, badges: e.active ? [] : [{ label: "inactive" }], values: { eventId: e.id, name: e.name, gender: e.gender, ageCategoryId: e.ageCategoryId ?? "", maxEntries: e.maxEntries ?? "", rosterMin: e.rosterMin ?? "", rosterMax: e.rosterMax ?? "", substitutesMax: e.substitutesMax ?? "", active: e.active } }))}
          empty="No events yet." addLabel="" disabled={evDisabled} />
        {!evDisabled && <p className="text-small text-muted">Events aren&apos;t deleted (entries may exist): set them inactive instead.</p>}
        {!evDisabled && <SectionForm endpoint={ep} body={{ op: "add-event" }} initial={{ gender: "MIXED" }} submitLabel="Add event" fields={[{ name: "sportId", label: "Sport", type: "select", required: true, options: (await prisma.sport.findMany({ where: { active: true }, orderBy: { name: "asc" } })).map((x) => ({ value: x.id, label: x.name })) }, { name: "name", label: "Event name", type: "text", required: true }, { name: "gender", label: "Category", type: "select", required: true, options: [{ value: "MALE", label: "Men" }, { value: "FEMALE", label: "Women" }, { value: "MIXED", label: "Mixed / open" }] }]} />}
      </div>
    );
  } else if (tab === "eligibility") {
    const crit = await prisma.tournamentCriterion.findMany({ where: { tournamentId: id, active: true }, orderBy: { createdAt: "asc" } });
    body = (
      <div className="space-y-4">
        <Alert tone="info" title="Only what the applicable rules say">Enter each criterion from the tournament&apos;s rules (with the source). No age limit, card or document is assumed for any governing body. Criteria checked automatically are evaluated from the athlete&apos;s record; the rest become checklist items for the verification desk.</Alert>
        <SectionForm endpoint={ep} body={{ op: "age-cutoff" }} disabled={await may("tournament_settings.manage_eligibility")} initial={{ date: t.ageCutoffDate ?? "" }} fields={[{ name: "date", label: "Default age cut-off date (from the rules)", type: "date", hint: "Used by event age groups. Age criteria below carry their own date." }]} />
        <EntityList endpoint={ep} op="criterion" removeOp="remove-criterion" disabled={await may("tournament_settings.manage_eligibility")} empty="No eligibility criteria: none are applied." addLabel="Add a criterion"
          fields={[
            { name: "name", label: "Criterion", type: "text", required: true }, { name: "category", label: "Category", type: "select", required: true, options: opts(CRITERION_CATEGORIES) },
            { name: "kind", label: "How it is checked", type: "select", required: true, options: opts(CRITERION_KINDS) },
            { name: "params.minAge", label: "Minimum age (years)", type: "number", showIf: { kind: ["AGE_RANGE"] } }, { name: "params.maxAge", label: "Maximum age (years, inclusive)", type: "number", showIf: { kind: ["AGE_RANGE"] }, hint: "“Under N years” in a rulebook means a maximum of N − 1" },
            { name: "params.cutoffDate", label: "Age calculated on", type: "date", showIf: { kind: ["AGE_RANGE"] }, required: true },
            { name: "params.field", label: "Required ID", type: "select", showIf: { kind: ["PROFILE_FIELD"] }, options: opts(PROFILE_FIELDS) },
            { name: "validationMethod", label: "Validation method", type: "select", required: true, options: opts(VALIDATION_METHODS) }, { name: "verifier", label: "Checked by", type: "select", required: true, options: opts(VERIFIERS) },
            { name: "evidence", label: "Evidence required", type: "text" }, { name: "mandatory", label: "Mandatory", type: "checkbox" }, { name: "failureHandling", label: "If it fails", type: "select", options: opts(FAILURE_HANDLING) },
            ...scopeFields, { name: "ruleSource", label: "Rule source (rulebook section / circular)", type: "text" }, { name: "rulebookId", label: "Rulebook", type: "select", options: rbOpts }, { name: "description", label: "Description", type: "textarea" }, { name: "notes", label: "Notes", type: "textarea" },
          ]}
          rows={crit.map((c) => { const p = JSON.parse(c.params) as Record<string, unknown>; return { id: c.id, title: c.name, subtitle: `${CRITERION_CATEGORIES[c.category as keyof typeof CRITERION_CATEGORIES]} · ${CRITERION_KINDS[c.kind as keyof typeof CRITERION_KINDS]}${c.kind === "AGE_RANGE" ? ` · ${p.minAge ?? "–"} to ${p.maxAge ?? "–"} on ${p.cutoffDate}` : ""}${c.kind === "PROFILE_FIELD" ? ` · ${PROFILE_FIELDS[p.field as keyof typeof PROFILE_FIELDS]}` : ""} · ${appliesText(c)}${c.ruleSource ? `\nSource: ${c.ruleSource}` : "\nSource: not recorded"}`, badges: [...(c.needsConfirmation ? [{ label: "carried over — confirm", tone: "warning" as const }] : []), { label: c.mandatory ? "mandatory" : "optional", tone: c.mandatory ? "info" as const : "neutral" as const }, { label: FAILURE_HANDLING[c.failureHandling as keyof typeof FAILURE_HANDLING] ?? c.failureHandling }], values: { name: c.name, category: c.category, kind: c.kind, "params.minAge": p.minAge ?? "", "params.maxAge": p.maxAge ?? "", "params.cutoffDate": p.cutoffDate ?? "", "params.field": p.field ?? "", validationMethod: c.validationMethod, verifier: c.verifier, evidence: c.evidence ?? "", mandatory: c.mandatory, failureHandling: c.failureHandling, participantCategory: c.participantCategory, sportId: c.sportId ?? "", eventId: c.eventId ?? "", ruleSource: c.ruleSource ?? "", rulebookId: c.rulebookId ?? "", description: c.description ?? "", notes: c.notes ?? "" } }; })} />
      </div>
    );
  } else if (tab === "registration") {
    const formFields = (await prisma.registrationFormField.findMany({ where: { tournamentId: id, active: true }, orderBy: { sortOrder: "asc" } })).map(toFormField);
    body = (
      <div className="space-y-4">
        <SectionForm endpoint={ep} body={{ op: "section", section: "registration" }} disabled={await may("tournament_settings.manage_registration")} initial={{ ...sec("registration"), lateRegistrationDeadline: (sec("registration").lateRegistrationDeadline as string) ?? "" }} note={`Registration window: ${formatIst(t.registrationOpensAt)} → ${formatIst(t.registrationClosesAt)} (changed with “Change dates”, which keeps the history).`} fields={[
          { name: "modes", label: "Registration modes", type: "multi", options: opts(REGISTRATION_MODES).filter((o) => t.scope !== "INTERNAL" || !["DELEGATION", "INVITATION"].includes(o.value)) },
          { name: "lateRegistrationAllowed", label: "Late registration allowed", type: "checkbox" }, { name: "lateRegistrationDeadline", label: "Late registration deadline", type: "datetime", showIf: { lateRegistrationAllowed: ["true"] } },
          { name: "registrationCapacity", label: "Registration capacity (total entries and teams)", type: "number" }, { name: "participantCapacity", label: "Participant capacity (athletes)", type: "number" }, { name: "teamCapacity", label: "Team capacity", type: "number" }, { name: "institutionCapacity", label: "Institution limit (number of institutions)", type: "number" },
          { name: "perInstitutionParticipants", label: "Athletes per institution", type: "number" }, { name: "perInstitutionTeams", label: "Teams per institution", type: "number" }, { name: "maxEventsPerParticipant", label: "Events per athlete", type: "number" },
          { name: "waitlistEnabled", label: "Waitlist when full", type: "checkbox" },
          { name: "waitlistPromotion", label: "Waitlist promotion", type: "select", options: opts(WAITLIST_PROMOTION), showIf: { waitlistEnabled: ["true"] } }, { name: "waitlistExpiryDays", label: "Waitlist places expire after (days)", type: "number", showIf: { waitlistEnabled: ["true"] } },
          { name: "approvalSteps", label: "Review steps before approval (in this order; none = athletes are approved once verified at the desk, teams by the organiser)", type: "multi", options: opts(APPROVAL_STEPS).filter((o) => t.scope !== "INTERNAL" || o.value !== "INSTITUTION") },
          { name: "withdrawal", label: "Withdrawals by applicants", type: "select", options: opts(WITHDRAWAL_RULES) }, { name: "correctionDays", label: "Days to answer a correction request (default deadline)", type: "number" },
          { name: "institutionConfirmation", label: "Institution confirmation in verification (unset: mandatory only when it is a review step)", type: "select", options: opts(INSTITUTION_CONFIRMATION).filter((o) => t.scope !== "INTERNAL" || o.value === "NOT_REQUIRED") },
          { name: "appealsEnabled", label: "Participants may appeal verification decisions", type: "checkbox" }, { name: "appealDays", label: "Days to appeal a decision", type: "number", showIf: { appealsEnabled: ["true"] } },
          { name: "paymentRequired", label: "Payment required (configuration only — no online payment is connected)", type: "checkbox" }, { name: "notes", label: "Notes", type: "textarea" },
        ]} />
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Registration form</h2>
          <p className="text-small text-muted">Extra questions for this tournament, from fixed field types only (no custom code). They are versioned with the settings: applicants answer the published version.</p>
          <EntityList endpoint={ep} op="form-field" removeOp="remove-form-field" moveOp="move-form-field" disabled={await may("tournament_settings.manage_registration")} empty="No extra questions: the form has the athlete profile, the event and the documents configured on the Documents tab." addLabel="Add a question"
            fields={[
              { name: "label", label: "Question", type: "text", required: true }, { name: "key", label: "Key (stable id, e.g. jersey_size)", type: "text", required: true },
              { name: "fieldType", label: "Field type", type: "select", required: true, options: opts(FIELD_TYPES) }, { name: "required", label: "Required", type: "checkbox" },
              { name: "options", label: "Options (one per line)", type: "textarea", showIf: { fieldType: ["SELECT", "RADIO", "MULTI_SELECT"] } },
              { name: "validation.minLength", label: "Minimum length", type: "number", showIf: { fieldType: ["TEXT", "LONG_TEXT"] } }, { name: "validation.maxLength", label: "Maximum length", type: "number", showIf: { fieldType: ["TEXT", "LONG_TEXT"] } },
              { name: "validation.format", label: "Format", type: "select", options: opts(TEXT_FORMATS), showIf: { fieldType: ["TEXT"] } },
              { name: "validation.min", label: "Minimum (number / choices)", type: "number", showIf: { fieldType: ["NUMBER", "MULTI_SELECT"] } }, { name: "validation.max", label: "Maximum (number / choices)", type: "number", showIf: { fieldType: ["NUMBER", "MULTI_SELECT"] } },
              { name: "validation.minDate", label: "Earliest date", type: "date", showIf: { fieldType: ["DATE"] } }, { name: "validation.maxDate", label: "Latest date", type: "date", showIf: { fieldType: ["DATE"] } },
              { name: "appliesTo", label: "Asked in", type: "select", options: opts(FIELD_APPLIES) }, ...scopeFields.filter((f) => f.name !== "participantCategory"), { name: "gender", label: "Only for events of category", type: "select", options: [{ value: "MALE", label: "Men" }, { value: "FEMALE", label: "Women" }, { value: "MIXED", label: "Mixed" }] },
              { name: "visibility", label: "Filled in by", type: "select", options: opts(FIELD_VISIBILITY) }, { name: "lockedAfterSubmit", label: "Locked after submission (reviewers can still ask for it in a correction)", type: "checkbox" },
              { name: "description", label: "Help text", type: "textarea" },
            ]}
            rows={formFields.map((f) => ({ id: f.id, title: f.label, subtitle: `${FIELD_TYPES[f.fieldType] ?? f.fieldType} · key ${f.key}${f.options.length ? ` · ${f.options.join(" / ")}` : ""}${f.description ? `\n${f.description}` : ""}`, badges: [...(f.required ? [{ label: "Required" }] : []), ...(f.visibility === "REVIEWERS" ? [{ label: "Staff only", tone: "info" as const }] : []), { label: FIELD_APPLIES[f.appliesTo as keyof typeof FIELD_APPLIES] ?? f.appliesTo }],
              values: { key: f.key, label: f.label, description: f.description ?? "", fieldType: f.fieldType, required: f.required, options: f.options.join("\n"), "validation.minLength": f.validation.minLength ?? "", "validation.maxLength": f.validation.maxLength ?? "", "validation.format": f.validation.format ?? "", "validation.min": f.validation.min ?? "", "validation.max": f.validation.max ?? "", "validation.minDate": f.validation.minDate ?? "", "validation.maxDate": f.validation.maxDate ?? "", appliesTo: f.appliesTo, sportId: f.sportId ?? "", eventId: f.eventId ?? "", gender: f.gender ?? "", visibility: f.visibility, lockedAfterSubmit: f.lockedAfterSubmit } }))} />
        </section>
        <SectionForm endpoint={ep} body={{ op: "fee" }} disabled={await may("tournament_settings.manage_registration")} initial={{ fee: t.entryFee ?? "" }} fields={[{ name: "fee", label: "Entry fee (₹)", type: "number", hint: "Recorded by hand until a payment provider is connected." }]} />
      </div>
    );
  } else if (tab === "teams") {
    body = <SectionForm endpoint={ep} body={{ op: "section", section: "teams" }} disabled={await may("tournament_settings.manage_team_rules")} initial={sec("teams")} note="Squad rules for this tournament, checked on every squad (the smallest configured maximum applies, together with each team event's own squad sizes). Leave a value empty when the rules don't set it: squads then show it as not configured. Squad deadlines are on the Deadlines tab (team submission, final roster, replacements)." fields={[
      { name: "minTeamSize", label: "Minimum team size", type: "number" }, { name: "maxTeamSize", label: "Maximum team size", type: "number" }, { name: "starters", label: "Starting players", type: "number" }, { name: "substitutes", label: "Substitutes", type: "number" }, { name: "squadSize", label: "Squad size", type: "number" },
      { name: "managerRequired", label: "Team manager required", type: "checkbox" }, { name: "captainRequired", label: "Captain required", type: "checkbox" }, { name: "sameInstitution", label: "All players from the same institution", type: "checkbox" },
      { name: "minStarters", label: "Minimum starting lineup", type: "number" }, { name: "maxStarters", label: "Maximum starting lineup", type: "number" }, { name: "maxReserves", label: "Reserves allowed", type: "number" }, { name: "matchSheetMax", label: "Players allowed on the match sheet", type: "number" },
      { name: "viceCaptainRequired", label: "Vice-captain required", type: "checkbox" }, { name: "minPerGender", label: "Mixed events: at least this many of each gender", type: "number" },
      { name: "positions", label: "Allowed positions (comma-separated, optional)", type: "text" }, { name: "mandatoryPositions", label: "Positions that must be filled (comma-separated)", type: "text" },
      { name: "replacementLimit", label: "Replacements allowed per team", type: "number" }, { name: "replacementsAfterLock", label: "Replacements allowed after the squad is locked", type: "checkbox" },
      { name: "changesAfterApproval", label: "Changes after squad approval", type: "select", options: [{ value: "NONE", label: "Only by replacement request" }, { value: "REOPEN", label: "The team may reopen the squad (needs approval again)" }] },
      { name: "multipleTeamsPerEvent", label: "A player may be in more than one team of the same event", type: "checkbox" }, { name: "overridesAllowed", label: "Authorised organisers may approve a squad that breaks a rule (with a reason)", type: "checkbox" },
      { name: "compositionRules", label: "Team composition rules", type: "textarea" }, { name: "replacementRules", label: "Replacement rules", type: "textarea" }, { name: "substitutionRules", label: "Substitution rules", type: "textarea" },
    ]} />;
  } else if (tab === "format") {
    body = <SectionForm endpoint={ep} body={{ op: "section", section: "competition" }} disabled={await may("tournament_settings.update")} initial={sec("competition")} note="The overall format; each event can still set its own format and fixtures in Competition. Separate from scope and governing body." fields={[
      { name: "format", label: "Overall format", type: "select", options: opts(COMPETITION_FORMATS) }, { name: "customFormat", label: "Describe the custom format", type: "text", showIf: { format: ["CUSTOM"] } },
      { name: "bestOf", label: "Best of (series)", type: "number", showIf: { format: ["BEST_OF"] } }, { name: "groups", label: "Number of groups", type: "number", showIf: { format: ["GROUP_STAGE", "GROUPS_KNOCKOUT"] } }, { name: "qualifiersPerGroup", label: "Qualifiers per group", type: "number", showIf: { format: ["GROUPS_KNOCKOUT"] } },
      { name: "rulebookUnavailableReason", label: "If the official rulebook isn't available: why, and where the configured rules come from", type: "textarea" }, { name: "notes", label: "Notes", type: "textarea" },
    ]} />;
  } else if (tab === "documents") {
    const reqs = await prisma.tournamentRequirement.findMany({ where: { tournamentId: id, active: true }, orderBy: { createdAt: "asc" } });
    body = (
      <div className="space-y-3">
        <p className="text-small text-muted">Ask only for what the tournament needs. Documents linked to a document type are collected at registration; others are checked by the verification desk.</p>
        <EntityList endpoint={ep} op="requirement" removeOp="remove-requirement" disabled={await may("tournament_settings.manage_registration")} empty="No documents or declarations required." addLabel="Add a requirement"
          fields={[{ name: "kind", label: "Kind", type: "select", required: true, options: opts(REQUIREMENT_KINDS) }, { name: "name", label: "Name", type: "text", required: true }, { name: "docType", label: "Collected as document type", type: "select", options: DOC_TYPES.map((d) => ({ value: d, label: DOC_LABEL[d] })) }, { name: "appliesTo", label: "Provided by", type: "select", options: [{ value: "PARTICIPANT", label: "Each participant" }, ...(t.scope !== "INTERNAL" ? [{ value: "INSTITUTION", label: "Each institution" }] : []), { value: "TEAM", label: "Each team" }] }, ...scopeFields, { name: "mandatory", label: "Mandatory", type: "checkbox" }, { name: "deadline", label: "Deadline", type: "datetime" }, { name: "formats", label: "Accepted formats", type: "text" }, { name: "verification", label: "Verification", type: "select", options: [{ value: "CHECK", label: "Checked by staff" }, { value: "NONE", label: "Not checked" }] }, { name: "ruleSource", label: "Rule source", type: "text" }, { name: "version", label: "Form version", type: "text" }, { name: "description", label: "Description", type: "textarea" }]}
          rows={reqs.map((r) => ({ id: r.id, title: r.name, subtitle: `${REQUIREMENT_KINDS[r.kind as keyof typeof REQUIREMENT_KINDS]}${r.docType ? ` · ${DOC_LABEL[r.docType as keyof typeof DOC_LABEL] ?? r.docType}` : ""} · ${r.appliesTo.toLowerCase()} · ${appliesText(r)}${r.deadline ? ` · due ${formatIst(r.deadline)}` : ""}${r.ruleSource ? `\nSource: ${r.ruleSource}` : ""}`, badges: [...(r.needsConfirmation ? [{ label: "carried over — confirm", tone: "warning" as const }] : []), { label: r.mandatory ? "mandatory" : "optional", tone: r.mandatory ? "info" as const : "neutral" as const }], values: { kind: r.kind, name: r.name, docType: r.docType ?? "", appliesTo: r.appliesTo, participantCategory: r.participantCategory, sportId: r.sportId ?? "", eventId: r.eventId ?? "", mandatory: r.mandatory, deadline: toLocalInZone(r.deadline, t.timezone), formats: r.formats ?? "", verification: r.verification, ruleSource: r.ruleSource ?? "", version: r.version ?? "", description: r.description ?? "" } }))} />
      </div>
    );
  } else if (tab === "deadlines") {
    const dls = await prisma.tournamentDeadline.findMany({ where: { tournamentId: id, active: true }, orderBy: { at: "asc" } });
    const hist = await prisma.tournamentActivity.findMany({ where: { tournamentId: id, category: "DEADLINE" }, orderBy: { createdAt: "desc" }, take: 30 });
    body = (
      <div className="space-y-4">
        <p className="text-small">Registration: {formatIst(t.registrationOpensAt)} → {formatIst(t.registrationClosesAt)} (change with <Link className="underline" href={`/admin/tournaments/${id}/manage?action=change-dates`}>Change dates</Link>). Tournament: {t.startDate ?? "?"} – {t.endDate ?? "?"}. Times are in {t.timezone}. Changing a deadline never reopens a closed step by itself.</p>
        <EntityList endpoint={ep} op="deadline" removeOp="remove-deadline" removeReason disabled={await may("tournament_settings.manage_deadlines")} empty="No other deadlines set." addLabel="Add a deadline"
          fields={[{ name: "kind", label: "Deadline", type: "select", required: true, options: opts(DEADLINE_KINDS).filter((o) => o.value !== "LATE_REGISTRATION") }, { name: "label", label: "Name (for “Other”)", type: "text" }, { name: "at", label: "Date and time", type: "datetime", required: true }, { name: "eventId", label: "Only for event", type: "select", options: eventOpts }, { name: "reason", label: "Reason (required once settings are published)", type: "text" }]}
          rows={dls.map((d) => ({ id: d.id, title: d.label ?? DEADLINE_KINDS[d.kind as keyof typeof DEADLINE_KINDS], subtitle: `${formatIst(d.at)}${d.eventId ? ` · ${nameOf(d.eventId, eventOpts)}` : ""}`, values: { kind: d.kind, label: d.label ?? "", at: toLocalInZone(d.at, t.timezone), eventId: d.eventId ?? "", reason: "" } }))} />
        {hist.length > 0 && <details className="text-small"><summary className="cursor-pointer">Deadline history</summary><ul className="mt-2 list-disc pl-5">{hist.map((h) => <li key={h.id}>{formatIst(h.createdAt)} · {h.actorName} · {h.action}{h.oldValue ? `: ${formatIst(new Date(h.oldValue))}` : ""}{h.newValue ? ` → ${formatIst(new Date(h.newValue))}` : ""}{h.reason ? ` — ${h.reason}` : ""}</li>)}</ul></details>}
      </div>
    );
  } else if (tab === "review") {
    const [problems, draft] = await Promise.all([configProblems(id), buildSnapshot(id)]);
    const changes = diffSnapshots(published ? (JSON.parse(published.snapshot) as ConfigSnapshot) : null, draft);
    const canPublish = await can(me, "tournament_settings.publish", { tournamentId: id });
    const canSubmit = await can(me, "tournament_settings.submit_approval", { tournamentId: id });
    const canApprove = await can(me, "tournament_settings.approve");
    const blocked = problems.errors.length ? problems.errors.join(" ") : s.requiresApproval && s.state !== "APPROVED" ? "These settings need approval before publishing." : s.state === "PENDING_APPROVAL" ? "Waiting for approval." : null;
    body = (
      <div className="space-y-6">
        <p className="text-small">State: <Badge tone={s.state === "PUBLISHED" ? "success" : s.state === "PENDING_APPROVAL" ? "info" : s.state === "APPROVED" ? "success" : "warning"}>{s.state === "DRAFT" ? (published ? "unpublished changes" : "draft (never published)") : s.state.toLowerCase().replace("_", " ")}</Badge> · current published version: {s.publishedVersion ?? "none"} · approval {s.requiresApproval ? "required" : "not required"}</p>
        {problems.errors.length > 0 && <Alert tone="danger" title="Must be fixed before publishing"><ul className="list-disc pl-5">{problems.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></Alert>}
        {problems.warnings.length > 0 && <Alert tone="warning" title="Check these"><ul className="list-disc pl-5">{problems.warnings.map((e, i) => <li key={i}>{e}</li>)}</ul></Alert>}
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">{published ? `Changes since version ${published.version}` : "Everything in this first version"} ({changes.length})</h2>
          <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-xl border border-border text-small">{changes.map((c, i) => <li key={i} className="p-2"><span className="font-semibold">{c.area}</span> · {c.item} · {c.field}</li>)}{!changes.length && <li className="p-2 text-muted">No changes.</li>}</ul>
        </section>
        {s.requiresApproval && (
          <div className="flex flex-wrap gap-2">
            {canSubmit && s.state === "DRAFT" && <ActButton endpoint={ep} body={{ op: "submit" }} label="Submit for approval" done="Submitted" variant="primary" />}
            {s.state === "PENDING_APPROVAL" && (s.submittedById === me.id || canApprove) && <ActButton endpoint={ep} body={{ op: "withdraw" }} label="Withdraw submission" done="Withdrawn" variant="ghost" />}
            {canApprove && s.state === "PENDING_APPROVAL" && s.submittedById !== me.id && (<>
              <ActButton endpoint={ep} body={{ op: "decide", decision: "APPROVED" }} label="Approve" done="Approved" variant="primary" />
              <ActButton endpoint={ep} body={{ op: "decide", decision: "CHANGES_REQUESTED" }} label="Request corrections" done="Returned" prompt="What needs to change?" />
              <ActButton endpoint={ep} body={{ op: "decide", decision: "REJECTED" }} label="Reject" done="Rejected" variant="danger" prompt="Why is it rejected?" />
            </>)}
          </div>
        )}
        {canApprove && <ActButton endpoint={ep} body={{ op: "requires-approval", on: !s.requiresApproval }} label={s.requiresApproval ? "Stop requiring approval" : "Require approval for these settings"} done="Updated" variant="ghost" />}
        <PublishPanel endpoint={ep} hasPublished={!!published} canPublish={canPublish && !closed} blocked={blocked} />
        {(await can(me, "tournament_settings.export", { tournamentId: id })) && <p className="text-small"><a className="underline" href={`${ep}?export=1`}>Download the published settings (JSON)</a> · <a className="underline" href={`${ep}?export=draft`}>Download the draft</a></p>}
      </div>
    );
  } else if (tab === "history") {
    const canHist = await can(me, "tournament_settings.view_history", { tournamentId: id });
    const revs = canHist ? await prisma.tournamentConfigRevision.findMany({ where: { tournamentId: id }, orderBy: [{ version: "desc" }, { createdAt: "desc" }] }) : [];
    const shown = v ? revs.find((r) => r.version === Number(v) && r.kind === "PUBLISHED") : null;
    const acts = canHist ? await prisma.tournamentActivity.findMany({ where: { tournamentId: id, category: { in: ["SETTINGS", "DEADLINE"] } }, orderBy: { createdAt: "desc" }, take: 100 }) : [];
    body = !canHist ? <p className="text-muted">You can&apos;t see the settings history.</p> : (
      <div className="space-y-6">
        <ul className="divide-y divide-border rounded-xl border border-border text-small">
          {revs.map((r) => <li key={r.id} className="p-3"><span className="font-semibold">Version {r.version}</span> · {r.kind.toLowerCase().replace("_", " ")} · {formatIst(r.createdAt)} · {r.actorName}{r.reason ? ` — ${r.reason}` : ""}{r.comments ? ` — ${r.comments}` : ""}{r.changes ? ` · ${JSON.parse(r.changes).length} change(s)` : ""}{r.kind === "PUBLISHED" && <> · <Link className="underline" href={`?tab=history&v=${r.version}`}>view</Link></>}</li>)}
          {!revs.length && <li className="p-3 text-muted">Nothing published yet.</li>}
        </ul>
        {shown && (() => { const c = JSON.parse(shown.snapshot) as ConfigSnapshot; return (
          <section className="space-y-2 rounded-xl border border-border p-4 text-small">
            <h2 className="text-xl font-semibold">Version {shown.version} as published</h2>
            <p>Scope: {SCOPE_LABEL[c.scope as TournamentScope] ?? c.scope} · governing bodies: {c.governingBodies.map((g) => g.name).join(", ") || "none"} · rulebooks: {c.rulebooks.map((r) => `${r.title} v${r.version}`).join(", ") || "none"}</p>
            <p>Registration modes: {c.sections.registration.modes.join(", ") || "—"} · late registration: {yes(c.sections.registration.lateRegistrationAllowed)} · waitlist: {yes(c.sections.registration.waitlistEnabled)}</p>
            <p className="font-semibold">Eligibility</p><ul className="list-disc pl-5">{c.criteria.map((x) => <li key={x.id}>{x.name} — {x.kind}{x.kind === "AGE_RANGE" ? ` ${String(x.params.minAge ?? "–")}–${String(x.params.maxAge ?? "–")} on ${String(x.params.cutoffDate)}` : ""}{x.ruleSource ? ` (source: ${x.ruleSource})` : ""}</li>)}{!c.criteria.length && <li>none</li>}</ul>
            <p className="font-semibold">Documents</p><ul className="list-disc pl-5">{c.requirements.map((x) => <li key={x.id}>{x.name}{x.mandatory ? "" : " (optional)"}</li>)}{!c.requirements.length && <li>none</li>}</ul>
            <p className="font-semibold">Rules</p><ul className="list-disc pl-5">{c.rules.map((x) => <li key={x.id}>{x.title}</li>)}{!c.rules.length && <li>none</li>}</ul>
          </section>
        ); })()}
        <section><h2 className="mb-2 text-xl font-semibold">All changes</h2><ul className="divide-y divide-border rounded-xl border border-border text-small">{acts.map((a) => <li key={a.id} className="p-2">{formatIst(a.createdAt)} · {a.actorName} · {a.action}{a.field ? ` · ${a.field}` : ""}{a.reason ? ` — ${a.reason}` : ""}</li>)}</ul></section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Settings & rules" description={`${t.name} · ${s.publishedVersion ? `published version ${s.publishedVersion}` : "not published yet"}${s.state === "DRAFT" && s.publishedVersion ? " · unpublished changes" : ""}${s.state === "PENDING_APPROVAL" ? " · waiting for approval" : ""}`} />
      {lockMsg && <Alert tone="info">{lockMsg}</Alert>}
      <nav aria-label="Settings sections" className="flex flex-wrap gap-2 border-b border-border pb-2">
        {TABS.map(([k, label]) => <Link key={k} href={`?tab=${k}`} aria-current={tab === k ? "page" : undefined} className={`rounded-full px-3 py-1.5 text-small font-medium ${tab === k ? "bg-tint text-tint-fg" : "hover:bg-surface-2"}`}>{label}</Link>)}
      </nav>
      {body}
    </div>
  );
}
