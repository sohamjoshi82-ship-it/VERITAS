"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";

interface ReasonConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  confirmVariant?: "default" | "danger";
  placeholder?: string;
  submitting?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}

export function ReasonConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  confirmVariant = "default",
  placeholder = "Provide a clear audit reason (minimum 3 characters)…",
  submitting = false,
  error = null,
  onCancel,
  onConfirm,
}: ReasonConfirmModalProps) {
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason("");
      setLocalError(null);
    }
  }, [open]);

  const reducedMotion = useReducedMotion();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setLocalError("Please enter an audit reason of at least 3 characters.");
      return;
    }
    setLocalError(null);
    await onConfirm(trimmed);
  };

  const displayError = error || localError;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-on-background/40 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reason-modal-title"
          initial={reducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reducedMotion ? undefined : { opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !submitting) onCancel();
          }}
        >
          <motion.form
            onSubmit={handleSubmit}
            initial={reducedMotion ? false : { opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="w-full max-w-md bg-light-surface border border-light-outline-subtle rounded-lg shadow-xl p-gutter-lg flex flex-col gap-gutter-md"
          >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="reason-modal-title"
              className="font-title text-title-lg text-light-on-surface"
            >
              {title}
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-muted mt-1">
              {description}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            disabled={submitting}
            onClick={onCancel}
            className="text-light-on-surface-subtle hover:text-light-on-surface p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="font-label text-label-md text-light-on-surface">
            Audit reason <span className="text-light-error">*</span>
          </span>
          <Textarea
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={placeholder}
            maxLength={300}
            className="min-h-[90px]"
            disabled={submitting}
          />
          <span className="font-body text-body-sm text-light-on-surface-subtle">
            Recorded in the institution audit log with your account and timestamp.
          </span>
        </label>

        {displayError && (
          <div
            role="alert"
            className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-body text-body-sm">{displayError}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={submitting}
            className={
              confirmVariant === "danger"
                ? "bg-light-error text-white hover:bg-light-error/90"
                : undefined
            }
          >
            {submitting ? "Saving…" : confirmLabel}
          </Button>
        </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
