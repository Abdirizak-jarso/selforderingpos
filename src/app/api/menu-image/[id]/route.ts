import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/** A generated menu photo. Public (customers see it on the menu); the id is random and a photo never changes, so it caches for good. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const img = await prisma.menuImage.findUnique({ where: { id: params.id }, select: { data: true, contentType: true } });
  if (!img) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(img.data), {
    headers: { "Content-Type": img.contentType, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
  });
}
