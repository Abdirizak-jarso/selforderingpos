import Link from "next/link";
import { prisma } from "@/lib/db";
import { Logo, Star, Wordmark } from "@/components/brand";
import { themeStyle } from "@/lib/theme";

export const dynamic = "force-dynamic";

export default async function Home() {
  const restaurant = await prisma.restaurant.findFirst({ orderBy: { createdAt: "asc" } });
  if (!restaurant) {
    return <main className="p-10 text-center">No restaurant yet — run <code>npm run db:seed</code>.</main>;
  }
  const where = { order: { table: { branch: { restaurantId: restaurant.id } } } };
  const [agg, notes] = await Promise.all([
    prisma.review.aggregate({ where, _avg: { stars: true }, _count: true }),
    prisma.review.findMany({
      where: { ...where, notePublished: true, note: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 12,
    }),
  ]);
  const avg = agg._avg.stars ?? 0;

  return (
    <div style={themeStyle(restaurant)} className="min-h-dvh">
      <header className="border-b border-black/[0.06] bg-white px-6 pb-12 pt-14 text-center">
        <div className="mx-auto flex max-w-md flex-col items-center">
          <Logo src={restaurant.logoUrl} name={restaurant.name} size={88} />
          <Wordmark name={restaurant.name} className="mt-6 text-3xl text-brand" />
          <p className="mt-6 max-w-xs text-ink/60">Scan the QR code on your table to see the menu and order straight from your phone.</p>
          {agg._count > 0 && (
            <div className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
              <span className="flex" aria-label={`${avg.toFixed(1)} out of 5 stars`}>
                {[1, 2, 3, 4, 5].map((i) => (
                  <Star key={i} filled={i <= Math.round(avg)} className="h-5 w-5" />
                ))}
              </span>
              <span className="num font-semibold">{avg.toFixed(1)}</span>
              <span className="text-sm text-ink/50">
                from {agg._count} guest rating{agg._count === 1 ? "" : "s"}
              </span>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-5 py-10">
        {notes.length > 0 && (
          <section aria-label="Guest reviews">
            <h2 className="t-h2">What guests say</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {notes.map((r) => (
                <figure key={r.id} className="card p-5">
                  <div className="flex">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star key={i} filled={i <= r.stars} className="h-4 w-4" />
                    ))}
                  </div>
                  <blockquote className="mt-3 [overflow-wrap:anywhere] leading-relaxed text-ink/85">“{r.note}”</blockquote>
                </figure>
              ))}
            </div>
          </section>
        )}
        <p className="mt-16 text-center text-xs text-ink/40">
          <Link href="/staff" className="inline-flex min-h-[44px] items-center px-3 hover:text-brand">
            Staff sign in
          </Link>
          {/* Which version is live: Vercel sets the commit id of the deployment it built (shows "local" on your computer). */}
          <span className="block">Version {process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local"}</span>
        </p>
      </main>
    </div>
  );
}
