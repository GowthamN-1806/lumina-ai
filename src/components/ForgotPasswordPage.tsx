import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { Mail, AlertCircle, CheckCircle2, Loader2, Send } from "lucide-react";
import AuthLayout from "./auth/AuthLayout";
import { useAuth } from "../context/AuthContext";

export default function ForgotPasswordPage() {
  const { sendPasswordReset, clearError } = useAuth();

  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    clearError();
  }, [clearError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setLocalError("Please enter a valid email address.");
      return;
    }

    setSubmitting(true);
    const { error } = await sendPasswordReset(email);
    setSubmitting(false);

    if (error) {
      setLocalError(error);
      return;
    }

    setSent(true);
  };

  return (
    <AuthLayout
      title={sent ? "Check Your Inbox" : "Reset Password"}
      subtitle={
        sent
          ? "We've emailed instructions to reset your Lumina AI password."
          : "Enter the email associated with your account and we'll send a reset link."
      }
      footer={
        <>
          Remember your password?{" "}
          <Link to="/login" className="font-bold text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      {sent ? (
        <div className="space-y-4 text-center">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-500">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            If an account exists for <span className="font-bold text-[var(--text-primary)]">{email.trim()}</span>, you
            will receive a password reset link shortly.
          </p>
          <button
            type="button"
            onClick={() => setSent(false)}
            className="w-full py-3 btn-premium-secondary text-sm font-semibold"
          >
            Send Another Link
          </button>
        </div>
      ) : (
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
            <label htmlFor="reset-email" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
              Email Address
            </label>
            <div className="relative">
              <Mail className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
              <input
                id="reset-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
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
              <Send className="h-4.5 w-4.5" />
            )}
            <span>{submitting ? "Sending Reset Link..." : "Send Reset Link"}</span>
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
