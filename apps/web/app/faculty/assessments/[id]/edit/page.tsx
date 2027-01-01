"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment } from "@/lib/types";
import {
  AssessmentForm,
  type AssessmentFormPayload,
} from "@/components/assessment-form";
import { Button } from "@/components/ui/button";

export default function EditAssessmentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const assessmentId = params.id;

  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        setAssessment(await api.getAssessment(assessmentId));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load assessment");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [assessmentId]);

  const handleSave = async (payload: AssessmentFormPayload) => {
    await api.updateAssessment(assessmentId, payload);
    router.push("/faculty/assessments");
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 font-body text-body-md text-light-on-surface-muted">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading assessment…
      </div>
    );
  }

  if (error || !assessment) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error ?? "Assessment not found."}</span>
        </div>
        <Link href="/faculty/assessments">
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to assessments
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-col gap-1">
        <Link
          href="/faculty/assessments"
          className="inline-flex items-center gap-1.5 font-label text-label-md text-light-primary hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Assessments
        </Link>
        <h1 className="font-headline text-headline-lg text-light-on-surface">
          Edit Assessment
        </h1>
        <p className="font-body text-body-md text-light-on-surface-subtle">
          Update the assessment type, permitted languages, questions, tests and rubric.
        </p>
      </div>

      <AssessmentForm
        initial={assessment}
        submitLabel="Save Changes"
        onSubmit={handleSave}
      />
    </div>
  );
}
