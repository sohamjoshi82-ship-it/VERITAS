"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  FileCode2,
  Sparkles,
  Upload,
} from "lucide-react";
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

const SAMPLE_FILES = [
  {
    name: "binary_search_range.py",
    label: "Binary Search Range",
    explanation:
      "I implemented two modified binary searches to locate the first and last occurrences of the target in O(log n) time and subtract their indices to count occurrences, guarding empty arrays first.",
    code: `def find_first(arr, target):
    left, right = 0, len(arr) - 1
    result = -1
    while left <= right:
        mid = (left + right) // 2
        if arr[mid] == target:
            result = mid
            right = mid - 1
        elif arr[mid] < target:
            left = mid + 1
        else:
            right = mid - 1
    return result


def find_last(arr, target):
    left, right = 0, len(arr) - 1
    result = -1
    while left <= right:
        mid = (left + right) // 2
        if arr[mid] == target:
            result = mid
            left = mid + 1
        elif arr[mid] < target:
            left = mid + 1
        else:
            right = mid - 1
    return result


def count_occurrences(arr, target):
    if not arr:
        return 0
    first = find_first(arr, target)
    if first == -1:
        return 0
    return find_last(arr, target) - first + 1
`,
  },
  {
    name: "merge_sort_stats.py",
    label: "Recursive Merge Sort",
    explanation:
      "Divide-and-conquer merge sort splits the input recursively at the midpoint until base case length <= 1, then merges sorted halves linearly using two pointers.",
    code: `def merge_sort(items):
    if len(items) <= 1:
        return list(items)
    mid = len(items) // 2
    left = merge_sort(items[:mid])
    right = merge_sort(items[mid:])
    return merge(left, right)


def merge(left, right):
    out = []
    i = j = 0
    while i < len(left) and j < len(right):
        if left[i] <= right[j]:
            out.append(left[i])
            i += 1
        else:
            out.append(right[j])
            j += 1
    out.extend(left[i:])
    out.extend(right[j:])
    return out
`,
  },
];

function SubmitFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const reducedMotion = useReducedMotion();

  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [assessmentId, setAssessmentId] = useState(
    searchParams.get("assessmentId") || ""
  );
  const [explanation, setExplanation] = useState("");
  const [cloudAiConsent, setCloudAiConsent] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [previewText, setPreviewText] = useState<string>("");
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proctoringCount, setProctoringCount] = useState(0);

  const pickerSuppressRef = useRef(false);
  const suppressTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const beginPickerSuppression = React.useCallback(() => {
    pickerSuppressRef.current = true;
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

  const acceptFile = async (selected: File | null | undefined) => {
    setError(null);
    if (!selected) {
      setFile(null);
      setPreviewText("");
      return;
    }
    if (!selected.name.toLowerCase().endsWith(".py")) {
      setError("Only Python (.py) files are allowed.");
      return;
    }
    if (selected.size === 0) {
      setError("Selected file is empty.");
      return;
    }
    if (selected.size > MAX_SIZE_BYTES) {
      setError("File exceeds maximum allowed size of 100 KB.");
      return;
    }
    setFile(selected);
    const text = await selected.text().catch(() => "");
    setPreviewText(text);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    endPickerSuppression();
    await acceptFile(e.target.files?.[0]);
  };

  const handleLoadSample = (sample: (typeof SAMPLE_FILES)[number]) => {
    const blob = new Blob([sample.code], { type: "text/x-python" });
    const sampleFile = new File([blob], sample.name, { type: "text/x-python" });
    setFile(sampleFile);
    setPreviewText(sample.code);
    setExplanation(sample.explanation);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!assessmentId) {
      setError("Please select an assessment.");
      return;
    }
    if (!file) {
      setError("Please upload or load a Python (.py) file.");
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
  const previewLineCount = previewText ? previewText.split("\n").length : 0;

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.28, ease: "easeOut" }}
      className="mx-auto max-w-3xl space-y-6"
    >
      <ProctoringGuard
        active
        context="Submission"
        onViolation={setProctoringCount}
        suppressRef={pickerSuppressRef}
      />

      <div>
        <h1 className="font-headline text-headline-lg text-light-on-surface text-balance">
          Submit Python Assignment
        </h1>
        <p className="mt-1 font-body text-body-md text-light-on-surface-muted">
          Upload a <span className="font-mono text-light-on-surface">.py</span> file or load a starter sample to explore 3D AST visualization and live Gemini viva verification.
        </p>
        <div className="mt-2">
          <ProctoringNotice context="submission" violationCount={proctoringCount} />
        </div>
      </div>

      {/* Concise workflow overview strip */}
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-light-outline-subtle bg-light-surface p-3 text-body-sm sm:grid-cols-4">
        {[
          ["1. Upload", "Python .py source"],
          ["2. 3D AST", "Interactive syntax graph"],
          ["3. Gemini Viva", "5 adaptive questions"],
          ["4. Evidence", "Faculty review dossier"],
        ].map(([title, sub], idx) => (
          <div
            key={title}
            className={`rounded px-2.5 py-1.5 ${idx === 0 ? "bg-primary-tint text-light-primary" : "text-light-on-surface-muted"}`}
          >
            <div className="font-label text-label-sm">{title}</div>
            <div className="text-[11px] opacity-80">{sub}</div>
          </div>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-light-error-container bg-light-error-container/50 p-3.5 font-body text-body-sm text-light-on-error-container"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Submission Details</CardTitle>
            <CardDescription>Choose an assessment, attach code, and explain your design approach</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface">
                Assessment
              </label>
              <select
                value={assessmentId}
                onChange={(e) => setAssessmentId(e.target.value)}
                className="flex h-10 w-full rounded border border-light-outline bg-light-surface px-3.5 py-2 font-body text-body-md text-light-on-surface transition-colors focus:border-brand-indigo focus:outline-none focus:ring-2 focus:ring-primary-border"
              >
                {assessments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
              {selectedAssessment && (
                <p className="mt-1 font-body text-body-sm text-light-on-surface-muted">
                  {selectedAssessment.description}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface">
                Submitting As
              </label>
              <div className="flex h-10 w-full items-center justify-between rounded border border-light-outline-subtle bg-light-surface-subtle px-3.5 font-body text-body-md text-light-on-surface-muted">
                <span>{user?.name ?? "Student"}</span>
                <span className="font-mono text-mono-sm text-light-on-surface-subtle">
                  {user?.student_number || user?.email}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-label text-label-md text-light-on-surface">
                  Python File (.py, max 100 KB)
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-body text-[11px] text-light-on-surface-subtle">Try sample:</span>
                  {SAMPLE_FILES.map((s) => (
                    <button
                      key={s.name}
                      type="button"
                      onClick={() => handleLoadSample(s)}
                      className="rounded border border-light-outline-subtle bg-light-surface-subtle px-2 py-0.5 font-label text-[11px] text-light-primary transition-colors hover:border-brand-indigo"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <label
                onPointerDown={beginPickerSuppression}
                onMouseDown={beginPickerSuppression}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={async (e) => {
                  e.preventDefault();
                  setDragging(false);
                  await acceptFile(e.dataTransfer.files?.[0]);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") beginPickerSuppression();
                }}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed p-6 transition-colors ${
                  dragging
                    ? "border-brand-indigo bg-primary-tint/50"
                    : "border-light-outline bg-light-surface-subtle hover:border-brand-indigo"
                }`}
              >
                <Upload className="mb-2 h-6 w-6 text-light-primary" aria-hidden="true" />
                <span className="font-body text-body-md font-medium text-light-on-surface">
                  {file ? file.name : "Drag & drop or click to select a .py file"}
                </span>
                <span className="mt-1 font-mono text-mono-sm text-light-on-surface-subtle">
                  {file
                    ? `${(file.size / 1024).toFixed(1)} KB · ${previewLineCount} lines`
                    : "UTF-8 Python source code"}
                </span>
                <input
                  type="file"
                  accept=".py"
                  onChange={handleFileChange}
                  onClick={beginPickerSuppression}
                  className="hidden"
                />
              </label>

              {previewText && (
                <div className="overflow-hidden rounded-md border border-light-outline-subtle bg-light-surface-subtle">
                  <div className="flex items-center justify-between border-b border-light-outline-subtle px-3 py-1.5 font-mono text-[11px] text-light-on-surface-subtle">
                    <span className="inline-flex items-center gap-1.5">
                      <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Preview ({file?.name})
                    </span>
                    <span className="tabular-nums">{previewLineCount} lines</span>
                  </div>
                  <pre className="max-h-40 overflow-auto p-3 font-mono text-mono-sm leading-relaxed text-light-on-surface">
                    {previewText.split("\n").slice(0, 12).join("\n")}
                    {previewLineCount > 12 ? "\n…" : ""}
                  </pre>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface">
                Written Explanation
              </label>
              <Textarea
                required
                minLength={10}
                value={explanation}
                onChange={(e) => setExplanation(e.target.value)}
                placeholder="Explain how your code works, key invariants, time complexity, and design trade-offs..."
                className="min-h-[100px]"
              />
            </div>

            <label className="flex items-start gap-3 rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3.5 font-body text-body-sm text-light-on-surface-muted">
              <input
                type="checkbox"
                checked={cloudAiConsent}
                onChange={(e) => setCloudAiConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-brand-indigo"
              />
              <span>
                <span className="inline-flex items-center gap-1 font-medium text-light-on-surface">
                  <Sparkles className="h-3.5 w-3.5 text-light-primary" aria-hidden="true" />
                  Live Gemini AI analysis &amp; viva
                </span>{" "}
                — Allow VERITAS to process your code, explanation, and viva answers server-side for personalized oral questioning.
              </span>
            </label>
          </CardContent>
        </Card>

        {file && (
          <Card className="border-light-tertiary-container">
            <CardContent className="flex items-center justify-between p-4 font-body text-body-sm text-light-on-surface-muted">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-light-tertiary" aria-hidden="true" />
                Ready to submit <strong className="font-mono text-light-on-surface">{file.name}</strong>
              </span>
              <span className="flex items-center gap-1.5 text-light-on-surface-subtle">
                <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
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
            {submitting ? "Submitting..." : "Submit & Open 3D AST"}
          </Button>
        </div>
      </form>
    </motion.div>
  );
}

export default function SubmitPage() {
  return (
    <Suspense
      fallback={
        <div className="font-body text-body-sm text-light-on-surface-muted">
          Loading submission form...
        </div>
      }
    >
      <SubmitFormContent />
    </Suspense>
  );
}
