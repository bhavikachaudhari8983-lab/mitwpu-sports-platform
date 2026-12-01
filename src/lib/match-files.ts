// Part 9: protest evidence and incident documents. Private storage only (never /public), images or PDF checked by
// their bytes, 5 MB at most. Served only through an authorised route; never cached for offline use.
import { ApiError } from "./api";

export async function saveEvidence(data: Uint8Array): Promise<{ key: string; mime: string }> {
  if (data.length > 5 * 1024 * 1024) throw new ApiError(413, "The file is larger than 5 MB.");
  const { saveFile, sniffMime } = await import("./storage");
  const mime = sniffMime(data);
  if (!mime) throw new ApiError(415, "Upload a JPG, PNG, WEBP image or a PDF.");
  return { key: await saveFile(data, mime), mime };
}
