import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { kes } from "@/lib/format";
import { SUGAR_ICE_OPTIONS } from "@/lib/menu";
import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { Icon, PageHeader } from "@/components/ui";
import { AdminForm, ActionTap, SubmitButton } from "../ui";
import { PhotoUpload } from "./PhotoUpload";
import {
  createCategory,
  createItem,
  deleteCategory,
  deleteItem,
  moveCategory,
  setCategoryRecommend,
  renameCategory,
  setItemAvailable,
  updateItem,
} from "../actions";

export const dynamic = "force-dynamic";

export default async function MenuAdminPage({ searchParams }: { searchParams: { q?: string | string[] } }) {
  const staff = await requireStaffPage("ADMIN", "/staff/admin/menu");
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: staff.branchId } });
  const rawQ = Array.isArray(searchParams.q) ? searchParams.q[0] : searchParams.q;
  const q = (rawQ ?? "").trim().slice(0, 80);
  const all = await prisma.menuCategory.findMany({
    where: { restaurantId: branch.restaurantId },
    orderBy: { sortOrder: "asc" },
    include: { items: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: { options: true } } },
  });
  // While searching, show only the matching items (and only the categories that have one).
  const needle = q.toLowerCase();
  const categories = q
    ? all.map((c) => ({ ...c, items: c.items.filter((i) => `${i.name} ${i.description ?? ""}`.toLowerCase().includes(needle)) })).filter((c) => c.items.length > 0)
    : all;
  const matches = categories.reduce((n, c) => n + c.items.length, 0);
  const catOptions = all.map((c) => ({ id: c.id, name: c.name }));
  const sugarIceName: string = SUGAR_ICE_OPTIONS[0].name;

  return (
    <div>
      <PageHeader
        title="Menu"
        description={`${all.length} categories · ${all.reduce((n, c) => n + c.items.length, 0)} items. Changes show on customers' phones on their next load.`}
        actions={
          <AdminForm action={createCategory} resetOnSuccess className="flex flex-wrap items-center gap-2">
            <input name="name" className="input !w-56" placeholder="New category name" required aria-label="New category name" />
            <SubmitButton className="btn-primary">Add category</SubmitButton>
          </AdminForm>
        }
      />

      <form method="get" role="search" className="mt-6 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] max-w-md flex-1">
          <Icon as={Search} size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink/40" />
          <input name="q" type="search" defaultValue={q} className="input !pl-9" placeholder="Search food items…" aria-label="Search food items" />
        </div>
        <button className="btn-primary">Search</button>
        {q && (
          <a href="/staff/admin/menu" className="btn-ghost">
            Clear
          </a>
        )}
        {q && (
          <span className="t-small text-ink/60" role="status">
            {matches} {matches === 1 ? "item" : "items"} matching &ldquo;{q}&rdquo;
          </span>
        )}
      </form>

      <div className="mt-6 space-y-6">
        {q && categories.length === 0 && <p className="card p-6 text-center text-ink/60">No food items match &ldquo;{q}&rdquo;.</p>}
        {categories.map((cat, ci) => (
          <section key={cat.id} className="card overflow-hidden">
            <header className="flex flex-wrap items-center gap-2 border-b border-black/[0.06] bg-cream/60 px-4 py-3">
              <AdminForm action={renameCategory} className="flex flex-1 flex-wrap items-center gap-2">
                <input type="hidden" name="id" value={cat.id} />
                <input name="name" defaultValue={cat.name} className="input max-w-xs !font-semibold" aria-label="Category name" />
                <SubmitButton className="btn-ghost btn-sm">Rename</SubmitButton>
              </AdminForm>
              <div className="flex items-center gap-1">
                <ActionTap
                  action={setCategoryRecommend.bind(null, cat.id, !cat.recommend)}
                  className={`btn-sm ${cat.recommend ? "btn-primary" : "btn-ghost"}`}
                >
                  {cat.recommend ? "Recommended" : "Not recommended"}
                  <span className="sr-only"> in the guest pop-up. Tap to switch.</span>
                </ActionTap>
                <ActionTap action={moveCategory.bind(null, cat.id, -1)} className="btn-ghost btn-sm !w-11 !px-0">
                  <Icon as={ArrowUp} size={16} />
                  <span className="sr-only">Move {cat.name} up</span>
                </ActionTap>
                <ActionTap action={moveCategory.bind(null, cat.id, 1)} className="btn-ghost btn-sm !w-11 !px-0">
                  <Icon as={ArrowDown} size={16} />
                  <span className="sr-only">Move {cat.name} down</span>
                </ActionTap>
                <ActionTap
                  action={deleteCategory.bind(null, cat.id)}
                  confirm={`Delete ${cat.items.length} items too?`}
                  className="btn-ghost btn-sm !text-red-700"
                >
                  Delete
                </ActionTap>
              </div>
              <span className="sr-only">Position {ci + 1}</span>
            </header>

            <ul className="divide-y divide-black/[0.06]">
              {cat.items.map((item) => {
                const hasSugarIce = item.options.some((o) => o.name === sugarIceName);
                return (
                  <li key={item.id} className="px-4 py-2.5">
                    <details className="group">
                      <summary className="flex min-h-[44px] cursor-pointer list-none flex-wrap items-center gap-3 [&::-webkit-details-marker]:hidden">
                        <span className={`flex-1 font-medium ${item.available ? "" : "text-ink/40 line-through"}`}>
                          {item.name}
                          {hasSugarIce && <span className="tag ml-2 !bg-blush/40 !text-ink">sugar/ice</span>}
                          {!item.imageUrl && <span className="tag ml-2">no photo</span>}
                        </span>
                        <span className="num text-ink/70">{kes(item.price)}</span>
                        <ActionTap
                          action={setItemAvailable.bind(null, item.id, !item.available)}
                          className={`btn btn-sm min-w-[104px] ${item.available ? "!bg-green-600/10 !text-green-800" : "!bg-ink/5 !text-ink/60"}`}
                        >
                          {item.available ? "Available" : "Sold out"}
                        </ActionTap>
                        <span className="text-xs font-medium text-brand group-open:hidden">Edit ▾</span>
                        <span className="hidden text-xs font-medium text-brand group-open:inline">Close ▴</span>
                      </summary>
                      <PhotoUpload itemId={item.id} itemName={item.name} imageUrl={item.imageUrl} />
                      <ItemFields
                        action={updateItem}
                        categories={catOptions}
                        item={{ ...item, hasSugarIce }}
                        extra={
                          <ActionTap action={deleteItem.bind(null, item.id)} confirm="Tap again to delete" className="btn-ghost btn-sm !text-red-700">
                            Delete item
                          </ActionTap>
                        }
                      />
                    </details>
                  </li>
                );
              })}
              <li className="bg-cream/30 px-4 py-2.5">
                <details>
                  <summary className="flex min-h-[44px] cursor-pointer list-none items-center text-sm font-medium text-brand [&::-webkit-details-marker]:hidden">+ Add item to {cat.name}</summary>
                  <ItemFields action={createItem} categories={catOptions} categoryId={cat.id} submitLabel="Add item" />
                </details>
              </li>
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function ItemFields({
  action,
  categories,
  categoryId,
  item,
  extra,
  submitLabel = "Save changes",
}: {
  action: typeof updateItem;
  categories: { id: string; name: string }[];
  categoryId?: string;
  item?: { id: string; name: string; price: number; description: string | null; imageUrl: string | null; categoryId: string; hasSugarIce: boolean };
  extra?: React.ReactNode;
  submitLabel?: string;
}) {
  return (
    <AdminForm action={action} resetOnSuccess={!item} className="mt-3 grid gap-3 rounded-xl bg-cream/60 p-3 sm:grid-cols-6">
      {item && <input type="hidden" name="id" value={item.id} />}
      <label className="sm:col-span-3">
        <span className="label">Name</span>
        <input name="name" className="input" defaultValue={item?.name} required />
      </label>
      <label className="sm:col-span-1">
        <span className="label">Price (KES)</span>
        <input name="price" type="number" min={0} step={1} inputMode="numeric" className="input" defaultValue={item?.price} required />
      </label>
      <label className="sm:col-span-2">
        <span className="label">Category</span>
        <select name="categoryId" className="input" defaultValue={item?.categoryId ?? categoryId}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="sm:col-span-3">
        <span className="label">Description (optional)</span>
        <input name="description" className="input" defaultValue={item?.description ?? ""} maxLength={300} />
      </label>
      <label className="sm:col-span-3">
        <span className="label">Photo URL (optional)</span>
        <input name="imageUrl" className="input" defaultValue={item?.imageUrl ?? ""} placeholder="https://… or /images/…" />
      </label>
      <label className="flex items-center gap-2 text-sm sm:col-span-6">
        <input type="checkbox" name="sugarIce" defaultChecked={item?.hasSugarIce} className="h-4 w-4 accent-[rgb(var(--brand))]" />
        Offer sugar level &amp; ice level choices
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-6">
        <SubmitButton>{submitLabel}</SubmitButton>
        {extra}
      </div>
    </AdminForm>
  );
}
