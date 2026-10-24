import { redirect } from "next/navigation";
import { getStaff } from "@/lib/auth";

export default async function StaffHome() {
  const staff = await getStaff();
  if (!staff) redirect("/staff/login");
  redirect(staff.role === "ADMIN" ? "/staff/admin" : "/staff/waiter");
}
