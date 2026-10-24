/** How a guest pays by M-Pesa. A Paybill (with an optional account number) wins over a till number. */
export type PaymentInfo = { paybill: string | null; account: string | null; till: string | null };

export type PaymentLine = { key: "paybill" | "account" | "till"; label: string; value: string };

/** The lines to show on a receipt or payment screen, in order. An account number alone is meaningless, so it is never shown alone. */
export function paymentLines(p: PaymentInfo): PaymentLine[] {
  if (p.paybill) {
    const lines: PaymentLine[] = [{ key: "paybill", label: "Paybill", value: p.paybill }];
    if (p.account) lines.push({ key: "account", label: "Account", value: p.account });
    return lines;
  }
  return p.till ? [{ key: "till", label: "Till", value: p.till }] : [];
}
