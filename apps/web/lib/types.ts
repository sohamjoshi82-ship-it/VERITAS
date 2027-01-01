export type UserRole = "faculty" | "student" | "admin";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: string;
  university_id?: string | null;
  university_name?: string | null;
  student_number?: string | null;
  department?: string | null;
  created_at: string;
  activated_at?: string | null;
  last_login_at?: string | null;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

export interface University {
  id: string;
  name: string;
  domain?: string | null;
}

export type InvitationStatus = "pending" | "accepted" | "expired" | "revoked";
export type ServiceState = "operational" | "degraded" | "down" | "not_configured";

export interface InvitationSummary {
  id: string;
  role: string;
  name?: string | null;
  email?: string | null;
  department?: string | null;
  issuer_name?: string | null;
  university_id?: string | null;
  university_name?: string | null;
  status: InvitationStatus;
  expires_at: string;
  created_at: string;
  accepted_at?: string | null;
  revoked_at?: string | null;
  revoke_reason?: string | null;
}

export interface InvitationCreated extends InvitationSummary {
  token: string;
}

export interface Invitation {
  id: string;
  token?: string;
  role: string;
  name?: string | null;
  department?: string | null;
  university_id?: string | null;
  university_name?: string | null;
  email?: string | null;
  status: InvitationStatus;
  expires_at: string;
  used?: boolean;
  created_at: string;
  accepted_at?: string | null;
  revoked_at?: string | null;
  revoke_reason?: string | null;
}

export interface DashboardCounts {
  students: number;
  students_active: number;
  students_suspended: number;
  teachers: number;
  teachers_active: number;
  teachers_suspended: number;
  pending_invitations: number;
  assessments: number;
  submissions: number;
  reviews_pending: number;
}

export interface AdminActivityItem {
  kind: "account" | "invitation" | "action" | string;
  label: string;
  detail?: string | null;
  occurred_at: string;
}

export interface ServiceHealth {
  key: string;
  label: string;
  status: ServiceState;
  detail?: string | null;
  remediation?: string | null;
  response_ms?: number | null;
  checked_at?: string | null;
}

export interface AdminOverview {
  institution_name?: string | null;
  counts: DashboardCounts;
  recent_activity: AdminActivityItem[];
  services: ServiceHealth[];
  generated_at: string;
}

export interface Teacher {
  id: string;
  name: string;
  email: string;
  department?: string | null;
  status: string;
  university_id?: string | null;
  university_name?: string | null;
  assessments_owned: number;
  assigned_courses: string[];
  created_at: string;
  last_login_at?: string | null;
}

export interface AuditEntry {
  id: string;
  action: string;
  target_type: string;
  target_id?: string | null;
  target_label?: string | null;
  reason?: string | null;
  actor_id?: string | null;
  actor_name?: string | null;
  actor_email?: string | null;
  actor_role?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface RubricOutcome {
  criterion_name: string;
  supported: number;
  partial: number;
  needs_review: number;
  total: number;
}

export interface EngagementItem {
  assessment_id: string;
  assessment_title: string;
  submissions: number;
  students: number;
  viva_completed: number;
}

export interface TeacherWorkload {
  teacher_id: string;
  teacher_name: string;
  assessments_owned: number;
  submissions_in_owned: number;
  last_active_at?: string | null;
}

export interface ReviewStatusSummary {
  pending: number;
  approved: number;
  overridden: number;
  needs_followup: number;
}

export interface InstitutionAnalytics {
  date_from?: string | null;
  date_to?: string | null;
  assessment_id?: string | null;
  department?: string | null;
  total_students: number;
  total_teachers: number;
  total_assessments: number;
  total_submissions: number;
  submission_completion_rate: number;
  viva_completion_rate: number;
  practical_completion_rate: number;
  review_turnaround_hours?: number | null;
  rubric_outcomes: RubricOutcome[];
  student_engagement: EngagementItem[];
  teacher_workload: TeacherWorkload[];
  review_status: ReviewStatusSummary;
  faculty_approved_reviews: number;
  provisional_note: string;
  generated_at: string;
}

export interface SystemStatusResponse {
  status: "operational" | "degraded" | "down";
  services: ServiceHealth[];
  intelligence?: {
    provider?: string;
    model?: string | null;
    configured?: boolean;
    available?: boolean;
    secondary_provider?: string | null;
    local_provider?: string | null;
    local_model?: string | null;
    local_available?: boolean;
    cloud_student_data_allowed?: boolean;
    task_metrics?: Record<string, {
      requests: number;
      average_latency_ms: number;
      fallbacks: number;
      retries: number;
      cache_hits: number;
      cache_hit_rate: number;
      logical_requests: number;
      validation_failures: number;
      provider_calls: Record<string, number>;
      provider_models: Record<string, string>;
      last_provider?: string | null;
      last_model?: string | null;
      failures: number;
      input_tokens: number;
      output_tokens: number;
      usage_unavailable: number;
      estimated_cost_usd: number;
      cost_unavailable: number;
      cost_available: number;
    }>;
    request_cache?: { enabled: boolean; entries: number };
  };
  checked_at: string;
}

export interface RubricCriterion {
  name: string;
  description: string;
  weight?: number | null;
}

export type AssessmentKind = "programming" | "sql" | "theory" | "mixed";
export type QuestionSubmissionType = "code" | "sql" | "theory";

export interface QuestionSample {
  input: string;
  output: string;
  explanation: string;
}

export interface QuestionTestCase {
  name: string;
  stdin: string;
  expected_stdout: string;
  hidden: boolean;
  marks?: number | null;
}

export interface SqlColumnSpec {
  name: string;
  type: string;
  description: string;
}

export interface SqlTableSpec {
  name: string;
  description: string;
  columns: SqlColumnSpec[];
}

export interface SqlQuestionConfig {
  tables: SqlTableSpec[];
  schema_sql: string;
  sample_data_sql: string;
  expected_columns: string[];
  expected_rows: string[][];
  allowed_keywords: string[];
}

export interface AssessmentQuestion {
  id: string;
  title: string;
  statement: string;
  submission_type: QuestionSubmissionType;
  marks: number;
  allowed_languages: string[];
  input_format: string;
  output_format: string;
  constraints: string;
  samples: QuestionSample[];
  test_cases: QuestionTestCase[];
  sql?: SqlQuestionConfig | null;
  expected_answer_notes?: string;
  time_limit_seconds?: number | null;
}

export interface Assessment {
  id: string;
  title: string;
  description: string;
  programming_language: string;
  requirements: string;
  rubric_criteria: RubricCriterion[];
  created_at: string;
  deadline?: string | null;
  status: string;
  submission_count?: number;
  created_by?: string | null;
  created_by_name?: string | null;
  assessment_type: AssessmentKind;
  instructions: string;
  allowed_languages: string[];
  duration_minutes?: number | null;
  questions: AssessmentQuestion[];
  total_marks: number;
}

export interface LanguageInfo {
  id: string;
  label: string;
  monaco_id: string;
  extension: string;
  kind: "interpreted" | "compiled" | "sql";
  starter_code: string;
  notes: string;
  available: boolean;
}

export interface PreviewSample {
  input: string;
  output: string;
  explanation: string;
}

export interface PreviewQuestion {
  id: string;
  title: string;
  statement: string;
  submission_type: string;
  marks: number;
  allowed_languages: string[];
  input_format: string;
  output_format: string;
  constraints: string;
  samples: PreviewSample[];
  visible_tests: { name: string; stdin: string; expected_stdout: string }[];
  hidden_test_count: number;
  sql_tables: SqlTableSpec[];
  sql_schema: string;
  sql_sample_data: string;
}

export interface AttemptAnswer {
  question_id: string;
  language?: string | null;
  code?: string | null;
  query?: string | null;
  text_answer?: string | null;
  updated_at?: string | null;
}

export interface AttemptSummary {
  id: string;
  assessment_id: string;
  status: string;
  started_at: string;
  expires_at?: string | null;
  submitted_at?: string | null;
  seconds_remaining?: number | null;
  answers: AttemptAnswer[];
}

export interface AssessmentPreview {
  id: string;
  title: string;
  description: string;
  instructions: string;
  requirements: string;
  assessment_type: string;
  status: string;
  deadline?: string | null;
  duration_minutes?: number | null;
  rubric_criteria: RubricCriterion[];
  total_marks: number;
  allowed_languages: string[];
  questions: PreviewQuestion[];
  submission_count: number;
  active_attempt?: AttemptSummary | null;
  submitted_attempt_count: number;
  generated_at: string;
}

export interface AttemptStartResponse {
  attempt: AttemptSummary;
  server_time: string;
  resumed: boolean;
}

export interface TestResultItem {
  name: string;
  passed: boolean;
  status: string;
  exit_code: number;
  stdin: string;
  expected_stdout: string;
  actual_stdout: string;
  stderr: string;
}

export interface RunCodeResponse {
  language: string;
  status: string;
  exit_code: number;
  stdout: string;
  stderr: string;
  compile_output: string;
  execution_time: number;
  passed: boolean;
  tests_total: number;
  tests_passed: number;
  test_results: TestResultItem[];
}

export interface RunSqlResponse {
  status: string;
  columns: string[];
  rows: string[][];
  row_count: number;
  truncated: boolean;
  error: string;
  execution_time: number;
  passed?: boolean | null;
  tests_total: number;
  tests_passed: number;
}

export interface QuestionResult {
  question_id: string;
  title: string;
  submission_type: string;
  language?: string | null;
  status: string;
  tests_total: number;
  tests_passed: number;
  marks_available: number;
  marks_awarded?: number | null;
  detail: string;
  execution_time: number;
}

export interface AttemptSubmitResponse {
  attempt_id: string;
  submission_id: string;
  status: string;
  submitted_at: string;
  results: QuestionResult[];
  total_marks_available: number;
  total_marks_awarded: number;
  provisional_note: string;
}

export interface ConceptItem {
  name: string;
  functions: string[];
  line_range: string;
  explanation: string;
}

export interface ASTFunction {
  name: string;
  start_line: number;
  end_line: number;
  parameters: string[];
}

export interface ASTClass {
  name: string;
  start_line: number;
  end_line: number;
  methods: string[];
}

export interface ASTLoop {
  type: string;
  start_line: number;
  end_line: number;
}

export interface ASTConditional {
  start_line: number;
  end_line: number;
  has_else: boolean;
}

export interface ASTSummary {
  valid_syntax: boolean;
  syntax_error?: string | null;
  line_count: number;
  functions: ASTFunction[];
  classes: ASTClass[];
  imports: string[];
  loops: ASTLoop[];
  conditionals: ASTConditional[];
  calls: { name: string; line: number }[];
  returns: { line: number }[];
  concepts: string[];
  // Phase 2 — deeper structural extraction (optional for older records).
  variables?: { name: string; line: number; scope: string }[];
  comprehensions?: { kind: string; start_line: number; end_line: number }[];
  try_blocks?: { start_line: number; end_line: number; handlers: string[] }[];
  call_edges?: { caller: string; callee: string; line: number }[];
  edge_cases?: { kind: string; line: number; detail: string }[];
  recursive_functions?: string[];
  globals?: string[];
  nested_loop_depth?: number;
  max_nesting_depth?: number;
  complexity_score?: number;
}

export interface Submission {
  id: string;
  assessment_id: string;
  assessment_title?: string | null;
  student_identifier: string;
  original_filename: string;
  source_code: string;
  explanation: string;
  artifact_summary?: ASTSummary | null;
  identified_concepts: ConceptItem[];
  ai_summary?: string | null;
  submitted_at: string;
  analysis_status: "pending" | "completed" | "syntax_error" | "failed";
  is_demo_sample: boolean;
  demo_sample_key?: string | null;
  viva_status?: string | null;
  practical_status?: string | null;
  evidence_status?: string | null;
  proctoring_violation_count?: number;
  proctoring_flagged?: boolean;
  proctoring_suspended?: boolean;
  proctoring_flagged_at?: string | null;
  proctoring_suspended_at?: string | null;
  practical_latest_run_at?: string | null;
  evidence_created_at?: string | null;
  evidence_updated_at?: string | null;
  evidence_reviewed_at?: string | null;
}

export interface AnalysisResponse {
  submission_id: string;
  analysis_status: string;
  ast_summary: ASTSummary;
  ai_summary?: string | null;
  identified_concepts: ConceptItem[];
  llm_source: string;
}

export interface SourcePointer {
  function_name?: string | null;
  start_line: number;
  end_line: number;
}

export interface VivaQuestion {
  id: string;
  submission_id: string;
  question_text: string;
  question_type: string;
  category?: string | null;
  source_pointer: SourcePointer;
  related_concept: string;
  difficulty: string;
  evaluation_focus: string;
}

export interface VivaAnswerEntry {
  question_id: string;
  answer_text: string;
  is_followup: boolean;
  demonstrates_understanding?: boolean | null;
  assessment_note?: string | null;
  evaluation_source?: string | null;
  confidence?: number | null;
  evidence?: string[];
  submitted_at: string;
}

export interface VivaFollowupEntry {
  question_id: string;
  followup_question: string;
  answered: boolean;
  created_at: string;
}

export interface VivaSession {
  id: string;
  submission_id: string;
  questions: VivaQuestion[];
  answers: VivaAnswerEntry[];
  followups: VivaFollowupEntry[];
  current_question_index: number;
  pending_followup?: VivaFollowupEntry | null;
  session_status: "in_progress" | "completed";
  llm_source: string;
  generation_metadata?: {
    source?: string;
    provider?: string | null;
    provider_configured?: boolean | null;
    provider_available?: boolean | null;
    question_count?: number;
    generated_at?: string;
  } | null;
  created_at: string;
}

export interface VivaAnswerResponse {
  session: VivaSession;
  needs_followup: boolean;
  followup_question?: string | null;
  assessment_note?: string | null;
  advance_to_next: boolean;
  session_completed: boolean;
}

export interface PracticalTask {
  id: string;
  submission_id: string;
  task_description: string;
  task_type: "modification" | "debugging";
  original_code: string;
  test_summary: string[];
  llm_source: string;
  // "validated" only when the generated tests passed against the task's own reference solution.
  validation_status?: "validated" | "unvalidated";
  created_at: string;
}

export interface PracticalRun {
  id: string;
  practical_task_id: string;
  execution_status: "completed" | "timeout" | "error" | "infrastructure_error";
  exit_code: number;
  stdout: string;
  stderr: string;
  execution_time: number;
  passed: boolean;
  tests_total: number;
  tests_passed: number;
  created_at: string;
}

export type CriterionStatus = "Supported" | "Partial" | "Needs review";

export interface ProctoringEvent {
  event_type: string;
  context: string;
  detail: string;
  occurred_at: string;
}

export interface MarkContribution {
  criterion_name: string;
  status: string;
  weight: number;
  status_factor: number;
  contribution: number;
  counts_toward_mark?: boolean;
}

export interface MarkBreakdown {
  formula: string;
  criteria: MarkContribution[];
  base_mark: number;
  total_weight: number;
  proctoring_penalty: number;
  final_mark: number;
  note: string;
  excluded_criteria?: string[];
}

export interface CriterionEvidence {
  criterion_name: string;
  status: CriterionStatus;
  supporting_code_evidence: string[];
  supporting_viva_evidence: string[];
  practical_execution_evidence: string;
  explanation: string;
  confidence_limitations: string;
  evaluation_source?: string;
  confidence?: number;
  faculty_override_status?: CriterionStatus | null;
  faculty_override_reason?: string | null;
}

export interface EvidenceReport {
  id: string;
  submission_id: string;
  assessment_title?: string | null;
  student_identifier?: string | null;
  original_filename?: string | null;
  rubric_results: CriterionEvidence[];
  overall_summary: string;
  faculty_decision: {
    overall_decision: "approved" | "overridden" | "needs_followup" | "pending";
    reviewer_note: string;
    strengths?: string[];
    improvements?: string[];
    reviewed_at?: string | null;
  };
  llm_source: string;
  proctoring_violation_count?: number;
  proctoring_flagged?: boolean;
  proctoring_suspended?: boolean;
  proctoring_events?: ProctoringEvent[];
  provisional_mark?: number | null;
  proctoring_penalty?: number;
  mark_breakdown?: MarkBreakdown | null;
  created_at: string;
  updated_at: string;
}

export type MasteryLevel = "Strong" | "Developing" | "Needs improvement" | "Insufficient evidence";

export interface ConceptMasteryItem {
  concept: string;
  mastery: MasteryLevel;
  evidence_sources: string[];
  viva_answered: number;
  viva_understood: number;
  detail: string;
}

export interface AssessmentActivityItem {
  submission_id: string;
  assessment_id: string;
  assessment_title?: string | null;
  original_filename?: string | null;
  submitted_at: string;
  analysis_status: string;
  viva_status: string;
  practical_status: string;
  evidence_status: string;
  provisional_mark?: number | null;
  practical_passed: boolean;
  reviewed: boolean;
  reviewer_note: string;
}

export interface RecommendationItem {
  concept: string;
  focus: "strength" | "improve" | "unknown";
  message: string;
  suggested_task: string;
  evidence: string[];
}

export interface StudentPerformance {
  student_identifier?: string | null;
  total_assessments: number;
  started_assessments: number;
  completed_assessments: number;
  pending_assessments: number;
  average_provisional_mark?: number | null;
  viva_completion_rate: number;
  practical_pass_rate: number;
  concept_mastery: ConceptMasteryItem[];
  strengths: ConceptMasteryItem[];
  improvement_areas: ConceptMasteryItem[];
  recent_activity: AssessmentActivityItem[];
  recommendations: RecommendationItem[];
  generated_at: string;
}

export interface AssessmentConceptStat {
  concept: string;
  students_assessed: number;
  students_strong: number;
  mastery_rate: number;
}

export interface CommonMistake {
  criterion: string;
  affected_submissions: number;
  needs_review: number;
  partial: number;
  detail: string;
}

export interface StudentAttentionItem {
  student_identifier: string;
  submission_id: string;
  provisional_mark?: number | null;
  reason: string;
  detail: string;
}

export interface AssessmentAnalytics {
  assessment_id: string;
  assessment_title: string;
  status: string;
  total_students: number;
  submission_count: number;
  completion_rate: number;
  average_provisional_mark?: number | null;
  viva_completion_rate: number;
  practical_completion_rate: number;
  challenging_concepts: AssessmentConceptStat[];
  common_mistakes: CommonMistake[];
  students_requiring_attention: StudentAttentionItem[];
  generated_at: string;
}

export interface Student {
  id: string;
  name: string;
  email: string;
  student_number?: string | null;
  status: string;
  university_id?: string | null;
  university_name?: string | null;
  submission_count: number;
  created_at: string;
  last_login_at?: string | null;
}

export interface StudentActivityEntry {
  submission_id: string;
  assessment_id: string;
  assessment_title?: string | null;
  original_filename?: string | null;
  submitted_at: string;
  analysis_status: string;
  viva_status?: string | null;
  practical_status?: string | null;
  evidence_decision?: string | null;
  provisional_mark?: number | null;
}

export interface StudentDetail extends Student {
  activated_at?: string | null;
  activity: StudentActivityEntry[];
}

export interface StudentBulkCreateResponse {
  created: {
    id: string;
    name: string;
    email: string;
    student_number?: string | null;
    temporary_password: string;
  }[];
  skipped: { email: string; reason: string }[];
}

export interface TimelineEvent {
  event_type: string;
  label: string;
  detail: string;
  status?: string | null;
  occurred_at: string;
}

export interface SubmissionTimeline {
  submission_id: string;
  student_identifier?: string | null;
  assessment_title?: string | null;
  events: TimelineEvent[];
  generated_at: string;
}

export interface QuestionQualityItem {
  concept: string;
  question_type: string;
  difficulty: string;
  times_generated: number;
  times_answered: number;
  answer_rate: number;
  understanding_rate: number;
  followups_required: number;
  followup_rate: number;
  avg_answer_length: number;
  quality_score: number;
  quality_label: "strong" | "fair" | "weak" | "unanswered" | string;
  notes: string[];
}

export interface QuestionBankResponse {
  assessment_id?: string | null;
  assessment_title?: string | null;
  total_questions: number;
  total_submissions: number;
  items: QuestionQualityItem[];
  generated_at: string;
}

