"use client";

import { useRef, useState, useTransition } from "react";
import { ImageIcon, Upload } from "lucide-react";
import { Icon, Spinner } from "@/components/ui";
import { uploadItemPhoto } from "../actions";

/** Shrink a chosen picture to at most 1200px (JPEG) in the browser, so phone photos of several MB upload in a second. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background instead of black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", 0.85));
}

/** The item's photo and an Upload button. The chosen picture goes straight onto the menu. */
export function PhotoUpload({ itemId, itemName, imageUrl }: { itemId: string; itemName: string; imageUrl: string | null }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const shown = saved ?? imageUrl;

  const upload = (file: File) =>
    start(async () => {
      setMessage(null);
      let blob: Blob;
      try {
        blob = await shrink(file);
      } catch {
        setMessage({ ok: false, text: "Couldn't read that picture. Use a JPG, PNG or WebP." });
        return;
      }
      const fd = new FormData();
      fd.set("photo", new File([blob], "photo.jpg", { type: "image/jpeg" }));
      const r = await uploadItemPhoto(itemId, fd);
      setMessage({ ok: r.ok, text: r.message });
      if (r.ok && r.url) setSaved(r.url);
    });

  return (
    <section className="mt-3 flex flex-wrap items-start gap-4 rounded-xl bg-cream/60 p-3" aria-label={`Photo for ${itemName}`}>
      <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-black/[0.06] bg-white text-ink/30">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shown} alt={`Photo of ${itemName}`} className="h-full w-full object-cover" />
        ) : (
          <Icon as={ImageIcon} size={28} />
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="label !mb-0">Photo</p>
        <p className="t-small text-ink/60">{shown ? "Upload a different picture to replace it." : "No photo yet. Upload one from your phone or computer."}</p>
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label={`Choose a picture for ${itemName}`}
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = ""; // choosing the same file again still fires
            if (f) upload(f);
          }}
        />
        <button type="button" className="btn-primary btn-sm gap-1.5" onClick={() => fileInput.current?.click()} disabled={busy}>
          {busy ? <Spinner /> : <Icon as={Upload} size={16} />} {busy ? "Uploading…" : "Upload photo"}
        </button>
        {message && (
          <p role="status" className={`t-small ${message.ok ? "text-green-800" : "text-red-700"}`}>
            {message.text}
          </p>
        )}
      </div>
    </section>
  );
}
