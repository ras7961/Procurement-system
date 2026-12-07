import { SupplierDetailPage } from "@/presentation/suppliers/SupplierScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <SupplierDetailPage supplierId={(await params).id} />; }
