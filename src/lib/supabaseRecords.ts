const viteEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {};
const processEnv = typeof process !== "undefined" ? process.env : {};
export const SUPABASE_URL = viteEnv.VITE_SUPABASE_URL || processEnv.SUPABASE_URL || "https://zjbjkjryybvgyxjxmful.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = viteEnv.VITE_SUPABASE_PUBLISHABLE_KEY || processEnv.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_TcuvnQAP2qA5e81p6qV2dA_X2Wto3Cl";
const SESSION_KEY = "nexovira_supabase_session";
type TokenProvider = () => string | null;
let tokenProvider: TokenProvider = () => {
  if (typeof window === "undefined") return processEnv.SUPABASE_SERVICE_ROLE_KEY || processEnv.SUPABASE_SECRET_KEY || processEnv.SUPABASE_ACCESS_TOKEN || null;
  try { return JSON.parse(window.localStorage.getItem(SESSION_KEY) || "null")?.access_token ?? null; } catch { return null; }
};
export function configureSupabaseTokenProvider(provider: TokenProvider) { tokenProvider = provider; }
export function getSupabaseAccessToken() { return tokenProvider(); }
export function getSupabaseSession(): any {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(window.localStorage.getItem(SESSION_KEY) || "null"); } catch { return null; }
}
export function setSupabaseSession(session: any) {
  if (typeof window === "undefined") return;
  if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else window.localStorage.removeItem(SESSION_KEY);
}
export async function supabaseRequest(path: string, init: RequestInit = {}, accessToken?: string | null): Promise<Response> {
  const headers = new Headers(init.headers || {});
  headers.set("apikey", SUPABASE_PUBLISHABLE_KEY);
  const token = accessToken === undefined ? getSupabaseAccessToken() : accessToken;
  if (token) headers.set("Authorization", "Bearer " + token);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(SUPABASE_URL + (path.startsWith("/") ? path : "/" + path), { ...init, headers });
}
export const db = Object.freeze({ kind: "supabase" });
function decodeToken(token: string | null) {
  if (!token) return null;
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(part));
    return { uid: payload.sub, email: payload.email, displayName: payload.user_metadata?.full_name || payload.user_metadata?.name || "", photoURL: payload.user_metadata?.avatar_url || "", emailVerified: Boolean(payload.email_confirmed_at || payload.email_confirmed), providerData: [] };
  } catch { return null; }
}
export const auth = Object.defineProperty({}, "currentUser", { get: () => decodeToken(getSupabaseAccessToken()) }) as { readonly currentUser: any };
export enum OperationType { CREATE = "create", UPDATE = "update", DELETE = "delete", LIST = "list", GET = "get", WRITE = "write" }
export function handleSupabaseError(error: unknown, operationType: OperationType, path: string | null): never {
  const message = error instanceof Error ? error.message : String(error);
  console.error("Supabase data error", { operationType, path, message });
  throw new Error(message);
}
export async function testConnection(): Promise<boolean> {
  try { const res = await supabaseRequest("/rest/v1/nexovira_records?select=id&limit=1", { method: "GET" }); return res.ok; } catch { return false; }
}
type Constraint = { kind: "where"; field: string; op: string; value: unknown } | { kind: "order"; field: string; direction: "asc" | "desc" } | { kind: "limit"; count: number };
type Ref = { kind: "collection" | "document"; path: string; id?: string; constraints?: Constraint[] };
export function collection(_db: unknown, ...segments: string[]): Ref { return { kind: "collection", path: segments.filter(Boolean).join("/") }; }
export function doc(parent: any, ...segments: string[]): Ref {
  if (parent && typeof parent === "object" && (parent.kind === "collection" || parent.kind === "document")) {
    const ref = parent as Ref;
    if (ref.kind === "collection") return { kind: "document", path: ref.path, id: segments[0] || crypto.randomUUID() };
    const all = [ref.path, ref.id, ...segments].filter(Boolean);
    return { kind: "document", path: all.slice(0, -1).join("/"), id: all[all.length - 1] };
  }
  const all = segments.filter(Boolean);
  return { kind: "document", path: all.slice(0, -1).join("/"), id: all[all.length - 1] };
}
export function where(field: string, op: string, value: unknown): Constraint { return { kind: "where", field, op, value }; }
export function orderBy(field: string, direction: "asc" | "desc" = "asc"): Constraint { return { kind: "order", field, direction }; }
export function limit(count: number): Constraint { return { kind: "limit", count }; }
export const serverTimestamp = () => new Date().toISOString();
export function query(ref: Ref, ...constraints: Constraint[]): Ref { return { ...ref, constraints }; }
function isPublic(payload: any, collectionPath: string) {
  const collectionName = collectionPath.split("/").filter(Boolean).pop() || "";
  const publicCollections = new Set([
    "products", "categories", "serviceCategories", "courseCategories", "digitalProductCategories",
    "experts", "courses", "digitalProducts", "affiliateOffers", "eligibleOffers",
  ]);
  if (!publicCollections.has(collectionName)) return false;
  if (payload?.visibility && String(payload.visibility).toUpperCase() !== 'PUBLIC') return false;
  if (payload?.isPublic === false || payload?.published === false || payload?.isPublished === false || payload?.isActive === false || payload?.isApproved === false) return false;
  if (payload?.isPublic === true || payload?.published === true || payload?.isPublished === true) return true;
  const status = String(payload?.status ?? payload?.publicationStatus ?? payload?.productStatus ?? payload?.courseStatus ?? payload?.verificationStatus ?? "").toUpperCase();
  if (collectionName === "products") return status === "PUBLISHED" && payload?.isApproved !== false;
  if (["categories", "serviceCategories", "courseCategories", "digitalProductCategories"].includes(collectionName)) return payload?.isActive === true;
  if (collectionName === "experts") return payload?.profileVisibility === "PUBLIC" && (payload?.verificationStatus === "VERIFIED" || payload?.isVerified === true);
  if (["courses", "digitalProducts"].includes(collectionName)) return status === "PUBLISHED";
  if (["affiliateOffers", "eligibleOffers"].includes(collectionName)) return status === "ACTIVE" && payload?.isActive !== false;
  return false;
}
type DocumentSnapshot = { id: string; ref: Ref; ownerId: string | null; exists: () => boolean; data: () => any };
function documentSnapshot(row: any, collectionRef: Ref): DocumentSnapshot {
  const id = row?.record_id ?? "";
  return {
    id,
    ref: { kind: "document", path: collectionRef.path, id },
    ownerId: row?.owner_id ?? null,
    exists: () => Boolean(row),
    data: () => row?.payload ?? {},
  };
}
function encodeFilter(value: unknown) { return String(value).replace(/,/g, "\\,"); }
async function readRows(ref: Ref) {
  const params = new URLSearchParams({ select: "record_id,payload,owner_id,is_public", collection_path: "eq." + ref.path });
  for (const c of ref.constraints || []) {
    if (c.kind === "where") {
      const field = c.field === "__name__" ? "record_id" : "payload->>" + c.field;
      const op = c.op === "==" ? "eq" : c.op === "!=" ? "neq" : c.op === ">" ? "gt" : c.op === ">=" ? "gte" : c.op === "<" ? "lt" : c.op === "<=" ? "lte" : c.op === "in" ? "in" : c.op === "array-contains" ? "cs" : c.op;
      const val = c.op === "in" ? "(" + (c.value as unknown[]).map(encodeFilter).join(",") + ")" : c.op === "array-contains" ? "{" + encodeFilter(c.value) + "}" : encodeFilter(c.value);
      params.set(field, op + "." + val);
    } else if (c.kind === "order") params.set("order", "payload->>" + c.field + "." + c.direction);
    else if (c.kind === "limit") params.set("limit", String(c.count));
  }
  const res = await supabaseRequest("/rest/v1/nexovira_records?" + params.toString());
  if (!res.ok) throw new Error("Supabase query failed (" + res.status + "): " + await res.text());
  return await res.json();
}
export async function getDoc(ref: Ref) {
  if (ref.kind !== "document" || !ref.id) throw new Error("A document reference is required.");
  const params = new URLSearchParams({ select: "record_id,payload,owner_id,is_public", collection_path: "eq." + ref.path, record_id: "eq." + ref.id, limit: "1" });
  const res = await supabaseRequest("/rest/v1/nexovira_records?" + params.toString());
  if (!res.ok) throw new Error("Supabase document read failed (" + res.status + "): " + await res.text());
  const rows = await res.json();
  return documentSnapshot(rows[0] ?? null, ref);
}
export async function getDocs(ref: Ref): Promise<{ docs: DocumentSnapshot[]; size: number; empty: boolean; forEach: (fn: (d: DocumentSnapshot) => void) => void }> {
  if (ref.kind !== "collection") throw new Error("A collection reference is required.");
  const rows: any[] = await readRows(ref);
  const docs: DocumentSnapshot[] = rows.map((row: any) => documentSnapshot(row, ref));
  return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn: (d: DocumentSnapshot) => void) => docs.forEach(fn) };
}
async function saveRecord(ref: Ref, payload: any, merge: boolean) {
  if (!ref.id) throw new Error("A document id is required.");
  let next = payload ?? {};
  const existing = await getDoc(ref);
  if (merge) next = { ...(existing.exists() ? existing.data() : {}), ...next };
  const token = getSupabaseAccessToken();
  const decoded = decodeToken(token);
  const previousOwner = existing.ownerId;
  const explicitOwner = ref.path === "digitalEntitlements" && typeof next?.userId === "string" ? next.userId : null;
  const row = { collection_path: ref.path, record_id: ref.id, owner_id: previousOwner || decoded?.uid || explicitOwner, is_public: isPublic(next, ref.path), payload: next };
  const params = new URLSearchParams({ on_conflict: "collection_path,record_id", select: "record_id" });
  const res = await supabaseRequest("/rest/v1/nexovira_records?" + params.toString(), { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify(row) });
  if (!res.ok) throw new Error("Supabase save failed (" + res.status + "): " + await res.text());
}
export async function setDoc(ref: Ref, payload: any, options?: { merge?: boolean }) { await saveRecord(ref, payload, Boolean(options?.merge)); }
export async function updateDoc(ref: Ref, payload: any) { await saveRecord(ref, payload, true); }
export async function deleteDoc(ref: Ref) {
  if (!ref.id) throw new Error("A document id is required.");
  const params = new URLSearchParams({ collection_path: "eq." + ref.path, record_id: "eq." + ref.id });
  const res = await supabaseRequest("/rest/v1/nexovira_records?" + params.toString(), { method: "DELETE" });
  if (!res.ok) throw new Error("Supabase delete failed (" + res.status + "): " + await res.text());
}
export function writeBatch(_db: unknown) {
  const tasks: Array<{ type: "set" | "update" | "delete"; ref: Ref; payload?: any; merge?: boolean }> = [];
  return {
    set(ref: Ref, payload: any, options?: { merge?: boolean }) { tasks.push({ type: "set", ref, payload, merge: Boolean(options?.merge) }); return this; },
    update(ref: Ref, payload: any) { tasks.push({ type: "update", ref, payload, merge: true }); return this; },
    delete(ref: Ref) { tasks.push({ type: "delete", ref }); return this; },
    async commit() {
      const token = getSupabaseAccessToken();
      const decoded = decodeToken(token);
      const writes = [];
      for (const task of tasks) {
        if (task.type === "delete") continue;
        let payload = task.payload ?? {};
        const old = await getDoc(task.ref);
        if (task.merge) payload = { ...(old.exists() ? old.data() : {}), ...payload };
        writes.push({ collection_path: task.ref.path, record_id: task.ref.id, owner_id: old.ownerId || decoded?.uid || (task.ref.path === "digitalEntitlements" && typeof payload?.userId === "string" ? payload.userId : null), is_public: isPublic(payload, task.ref.path), payload });
      }
      if (writes.length) {
        const params = new URLSearchParams({ on_conflict: "collection_path,record_id" });
        const res = await supabaseRequest("/rest/v1/nexovira_records?" + params.toString(), { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(writes) });
        if (!res.ok) throw new Error("Supabase batch write failed (" + res.status + "): " + await res.text());
      }
      for (const task of tasks) if (task.type === "delete") await deleteDoc(task.ref);
    },
  };
}
