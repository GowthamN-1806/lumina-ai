import React, { useState, useEffect } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { Mail, Lock, Eye, EyeOff, AlertCircle, Loader2, LogIn } from "lucide-react";
import AuthLayout, { GoogleIcon } from "./auth/AuthLayout";
import { useAuth } from "../context/AuthContext";

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, signInWithEmail, signInWithGoogle, clearError } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const from = (location.state as { from?: string } | null)?.from || "/";

  useEffect(() => {
    clearError();
  }, [clearError]);

  useEffect(() => {
    if (user) {
      navigate(from, { replace: true });
    }
  }, [user, navigate, from]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!email.trim() || !password) {
      setLocalError("Please enter both your email address and password.");
      return;
    }

    setSubmitting(true);
    const { error } = await signInWithEmail(email, password);
    setSubmitting(false);

    if (error) {
      setLocalError(error);
      return;
    }

    navigate(from, { replace: true });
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

  return (
    <AuthLayout
      title="Welcome Back"
      subtitle="Sign in to access your student profile and personalized learning space."
      footer={
        <>
          Don&apos;t have an account?{" "}
          <Link to="/signup" className="font-bold text-primary hover:underline">
            Create one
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
          <span>{googleLoading ? "Connecting to Google..." : "Continue with Google"}</span>
        </button>

        <div className="relative flex items-center justify-center py-0.5">
          <div className="w-full border-t border-[var(--border)]" />
          <span className="absolute bg-[var(--surface-secondary)] px-3.5 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] rounded-full border border-[var(--border)]">
            or with email
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div className="space-y-2">
            <label htmlFor="login-email" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
              Email Address
            </label>
            <div className="relative">
              <Mail className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
              <input
                id="login-email"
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
            <div className="flex items-center justify-between">
              <label htmlFor="login-password" className="block text-sm sm:text-[15px] font-semibold text-[var(--text-primary)]">
                Password
              </label>
              <Link
                to="/forgot-password"
                className="text-xs sm:text-sm font-semibold text-primary hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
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

          <button
            type="submit"
            disabled={submitting || googleLoading}
            className="w-full py-4 btn-premium-primary text-sm sm:text-base font-bold flex items-center justify-center space-x-2.5 disabled:opacity-60 disabled:cursor-not-allowed mt-3 shadow-lg shadow-primary/25"
          >
            {submitting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <LogIn className="h-5 w-5" />
            )}
            <span>{submitting ? "Signing In..." : "Sign In"}</span>
          </button>
        </form>
      </div>
    </AuthLayout>
  );
}
