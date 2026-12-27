"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared";
import { ApiError, errorMessage } from "@/lib/events";

/** Names a funnel: on first save and on rename. `onSubmit` throws what the API answered. */
export function NameDialog({ title, initial = "", button, onSubmit, onClose }: {
  title: string;
  initial?: string;
  button: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(name.trim());
    } catch (err) {
      const failed = err as Error;
      if (failed instanceof ApiError && (failed.status === 400 || failed.status === 409)) setError(failed.message);
      else toast.error(errorMessage(failed));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <Field id="funnel-name" label="Name" error={error}>
            <Input
              id="funnel-name"
              placeholder="Name this funnel"
              maxLength={200}
              value={name}
              aria-invalid={!!error}
              aria-describedby="funnel-name-note"
              onChange={(e) => {
                setName(e.target.value);
                setError(undefined);
              }}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? "Saving…" : button}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog({ title, text, cancel = "Cancel", button, busy, onConfirm, onClose }: {
  title: string;
  text: string;
  cancel?: string;
  button: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          <DialogDescription className="break-words">{text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {cancel}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
