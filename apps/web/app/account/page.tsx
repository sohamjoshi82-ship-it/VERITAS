"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BadgeCheck,
  Building2,
  CalendarDays,
  CheckCircle2,
  GraduationCap,
  KeyRound,
  LogOut,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { api } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";

const RoleAvatar = dynamic(() => import("@/components/role-avatar"), {
  ssr: false,
  loading: () => (
    <div
      className="h-32 w-36 animate-pulse rounded-lg bg-light-surface-subtle"
      aria-label="Loading profile avatar"
    />
  ),
});

function formatDate(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function MetaRow({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded border border-light-outline-subtle bg-light-surface-subtle/60 px-3 py-2">
      <Icon className="h-4 w-4 shrink-0 text-light-on-surface-subtle" />
      <div className="flex flex-col min-w-0">
        <span className="font-label text-label-sm text-light-on-surface-subtle">{label}</span>
        <span className="font-body text-body-sm text-light-on-surface truncate">{value}</span>
      </div>
    </div>
  );
}

function StatusBanner({ tone, message }: { tone: "error" | "success"; message: string }) {
  const cls =
    tone === "error"
      ? "bg-light-error-container text-light-on-error-container"
      : "bg-success-tint text-light-tertiary";
  return (
    <div role="alert" className={`flex items-center gap-2 rounded px-3 py-2 font-body text-body-sm ${cls}`}>
      {tone === "error" ? (
        <AlertCircle className="h-4 w-4 shrink-0" />
      ) : (
        <CheckCircle2 className="h-4 w-4 shrink-0" />
      )}
      <span>{message}</span>
    </div>
  );
}

function AdminInvitations() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-light-primary" />
          Teacher invitations
        </CardTitle>
        <CardDescription>
          Manage one-time teacher invitations, expiration status, and revocations from the
          dedicated Teachers &amp; Invitations console.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Link href="/admin/invitations">
          <Button variant="outline">
            Open Faculty Invitations
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}

export default function AccountPage() {
  const router = useRouter();
  const { user, setUser, logout } = useAuth();
  const toast = useToast();

  const [name, setName] = useState(user?.name ?? "");
  const [studentNumber, setStudentNumber] = useState(user?.student_number ?? "");
  const [department, setDepartment] = useState(user?.department ?? "");
  const [profileMsg, setProfileMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwMsg, setPwMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [savingPw, setSavingPw] = useState(false);

  useEffect(() => {
    setName(user?.name ?? "");
    setStudentNumber(user?.student_number ?? "");
    setDepartment(user?.department ?? "");
  }, [user]);

  if (!user) return null;

  const isStudent = user.role === "student";

  const handleProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    if (name.trim().length < 2) {
      setProfileMsg({ tone: "error", text: "Please enter your full name." });
      return;
    }
    setSavingProfile(true);
    try {
      const updated = await api.auth.updateProfile({
        name: name.trim(),
        student_number: isStudent ? studentNumber.trim() : undefined,
        department: isStudent ? undefined : department.trim(),
      });
      setUser(updated);
      setProfileMsg({ tone: "success", text: "Profile updated successfully." });
      toast.success("Profile updated", "Your directory details have been saved.");
    } catch (err) {
      const text = err instanceof Error ? err.message : "Update failed.";
      setProfileMsg({ tone: "error", text });
      toast.error("Couldn't update profile", text);
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPassword.length < 8) {
      setPwMsg({ tone: "error", text: "New password must be at least 8 characters." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwMsg({ tone: "error", text: "New passwords do not match." });
      return;
    }
    setSavingPw(true);
    try {
      await api.auth.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwMsg({ tone: "success", text: "Password updated successfully." });
      toast.success("Password updated", "Use your new password the next time you sign in.");
    } catch (err) {
      const text = err instanceof Error ? err.message : "Password change failed.";
      setPwMsg({ tone: "error", text });
      toast.error("Couldn't change password", text);
    } finally {
      setSavingPw(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    router.replace("/");
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-light-on-surface">Account</h1>
        <p className="font-body text-body-md text-light-on-surface-subtle">
          Manage your profile, credentials, and account status.
        </p>
      </div>

      {/* Profile hero — identity at a glance */}
      <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col sm:flex-row items-center sm:items-start gap-gutter-lg">
        <RoleAvatar
          role={user.role === "student" ? "student" : "faculty"}
          name={user.name}
          message={
            isStudent
              ? "Keep up the momentum — your portfolio is growing."
              : "Thanks for keeping the review queue moving."
          }
        />
        <div className="flex flex-col gap-gutter-sm flex-1 min-w-0 text-center sm:text-left">
          <div className="flex flex-col gap-1.5">
            <h2 className="font-headline text-headline-md text-light-on-surface truncate">
              {user.name}
            </h2>
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <Badge variant="violet">
                <BadgeCheck className="h-3.5 w-3.5" />
                {user.role}
              </Badge>
              <Badge variant={user.status === "active" ? "success" : "neutral"}>{user.status}</Badge>
              {user.university_name && <Badge variant="blue">{user.university_name}</Badge>}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <MetaRow icon={Mail} label="Email" value={user.email} />
            <MetaRow icon={CalendarDays} label="Member since" value={formatDate(user.created_at)} />
            {user.student_number ? (
              <MetaRow icon={GraduationCap} label="Student number" value={user.student_number} />
            ) : null}
            {user.department ? (
              <MetaRow icon={Building2} label="Department" value={user.department} />
            ) : null}
          </div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserRound className="h-4 w-4 text-light-primary" />
            Profile
          </CardTitle>
          <CardDescription>Your identity as stored in the VERITAS directory</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="violet">
              <BadgeCheck className="h-3.5 w-3.5" />
              {user.role}
            </Badge>
            <Badge variant={user.status === "active" ? "success" : "neutral"}>{user.status}</Badge>
            {user.university_name && <Badge variant="blue">{user.university_name}</Badge>}
          </div>

          {profileMsg && <StatusBanner tone={profileMsg.tone} message={profileMsg.text} />}

          <form onSubmit={handleProfile} className="space-y-4">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">Full name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
            </div>
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">Email</label>
              <Input value={user.email} readOnly disabled className="opacity-70" />
            </div>
            {isStudent ? (
              <div className="space-y-1.5">
                <label className="font-label text-label-md text-light-on-surface-muted">Student number</label>
                <Input
                  value={studentNumber}
                  onChange={(e) => setStudentNumber(e.target.value)}
                  placeholder="e.g., S-2026-0142"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="font-label text-label-md text-light-on-surface-muted">Department</label>
                <Input
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g., Computer Science"
                />
              </div>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={savingProfile}>
                {savingProfile ? "Saving..." : "Save profile"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-light-primary" />
            Change password
          </CardTitle>
          <CardDescription>Use at least 8 characters</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pwMsg && <StatusBanner tone={pwMsg.tone} message={pwMsg.text} />}
          <form onSubmit={handlePassword} className="space-y-4">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">Current password</label>
              <Input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="font-label text-label-md text-light-on-surface-muted">New password</label>
                <Input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
              <div className="space-y-1.5">
                <label className="font-label text-label-md text-light-on-surface-muted">Confirm new password</label>
                <Input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="submit" disabled={savingPw}>
                {savingPw ? "Updating..." : "Update password"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {user.role === "admin" && <AdminInvitations />}

      <Card>
        <CardHeader>
          <CardTitle>Session</CardTitle>
          <CardDescription>Sign out of this device</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={handleSignOut}>
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
