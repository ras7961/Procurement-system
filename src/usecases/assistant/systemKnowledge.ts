/**
 * Stage 27 — a hand-written, versioned playbook of THIS system: its pages, the actions available on them, the rules that gate an
 * action, the status change it causes and what happens next.
 *
 * It is pure data (no tender, bid or personal record) and it is given to the assistant as a source, so an answer can be specific
 * ("Tenders → open the tender → Publish, but only after a deadline, requirements and criteria are set") instead of generic role
 * advice. It describes the system AS BUILT. When a page or action changes, change it here too.
 *
 * The routes below are the real application routes (see src/app). `renderPlaybook` and `renderPages` format the knowledge for a
 * prompt; the assistant's href allow-list (allowedRoutes.ts) independently restricts links it may return.
 */
export interface KnowledgeAction {
  label: string;
  /** Human page path, e.g. "/tenders/{id}/evaluation". */
  where: string;
  button?: string;
  precondition?: string;
  /** Status change, e.g. "Draft → Published". */
  transition?: string;
  next?: string;
}
export interface KnowledgePage {
  route: string;
  name: string;
  purpose: string;
  actions: KnowledgeAction[];
}
export interface RoleKnowledge {
  summary: string;
  workflow: string[];
  pages: KnowledgePage[];
  glossary: string[];
  tips: string[];
}

const SHARED_GLOSSARY = [
  "Tender statuses: Draft (editable, not visible to suppliers) → Published (suppliers can bid) → Closed (deadline passed, bids unsealed) → Awarded (an approved award exists) or Cancelled.",
  "Bid statuses: Draft/Submitted/Withdrawn; a bid is sealed (content hidden) until the tender is Closed.",
  "Award statuses: PendingApproval → Approved | Rejected | ReturnedForReevaluation. Only an Approved award lets a contract be created.",
  "Contract statuses: Draft → Active → Suspended → Completed | Terminated. Milestones: Pending → In Progress → Completed (or Rejected).",
  "Evaluation: each assigned, conflict-free committee member scores every eligible bid; the committee then submits an evaluation report. AI analyses are advisory and never score or decide.",
];

export const SYSTEM_KNOWLEDGE: Record<string, RoleKnowledge> = {
  Administrator: {
    summary:
      "You manage the system and oversee procurement. You create accounts, verify suppliers, assign award approvers, and can read tenders, awards, contracts, documents, the audit log and reports. You do not score bids or approve an award unless the rules name you.",
    workflow: [
      "Create user accounts (brokers, committee members, suppliers) and approve pending supplier registrations.",
      "A procurement request is raised (by you or staff), assigned to a broker, reviewed and approved, then converted into a Draft tender.",
      "Oversee the tender as the broker publishes it, the committee evaluates it and an award is prepared.",
      "For each tender that needs approval, assign ANOTHER Procurement Broker (never the tender's own broker) as the award approver on the Award authority page.",
      "Track awards, contracts, overdue milestones, delay risk and the audit log.",
    ],
    pages: [
      {
        route: "/users",
        name: "Users",
        purpose: "Create accounts, approve users awaiting approval, suspend or reactivate accounts.",
        actions: [
          { label: "Create a user", where: "/users", button: "Create user", precondition: "A valid e-mail and a role", next: "The user signs in with the temporary password / reset flow." },
          { label: "Approve a pending user", where: "/users", button: "Approve" },
        ],
      },
      {
        route: "/suppliers",
        name: "Suppliers",
        purpose: "Verify supplier registrations and read supplier profiles.",
        actions: [{ label: "Verify a supplier", where: "/suppliers", button: "Verify", transition: "Pending → Verified" }],
      },
      {
        route: "/authority",
        name: "Award authority",
        purpose: "Assign or revoke the broker who may approve an award for a tender.",
        actions: [
          { label: "Assign an award approver", where: "/authority", button: "Assign", precondition: "An active broker who is not the tender's own broker", next: "Only that approver (plus you) sees the pending award." },
        ],
      },
      {
        route: "/requests",
        name: "Procurement requests",
        purpose: "Raise and follow requests for a need before a tender exists.",
        actions: [
          { label: "Raise a request", where: "/requests/new", button: "Save draft", precondition: "Title, description, budget, responsible broker", next: "Submit it; the assigned broker reviews it." },
        ],
      },
      {
        route: "/tenders",
        name: "Tenders",
        purpose: "Oversight of every tender and its AI analyses.",
        actions: [{ label: "Open a tender's AI analyses", where: "/tenders/{id}/analysis", next: "Closed or Awarded tenders only." }],
      },
      {
        route: "/awards",
        name: "Awards",
        purpose: "Oversight of awards and their decisions.",
        actions: [{ label: "Open an award", where: "/awards/{id}", next: "Read the decision history; you can also decide if you are the assigned approver." }],
      },
      {
        route: "/contracts",
        name: "Contracts",
        purpose: "Oversight of contracts and milestones.",
        actions: [{ label: "Open a contract", where: "/contracts/{id}" }],
      },
      {
        route: "/insights/delay-risk",
        name: "Delay risk",
        purpose: "Advisory delay risk for active contracts.",
        actions: [{ label: "Review delay risk", where: "/insights/delay-risk" }],
      },
      { route: "/reports", name: "Reports", purpose: "Read-only procurement reports.", actions: [] },
      { route: "/audit", name: "Audit log", purpose: "Read the audit trail of actions.", actions: [] },
      { route: "/documents", name: "Documents", purpose: "Read stored documents you are allowed to see.", actions: [] },
    ],
    glossary: SHARED_GLOSSARY,
    tips: [
      "The award approver must be a different broker from the tender's own broker.",
      "You cannot change scores or approve on a committee member's behalf.",
    ],
  },

  "Procurement Broker": {
    summary:
      "You run tenders end to end: review requests, convert an approved request into a Draft tender, publish it, work with the committee, prepare the award, then create and manage the contract.",
    workflow: [
      "Open Requests assigned to you: start review, then approve, reject or return for changes.",
      "Convert an approved request into a Draft tender and set a deadline, requirements and evaluation criteria.",
      "Edit and publish the tender. Suppliers can bid until the deadline; bids stay sealed until it closes.",
      "After the deadline the tender is Closed. Read the committee's evaluation report, then prepare the award from it.",
      "A different broker assigned as the approver approves, returns or rejects the award. Only an approved award makes the tender Awarded.",
      "Create the contract from the approved award, add milestones, follow progress and review supplier performance.",
    ],
    pages: [
      {
        route: "/requests",
        name: "Procurement requests",
        purpose: "Review requests assigned to you and convert an approved one into a tender.",
        actions: [
          { label: "Start review", where: "/requests/{id}", button: "Start review", transition: "Submitted → Under Review" },
          { label: "Approve a request", where: "/requests/{id}", button: "Approve", transition: "Under Review → Approved" },
          { label: "Return for changes", where: "/requests/{id}", button: "Return", precondition: "A reason" },
          { label: "Convert to a Draft tender", where: "/tenders/new", precondition: "The request is Approved", next: "You set deadline, requirements and criteria." },
        ],
      },
      {
        route: "/tenders",
        name: "Tenders",
        purpose: "Create, edit, publish, close and follow tenders you own.",
        actions: [
          { label: "Create a draft tender", where: "/tenders/new", button: "Save draft", precondition: "Title, category, budget, deadline", next: "Status Draft." },
          { label: "Edit a draft", where: "/tenders/{id}/edit", precondition: "Status Draft" },
          { label: "Publish", where: "/tenders/{id}", button: "Publish", precondition: "Draft with a future deadline, requirements and criteria", transition: "Draft → Published", next: "Suppliers can bid until the deadline." },
          { label: "Close", where: "/tenders/{id}", button: "Close", precondition: "Published", transition: "Published → Closed", next: "Bids are unsealed; the committee can evaluate." },
          { label: "Read the bids", where: "/tenders/{id}/bids", precondition: "Closed (sealed before)" },
          { label: "Run an AI analysis", where: "/tenders/{id}/analysis", precondition: "Closed" },
          { label: "Prepare the award", where: "/tenders/{id}/evaluation", precondition: "The evaluation report is submitted", next: "An award is created as PendingApproval." },
        ],
      },
      {
        route: "/bids",
        name: "Bids",
        purpose: "Read bids of your tenders after they close.",
        actions: [{ label: "Open a bid", where: "/bids/{id}", precondition: "The tender is Closed" }],
      },
      {
        route: "/awards",
        name: "Awards",
        purpose: "Follow the award of your tenders.",
        actions: [{ label: "Open an award", where: "/awards/{id}", precondition: "An award exists" }],
      },
      {
        route: "/contracts",
        name: "Contracts",
        purpose: "Create a contract from an approved award and manage it.",
        actions: [
          { label: "Create a contract", where: "/contracts/new", button: "Create", precondition: "An Approved award", next: "Status Draft; activate it when ready." },
          { label: "Activate", where: "/contracts/{id}", button: "Activate", transition: "Draft → Active" },
          { label: "Add a milestone", where: "/contracts/{id}", button: "Add milestone", precondition: "Active contract", next: "The supplier delivers; you verify and approve." },
          { label: "Verify a milestone deliverable", where: "/contracts/{id}", button: "Verify", precondition: "The supplier submitted the deliverable" },
          { label: "Complete a milestone", where: "/contracts/{id}", button: "Approve", precondition: "A verified deliverable" },
          { label: "Record a supplier performance review", where: "/contracts/{id}" },
        ],
      },
      {
        route: "/insights/delay-risk",
        name: "Delay risk",
        purpose: "Advisory delay risk for your active contracts.",
        actions: [{ label: "Review delay risk", where: "/insights/delay-risk", next: "Use it to prioritise follow-up, not as a decision." }],
      },
      { route: "/committee", name: "Committee", purpose: "See who evaluates your tenders.", actions: [] },
    ],
    glossary: SHARED_GLOSSARY,
    tips: [
      "Bids are sealed until the tender is Closed; do not expect to read them earlier.",
      "The award is approved by a different broker assigned on the Award authority page, then the tender becomes Awarded.",
      "Price insights and delay risk are advisory indicators, not rules.",
    ],
  },

  Supplier: {
    summary:
      "You read published tenders, submit one bid per tender before its deadline, follow your bids, and manage milestones of contracts you win. Your bid and its files are confidential.",
    workflow: [
      "Find a Published tender you can meet and read its requirements and evaluation criteria.",
      "Submit one bid before the deadline (technical proposal, financial offer, optional files). You can edit or withdraw until the deadline.",
      "Follow the status of each bid on My bids. After the tender closes, a committee evaluates the bids.",
      "If you win, an approved award creates a contract; follow its milestones and submit deliverables.",
    ],
    pages: [
      {
        route: "/tenders",
        name: "Tenders",
        purpose: "Read published tenders and open one to bid.",
        actions: [
          { label: "Open a tender", where: "/tenders/{id}", precondition: "Published" },
          { label: "Submit or edit your bid", where: "/tenders/{id}/bid", precondition: "Before the deadline", next: "One bid per tender; it stays sealed until the tender closes." },
        ],
      },
      {
        route: "/bids",
        name: "My bids",
        purpose: "See where each of your bids stands and its timeline.",
        actions: [{ label: "Open one of my bids", where: "/bids/{id}" }],
      },
      {
        route: "/contracts",
        name: "Contracts",
        purpose: "Follow contracts you won.",
        actions: [
          { label: "Start a milestone", where: "/contracts/{id}", button: "Start", precondition: "Your Active contract, milestone Pending" },
          { label: "Submit a deliverable", where: "/contracts/{id}", button: "Submit deliverable", precondition: "Milestone In Progress", next: "Attach delivery evidence; the broker verifies it." },
        ],
      },
      {
        route: "/suppliers/me",
        name: "My profile",
        purpose: "Complete your supplier profile so you can take part.",
        actions: [{ label: "Complete my profile", where: "/suppliers/me", button: "Save" }],
      },
    ],
    glossary: SHARED_GLOSSARY,
    tips: [
      "You can never see another supplier's bid, the estimated budget of a tender you are bidding on, or any score.",
      "A bid can be edited or withdrawn only before the deadline.",
    ],
  },

  "Evaluation Committee": {
    summary:
      "You evaluate the bids of tenders assigned to you, after the tender closes. You declare any conflict of interest, score each bid against the criteria, then the committee submits an evaluation report.",
    workflow: [
      "Open Committee to see your assignments and their deadlines.",
      "Declare any conflict of interest for each tender. A member with a declared conflict is not counted.",
      "After the tender closes, score every eligible bid against the tender's criteria.",
      "Review the compliance matrix and the AI observations as aids; your own scores are the record.",
      "When every counted member has completed every bid, the committee submits the evaluation report with a recommended winner.",
    ],
    pages: [
      {
        route: "/committee",
        name: "Committee assignments",
        purpose: "See your active assignments and declarations.",
        actions: [
          { label: "Declare a conflict of interest", where: "/committee/{tenderId}", button: "Declare", precondition: "An active assignment", next: "A declared conflict means you are not counted." },
        ],
      },
      {
        route: "/tenders",
        name: "Tenders",
        purpose: "Open the tenders you are assigned to.",
        actions: [{ label: "Open a tender", where: "/tenders/{id}", precondition: "Assigned and Closed" }],
      },
      {
        route: "/tenders/{id}/evaluation",
        name: "Evaluation",
        purpose: "Score bids and follow the collective result.",
        actions: [
          { label: "Score a bid", where: "/tenders/{id}/evaluation", precondition: "Closed, assigned, conflict-free" },
          { label: "View the compliance matrix", where: "/tenders/{id}/evaluation", next: "Record your own decision per requirement; it is not a score." },
        ],
      },
      {
        route: "/tenders/{id}/analysis",
        name: "AI analysis",
        purpose: "Read advisory AI analyses of the closed tender.",
        actions: [{ label: "Open the AI analysis", where: "/tenders/{id}/analysis", next: "AI observations are aids; they never replace your scores." }],
      },
    ],
    glossary: SHARED_GLOSSARY,
    tips: [
      "You cannot change a bid, a score after completion, or award anything.",
      "Members with a declared conflict are not counted toward the quorum.",
    ],
  },
};

/** The workflow, glossary and tips for a role — the "how this role works" part of the playbook. */
export function renderPlaybook(roleName: string): string {
  const k = SYSTEM_KNOWLEDGE[roleName];
  if (k === undefined) return "";
  const article = /^[AEIOU]/i.test(roleName) ? "an" : "a";
  const lines = [
    `You are ${article} ${roleName}. ${k.summary}`,
    "WORKFLOW (in order):",
    ...k.workflow.map((step, i) => `${i + 1}. ${step}`),
    `STATUS AND FIELD GLOSSARY:\n${k.glossary.map((g) => `- ${g}`).join("\n")}`,
    `IMPORTANT RULES:\n${k.tips.map((t) => `- ${t}`).join("\n")}`,
  ];
  return lines.join("\n");
}

/** The pages and their actions for a role — the "how to do it in this screen" part of the playbook. */
export function renderPages(roleName: string): string {
  const k = SYSTEM_KNOWLEDGE[roleName];
  if (k === undefined) return "";
  const lines: string[] = ["PAGES AND ACTIONS (use only these routes and buttons):"];
  for (const page of k.pages) {
    lines.push(`${page.route} — ${page.name}: ${page.purpose}`);
    for (const a of page.actions) {
      const parts = [`- ${a.label}`, `at ${a.where}`];
      if (a.button) parts.push(`button "${a.button}"`);
      if (a.precondition) parts.push(`precondition: ${a.precondition}`);
      if (a.transition) parts.push(`status: ${a.transition}`);
      if (a.next) parts.push(`then: ${a.next}`);
      lines.push(parts.join("; "));
    }
  }
  return lines.join("\n");
}

/** The internal routes a role's playbook mentions. Used to sanity-check helper output and tests. */
export function knownRoutes(roleName: string): string[] {
  const k = SYSTEM_KNOWLEDGE[roleName];
  if (k === undefined) return [];
  return [...new Set(k.pages.map((p) => p.route))];
}
