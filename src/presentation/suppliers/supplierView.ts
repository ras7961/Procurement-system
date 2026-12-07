/** Pure helpers for supplier screens. */
export interface SupplierDto { supplierId: string; userId: string; companyName: string; registrationNumber: string; email: string; phoneNumber: string; address: string; verificationStatus: string; registrationDate: string }
export interface SupplierForm { companyName: string; registrationNumber: string; email: string; phoneNumber: string; address: string }
export const emptySupplierForm: SupplierForm = { companyName: "", registrationNumber: "", email: "", phoneNumber: "", address: "" };
export type SupplierProblems = Partial<Record<keyof SupplierForm, string>>;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function supplierProblems(f: SupplierForm): SupplierProblems {
  const p: SupplierProblems = {};
  for (const k of ["companyName", "registrationNumber", "phoneNumber", "address"] as const) if (f[k].trim() === "") p[k] = "This field is required.";
  if (!EMAIL.test(f.email.trim())) p.email = "Enter a valid email address.";
  return p;
}
export const supplierBody = (f: SupplierForm): SupplierForm => ({ companyName: f.companyName.trim(), registrationNumber: f.registrationNumber.trim(), email: f.email.trim(), phoneNumber: f.phoneNumber.trim(), address: f.address.trim() });
export const formFromSupplier = (s: SupplierDto): SupplierForm => ({ companyName: s.companyName, registrationNumber: s.registrationNumber, email: s.email, phoneNumber: s.phoneNumber, address: s.address });
export const SUPPLIER_FIELDS: Array<[keyof SupplierForm, string]> = [["companyName", "Company name"], ["registrationNumber", "Registration number"], ["email", "Contact email"], ["phoneNumber", "Phone number"], ["address", "Address"]];
export interface PerformanceHistory { records: Array<{ performanceId: string; contractId: string; status: string; overallScore?: number | null; comments?: string }>; completedCount: number; averageOverallScore: number | null }
