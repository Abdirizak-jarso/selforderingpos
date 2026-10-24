import { vi, beforeAll } from "vitest";
import { assertTestDb } from "./loadTestEnv";
import { jar, reqHeaders } from "../helpers/session";
import { defaultPhoneJar, isCustomerCookie, phoneStore, cookieOptions } from "../helpers/phones";

// Staff cookies live in the shared jar; customer cookies live in the current phone's jar.
const jarFor = (name: string) => (isCustomerCookie(name) ? (phoneStore.getStore() ?? defaultPhoneJar) : jar);

beforeAll(() => assertTestDb());

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => (jarFor(name).has(name) ? { name, value: jarFor(name).get(name)! } : undefined),
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      jarFor(name).set(name, value);
      cookieOptions.set(name, options ?? {});
    },
    delete: (name: string) => void jarFor(name).delete(name),
  }),
  headers: () => reqHeaders,
}));

class RedirectError extends Error {
  constructor(public url: string) {
    super(`NEXT_REDIRECT:${url}`);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
// Caching is a no-op in tests so every call reads the test database.
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
}));
vi.mock("react", async (importOriginal) => ({ ...(await importOriginal<typeof import("react")>()), cache: <T>(fn: T) => fn }));
