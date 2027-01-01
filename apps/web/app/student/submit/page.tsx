"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, FileCode2, Upload } from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment } from "@/lib/types";
import { useAuth } from "@/components/auth-context";
import { ProctoringGuard, ProctoringNotice } from "@/components/proctoring-guard";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";

const MAX_SIZE_BYTES = 100 * 1024;

function SubmitFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [assessmentId, setAssessmentId] = useState(
    searchParams.get("assessmentId") || ""
  );
  const [explanation, setExplanation] = useState("");
  const [cloudAiConsent, setCloudAiConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Focus/tab-switch violations seen while this form was open. There is no
  // submission id yet, so the count is forwarded when the submission is created.
  const [proctoringCount, setProctoringCount] = useState(0);
  // Opening the OS file picker legitimately blurs the window; suppress the
  // proctoring signal while it is open so choosing a file is not flagged.
  // Set on the earliest interaction (pointer/key down) because the browser can
  // blur the window before the input's `click` handler runs.
  const pickerSuppressRef = useRef(false);
  const suppressTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const beginPickerSuppression = React.useCallback(() => {
    pickerSuppressRef.current = true;
    // Safety net: if focus never returns (e.g. the dialog is dismissed in a way
    // that fires no event), drop the suppression so real violations still count.
    if (suppressTimeoutRef.current) clearTimeout(suppressTimeoutRef.current);
    suppressTimeoutRef.current = setTimeout(() => {
      pickerSuppressRef.current = false;
      suppressTimeoutRef.current = null;
    }, 120_000);
  }, []);

  const endPickerSuppression = React.useCallback(() => {
    pickerSuppressRef.current = false;
    if (suppressTimeoutRef.current) {
      clearTimeout(suppressTimeoutRef.current);
      suppressTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    // Once the picker closes the window regains focus — clear the suppression.
    window.addEventListener("focus", endPickerSuppression);
    return () => {
      window.removeEventListener("focus", endPickerSuppression);
      if (suppressTimeoutRef.current) clearTimeout(suppressTimeoutRef.current);
    };
  }, [endPickerSuppression]);

  useEffect(() => {
    api
      .listAssessments()
      .then((list) => {
        setAssessments(list);
        if (!assessmentId && list.length > 0) {
          setAssessmentId(list[0].id);
        }
      })
      .catch((err) => setError(err.message));
  }, [assessmentId]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    endPickerSuppression();
    setError(null);
    const selected = e.target.files?.[0];
    if (!selected) {
      setFile(null);
      return;
    }
    if (!selected.name.toLowerCase().endsWith(".py")) {
      setError("Only Python (.py) files are allowed.");
      setFile(null);
      return;
    }
    if (selected.size === 0) {
      setError("Selected file is empty.");
      setFile(null);
      return;
    }
    if (selected.size > MAX_SIZE_BYTES) {
      setError("File exceeds maximum allowed size of 100 KB.");
      setFile(null);
      return;
    }
    setFile(selected);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!assessmentId) {
      setError("Please select an assessment.");
      return;
    }
    if (!file) {
      setError("Please upload a Python (.py) file.");
      return;
    }
    if (explanation.trim().length < 10) {
      setError("Please provide a written explanation of at least 10 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("assessment_id", assessmentId);
      formData.append("explanation", explanation.trim());
      formData.append("file", file);
      formData.append("proctoring_violation_count", String(proctoringCount));
      formData.append("cloud_ai_consent", String(cloudAiConsent));

      const created = await api.createSubmission(formData);
      router.push(`/submissions/${created.id}/analysis`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedAssessment = assessments.find((a) => a.id === assessmentId);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Tab-switch proctoring only: fullscreen is not enforced here because the
          OS file picker takes the window out of fullscreen during upload. */}
      <ProctoringGuard
        active
        context="Submission"
        onViolation={setProctoringCount}
        suppressRef={pickerSuppressRef}
      />
      <div>
        <h1 className="font-headline text-headline-lg text-light-on-surface">
          Submit Python Assignment
        </h1>
        <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
          Upload one <span className="font-mono text-light-on-surface">.py</span> file and
          explain your implementation approach.
        </p>
        <div className="mt-2">
          <ProctoringNotice context="submission" violationCount={proctoringCount} />
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Submission Details</CardTitle>
            <CardDescription>Select an assessment and identify yourself</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Assessment
              </label>
              <select
                value={assessmentId}
                onChange={(e) => setAssessmentId(e.target.value)}
                className="flex h-10 w-full rounded border border-light-outline bg-light-surface px-3.5 py-2.5 font-body text-body-md text-light-on-surface transition-colors duration-state-change focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border"
              >
                {assessments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
              {selectedAssessment && (
                <p className="font-body text-body-sm text-light-on-surface-subtle mt-1">
                  {selectedAssessment.description}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Submitting As
              </label>
              <div className="flex h-10 w-full items-center justify-between rounded border border-light-outline bg-light-surface-subtle px-3.5 font-body text-body-md text-light-on-surface-muted">
                <span>{user?.name ?? "Student"}</span>
                <span className="text-body-sm text-light-on-surface-subtle">
                  {user?.student_number || user?.email}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Python File (.py, max 100 KB)
              </label>
              <label
                onPointerDown={beginPickerSuppression}
                onMouseDown={beginPickerSuppression}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") beginPickerSuppression();
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-light-outline bg-light-surface-subtle p-6 transition-colors hover:border-brand-indigo"
              >
                <Upload className="mb-2 h-6 w-6 text-light-primary" />
                <span className="font-body text-body-md text-light-on-surface">
                  {file ? file.name : "Click to select a .py file"}
                </span>
                <span className="mt-1 font-body text-body-sm text-light-on-surface-subtle">
                  {file
                    ? `${(file.size / 1024).toFixed(1)} KB`
                    : "UTF-8 Python source code only"}
                </span>
                <input
                  type="file"
                  accept=".py"
                  onChange={handleFileChange}
                  onClick={beginPickerSuppression}
                  className="hidden"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Written Explanation
              </label>
              <Textarea
                required
                minLength={10}
                value={explanation}
                onChange={(e) => setExplanation(e.target.value)}
                placeholder="Explain how your code works, key design choices, and any AI assistance used..."
              />
            </div>

            <label className="flex items-start gap-3 rounded border border-light-outline bg-light-surface-subtle p-3 font-body text-body-sm text-light-on-surface-muted">
              <input
                type="checkbox"
                checked={cloudAiConsent}
                onChange={(e) => setCloudAiConsent(e.target.checked)}
                className="mt-1 h-4 w-4 accent-brand-indigo"
              />
              <span>
                I consent to sending my submitted code, explanation, and viva answers to
                configured hosted AI providers for enhanced question generation and evidence
                summaries, if my institution allows it. This is optional; deterministic and
                local processing can still be used without consent.
              </span>
            </label>
          </CardContent>
        </Card>

        {file && (
          <Card className="border-light-tertiary-container">
            <CardContent className="flex items-center justify-between p-4 font-body text-body-sm text-light-on-surface-muted">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-light-tertiary" />
                Ready to submit <strong className="font-mono">{file.name}</strong>
              </span>
              <span className="flex items-center gap-1 text-light-on-surface-subtle">
                <FileCode2 className="h-3.5 w-3.5" />
                {selectedAssessment?.title}
              </span>
            </CardContent>
          </Card>
        )}

        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => router.push("/student")}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? "Submitting..." : "Submit Assignment"}
          </Button>
        </div>
      </form>
    </div>
  );
}

export default function SubmitPage() {
  return (
    <Suspense
      fallback={
        <div className="font-body text-body-sm text-light-on-surface-subtle">
          Loading submission form...
        </div>
      }
    >
      <SubmitFormContent />
    </Suspense>
  );
}
