import React, { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, LockKeyhole, AlertCircle } from "lucide-react";
import { Container } from "../../components/common/Container";
import { Button } from "../../components/common/Button";
import { Logo } from "../../components/common/Logo";
import { useAuth } from "../../context/AuthContext";
import { useRouter } from "../../context/RouterContext";

export const ResetPasswordPage: React.FC = () => {
  const { verifyEmailWithActionCode, updatePasswordAfterRecovery } = useAuth();
  const { navigate } = useRouter();
  const [checking, setChecking] = useState(true);
  const [verified, setVerified] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const tokenHash = params.get("token_hash");
    const type = params.get("type");
    if (!tokenHash || type !== "recovery") {
      setError("This password reset link is invalid or expired. Request a new reset email.");
      setChecking(false);
      return;
    }
    verifyEmailWithActionCode(tokenHash).then((result) => {
      if (!active) return;
      if (result.success) setVerified(true);
      else setError(result.error || "This password reset link is invalid or expired.");
      setChecking(false);
    }).catch(() => {
      if (!active) return;
      setError("This password reset link is invalid or expired.");
      setChecking(false);
    });
    return () => { active = false; };
  }, [verifyEmailWithActionCode]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (password.length < 8) { setError("Your new password must contain at least 8 characters."); return; }
    if (password !== confirm) { setError("The passwords do not match."); return; }
    setSaving(true);
    const result = await updatePasswordAfterRecovery(password);
    setSaving(false);
    if (!result.success) { setError(result.error || "Password could not be updated."); return; }
    setComplete(true);
  };

  return <div className="min-h-[80vh] bg-[#F7F8FA] flex items-center justify-center py-16 sm:py-24">
    <Container size="narrow">
      <div className="mx-auto max-w-md">
        <div className="mb-8 text-center">
          <div className="mb-4 flex justify-center"><Logo size="md" variant="dark" onClick={() => navigate("/")} /></div>
          <p className="mb-2 text-xs font-bold uppercase tracking-widest text-[#0169FA]">Account recovery</p>
          <h1 className="font-display text-2xl font-extrabold text-[#14283F]">Create a new password</h1>
          <p className="mt-2 text-sm text-[#6B7280]">Choose a strong password to secure your Nexovira account.</p>
        </div>
        <div className="rounded-3xl border border-[#E8EDF2] bg-white p-6 shadow-sm sm:p-8">
          {checking ? <p className="py-6 text-center text-sm text-[#6B7280]">Verifying your secure reset link...</p> :
          complete ? <div className="space-y-4 py-4 text-center"><CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" /><h2 className="text-lg font-bold text-[#14283F]">Password updated</h2><p className="text-sm text-[#6B7280]">Your password has been changed successfully. You can now sign in.</p><Button fullWidth onClick={() => navigate("/signin")}>Continue to sign in <ArrowRight className="ml-2 h-4 w-4" /></Button></div> :
          !verified ? <div className="space-y-4 text-center"><AlertCircle className="mx-auto h-10 w-10 text-red-500" /><p className="text-sm text-red-600">{error}</p><Button variant="secondary" fullWidth onClick={() => navigate("/forgot-password")}>Request a new reset link</Button></div> :
          <form onSubmit={submit} className="space-y-4">
            {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
            <label className="block text-xs font-semibold text-[#14283F]">New password
              <div className="relative mt-2"><LockKeyhole className="absolute left-3 top-3 h-4 w-4 text-[#0169FA]" /><input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className="w-full rounded-xl border border-[#E8EDF2] bg-[#F7F8FA] py-3 pl-10 pr-4 text-sm outline-none focus:border-[#0169FA]" placeholder="At least 8 characters" /></div>
            </label>
            <label className="block text-xs font-semibold text-[#14283F]">Confirm new password
              <div className="relative mt-2"><LockKeyhole className="absolute left-3 top-3 h-4 w-4 text-[#0169FA]" /><input type="password" required minLength={8} autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className="w-full rounded-xl border border-[#E8EDF2] bg-[#F7F8FA] py-3 pl-10 pr-4 text-sm outline-none focus:border-[#0169FA]" placeholder="Enter the password again" /></div>
            </label>
            <Button type="submit" fullWidth disabled={saving}>{saving ? "Updating password..." : "Update password"}</Button>
          </form>}
        </div>
      </div>
    </Container>
  </div>;
};
