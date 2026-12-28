import React, { useCallback, useEffect, useState } from "react";
import { ManagementLayout } from "../../components/management/ManagementLayout";
import { useAuth } from "../../context/AuthContext";
import { supabaseRequest } from "../../lib/supabaseRecords";
import { AlertCircle, CheckCircle2, Clock3, MailPlus, RefreshCw, ShieldCheck, UserRound, XCircle } from "lucide-react";

const roles = [
  { value: "platform_admin", label: "Platform Administrator", detail: "General platform operations; cannot grant roles." },
  { value: "content_manager", label: "Content Manager", detail: "Website content, banners, expert profiles and publications." },
  { value: "catalog_manager", label: "Catalog Manager", detail: "Physical Marketplace products and categories." },
  { value: "academy_manager", label: "Academy Manager", detail: "Courses, instructors, lessons and enrolments." },
  { value: "finance_manager", label: "Finance Manager", detail: "Orders, payments, wallet operations and reconciliation." },
  { value: "support_agent", label: "Support Agent", detail: "Customer support and account/order lookup." },
  { value: "marketing_manager", label: "Marketing Manager", detail: "Campaigns, promotions and affiliate offers." },
  { value: "analyst", label: "Analyst", detail: "Read-only analytics and reporting." },
];
type Invite = { id: string; email: string; role: string; status: string; expires_at: string; created_at: string };
type Member = { user_id: string; role: string; created_at: string; email: string; fullName: string };
export const ManagementTeamPage: React.FC = () => {
  const { user, profile } = useAuth();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("content_manager");
  const [invites, setInvites] = useState<Invite[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const isSuperAdmin = profile?.role === "SUPER_ADMIN";

  const refresh = useCallback(async () => {
    if (!user || !isSuperAdmin) { setLoading(false); return; }
    setLoading(true);
    try {
      const [inviteRes, rolesRes, profilesRes] = await Promise.all([
        supabaseRequest("/rest/v1/nexovira_role_invites?select=id,email,role,status,expires_at,created_at&order=created_at.desc"),
        supabaseRequest("/rest/v1/nexovira_user_roles?select=user_id,role,created_at&order=created_at.asc"),
        supabaseRequest("/rest/v1/nexovira_records?select=record_id,payload&collection_path=eq.users"),
      ]);
      for (const res of [inviteRes, rolesRes, profilesRes]) if (!res.ok) throw new Error("Could not load team data (" + res.status + "): " + await res.text());
      const [inviteRows, roleRows, profileRows] = await Promise.all([inviteRes.json(), rolesRes.json(), profilesRes.json()]);
      setInvites(inviteRows || []);
      const profileById = new Map((profileRows || []).map((row: any) => [row.record_id, row.payload || {}]));
      setMembers((roleRows || []).map((item: any) => {
        const p: any = profileById.get(item.user_id) || {};
        return { ...item, email: p.email || "Email unavailable", fullName: p.fullName || "Nexovira team member" };
      }));
    } catch (error) { setFeedback({ type: "error", text: error instanceof Error ? error.message : "Could not load team." }); }
    finally { setLoading(false); }
  }, [user, isSuperAdmin]);

  useEffect(() => { void refresh(); }, [refresh]);

  const sendInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isSuperAdmin || !email.trim()) return;
    setSending(true); setFeedback(null);
    try {
      const res = await supabaseRequest("/functions/v1/nexovira-invite-user", { method: "POST", body: JSON.stringify({ email: email.trim().toLowerCase(), role }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || "Invitation could not be sent.");
      setFeedback({ type: "success", text: "Invitation email sent to " + email.trim().toLowerCase() + ". Role: " + role.replace(/_/g, " ") + "." });
      setEmail(""); await refresh();
    } catch (error) { setFeedback({ type: "error", text: error instanceof Error ? error.message : "Invitation failed." }); }
    finally { setSending(false); }
  };

  const revokeInvite = async (invite: Invite) => {
    if (!isSuperAdmin || invite.status !== "pending") return;
    setFeedback(null);
    try {
      const res = await supabaseRequest("/rest/v1/nexovira_role_invites?id=eq." + encodeURIComponent(invite.id), { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "revoked", updated_at: new Date().toISOString() }) });
      if (!res.ok) throw new Error(await res.text() || "Could not revoke invitation.");
      setFeedback({ type: "success", text: "Invitation for " + invite.email + " revoked." }); await refresh();
    } catch (error) { setFeedback({ type: "error", text: error instanceof Error ? error.message : "Could not revoke invitation." }); }
  };

  return <ManagementLayout activeRoute="/management/team" requiredPermission="TEAM_MANAGE" title="Team & Permissions" subtitle="Invite trusted team members and assign least-privilege access across Nexovira.">
    {!isSuperAdmin ? <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-5 text-sm text-amber-200">Only the Super Admin can invite team members or change access roles.</div> : <>
      {feedback && <div className={"mb-5 flex items-start gap-3 rounded-xl border p-4 text-sm " + (feedback.type === "success" ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200" : "border-red-400/30 bg-red-400/10 text-red-200")}>{feedback.type === "success" ? <CheckCircle2 className="h-5 w-5 shrink-0" /> : <AlertCircle className="h-5 w-5 shrink-0" />}<span>{feedback.text}</span></div>}
      <section className="rounded-2xl border border-white/10 bg-[#071b30] p-5 sm:p-7">
        <div className="mb-5 flex items-center gap-3"><div className="rounded-xl bg-sky-400/10 p-3 text-sky-300"><MailPlus className="h-5 w-5" /></div><div><h2 className="text-lg font-bold text-white">Invite a team member</h2><p className="text-xs text-slate-400">The invitation link is sent by Supabase Auth. The selected role is applied by the database.</p></div></div>
        <form onSubmit={sendInvite} className="grid gap-4 md:grid-cols-[1.2fr_1fr_auto] md:items-end">
          <label className="block text-xs font-semibold text-slate-300">Email address<input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="teammate@example.com" className="mt-2 w-full rounded-xl border border-white/15 bg-[#031326] px-4 py-3 text-sm text-white outline-none focus:border-sky-400" /></label>
          <label className="block text-xs font-semibold text-slate-300">Access role<select value={role} onChange={e => setRole(e.target.value)} className="mt-2 w-full rounded-xl border border-white/15 bg-[#031326] px-4 py-3 text-sm text-white outline-none focus:border-sky-400">{roles.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
          <button type="submit" disabled={sending} className="flex items-center justify-center gap-2 rounded-xl bg-sky-500 px-5 py-3 text-sm font-bold text-white transition hover:bg-sky-400 disabled:opacity-50">{sending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <MailPlus className="h-4 w-4" />}{sending ? "Sending..." : "Send invitation"}</button>
        </form>
        <p className="mt-4 text-xs text-slate-400">{roles.find(r => r.value === role)?.detail}</p>
      </section>
      <div className="mt-7 flex items-center justify-between"><h2 className="text-base font-bold text-white">Team members ({members.length})</h2><button onClick={() => void refresh()} disabled={loading} className="flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs text-slate-300 hover:bg-white/5 disabled:opacity-50"><RefreshCw className={"h-3.5 w-3.5 " + (loading ? "animate-spin" : "")} />Refresh</button></div>
      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{members.map(member => <div key={member.user_id} className="rounded-xl border border-white/10 bg-[#071b30] p-4"><div className="flex items-start gap-3"><div className="rounded-xl bg-sky-400/10 p-2.5 text-sky-300"><UserRound className="h-4 w-4" /></div><div className="min-w-0"><p className="truncate text-sm font-bold text-white">{member.fullName}</p><p className="truncate text-xs text-slate-400">{member.email}</p></div><span className="ml-auto rounded-full bg-sky-400/10 px-2 py-1 text-[10px] font-semibold text-sky-300">{member.role.replace(/_/g, " ")}</span></div></div>)}</div>
      <div className="mt-8 flex items-center gap-2"><Clock3 className="h-4 w-4 text-sky-300" /><h2 className="text-base font-bold text-white">Invitations</h2></div>
      <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-[#071b30]">{loading ? <div className="p-5 text-sm text-slate-400">Loading team access...</div> : invites.length === 0 ? <div className="p-5 text-sm text-slate-400">No invitations yet.</div> : invites.map(invite => <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 p-4 last:border-0"><div><p className="text-sm font-semibold text-white">{invite.email}</p><p className="mt-1 text-xs text-slate-400">{invite.role.replace(/_/g, " ")} · Expires {new Date(invite.expires_at).toLocaleDateString()}</p></div><div className="flex items-center gap-3"><span className={"rounded-full px-2.5 py-1 text-[10px] font-bold uppercase " + (invite.status === "pending" ? "bg-amber-400/10 text-amber-300" : invite.status === "accepted" ? "bg-emerald-400/10 text-emerald-300" : "bg-slate-500/10 text-slate-300")}>{invite.status}</span>{invite.status === "pending" && <button onClick={() => void revokeInvite(invite)} className="rounded-lg border border-red-400/20 p-2 text-red-300 hover:bg-red-400/10" title="Revoke invitation"><XCircle className="h-4 w-4" /></button>}</div></div>)}</div>
    </>}
  </ManagementLayout>;
};
