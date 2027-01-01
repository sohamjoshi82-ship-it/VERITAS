"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import {
  AssessmentForm,
  type AssessmentFormPayload,
} from "@/components/assessment-form";

export default function NewAssessmentPage() {
  const router = useRouter();

  const handleCreate = async (payload: AssessmentFormPayload) => {
    await api.createAssessment({ ...payload, status: "published" });
    router.push("/faculty/assessments");
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="font-headline text-headline-lg text-light-on-surface">
          Create Assessment
        </h1>
        <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
          Configure programming, SQL, theory or mixed assessments with per-question
          submission types, permitted languages, tests and SQL databases.
        </p>
      </div>

      <AssessmentForm
        submitLabel="Save & Publish Assessment"
        onSubmit={handleCreate}
      />
    </div>
  );
}
