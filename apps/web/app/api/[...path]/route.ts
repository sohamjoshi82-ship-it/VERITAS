import { NextRequest, NextResponse } from "next/server";
import {
  addAudit,
  buildAdminOverview,
  buildAssessmentAnalytics,
  buildInstitutionAnalytics,
  buildQuestionBank,
  buildStudentPerformance,
  buildSubmissionTimeline,
  createAssessmentPreview,
  getHelpers,
  getStore,
  getSystemStatus,
  getUserFromAuthHeader,
  issueToken,
  parsePythonSummary,
  SUPPORTED_LANGUAGES,
  type AssessmentQuestion,
  type StoredAttempt,
  type StoredUser,
  type Student,
  type StudentDetail,
  type Teacher,
} from "@/lib/mock-store";
import {
  GeminiConfigError,
  analyzeSubmissionWithGemini,
  evaluateVivaAnswerWithGemini,
  generateVivaQuestionsWithGemini,
  getGeminiModelName,
  isGeminiConfigured,
} from "@/lib/gemini-server";
import type { Assessment, PracticalRun, PracticalTask, Submission, VivaSession } from "@/lib/types";

export const dynamic = "force-dynamic";

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

function err(detail: string, status = 400, error_code?: string) {
  return NextResponse.json({ detail, error_code }, { status });
}

function toStudent(u: StoredUser): Student {
  const store = getStore();
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    student_number: u.student_number ?? null,
    status: u.status,
    university_id: u.university_id ?? null,
    university_name: u.university_name ?? null,
    submission_count: store.submissions.filter(
      (s) => s.user_id === u.id || s.student_identifier.toLowerCase().includes(u.email.split("@")[0].toLowerCase())
    ).length,
    created_at: u.created_at,
    last_login_at: u.last_login_at ?? null,
  };
}

function toTeacher(u: StoredUser): Teacher {
  const store = getStore();
  const owned = store.assessments.filter((a) => a.created_by === u.id);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    department: u.department ?? null,
    status: u.status,
    university_id: u.university_id ?? null,
    university_name: u.university_name ?? null,
    assessments_owned: owned.length,
    assigned_courses: owned.map((a) => a.title),
    created_at: u.created_at,
    last_login_at: u.last_login_at ?? null,
  };
}

async function handle(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path } = await context.params;
  const route = `/${path.join("/")}`;
  const method = req.method.toUpperCase();
  const url = req.nextUrl;
  const store = getStore();
  const { hashSecret, newId, nowIso, publicUser, buildVivaSession, buildEvidenceReport } = getHelpers();
  const user = getUserFromAuthHeader(req.headers.get("authorization"));

  // --- Health ---
  if (method === "GET" && route === "/health") {
    const geminiReady = isGeminiConfigured();
    return json({
      status: "ok",
      mongodb: "connected",
      docker_sandbox: "unavailable",
      llm_provider: {
        provider: "gemini",
        model: getGeminiModelName(),
        configured: geminiReady,
        available: geminiReady,
        rate_limited: false,
        last_error: null,
      },
      sandbox_image: "veritas-sandbox:preview",
      demo_cache_enabled: false,
      checked_at: nowIso(),
    });
  }

  // --- Auth ---
  if (method === "GET" && route === "/auth/universities") {
    return json(store.universities);
  }

  if (method === "POST" && route === "/auth/login") {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const found = store.users.find((u) => u.email.toLowerCase() === email);
    if (!found || found.passwordHash !== hashSecret(password)) {
      return err(
        "Invalid credentials. Try admin@university.edu / Admin@12345, faculty@university.edu / Faculty@12345, or alex.chen@university.edu / Student@12345.",
        401,
        "INVALID_CREDENTIALS"
      );
    }
    if (found.status === "suspended") {
      return err("This account is suspended. Contact your administrator.", 403, "ACCOUNT_SUSPENDED");
    }
    found.last_login_at = nowIso();
    const access_token = issueToken(found.id);
    return json({ access_token, token_type: "bearer", user: publicUser(found) });
  }

  if (method === "POST" && route === "/auth/register") {
    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (name.length < 2 || !email.includes("@") || password.length < 8) {
      return err("Please provide a valid name, email, and password (min 8 characters).", 400);
    }
    if (store.users.some((u) => u.email.toLowerCase() === email)) {
      return err("An account with this email already exists.", 409);
    }
    const created: StoredUser = {
      id: newId("user"),
      name,
      email,
      role: "student",
      status: "active",
      university_id: store.universities[0].id,
      university_name: store.universities[0].name,
      student_number: body.student_number ? String(body.student_number).trim() : null,
      created_at: nowIso(),
      activated_at: nowIso(),
      last_login_at: nowIso(),
      passwordHash: hashSecret(password),
    };
    store.users.push(created);
    const access_token = issueToken(created.id);
    return json({ access_token, token_type: "bearer", user: publicUser(created) }, 201);
  }

  if (method === "POST" && route === "/auth/activate") {
    const body = await req.json().catch(() => ({}));
    const token = String(body.activation_token || "").trim();
    const inv = store.invitations.find(
      (i) => i.status === "pending" && i.tokenHash === hashSecret(token)
    );
    if (!inv && token !== "DEMO-INVITE") {
      return err("Invalid or expired activation token. Use DEMO-INVITE for preview.", 400);
    }
    const email = String(body.email || inv?.email || `faculty-${Date.now()}@university.edu`)
      .trim()
      .toLowerCase();
    const created: StoredUser = {
      id: newId("user"),
      name: String(body.name || inv?.name || "Faculty Member").trim(),
      email,
      role: inv?.role === "admin" ? "admin" : "faculty",
      status: "active",
      university_id: store.universities[0].id,
      university_name: store.universities[0].name,
      department: String(body.department || inv?.department || "Computer Science"),
      created_at: nowIso(),
      activated_at: nowIso(),
      last_login_at: nowIso(),
      passwordHash: hashSecret(String(body.password || "Faculty@12345")),
    };
    store.users.push(created);
    if (inv) {
      inv.status = "accepted";
      inv.accepted_at = nowIso();
    }
    const access_token = issueToken(created.id);
    return json({ access_token, token_type: "bearer", user: publicUser(created) });
  }

  if (method === "POST" && route === "/auth/logout") {
    const authHeader = req.headers.get("authorization");
    if (authHeader?.startsWith("Bearer ")) {
      store.tokens.delete(authHeader.slice(7).trim());
    }
    return json({ message: "Signed out" });
  }

  if (!user) {
    return err("Authentication required.", 401, "UNAUTHORIZED");
  }

  if (method === "GET" && route === "/auth/me") {
    return json(publicUser(user));
  }

  if (method === "PATCH" && route === "/auth/profile") {
    const body = await req.json().catch(() => ({}));
    if (body.name) user.name = String(body.name).trim();
    if (body.student_number !== undefined) user.student_number = String(body.student_number).trim() || null;
    if (body.department !== undefined) user.department = String(body.department).trim() || null;
    return json(publicUser(user));
  }

  if (method === "POST" && route === "/auth/change-password") {
    const body = await req.json().catch(() => ({}));
    if (user.passwordHash !== hashSecret(String(body.current_password || ""))) {
      return err("Current password is incorrect.", 400);
    }
    if (String(body.new_password || "").length < 8) {
      return err("New password must be at least 8 characters.", 400);
    }
    user.passwordHash = hashSecret(String(body.new_password));
    return json({ message: "Password updated" });
  }

  // --- Invitations ---
  if (method === "GET" && route === "/auth/invitations") {
    return json(store.invitations.map(({ tokenHash: _, ...rest }) => rest));
  }

  if (method === "POST" && route === "/auth/invitations") {
    const body = await req.json().catch(() => ({}));
    const rawToken = `INV-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    const inv = {
      id: newId("inv"),
      role: body.role === "admin" ? "admin" : "faculty",
      name: String(body.name || "").trim(),
      email: String(body.email || "").trim().toLowerCase(),
      department: body.department ? String(body.department).trim() : null,
      issuer_name: user.name,
      university_id: store.universities[0].id,
      university_name: store.universities[0].name,
      status: "pending" as const,
      expires_at: nowIso(86400_000 * 7),
      created_at: nowIso(),
      tokenHash: hashSecret(rawToken),
    };
    store.invitations.unshift(inv);
    addAudit(user, "invitation.created", "invitation", inv.id, inv.email, "Issued via admin console");
    const { tokenHash: _, ...summary } = inv;
    return json({ ...summary, token: rawToken }, 201);
  }

  const invRevokeMatch = route.match(/^\/auth\/invitations\/([^/]+)\/revoke$/);
  if (method === "POST" && invRevokeMatch) {
    const body = await req.json().catch(() => ({}));
    const inv = store.invitations.find((i) => i.id === invRevokeMatch[1]);
    if (!inv) return err("Invitation not found.", 404);
    inv.status = "revoked";
    inv.revoked_at = nowIso();
    inv.revoke_reason = String(body.reason || "Revoked by administrator");
    addAudit(user, "invitation.revoked", "invitation", inv.id, inv.email ?? null, inv.revoke_reason);
    const { tokenHash: _, ...summary } = inv;
    return json(summary);
  }

  const invResendMatch = route.match(/^\/auth\/invitations\/([^/]+)\/resend$/);
  if (method === "POST" && invResendMatch) {
    const inv = store.invitations.find((i) => i.id === invResendMatch[1]);
    if (!inv) return err("Invitation not found.", 404);
    const rawToken = `INV-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    inv.tokenHash = hashSecret(rawToken);
    inv.status = "pending";
    inv.expires_at = nowIso(86400_000 * 7);
    const { tokenHash: _, ...summary } = inv;
    return json({ ...summary, token: rawToken });
  }

  // --- Demo Seed ---
  if (method === "POST" && route === "/demo/seed") {
    const first = store.assessments[0];
    return json({
      assessment_id: first.id,
      seeded_submissions: store.submissions
        .filter((s) => s.is_demo_sample)
        .map((s) => ({
          id: s.id,
          demo_sample_key: s.demo_sample_key || "sample",
          student_identifier: s.student_identifier,
        })),
    });
  }

  // --- Coding / Languages ---
  if (method === "GET" && route === "/coding/languages") {
    return json(SUPPORTED_LANGUAGES);
  }

  if (method === "POST" && route === "/coding/run") {
    const body = await req.json().catch(() => ({}));
    return json({
      language: body.language || "python",
      status: "passed",
      exit_code: 0,
      stdout: body.stdin ? `Simulated output for input:\n${body.stdin}\n` : "Execution completed (simulated preview runner).\n",
      stderr: "",
      compile_output: "",
      execution_time: 0.03,
      passed: true,
      tests_total: 2,
      tests_passed: 2,
      test_results: [
        {
          name: "Sample test 1",
          passed: true,
          status: "passed",
          exit_code: 0,
          stdin: "",
          expected_stdout: "OK",
          actual_stdout: "OK",
          stderr: "",
        },
        {
          name: "Sample test 2",
          passed: true,
          status: "passed",
          exit_code: 0,
          stdin: "",
          expected_stdout: "OK",
          actual_stdout: "OK",
          stderr: "",
        },
      ],
    });
  }

  if (method === "POST" && route === "/coding/sql/run") {
    return json({
      status: "completed",
      columns: ["result"],
      rows: [["Simulated SQL query succeeded"]],
      row_count: 1,
      truncated: false,
      error: "",
      execution_time: 0.01,
      passed: true,
      tests_total: 1,
      tests_passed: 1,
    });
  }

  // --- Assessments ---
  if (method === "GET" && route === "/assessments") {
    return json(
      store.assessments.map((a) => ({
        ...a,
        submission_count: store.submissions.filter((s) => s.assessment_id === a.id).length,
      }))
    );
  }

  if (method === "POST" && route === "/assessments") {
    const body = await req.json().catch(() => ({}));
    const questions: AssessmentQuestion[] = Array.isArray(body.questions) ? body.questions : [];
    const created: Assessment = {
      id: newId("asmt"),
      title: String(body.title || "Untitled Assessment"),
      description: String(body.description || ""),
      programming_language: "python",
      requirements: String(body.requirements || ""),
      rubric_criteria: Array.isArray(body.rubric_criteria) ? body.rubric_criteria : [],
      created_at: nowIso(),
      deadline: body.deadline || null,
      status: body.status || "published",
      created_by: user.id,
      created_by_name: user.name,
      assessment_type: body.assessment_type || "programming",
      instructions: String(body.instructions || ""),
      allowed_languages: Array.isArray(body.allowed_languages) ? body.allowed_languages : ["python"],
      duration_minutes: body.duration_minutes ?? null,
      questions,
      total_marks: questions.reduce((s, q) => s + (q.marks || 0), 0) || 100,
    };
    store.assessments.unshift(created);
    return json(created, 201);
  }

  const asmtPreviewMatch = route.match(/^\/assessments\/([^/]+)\/preview$/);
  if (method === "GET" && asmtPreviewMatch) {
    const a = store.assessments.find((x) => x.id === asmtPreviewMatch[1]);
    if (!a) return err("Assessment not found.", 404);
    return json(createAssessmentPreview(a, user));
  }

  const asmtActiveAttemptMatch = route.match(/^\/assessments\/([^/]+)\/attempts\/active$/);
  if (method === "GET" && asmtActiveAttemptMatch) {
    const active = Array.from(store.attempts.values()).find(
      (at) => at.assessment_id === asmtActiveAttemptMatch[1] && at.user_id === user.id && at.status === "in_progress"
    );
    return json(active ?? null);
  }

  const asmtStartAttemptMatch = route.match(/^\/assessments\/([^/]+)\/attempts$/);
  if (method === "POST" && asmtStartAttemptMatch) {
    const a = store.assessments.find((x) => x.id === asmtStartAttemptMatch[1]);
    if (!a) return err("Assessment not found.", 404);
    const existing = Array.from(store.attempts.values()).find(
      (at) => at.assessment_id === a.id && at.user_id === user.id && at.status === "in_progress"
    );
    if (existing) {
      return json({ attempt: existing, server_time: nowIso(), resumed: true });
    }
    const created: StoredAttempt = {
      id: newId("att"),
      assessment_id: a.id,
      user_id: user.id,
      status: "in_progress",
      started_at: nowIso(),
      expires_at: a.duration_minutes ? nowIso(a.duration_minutes * 60_000) : null,
      seconds_remaining: a.duration_minutes ? a.duration_minutes * 60 : null,
      answers: [],
      execution_results: [],
    };
    store.attempts.set(created.id, created);
    return json({ attempt: created, server_time: nowIso(), resumed: false }, 201);
  }

  const asmtDupMatch = route.match(/^\/assessments\/([^/]+)\/duplicate$/);
  if (method === "POST" && asmtDupMatch) {
    const orig = store.assessments.find((x) => x.id === asmtDupMatch[1]);
    if (!orig) return err("Assessment not found.", 404);
    const copy: Assessment = {
      ...orig,
      id: newId("asmt"),
      title: `${orig.title} (Copy)`,
      status: "draft",
      created_at: nowIso(),
    };
    store.assessments.unshift(copy);
    return json(copy, 201);
  }

  const asmtMatch = route.match(/^\/assessments\/([^/]+)$/);
  if (asmtMatch) {
    const idx = store.assessments.findIndex((x) => x.id === asmtMatch[1]);
    if (idx === -1) return err("Assessment not found.", 404);
    if (method === "GET") return json(store.assessments[idx]);
    if (method === "PATCH") {
      const body = await req.json().catch(() => ({}));
      store.assessments[idx] = { ...store.assessments[idx], ...body };
      return json(store.assessments[idx]);
    }
    if (method === "DELETE") {
      store.assessments.splice(idx, 1);
      return new NextResponse(null, { status: 204 });
    }
  }

  // --- Attempts ---
  const attemptAnswerMatch = route.match(/^\/attempts\/([^/]+)\/answers\/([^/]+)$/);
  if (method === "PATCH" && attemptAnswerMatch) {
    const att = store.attempts.get(attemptAnswerMatch[1]);
    if (!att) return err("Attempt not found.", 404);
    const body = await req.json().catch(() => ({}));
    const qid = attemptAnswerMatch[2];
    const existing = att.answers.find((x) => x.question_id === qid);
    if (existing) {
      Object.assign(existing, body, { updated_at: nowIso() });
    } else {
      att.answers.push({ question_id: qid, ...body, updated_at: nowIso() });
    }
    return json(att);
  }

  const attemptSubmitMatch = route.match(/^\/attempts\/([^/]+)\/submit$/);
  if (method === "POST" && attemptSubmitMatch) {
    const att = store.attempts.get(attemptSubmitMatch[1]);
    if (!att) return err("Attempt not found.", 404);
    const asmt = store.assessments.find((a) => a.id === att.assessment_id) ?? store.assessments[0];
    const code = att.answers.find((a) => a.code)?.code || "# Submitted via workspace\n";
    const parsed = parsePythonSummary(code);
    const sub: Submission & { user_id?: string | null } = {
      id: newId("sub"),
      assessment_id: asmt.id,
      assessment_title: asmt.title,
      user_id: user.id,
      student_identifier: `${user.name} (${user.email})`,
      original_filename: "workspace_solution.py",
      source_code: code,
      explanation: "Submitted directly from the interactive assessment workspace.",
      artifact_summary: parsed.ast,
      identified_concepts: parsed.concepts,
      ai_summary: parsed.summary,
      submitted_at: nowIso(),
      analysis_status: "completed",
      is_demo_sample: false,
      viva_status: "not_started",
      practical_status: "not_started",
      evidence_status: "not_generated",
    };
    store.submissions.unshift(sub);
    att.status = "submitted";
    att.submitted_at = nowIso();
    att.submission_id = sub.id;
    const results = asmt.questions.map((q) => ({
      question_id: q.id,
      title: q.title,
      submission_type: q.submission_type,
      language: "python",
      status: "passed",
      tests_total: 2,
      tests_passed: 2,
      marks_available: q.marks,
      marks_awarded: q.marks,
      detail: "Evaluated in preview runner.",
      execution_time: 0.03,
    }));
    const totalAvail = results.reduce((s, r) => s + r.marks_available, 0);
    const totalAward = results.reduce((s, r) => s + (r.marks_awarded || 0), 0);
    att.total_marks_available = totalAvail;
    att.total_marks_awarded = totalAward;
    return json({
      attempt_id: att.id,
      submission_id: sub.id,
      status: "submitted",
      submitted_at: att.submitted_at,
      results,
      total_marks_available: totalAvail,
      total_marks_awarded: totalAward,
      provisional_note: "Provisional marks recorded in preview mode.",
    });
  }

  const attemptSubMatch = route.match(/^\/attempts\/([^/]+)\/submission$/);
  if (method === "GET" && attemptSubMatch) {
    const att = store.attempts.get(attemptSubMatch[1]);
    if (!att) return err("Attempt not found.", 404);
    return json({
      attempt_id: att.id,
      submission_id: att.submission_id ?? null,
      status: att.status,
      total_marks_available: att.total_marks_available ?? null,
      total_marks_awarded: att.total_marks_awarded ?? null,
      execution_results: att.execution_results,
    });
  }

  const attemptGetMatch = route.match(/^\/attempts\/([^/]+)$/);
  if (method === "GET" && attemptGetMatch) {
    const att = store.attempts.get(attemptGetMatch[1]);
    if (!att) return err("Attempt not found.", 404);
    return json(att);
  }

  // --- Submissions ---
  if (method === "GET" && route === "/submissions") {
    const assessmentId = url.searchParams.get("assessment_id");
    const studentId = url.searchParams.get("student_identifier");
    let rows = store.submissions;
    if (user.role === "student") {
      rows = rows.filter(
        (s) => s.user_id === user.id || s.student_identifier.toLowerCase().includes(user.email.split("@")[0].toLowerCase())
      );
    }
    if (assessmentId) rows = rows.filter((s) => s.assessment_id === assessmentId);
    if (studentId) rows = rows.filter((s) => s.student_identifier.toLowerCase().includes(studentId.toLowerCase()));
    return json(rows);
  }

  if (method === "POST" && route === "/submissions") {
    const form = await req.formData();
    const assessment_id = String(form.get("assessment_id") || store.assessments[0].id);
    const explanation = String(form.get("explanation") || "");
    const proctoring = Number(form.get("proctoring_violation_count") || 0);
    const file = form.get("file");
    let source_code = "# Uploaded Python file\n";
    let original_filename = "submission.py";
    if (file && typeof file !== "string") {
      original_filename = file.name || "submission.py";
      source_code = await file.text();
    }
    const asmt = store.assessments.find((a) => a.id === assessment_id) ?? store.assessments[0];
    const parsed = parsePythonSummary(source_code);
    const sub: Submission & { user_id?: string | null } = {
      id: newId("sub"),
      assessment_id: asmt.id,
      assessment_title: asmt.title,
      user_id: user.id,
      student_identifier: `${user.name} (${user.email})`,
      original_filename,
      source_code,
      explanation,
      artifact_summary: parsed.ast,
      identified_concepts: [],
      ai_summary: null,
      submitted_at: nowIso(),
      analysis_status: "pending",
      is_demo_sample: false,
      viva_status: "not_started",
      practical_status: "not_started",
      evidence_status: "not_generated",
      proctoring_violation_count: proctoring,
      proctoring_flagged: proctoring >= 2,
      proctoring_suspended: false,
    };
    store.submissions.unshift(sub);
    return json(sub, 201);
  }

  const subAnalyzeMatch = route.match(/^\/submissions\/([^/]+)\/analyze$/);
  if (method === "POST" && subAnalyzeMatch) {
    const sub = store.submissions.find((s) => s.id === subAnalyzeMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    const parsed = parsePythonSummary(sub.source_code);
    sub.artifact_summary = parsed.ast;

    try {
      const geminiResult = await analyzeSubmissionWithGemini(
        sub.original_filename,
        sub.source_code,
        sub.explanation,
        parsed.ast
      );
      sub.ai_summary = geminiResult.ai_summary;
      sub.identified_concepts = geminiResult.identified_concepts;
      sub.analysis_status = "completed";
      return json({
        submission_id: sub.id,
        analysis_status: "completed",
        ast_summary: parsed.ast,
        ai_summary: geminiResult.ai_summary,
        identified_concepts: geminiResult.identified_concepts,
        llm_source: "llm_enhanced",
        provider: "gemini",
        model: getGeminiModelName(),
      });
    } catch (e) {
      const status = e instanceof GeminiConfigError ? e.status : 502;
      const code = e instanceof GeminiConfigError ? e.code : "GEMINI_UPSTREAM_ERROR";
      const detail =
        e instanceof Error
          ? e.message
          : "Live Gemini code analysis failed.";
      return NextResponse.json(
        {
          detail,
          error_code: code,
          ast_summary: parsed.ast,
          analysis_status: sub.analysis_status,
        },
        { status }
      );
    }
  }

  const subTimelineMatch = route.match(/^\/submissions\/([^/]+)\/timeline$/);
  if (method === "GET" && subTimelineMatch) {
    const sub = store.submissions.find((s) => s.id === subTimelineMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    return json(buildSubmissionTimeline(sub));
  }

  const subProctorMatch = route.match(/^\/submissions\/([^/]+)\/proctoring$/);
  if (method === "POST" && subProctorMatch) {
    const sub = store.submissions.find((s) => s.id === subProctorMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    sub.proctoring_violation_count = (sub.proctoring_violation_count ?? 0) + 1;
    sub.proctoring_flagged = sub.proctoring_violation_count >= 2;
    sub.proctoring_suspended = sub.proctoring_violation_count >= 5;
    if (sub.proctoring_flagged) sub.proctoring_flagged_at = nowIso();
    if (sub.proctoring_suspended) sub.proctoring_suspended_at = nowIso();
    return json({
      violation_count: sub.proctoring_violation_count,
      flagged: sub.proctoring_flagged,
      suspended: sub.proctoring_suspended,
    });
  }

  const subMatch = route.match(/^\/submissions\/([^/]+)$/);
  if (method === "GET" && subMatch) {
    const sub = store.submissions.find((s) => s.id === subMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    return json(sub);
  }

  // --- Viva ---
  const vivaStartMatch = route.match(/^\/viva\/([^/]+)\/start$/);
  if (method === "POST" && vivaStartMatch) {
    const sub = store.submissions.find((s) => s.id === vivaStartMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    const existing = store.vivaSessions.get(sub.id);
    if (existing) {
      return json(existing);
    }
    if (!sub.artifact_summary) {
      const parsed = parsePythonSummary(sub.source_code);
      sub.artifact_summary = parsed.ast;
    }
    try {
      const questions = await generateVivaQuestionsWithGemini(
        sub.id,
        sub.original_filename,
        sub.source_code,
        sub.explanation,
        sub.artifact_summary,
        sub.identified_concepts ?? []
      );
      const sess: VivaSession = {
        id: newId("viva"),
        submission_id: sub.id,
        questions,
        answers: [],
        followups: [],
        current_question_index: 0,
        pending_followup: null,
        session_status: "in_progress",
        llm_source: "llm_enhanced",
        generation_metadata: {
          source: "gemini",
          provider: "gemini",
          provider_configured: true,
          provider_available: true,
          question_count: questions.length,
          generated_at: nowIso(),
        },
        created_at: nowIso(),
      };
      store.vivaSessions.set(sub.id, sess);
      sub.viva_status = "in_progress";
      return json(sess);
    } catch (e) {
      const status = e instanceof GeminiConfigError ? e.status : 502;
      const code = e instanceof GeminiConfigError ? e.code : "GEMINI_UPSTREAM_ERROR";
      const detail =
        e instanceof Error ? e.message : "Failed to generate Gemini viva questions.";
      return err(detail, status, code);
    }
  }

  const vivaAnswerMatch = route.match(/^\/viva\/([^/]+)\/answer$/);
  if (method === "POST" && vivaAnswerMatch) {
    const sessionId = vivaAnswerMatch[1];
    const sess = Array.from(store.vivaSessions.values()).find((s) => s.id === sessionId);
    if (!sess) return err("Viva session not found.", 404);
    const body = await req.json().catch(() => ({}));
    const sub = store.submissions.find((s) => s.id === sess.submission_id);
    if (!sub) return err("Submission not found.", 404);

    const questionId = String(body.question_id);
    const answerText = String(body.answer_text || "").trim();
    const isFollowup = Boolean(body.is_followup);
    const currentQ = sess.questions.find((q) => q.id === questionId) ?? sess.questions[sess.current_question_index];
    if (!currentQ) return err("Active viva question not found.", 400);
    if (answerText.length < 2) return err("Please write a more complete answer.", 400);

    try {
      const priorForQ = sess.answers.filter((a) => a.question_id === currentQ.id);
      const evaluation = await evaluateVivaAnswerWithGemini(
        sub.source_code,
        currentQ,
        answerText,
        priorForQ,
        isFollowup
      );

      sess.answers.push({
        question_id: currentQ.id,
        answer_text: answerText,
        is_followup: isFollowup,
        demonstrates_understanding: evaluation.demonstrates_understanding,
        assessment_note: evaluation.assessment_note,
        evaluation_source: "gemini",
        confidence: evaluation.confidence,
        evidence: evaluation.evidence,
        submitted_at: nowIso(),
      });

      if (isFollowup && sess.pending_followup) {
        const fu = sess.followups.find(
          (f) => f.question_id === currentQ.id && !f.answered
        );
        if (fu) fu.answered = true;
        sess.pending_followup = null;
      }

      if (evaluation.needs_followup && evaluation.followup_question) {
        const fuEntry = {
          question_id: currentQ.id,
          followup_question: evaluation.followup_question,
          answered: false,
          created_at: nowIso(),
        };
        sess.followups.push(fuEntry);
        sess.pending_followup = fuEntry;
        return json({
          session: sess,
          needs_followup: true,
          followup_question: evaluation.followup_question,
          assessment_note: evaluation.assessment_note,
          advance_to_next: false,
          session_completed: false,
        });
      }

      sess.pending_followup = null;
      sess.current_question_index = Math.min(sess.questions.length, sess.current_question_index + 1);
      const completed = sess.current_question_index >= sess.questions.length;
      if (completed) {
        sess.session_status = "completed";
        sub.viva_status = "completed";
      }
      return json({
        session: sess,
        needs_followup: false,
        followup_question: null,
        assessment_note: evaluation.assessment_note,
        advance_to_next: !completed,
        session_completed: completed,
      });
    } catch (e) {
      const status = e instanceof GeminiConfigError ? e.status : 502;
      const code = e instanceof GeminiConfigError ? e.code : "GEMINI_UPSTREAM_ERROR";
      const detail =
        e instanceof Error ? e.message : "Failed to evaluate viva answer with Gemini.";
      return err(detail, status, code);
    }
  }

  const vivaGetMatch = route.match(/^\/viva\/([^/]+)$/);
  if (method === "GET" && vivaGetMatch) {
    const sess = store.vivaSessions.get(vivaGetMatch[1]);
    if (!sess) return err("Viva not started yet.", 404);
    return json(sess);
  }

  // --- Practical ---
  const pracGenMatch = route.match(/^\/practical\/([^/]+)\/generate$/);
  if (method === "POST" && pracGenMatch) {
    const sub = store.submissions.find((s) => s.id === pracGenMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    const task: PracticalTask = {
      id: newId("prac"),
      submission_id: sub.id,
      task_description: `Modify ${sub.original_filename} to guard against empty/invalid inputs and verify expected output.`,
      task_type: "modification",
      original_code: sub.source_code,
      test_summary: [
        "Validates base case and empty input",
        "Preserves core algorithmic output",
        "Executes cleanly without unhandled exceptions",
      ],
      llm_source: "demo_cache",
      validation_status: "validated",
      created_at: nowIso(),
    };
    store.practicalTasks.set(sub.id, task);
    store.practicalRuns.set(task.id, []);
    sub.practical_status = "attempted";
    return json(task);
  }

  const pracRunMatch = route.match(/^\/practical\/([^/]+)\/run$/);
  if (method === "POST" && pracRunMatch) {
    const taskId = pracRunMatch[1];
    const task = Array.from(store.practicalTasks.values()).find((t) => t.id === taskId);
    if (!task) return err("Practical task not found.", 404);
    const run: PracticalRun = {
      id: newId("run"),
      practical_task_id: task.id,
      execution_status: "completed",
      exit_code: 0,
      stdout: "3/3 verification tests passed in preview runner.\n",
      stderr: "",
      execution_time: 0.04,
      passed: true,
      tests_total: 3,
      tests_passed: 3,
      created_at: nowIso(),
    };
    const existingRuns = store.practicalRuns.get(task.id) ?? [];
    existingRuns.unshift(run);
    store.practicalRuns.set(task.id, existingRuns);
    const sub = store.submissions.find((s) => s.id === task.submission_id);
    if (sub) {
      sub.practical_status = "passed";
      sub.practical_latest_run_at = run.created_at;
    }
    return json(run);
  }

  const pracRunsListMatch = route.match(/^\/practical\/([^/]+)\/runs$/);
  if (method === "GET" && pracRunsListMatch) {
    return json(store.practicalRuns.get(pracRunsListMatch[1]) ?? []);
  }

  const pracGetMatch = route.match(/^\/practical\/([^/]+)$/);
  if (method === "GET" && pracGetMatch) {
    const task = store.practicalTasks.get(pracGetMatch[1]);
    if (!task) return err("Practical task not generated.", 404);
    return json(task);
  }

  // --- Evidence ---
  const evGenMatch = route.match(/^\/evidence\/([^/]+)\/generate$/);
  if (method === "POST" && evGenMatch) {
    const sub = store.submissions.find((s) => s.id === evGenMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    const asmt = store.assessments.find((a) => a.id === sub.assessment_id) ?? store.assessments[0];
    const report = buildEvidenceReport(sub, asmt, "pending", "");
    store.evidenceReports.set(sub.id, report);
    sub.evidence_status = "pending";
    sub.evidence_created_at = report.created_at;
    sub.evidence_updated_at = report.updated_at;
    return json(report);
  }

  const evReviewMatch = route.match(/^\/evidence\/([^/]+)\/review$/);
  if (method === "PATCH" && evReviewMatch) {
    const sub = store.submissions.find((s) => s.id === evReviewMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    let report = store.evidenceReports.get(sub.id);
    if (!report) {
      const asmt = store.assessments.find((a) => a.id === sub.assessment_id) ?? store.assessments[0];
      report = buildEvidenceReport(sub, asmt, "pending", "");
      store.evidenceReports.set(sub.id, report);
    }
    const body = await req.json().catch(() => ({}));
    report.faculty_decision = {
      overall_decision: body.overall_decision || "approved",
      reviewer_note: String(body.reviewer_note || ""),
      strengths: Array.isArray(body.strengths) ? body.strengths : report.faculty_decision.strengths,
      improvements: Array.isArray(body.improvements) ? body.improvements : report.faculty_decision.improvements,
      reviewed_at: nowIso(),
    };
    if (Array.isArray(body.criterion_overrides)) {
      for (const ov of body.criterion_overrides) {
        const target = report.rubric_results.find((r) => r.criterion_name === ov.criterion_name);
        if (target) {
          target.faculty_override_status = ov.override_status;
          target.faculty_override_reason = ov.override_reason;
        }
      }
    }
    report.updated_at = nowIso();
    sub.evidence_status = report.faculty_decision.overall_decision;
    sub.evidence_reviewed_at = nowIso();
    sub.evidence_updated_at = nowIso();
    return json(report);
  }

  const evGetMatch = route.match(/^\/evidence\/([^/]+)$/);
  if (method === "GET" && evGetMatch) {
    const sub = store.submissions.find((s) => s.id === evGetMatch[1]);
    if (!sub) return err("Submission not found.", 404);
    let report = store.evidenceReports.get(sub.id);
    if (!report) {
      const asmt = store.assessments.find((a) => a.id === sub.assessment_id) ?? store.assessments[0];
      report = buildEvidenceReport(sub, asmt, "pending", "");
      store.evidenceReports.set(sub.id, report);
    }
    return json(report);
  }

  // --- Analytics & Intelligence ---
  if (method === "GET" && route === "/analytics/student/me") {
    return json(buildStudentPerformance(user));
  }

  const anAsmtMatch = route.match(/^\/analytics\/assessment\/([^/]+)$/);
  if (method === "GET" && anAsmtMatch) {
    const asmt = store.assessments.find((a) => a.id === anAsmtMatch[1]);
    if (!asmt) return err("Assessment not found.", 404);
    return json(buildAssessmentAnalytics(asmt));
  }

  if (method === "GET" && route === "/analytics/compare") {
    const ids = url.searchParams.getAll("student_identifier");
    return json(ids.map((id) => buildStudentPerformance(null, id)));
  }

  if (method === "GET" && route === "/intelligence/questions") {
    return json(buildQuestionBank(url.searchParams.get("assessment_id") || undefined));
  }

  // --- Students ---
  if (method === "GET" && route === "/students") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const status = url.searchParams.get("status");
    let rows = store.users.filter((u) => u.role === "student").map(toStudent);
    if (status) rows = rows.filter((s) => s.status === status);
    if (q) {
      rows = rows.filter((s) =>
        [s.name, s.email, s.student_number].filter(Boolean).join(" ").toLowerCase().includes(q)
      );
    }
    return json(rows);
  }

  if (method === "POST" && route === "/students/bulk") {
    const body = await req.json().catch(() => ({}));
    const list = Array.isArray(body.students) ? body.students : [];
    const created: { id: string; name: string; email: string; student_number?: string | null; temporary_password: string }[] = [];
    const skipped: { email: string; reason: string }[] = [];
    for (const item of list) {
      const email = String(item.email || "").trim().toLowerCase();
      if (store.users.some((u) => u.email.toLowerCase() === email)) {
        skipped.push({ email, reason: "Email already exists" });
        continue;
      }
      const tempPw = `Temp-${Math.random().toString(36).slice(2, 8)}A1`;
      const stu: StoredUser = {
        id: newId("user"),
        name: String(item.name || "Student").trim(),
        email,
        role: "student",
        status: "active",
        university_id: store.universities[0].id,
        university_name: store.universities[0].name,
        student_number: item.student_number || null,
        created_at: nowIso(),
        activated_at: nowIso(),
        passwordHash: hashSecret(tempPw),
      };
      store.users.push(stu);
      created.push({
        id: stu.id,
        name: stu.name,
        email: stu.email,
        student_number: stu.student_number,
        temporary_password: tempPw,
      });
    }
    addAudit(user, "students.bulk_imported", "student", null, `${created.length} student(s)`, body.reason || null);
    return json({ created, skipped });
  }

  const stuStatusMatch = route.match(/^\/students\/([^/]+)\/status$/);
  if (method === "PATCH" && stuStatusMatch) {
    const body = await req.json().catch(() => ({}));
    const stu = store.users.find((u) => u.id === stuStatusMatch[1] && u.role === "student");
    if (!stu) return err("Student not found.", 404);
    stu.status = body.status === "suspended" ? "suspended" : "active";
    addAudit(
      user,
      stu.status === "suspended" ? "student.suspended" : "student.reactivated",
      "student",
      stu.id,
      stu.email,
      body.reason || null
    );
    return json(toStudent(stu));
  }

  const stuDetailMatch = route.match(/^\/students\/([^/]+)$/);
  if (method === "GET" && stuDetailMatch) {
    const stu = store.users.find((u) => u.id === stuDetailMatch[1] && u.role === "student");
    if (!stu) return err("Student not found.", 404);
    const detail: StudentDetail = {
      ...toStudent(stu),
      activated_at: stu.activated_at ?? null,
      activity: store.submissions
        .filter((s) => s.user_id === stu.id || s.student_identifier.toLowerCase().includes(stu.email.split("@")[0].toLowerCase()))
        .map((s) => ({
          submission_id: s.id,
          assessment_id: s.assessment_id,
          assessment_title: s.assessment_title,
          original_filename: s.original_filename,
          submitted_at: s.submitted_at,
          analysis_status: s.analysis_status,
          viva_status: s.viva_status,
          practical_status: s.practical_status,
          evidence_decision: s.evidence_status,
          provisional_mark: store.evidenceReports.get(s.id)?.provisional_mark ?? null,
        })),
    };
    return json(detail);
  }

  // --- Admin ---
  if (method === "GET" && route === "/admin/overview") {
    return json(buildAdminOverview());
  }

  if (method === "GET" && route === "/admin/teachers") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const status = url.searchParams.get("status");
    const dept = url.searchParams.get("department");
    let rows = store.users.filter((u) => u.role === "faculty").map(toTeacher);
    if (status) rows = rows.filter((t) => t.status === status);
    if (dept) rows = rows.filter((t) => t.department === dept);
    if (q) {
      rows = rows.filter((t) =>
        [t.name, t.email, t.department].filter(Boolean).join(" ").toLowerCase().includes(q)
      );
    }
    return json(rows);
  }

  const teacherStatusMatch = route.match(/^\/admin\/teachers\/([^/]+)\/status$/);
  if (method === "PATCH" && teacherStatusMatch) {
    const body = await req.json().catch(() => ({}));
    const t = store.users.find((u) => u.id === teacherStatusMatch[1] && u.role === "faculty");
    if (!t) return err("Faculty account not found.", 404);
    t.status = body.status === "suspended" ? "suspended" : "active";
    addAudit(
      user,
      t.status === "suspended" ? "teacher.suspended" : "teacher.reactivated",
      "teacher",
      t.id,
      t.email,
      body.reason || null
    );
    return json(toTeacher(t));
  }

  const teacherGetMatch = route.match(/^\/admin\/teachers\/([^/]+)$/);
  if (method === "GET" && teacherGetMatch) {
    const t = store.users.find((u) => u.id === teacherGetMatch[1] && u.role === "faculty");
    if (!t) return err("Faculty account not found.", 404);
    return json(toTeacher(t));
  }

  if (method === "GET" && route === "/admin/analytics") {
    return json(buildInstitutionAnalytics());
  }

  if (method === "GET" && route === "/admin/system-status") {
    return json(getSystemStatus());
  }

  if (method === "GET" && route === "/admin/audit") {
    const action = url.searchParams.get("action");
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const limit = Number(url.searchParams.get("limit") || 20);
    const skip = Number(url.searchParams.get("skip") || 0);
    let rows = store.auditLog;
    if (action) rows = rows.filter((a) => a.action === action);
    if (q) {
      rows = rows.filter((a) =>
        [a.actor_name, a.actor_email, a.target_label, a.reason, a.action]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q)
      );
    }
    return json(rows.slice(skip, skip + limit));
  }

  return err(`Endpoint ${method} ${route} not implemented in preview backend.`, 404);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
