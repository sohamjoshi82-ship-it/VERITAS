"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BadgeCheck,
  Building2,
  KeyRound,
  Lock,
  Mail,
  UserRound,
} from "lucide-react";
import { homePathForRole, useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function ActivateAccountPage() {
  const router = useRouter();
  const { activateAccount } = useAuth();

  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Deep-link support: /activate?token=... prefills the invitation token.
  useEffect(() => {
    const prefill = new URLSearchParams(window.location.search).get("token");
    if (prefill) setToken(prefill);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (token.trim().length < 6) {
      setError("Enter the activation token issued by your administrator.");
      return;
    }
    if (name.trim().length < 2) {
      setError("Please enter your full name.");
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
      const user = await activateAccount({
        activation_token: token.trim(),
        name: name.trim(),
        email: email.trim() || undefined,
        department: department.trim() || undefined,
        password,
      });
      router.replace(homePathForRole(user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Activation failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-light-background p-gutter-lg">
      <div className="w-full max-w-md bg-light-surface border border-light-outline-subtle rounded-lg p-gutter-xl shadow-sm flex flex-col gap-gutter-lg">
        <div className="flex flex-col gap-gutter-xs">
          <span className="inline-flex items-center gap-2 font-label text-label-sm text-light-primary">
            <BadgeCheck className="w-4 h-4" aria-hidden="true" />
            UNIVERSITY ACCOUNT ACTIVATION
          </span>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Activate your account</h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Faculty and administrator accounts are provisioned by invitation. Enter the one-time
            activation token you received to set your credentials.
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
            <span className="font-label text-label-md text-light-on-surface">Activation token</span>
            <div className="relative flex items-center">
              <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                <KeyRound className="w-4 h-4" />
              </span>
              <Input
                required
                className="pl-10 font-mono"
                placeholder="Paste your invitation token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </div>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Full name</span>
            <div className="relative flex items-center">
              <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                <UserRound className="w-4 h-4" />
              </span>
              <Input
                required
                className="pl-10"
                placeholder="Prof. Elena Vance"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">
              Institutional email (if required by your invitation)
            </span>
            <div className="relative flex items-center">
              <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                <Mail className="w-4 h-4" />
              </span>
              <Input
                type="email"
                className="pl-10"
                placeholder="elena.vance@university.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Department (optional)</span>
            <div className="relative flex items-center">
              <span aria-hidden="true" className="absolute left-3.5 text-light-on-surface-subtle pointer-events-none">
                <Building2 className="w-4 h-4" />
              </span>
              <Input
                className="pl-10"
                placeholder="Computer Science"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
              />
            </div>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Create password</span>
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
            <span>{submitting ? "Activating..." : "Activate account"}</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Button>
        </form>

        <div className="pt-gutter-md border-t border-light-outline-subtle flex items-center justify-between gap-gutter-sm">
          <span className="font-body text-body-sm text-light-on-surface-muted">Already activated?</span>
          <Link href="/" className="font-label text-label-md text-light-primary hover:underline">
            Sign in
          </Link>
        </div>
        <div className="flex items-center justify-between gap-gutter-sm">
          <span className="font-body text-body-sm text-light-on-surface-muted">Enrolled student?</span>
          <Link href="/register" className="font-label text-label-md text-light-primary hover:underline">
            Create student account
          </Link>
        </div>
      </div>
    </div>
  );
}
