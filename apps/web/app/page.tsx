"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BookOpenCheck,
  Eye,
  EyeOff,
  GitBranch,
  GraduationCap,
  Lock,
  Mail,
  MessageSquareCode,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { homePathForRole, useAuth } from "@/components/auth-context";
import { cn } from "@/lib/utils";

const LandingHeroScene = dynamic(() => import("@/components/landing-hero-scene"), {
  ssr: false,
  loading: () => null,
});

export default function SignInPage() {
  const router = useRouter();
  const { login } = useAuth();

  const [activeRole, setActiveRole] = useState<"student" | "faculty" | "admin">("student");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const saved = window.localStorage.getItem("veritas.theme");
    const next = saved === "dark" || saved === "light"
      ? saved
      : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    document.documentElement.dataset.theme = next;
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem("veritas.theme", next);
  };

  const isStudent = activeRole === "student";
  const isFaculty = activeRole === "faculty";
  const isAdmin = activeRole === "admin";

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@")) {
      setError("Please enter a valid institutional email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(trimmed, password);
      router.replace(homePathForRole(user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reducedMotion ? 0 : 0.35 }}
      className="min-h-screen grid grid-cols-1 lg:grid-cols-12"
    >
      {/* Left brand & geometric proof panel */}
      <aside className="lg:col-span-6 bg-light-on-background text-dark-on-background flex flex-col justify-between relative overflow-hidden">
        <LandingHeroScene />
        <svg
          className="absolute inset-0 w-full h-full opacity-25 pointer-events-none"
          viewBox="0 0 640 800"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <pattern id="veritas-grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" stroke="#343B54" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="640" height="800" fill="url(#veritas-grid)" />
          <circle cx="480" cy="180" r="140" stroke="#635BFF" strokeWidth="1.5" strokeDasharray="6 6" />
          <circle cx="480" cy="180" r="88" stroke="#3478F6" strokeWidth="1.5" />
          <path d="M160 520 L280 420 L420 480 L520 320" stroke="#14B8A6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="160" cy="520" r="6" fill="#635BFF" />
          <circle cx="280" cy="420" r="6" fill="#3478F6" />
          <circle cx="420" cy="480" r="6" fill="#14B8A6" />
          <circle cx="520" cy="320" r="8" fill="#14B8A6" />
          <rect x="96" y="140" width="120" height="72" rx="12" stroke="#635BFF" strokeWidth="1.5" />
          <path d="M126 176 L146 196 L186 156" stroke="#14B8A6" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>

        <header className="relative z-10 flex items-center gap-3 px-gutter-xl lg:px-12 pt-gutter-xl lg:pt-12">
          <div className="w-10 h-10 rounded-md bg-brand-indigo flex items-center justify-center shadow-sm">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M7 8L3 12L7 16" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M17 8L21 12L17 16" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M9.5 12.5L11.5 14.5L15 10" stroke="#4FDBC8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-title-lg tracking-tight text-light-on-primary">VERITAS</span>
            <span className="font-label text-label-sm text-dark-on-surface-muted">Code Understanding &amp; Viva</span>
          </div>
        </header>

        <div className="relative z-10 mx-gutter-xl lg:mx-12 my-gutter-xl max-w-lg flex flex-col gap-gutter-lg">
          <motion.h1
            initial={reducedMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.55, delay: reducedMotion ? 0 : 0.1 }}
            className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-primary text-balance"
          >
            Verify understanding. Reveal real ability.
          </motion.h1>
          <motion.p
            initial={reducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.5, delay: reducedMotion ? 0 : 0.2 }}
            className="font-body text-body-lg text-dark-on-surface-muted text-pretty"
          >
            Move beyond syntax-only autograders. VERITAS pairs Python AST analysis with
            code-grounded AI viva sessions and transparent, rubric-aligned faculty review.
          </motion.p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md pt-gutter-md">
            <div className="bg-dark-surface border border-dark-outline rounded-md p-gutter-md flex flex-col gap-1.5">
              <GitBranch className="w-4 h-4 text-brand-teal" aria-hidden="true" />
              <span className="font-title text-title-md text-dark-on-surface">Python AST</span>
              <span className="font-body text-body-sm text-dark-on-surface-muted">Structural code parsing</span>
            </div>
            <div className="bg-dark-surface border border-dark-outline rounded-md p-gutter-md flex flex-col gap-1.5">
              <MessageSquareCode className="w-4 h-4 text-brand-blue" aria-hidden="true" />
              <span className="font-title text-title-md text-dark-on-surface">AI Viva</span>
              <span className="font-body text-body-sm text-dark-on-surface-muted">Code-grounded questions</span>
            </div>
            <div className="bg-dark-surface border border-dark-outline rounded-md p-gutter-md flex flex-col gap-1.5">
              <ShieldCheck className="w-4 h-4 text-dark-primary" aria-hidden="true" />
              <span className="font-title text-title-md text-dark-on-surface">Evidence First</span>
              <span className="font-body text-body-sm text-dark-on-surface-muted">Faculty-approved grades</span>
            </div>
          </div>
        </div>

        {/* Opaque, full-width footer strip keeps the label readable and clear of
            the decorative mascot illustration at every viewport height. */}
        <footer className="relative z-10 w-full bg-light-on-background border-t border-dark-outline px-gutter-xl lg:px-12 py-gutter-sm flex items-center justify-between gap-gutter-sm text-dark-on-surface-subtle">
          <span className="font-body text-body-sm">Academic Integrity &amp; Practical Assessment Platform</span>
          <span className="font-mono text-mono-sm shrink-0">v2.4</span>
        </footer>
      </aside>

      {/* Right sign-in form */}
      <main className="relative lg:col-span-6 flex items-center justify-center p-gutter-lg sm:p-gutter-xl bg-light-background">
        <button type="button" onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} aria-pressed={theme === "dark"} className="absolute right-4 top-4 z-20 inline-flex h-10 items-center gap-2 rounded border border-light-outline-subtle bg-light-surface px-3 text-light-on-surface-muted shadow-sm transition-colors hover:bg-light-surface-subtle">
          {theme === "dark" ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          <span className="font-label text-label-sm">{theme === "dark" ? "Light mode" : "Dark mode"}</span>
        </button>
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: 20, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: reducedMotion ? 0 : 0.48, delay: reducedMotion ? 0 : 0.12, ease: "easeOut" }}
          className="w-full max-w-md bg-light-surface border border-light-outline-subtle rounded-lg p-gutter-xl shadow-sm flex flex-col gap-gutter-lg"
        >
          <div className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-lg text-light-on-surface">Sign in to your workspace</h2>
            <p className="font-body text-body-md text-light-on-surface-muted">
              Select your role and enter your university credentials.
            </p>
          </div>

          {/* Role switcher */}
          <div role="tablist" aria-label="Account role" className="grid grid-cols-3 gap-1.5 p-1 bg-light-surface-subtle rounded border border-light-outline-subtle">
            <motion.button
              type="button"
              role="tab"
              aria-selected={isStudent}
              onClick={() => setActiveRole("student")}
              whileHover={reducedMotion ? undefined : { y: -1 }}
              whileTap={reducedMotion ? undefined : { scale: 0.97 }}
              className={cn(
                "flex items-center justify-center gap-2 py-2 px-3 rounded font-label text-label-md transition-colors duration-state-change",
                isStudent
                  ? "bg-light-surface text-light-on-surface shadow-sm"
                  : "text-light-on-surface-muted hover:text-light-on-surface"
              )}
            >
              <GraduationCap className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <span>Student</span>
            </motion.button>
            <motion.button
              type="button"
              role="tab"
              aria-selected={isFaculty}
              onClick={() => setActiveRole("faculty")}
              whileHover={reducedMotion ? undefined : { y: -1 }}
              whileTap={reducedMotion ? undefined : { scale: 0.97 }}
              className={cn(
                "flex items-center justify-center gap-2 py-2 px-3 rounded font-label text-label-md transition-colors duration-state-change",
                isFaculty
                  ? "bg-light-surface text-light-on-surface shadow-sm"
                  : "text-light-on-surface-muted hover:text-light-on-surface"
              )}
            >
              <BookOpenCheck className="w-4 h-4" aria-hidden="true" />
              <span>Faculty</span>
            </motion.button>
            <motion.button
              type="button"
              role="tab"
              aria-selected={isAdmin}
              onClick={() => setActiveRole("admin")}
              whileHover={reducedMotion ? undefined : { y: -1 }}
              whileTap={reducedMotion ? undefined : { scale: 0.97 }}
              className={cn(
                "flex items-center justify-center gap-2 py-2 px-3 rounded font-label text-label-md transition-colors duration-state-change",
                isAdmin
                  ? "bg-light-surface text-light-on-surface shadow-sm"
                  : "text-light-on-surface-muted hover:text-light-on-surface"
              )}
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <span>Admin</span>
            </motion.button>
          </div>

          <form className="flex flex-col gap-gutter-md" onSubmit={handleSignIn} noValidate>
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-light-on-surface">Institutional email</span>
              <div className="relative flex items-center">
                <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                  <Mail className="w-4 h-4" />
                </span>
                <input
                  type="email"
                  required
                  placeholder={
                    isStudent
                      ? "ananya.verma@university.edu"
                      : isFaculty
                        ? "elena.vance@cs.university.edu"
                        : "admin@university.edu"
                  }
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-3.5 py-2.5 rounded bg-light-surface border border-light-outline font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-subtle focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border transition-colors duration-state-change"
                />
              </div>
              <span className="font-body text-body-sm text-light-on-surface-subtle">
                {isStudent
                  ? "Students sign in with their enrolled course email."
                  : isFaculty
                    ? "Faculty members access assessment authoring and review queues."
                    : "Administrators manage institution accounts, invitations, analytics, and system status."}
              </span>
            </label>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="password-input" className="font-label text-label-md text-light-on-surface">
                  Password
                </label>
              </div>
              <div className="relative flex items-center">
                <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  id="password-input"
                  type={showPassword ? "text" : "password"}
                  required
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-10 py-2.5 rounded bg-light-surface border border-light-outline font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-subtle focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border transition-colors duration-state-change"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 text-light-on-surface-subtle hover:text-light-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-indigo rounded"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div role="alert" className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="font-body text-body-sm">{error}</span>
              </div>
            )}

            <motion.button
              type="submit"
              disabled={submitting}
              whileHover={reducedMotion || submitting ? undefined : { scale: 1.015, y: -1 }}
              whileTap={reducedMotion || submitting ? undefined : { scale: 0.985 }}
              className="mt-1 w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg shadow-sm transition-colors duration-state-change ease-state-change hover:bg-brand-indigo focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-indigo focus-visible:ring-offset-2 disabled:opacity-60 disabled:pointer-events-none"
            >
              <span>
                {submitting
                  ? "Signing in..."
                  : isStudent
                    ? "Sign in as Student"
                    : isFaculty
                      ? "Sign in as Faculty"
                      : "Sign in as Admin"}
              </span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </motion.button>
          </form>

          <div className="pt-gutter-md border-t border-light-outline-subtle flex items-center justify-between gap-gutter-sm">
            <span className="font-body text-body-sm text-light-on-surface-muted">New to VERITAS?</span>
            <div className="flex items-center gap-gutter-md">
              <Link
                href="/register"
                className="font-label text-label-md text-light-primary hover:underline"
              >
                Create student account
              </Link>
              <Link
                href="/activate"
                className="font-label text-label-md text-light-primary hover:underline"
              >
                Activate university account
              </Link>
            </div>
          </div>
        </motion.div>
      </main>
    </motion.div>
  );
}
