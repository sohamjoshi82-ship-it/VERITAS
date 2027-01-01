"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, GraduationCap, Lock, Mail, UserRound } from "lucide-react";
import { homePathForRole, useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function RegisterPage() {
  const router = useRouter();
  const { register } = useAuth();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [studentNumber, setStudentNumber] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }
    if (!email.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const user = await register({
        name: name.trim(),
        email: email.trim(),
        password,
        student_number: studentNumber.trim() || undefined,
      });
      router.replace(homePathForRole(user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-light-background p-gutter-lg">
      <div className="w-full max-w-md bg-light-surface border border-light-outline-subtle rounded-lg p-gutter-xl shadow-sm flex flex-col gap-gutter-lg">
        <div className="flex flex-col gap-gutter-xs">
          <span className="inline-flex items-center gap-2 font-label text-label-sm text-light-primary">
            <GraduationCap className="w-4 h-4" aria-hidden="true" />
            STUDENT REGISTRATION
          </span>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Create your student account</h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Register with your institutional email to submit assessments and complete AI viva
            verification.
          </p>
        </div>

        {error && (
          <div role="alert" className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-body text-body-sm">{error}</span>
          </div>
        )}

        <form className="flex flex-col gap-gutter-md" onSubmit={handleSubmit} noValidate>
          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Full name</span>
            <div className="relative flex items-center">
              <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                <UserRound className="w-4 h-4" />
              </span>
              <Input
                required
                className="pl-10"
                placeholder="Ananya Verma"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Institutional email</span>
            <div className="relative flex items-center">
              <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                <Mail className="w-4 h-4" />
              </span>
              <Input
                required
                type="email"
                className="pl-10"
                placeholder="ananya.verma@university.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Student number (optional)</span>
            <Input
              placeholder="e.g., S-2026-0142"
              value={studentNumber}
              onChange={(e) => setStudentNumber(e.target.value)}
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Password</span>
            <div className="relative flex items-center">
              <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                <Lock className="w-4 h-4" />
              </span>
              <Input
                required
                type="password"
                className="pl-10"
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Confirm password</span>
            <div className="relative flex items-center">
              <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                <Lock className="w-4 h-4" />
              </span>
              <Input
                required
                type="password"
                className="pl-10"
                placeholder="Re-enter your password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
          </label>

          <Button type="submit" size="lg" disabled={submitting} className="mt-1 w-full">
            <span>{submitting ? "Creating account..." : "Create account"}</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Button>
        </form>

        <div className="pt-gutter-md border-t border-light-outline-subtle flex items-center justify-between gap-gutter-sm">
          <span className="font-body text-body-sm text-light-on-surface-muted">Already enrolled?</span>
          <Link href="/" className="font-label text-label-md text-light-primary hover:underline">
            Sign in
          </Link>
        </div>
        <div className="flex items-center justify-between gap-gutter-sm">
          <span className="font-body text-body-sm text-light-on-surface-muted">Faculty or staff?</span>
          <Link href="/activate" className="font-label text-label-md text-light-primary hover:underline">
            Activate university account
          </Link>
        </div>
      </div>
    </div>
  );
}
