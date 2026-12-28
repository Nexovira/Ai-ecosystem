import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { UserProfile, UserRole, AccountStatus } from "../types/auth";
import { db, doc, getDoc, setDoc, updateDoc, supabaseRequest, setSupabaseSession, getSupabaseSession } from "../lib/supabaseRecords";

interface AppUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
}
interface AuthContextType {
  user: AppUser | null;
  profile: UserProfile | null;
  loading: boolean;
  authReady: boolean;
  registerUser: (email: string, password: string, fullName: string, phoneNumber?: string, selectedRole?: "CUSTOMER" | "AFFILIATE" | "EXPERT") => Promise<{ success: boolean; emailSent?: boolean; emailError?: string; error?: string }>;
  selectRole: (targetRole: "CUSTOMER" | "AFFILIATE" | "EXPERT", details?: { reason?: string; portfolioUrl?: string; skills?: string[]; channels?: string[] }) => Promise<{ success: boolean; status?: string; message?: string; error?: string }>;
  signInUser: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signInWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  signOutUser: () => Promise<void>;
  sendResetInstructions: (email: string) => Promise<{ success: boolean; message: string }>;
  resendVerificationEmail: () => Promise<{ success: boolean; message?: string; error?: string }>;
  verifyEmailWithActionCode: (tokenHash: string) => Promise<{ success: boolean; message?: string; error?: string }>;
  reloadCurrentUser: () => Promise<boolean>;
  updateUserProfileData: (data: { fullName?: string; phoneNumber?: string; photoURL?: string }) => Promise<{ success: boolean; error?: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
  updatePasswordAfterRecovery: (newPassword: string) => Promise<{ success: boolean; error?: string }>;
}
const AuthContext = createContext<AuthContextType | undefined>(undefined);
const redirectUrl = "https://nexovira.name.ng/verify-email";
const resetRedirectUrl = "https://nexovira.name.ng/reset-password";
const roleMap: Record<string, UserRole> = {
  super_admin: "SUPER_ADMIN", platform_admin: "ADMIN", content_manager: "CONTENT_MANAGER",
  catalog_manager: "OPERATIONS", academy_manager: "OPERATIONS", finance_manager: "FINANCE",
  support_agent: "SUPPORT", marketing_manager: "MODERATOR", analyst: "STAFF",
};
function toAppUser(raw: any): AppUser {
  return { uid: raw.id, email: raw.email ?? null, displayName: raw.user_metadata?.full_name || raw.user_metadata?.name || null, photoURL: raw.user_metadata?.avatar_url || null, emailVerified: Boolean(raw.email_confirmed_at || raw.confirmed_at) };
}
async function parseResponse(res: Response) {
  const raw = await res.text();
  let body: any = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = { msg: raw.slice(0, 300) }; }
  if (!res.ok) throw new Error(body.msg || body.message || body.error_description || body.error || "Supabase authentication request failed (" + res.status + ").");
  return body;
}
async function refreshSessionIfNeeded(session: any) {
  if (!session?.access_token || !session?.refresh_token) return session;
  if (!session.expires_at || session.expires_at * 1000 > Date.now() + 60000) return session;
  const res = await supabaseRequest("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: session.refresh_token }) }, null);
  const body = await parseResponse(res);
  const next = { ...body, expires_at: body.expires_at || Math.floor(Date.now() / 1000) + (body.expires_in || 3600) };
  setSupabaseSession(next);
  return next;
}
async function getCurrentAuthUser(token: string) {
  const res = await supabaseRequest("/auth/v1/user", { method: "GET" }, token);
  return parseResponse(res);
}
async function loadProfile(rawUser: any, token: string): Promise<UserProfile> {
  const user = toAppUser(rawUser);
  let snap: any;
  try { snap = await getDoc(doc(db, "users", user.uid)); } catch { snap = null; }
  const existing = snap?.exists?.() ? snap.data() : {};
  const roleRes = await supabaseRequest("/rest/v1/nexovira_user_roles?select=role&user_id=eq." + encodeURIComponent(user.uid), { method: "GET" }, token);
  let dbRole: string | undefined;
  if (roleRes.ok) dbRole = (await roleRes.json())?.[0]?.role;
  // Authorization roles come only from the server-controlled role table; profile JSON is user-editable data.
  const resolvedRole: UserRole = roleMap[dbRole || ""] || "CUSTOMER";
  const fullName = existing.fullName || user.displayName || "Member";
  const now = new Date().toISOString();
  const data: UserProfile = {
    userId: user.uid, fullName, email: existing.email || user.email || "",
    phoneNumber: existing.phoneNumber || "", photoURL: existing.photoURL || user.photoURL || "",
    role: resolvedRole, pendingRole: existing.pendingRole || null, roleApplicationId: existing.roleApplicationId || null,
    accountStatus: (existing.accountStatus as AccountStatus) || "ACTIVE", emailVerified: user.emailVerified,
    createdAt: existing.createdAt || now, updatedAt: now,
  };
  if (!snap?.exists?.()) await setDoc(doc(db, "users", user.uid), { ...data, userId: user.uid });
  else if (existing.role !== resolvedRole || existing.emailVerified !== data.emailVerified) await updateDoc(doc(db, "users", user.uid), { role: resolvedRole, emailVerified: data.emailVerified, updatedAt: now });
  return data;
}
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AppUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const syncSession = useCallback(async () => {
    const initial = getSupabaseSession();
    if (!initial?.access_token) { setUser(null); setProfile(null); setLoading(false); setAuthReady(true); return; }
    try {
      const session = await refreshSessionIfNeeded(initial);
      const rawUser = await getCurrentAuthUser(session.access_token);
      const appUser = toAppUser(rawUser);
      setUser(appUser);
      setProfile(await loadProfile(rawUser, session.access_token));
    } catch (error) {
      console.error("Supabase session restore failed:", error);
      setSupabaseSession(null); setUser(null); setProfile(null);
    } finally { setLoading(false); setAuthReady(true); }
  }, []);
  useEffect(() => {
    const refreshTimer = window.setInterval(() => {
      const session = getSupabaseSession();
      if (session?.expires_at && session.expires_at * 1000 <= Date.now() + 120000) {
        void refreshSessionIfNeeded(session).catch((error) => {
          console.warn("Supabase session refresh failed:", error);
          setSupabaseSession(null); setUser(null); setProfile(null);
        });
      }
    }, 60000);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const accessToken = hash.get("access_token");
    const refreshToken = hash.get("refresh_token");
    if (accessToken && refreshToken) {
      const expiresIn = Number(hash.get("expires_in") || 3600);
      setSupabaseSession({ access_token: accessToken, refresh_token: refreshToken, token_type: hash.get("token_type") || "bearer", expires_in: expiresIn, expires_at: Math.floor(Date.now() / 1000) + expiresIn });
      window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    }
    void syncSession();
    const onStorage = (event: StorageEvent) => { if (event.key === "nexovira_supabase_session") void syncSession(); };
    window.addEventListener("storage", onStorage);
    return () => { window.removeEventListener("storage", onStorage); window.clearInterval(refreshTimer); };
  }, [syncSession]);

  const registerUser: AuthContextType["registerUser"] = async (email, password, fullName, phoneNumber, selectedRole = "CUSTOMER") => {
    setLoading(true);
    try {
      const url = "/auth/v1/signup?redirect_to=" + encodeURIComponent(redirectUrl);
      const res = await supabaseRequest(url, { method: "POST", body: JSON.stringify({ email: email.trim().toLowerCase(), password, data: { full_name: fullName.trim(), phone_number: phoneNumber?.trim() || "" } }) }, null);
      const body = await parseResponse(res);
      if (body.session) {
        const session = { ...body.session, expires_at: body.session.expires_at || Math.floor(Date.now() / 1000) + (body.session.expires_in || 3600) };
        setSupabaseSession(session);
        const appUser = toAppUser(body.user || body.session.user);
        setUser(appUser);
        const loaded = await loadProfile(body.user || body.session.user, session.access_token);
        if (selectedRole !== "CUSTOMER") {
          loaded.pendingRole = selectedRole;
          await updateDoc(doc(db, "users", appUser.uid), { pendingRole: selectedRole, updatedAt: new Date().toISOString() });
        }
        setProfile(loaded);
      }
      return { success: true, emailSent: !body.session, emailError: body.session ? undefined : undefined };
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : "Registration failed." }; }
    finally { setLoading(false); }
  };

  const signInUser: AuthContextType["signInUser"] = async (email, password) => {
    setLoading(true);
    try {
      const res = await supabaseRequest("/auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email: email.trim().toLowerCase(), password }) }, null);
      const body = await parseResponse(res);
      const session = { ...body, expires_at: body.expires_at || Math.floor(Date.now() / 1000) + (body.expires_in || 3600) };
      setSupabaseSession(session);
      const rawUser = body.user || await getCurrentAuthUser(session.access_token);
      setUser(toAppUser(rawUser));
      setProfile(await loadProfile(rawUser, session.access_token));
      return { success: true };
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : "Sign in failed." }; }
    finally { setLoading(false); }
  };
  const signInWithGoogle: AuthContextType["signInWithGoogle"] = async () => {
    try {
      const target = window.location.origin + "/verify-email";
      window.location.assign("https://zjbjkjryybvgyxjxmful.supabase.co/auth/v1/authorize?provider=google&redirect_to=" + encodeURIComponent(target));
      return { success: true };
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : "Google sign-in failed." }; }
  };
  const signOutUser = async () => {
    setLoading(true);
    try { const session = getSupabaseSession(); if (session?.access_token) await supabaseRequest("/auth/v1/logout", { method: "POST" }, session.access_token); }
    catch (error) { console.warn("Supabase sign out notice:", error); }
    finally { setSupabaseSession(null); setUser(null); setProfile(null); setLoading(false); }
  };
  const sendResetInstructions = async (email: string) => {
    try { await supabaseRequest("/auth/v1/recover?redirect_to=" + encodeURIComponent(resetRedirectUrl), { method: "POST", body: JSON.stringify({ email: email.trim().toLowerCase() }) }, null); } catch { /* non-enumerating response */ }
    return { success: true, message: "If an account exists for this email, you'll receive instructions to reset your password." };
  };
  const resendVerificationEmail = async () => {
    if (!user?.email) return { success: false, error: "No account email is available. Please sign in again." };
    try {
      const res = await supabaseRequest("/auth/v1/resend", { method: "POST", body: JSON.stringify({ type: "signup", email: user.email, options: { emailRedirectTo: redirectUrl } }) }, null);
      await parseResponse(res);
      return { success: true, message: "Verification email sent. Check your inbox and spam folder." };
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : "Could not resend verification email." }; }
  };
  const verifyEmailWithActionCode = async (tokenHash: string) => {
    try {
      const type = new URLSearchParams(window.location.search).get("type") || "signup";
      const res = await supabaseRequest("/auth/v1/verify", { method: "POST", body: JSON.stringify({ token_hash: tokenHash, type }) }, null);
      const body = await parseResponse(res);
      if (body.access_token) {
        const session = { ...body, expires_at: body.expires_at || Math.floor(Date.now() / 1000) + (body.expires_in || 3600) };
        setSupabaseSession(session);
        const rawUser = body.user || await getCurrentAuthUser(session.access_token);
        setUser(toAppUser(rawUser)); setProfile(await loadProfile(rawUser, session.access_token));
      }
      return { success: true, message: "Your Nexovira account has been verified." };
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : "Verification link is invalid or expired." }; }
  };
  const reloadCurrentUser = async () => {
    const session = getSupabaseSession();
    if (!session?.access_token) return false;
    try {
      const rawUser = await getCurrentAuthUser(session.access_token);
      const appUser = toAppUser(rawUser); setUser(appUser);
      setProfile(await loadProfile(rawUser, session.access_token));
      return appUser.emailVerified;
    } catch { return false; }
  };
  const updateUserProfileData: AuthContextType["updateUserProfileData"] = async (data) => {
    const session = getSupabaseSession();
    if (!session?.access_token || !user || !profile) return { success: false, error: "Authentication required." };
    try {
      if (data.fullName !== undefined && (data.fullName.trim().length < 2 || data.fullName.trim().length > 100)) return { success: false, error: "Full name must be between 2 and 100 characters." };
      if (data.phoneNumber !== undefined && data.phoneNumber.trim().length > 25) return { success: false, error: "Phone number cannot exceed 25 characters." };
      if (data.photoURL !== undefined && data.photoURL.trim().length > 500) return { success: false, error: "Image URL cannot exceed 500 characters." };
      const metadata: any = {};
      if (data.fullName !== undefined) metadata.full_name = data.fullName.trim();
      if (data.photoURL !== undefined) metadata.avatar_url = data.photoURL.trim();
      if (Object.keys(metadata).length) await parseResponse(await supabaseRequest("/auth/v1/user", { method: "PUT", body: JSON.stringify({ data: metadata }) }, session.access_token));
      const updates: any = { updatedAt: new Date().toISOString() };
      if (data.fullName !== undefined) updates.fullName = data.fullName.trim();
      if (data.phoneNumber !== undefined) updates.phoneNumber = data.phoneNumber.trim();
      if (data.photoURL !== undefined) updates.photoURL = data.photoURL.trim();
      await updateDoc(doc(db, "users", user.uid), updates);
      setProfile({ ...profile, ...updates });
      setUser({ ...user, displayName: data.fullName ?? user.displayName, photoURL: data.photoURL ?? user.photoURL });
      return { success: true };
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : "Profile update failed." }; }
  };
  const changePassword: AuthContextType["changePassword"] = async (currentPassword, newPassword) => {
    if (!user?.email) return { success: false, error: "Authentication required." };
    try {
      const login = await supabaseRequest("/auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email: user.email, password: currentPassword }) }, null);
      const session = await parseResponse(login);
      await parseResponse(await supabaseRequest("/auth/v1/user", { method: "PUT", body: JSON.stringify({ password: newPassword }) }, session.access_token));
      return { success: true };
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : "Password update failed." }; }
  };
  const updatePasswordAfterRecovery: AuthContextType["updatePasswordAfterRecovery"] = async (newPassword) => {
    const session = getSupabaseSession();
    if (!session?.access_token) return { success: false, error: "The password reset link is invalid or expired. Request a new link." };
    if (newPassword.length < 8) return { success: false, error: "Password must contain at least 8 characters." };
    try {
      await parseResponse(await supabaseRequest("/auth/v1/user", { method: "PUT", body: JSON.stringify({ password: newPassword }) }, session.access_token));
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : "Password reset failed." };
    }
  };
  const selectRole: AuthContextType["selectRole"] = async (targetRole, details) => {
    if (!user || !profile) return { success: false, error: "You must be signed in." };
    if (targetRole === "CUSTOMER") {
      try { await updateDoc(doc(db, "users", user.uid), { role: "CUSTOMER", pendingRole: null, roleApplicationId: null, updatedAt: new Date().toISOString() }); setProfile({ ...profile, role: "CUSTOMER", pendingRole: null, roleApplicationId: null }); return { success: true, status: "ACTIVE", message: "Your account role is now Customer." }; }
      catch (error) { return { success: false, error: error instanceof Error ? error.message : "Could not update role." }; }
    }
    const applicationId = "roleapp_" + user.uid + "_" + targetRole.toLowerCase();
    try {
      const payload = { applicationId, userId: user.uid, userEmail: user.email || "", userName: profile.fullName, currentRole: profile.role, targetRole, status: "PENDING_REVIEW", reason: details?.reason || "", skills: details?.skills || [], portfolioUrl: details?.portfolioUrl || "", socialChannels: details?.channels || [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      await setDoc(doc(db, "roleApplications", applicationId), payload);
      if (targetRole === "EXPERT") await setDoc(doc(db, "expertApplications", user.uid), { applicationId: user.uid, userId: user.uid, fullName: profile.fullName, email: user.email, status: "PENDING_REVIEW", skills: details?.skills || [], portfolioUrl: details?.portfolioUrl || "", submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      if (targetRole === "AFFILIATE") await setDoc(doc(db, "affiliateApplications", applicationId), { applicationId, userId: user.uid, fullName: profile.fullName, email: user.email, phone: profile.phoneNumber || "", status: "PENDING_REVIEW", promotionChannels: details?.channels || [], audienceDescription: details?.reason || "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      await updateDoc(doc(db, "users", user.uid), { pendingRole: targetRole, roleApplicationId: applicationId, updatedAt: new Date().toISOString() });
      setProfile({ ...profile, pendingRole: targetRole, roleApplicationId: applicationId });
      return { success: true, status: "PENDING_REVIEW", message: "Your application has been submitted for review." };
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : "Role application failed." }; }
  };
  return <AuthContext.Provider value={{ user, profile, loading, authReady, registerUser, selectRole, signInUser, signInWithGoogle, signOutUser, sendResetInstructions, resendVerificationEmail, verifyEmailWithActionCode, reloadCurrentUser, updateUserProfileData, changePassword, updatePasswordAfterRecovery }}>{children}</AuthContext.Provider>;
};
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
};
