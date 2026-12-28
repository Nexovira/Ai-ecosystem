import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, getSupabaseAccessToken } from "../lib/supabaseRecords";
import { compressImageUnder100KB } from "../lib/imageCompression";

export interface UploadProgressCallback { (progressPercent: number): void; }
export interface UploadedFileResult {
  fileName: string; fileSize: number; fileType: string; mimeType: string;
  storagePath: string; downloadUrl: string; uploadedAt: string;
}
const ALLOWED_DIGITAL_EXTENSIONS = [".pdf", ".epub", ".zip", ".doc", ".docx", ".mp4", ".mp3", ".xlsx", ".json", ".txt"];
const MAX_DIGITAL_FILE_SIZE = 150 * 1024 * 1024;
const MAX_IMAGE_FILE_SIZE = 10 * 1024 * 1024;

function uploadObject(bucket: string, path: string, file: File, onProgress?: UploadProgressCallback): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", SUPABASE_URL + "/storage/v1/object/" + bucket + "/" + path.split("/").map(encodeURIComponent).join("/"));
    xhr.setRequestHeader("apikey", SUPABASE_PUBLISHABLE_KEY);
    const token = getSupabaseAccessToken();
    if (token) xhr.setRequestHeader("Authorization", "Bearer " + token);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = event => { if (event.lengthComputable && onProgress) onProgress(Math.round(event.loaded / event.total * 100)); };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("Supabase Storage upload failed (" + xhr.status + "): " + xhr.responseText.slice(0, 300)));
    xhr.onerror = () => reject(new Error("Network error while uploading to Supabase Storage."));
    xhr.send(file);
  });
}
async function createSignedUrl(bucket: string, path: string) {
  const token = getSupabaseAccessToken();
  const response = await fetch(SUPABASE_URL + "/storage/v1/object/sign/" + bucket + "/" + path.split("/").map(encodeURIComponent).join("/"), {
    method: "POST", headers: { apikey: SUPABASE_PUBLISHABLE_KEY, ...(token ? { Authorization: "Bearer " + token } : {}), "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 3600 }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || "Could not create a secure file link.");
  const signed = body.signedURL || body.signedUrl;
  return signed?.startsWith("http") ? signed : SUPABASE_URL + "/storage/v1" + signed;
}

export async function uploadDigitalProductAsset(file: File, productId: string, onProgress?: UploadProgressCallback): Promise<UploadedFileResult> {
  if (!file) throw new Error("Please select a file to upload.");
  if (file.size > MAX_DIGITAL_FILE_SIZE) throw new Error("Digital file exceeds the 150 MB limit.");
  const originalName = file.name || "digital-asset.pdf";
  const dot = originalName.lastIndexOf(".");
  const ext = dot >= 0 ? originalName.slice(dot).toLowerCase() : "";
  if (!ALLOWED_DIGITAL_EXTENSIONS.includes(ext)) throw new Error("Unsupported file type. Allowed: PDF, EPUB, ZIP, DOCX, MP3, MP4, XLSX, JSON and TXT.");
  const safeId = (productId || "unassigned").replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = "digital-products/" + safeId + "/" + Date.now() + "_" + safeName;
  await uploadObject("nexovira-private", path, file, onProgress);
  const downloadUrl = await createSignedUrl("nexovira-private", path);
  return { fileName: originalName, fileSize: file.size, fileType: ext.slice(1), mimeType: file.type || "application/octet-stream", storagePath: "private/" + path, downloadUrl, uploadedAt: new Date().toISOString() };
}

export async function uploadProductImage(file: File, productId: string, onProgress?: UploadProgressCallback): Promise<{ downloadUrl: string; storagePath: string }> {
  if (!file) throw new Error("Please select an image.");
  if (file.size > MAX_IMAGE_FILE_SIZE) throw new Error("Original image exceeds the 10 MB upload limit.");
  const compressed = await compressImageUnder100KB(file);
  if (compressed.size > 100 * 1024) throw new Error("Image compression did not meet the 100 KB limit.");
  const safeId = (productId || "unassigned").replace(/[^a-zA-Z0-9_-]/g, "_");
  const path = "products/" + safeId + "/" + Date.now() + ".webp";
  await uploadObject("nexovira-public", path, compressed, onProgress);
  return { downloadUrl: SUPABASE_URL + "/storage/v1/object/public/nexovira-public/" + path.split("/").map(encodeURIComponent).join("/"), storagePath: "public/" + path };
}

export async function deleteStorageFile(storagePath: string): Promise<boolean> {
  if (!storagePath) return false;
  const isPrivate = storagePath.startsWith("private/");
  const bucket = isPrivate ? "nexovira-private" : "nexovira-public";
  const path = storagePath.replace(/^(private|public)\//, "");
  try {
    const token = getSupabaseAccessToken();
    const res = await fetch(SUPABASE_URL + "/storage/v1/object/" + bucket + "/" + path.split("/").map(encodeURIComponent).join("/"), {
      method: "DELETE", headers: { apikey: SUPABASE_PUBLISHABLE_KEY, ...(token ? { Authorization: "Bearer " + token } : {}) },
    });
    if (!res.ok) throw new Error("Storage delete failed (" + res.status + "): " + (await res.text()).slice(0, 250));
    return true;
  } catch (error) { console.error("Supabase Storage deletion failed:", error); return false; }
}
