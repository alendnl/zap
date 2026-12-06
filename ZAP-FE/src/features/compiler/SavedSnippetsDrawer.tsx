"use client";

import React from "react";
import { ArrowUpRight, FolderCode, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Drawer } from "@/components/ui/Drawer";
import { EmptyState } from "@/components/ui/EmptyState";
import { getLanguageConfig } from "@/config/languages";
import type { SavedSnippet } from "@/types/compiler";

export interface SavedSnippetsDrawerProps {
  open: boolean;
  onClose: () => void;
  snippets: SavedSnippet[];
  onLoadSnippet: (snippet: SavedSnippet) => void;
  onDeleteSnippet: (id: string) => void;
}

export const SavedSnippetsDrawer: React.FC<SavedSnippetsDrawerProps> = ({
  open,
  onClose,
  snippets,
  onLoadSnippet,
  onDeleteSnippet,
}) => {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      side="right"
      size="md"
      title={`Saved Snippets (${snippets.length})`}
      subtitle="Locally saved code snippets persist across sessions in this browser."
    >
      {snippets.length === 0 ? (
        <EmptyState
          compact
          icon={<FolderCode className="w-5 h-5" />}
          title="No saved snippets yet"
          description='Click "Save" in the toolbar to store your current snippet for quick recall later.'
        />
      ) : (
        <div className="space-y-3">
          {snippets.map((snippet) => {
            const langMeta = getLanguageConfig(snippet.language);
            return (
              <div
                key={snippet.id}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge variant="accent">{langMeta.shortLabel}</Badge>
                    <span className="text-[11px] font-mono text-[var(--subtle)] truncate">
                      {snippet.savedAt}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="primary"
                      size="xs"
                      rightIcon={<ArrowUpRight className="w-3 h-3" />}
                      onClick={() => onLoadSnippet(snippet)}
                    >
                      Load
                    </Button>
                    <button
                      type="button"
                      onClick={() => onDeleteSnippet(snippet.id)}
                      aria-label="Delete saved snippet"
                      title="Delete snippet"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--inset)] text-[var(--muted)] hover:text-[var(--hard)] hover:border-[var(--hard)]/40 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <pre className="rounded-lg border border-[var(--border-muted)] bg-[var(--inset)] p-2.5 font-mono text-[11px] text-[var(--muted)] overflow-x-auto max-h-24 leading-relaxed">
                  {snippet.code.trim()}
                </pre>
              </div>
            );
          })}
        </div>
      )}
    </Drawer>
  );
};
