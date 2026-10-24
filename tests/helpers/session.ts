/** In-memory stand-ins for next/headers so server actions and route handlers can be called directly. */
export const jar = new Map<string, string>();
export const reqHeaders = new Headers();

export function clearSession() {
  jar.clear();
}
export function setHeader(name: string, value: string) {
  reqHeaders.set(name, value);
}
export function resetHeaders() {
  Array.from(reqHeaders.keys()).forEach((k) => reqHeaders.delete(k));
}
