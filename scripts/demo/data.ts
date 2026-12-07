/**
 * Stage 10.2 — the synthetic demo dataset. Everything here is invented: organisations, people and amounts do not refer to anything real.
 * Email addresses use the reserved `.test` top-level domain, so they can never belong to a real mailbox.
 */
export type DemoRole = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";

export interface DemoPerson {
  readonly key: string;
  readonly fullName: string;
  readonly email: string;
  readonly role: DemoRole;
}

export interface DemoSupplier extends DemoPerson {
  readonly company: string;
  readonly registration: string;
}

export const DEMO_EMAIL_DOMAIN = "demo.test";
const mail = (local: string) => `${local}@${DEMO_EMAIL_DOMAIN}`;

export const ADMIN: DemoPerson = { key: "admin", fullName: "Demo Administrator", email: mail("admin"), role: "Administrator" };

export const BROKERS: readonly DemoPerson[] = [
  { key: "broker1", fullName: "Almaz Tesfaye (Demo Broker 1)", email: mail("broker1"), role: "Procurement Broker" },
  { key: "broker2", fullName: "Dawit Bekele (Demo Broker 2)", email: mail("broker2"), role: "Procurement Broker" },
];

export const COMMITTEE: readonly DemoPerson[] = [
  { key: "committee1", fullName: "Hana Girma (Demo Committee 1)", email: mail("committee1"), role: "Evaluation Committee" },
  { key: "committee2", fullName: "Samuel Kebede (Demo Committee 2)", email: mail("committee2"), role: "Evaluation Committee" },
  { key: "committee3", fullName: "Meron Alemu (Demo Committee 3)", email: mail("committee3"), role: "Evaluation Committee" },
  { key: "committee4", fullName: "Yonas Haile (Demo Committee 4)", email: mail("committee4"), role: "Evaluation Committee" },
  { key: "committee5", fullName: "Rahel Worku (Demo Committee 5, inactive)", email: mail("committee5"), role: "Evaluation Committee" },
];

/** supplier1-5 Active; 1-4 verified, 5 left unverified; supplier6 stays Pending (self-registered, no profile); supplier7 Suspended. */
export const SUPPLIERS: readonly DemoSupplier[] = [
  { key: "supplier1", fullName: "Bereket Tadesse", email: mail("supplier1"), role: "Supplier", company: "Abay Civil Works PLC", registration: "DEMO-REG-0001" },
  { key: "supplier2", fullName: "Selam Mengistu", email: mail("supplier2"), role: "Supplier", company: "Blue Nile Consulting Ltd", registration: "DEMO-REG-0002" },
  { key: "supplier3", fullName: "Tigist Assefa", email: mail("supplier3"), role: "Supplier", company: "Rift Valley Supplies PLC", registration: "DEMO-REG-0003" },
  { key: "supplier4", fullName: "Kidus Negash", email: mail("supplier4"), role: "Supplier", company: "Sheba Engineering Group", registration: "DEMO-REG-0004" },
  { key: "supplier5", fullName: "Lidya Fikre", email: mail("supplier5"), role: "Supplier", company: "Entoto Trading Ltd (awaiting verification)", registration: "DEMO-REG-0005" },
  { key: "supplier6", fullName: "Nahom Desta", email: mail("supplier6"), role: "Supplier", company: "", registration: "" },
  { key: "supplier7", fullName: "Eden Gebre", email: mail("supplier7"), role: "Supplier", company: "Lalibela Logistics PLC (suspended)", registration: "DEMO-REG-0007" },
];

export const ALL_PEOPLE: readonly DemoPerson[] = [ADMIN, ...BROKERS, ...COMMITTEE, ...SUPPLIERS];

/** The two brokers award-approve each other's tenders (the tender's own broker is conflicted by rule). */
export const APPROVER_FOR: Readonly<Record<string, string>> = { broker1: "broker2", broker2: "broker1" };

export type TenderStage = "draft" | "open" | "closed" | "evaluating" | "pending-award" | "approved-contract" | "returned" | "rejected" | "cancelled";

export interface BidSpec {
  readonly supplier: string;
  readonly technical: string;
  readonly amount: number;
  readonly withdraw?: boolean;
}

export interface DemoTender {
  readonly key: string;
  readonly broker: string;
  readonly stage: TenderStage;
  readonly title: string;
  readonly category: string;
  readonly procurementType: "Goods" | "Works" | "Consultancy";
  readonly budget: number;
  readonly description: string;
  readonly requirements: readonly string[];
  readonly bids: readonly BidSpec[];
  /** Optional weighted scoring criteria (Stage 10.3A). Absent = the original single technical score. */
  readonly criteria?: ReadonlyArray<{ name: string; weight: number; maxScore: number; guidance: string }>;
}

const bidders = (amounts: readonly [number, number, number]): BidSpec[] => [
  { supplier: "supplier1", technical: "Experienced crew, 12 similar projects delivered, full equipment list and a phased delivery plan attached.", amount: amounts[0] },
  { supplier: "supplier2", technical: "Dedicated project manager, independent quality assurance and a detailed risk register for the whole period.", amount: amounts[1] },
  { supplier: "supplier4", technical: "Certified engineers, local subcontractors for speed, and a two-year defects warranty offered.", amount: amounts[2] },
];

export const TENDERS: readonly DemoTender[] = [
  { key: "T1", broker: "broker1", stage: "draft", title: "Primary School Furniture Supply (Draft)", category: "Goods", procurementType: "Goods", budget: 180000, description: "Supply and delivery of desks and chairs for twelve primary schools. Still being drafted.", requirements: ["Valid trade licence", "Delivery within 60 days"], bids: [] },
  { key: "T2", broker: "broker1", stage: "open", title: "Health Centre Medical Equipment Supply", category: "Goods", procurementType: "Goods", budget: 650000, description: "Supply of basic diagnostic equipment for five health centres, with installation and staff training.", requirements: ["Manufacturer authorisation", "Two-year warranty"], bids: [
    { supplier: "supplier2", technical: "Authorised distributor with on-site training for every centre and a two-year warranty.", amount: 610000 },
    { supplier: "supplier4", technical: "Direct import, installation team in each region, three-year warranty.", amount: 598000 },
    { supplier: "supplier3", technical: "Competitive price, delivery within eight weeks (this bid is withdrawn later).", amount: 570000, withdraw: true },
  ] },
  { key: "T3", broker: "broker2", stage: "open", title: "Municipal Office Network Upgrade", category: "Consultancy", procurementType: "Consultancy", budget: 320000, description: "Design and supervision of a structured network upgrade for the municipal offices. Open for bids; no bids yet.", requirements: ["Relevant certifications", "Three comparable references"], bids: [] },
  { key: "T4", broker: "broker1", stage: "closed", title: "Rural Road Maintenance Works", category: "Works", procurementType: "Works", budget: 900000, description: "Periodic maintenance of 40 km of rural road. Bidding closed; committee assigned, scoring not started.", requirements: ["Equipment ownership proof", "Safety plan"], bids: bidders([870000, 845000, 880000]) },
  { key: "T5", broker: "broker2", stage: "evaluating", title: "Water Supply Pump Replacement", category: "Works", procurementType: "Works", budget: 540000, description: "Replacement of pumps at three water stations. Evaluation under way: scoring is partly done and one member declared a conflict.", requirements: ["Spare parts guarantee", "Commissioning plan"], bids: bidders([515000, 520000, 498000]) },
  { key: "T6", broker: "broker1", stage: "pending-award", title: "Library Digitisation Consultancy", category: "Consultancy", procurementType: "Consultancy", budget: 410000, description: "Consultancy for scanning and cataloguing the regional library archive. Evaluation report submitted; the award awaits an authorised decision.", requirements: ["Archive handling experience", "Data protection plan"], bids: bidders([395000, 380000, 402000]) },
  { key: "T7", broker: "broker1", stage: "approved-contract", title: "District Office Renovation Works", category: "Works", procurementType: "Works", budget: 760000, description: "Renovation of the district administration office. Award approved; contract active with milestones.", requirements: ["Building licence", "Site safety officer"], bids: bidders([735000, 748000, 722000]) },
  { key: "T8", broker: "broker2", stage: "returned", title: "Ambulance Fleet Procurement", category: "Goods", procurementType: "Goods", budget: 1200000, description: "Purchase of six ambulances. The award was returned for reevaluation and a new round has started.", requirements: ["Type approval", "After-sales service"], bids: bidders([1150000, 1180000, 1135000]) },
  { key: "T9", broker: "broker2", stage: "cancelled", title: "Stadium Lighting Study (Cancelled)", category: "Consultancy", procurementType: "Consultancy", budget: 150000, description: "Feasibility study that was cancelled before publication of results because funding was withdrawn.", requirements: ["Lighting design references"], bids: [] },
  { key: "T11", broker: "broker1", stage: "closed", title: "Clinic Solar Power Installation", category: "Works", procurementType: "Works", budget: 480000, description: "Solar power for four rural clinics. Bidding closed; the committee scores each weighted criterion (synthetic demo data).", requirements: ["Installer certification", "Five-year performance guarantee"], bids: bidders([465000, 452000, 470000]), criteria: [
    { name: "Technical approach", weight: 50, maxScore: 10, guidance: "Quality and realism of the installation plan." },
    { name: "Team and experience", weight: 30, maxScore: 10, guidance: "Relevant projects and named staff." },
    { name: "After-sales support", weight: 20, maxScore: 5, guidance: "Warranty terms and response times." },
  ] },
  { key: "T10", broker: "broker1", stage: "rejected", title: "Records Archive Shelving Supply", category: "Goods", procurementType: "Goods", budget: 230000, description: "Shelving for the records archive. The recommended award was rejected by the authorised approver.", requirements: ["Fire-rated materials", "Installation included"], bids: bidders([221000, 215000, 226000]) },
];

/** Per-bid scores used by the committee (index follows the bidders() order). Slightly different per member so ranking is realistic. */
export const SCORE_TABLE: readonly { technical: number; financial: number }[] = [
  { technical: 82, financial: 78 },
  { technical: 76, financial: 88 },
  { technical: 70, financial: 84 },
];
