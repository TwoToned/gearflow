/**
 * Uploads ONE file for a record to `/api/uploads` and returns the stored file row (`{ id }`). The ONE upload call: the
 * `MediaUploader` and the asset Files tab's photo grid both go through it, so the folder map cannot drift between them.
 */
export type MediaEntityType = "model" | "asset" | "kit" | "project" | "client" | "location" | "subHire";

const FOLDER: Record<MediaEntityType, string> = {
  model: "models", asset: "assets", kit: "kits", client: "clients", location: "locations", subHire: "sub-hires", project: "projects",
};

export async function uploadMediaFile(file: File, entityType: MediaEntityType, entityId: string): Promise<{ id: string }> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("folder", FOLDER[entityType]);
  formData.append("entityId", entityId);
  const res = await fetch("/api/uploads", { method: "POST", body: formData });
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || "Upload failed");
  }
  return res.json();
}
