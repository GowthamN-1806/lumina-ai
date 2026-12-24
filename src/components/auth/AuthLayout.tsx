import React from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { Sparkles, ArrowLeft } from "lucide-react";

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function GoogleIcon() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export default function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <div className="min-h-[88vh] flex items-center justify-center px-4 sm:px-6 pt-28 pb-20">
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.32, ease: "easeOut" }}
        className="w-full max-w-[500px]"
      >
        <div className="mb-6">
          <Link
            to="/"
            className="inline-flex items-center space-x-2 text-sm sm:text-[15px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Lumina AI</span>
          </Link>
        </div>

        <div className="glass-card border border-[var(--border)] rounded-[28px] p-8 sm:p-11 bg-[var(--surface)] backdrop-blur-2xl shadow-[var(--shadow-lg)] relative overflow-hidden">
          <div className="pointer-events-none absolute -top-24 -right-24 h-52 w-52 rounded-full bg-primary/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -left-24 h-52 w-52 rounded-full bg-secondary/10 blur-3xl" />

          <div className="relative z-10 space-y-7">
            <div className="text-center space-y-3">
              <div className="inline-flex items-center space-x-2 px-3.5 py-1.5 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-mono font-bold uppercase tracking-wider">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Student Account</span>
              </div>
              <h1 className="text-3xl sm:text-[34px] font-extrabold tracking-tight text-[var(--text-primary)] leading-tight">
                {title}
              </h1>
              <p className="text-sm sm:text-[15px] text-[var(--text-muted)] leading-relaxed max-w-sm mx-auto">
                {subtitle}
              </p>
            </div>

            {children}

            {footer && (
              <div className="pt-5 border-t border-[var(--border)] text-center text-sm sm:text-[15px] text-[var(--text-muted)]">
                {footer}
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
