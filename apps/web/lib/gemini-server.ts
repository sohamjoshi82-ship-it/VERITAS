import { GoogleGenAI } from "@google/genai";
import type {
  ASTSummary,
  ConceptItem,
  VivaAnswerEntry,
  VivaQuestion,
} from "./types";

const MODEL = "gemini-helium";

export class GeminiConfigError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 503, code = "GEMINI_NOT_CONFIGURED") {
    super(message);
    this.name = "GeminiConfigError";
    this.status = status;
    this.code = code;
  }
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

export function getGeminiModelName(): string {
  return MODEL;
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey = "";

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiConfigError(
      "Live Gemini AI requires GEMINI_API_KEY to be configured in Settings > Secrets.",
      503,
      "GEMINI_KEY_MISSING"
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

async function callWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  let lastError: unknown;
  while (attempt <= maxRetries) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const status =
        typeof (err as { status?: number })?.status === "number"
          ? (err as { status?: number }).status!
          : 0;
      const transient = status === 429 || status >= 500 || /timeout|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
      if (!transient || attempt === maxRetries) {
        break;
      }
      const delay = 450 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delay));
      attempt += 1;
    }
  }
  throw lastError;
}

function mapGeminiError(err: unknown): GeminiConfigError {
  if (err instanceof GeminiConfigError) return err;
  const rawBody = (err as { body?: unknown })?.body;
  let detailMsg = err instanceof Error ? err.message : "Gemini request failed.";
  if (typeof rawBody === "string" && rawBody.trim()) {
    try {
      const parsed = JSON.parse(rawBody);
      const inner = Array.isArray(parsed) ? parsed[0]?.error?.message : parsed?.error?.message;
      if (inner) detailMsg = String(inner);
      else detailMsg = rawBody.slice(0, 320);
    } catch {
      detailMsg = rawBody.slice(0, 320);
    }
  }
  if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED|403/i.test(detailMsg)) {
    return new GeminiConfigError(
      "Gemini API key was rejected. Please check or select a valid GEMINI_API_KEY in Settings > Secrets.",
      403,
      "GEMINI_AUTH_ERROR"
    );
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(detailMsg)) {
    return new GeminiConfigError(
      "Gemini API rate limit reached. Please wait a moment and try again.",
      429,
      "GEMINI_RATE_LIMITED"
    );
  }
  return new GeminiConfigError(
    `Gemini AI error: ${detailMsg}`,
    502,
    "GEMINI_UPSTREAM_ERROR"
  );
}

function numberLines(code: string): string {
  return code
    .split("\n")
    .map((line, i) => `${String(i + 1).padStart(3, " ")} | ${line}`)
    .join("\n");
}

export interface GeminiAnalysisResult {
  ai_summary: string;
  identified_concepts: ConceptItem[];
}

export async function analyzeSubmissionWithGemini(
  filename: string,
  sourceCode: string,
  explanation: string,
  astSummary: ASTSummary
): Promise<GeminiAnalysisResult> {
  const ai = getClient();
  const prompt = [
    `File: ${filename}`,
    `Student explanation: ${explanation || "(none provided)"}`,
    `AST summary: ${JSON.stringify({
      line_count: astSummary.line_count,
      functions: astSummary.functions,
      classes: astSummary.classes,
      imports: astSummary.imports,
      loops_count: astSummary.loops.length,
      conditionals_count: astSummary.conditionals.length,
      returns_count: astSummary.returns.length,
    })}`,
    "",
    "Numbered source code:",
    numberLines(sourceCode.slice(0, 12000)),
  ].join("\n");

  try {
    const interaction = await callWithRetry(() =>
      ai.interactions.create({
        model: MODEL,
        system_instruction:
          "You are VERITAS, an expert computer science code assessor. Analyze the submitted Python code strictly using facts visible in the source code and AST summary. Produce a concise technical summary (2-4 sentences) and 3 to 6 concrete programming concepts mapped to actual function names and exact line ranges. Do not speculate about intent beyond the submission.",
        input: prompt,
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              ai_summary: {
                type: "string",
                description: "Concise 2-4 sentence architectural summary of the submitted code.",
              },
              identified_concepts: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    functions: {
                      type: "array",
                      items: { type: "string" },
                    },
                    line_range: {
                      type: "string",
                      description: "Line range like '1-14' or '22-38'.",
                    },
                    explanation: { type: "string" },
                  },
                  required: ["name", "functions", "line_range", "explanation"],
                },
              },
            },
            required: ["ai_summary", "identified_concepts"],
          },
        },
      })
    );

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new GeminiConfigError("Gemini returned an empty analysis response.", 502, "GEMINI_EMPTY_RESPONSE");
    }
    const parsed = JSON.parse(raw) as GeminiAnalysisResult;
    return {
      ai_summary: String(parsed.ai_summary || "").trim(),
      identified_concepts: Array.isArray(parsed.identified_concepts)
        ? parsed.identified_concepts.slice(0, 8).map((c) => ({
            name: String(c.name || "Concept").trim(),
            functions: Array.isArray(c.functions) ? c.functions.map(String) : [],
            line_range: String(c.line_range || "1-1").trim(),
            explanation: String(c.explanation || "").trim(),
          }))
        : [],
    };
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export async function generateVivaQuestionsWithGemini(
  submissionId: string,
  filename: string,
  sourceCode: string,
  explanation: string,
  astSummary: ASTSummary | null | undefined,
  concepts: ConceptItem[]
): Promise<VivaQuestion[]> {
  const ai = getClient();
  const maxLines = Math.max(1, sourceCode.split("\n").length);

  const prompt = [
    `File: ${filename} (${maxLines} lines)`,
    `Student explanation: ${explanation || "(none provided)"}`,
    `Identified concepts: ${JSON.stringify(concepts.map((c) => c.name))}`,
    astSummary
      ? `Functions: ${JSON.stringify(astSummary.functions)}, Classes: ${JSON.stringify(astSummary.classes)}`
      : "No AST summary available.",
    "",
    "Numbered source code:",
    numberLines(sourceCode.slice(0, 12000)),
    "",
    "Generate exactly 5 oral viva questions anchored to real functions and exact line ranges in this file.",
    "Order them from foundational (Q1) to intermediate (Q2-Q3) to advanced/challenge (Q4-Q5).",
  ].join("\n");

  try {
    const interaction = await callWithRetry(() =>
      ai.interactions.create({
        model: MODEL,
        system_instruction:
          "You are a university computer science oral examiner conducting a code-grounded viva. Every question must reference specific logic, variable behavior, edge cases, complexity, or invariants present in the student's actual code. Never invent functions or lines outside the file.",
        input: prompt,
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              questions: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    question_text: { type: "string" },
                    question_type: {
                      type: "string",
                      description: "conceptual, tracing, edge_case, complexity, or design",
                    },
                    category: { type: "string" },
                    function_name: { type: "string" },
                    start_line: { type: "integer" },
                    end_line: { type: "integer" },
                    related_concept: { type: "string" },
                    difficulty: {
                      type: "string",
                      description: "foundational, intermediate, advanced, or challenge",
                    },
                    evaluation_focus: { type: "string" },
                  },
                  required: [
                    "question_text",
                    "question_type",
                    "category",
                    "function_name",
                    "start_line",
                    "end_line",
                    "related_concept",
                    "difficulty",
                    "evaluation_focus",
                  ],
                },
              },
            },
            required: ["questions"],
          },
        },
      })
    );

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new GeminiConfigError("Gemini returned empty viva questions.", 502, "GEMINI_EMPTY_RESPONSE");
    }
    const parsed = JSON.parse(raw) as {
      questions: {
        question_text: string;
        question_type: string;
        category: string;
        function_name: string;
        start_line: number;
        end_line: number;
        related_concept: string;
        difficulty: string;
        evaluation_focus: string;
      }[];
    };

    const list = Array.isArray(parsed.questions) ? parsed.questions.slice(0, 5) : [];
    if (list.length === 0) {
      throw new GeminiConfigError("Gemini did not produce any viva questions.", 502, "GEMINI_EMPTY_RESPONSE");
    }

    return list.map((q, idx) => {
      const start = Math.max(1, Math.min(maxLines, Math.round(q.start_line || 1)));
      const end = Math.max(start, Math.min(maxLines, Math.round(q.end_line || start)));
      return {
        id: `vq-${submissionId.slice(-6)}-${idx + 1}`,
        submission_id: submissionId,
        question_text: String(q.question_text).trim(),
        question_type: String(q.question_type || "conceptual").trim(),
        category: String(q.category || "Code Understanding").trim(),
        source_pointer: {
          function_name: q.function_name ? String(q.function_name).trim() : null,
          start_line: start,
          end_line: end,
        },
        related_concept: String(q.related_concept || "Implementation").trim(),
        difficulty: String(q.difficulty || (idx === 0 ? "foundational" : idx < 3 ? "intermediate" : "advanced")).trim(),
        evaluation_focus: String(q.evaluation_focus || "Accurate explanation tied to code").trim(),
      };
    });
  } catch (err) {
    throw mapGeminiError(err);
  }
}

export interface GeminiVivaEvaluation {
  demonstrates_understanding: boolean;
  assessment_note: string;
  confidence: number;
  evidence: string[];
  needs_followup: boolean;
  followup_question: string | null;
}

export async function evaluateVivaAnswerWithGemini(
  sourceCode: string,
  question: VivaQuestion,
  answerText: string,
  priorAnswersForQuestion: VivaAnswerEntry[],
  isFollowup: boolean
): Promise<GeminiVivaEvaluation> {
  const ai = getClient();
  const lines = sourceCode.split("\n");
  const start = Math.max(0, question.source_pointer.start_line - 1);
  const end = Math.min(lines.length, question.source_pointer.end_line);
  const snippet = lines
    .slice(start, end)
    .map((line, idx) => `${String(start + idx + 1).padStart(3, " ")} | ${line}`)
    .join("\n");

  const prompt = [
    `Question (${question.difficulty}, ${question.related_concept}): ${question.question_text}`,
    `Evaluation focus: ${question.evaluation_focus}`,
    `Referenced code (lines ${question.source_pointer.start_line}-${question.source_pointer.end_line}):`,
    snippet || numberLines(sourceCode.slice(0, 3500)),
    priorAnswersForQuestion.length > 0
      ? `Previous answer(s) on this question: ${priorAnswersForQuestion.map((a) => a.answer_text).join(" | ")}`
      : "",
    `Is this a follow-up answer? ${isFollowup ? "YES" : "NO"}`,
    `Student's answer: ${answerText}`,
    "",
    "Evaluate whether the student's answer demonstrates genuine understanding grounded in their code.",
    "Only set needs_followup=true if isFollowup is NO AND the answer is vague, partially incorrect, or skips an essential detail.",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const interaction = await callWithRetry(() =>
      ai.interactions.create({
        model: MODEL,
        system_instruction:
          "You are a fair, rigorous CS oral examiner. Give honest, constructive, concise feedback (1-2 sentences) grounded directly in the referenced snippet and student answer. Avoid inflating praise when an answer is shallow, and keep confidence calibrated between 0.2 and 0.98.",
        input: prompt,
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              demonstrates_understanding: { type: "boolean" },
              assessment_note: { type: "string" },
              confidence: { type: "number" },
              evidence: {
                type: "array",
                items: { type: "string" },
              },
              needs_followup: { type: "boolean" },
              followup_question: { type: "string" },
            },
            required: [
              "demonstrates_understanding",
              "assessment_note",
              "confidence",
              "evidence",
              "needs_followup",
              "followup_question",
            ],
          },
        },
      })
    );

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new GeminiConfigError("Gemini returned an empty evaluation response.", 502, "GEMINI_EMPTY_RESPONSE");
    }
    const parsed = JSON.parse(raw) as Partial<GeminiVivaEvaluation>;
    const needsFollowup = !isFollowup && Boolean(parsed.needs_followup) && Boolean(parsed.followup_question?.trim());
    return {
      demonstrates_understanding: Boolean(parsed.demonstrates_understanding),
      assessment_note: String(parsed.assessment_note || "Answer evaluated.").trim(),
      confidence: Math.max(0.2, Math.min(0.98, Number(parsed.confidence ?? 0.75))),
      evidence: Array.isArray(parsed.evidence) ? parsed.evidence.map(String).filter(Boolean).slice(0, 4) : [],
      needs_followup: needsFollowup,
      followup_question: needsFollowup ? String(parsed.followup_question).trim() : null,
    };
  } catch (err) {
    throw mapGeminiError(err);
  }
}
