"use client";

import { Check, Circle, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";

import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils/cn";

type CompletionToggleProps = {
  assignmentId: string;
  completed: boolean;
  /** A short title, used to build the accessible label. */
  title: string;
};

/**
 * Marks an assignment done for the caller's own tracking.
 *
 * This is personal bookkeeping, not a submission: the copy and the accessible
 * label both avoid words like "submit" or "hand in" so a student can never
 * mistake a tick for handing work to a lecturer.
 */
export function CompletionToggle({
  assignmentId,
  completed: initialCompleted,
  title,
}: CompletionToggleProps) {
  const { toast } = useToast();
  const [completed, setCompleted] = useState(initialCompleted);
  const [isPending, startTransition] = useTransition();

  // A failed save looked like a colour change on one 28px circle, which is
  // invisible to a screen reader and easy to miss with a mouse.
  function reportFailure() {
    toast({
      variant: "error",
      title: "Could not update your done mark",
      description: "Nothing changed. Check your connection and try again.",
    });
  }

  function toggle() {
    const next = !completed;

    startTransition(async () => {
      try {
        const response = await fetch(
          `/api/assignments/${assignmentId}/completion`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ completed: next }),
          },
        );

        if (!response.ok) {
          reportFailure();
          return;
        }

        setCompleted(next);
      } catch {
        reportFailure();
      }
    });
  }

  const label = completed
    ? `Remove your "done" mark from ${title}`
    : `Mark ${title} as done for yourself`;

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={isPending}
      aria-pressed={completed}
      aria-label={label}
      title={
        completed ? "Done. Click to clear" : "Mark as done (only you see this)"
      }
      className={cn(
        "focus-visible:outline-accent relative inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors before:absolute before:-inset-2 before:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
        completed
          ? "border-success/40 bg-success-soft text-success"
          : "border-border text-muted-foreground hover:text-foreground hover:border-foreground/30",
      )}
    >
      {isPending ? (
        <Loader2
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin"
        />
      ) : completed ? (
        <Check
          aria-hidden="true"
          className="h-3.5 w-3.5"
        />
      ) : (
        <Circle
          aria-hidden="true"
          className="h-3.5 w-3.5"
        />
      )}
    </button>
  );
}
