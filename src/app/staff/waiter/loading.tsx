import { BoardSkeleton, Skeleton } from "@/components/skeleton";

export default function Loading() {
  return (
    <>
      <div className="h-[53px] border-b border-black/[0.06] bg-white" />
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-4">
        <Skeleton className="mb-4 h-8 w-32" />
        <BoardSkeleton />
      </div>
    </>
  );
}
