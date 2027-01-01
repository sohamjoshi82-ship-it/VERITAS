import type {
  AdminOverview,
  AnalysisResponse,
  Assessment,
  AssessmentAnalytics,
  AssessmentKind,
  AssessmentPreview,
  AssessmentQuestion,
  AttemptStartResponse,
  AttemptSubmitResponse,
  AttemptSummary,
  AuditEntry,
  AuthResponse,
  AuthUser,
  EvidenceReport,
  InstitutionAnalytics,
  InvitationCreated,
  InvitationSummary,
  LanguageInfo,
  PracticalRun,
  PracticalTask,
  QuestionBankResponse,
  RubricCriterion,
  RunCodeResponse,
  RunSqlResponse,
  Student,
  StudentBulkCreateResponse,
  StudentDetail,
  StudentPerformance,
  Submission,
  SubmissionTimeline,
  SystemStatusResponse,
  Teacher,
  University,
  VivaAnswerResponse,
  VivaSession,
} from "./types";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "/api";

const TOKEN_KEY = "veritas_token";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

// A request that never settles would leave the UI stuck in a loading state
// (e.g. a practical task that never finishes generating). Every request is
// bounded; long-running generation/report calls opt into a longer ceiling.
const DEFAULT_TIMEOUT_MS = 30_000;
export const LONG_TIMEOUT_MS = 120_000;

async function request<T>(
  path: string,
  init?: RequestInit,
  options?: { timeoutMs?: number }
): Promise<T> {
  const token = getToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        ...init,
        headers,
        cache: "no-store",
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) {
        throw new ApiError(
          "This took too long to finish and was cancelled. Please try again.",
          0,
          "TIMEOUT"
        );
      }
      // Network-level failure: backend unreachable, DNS/offline, or CORS preflight blocked.
      throw new ApiError(
        "Unable to reach the VERITAS server. Check your connection and try again.",
        0,
        "NETWORK_ERROR"
      );
    }

    if (!res.ok) {
      let message = `Request failed (${res.status})`;
      let code: string | undefined;
      try {
        const err = await res.json();
        if (err?.detail) {
          message = typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail);
        }
        code = err?.error_code;
      } catch {
        // ignore non-json error body
      }
      // A rejected/expired token should not linger in storage.
      if (res.status === 401) {
        setToken(null);
        if (!code) code = "UNAUTHORIZED";
        if (message.startsWith("Request failed")) {
          message = "Your session has expired. Please sign in again.";
        }
      }
      if (res.status >= 500 && message.startsWith("Request failed")) {
        message = "The server ran into a problem. Please try again in a moment.";
      }
      throw new ApiError(message, res.status, code);
    }

    if (res.status === 204) return undefined as T;
    try {
      return (await res.json()) as T;
    } catch {
      if (controller.signal.aborted) {
        throw new ApiError(
          "This took too long to finish and was cancelled. Please try again.",
          0,
          "TIMEOUT"
        );
      }
      // A 2xx response that isn't valid JSON — surface it rather than failing silently.
      throw new ApiError(
        "The server returned an unexpected response. Please retry.",
        res.status,
        "INVALID_RESPONSE"
      );
    }
  } finally {
    clearTimeout(timer);
  }
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export const api = {
  health: () =>
    request<{
      status: string;
      mongodb: string;
      docker_sandbox: string;
      llm_provider: {
        provider: string;
        model?: string | null;
        configured: boolean;
        available: boolean;
        rate_limited: boolean;
        last_error?: string | null;
      };
      sandbox_image: string;
      demo_cache_enabled: boolean;
      checked_at: string;
    }>("/health"),

  auth: {
    register: (payload: {
      name: string;
      email: string;
      password: string;
      student_number?: string;
    }) => request<AuthResponse>("/auth/register", jsonInit("POST", payload)),

    login: (payload: { email: string; password: string }) =>
      request<AuthResponse>("/auth/login", jsonInit("POST", payload)),

    activate: (payload: {
      activation_token: string;
      name: string;
      email?: string;
      password: string;
      department?: string;
    }) => request<AuthResponse>("/auth/activate", jsonInit("POST", payload)),

    me: () => request<AuthUser>("/auth/me"),

    logout: () => request<{ message: string }>("/auth/logout", { method: "POST" }),

    universities: () => request<University[]>("/auth/universities"),

    listInvitations: () => request<InvitationSummary[]>("/auth/invitations"),

    createInvitation: (payload: {
      name: string;
      email: string;
      department?: string;
      role?: "faculty" | "admin";
      university_id?: string;
    }) => request<InvitationCreated>("/auth/invitations", jsonInit("POST", payload)),

    revokeInvitation: (invitationId: string, reason: string) =>
      request<InvitationSummary>(
        `/auth/invitations/${invitationId}/revoke`,
        jsonInit("POST", { reason })
      ),

    resendInvitation: (invitationId: string) =>
      request<InvitationCreated>(
        `/auth/invitations/${invitationId}/resend`,
        { method: "POST" }
      ),

    updateProfile: (payload: {
      name?: string;
      student_number?: string;
      department?: string;
    }) => request<AuthUser>("/auth/profile", jsonInit("PATCH", payload)),

    changePassword: (payload: { current_password: string; new_password: string }) =>
      request<{ message: string }>("/auth/change-password", jsonInit("POST", payload)),
  },

  seedDemo: () =>
    request<{
      assessment_id: string;
      seeded_submissions: { id: string; demo_sample_key: string; student_identifier: string }[];
    }>("/demo/seed", { method: "POST" }, { timeoutMs: LONG_TIMEOUT_MS }),

  listAssessments: (params?: { scope?: "all" }) =>
    request<Assessment[]>(`/assessments${params?.scope === "all" ? "?scope=all" : ""}`),
  getAssessment: (id: string) => request<Assessment>(`/assessments/${id}`),
  createAssessment: (payload: {
    title: string;
    description: string;
    requirements?: string;
    assessment_type?: AssessmentKind;
    instructions?: string;
    allowed_languages?: string[];
    duration_minutes?: number | null;
    questions?: AssessmentQuestion[];
    rubric_criteria: RubricCriterion[];
    status?: "draft" | "published" | "archived";
    deadline?: string | null;
  }) =>
    request<Assessment>("/assessments", jsonInit("POST", { ...payload })),
  updateAssessment: (
    id: string,
    payload: Partial<{
      title: string;
      description: string;
      requirements: string;
      assessment_type: AssessmentKind;
      instructions: string;
      allowed_languages: string[];
      duration_minutes: number | null;
      questions: AssessmentQuestion[];
      rubric_criteria: RubricCriterion[];
      status: "draft" | "published" | "archived";
      deadline: string | null;
    }>
  ) => request<Assessment>(`/assessments/${id}`, jsonInit("PATCH", payload)),
  duplicateAssessment: (id: string) =>
    request<Assessment>(`/assessments/${id}/duplicate`, { method: "POST" }),
  deleteAssessment: (id: string) =>
    request<void>(`/assessments/${id}`, { method: "DELETE" }),

  // --- Multi-language / SQL / preview / attempts -----------------------------
  listLanguages: (params?: { include_unavailable?: boolean }) =>
    request<LanguageInfo[]>(
      `/coding/languages${params?.include_unavailable ? "?include_unavailable=true" : ""}`
    ),
  runCode: (payload: {
    language: string;
    code: string;
    mode?: "run" | "tests";
    stdin?: string;
    assessment_id?: string;
    question_id?: string;
    include_hidden?: boolean;
  }) =>
    request<RunCodeResponse>(
      "/coding/run",
      jsonInit("POST", payload),
      { timeoutMs: LONG_TIMEOUT_MS }
    ),
  runSql: (payload: {
    query: string;
    assessment_id?: string;
    question_id?: string;
    schema_sql?: string;
    sample_data_sql?: string;
  }) =>
    request<RunSqlResponse>(
      "/coding/sql/run",
      jsonInit("POST", payload),
      { timeoutMs: LONG_TIMEOUT_MS }
    ),

  getAssessmentPreview: (id: string) =>
    request<AssessmentPreview>(`/assessments/${id}/preview`),
  getActiveAttempt: (assessmentId: string) =>
    request<AttemptSummary | null>(`/assessments/${assessmentId}/attempts/active`),
  startAttempt: (assessmentId: string) =>
    request<AttemptStartResponse>(`/assessments/${assessmentId}/attempts`, {
      method: "POST",
    }),
  getAttempt: (attemptId: string) => request<AttemptSummary>(`/attempts/${attemptId}`),
  saveAttemptAnswer: (
    attemptId: string,
    questionId: string,
    payload: { language?: string; code?: string; query?: string; text_answer?: string }
  ) =>
    request<AttemptSummary>(
      `/attempts/${attemptId}/answers/${questionId}`,
      jsonInit("PATCH", payload)
    ),
  submitAttempt: (
    attemptId: string,
    payload: { explanation?: string; cloud_ai_consent?: boolean; proctoring_violation_count?: number }
  ) =>
    request<AttemptSubmitResponse>(
      `/attempts/${attemptId}/submit`,
      jsonInit("POST", payload),
      { timeoutMs: LONG_TIMEOUT_MS }
    ),
  getAttemptSubmission: (attemptId: string) =>
    request<{
      attempt_id: string;
      submission_id?: string | null;
      status: string;
      total_marks_available?: number | null;
      total_marks_awarded?: number | null;
      execution_results: Record<string, unknown>[];
    }>(`/attempts/${attemptId}/submission`),

  listSubmissions: (params?: {
    assessment_id?: string;
    student_identifier?: string;
    scope?: "all";
  }) => {
    const q = new URLSearchParams();
    if (params?.assessment_id) q.set("assessment_id", params.assessment_id);
    if (params?.student_identifier) q.set("student_identifier", params.student_identifier);
    if (params?.scope === "all") q.set("scope", "all");
    const qs = q.toString();
    return request<Submission[]>(`/submissions${qs ? `?${qs}` : ""}`);
  },
  getSubmission: (id: string) => request<Submission>(`/submissions/${id}`),
  getTimeline: (id: string) =>
    request<SubmissionTimeline>(`/submissions/${id}/timeline`),
  createSubmission: (formData: FormData) =>
    request<Submission>("/submissions", { method: "POST", body: formData }),
  analyzeSubmission: (id: string) =>
    request<AnalysisResponse>(
      `/submissions/${id}/analyze`,
      { method: "POST" },
      { timeoutMs: LONG_TIMEOUT_MS }
    ),
  recordProctoring: (
    submissionId: string,
    payload: { event_type?: string; context?: string; detail?: string }
  ) =>
    request<{ violation_count: number; flagged: boolean; suspended: boolean }>(
      `/submissions/${submissionId}/proctoring`,
      jsonInit("POST", payload)
    ),

  getViva: (submissionId: string) => request<VivaSession>(`/viva/${submissionId}`),
  startViva: (submissionId: string) =>
    request<VivaSession>(
      `/viva/${submissionId}/start`,
      { method: "POST" },
      { timeoutMs: LONG_TIMEOUT_MS }
    ),
  answerViva: (
    sessionId: string,
    payload: { question_id: string; answer_text: string; is_followup: boolean }
  ) =>
    request<VivaAnswerResponse>(
      `/viva/${sessionId}/answer`,
      jsonInit("POST", payload),
      { timeoutMs: LONG_TIMEOUT_MS }
    ),

  getPractical: (submissionId: string) =>
    request<PracticalTask>(`/practical/${submissionId}`),
  generatePractical: (submissionId: string, force = false) =>
    request<PracticalTask>(
      `/practical/${submissionId}/generate${force ? "?force=true" : ""}`,
      { method: "POST" },
      { timeoutMs: LONG_TIMEOUT_MS }
    ),
  runPractical: (taskId: string, submittedCode: string) =>
    request<PracticalRun>(
      `/practical/${taskId}/run`,
      jsonInit("POST", { submitted_code: submittedCode }),
      { timeoutMs: LONG_TIMEOUT_MS }
    ),
  listPracticalRuns: (taskId: string) =>
    request<PracticalRun[]>(`/practical/${taskId}/runs`),

  getEvidence: (submissionId: string) =>
    request<EvidenceReport>(`/evidence/${submissionId}`),
  regenerateEvidence: (submissionId: string) =>
    request<EvidenceReport>(
      `/evidence/${submissionId}/generate`,
      { method: "POST" },
      { timeoutMs: LONG_TIMEOUT_MS }
    ),
  reviewEvidence: (
    submissionId: string,
    payload: {
      overall_decision: "approved" | "overridden" | "needs_followup";
      reviewer_note: string;
      strengths?: string[];
      improvements?: string[];
      criterion_overrides: {
        criterion_name: string;
        override_status: "Supported" | "Partial" | "Needs review";
        override_reason: string;
      }[];
    }
  ) => request<EvidenceReport>(`/evidence/${submissionId}/review`, jsonInit("PATCH", payload)),

  studentPerformance: () => request<StudentPerformance>("/analytics/student/me"),

  assessmentAnalytics: (assessmentId: string) =>
    request<AssessmentAnalytics>(`/analytics/assessment/${assessmentId}`),

  compareStudents: (identifiers: string[]) => {
    const q = new URLSearchParams();
    identifiers.forEach((id) => q.append("student_identifier", id));
    return request<StudentPerformance[]>(`/analytics/compare?${q.toString()}`);
  },

  getQuestionBank: (assessmentId?: string) => {
    const qs = new URLSearchParams();
    if (assessmentId) qs.set("assessment_id", assessmentId);
    const suffix = qs.toString();
    return request<QuestionBankResponse>(
      `/intelligence/questions${suffix ? `?${suffix}` : ""}`
    );
  },

  listStudents: (params?: {
    q?: string;
    status?: string;
    course?: string;
    activity?: string;
    limit?: number;
    skip?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.status) qs.set("status", params.status);
    if (params?.course) qs.set("course", params.course);
    if (params?.activity) qs.set("activity", params.activity);
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.skip !== undefined) qs.set("skip", String(params.skip));
    const suffix = qs.toString();
    return request<Student[]>(`/students${suffix ? `?${suffix}` : ""}`);
  },
  getStudentDetail: (studentId: string) =>
    request<StudentDetail>(`/students/${studentId}`),
  bulkCreateStudents: (
    students: { name: string; email: string; student_number?: string }[],
    reason?: string
  ) =>
    request<StudentBulkCreateResponse>(
      "/students/bulk",
      jsonInit("POST", reason ? { students, reason } : { students })
    ),
  setStudentStatus: (
    studentId: string,
    status: "active" | "suspended",
    reason?: string
  ) =>
    request<Student>(
      `/students/${studentId}/status`,
      jsonInit("PATCH", reason ? { status, reason } : { status })
    ),

  admin: {
    overview: () => request<AdminOverview>("/admin/overview"),
    listTeachers: (params?: { q?: string; status?: string; department?: string }) => {
      const qs = new URLSearchParams();
      if (params?.q) qs.set("q", params.q);
      if (params?.status) qs.set("status", params.status);
      if (params?.department) qs.set("department", params.department);
      const suffix = qs.toString();
      return request<Teacher[]>(`/admin/teachers${suffix ? `?${suffix}` : ""}`);
    },
    getTeacher: (teacherId: string) => request<Teacher>(`/admin/teachers/${teacherId}`),
    setTeacherStatus: (
      teacherId: string,
      status: "active" | "suspended",
      reason: string
    ) =>
      request<Teacher>(
        `/admin/teachers/${teacherId}/status`,
        jsonInit("PATCH", { status, reason })
      ),
    analytics: (params?: {
      date_from?: string;
      date_to?: string;
      assessment_id?: string;
      department?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.date_from) qs.set("date_from", params.date_from);
      if (params?.date_to) qs.set("date_to", params.date_to);
      if (params?.assessment_id) qs.set("assessment_id", params.assessment_id);
      if (params?.department) qs.set("department", params.department);
      const suffix = qs.toString();
      return request<InstitutionAnalytics>(`/admin/analytics${suffix ? `?${suffix}` : ""}`);
    },
    systemStatus: () => request<SystemStatusResponse>("/admin/system-status"),
    auditLog: (params?: { action?: string; q?: string; limit?: number; skip?: number }) => {
      const qs = new URLSearchParams();
      if (params?.action) qs.set("action", params.action);
      if (params?.q) qs.set("q", params.q);
      if (params?.limit !== undefined) qs.set("limit", String(params.limit));
      if (params?.skip !== undefined) qs.set("skip", String(params.skip));
      const suffix = qs.toString();
      return request<AuditEntry[]>(`/admin/audit${suffix ? `?${suffix}` : ""}`);
    },
  },
};
