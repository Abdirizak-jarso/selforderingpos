import { AsyncLocalStorage } from "async_hooks";

/**
 * Customer phones. Each phone has its own cookie jar; code running inside `phone.as(...)` (including
 * everything it awaits) reads and writes that jar, so several phones can act concurrently.
 * Outside any phone, customer cookies live in the default jar below.
 */
export const phoneStore = new AsyncLocalStorage<Map<string, string>>();
export const defaultPhoneJar = new Map<string, string>();

export const isCustomerCookie = (name: string) => name.startsWith("zs_");

export class Phone {
  readonly jar = new Map<string, string>();
  constructor(public readonly name: string) {}
  as<T>(fn: () => Promise<T>): Promise<T> {
    return phoneStore.run(this.jar, fn);
  }
}
export const newPhone = (name = "phone") => new Phone(name);

/** Options (httpOnly, secure, ...) of the most recent Set-Cookie per cookie name, for assertions. */
export const cookieOptions = new Map<string, Record<string, unknown>>();
