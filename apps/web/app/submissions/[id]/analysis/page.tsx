"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  Cpu,
  Play,
  Sparkles,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { Submission } from "@/lib/types";
import Ast3DGraph, { type AstGraphNodeInfo } from "@/components/ast-3d-graph";
import { SubmissionNav } from "@/components/submission-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function CodeAnalysisPage() {
  const params = useParams<{ id: string }>();
  const submissionId = params.id;
  const reducedMotion = useReducedMotion();

  const [submission, setSubmission] = useState<Submission | null>(null);
  const [llmSource, setLlmSource] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<AstGraphNodeInfo | null>(null);
  const [highlightRange, setHighlightRange] = useState<[number, number] | null>(null);
  const [copied, setCopied] = useState(false);

  const lineRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const sub = await api.getSubmission(submissionId);
      setSubmission(sub);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load submission");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [submissionId]);

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setError(null);
    try {
      const res = await api.analyzeSubmission(submissionId);
      setLlmSource(res.llm_source);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.code === "GEMINI_KEY_MISSING") {
        setError(
          "Static Python AST parsing completed and your 3D graph is ready. Add GEMINI_API_KEY in Settings > Secrets to enable live Gemini concept analysis."
        );
        await load();
      } else {
        setError(err instanceof Error ? err.message : "Analysis failed");
      }
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSelectRange = (start: number, end: number, node?: AstGraphNodeInfo | null) => {
    setSelectedNode(node ?? null);
    setHighlightRange([start, end]);
    const el = lineRefs.current[start];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const handleCopyCode = async () => {
    if (!submission?.source_code) return;
    try {
      await navigator.clipboard.writeText(submission.source_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard restrictions
    }
  };

  if (loading && !submission) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded bg-light-surface-subtle" />
        <div className="h-[380px] w-full animate-pulse rounded-lg bg-light-surface-subtle" />
      </div>
    );
  }

  const ast = submission?.artifact_summary;
  const codeLines = (submission?.source_code ?? "").split("\n");

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.28, ease: "easeOut" }}
      className="space-y-6"
    >
      <SubmissionNav submissionId={submissionId} />

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface text-balance">
            Code &amp; 3D AST Analysis
          </h1>
          <p className="mt-1 font-body text-body-md text-light-on-surface-muted">
            <span className="font-mono text-light-on-surface">{submission?.original_filename}</span>
            {" · "}
            <span>{submission?.student_identifier}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {llmSource === "llm_enhanced" && (
            <Badge variant="violet">Gemini · gemini-helium</Badge>
          )}
          <Button onClick={handleAnalyze} disabled={analyzing}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            {analyzing
              ? "Analyzing with Gemini..."
              : submission?.analysis_status === "completed"
                ? "Re-run Gemini Analysis"
                : "Run AST & Gemini Analysis"}
          </Button>
          <Link href={`/submissions/${submissionId}/viva`}>
            <Button variant="secondary">
              Proceed to AI Viva
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-light-warning-container bg-light-warning-container/40 p-3.5 font-body text-body-sm text-light-on-warning-container"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {ast && !ast.valid_syntax && (
        <div className="rounded-md border border-light-error-container bg-light-error-container/50 p-4 font-body text-body-sm text-light-on-error-container">
          <strong>Python Syntax Error:</strong> {ast.syntax_error}
        </div>
      )}

      {/* Live 3D AST Architecture Graph */}
      {ast && (
        <Card className="overflow-hidden border-[#2C334D]/25">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-light-primary" aria-hidden="true" />
                Interactive 3D AST Structure
              </CardTitle>
              <CardDescription>
                Real parsed syntax tree of this submission. Click any node to highlight its exact lines in the code below.
              </CardDescription>
            </div>
            {highlightRange && (
              <button
                type="button"
                onClick={() => {
                  setHighlightRange(null);
                  setSelectedNode(null);
                }}
                className="rounded border border-light-outline-subtle bg-light-surface-subtle px-2.5 py-1 font-mono text-mono-sm text-light-on-surface-muted transition-colors hover:text-light-on-surface"
              >
                Clear highlight (L{highlightRange[0]}–{highlightRange[1]})
              </button>
            )}
          </CardHeader>
          <CardContent className="pt-0">
            <Ast3DGraph
              filename={submission?.original_filename ?? "submission.py"}
              ast={ast}
              selectedNodeId={selectedNode?.id ?? null}
              onSelectNode={(node) => {
                if (!node) {
                  setSelectedNode(null);
                  setHighlightRange(null);
                } else {
                  handleSelectRange(node.startLine, node.endLine, node);
                }
              }}
            />
          </CardContent>
        </Card>
      )}

      {/* AI Artifact Summary */}
      {submission?.ai_summary && (
        <Card className="border-light-secondary-container bg-light-surface">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 font-title text-title-md text-light-primary">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Gemini Architectural Summary
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-body text-body-md leading-relaxed text-light-on-surface text-pretty">
              {submission.ai_summary}
            </p>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Source Code Viewer with active line highlight */}
        <Card className="lg:col-span-7">
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div>
              <CardTitle>Submitted Python Code</CardTitle>
              <CardDescription className="mt-1">
                {submission?.explanation
                  ? `Explanation: “${submission.explanation}”`
                  : "No written explanation provided."}
              </CardDescription>
            </div>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded border border-light-outline-subtle bg-light-surface px-2.5 font-label text-label-sm text-light-on-surface-muted transition-colors hover:bg-light-surface-subtle hover:text-light-on-surface"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-light-tertiary" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </CardHeader>
          <CardContent>
            <div className="max-h-[560px] overflow-auto rounded-md border border-light-outline-subtle bg-light-surface-subtle py-2 font-mono text-mono-sm leading-relaxed">
              {codeLines.map((line, i) => {
                const ln = i + 1;
                const active = highlightRange !== null && ln >= highlightRange[0] && ln <= highlightRange[1];
                return (
                  <div
                    key={ln}
                    ref={(el) => {
                      lineRefs.current[ln] = el;
                    }}
                    className={`flex px-3 py-0.5 transition-colors ${
                      active
                        ? "bg-primary-tint/85 text-light-on-surface ring-1 ring-inset ring-brand-indigo/30"
                        : "text-light-on-surface"
                    }`}
                  >
                    <span
                      className={`mr-4 w-8 shrink-0 select-none text-right tabular-nums ${
                        active ? "font-semibold text-light-primary" : "text-light-on-surface-subtle"
                      }`}
                    >
                      {ln}
                    </span>
                    <span className="whitespace-pre">{line || " "}</span>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* AST Structure & Concepts */}
        <div className="space-y-6 lg:col-span-5">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-light-secondary" aria-hidden="true" />
                Structural Metrics
              </CardTitle>
              <CardDescription>
                Static Python AST facts (code is never executed during analysis)
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 font-body text-body-md">
              {!ast ? (
                <p className="font-body text-body-sm text-light-on-surface-muted">
                  Click &ldquo;Run AST &amp; Gemini Analysis&rdquo; to extract the syntax tree and render the 3D graph.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3">
                      <div className="font-label text-label-sm text-light-on-surface-subtle">Lines</div>
                      <div className="mt-0.5 font-headline text-title-lg tabular-nums text-light-on-surface">
                        {ast.line_count}
                      </div>
                    </div>
                    <div className="rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3">
                      <div className="font-label text-label-sm text-light-on-surface-subtle">Loops</div>
                      <div className="mt-0.5 font-headline text-title-lg tabular-nums text-light-on-surface">
                        {ast.loops.length}
                      </div>
                    </div>
                    <div className="rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3">
                      <div className="font-label text-label-sm text-light-on-surface-subtle">Branches</div>
                      <div className="mt-0.5 font-headline text-title-lg tabular-nums text-light-on-surface">
                        {ast.conditionals.length}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 font-label text-label-md text-light-on-surface-muted">
                      Functions ({ast.functions.length})
                    </div>
                    <div className="space-y-1.5">
                      {ast.functions.map((f) => {
                        const isSelected =
                          highlightRange?.[0] === f.start_line && highlightRange?.[1] === f.end_line;
                        return (
                          <button
                            key={`${f.name}-${f.start_line}`}
                            type="button"
                            onClick={() => handleSelectRange(f.start_line, f.end_line)}
                            className={`flex w-full items-center justify-between rounded border px-3 py-2 text-left font-mono text-mono-sm transition-colors ${
                              isSelected
                                ? "border-brand-indigo bg-primary-tint/70 text-light-primary"
                                : "border-light-outline-subtle bg-light-surface-subtle text-light-on-surface hover:border-brand-indigo/60"
                            }`}
                          >
                            <span className="truncate pr-2">
                              def {f.name}({f.parameters.join(", ")})
                            </span>
                            <span className="shrink-0 tabular-nums text-light-on-surface-subtle">
                              L{f.start_line}–{f.end_line}
                            </span>
                          </button>
                        );
                      })}
                      {ast.functions.length === 0 && (
                        <span className="font-body text-body-sm text-light-on-surface-subtle">None</span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 border-t border-light-outline-subtle pt-3">
                    <div>
                      <div className="mb-1.5 font-label text-label-sm text-light-on-surface-muted">
                        Classes ({ast.classes.length})
                      </div>
                      {ast.classes.length > 0 ? (
                        ast.classes.map((c) => (
                          <button
                            key={c.name}
                            type="button"
                            onClick={() => handleSelectRange(c.start_line, c.end_line)}
                            className="mb-1 mr-1 rounded border border-light-outline-subtle bg-light-surface-subtle px-2 py-0.5 font-mono text-mono-sm text-light-on-surface transition-colors hover:border-brand-indigo"
                          >
                            {c.name}
                          </button>
                        ))
                      ) : (
                        <span className="font-body text-body-sm text-light-on-surface-subtle">None</span>
                      )}
                    </div>

                    <div>
                      <div className="mb-1.5 font-label text-label-sm text-light-on-surface-muted">
                        Imports ({ast.imports.length})
                      </div>
                      {ast.imports.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {ast.imports.map((imp) => (
                            <span
                              key={imp}
                              className="rounded border border-light-outline-subtle bg-light-surface-subtle px-2 py-0.5 font-mono text-mono-sm text-light-on-surface-muted"
                            >
                              {imp}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="font-body text-body-sm text-light-on-surface-subtle">None</span>
                      )}
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Identified Concepts</CardTitle>
              <CardDescription>
                Mapped directly to functions and line ranges in your submission
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {submission?.identified_concepts && submission.identified_concepts.length > 0 ? (
                submission.identified_concepts.map((c, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      const match = c.line_range?.match(/(\d+)\s*[-–]\s*(\d+)/);
                      if (match) handleSelectRange(Number(match[1]), Number(match[2]));
                    }}
                    className="w-full space-y-1.5 rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3 text-left transition-colors hover:border-brand-indigo/60"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-title text-title-md text-light-primary">
                        {c.name}
                      </span>
                      {c.line_range && (
                        <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-subtle">
                          L{c.line_range}
                        </span>
                      )}
                    </div>
                    <p className="font-body text-body-sm leading-relaxed text-light-on-surface-muted">
                      {c.explanation}
                    </p>
                    {c.functions?.length > 0 && (
                      <div className="font-mono text-[11px] text-light-on-surface-subtle">
                        {c.functions.map((fn) => `${fn}()`).join(" · ")}
                      </div>
                    )}
                  </button>
                ))
              ) : (
                <p className="font-body text-body-sm text-light-on-surface-muted">
                  Run Gemini analysis to map concepts to exact functions and lines.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </motion.div>
  );
}
