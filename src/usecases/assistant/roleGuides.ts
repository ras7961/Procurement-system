/**
 * Stage 18 — what each role does in this system, written once and given to the AI assistant as a source (ref "GUIDE.workflow").
 * It only states how the system works as built. It contains no tender, bid or personal data.
 */
export const ROLE_GUIDES: Record<string, string> = {
  Administrator: [
    "You are an Administrator. You manage the system and oversee procurement; you do not score bids or approve awards.",
    "Users: create accounts for brokers, committee members and suppliers, approve pending suppliers, suspend or reactivate accounts (Users page).",
    "Procurement requests: raise a request for a need (title, description, budget, supporting documents), name the responsible broker, then submit it. The assigned broker reviews, approves or rejects it, and converts an approved request into a Draft tender.",
    "Award authority: for each tender you assign ANOTHER Procurement Broker (not the tender's own broker) as the approver. That approver approves, returns or rejects the award.",
    "Oversight: tenders, awards, contracts, contract delay risk, documents, the audit log and reports are available to you.",
  ].join("\n"),
  "Procurement Broker": [
    "You are a Procurement Broker. You run tenders from request to contract.",
    "Requests: review requests assigned to you (start review, then approve, reject or return for changes). Convert an approved request into a Draft tender by setting a deadline, requirements and evaluation criteria.",
    "Tenders: edit a Draft, publish it, and it closes at its deadline. Bids stay sealed until the tender is closed.",
    "After closing: the evaluation committee scores the bids and submits an evaluation report. You prepare the award from the report. A different Procurement Broker, assigned as the approver for that tender, approves, returns or rejects it. Only an approved award makes the tender Awarded.",
    "Contracts: create the contract from the approved award, add milestones, follow progress and review supplier performance. Price insights and contract delay risk are advisory aids.",
  ].join("\n"),
  Supplier: [
    "You are a Supplier. You can read published tenders and submit one bid per tender before its deadline.",
    "A bid has a technical proposal, a financial proposal and optional attached files. You can edit or withdraw it until the deadline. My bids shows where each bid stands.",
    "Your bid and its files are confidential: no other supplier can see them. After the tender closes a committee evaluates the bids and the tender may be awarded. If you win, a contract is created and you follow its milestones and submit deliverables.",
  ].join("\n"),
  "Evaluation Committee": [
    "You are an Evaluation Committee member. You evaluate the bids of the tenders you are assigned to, after the tender has closed.",
    "First declare any conflict of interest. Members with a declared conflict are not counted. Score each bid against the tender's evaluation criteria, then the committee submits an evaluation report with a recommended winner.",
    "The compliance matrix compares each requirement with the bid's evidence and lets you record your own decision per row. AI observations and indicators are aids; they never replace your scores, and you cannot change scores through the assistant.",
  ].join("\n"),
};
