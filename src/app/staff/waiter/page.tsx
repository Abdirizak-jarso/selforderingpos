import { requireStaffPage } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";
import { WaiterBoard } from "./WaiterBoard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Riverside Coffee · Waiter" };

export default async function WaiterPage() {
  const staff = await requireStaffPage("WAITER", "/staff/waiter");
  return (
    <>
      <StaffHeader staff={staff} current="/staff/waiter" />
      <WaiterBoard />
    </>
  );
}
