"use client";

import React, { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BookOpenCheck,
  Box,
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
import LandingHeroScene from "@/components/landing-hero-scene";
import { cn } from "@/lib/utils";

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

  const fillDemoCredentials = (role: "student" | "faculty" | "admin") => {
    setActiveRole(role);
    setError(null);
    if (role === "student") {
      setEmail("alex.chen@university.edu");
      setPassword("Student@12345");
    } else if (role === "faculty") {
      setEmail("faculty@university.edu");
      setPassword("Faculty@12345");
    } else {
      setEmail("admin@university.edu");
      setPassword("Admin@12345");
    }
  };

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
      {/* Left brand & live 3D verification engine showcase */}
      <aside className="relative flex flex-col justify-between overflow-hidden bg-[#0F121E] text-dark-on-background lg:col-span-6">
        <LandingHeroScene />
        {/* Soft left-to-right readability scrim (no backdrop-filter over WebGL) */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(108deg, rgba(15,18,30,0.92) 0%, rgba(15,18,30,0.68) 48%, rgba(15,18,30,0.28) 100%)",
          }}
          aria-hidden="true"
        />

        <header className="relative z-10 flex items-center justify-between gap-4 px-gutter-xl pt-gutter-xl lg:px-12 lg:pt-12">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-brand-indigo shadow-sm">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M7 8L3 12L7 16" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M17 8L21 12L17 16" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M9.5 12.5L11.5 14.5L15 10" stroke="#4FDBC8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <div className="flex flex-col">
              <span className="font-headline text-title-lg tracking-tight text-light-on-primary">VERITAS</span>
              <span className="font-label text-label-sm text-[#A9B4D0]">Code Understanding &amp; Viva</span>
            </div>
          </div>

          <Link
            href="/explore"
            className="inline-flex h-9 items-center gap-2 whitespace-nowrap rounded border border-[#343C5B] bg-[#161A2B]/90 px-3 font-label text-label-sm text-[#E9EEF9] shadow-sm transition-colors hover:border-[#635BFF] hover:bg-[#1E233A]"
          >
            <Box className="h-3.5 w-3.5 text-[#4FDBC8]" aria-hidden="true" />
            <span>Explore 3D Pipeline</span>
          </Link>
        </header>

        <div className="relative z-10 mx-gutter-xl my-gutter-xl flex max-w-lg flex-col gap-gutter-lg lg:mx-12">
          <motion.h1
            initial={reducedMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.55, delay: reducedMotion ? 0 : 0.08 }}
            className="font-display text-display-lg-mobile text-light-on-primary text-balance lg:text-display-lg"
          >
            Verify understanding. Reveal real ability.
          </motion.h1>
          <motion.p
            initial={reducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.5, delay: reducedMotion ? 0 : 0.16 }}
            className="font-body text-body-lg text-[#C2CCE5] text-pretty"
          >
            Move beyond syntax-only autograders. VERITAS pairs Python AST analysis with
            code-grounded AI viva sessions and transparent, rubric-aligned faculty review.
          </motion.p>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/explore"
              className="inline-flex items-center gap-2 rounded bg-[#635BFF] px-4 py-2.5 font-label text-label-md text-white shadow-sm transition-colors hover:bg-[#524AE8]"
            >
              <Box className="h-4 w-4" aria-hidden="true" />
              <span>Launch Interactive 3D View</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-gutter-md pt-gutter-sm sm:grid-cols-3">
            <div className="flex flex-col gap-1.5 rounded-md border border-[#2C334D] bg-[#141827]/90 p-gutter-md">
              <GitBranch className="h-4 w-4 text-brand-teal" aria-hidden="true" />
              <span className="font-title text-title-md text-[#F1F5FF]">Python AST</span>
              <span className="font-body text-body-sm text-[#A5B0CC]">Structural code parsing</span>
            </div>
            <div className="flex flex-col gap-1.5 rounded-md border border-[#2C334D] bg-[#141827]/90 p-gutter-md">
              <MessageSquareCode className="h-4 w-4 text-brand-blue" aria-hidden="true" />
              <span className="font-title text-title-md text-[#F1F5FF]">AI Viva</span>
              <span className="font-body text-body-sm text-[#A5B0CC]">Code-grounded questions</span>
            </div>
            <div className="flex flex-col gap-1.5 rounded-md border border-[#2C334D] bg-[#141827]/90 p-gutter-md">
              <ShieldCheck className="h-4 w-4 text-[#938CFF]" aria-hidden="true" />
              <span className="font-title text-title-md text-[#F1F5FF]">Evidence First</span>
              <span className="font-body text-body-sm text-[#A5B0CC]">Faculty-approved grades</span>
            </div>
          </div>
        </div>

        <footer className="relative z-10 flex w-full items-center justify-between gap-gutter-sm border-t border-[#252B42] bg-[#0F121E]/95 px-gutter-xl py-gutter-sm text-[#8F9AB8] lg:px-12">
          <span className="font-body text-body-sm">Academic Integrity &amp; Practical Assessment Platform</span>
          <span className="font-mono text-mono-sm shrink-0">Northgate University</span>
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

          <div className="flex items-center justify-between gap-2 text-body-sm">
            <span className="text-light-on-surface-subtle">Quick demo access:</span>
            <button
              type="button"
              onClick={() => fillDemoCredentials(activeRole)}
              className="font-label text-label-sm text-light-primary hover:underline"
            >
              Fill {activeRole} credentials
            </button>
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
