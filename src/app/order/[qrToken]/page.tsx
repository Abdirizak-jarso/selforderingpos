import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getPublicState, getTableWithMenu } from "@/lib/public";
import { themeStyle } from "@/lib/theme";
import { readDeviceToken } from "@/lib/seating";
import { CustomerApp } from "./CustomerApp";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: { qrToken: string } }): Promise<Metadata> {
  const data = await getTableWithMenu(params.qrToken);
  return { title: data ? `${data.restaurant.name} · Order` : "Table not found" };
}

export default async function OrderPage({ params }: { params: { qrToken: string } }) {
  const [data, state] = await Promise.all([getTableWithMenu(params.qrToken), getPublicState(params.qrToken, readDeviceToken(params.qrToken))]);
  if (!data || !state) notFound();

  return (
    <div className="guest" style={themeStyle(data.restaurant)}>
      <CustomerApp qrToken={params.qrToken} restaurant={data.restaurant} menu={data.menu} reviews={data.reviews} initialState={state} />
    </div>
  );
}
