import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const allowedRoles = new Set(["super_admin","platform_admin","content_manager","catalog_manager","academy_manager","finance_manager","support_agent","marketing_manager","analyst"]);
const allowedOrigins = new Set(["https://nexovira.com.ng","https://nexovira.name.ng","https://ai-ecosystem-lemon-tau.vercel.app"]);
const responseHeaders = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowedOrigins.has(origin) ? origin : "https://nexovira.name.ng",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const reply = (status: number, body: Record<string, unknown>, origin: string | null) =>
  new Response(JSON.stringify(body), { status, headers: { ...responseHeaders(origin), "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") {
    if (origin && !allowedOrigins.has(origin)) return new Response(null, { status: 403 });
    return new Response("ok", { headers: responseHeaders(origin) });
  }
  if (req.method !== "POST") return reply(405, { error: "Method not allowed." }, origin);
  if (origin && !allowedOrigins.has(origin)) return reply(403, { error: "Origin not allowed." }, origin);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return reply(401, { error: "Sign in as a Super Admin to invite team members." }, origin);

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  if (!url || !key) return reply(500, { error: "Invitation service is not configured." }, origin);

  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return reply(401, { error: "Your session is invalid or expired. Sign in again." }, origin);

  const { data: actor, error: roleError } = await admin.from("nexovira_user_roles").select("role").eq("user_id", authData.user.id).maybeSingle();
  if (roleError) return reply(500, { error: "Could not verify administrator permissions." }, origin);
  if (actor?.role !== "super_admin") return reply(403, { error: "Only the Super Admin can invite Nexovira team members." }, origin);

  let body: { email?: unknown; role?: unknown };
  try { body = await req.json(); } catch { return reply(400, { error: "Request body must be valid JSON." }, origin); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const role = typeof body.role === "string" ? body.role : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return reply(400, { error: "Enter a valid email address." }, origin);
  if (!allowedRoles.has(role)) return reply(400, { error: "Choose a valid Nexovira team role." }, origin);
  if (email === (authData.user.email ?? "").toLowerCase()) return reply(409, { error: "You are already the Super Admin." }, origin);

  const { data: invite, error: saveError } = await admin.from("nexovira_role_invites").insert({ email, role, invited_by: authData.user.id }).select("id").single();
  if (saveError) return reply(saveError.code === "23505" ? 409 : 500, { error: saveError.code === "23505" ? "There is already a pending invitation for this email." : "Could not prepare the invitation." }, origin);

  const { data: sent, error: sendError } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: "https://nexovira.name.ng/verify-email", data: { invited_to_join: "Nexovira" } });
  if (sendError || !sent.user) {
    await admin.from("nexovira_role_invites").delete().eq("id", invite.id);
    return reply(400, { error: sendError?.message ?? "Supabase did not return an invited user." }, origin);
  }
  return reply(200, { success: true, message: "Invitation sent. The selected role is applied by the database when the invited account is created.", invitationId: invite.id, role }, origin);
});
