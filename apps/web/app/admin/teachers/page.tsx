"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function AdminTeachersRedirect() {
  const router = useRouter();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    router.replace(params.get("tab") === "invitations" ? "/admin/invitations" : "/admin/faculty");
  }, [router]);
  return (
    <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted">
      Redirecting…
    </div>
  );
}
