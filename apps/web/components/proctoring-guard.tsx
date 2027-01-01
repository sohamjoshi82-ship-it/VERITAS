"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

// A single tab switch fires both `visibilitychange` and `blur`; collapse them
// into one violation when they arrive within this window.
const COOLDOWN_MS = 1200;

// A transient window `blur` (an in-app focus change, or a browser dialog such
// as the OS file picker opening and closing) must not count as leaving the
// assessment. We defer the blur and only record it once the window has stayed
// blurred past this grace window; regaining focus cancels it. A real tab switch
// is caught immediately by `visibilitychange`.
const BLUR_GRACE_MS = 400;

// Number of warnings after which the session is suspended. Must match the API's
// PROCTORING_SUSPENSION_THRESHOLD, which is the authoritative enforcement point.
export const PROCTORING_SUSPENSION_THRESHOLD = 5;

// Vendor-prefixed fullscreen shims (older WebKit/Safari).
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

function currentFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  return (
    document.fullscreenElement ??
    (document as WebkitDocument).webkitFullscreenElement ??
    null
  );
}

function fullscreenApiAvailable(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.documentElement as WebkitElement;
  return typeof (el.requestFullscreen ?? el.webkitRequestFullscreen) === "function";
}

function requestFullscreen(): void {
  if (typeof document === "undefined") return;
  const el = document.documentElement as WebkitElement;
  const request = el.requestFullscreen ?? el.webkitRequestFullscreen;
  if (!request) return;
  try {
    const result = request.call(el) as Promise<void> | void;
    // Browsers reject this when there is no user gesture — the on-screen
    // prompt then asks the student to enter fullscreen manually.
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {
    /* no-op */
  }
}

interface UseProctoringGuardOptions {
  /** Whether monitoring is currently active (student is mid-task). */
  active: boolean;
  /** Human-readable surface name, e.g. "AI Viva". */
  context: string;
  /** When provided, each violation is persisted against the submission. */
  submissionId?: string | null;
  /**
   * Violations already recorded server-side for this submission. Seeds the
   * local counter so a reload does not reset the warning count (and so an
   * already-suspended submission stays suspended).
   */
  initialViolationCount?: number;
  /** Called with the running violation count after each detected violation. */
  onViolation?: (count: number) => void;
  /** When true, the task must run in fullscreen; leaving it counts as a violation. */
  enforceFullscreen?: boolean;
  /**
   * While `suppressRef.current` is true, violations are ignored. Used to cover
   * interactions that legitimately blur the window — e.g. the OS file picker
   * opened on the submission form.
   */
  suppressRef?: { current: boolean };
}

interface ProctoringGuardState {
  violationCount: number;
  /** Non-null while a violation overlay should be shown (holds the count). */
  warning: number | null;
  acknowledge: () => void;
  /** Whether the count has reached the suspension threshold. */
  suspended: boolean;
  /** Whether the document is currently in fullscreen. */
  isFullscreen: boolean;
  /** Whether this browser supports element fullscreen at all. */
  fullscreenSupported: boolean;
  /** Ask the browser to enter fullscreen (must be called from a user gesture). */
  enterSecureMode: () => void;
}

/**
 * Detects the student leaving the window/tab (and, when fullscreen is enforced,
 * leaving fullscreen) while a proctored task is active.
 *
 * A browser cannot truly block tab/window switching, so this hook records every
 * violation (surfacing a warning the student must acknowledge) and, when a
 * submission is in scope, forwards it to the backend for faculty review.
 */
export function useProctoringGuard({
  active,
  context,
  submissionId,
  initialViolationCount = 0,
  onViolation,
  enforceFullscreen = false,
  suppressRef,
}: UseProctoringGuardOptions): ProctoringGuardState {
  const seedCount = Math.max(0, initialViolationCount);
  const [violationCount, setViolationCount] = useState(seedCount);
  const [warning, setWarning] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenSupported, setFullscreenSupported] = useState(false);
  const lastViolationAt = useRef(0);
  const countRef = useRef(seedCount);
  // Pending deferred-blur timer; cleared when the window regains focus.
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // True once we have actually been in fullscreen, so a failed initial request
  // is not mistaken for the student leaving fullscreen.
  const engagedFullscreen = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  const registerViolation = useCallback(
    (eventType: string) => {
      // Ignore signals while a benign window blur is expected (e.g. file picker).
      if (suppressRef?.current) return;

      const now = Date.now();
      if (now - lastViolationAt.current < COOLDOWN_MS) return;
      lastViolationAt.current = now;

      countRef.current += 1;
      setViolationCount(countRef.current);
      setWarning(countRef.current);
      onViolation?.(countRef.current);

      if (submissionId) {
        // Fire-and-forget telemetry: a logging failure must never block the student.
        api
          .recordProctoring(submissionId, {
            event_type: eventType,
            context,
            detail: `Focus lost during ${context}.`,
          })
          .catch(() => {});
      }
    },
    [context, submissionId, onViolation, suppressRef]
  );

  useEffect(() => {
    if (!active) return;

    const clearBlurTimer = () => {
      if (blurTimer.current) {
        clearTimeout(blurTimer.current);
        blurTimer.current = null;
      }
    };

    const handleVisibility = () => {
      // A real tab switch / minimise is unambiguous — count it at once and drop
      // any pending blur so the same switch is not recorded twice.
      if (document.hidden) {
        clearBlurTimer();
        registerViolation("tab_switch");
      }
    };

    const handleBlur = () => {
      // Defer the blur by a short grace window. Expected browser dialogs (the OS
      // file picker) and in-app focus changes blur the window only momentarily;
      // a genuine switch away leaves it blurred past the window.
      clearBlurTimer();
      blurTimer.current = setTimeout(() => {
        blurTimer.current = null;
        if (document.hidden) return; // already counted via visibilitychange
        registerViolation("window_blur");
      }, BLUR_GRACE_MS);
    };

    const handleFocus = () => {
      // Regained focus within the grace window → transient, not a switch.
      clearBlurTimer();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    return () => {
      clearBlurTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
    };
  }, [active, registerViolation]);

  useEffect(() => {
    setFullscreenSupported(fullscreenApiAvailable());
  }, []);

  const enterSecureMode = useCallback(() => {
    engagedFullscreen.current = true;
    requestFullscreen();
  }, []);

  useEffect(() => {
    if (!enforceFullscreen) return;

    if (!active) {
      engagedFullscreen.current = false;
      setIsFullscreen(false);
      return;
    }

    const sync = () => {
      const inFullscreen = Boolean(currentFullscreenElement());
      setIsFullscreen(inFullscreen);
      if (inFullscreen) {
        engagedFullscreen.current = true;
      } else if (engagedFullscreen.current && activeRef.current) {
        // Counted only after a successful entry, so a blocked first request
        // is not flagged as the student leaving fullscreen.
        registerViolation("fullscreen_exit");
      }
    };

    // Best-effort auto-entry; usually blocked without a user gesture, in which
    // case the on-screen prompt asks the student to enter fullscreen.
    requestFullscreen();

    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    sync();

    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, [active, enforceFullscreen, registerViolation]);

  const acknowledge = useCallback(() => setWarning(null), []);

  return {
    violationCount,
    warning,
    acknowledge,
    suspended: violationCount >= PROCTORING_SUSPENSION_THRESHOLD,
    isFullscreen,
    fullscreenSupported,
    enterSecureMode,
  };
}

/** Small inline notice so students know the surface is being proctored. */
export function ProctoringNotice({
  context,
  violationCount = 0,
}: {
  context: string;
  violationCount?: number;
}) {
  const atRisk = violationCount > 0;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 font-body text-body-sm text-light-on-surface-subtle">
      <ShieldCheck className="h-3.5 w-3.5 text-light-tertiary" />
      Proctoring active — do not leave this window during the {context}.
      {atRisk && (
        <span
          className={
            atRisk
              ? "inline-flex items-center gap-1 rounded-full bg-light-warning-container px-2 py-0.5 font-label text-label-sm text-light-on-warning-container"
              : ""
          }
        >
          <ShieldAlert className="h-3 w-3" />
          Warnings: {violationCount}/{PROCTORING_SUSPENSION_THRESHOLD}
        </span>
      )}
    </span>
  );
}

/**
 * Blocks the task with an acknowledgement overlay until the student returns to
 * it, and (when `enforceFullscreen` is set) requires fullscreen for the session.
 */
export function ProctoringGuard({
  active,
  context,
  submissionId,
  initialViolationCount,
  onViolation,
  enforceFullscreen = false,
  suppressRef,
}: UseProctoringGuardOptions) {
  const { warning, acknowledge, suspended, isFullscreen, fullscreenSupported, enterSecureMode } =
    useProctoringGuard({
      active,
      context,
      submissionId,
      initialViolationCount,
      onViolation,
      enforceFullscreen,
      suppressRef,
    });

  const needsFullscreen =
    enforceFullscreen && active && !isFullscreen && fullscreenSupported;

  const handleReturn = () => {
    if (enforceFullscreen && !isFullscreen) enterSecureMode();
    acknowledge();
  };

  return (
    <>
      {suspended && (
        <div
          role="alertdialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-on-background/70 p-4 backdrop-blur-sm"
        >
          <Card className="max-w-md border-light-error-container">
            <CardContent className="space-y-4 p-6">
              <div className="flex items-center gap-3">
                <ShieldX className="h-6 w-6 shrink-0 text-light-error" />
                <h2 className="font-title text-title-lg text-light-on-surface">
                  Submission Suspended
                </h2>
              </div>
              <p className="font-body text-body-md leading-relaxed text-light-on-surface-muted">
                You reached the maximum of {PROCTORING_SUSPENSION_THRESHOLD} proctoring
                warnings on this {context}. The submission has been suspended and further
                work is blocked. Marks have been deducted and faculty must review this
                submission before it can continue.
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {!suspended && warning !== null && (
        <div
          role="alertdialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-on-background/50 p-4 backdrop-blur-sm"
        >
          <Card className="max-w-md border-light-warning-container">
            <CardContent className="space-y-4 p-6">
              <div className="flex items-center gap-3">
                <ShieldAlert className="h-6 w-6 shrink-0 text-light-warning" />
                <h2 className="font-title text-title-lg text-light-on-surface">
                  Focus Lost During {context}
                </h2>
              </div>
              <p className="font-body text-body-md leading-relaxed text-light-on-surface-muted">
                You left the {context} window. This has been recorded as violation
                #{warning} of {PROCTORING_SUSPENSION_THRESHOLD} — each violation deducts
                marks, and the submission is suspended at{" "}
                {PROCTORING_SUSPENSION_THRESHOLD}. Switching tabs or applications during a
                proctored session is not allowed and is visible to your faculty.
              </p>
              <Button onClick={handleReturn}>Return to {context}</Button>
            </CardContent>
          </Card>
        </div>
      )}

      {!suspended && warning === null && needsFullscreen && (
        <div
          role="alertdialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-on-background/50 p-4 backdrop-blur-sm"
        >
          <Card className="max-w-md border-light-primary-container">
            <CardContent className="space-y-4 p-6">
              <div className="flex items-center gap-3">
                <Maximize2 className="h-6 w-6 shrink-0 text-light-primary" />
                <h2 className="font-title text-title-lg text-light-on-surface">
                  Fullscreen Required
                </h2>
              </div>
              <p className="font-body text-body-md leading-relaxed text-light-on-surface-muted">
                This {context} must be completed in fullscreen. Leaving fullscreen is
                recorded as a violation and is visible to your faculty.
              </p>
              <Button onClick={enterSecureMode}>
                <Maximize2 className="h-4 w-4" /> Enter fullscreen
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
