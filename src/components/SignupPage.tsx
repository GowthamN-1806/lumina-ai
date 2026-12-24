import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { User, Mail, Lock, Eye, EyeOff, AlertCircle, CheckCircle2, Loader2, UserPlus } from "lucide-react";
import AuthLayout, { GoogleIcon } from "./auth/AuthLayout";
import { useAuth } from "../context/AuthContext";

export default function SignupPage() {
  const navigate = useNavigate();
  const { user, signUpWithEmail, signInWithGoogle, clearError } = useAuth();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [verificationSent, setVerificationSent] = useState(false);

  useEffect(() => {
    clearError();
  }, [clearError]);

  useEffect(() => {
    if (user && !verificationSent) {
      navigate("/", { replace: true });
    }
  }, [user, verificationSent, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!fullName.trim()) {
      setLocalError("Please enter your full name.");
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setLocalError("Please enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      setLocalError("Password must be at least 6 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setLocalError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    const { needsEmailVerification, error } = await signUpWithEmail(fullName, email, password);
    setSubmitting(false);

    if (error) {
      setLocalError(error);
      return;
    }

    if (needsEmailVerification) {
      setVerificationSent(true);
    } else {
      navigate("/", { replace: true });
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setGoogleLoading(true);
    const { error } = await signInWithGoogle();
    if (error) {
      setLocalError(error);
      setGoogleLoading(false);
    }
  };

  if (verificationSent) {
    return (
      <AuthLayout
        title="Verify Your Email"
        subtitle="We sent a confirmation link to activate your Lumina AI student account."
        footer={
          <Link to="/login" className="font-bold text-primary hover:underline">
            Return to Sign In
          </Link>
        }
      >
        <div className="space-y-4 text-center">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-500">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            Please check <span className="font-bold text-[var(--text-primary)]">{email.trim()}</span> and click the
            verification link to complete your registration.
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Don&apos;t see it? Check your spam or promotions folder.
          </p>
          <button
            type="button"
            onClick={() => navigate("/login")}
            className="w-full py-3 btn-premium-primary text-sm font-bold"
          >
            Go to Sign In
          </button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create Account"
      subtitle="Join Lumina AI to build your personal student profile and keep learning."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" className="font-bold text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <div className="space-y-5">
        {localError && (
          <div
            role="alert"
            className="flex items-start space-x-2.5 p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{localError}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={googleLoading || submitting}
          className="w-full py-3.5 px-5 btn-premium-secondary flex items-center justify-center space-x-3 text-sm sm:text-[15px] font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {googleLoading ? (
            <Loader2 className="h-4.5 w-4.5 animate-spin text-primary" />
          ) : (
            <GoogleIcon />
          )}
          <span>{googleLoading ? "Connecting to Google..." : "Sign up with Google"}</span>
        </button>

        <div className="relative flex items-center justify-center py-0.5">
          <div className="w-full border-t border-[var(--border)]" />
          <span className="absolute bg-[var(--surface-secondary)] px-3.5 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] rounded-full border border-[var(--border)]">
            or with email
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4.5" noValidate>
          <div className="space-y-2">
            <label htmlFor="signup-name" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
              Full Name
            </label>
            <div className="relative">
              <User className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
              <input
                id="signup-name"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your full name"
                className="w-full pl-12 pr-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] placeholder-[var(--text-muted)] text-sm sm:text-[15px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="signup-email" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
              Email Address
            </label>
            <div className="relative">
              <Mail className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
              <input
                id="signup-email"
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

          <div className="space-y-2">
            <label htmlFor="signup-password" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
              Password
            </label>
            <div className="relative">
              <Lock className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
              <input
                id="signup-password"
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
            <label htmlFor="signup-confirm-password" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
              Confirm Password
            </label>
            <div className="relative">
              <Lock className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
              <input
                id="signup-confirm-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                className="w-full pl-12 pr-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] placeholder-[var(--text-muted)] text-sm sm:text-[15px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
                required
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || googleLoading}
            className="w-full py-4 btn-premium-primary text-sm sm:text-base font-bold flex items-center justify-center space-x-2.5 disabled:opacity-60 disabled:cursor-not-allowed mt-3 shadow-lg shadow-primary/25"
          >
            {submitting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <UserPlus className="h-5 w-5" />
            )}
            <span>{submitting ? "Creating Account..." : "Create Student Account"}</span>
          </button>
        </form>
      </div>
    </AuthLayout>
  );
}
