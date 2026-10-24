/**
 * The text a phone camera understands as "join this Wi-Fi network" (the standard WIFI: QR format).
 * Backslash, semicolon, comma, colon and double quote must be escaped. No password = an open network.
 */
export function wifiQrText(name: string, password?: string | null): string {
  const esc = (v: string) => v.replace(/[\\;,:"]/g, (c) => "\\" + c);
  return password ? `WIFI:T:WPA;S:${esc(name)};P:${esc(password)};;` : `WIFI:T:nopass;S:${esc(name)};;`;
}
