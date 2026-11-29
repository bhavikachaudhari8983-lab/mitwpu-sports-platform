# AIU athlete registration, and how the platform can use it

Prepared 29 Nov 2026 for the meeting with the Director of Sports. Sources: the AIU Sports Division page
(aiu.ac.in/Sports Division.php), the AIU portal (sports.aiu.ac.in), the "Manual of Process of AIU Athlete Registration"
(17 pages, hosted by Pondicherry University), and the **AIU Sports Rules and Regulations 2026 ("Khel Vidhi", 176 pages)**,
chapter 8 on eligibility.

## 1. What AIU is

The **Association of Indian Universities** runs inter-university sport in India through its Sports Division. It is
recognised by the Sports Ministry as a National Sports Promotion Organisation. It organises the zonal, inter-zonal and
All-India inter-university tournaments (206 events), the national university games, and selects university teams for
FISU and AUSF events.

## 2. The AIU Sports Management System (sports.aiu.ac.in)

Two kinds of account: **University** (submits host proposals and team participation) and **Student** (the athlete).

How an athlete registers (from the manual):

1. Creates a *Student* account: name, email, institution (picked from AIU's list), password. Confirms the email (link valid 60 minutes).
2. Fills the profile:
   - Personal: first/middle/last name, father's and mother's name, date of birth, gender, address.
   - Contact: phone, WhatsApp, email.
   - Education: 10th and 12th year, board and marks, **with the certificates uploaded** (PDF/JPG/PNG, max 2 MB).
   - University: college, course, course duration, class, semester.
   - Passport-size photo, signature.
   - Years of previous participation in the current course.
   - **ABC ID** (Academic Bank of Credits, i.e. APAAR) and **NSRS ID** (National Sports Repository System).
   - Clothing sizes (track suit, blazer, shoes).
3. Pays **₹118** (₹100 + 18% GST, non-refundable) through Razorpay.
4. Gets an **AIU Student ID**, a downloadable **Student Certificate** and an **AIU Sports Student ID Card**.
5. Applies for AIU sports events ("Apply for Games").
6. The application goes to the **Director of Sports of their own university**, who approves or rejects it.
   Statuses: Pending → Approved → Confirmed (or Rejected). University approval is mandatory.

## 3. AIU eligibility rules (Khel Vidhi 2026, chapter 8)

| Rule | What it says |
|---|---|
| Age | No minimum. Ordinarily **under 25 on 1 July** of the academic session (unless AIU/FISU/AUSF say otherwise) |
| Proof of age | 10th certificate, birth certificate, passport, or government-approved digital identity record |
| Years of participation | **No maximum**, as long as the athlete stays eligible |
| Student status | Bona fide, regularly enrolled (degree, diploma, PG, doctoral), course of at least 1 year, passed 10+2 |
| Mode | **Regular classroom only** (not distance) |
| One university per year | Can't represent two universities in the same academic year, even after migration |
| Migration | Eligible only after formal migration + regular admission + migration certificate + bona fide certificate |
| Government employees | Full-time government employees ordinarily ineligible |
| Foreign students | Eligible; at most 10% of a team (1 if the team has fewer than 10) |
| Identity | Aadhaar and KYC "compulsory wherever legally permissible"; AIU may use ABC ID, biometrics, QR accreditation |
| Documents at the venue | Eligibility Proforma (signed by Director of Sports, Sports Officer, Registrar), bona fide and admission certificates, ABC ID, university ID card, 10th and 12th copies, Aadhaar, AIU fee receipt, photos, medical certificate where required. Due **one day before** the tournament |

## 4. What this means for our platform

**AIU does not replace verification; it changes who has already done it.** For AIU tournaments, the athlete's own
university has already approved them on the AIU portal, and AIU has their documents. What we found:

- **No public API.** Nothing in the portal, manual or rules mentions an API, a data export or a public way for another
  system to check an AIU Student ID. So we **can't check AIU IDs automatically today.**
- What the athlete *can* give us: their **AIU Student ID**, the **AIU ID card / Student Certificate** (PDF), and the
  **ABC (APAAR) ID** and **NSRS ID**.

What is now built in the platform (foundation):

- Each tournament has a **"Who can enter"** setting: *Our university only*, *Open to other universities*, or
  *AIU inter-university (AIU Student ID required)*.
- Athlete records have fields for **AIU Student ID**, **NSRS ID**, the existing ABC/APAAR ID, and **who confirmed the AIU
  card and when**.

Proposed verification flow for AIU tournaments (to agree in the meeting):

1. The athlete registers on our platform with their AIU Student ID and uploads the AIU ID card/certificate.
2. The visiting university's sports office confirms its list (or sends the signed Eligibility Proforma).
3. Our verification officer checks the card against the proforma and ticks "AIU checked". The tick is recorded with
   their name and time.
4. At the venue, the QR on our athlete card is matched to the person and their university ID. A QR alone never proves
   eligibility.

DigiLocker stays useful for non-AIU tournaments (identity and date of birth straight from government records), and as
a fallback. We can keep both: AIU for AIU events, DigiLocker or a manual ID check for everything else.

## 5. Questions to take to the meeting

1. Does MIT-WPU have **university (institution) login access** on sports.aiu.ac.in? If yes, could the sports office export the approved list for a tournament as a file we import?
2. Will the Director ask AIU (sports@aiu.ac.in) whether they offer, or plan, an **API or verification link** for AIU Student IDs? The rules (8.9.2) say AIU *may* build QR accreditation and centralised databases.
3. For MIT-WPU's own tournaments (Hoop It Up, Summit, inter-department games): must athletes have an AIU ID, or only for AIU-sanctioned events?
4. Is the **₹118 AIU fee** a problem for students who only play internal events? If yes, AIU ID should be required only for AIU tournaments.
5. Which documents must visiting universities send us, and how: the signed Eligibility Proforma per AIU rules, or an online list?
6. Should our platform follow the **AIU age rule (under 25 on 1 July)** by default for inter-university tournaments?
