import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { Star } from "@/components/brand";
import { TIMEZONE } from "@/lib/format";
import { PageHeader } from "@/components/ui";
import { ActionTap } from "../ui";
import { setNotePublished } from "../actions";

export const dynamic = "force-dynamic";

export default async function ReviewsAdminPage({ searchParams }: { searchParams: { filter?: string } }) {
  const staff = await requireStaffPage("ADMIN", "/staff/admin/reviews");
  const where = { order: { table: { branchId: staff.branchId } } };
  const [agg, reviews] = await Promise.all([
    prisma.review.aggregate({ where, _avg: { stars: true }, _count: true }),
    prisma.review.findMany({
      where: { ...where, ...(searchParams.filter === "notes" ? { note: { not: null } } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { order: { select: { table: { select: { number: true } } } } },
    }),
  ]);
  const pending = reviews.filter((r) => r.note && !r.notePublished).length;
  const avg = agg._avg.stars ?? 0;

  return (
    <div>
      <PageHeader
        title="Reviews"
        description="Star ratings are always public. Written notes only appear publicly once you publish them."
        actions={
          <div className="inline-flex overflow-hidden rounded-xl border border-black/10 bg-white text-sm font-medium" role="group" aria-label="Filter reviews">
            <a href="/staff/admin/reviews" className={`flex min-h-[44px] items-center px-4 transition-colors ${searchParams.filter ? "text-ink/60 hover:bg-black/[0.04]" : "bg-brand text-white"}`}>
              All
            </a>
            <a href="?filter=notes" className={`flex min-h-[44px] items-center border-l border-black/10 px-4 transition-colors ${searchParams.filter === "notes" ? "bg-brand text-white" : "text-ink/60 hover:bg-black/[0.04]"}`}>
              With notes
            </a>
          </div>
        }
      />

      <div className="mt-6 flex flex-wrap items-center gap-x-8 gap-y-3">
        <div className="flex items-center gap-4">
          <span className="t-display num">{avg.toFixed(1)}</span>
          <div>
            <Stars n={Math.round(avg)} />
            <p className="t-small mt-0.5 text-ink/50">{agg._count} ratings · shown publicly</p>
          </div>
        </div>
        {pending > 0 && <span className="badge badge-soft">{pending} note(s) awaiting moderation</span>}
      </div>

      <ul className="mt-6 space-y-3">
        {reviews.map((r) => (
          <li key={r.id} className="card flex flex-wrap items-start gap-4 p-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Stars n={r.stars} />
                <span className="t-small text-ink/50">
                  Table {r.order.table.number} ·{" "}
                  {r.createdAt.toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short", timeZone: TIMEZONE })}
                </span>
              </div>
              {r.note ? <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-ink/80">{r.note}</p> : <p className="mt-2 text-sm italic text-ink/40">No note</p>}
            </div>
            {r.note && (
              <div className="flex items-center gap-2">
                <span className={`badge ${r.notePublished ? "!bg-green-600/10 !text-green-800" : ""}`}>{r.notePublished ? "Public" : "Hidden"}</span>
                <ActionTap action={setNotePublished.bind(null, r.id, !r.notePublished)} className={r.notePublished ? "btn-ghost btn-sm" : "btn-primary btn-sm"}>
                  {r.notePublished ? "Unpublish" : "Publish"}
                </ActionTap>
              </div>
            )}
          </li>
        ))}
        {reviews.length === 0 && <li className="card p-12 text-center text-ink/50">No reviews yet.</li>}
      </ul>
    </div>
  );
}

function Stars({ n }: { n: number }) {
  return (
    <span className="flex" aria-label={`${n} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} filled={i <= n} className="h-4 w-4" />
      ))}
    </span>
  );
}
