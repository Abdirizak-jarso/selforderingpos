import { Logo, Wordmark } from "@/components/brand";
import { PinPad } from "./PinPad";

export const metadata = { title: "Riverside Coffee · Staff sign in" };

export default function LoginPage({ searchParams }: { searchParams: { next?: string } }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-brand px-6 py-10 text-white [&_button:focus-visible]:outline-white">
      <Logo src="/riversidecoffee-logo.svg" name="Riverside Coffee" size={64} />
      <Wordmark name="Riverside Coffee" className="mt-4 text-2xl text-blush" />
      <h1 className="mt-6 text-lg font-semibold tracking-tight">Staff sign in</h1>
      <p className="mt-1 text-sm text-white/60">Enter all the digits of your PIN, then tap Sign in</p>
      <PinPad next={searchParams.next} />
    </main>
  );
}
