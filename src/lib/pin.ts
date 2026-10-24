import { createHmac } from "crypto";

export function hashPin(pin: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", secret).update(`pin:${pin}`).digest("hex");
}

export function isValidPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}
