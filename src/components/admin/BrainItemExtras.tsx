import { useState } from "react";
import { Archive, ArchiveRestore, FileText, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";

type Item = {
  id: string;
  note: string;
  archived_at: string | null;
  plan_requested_at: string | null;
  plan_included_at: string | null;
};
type Act = (v: {
  data: {
    id: string;
    action: "note" | "archive" | "unarchive" | "to_plan" | "off_plan";
    note?: string;
  };
}) => void;

/** Note, archive and "send to business plan" controls for one Brain item. */
export function BrainItemExtras({ item, act, busy }: { item: Item; act: Act; busy: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.note);
  return (
    <div className="mt-4 space-y-3">
      {item.plan_requested_at ? (
        <p className="rounded-lg bg-primary/10 px-3 py-2 text-xs text-primary">
          {item.plan_included_at
            ? "Included in the business plan."
            : "Waiting to be added to the business plan."}
        </p>
      ) : null}
      {editing ? (
        <div className="space-y-2">
          <textarea
            aria-label="Note"
            className="min-h-20 w-full rounded-lg border border-border bg-background p-2 text-sm"
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Who's on it, what was decided, what to change before it goes in the plan…"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                act({ data: { id: item.id, action: "note", note: text } });
                setEditing(false);
              }}
            >
              Save note
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : item.note ? (
        <p className="whitespace-pre-wrap rounded-lg border border-border p-3 text-sm">
          <span className="mb-1 block text-xs font-semibold text-muted-foreground">Note</span>
          {item.note}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {!editing ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setText(item.note);
              setEditing(true);
            }}
          >
            <StickyNote className="mr-1 h-3 w-3" />
            {item.note ? "Edit note" : "Add note"}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() =>
            act({ data: { id: item.id, action: item.plan_requested_at ? "off_plan" : "to_plan" } })
          }
        >
          <FileText className="mr-1 h-3 w-3" />
          {item.plan_requested_at ? "Take off plan list" : "Send to business plan"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() =>
            act({ data: { id: item.id, action: item.archived_at ? "unarchive" : "archive" } })
          }
        >
          {item.archived_at ? (
            <ArchiveRestore className="mr-1 h-3 w-3" />
          ) : (
            <Archive className="mr-1 h-3 w-3" />
          )}
          {item.archived_at ? "Bring back" : "Archive"}
        </Button>
      </div>
    </div>
  );
}
