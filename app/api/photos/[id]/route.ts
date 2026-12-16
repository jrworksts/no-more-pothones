import { getStore } from "@/lib/store";
import { bad, parseId } from "@/lib/http";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return bad("Bad id");
  const photo = await getStore().getPhoto(id);
  if (!photo) return bad("Not found", 404);
  return new Response(new Uint8Array(photo.data), {
    headers: {
      "content-type": photo.mime,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
