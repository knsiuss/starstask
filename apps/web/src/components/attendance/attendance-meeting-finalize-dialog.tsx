"use client";

import { Loader2, Lock } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type AttendanceMeetingFinalizeDialogProps = {
  busy: boolean;
  /** Resolves false when the server refused, so the dialog stays open. */
  onFinalize: (body: {
    bapTopic?: string;
    bapNotes?: string;
  }) => Promise<boolean>;
};

/**
 * Closing a meeting writes an absence for everyone without a record, so it is
 * confirmed once, with the optional BAP fields in the same step.
 */
export function AttendanceMeetingFinalizeDialog({
  busy,
  onFinalize,
}: AttendanceMeetingFinalizeDialogProps) {
  const [open, setOpen] = React.useState(false);
  const [bapTopic, setBapTopic] = React.useState("");
  const [bapNotes, setBapNotes] = React.useState("");

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          disabled={busy}
        >
          <Lock
            aria-hidden="true"
            className="h-4 w-4"
          />
          Close and finalize
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Close and finalize attendance?</DialogTitle>
        <DialogDescription>
          Every eligible member without a record is written as absent. Reopening
          removes only those automatic absences, so a manual correction is never
          discarded.
        </DialogDescription>
        <div className="mt-4 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="bap-topic">Session topic (BAP, optional)</Label>
            <Input
              id="bap-topic"
              value={bapTopic}
              onChange={(event) => setBapTopic(event.target.value)}
              placeholder="e.g. Week 5 — Normalization & Indexing"
              maxLength={300}
              disabled={busy}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bap-notes">Teaching notes (optional)</Label>
            <Textarea
              id="bap-notes"
              value={bapNotes}
              onChange={(event) => setBapNotes(event.target.value)}
              placeholder="Summary of material covered or follow-ups"
              rows={3}
              maxLength={2000}
              disabled={busy}
            />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => {
              void onFinalize({
                ...(bapTopic.trim() ? { bapTopic: bapTopic.trim() } : {}),
                ...(bapNotes.trim() ? { bapNotes: bapNotes.trim() } : {}),
              }).then((ok) => {
                if (ok) {
                  setOpen(false);
                }
              });
            }}
            disabled={busy}
          >
            {busy ? (
              <Loader2
                aria-hidden="true"
                className="h-4 w-4 animate-spin"
              />
            ) : (
              <Lock
                aria-hidden="true"
                className="h-4 w-4"
              />
            )}
            Finalize
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setOpen(false)}
            disabled={busy}
          >
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
