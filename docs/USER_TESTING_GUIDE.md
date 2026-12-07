# User Testing Guide (Stage 10.2)

How to try the whole system with realistic **synthetic** data, in an isolated demo database, without touching your normal development data.

> Everything here is invented: companies, people, amounts and e-mail addresses (all on the reserved `.test` domain). Do not use real data or real passwords in demo mode.

## 1. Set up

You need MongoDB running (a **replica set** is recommended; award approval and contract creation use transactions where available) and the project installed (`npm install`).

Add these to `.env.local` (see `.env.demo.example`; never commit real values):

```
MONGODB_DEMO_URI=mongodb://127.0.0.1:27017        # your local MongoDB
MONGODB_DEMO_DB_NAME=procurement_demo             # must be procurement_demo or procurement_demo_<suffix>
DEMO_SEED_PASSWORD=<a password of your choice, 12+ characters>
```

Then:

| Command | What it does |
|---|---|
| `npm run demo:seed` | Seeds an **empty** demo database (takes about a minute; it waits for tender deadlines to pass). Does nothing if already seeded. |
| `npm run demo:dev` | Starts the app in demo mode on **http://localhost:3100** (development server). |
| `npm run build` then `npm run demo:start` | Same, with the production build. |
| `npm run demo:reset -- --confirm-reset=<your demo db name>` | Drops the demo database's collections and seeds again. |
| `npm run dev` | The **normal** development server (normal database, no demo data, no banner). |

Demo mode shows a yellow **DEMO MODE** banner on every page. If you do not see it, you are not in demo mode.

## 2. Accounts

All demo accounts use the password you put in `DEMO_SEED_PASSWORD`. It is never printed or stored in clear text.

| Account | Role | State / notes |
|---|---|---|
| admin@demo.test | Administrator | Active. The only Administrator, and the award-authority administrator in demo mode. |
| broker1@demo.test, broker2@demo.test | Procurement Broker | Active. Each approves the other's awards (a broker cannot approve their own tender's award). |
| supplier1–supplier4@demo.test | Supplier | Active, profile **Verified**. |
| supplier5@demo.test | Supplier | Active, profile **not verified** (a broker can verify it; the system does not block unverified suppliers from bidding). |
| supplier6@demo.test | Supplier | **Pending** (self-registered; cannot sign in until approved). |
| supplier7@demo.test | Supplier | **Suspended** (cannot sign in). |
| committee1–committee4@demo.test | Evaluation Committee | Active. |
| committee5@demo.test | Evaluation Committee | **Inactive** (cannot sign in). |

## 3. What is in the data

| Tender | Owner | State |
|---|---|---|
| Primary School Furniture Supply | broker1 | Draft |
| Health Centre Medical Equipment Supply | broker1 | Published; bids from supplier2 and supplier4 and a **withdrawn** bid from supplier3 (supplier1 is free to bid) |
| Municipal Office Network Upgrade | broker2 | Published, no bids |
| Rural Road Maintenance Works | broker1 | Closed; committee assigned and declared, nothing scored |
| Water Supply Pump Replacement | broker2 | Closed, evaluation in progress (partly scored; committee4 declared a conflict) |
| Library Digitisation Consultancy | broker1 | Evaluation report submitted; award **Pending approval** |
| District Office Renovation Works | broker1 | Award **Approved**, tender Awarded, contract **Active** with 3 milestones (Completed, In Progress, Pending), an amendment and performance records |
| Ambulance Fleet Procurement | broker2 | Award **Returned for reevaluation**; a reevaluation round is open |
| Stadium Lighting Study | broker2 | Cancelled |
| Records Archive Shelving Supply | broker1 | Award **Rejected** |

Notifications were generated from the recorded workflow events. Synthetic documents and AI analyses are not seeded (see Known limitations).

## 4. Scenarios by role

### Administrator (admin@demo.test)
1. **Users:** filter by status; find supplier6 (Pending) and approve it; suspend and reactivate a user. Try to change your own status or another Administrator: it is refused.
2. **Create an account:** create a broker, committee member or supplier. Administrators cannot be created here.
3. **Roles:** open Roles and confirm there are exactly four fixed roles.
4. **Award authority:** assign an approver to the Library Digitisation tender (use broker2); the tender's own broker and the assigner cannot hold it.
5. **Committee:** open the Water Supply tender's committee; see the declared conflict.
6. **Dashboard and Reports:** run a report and a CSV export; numbers cover all tenders.

### Procurement Broker (broker1@demo.test)
1. **Tenders:** create a tender, save as Draft, set up evaluation, publish; edit the Draft furniture tender.
2. **Bids:** open the Health Centre tender's bids page. While the tender is Published, listing bids is refused (sealed bids); on the closed tenders (for example Rural Road) the bids are visible.
3. **Suppliers:** verify supplier5's profile.
4. **Contract:** open the District Office contract; add a milestone, progress one, add an amendment, record performance, and try Suspend (confirmation dialog).
5. Sign in as **broker2** and approve or return the Library Digitisation award (the authority must be assigned first, see Administrator step 4).

### Supplier (supplier1@demo.test)
1. **Bid:** open the Health Centre tender and submit a bid (technical and financial proposal). Try submitting twice: refused. Withdraw it.
2. **My profile** and **My bids**: only your own records appear.
3. Open another supplier's bid or an award page by URL: refused or not found.
4. Sign in as **supplier5** (unverified profile) and see how the profile shows its verification status.
5. Try **supplier6** and **supplier7**: sign-in is refused (Pending, Suspended).

### Evaluation Committee (committee1@demo.test)
1. **Assigned tenders:** only tenders you are assigned to appear.
2. **Conflict declaration:** open the Rural Road tender (already declared); on Water Supply, sign in as committee4 and see the conflict recorded.
3. **Score:** on Water Supply, score the remaining bids and complete evaluations (Works uses the lowest-evaluated-price method: technical qualification only).
4. **Report:** submit the evaluation report for a tender once all conflict-free members have completed. This produces a recommendation, **never an award decision**.
5. **Reevaluation:** on Ambulance Fleet Procurement, see the open reevaluation round.

## 4b. Added after Stage 10.2 (Stages 11 to 15)

Only the scenarios marked "checked by an automated browser test" have been run by a test; the rest are written from the design and have not been walked through by hand.

**Careful: sign-in lockout (Stage 11).** Five wrong passwords for one e-mail within 15 minutes lock that e-mail for 15 minutes ("Too many sign-in attempts"). Typing a wrong password on purpose in a demo can lock a demo account. To unlock: wait 15 minutes, have the Administrator reset the password, or run the demo reset (section 6).

- **Administrator, edit an account:** on Users choose Edit, change the name or e-mail, save. Another Administrator cannot be edited; your own profile can. (Checked by an automated browser test.)
- **Administrator, reset a password:** on Users choose Reset password and confirm. A temporary password is shown once; copy it. The user signs in with it and is sent to Change password before anything else. Not available for yourself or another Administrator. (Checked by an automated browser test.)
- **Any user, change your password:** "Change password" in the header. After a change, your other sessions stop working. (Checked by an automated browser test.)
- **Administrator, audit log (Stage 13):** open Audit log after doing some of the actions above; filter by action or outcome. No passwords appear.
- **Broker, Committee or Administrator, AI analysis (Stage 12):** open a Closed tender's AI analysis, run an analysis, then ask a follow-up. This needs Ollama and `OLLAMA_MODEL` (see the README). Without it the screen says the AI is unavailable. The adapter has not yet been run against a real model.
- **Look (Stage 15):** the front page, header, dashboard charts and AI analysis cards use the Ethiopian-inspired theme. If a page looks unstyled, stop the server, delete the `.next` folder and start it again.

## 5. Cross-role security checks

- A supplier opens `/users`, `/roles`, `/authority`, `/reports`: refused.
- A committee member opens a tender they are not assigned to: not found / refused.
- A broker tries to approve an award on their own tender: refused (conflict of interest).
- A signed-out visitor opens any page but login and register: redirected to sign in.
- A supplier never sees competitors' bids or amounts; a broker sees bids only after the tender is closed.
- Change a URL id to another user's record: refused, and no other account's data is shown.

## 6. Reset

`npm run demo:reset -- --confirm-reset=<your demo database name>` removes only the collections of the demo database and seeds again. Without the exact confirmation flag nothing is changed. Stop the demo server first for a clean state; sessions end when it stops.

## 7. Safeguards

- Demo commands read **only** `MONGODB_DEMO_URI` / `MONGODB_DEMO_DB_NAME`. They never fall back to `MONGODB_URI`.
- The database name must match `procurement_demo` or `procurement_demo_<suffix>`; reserved names (`procurement`, `procurement_dev`, `admin`, `local`, `test`, ...) and the normal database name are refused.
- Production (`NODE_ENV=production`) and non-local hosts are refused (the latter unless `DEMO_ALLOW_REMOTE_HOST=yes`).
- Reset drops collections in that one database only; it never drops other databases or the server.
- Seeding never runs at app start-up; the demo server only reads data.
- Messages never contain the connection string, passwords or tokens.
