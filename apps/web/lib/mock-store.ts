import crypto from "crypto";
import type {
  AdminOverview,
  Assessment,
  AssessmentAnalytics,
  AssessmentPreview,
  AssessmentQuestion,
  ASTSummary,
  AttemptSummary,
  AuditEntry,
  AuthUser,
  ConceptItem,
  EvidenceReport,
  InstitutionAnalytics,
  InvitationCreated,
  InvitationSummary,
  LanguageInfo,
  PracticalRun,
  PracticalTask,
  QuestionBankResponse,
  Student,
  StudentDetail,
  StudentPerformance,
  Submission,
  SubmissionTimeline,
  SystemStatusResponse,
  Teacher,
  University,
  VivaQuestion,
  VivaSession,
} from "./types";

interface StoredUser extends AuthUser {
  passwordHash: string;
}

interface StoredInvitation extends InvitationSummary {
  tokenHash: string;
}

interface StoredAttempt extends AttemptSummary {
  user_id: string;
  submission_id?: string | null;
  total_marks_available?: number | null;
  total_marks_awarded?: number | null;
  execution_results: Record<string, unknown>[];
}

interface MockState {
  universities: University[];
  users: StoredUser[];
  tokens: Map<string, string>;
  invitations: StoredInvitation[];
  assessments: Assessment[];
  submissions: (Submission & { user_id?: string | null })[];
  vivaSessions: Map<string, VivaSession>;
  practicalTasks: Map<string, PracticalTask>;
  practicalRuns: Map<string, PracticalRun[]>;
  evidenceReports: Map<string, EvidenceReport>;
  attempts: Map<string, StoredAttempt>;
  auditLog: AuditEntry[];
}

function hashSecret(val: string): string {
  return crypto.createHash("sha256").update(val).digest("hex");
}

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(6).toString("hex")}`;
}

function nowIso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function publicUser(u: StoredUser): AuthUser {
  const { passwordHash: _, ...rest } = u;
  return rest;
}

const SAMPLE_A_CODE = `def find_first(arr, target):
    left = 0
    right = len(arr) - 1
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
    left = 0
    right = len(arr) - 1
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
    last = find_last(arr, target)
    return last - first + 1
`;

const SAMPLE_B_CODE = `from collections import OrderedDict


class LRUCache:
    def __init__(self, capacity: int):
        if capacity <= 0:
            raise ValueError("Capacity must be positive")
        self.capacity = capacity
        self.cache = OrderedDict()

    def get(self, key: int) -> int:
        if key not in self.cache:
            return -1
        self.cache.move_to_end(key)
        return self.cache[key]

    def put(self, key: int, value: int) -> None:
        if key in self.cache:
            self.cache.move_to_end(key)
            self.cache[key] = value
            return
        if len(self.cache) >= self.capacity:
            self.cache.popitem(last=False)
        self.cache[key] = value
`;

const SAMPLE_C_CODE = `import heapq


def shortest_paths(graph, start):
    distances = {node: float("inf") for node in graph}
    distances[start] = 0
    heap = [(0, start)]

    while heap:
        current_dist, node = heapq.heappop(heap)
        if current_dist > distances[node]:
            continue
        for neighbor, weight in graph.get(node, []):
            candidate = current_dist + weight
            if candidate < distances.get(neighbor, float("inf")):
                distances[neighbor] = candidate
                heapq.heappush(heap, (candidate, neighbor))

    return distances
`;

export function parsePythonSummary(source: string): {
  ast: ASTSummary;
  concepts: ConceptItem[];
  summary: string;
} {
  const lines = source.split("\n");
  const functions: ASTSummary["functions"] = [];
  const classes: ASTSummary["classes"] = [];
  const imports: string[] = [];
  const loops: ASTSummary["loops"] = [];
  const conditionals: ASTSummary["conditionals"] = [];
  const returns: ASTSummary["returns"] = [];
  const conceptsSet = new Set<string>();

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    const lineNo = idx + 1;
    const fnMatch = trimmed.match(/^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/);
    if (fnMatch) {
      functions.push({
        name: fnMatch[1],
        start_line: lineNo,
        end_line: Math.min(lines.length, lineNo + 10),
        parameters: fnMatch[2]
          .split(",")
          .map((p) => p.split(":")[0].split("=")[0].trim())
          .filter(Boolean),
      });
    }
    const clsMatch = trimmed.match(/^class\s+([A-Za-z_]\w*)/);
    if (clsMatch) {
      classes.push({
        name: clsMatch[1],
        start_line: lineNo,
        end_line: Math.min(lines.length, lineNo + 15),
        methods: [],
      });
      conceptsSet.add("Object-Oriented Design");
    }
    if (trimmed.startsWith("import ") || trimmed.startsWith("from ")) {
      imports.push(trimmed);
    }
    if (trimmed.startsWith("while ") || trimmed.startsWith("for ")) {
      loops.push({
        type: trimmed.startsWith("while ") ? "while" : "for",
        start_line: lineNo,
        end_line: Math.min(lines.length, lineNo + 5),
      });
      conceptsSet.add("Iteration & Loop Invariants");
    }
    if (trimmed.startsWith("if ") || trimmed.startsWith("elif ")) {
      conditionals.push({
        start_line: lineNo,
        end_line: Math.min(lines.length, lineNo + 2),
        has_else: trimmed.startsWith("elif ") || line.includes("else:"),
      });
      conceptsSet.add("Conditional Branching & Edge Cases");
    }
    if (trimmed.startsWith("return")) {
      returns.push({ line: lineNo });
    }
  });

  if (source.includes("OrderedDict") || source.includes("heapq")) {
    conceptsSet.add("Standard Library Data Structures");
  }
  if (source.includes("mid =") || source.includes("left <= right")) {
    conceptsSet.add("Binary Search");
  }
  if (source.includes("heapq.heappop")) {
    conceptsSet.add("Shortest Path & Priority Queue");
  }
  if (conceptsSet.size === 0) {
    conceptsSet.add("Modular Decomposition");
  }

  const concepts = Array.from(conceptsSet).map((name) => ({
    name,
    functions: functions.slice(0, 3).map((f) => f.name),
    line_range: `L1–L${Math.max(1, lines.length)}`,
    explanation: `Static structural inspection detected ${name.toLowerCase()} patterns in the submitted code.`,
  }));

  const ast: ASTSummary = {
    valid_syntax: true,
    syntax_error: null,
    line_count: lines.length,
    functions,
    classes,
    imports,
    loops,
    conditionals,
    calls: [],
    returns,
    concepts: Array.from(conceptsSet),
    nested_loop_depth: loops.length > 1 ? 2 : loops.length,
    max_nesting_depth: Math.min(3, loops.length + (conditionals.length > 0 ? 1 : 0)),
    complexity_score: Math.max(1, functions.length + loops.length * 2 + conditionals.length),
  };

  return {
    ast,
    concepts,
    summary: `Parsed ${lines.length} line(s) containing ${functions.length} function(s), ${classes.length} class(es), and ${loops.length} loop(s). Key concepts identified: ${Array.from(conceptsSet).join(", ")}.`,
  };
}

function createInitialState(): MockState {
  const university: University = {
    id: "uni-northgate",
    name: "Northgate University",
    domain: "university.edu",
  };

  const admin: StoredUser = {
    id: "user-admin",
    name: "Institutional Admin",
    email: "admin@university.edu",
    role: "admin",
    status: "active",
    university_id: university.id,
    university_name: university.name,
    department: "Academic Administration",
    created_at: nowIso(-86400_000 * 120),
    activated_at: nowIso(-86400_000 * 120),
    last_login_at: nowIso(-3600_000 * 2),
    passwordHash: hashSecret("Admin@12345"),
  };

  const faculty: StoredUser = {
    id: "user-faculty",
    name: "Dr. Morgan Faculty",
    email: "faculty@university.edu",
    role: "faculty",
    status: "active",
    university_id: university.id,
    university_name: university.name,
    department: "Computer Science",
    created_at: nowIso(-86400_000 * 90),
    activated_at: nowIso(-86400_000 * 90),
    last_login_at: nowIso(-3600_000 * 5),
    passwordHash: hashSecret("Faculty@12345"),
  };

  const students: StoredUser[] = [
    {
      id: "user-alex",
      name: "Alex Chen",
      email: "alex.chen@university.edu",
      role: "student",
      status: "active",
      university_id: university.id,
      university_name: university.name,
      student_number: "S-2001",
      created_at: nowIso(-86400_000 * 60),
      activated_at: nowIso(-86400_000 * 60),
      last_login_at: nowIso(-3600_000 * 6),
      passwordHash: hashSecret("Student@12345"),
    },
    {
      id: "user-priya",
      name: "Priya Nair",
      email: "priya.nair@university.edu",
      role: "student",
      status: "active",
      university_id: university.id,
      university_name: university.name,
      student_number: "S-2002",
      created_at: nowIso(-86400_000 * 58),
      activated_at: nowIso(-86400_000 * 58),
      last_login_at: nowIso(-3600_000 * 12),
      passwordHash: hashSecret("Student@12345"),
    },
    {
      id: "user-jordan",
      name: "Jordan Lee",
      email: "jordan.lee@university.edu",
      role: "student",
      status: "active",
      university_id: university.id,
      university_name: university.name,
      student_number: "S-2003",
      created_at: nowIso(-86400_000 * 55),
      activated_at: nowIso(-86400_000 * 55),
      last_login_at: nowIso(-3600_000 * 30),
      passwordHash: hashSecret("Student@12345"),
    },
  ];

  const a1: Assessment = {
    id: "asmt-cs201",
    title: "CS201: Algorithms & Data Structures Verification",
    description:
      "Implement an algorithmic Python module with clear time/space complexity and be prepared to explain edge cases, data structure choices, and modify your code during practical verification.",
    programming_language: "python",
    requirements:
      "1. Implement core algorithm in clean Python functions.\n2. Handle empty or edge-case inputs safely.\n3. Document your design choices in the written explanation.",
    rubric_criteria: [
      {
        name: "Algorithmic Logic & Correctness",
        description:
          "Demonstrates accurate understanding of control flow, base cases, and edge-case behavior.",
        weight: 30,
      },
      {
        name: "Data Structure & Complexity Reasoning",
        description:
          "Explains why chosen data structures and time/space trade-offs are appropriate.",
        weight: 25,
      },
      {
        name: "Practical Code Modification",
        description:
          "Successfully adapts and verifies the submitted code under new requirements in the sandbox.",
        weight: 30,
      },
      {
        name: "Code Structure & Clarity",
        description:
          "Written explanation aligns with actual code structure, modularity, and naming.",
        weight: 15,
      },
    ],
    created_at: nowIso(-86400_000 * 21),
    deadline: nowIso(86400_000 * 14),
    status: "published",
    created_by: faculty.id,
    created_by_name: faculty.name,
    assessment_type: "programming",
    instructions:
      "Submit clean Python code and complete the code-grounded AI viva followed by the practical verification task.",
    allowed_languages: ["python"],
    duration_minutes: 60,
    questions: [
      {
        id: "q-cs201-1",
        title: "Range Counting with Binary Search",
        statement:
          "Given a sorted array of integers and a target value, implement `find_first`, `find_last`, and `count_occurrences` in O(log n) time.",
        submission_type: "code",
        marks: 100,
        allowed_languages: ["python"],
        input_format: "Sorted integer array and integer target.",
        output_format: "Integer index or count.",
        constraints: "0 <= len(arr) <= 10^5",
        samples: [
          {
            input: "arr = [1, 2, 2, 2, 5], target = 2",
            output: "3",
            explanation: "Indices 1, 2, and 3 contain the target value 2.",
          },
        ],
        test_cases: [
          {
            name: "Multiple occurrences",
            stdin: "1 2 2 2 5\n2",
            expected_stdout: "3",
            hidden: false,
            marks: 50,
          },
          {
            name: "Missing target",
            stdin: "1 2 3 4 5\n9",
            expected_stdout: "0",
            hidden: true,
            marks: 50,
          },
        ],
      },
    ],
    total_marks: 100,
  };

  const a2: Assessment = {
    id: "asmt-cs202",
    title: "CS202: Data Structures Practical Verification",
    description:
      "Build and verify a data-structure implementation, then defend your design and complexity trade-offs during the viva.",
    programming_language: "python",
    requirements:
      "1. Implement the data structure with correct invariants.\n2. Justify every complexity claim in your explanation.",
    rubric_criteria: [
      {
        name: "Data Structure Correctness",
        description: "Invariants hold across insert, lookup and eviction.",
        weight: 40,
      },
      {
        name: "Complexity Reasoning",
        description: "Accurately explains time and space complexity.",
        weight: 30,
      },
      {
        name: "Practical Code Modification",
        description: "Adapts the structure to a new requirement in the sandbox.",
        weight: 30,
      },
    ],
    created_at: nowIso(-86400_000 * 14),
    deadline: nowIso(86400_000 * 21),
    status: "published",
    created_by: faculty.id,
    created_by_name: faculty.name,
    assessment_type: "mixed",
    instructions: "Complete both the Python implementation and complexity justification.",
    allowed_languages: ["python", "sql"],
    duration_minutes: 90,
    questions: [
      {
        id: "q-cs202-1",
        title: "LRU Cache Implementation",
        statement:
          "Design an LRU Cache supporting O(1) `get(key)` and `put(key, value)` operations.",
        submission_type: "code",
        marks: 100,
        allowed_languages: ["python"],
        input_format: "Capacity and sequence of operations.",
        output_format: "Retrieved values or -1 on cache miss.",
        constraints: "capacity >= 1",
        samples: [],
        test_cases: [],
      },
    ],
    total_marks: 100,
  };

  const parsedA = parsePythonSummary(SAMPLE_A_CODE);
  const parsedB = parsePythonSummary(SAMPLE_B_CODE);
  const parsedC = parsePythonSummary(SAMPLE_C_CODE);

  const subA: Submission & { user_id?: string | null } = {
    id: "sub-sample-a",
    assessment_id: a1.id,
    assessment_title: a1.title,
    user_id: "user-alex",
    student_identifier: "alex.chen (Sample A - Student-Written)",
    original_filename: "binary_search_range.py",
    source_code: SAMPLE_A_CODE,
    explanation:
      "I wrote two binary search helpers: find_first and find_last. Both keep left and right pointers and narrow down even after finding target so we get the leftmost and rightmost indices in O(log n) time. count_occurrences subtracts them.",
    artifact_summary: parsedA.ast,
    identified_concepts: parsedA.concepts,
    ai_summary: parsedA.summary,
    submitted_at: nowIso(-86400_000 * 3),
    analysis_status: "completed",
    is_demo_sample: true,
    demo_sample_key: "sample_a",
    viva_status: "completed",
    practical_status: "passed",
    evidence_status: "approved",
    proctoring_violation_count: 0,
    proctoring_flagged: false,
    proctoring_suspended: false,
    practical_latest_run_at: nowIso(-86400_000 * 2.5),
    evidence_created_at: nowIso(-86400_000 * 2.2),
    evidence_updated_at: nowIso(-86400_000 * 2),
    evidence_reviewed_at: nowIso(-86400_000 * 1.8),
  };

  const subB: Submission & { user_id?: string | null } = {
    id: "sub-sample-b",
    assessment_id: a1.id,
    assessment_title: a1.title,
    user_id: "user-priya",
    student_identifier: "priya.nair (Sample B - AI-Assisted, Understands)",
    original_filename: "lru_cache.py",
    source_code: SAMPLE_B_CODE,
    explanation:
      "I used an AI assistant to help structure the OrderedDict-based LRUCache class, and I verified how move_to_end maintains recency in O(1) time. On get(), if the key exists we mark it most recently used; on put(), we update or insert and popitem(last=False) when full.",
    artifact_summary: parsedB.ast,
    identified_concepts: parsedB.concepts,
    ai_summary: parsedB.summary,
    submitted_at: nowIso(-86400_000 * 2),
    analysis_status: "completed",
    is_demo_sample: true,
    demo_sample_key: "sample_b",
    viva_status: "completed",
    practical_status: "passed",
    evidence_status: "pending",
    proctoring_violation_count: 0,
    proctoring_flagged: false,
    proctoring_suspended: false,
    practical_latest_run_at: nowIso(-86400_000 * 1.5),
    evidence_created_at: nowIso(-86400_000 * 1.2),
    evidence_updated_at: nowIso(-86400_000 * 1.2),
  };

  const subC: Submission & { user_id?: string | null } = {
    id: "sub-sample-c",
    assessment_id: a1.id,
    assessment_title: a1.title,
    user_id: "user-jordan",
    student_identifier: "jordan.lee (Sample C - AI-Assisted, Gaps)",
    original_filename: "dijkstra_router.py",
    source_code: SAMPLE_C_CODE,
    explanation:
      "This code finds shortest paths in a graph using a dictionary and heapq. I generated the structure and tested it on a small sample graph.",
    artifact_summary: parsedC.ast,
    identified_concepts: parsedC.concepts,
    ai_summary: parsedC.summary,
    submitted_at: nowIso(-86400_000 * 1),
    analysis_status: "completed",
    is_demo_sample: true,
    demo_sample_key: "sample_c",
    viva_status: "not_started",
    practical_status: "not_started",
    evidence_status: "not_generated",
    proctoring_violation_count: 1,
    proctoring_flagged: true,
    proctoring_suspended: false,
    proctoring_flagged_at: nowIso(-3600_000 * 18),
  };

  const vivaA = buildVivaSession(subA, true);
  const vivaB = buildVivaSession(subB, true);

  const practicalA: PracticalTask = {
    id: "prac-sample-a",
    submission_id: subA.id,
    task_description:
      "Extend count_occurrences(arr, target) to also handle unsorted inputs gracefully by validating ordering, or return (first, last, count) via a helper.",
    task_type: "modification",
    original_code: subA.source_code,
    test_summary: [
      "Handles empty arrays returning 0",
      "Returns correct count for duplicate targets",
      "Returns 0 when target is absent",
    ],
    llm_source: "demo_cache",
    validation_status: "validated",
    created_at: nowIso(-86400_000 * 2.6),
  };

  const practicalRunA: PracticalRun = {
    id: "run-sample-a-1",
    practical_task_id: practicalA.id,
    execution_status: "completed",
    exit_code: 0,
    stdout: "3/3 verification tests passed in simulated runner.\n",
    stderr: "",
    execution_time: 0.04,
    passed: true,
    tests_total: 3,
    tests_passed: 3,
    created_at: nowIso(-86400_000 * 2.5),
  };

  const reportA = buildEvidenceReport(subA, a1, "approved", "Strong grasp of binary search boundaries and clean practical update.");
  const reportB = buildEvidenceReport(subB, a1, "pending", "");

  const invitations: StoredInvitation[] = [
    {
      id: "inv-demo-1",
      role: "faculty",
      name: "Prof. Elena Vance",
      email: "elena.vance@university.edu",
      department: "Computer Science",
      issuer_name: admin.name,
      university_id: university.id,
      university_name: university.name,
      status: "pending",
      expires_at: nowIso(86400_000 * 7),
      created_at: nowIso(-86400_000 * 1),
      tokenHash: hashSecret("DEMO-INVITE"),
    },
  ];

  const auditLog: AuditEntry[] = [
    {
      id: "audit-1",
      action: "invitation.created",
      target_type: "invitation",
      target_id: "inv-demo-1",
      target_label: "elena.vance@university.edu",
      reason: "Onboarding new CS faculty member",
      actor_id: admin.id,
      actor_name: admin.name,
      actor_email: admin.email,
      actor_role: admin.role,
      metadata: {},
      created_at: nowIso(-86400_000 * 1),
    },
  ];

  return {
    universities: [university],
    users: [admin, faculty, ...students],
    tokens: new Map(),
    invitations,
    assessments: [a1, a2],
    submissions: [subA, subB, subC],
    vivaSessions: new Map([
      [subA.id, vivaA],
      [subB.id, vivaB],
    ]),
    practicalTasks: new Map([[subA.id, practicalA]]),
    practicalRuns: new Map([[practicalA.id, [practicalRunA]]]),
    evidenceReports: new Map([
      [subA.id, reportA],
      [subB.id, reportB],
    ]),
    attempts: new Map(),
    auditLog,
  };
}

function buildVivaQuestions(sub: Submission): VivaQuestion[] {
  const fnName = sub.artifact_summary?.functions?.[0]?.name || "main";
  const lineEnd = Math.min(sub.source_code.split("\n").length, 15);
  const c1 = sub.identified_concepts[0]?.name || "Algorithmic Logic";
  const c2 = sub.identified_concepts[1]?.name || "Complexity Reasoning";
  return [
    {
      id: `${sub.id}-q1`,
      submission_id: sub.id,
      question_text: `Walk through how \`${fnName}\` handles boundary and empty-input cases.`,
      question_type: "boundary_analysis",
      category: "logic",
      source_pointer: { function_name: fnName, start_line: 1, end_line: lineEnd },
      related_concept: c1,
      difficulty: "foundational",
      evaluation_focus: "Edge-case reasoning grounded in submitted lines.",
    },
    {
      id: `${sub.id}-q2`,
      submission_id: sub.id,
      question_text: `Explain the time and space complexity trade-offs of your approach for ${c2}.`,
      question_type: "complexity_reasoning",
      category: "complexity",
      source_pointer: { function_name: fnName, start_line: 1, end_line: lineEnd },
      related_concept: c2,
      difficulty: "intermediate",
      evaluation_focus: "Accurate asymptotic complexity justification.",
    },
  ];
}

function buildVivaSession(sub: Submission, completed = false): VivaSession {
  const questions = buildVivaQuestions(sub);
  return {
    id: `viva-${sub.id}`,
    submission_id: sub.id,
    questions,
    answers: completed
      ? questions.map((q) => ({
          question_id: q.id,
          answer_text:
            "It checks boundary conditions before updating indices/state and achieves the expected optimal runtime.",
          is_followup: false,
          demonstrates_understanding: true,
          assessment_note: "Clear explanation aligned with the submitted code.",
          evaluation_source: "demo_cache",
          confidence: 0.9,
          evidence: [`References ${q.related_concept}`],
          submitted_at: nowIso(-86400_000 * 2.4),
        }))
      : [],
    followups: [],
    current_question_index: completed ? questions.length : 0,
    pending_followup: null,
    session_status: completed ? "completed" : "in_progress",
    llm_source: "demo_cache",
    generation_metadata: {
      source: "demo_cache",
      provider: "offline_preview",
      provider_configured: false,
      provider_available: false,
      question_count: questions.length,
      generated_at: nowIso(-86400_000 * 2.7),
    },
    created_at: nowIso(-86400_000 * 2.7),
  };
}

function buildEvidenceReport(
  sub: Submission,
  assessment: Assessment,
  decision: "approved" | "overridden" | "needs_followup" | "pending",
  note: string
): EvidenceReport {
  const results = assessment.rubric_criteria.map((c, idx) => ({
    criterion_name: c.name,
    status: (idx === 0 || sub.practical_status === "passed" ? "Supported" : "Partial") as
      | "Supported"
      | "Partial"
      | "Needs review",
    supporting_code_evidence: [`AST verified in ${sub.original_filename}`],
    supporting_viva_evidence:
      sub.viva_status === "completed"
        ? ["Demonstrated clear conceptual reasoning during viva."]
        : ["Viva not yet completed."],
    practical_execution_evidence:
      sub.practical_status === "passed"
        ? "Passed verification tests in sandbox."
        : "Practical task pending.",
    explanation: `Evidence derived from ${sub.original_filename} analysis, viva transcript, and practical run.`,
    confidence_limitations: "Preview environment uses deterministic in-memory evaluation.",
    evaluation_source: "demo_cache",
    confidence: 0.85,
  }));

  const baseMark = sub.practical_status === "passed" ? 88 : 68;
  const penalty = (sub.proctoring_violation_count ?? 0) * 5;
  const finalMark = Math.max(0, baseMark - penalty);

  return {
    id: `ev-${sub.id}`,
    submission_id: sub.id,
    assessment_title: assessment.title,
    student_identifier: sub.student_identifier,
    original_filename: sub.original_filename,
    rubric_results: results,
    overall_summary: `${sub.student_identifier} submitted ${sub.original_filename}. Structural analysis completed with ${sub.identified_concepts.length} concept(s) identified.`,
    faculty_decision: {
      overall_decision: decision,
      reviewer_note: note,
      strengths: ["Clean modular structure", "Clear explanation aligned with code"],
      improvements:
        sub.practical_status === "passed"
          ? []
          : ["Complete the practical verification task to strengthen evidence."],
      reviewed_at: decision === "pending" ? null : nowIso(-86400_000 * 1.8),
    },
    llm_source: "demo_cache",
    proctoring_violation_count: sub.proctoring_violation_count ?? 0,
    proctoring_flagged: sub.proctoring_flagged ?? false,
    proctoring_suspended: sub.proctoring_suspended ?? false,
    proctoring_events: [],
    provisional_mark: finalMark,
    proctoring_penalty: penalty,
    mark_breakdown: {
      formula: "Weighted rubric average minus proctoring penalty",
      criteria: assessment.rubric_criteria.map((c) => {
        const weight = c.weight ?? 25;
        return {
          criterion_name: c.name,
          status: sub.practical_status === "passed" ? "Supported" : "Partial",
          weight,
          status_factor: sub.practical_status === "passed" ? 0.88 : 0.68,
          contribution: Number(((weight * (sub.practical_status === "passed" ? 0.88 : 0.68))).toFixed(1)),
          counts_toward_mark: true,
        };
      }),
      base_mark: baseMark,
      total_weight: assessment.rubric_criteria.reduce((s, c) => s + (c.weight ?? 25), 0),
      proctoring_penalty: penalty,
      final_mark: finalMark,
      note: "Provisional mark awaiting faculty confirmation.",
    },
    created_at: nowIso(-86400_000 * 2.2),
    updated_at: nowIso(-86400_000 * 1.8),
  };
}

export function getStore(): MockState {
  const g = globalThis as unknown as { __veritasMockStore?: MockState };
  if (!g.__veritasMockStore) {
    g.__veritasMockStore = createInitialState();
  }
  return g.__veritasMockStore;
}

export function issueToken(userId: string): string {
  const store = getStore();
  const token = `veritas-${crypto.randomBytes(16).toString("hex")}`;
  store.tokens.set(token, userId);
  return token;
}

export function getUserFromAuthHeader(authHeader: string | null): StoredUser | null {
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  const store = getStore();
  const userId = store.tokens.get(token);
  if (!userId) return null;
  return store.users.find((u) => u.id === userId) ?? null;
}

export function addAudit(
  actor: StoredUser | null,
  action: string,
  target_type: string,
  target_id: string | null,
  target_label: string | null,
  reason: string | null
) {
  const store = getStore();
  store.auditLog.unshift({
    id: newId("audit"),
    action,
    target_type,
    target_id,
    target_label,
    reason,
    actor_id: actor?.id ?? null,
    actor_name: actor?.name ?? "System",
    actor_email: actor?.email ?? null,
    actor_role: actor?.role ?? null,
    metadata: {},
    created_at: nowIso(),
  });
}

export const SUPPORTED_LANGUAGES: LanguageInfo[] = [
  {
    id: "python",
    label: "Python 3",
    monaco_id: "python",
    extension: ".py",
    kind: "interpreted",
    starter_code: "def solve():\n    pass\n",
    notes: "Simulated browser-preview runtime (no Docker sandbox).",
    available: true,
  },
  {
    id: "javascript",
    label: "JavaScript (Node)",
    monaco_id: "javascript",
    extension: ".js",
    kind: "interpreted",
    starter_code: "console.log('Hello VERITAS');\n",
    notes: "Simulated preview runtime.",
    available: true,
  },
  {
    id: "sql",
    label: "SQL (SQLite)",
    monaco_id: "sql",
    extension: ".sql",
    kind: "sql",
    starter_code: "SELECT 1 AS ok;\n",
    notes: "Simulated SQL preview runner.",
    available: true,
  },
];

export function buildStudentPerformance(user: StoredUser | null, identifier?: string): StudentPerformance {
  const store = getStore();
  const subs = identifier
    ? store.submissions.filter((s) => s.student_identifier.toLowerCase().includes(identifier.toLowerCase()))
    : user && user.role === "student"
      ? store.submissions.filter((s) => s.user_id === user.id || s.student_identifier.toLowerCase().includes(user.email.split("@")[0].toLowerCase()))
      : store.submissions;

  const recent = subs.map((s) => {
    const ev = store.evidenceReports.get(s.id);
    const reviewed = s.evidence_status === "approved" || s.evidence_status === "overridden";
    return {
      submission_id: s.id,
      assessment_id: s.assessment_id,
      assessment_title: s.assessment_title,
      original_filename: s.original_filename,
      submitted_at: s.submitted_at,
      analysis_status: s.analysis_status,
      viva_status: s.viva_status || "not_started",
      practical_status: s.practical_status || "not_started",
      evidence_status: s.evidence_status || "not_generated",
      provisional_mark: ev?.provisional_mark ?? null,
      practical_passed: s.practical_status === "passed",
      reviewed,
      reviewer_note: ev?.faculty_decision.reviewer_note || "",
    };
  });

  const marks = recent.map((r) => r.provisional_mark).filter((m): m is number => typeof m === "number");
  const avgMark = marks.length ? Math.round(marks.reduce((a, b) => a + b, 0) / marks.length) : null;
  const vivaDone = subs.filter((s) => s.viva_status === "completed").length;
  const pracPass = subs.filter((s) => s.practical_status === "passed").length;
  const completed = recent.filter((r) => r.reviewed).length;

  const conceptsMap = new Map<string, { answered: number; understood: number }>();
  for (const s of subs) {
    for (const c of s.identified_concepts) {
      const prev = conceptsMap.get(c.name) ?? { answered: 0, understood: 0 };
      prev.answered += s.viva_status === "completed" ? 1 : 0;
      prev.understood += s.viva_status === "completed" && s.practical_status === "passed" ? 1 : 0;
      conceptsMap.set(c.name, prev);
    }
  }

  const concept_mastery = Array.from(conceptsMap.entries()).map(([concept, stats]) => {
    const mastery =
      stats.answered === 0
        ? ("Insufficient evidence" as const)
        : stats.understood === stats.answered
          ? ("Strong" as const)
          : stats.understood > 0
            ? ("Developing" as const)
            : ("Needs improvement" as const);
    return {
      concept,
      mastery,
      evidence_sources: stats.answered > 0 ? ["AST", "Viva"] : ["AST"],
      viva_answered: stats.answered,
      viva_understood: stats.understood,
      detail:
        stats.answered === 0
          ? "Complete a viva session to evaluate understanding."
          : `${stats.understood}/${stats.answered} demonstrated understanding.`,
    };
  });

  return {
    student_identifier: identifier || user?.name || user?.email || "Student",
    total_assessments: store.assessments.filter((a) => a.status === "published").length,
    started_assessments: subs.length,
    completed_assessments: completed,
    pending_assessments: Math.max(0, store.assessments.length - completed),
    average_provisional_mark: avgMark,
    viva_completion_rate: subs.length ? vivaDone / subs.length : 0,
    practical_pass_rate: subs.length ? pracPass / subs.length : 0,
    concept_mastery,
    strengths: concept_mastery.filter((c) => c.mastery === "Strong"),
    improvement_areas: concept_mastery.filter((c) => c.mastery === "Developing" || c.mastery === "Needs improvement"),
    recent_activity: recent,
    recommendations: concept_mastery
      .filter((c) => c.mastery !== "Strong")
      .slice(0, 3)
      .map((c) => ({
        concept: c.concept,
        focus: "improve" as const,
        message: `Strengthen evidence for ${c.concept} by completing the viva and practical task.`,
        suggested_task: `Revisit ${c.concept} edge cases in your next submission.`,
        evidence: c.evidence_sources,
      })),
    generated_at: nowIso(),
  };
}

export function buildAssessmentAnalytics(assessment: Assessment): AssessmentAnalytics {
  const store = getStore();
  const subs = store.submissions.filter((s) => s.assessment_id === assessment.id);
  const completed = subs.filter((s) => s.evidence_status === "approved" || s.evidence_status === "overridden").length;
  const vivaDone = subs.filter((s) => s.viva_status === "completed").length;
  const pracDone = subs.filter((s) => s.practical_status === "passed" || s.practical_status === "attempted").length;
  const marks = subs
    .map((s) => store.evidenceReports.get(s.id)?.provisional_mark)
    .filter((m): m is number => typeof m === "number");

  return {
    assessment_id: assessment.id,
    assessment_title: assessment.title,
    status: assessment.status,
    total_students: new Set(subs.map((s) => s.student_identifier)).size,
    submission_count: subs.length,
    completion_rate: subs.length ? completed / subs.length : 0,
    average_provisional_mark: marks.length ? Math.round(marks.reduce((a, b) => a + b, 0) / marks.length) : null,
    viva_completion_rate: subs.length ? vivaDone / subs.length : 0,
    practical_completion_rate: subs.length ? pracDone / subs.length : 0,
    challenging_concepts: [
      {
        concept: "Iteration & Loop Invariants",
        students_assessed: Math.max(1, subs.length),
        students_strong: Math.max(0, pracDone),
        mastery_rate: subs.length ? pracDone / subs.length : 0,
      },
      {
        concept: "Conditional Branching & Edge Cases",
        students_assessed: Math.max(1, subs.length),
        students_strong: Math.max(0, vivaDone),
        mastery_rate: subs.length ? vivaDone / subs.length : 0,
      },
    ],
    common_mistakes: [
      {
        criterion: assessment.rubric_criteria[0]?.name || "Algorithmic Logic",
        affected_submissions: subs.filter((s) => s.practical_status !== "passed").length,
        needs_review: subs.filter((s) => s.evidence_status === "not_generated").length,
        partial: subs.filter((s) => s.evidence_status === "pending").length,
        detail: "Pending viva or practical verification evidence.",
      },
    ],
    students_requiring_attention: subs
      .filter((s) => s.proctoring_flagged || s.viva_status !== "completed")
      .map((s) => ({
        student_identifier: s.student_identifier,
        submission_id: s.id,
        provisional_mark: store.evidenceReports.get(s.id)?.provisional_mark ?? null,
        reason: s.proctoring_flagged ? "Flagged" : "Needs follow-up",
        detail: s.proctoring_flagged
          ? `${s.proctoring_violation_count ?? 1} proctoring event(s) logged.`
          : "Viva session not yet completed.",
      })),
    generated_at: nowIso(),
  };
}

export function buildQuestionBank(assessmentId?: string): QuestionBankResponse {
  const store = getStore();
  const sessions = Array.from(store.vivaSessions.values()).filter((sess) => {
    if (!assessmentId) return true;
    const sub = store.submissions.find((s) => s.id === sess.submission_id);
    return sub?.assessment_id === assessmentId;
  });

  const allQuestions = sessions.flatMap((s) => s.questions);
  const items = allQuestions.slice(0, 8).map((q) => ({
    concept: q.related_concept,
    question_type: q.question_type,
    difficulty: q.difficulty,
    times_generated: 1,
    times_answered: 1,
    answer_rate: 1,
    understanding_rate: 0.85,
    followups_required: 0,
    followup_rate: 0,
    avg_answer_length: 92,
    quality_score: 0.86,
    quality_label: "strong",
    notes: ["Grounded directly in AST-extracted function boundaries."],
  }));

  return {
    assessment_id: assessmentId || null,
    assessment_title: assessmentId
      ? store.assessments.find((a) => a.id === assessmentId)?.title ?? null
      : null,
    total_questions: allQuestions.length,
    total_submissions: store.submissions.length,
    items,
    generated_at: nowIso(),
  };
}

export function buildAdminOverview(): AdminOverview {
  const store = getStore();
  const students = store.users.filter((u) => u.role === "student");
  const teachers = store.users.filter((u) => u.role === "faculty");
  const pendingReviews = store.submissions.filter(
    (s) => s.evidence_status === "pending" || s.evidence_status === "not_generated"
  ).length;

  return {
    institution_name: store.universities[0]?.name ?? "Northgate University",
    counts: {
      students: students.length,
      students_active: students.filter((s) => s.status === "active").length,
      students_suspended: students.filter((s) => s.status === "suspended").length,
      teachers: teachers.length,
      teachers_active: teachers.filter((t) => t.status === "active").length,
      teachers_suspended: teachers.filter((t) => t.status === "suspended").length,
      pending_invitations: store.invitations.filter((i) => i.status === "pending").length,
      assessments: store.assessments.length,
      submissions: store.submissions.length,
      reviews_pending: pendingReviews,
    },
    recent_activity: store.auditLog.slice(0, 6).map((a) => ({
      kind: "action",
      label: a.action,
      detail: a.target_label || a.reason || null,
      occurred_at: a.created_at,
    })),
    services: getSystemStatus().services,
    generated_at: nowIso(),
  };
}

export function getSystemStatus(): SystemStatusResponse {
  return {
    status: "operational",
    services: [
      {
        key: "api",
        label: "API Gateway",
        status: "operational",
        detail: "Serving via Next.js App Router in-memory preview backend.",
        response_ms: 4.2,
        checked_at: nowIso(),
      },
      {
        key: "database",
        label: "Data Store (In-Memory)",
        status: "operational",
        detail: "MongoDB mocked with an in-memory store for this preview environment.",
        response_ms: 0.8,
        checked_at: nowIso(),
      },
      {
        key: "sandbox",
        label: "Code Execution Sandbox",
        status: "not_configured",
        detail: "Docker daemon is unavailable in this environment; simulated test results are returned.",
        response_ms: null,
        checked_at: nowIso(),
      },
      {
        key: "demo_cache",
        label: "Offline Demo Cache",
        status: "operational",
        detail: "Deterministic evaluation responses active for preview sessions.",
        response_ms: 0.5,
        checked_at: nowIso(),
      },
    ],
    checked_at: nowIso(),
  };
}

export function buildInstitutionAnalytics(): InstitutionAnalytics {
  const store = getStore();
  const students = store.users.filter((u) => u.role === "student");
  const teachers = store.users.filter((u) => u.role === "faculty");
  const subs = store.submissions;
  const approved = subs.filter((s) => s.evidence_status === "approved").length;
  const overridden = subs.filter((s) => s.evidence_status === "overridden").length;
  const followup = subs.filter((s) => s.evidence_status === "needs_followup").length;
  const pending = Math.max(0, subs.length - approved - overridden - followup);

  return {
    total_students: students.length,
    total_teachers: teachers.length,
    total_assessments: store.assessments.length,
    total_submissions: subs.length,
    submission_completion_rate: subs.length ? 1 : 0,
    viva_completion_rate: subs.length
      ? subs.filter((s) => s.viva_status === "completed").length / subs.length
      : 0,
    practical_completion_rate: subs.length
      ? subs.filter((s) => s.practical_status === "passed").length / subs.length
      : 0,
    review_turnaround_hours: 14.5,
    rubric_outcomes: (store.assessments[0]?.rubric_criteria ?? []).map((c) => ({
      criterion_name: c.name,
      supported: subs.filter((s) => s.practical_status === "passed").length,
      partial: subs.filter((s) => s.practical_status !== "passed").length,
      needs_review: 0,
      total: subs.length,
    })),
    student_engagement: store.assessments.map((a) => {
      const aSubs = subs.filter((s) => s.assessment_id === a.id);
      return {
        assessment_id: a.id,
        assessment_title: a.title,
        submissions: aSubs.length,
        students: new Set(aSubs.map((s) => s.student_identifier)).size,
        viva_completed: aSubs.filter((s) => s.viva_status === "completed").length,
      };
    }),
    teacher_workload: teachers.map((t) => {
      const owned = store.assessments.filter((a) => a.created_by === t.id);
      return {
        teacher_id: t.id,
        teacher_name: t.name,
        assessments_owned: owned.length,
        submissions_in_owned: subs.filter((s) => owned.some((o) => o.id === s.assessment_id)).length,
        last_active_at: t.last_login_at ?? t.created_at,
      };
    }),
    review_status: {
      pending,
      approved,
      overridden,
      needs_followup: followup,
    },
    faculty_approved_reviews: approved + overridden,
    provisional_note:
      "Running on in-memory preview data. Completion, engagement, and rubric metrics are provisional until confirmed by faculty.",
    generated_at: nowIso(),
  };
}

export function buildSubmissionTimeline(sub: Submission): SubmissionTimeline {
  const events = [
    {
      event_type: "submission",
      label: "Submission received",
      detail: `${sub.original_filename} uploaded by ${sub.student_identifier}.`,
      status: "completed",
      occurred_at: sub.submitted_at,
    },
  ];
  if (sub.analysis_status === "completed") {
    events.push({
      event_type: "analysis",
      label: "AST analysis completed",
      detail: `${sub.identified_concepts.length} concept(s) extracted.`,
      status: "completed",
      occurred_at: sub.submitted_at,
    });
  }
  if (sub.viva_status === "completed") {
    events.push({
      event_type: "viva_answer",
      label: "AI viva completed",
      detail: "Student answered grounded viva questions.",
      status: "understood",
      occurred_at: sub.practical_latest_run_at || sub.submitted_at,
    });
  }
  if (sub.practical_status === "passed") {
    events.push({
      event_type: "practical_run",
      label: "Practical verification passed",
      detail: "Verification test suite passed.",
      status: "passed",
      occurred_at: sub.practical_latest_run_at || sub.submitted_at,
    });
  }
  if (sub.evidence_status === "approved") {
    events.push({
      event_type: "evidence_reviewed",
      label: "Faculty review approved",
      detail: "Result confirmed by faculty.",
      status: "approved",
      occurred_at: sub.evidence_reviewed_at || sub.evidence_updated_at || sub.submitted_at,
    });
  }
  return {
    submission_id: sub.id,
    student_identifier: sub.student_identifier,
    assessment_title: sub.assessment_title,
    events,
    generated_at: nowIso(),
  };
}

export function createAssessmentPreview(a: Assessment, user: StoredUser | null): AssessmentPreview {
  const store = getStore();
  const active = Array.from(store.attempts.values()).find(
    (at) => at.assessment_id === a.id && at.user_id === user?.id && at.status === "in_progress"
  );
  return {
    id: a.id,
    title: a.title,
    description: a.description,
    instructions: a.instructions,
    requirements: a.requirements,
    assessment_type: a.assessment_type,
    status: a.status,
    deadline: a.deadline,
    duration_minutes: a.duration_minutes,
    rubric_criteria: a.rubric_criteria,
    total_marks: a.total_marks,
    allowed_languages: a.allowed_languages,
    questions: a.questions.map((q) => ({
      id: q.id,
      title: q.title,
      statement: q.statement,
      submission_type: q.submission_type,
      marks: q.marks,
      allowed_languages: q.allowed_languages,
      input_format: q.input_format,
      output_format: q.output_format,
      constraints: q.constraints,
      samples: q.samples,
      visible_tests: q.test_cases.filter((t) => !t.hidden).map((t) => ({
        name: t.name,
        stdin: t.stdin,
        expected_stdout: t.expected_stdout,
      })),
      hidden_test_count: q.test_cases.filter((t) => t.hidden).length,
      sql_tables: q.sql?.tables ?? [],
      sql_schema: q.sql?.schema_sql ?? "",
      sql_sample_data: q.sql?.sample_data_sql ?? "",
    })),
    submission_count: store.submissions.filter((s) => s.assessment_id === a.id).length,
    active_attempt: active ?? null,
    submitted_attempt_count: Array.from(store.attempts.values()).filter(
      (at) => at.assessment_id === a.id && at.user_id === user?.id && at.status === "submitted"
    ).length,
    generated_at: nowIso(),
  };
}

export function getHelpers() {
  return {
    hashSecret,
    newId,
    nowIso,
    publicUser,
    buildVivaSession,
    buildEvidenceReport,
  };
}

export type { StoredUser, StoredAttempt, InvitationCreated, Student, StudentDetail, Teacher, AssessmentQuestion };
