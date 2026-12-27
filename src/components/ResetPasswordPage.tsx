import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Lock, Eye, EyeOff, AlertCircle, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import AuthLayout from "./auth/AuthLayout";
import { useAuth } from "../context/AuthContext";

export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const { user, session, loading, updatePassword, signOut } = useAuth();

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [updated, setUpdated] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (password.length < 6) {
      setLocalError("New password must be at least 6 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setLocalError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    const { error } = await updatePassword(password);
    setSubmitting(false);

    if (error) {
      setLocalError(error);
      return;
    }

    setUpdated(true);
  };

  if (loading) {
    return (
      <AuthLayout title="Verifying Reset Link" subtitle="Please wait while we validate your recovery session.">
        <div className="flex justify-center py-6">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
        </div>
      </AuthLayout>
    );
  }

  if (updated) {
    return (
      <AuthLayout
        title="Password Updated"
        subtitle="Your password has been changed successfully."
      >
        <div className="space-y-4 text-center">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-500">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            Your password is updated. Sign in with your new password or continue to Lumina AI.
          </p>
          <div className="space-y-3">
            <button
              type="button"
              onClick={async () => {
                await signOut();
                navigate("/login", { replace: true });
              }}
              className="w-full py-3.5 btn-premium-primary text-sm font-bold"
            >
              Return to Sign In
            </button>
            <button
              type="button"
              onClick={() => navigate("/", { replace: true })}
              className="w-full py-3 btn-premium-secondary text-sm font-semibold"
            >
              Continue to Lumina AI
            </button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  if (!user && !session) {
    return (
      <AuthLayout
        title="Reset Link Expired"
        subtitle="This password reset link is invalid or has expired. Please request a new one."
        footer={
          <Link to="/forgot-password" className="font-bold text-primary hover:underline">
            Request a new reset link
          </Link>
        }
      >
        <div className="flex items-start space-x-2.5 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-500 text-sm">
          <AlertCircle className="h-4.5 w-4.5 shrink-0 mt-0.5" />
          <span>No active recovery session was found. Open the link from your email or request a fresh reset email.</span>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Set New Password"
      subtitle="Choose a strong new password for your Lumina AI student account."
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        {localError && (
          <div
            role="alert"
            className="flex items-start space-x-2.5 p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm"
          >
            <AlertCircle className="h-4.5 w-4.5 shrink-0 mt-0.5" />
            <span>{localError}</span>
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="new-password" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
            New Password
          </label>
          <div className="relative">
            <Lock className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
            <input
              id="new-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full pl-12 pr-12 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] placeholder-[var(--text-muted)] text-sm sm:text-[15px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 rounded-lg text-[var(--text-muted)] hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer"
              aria-label={showPassword ? "Hide password" : "Show password"}
              title={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="confirm-new-password" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
            Confirm New Password
          </label>
          <div className="relative">
            <Lock className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
            <input
              id="confirm-new-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your new password"
              className="w-full pl-12 pr-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] placeholder-[var(--text-muted)] text-sm sm:text-[15px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
              required
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-4 btn-premium-primary text-sm sm:text-base font-bold flex items-center justify-center space-x-2.5 disabled:opacity-60 disabled:cursor-not-allowed shadow-lg shadow-primary/25"
        >
          {submitting ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <ShieldCheck className="h-5 w-5" />
          )}
          <span>{submitting ? "Updating Password..." : "Update Password"}</span>
        </button>
      </form>
    </AuthLayout>
  );
}
