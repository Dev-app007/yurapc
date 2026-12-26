"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bookmark, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface GenericSavedView<T extends Record<string, unknown>> {
  id: number;
  view_name: string;
  filter_state: T;
  localOnly?: boolean;
}

interface SavedViewsBarProps<T extends Record<string, unknown>> {
  screenKey: string;
  currentFilter: T;
  onApplyFilter: (nextFilter: T) => void;
}

export function SavedViewsBar<T extends Record<string, unknown>>({
  screenKey,
  currentFilter,
  onApplyFilter,
}: SavedViewsBarProps<T>) {
  const [views, setViews] = useState<Array<GenericSavedView<T>>>([]);
  const [draftName, setDraftName] = useState("");
  const [saving, setSaving] = useState(false);

  const fetchViewsList = useCallback(async (): Promise<Array<GenericSavedView<T>>> => {
    try {
      const res = await fetch(`/api/saved-views?screenKey=${encodeURIComponent(screenKey)}`);
      if (res.ok) {
        const json = (await res.json()) as { views?: Array<GenericSavedView<T>> };
        if (Array.isArray(json.views)) {
          return json.views;
        }
      }
    } catch {
      // Fallback to localStorage below
    }
    try {
      const raw = window.localStorage.getItem(`bidcommand_saved_views_${screenKey}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Array<GenericSavedView<T>>;
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore corrupt storage
    }
    return [];
  }, [screenKey]);

  useEffect(() => {
    let cancelled = false;
    fetchViewsList().then((loaded) => {
      if (!cancelled) setViews(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchViewsList]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = draftName.trim();
    if (cleanName.length < 2) return;
    setSaving(true);
    try {
      const res = await fetch("/api/saved-views", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          screenKey,
          viewName: cleanName,
          filterState: currentFilter,
        }),
      });
      if (res.ok) {
        setDraftName("");
        setViews(await fetchViewsList());
        return;
      }
      const nextLocal: GenericSavedView<T> = {
        id: -Date.now(),
        view_name: cleanName,
        filter_state: currentFilter,
        localOnly: true,
      };
      const updated = [nextLocal, ...views];
      setViews(updated);
      window.localStorage.setItem(`bidcommand_saved_views_${screenKey}`, JSON.stringify(updated));
      setDraftName("");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (view: GenericSavedView<T>) => {
    if (view.localOnly || view.id < 0) {
      const updated = views.filter((v) => v.id !== view.id);
      setViews(updated);
      window.localStorage.setItem(`bidcommand_saved_views_${screenKey}`, JSON.stringify(updated));
      return;
    }
    const res = await fetch(`/api/saved-views?id=${view.id}`, { method: "DELETE" });
    if (res.ok) {
      setViews((prev) => prev.filter((v) => v.id !== view.id));
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="flex items-center gap-1 font-semibold text-[var(--text-secondary)]">
          <Bookmark className="h-3.5 w-3.5 text-[var(--brand-blue)]" />
          Saved Views:
        </span>
        {views.length === 0 ? (
          <span className="text-[var(--text-secondary)]">None yet — save current filters</span>
        ) : (
          views.map((view) => (
            <span
              key={view.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 shadow-2xs transition-colors hover:border-[var(--brand-blue)]/40"
            >
              <button
                type="button"
                onClick={() => onApplyFilter(view.filter_state)}
                className="font-medium hover:text-[var(--brand-blue)]"
              >
                {view.view_name}
              </button>
              <button
                type="button"
                onClick={() => handleDelete(view)}
                aria-label={`Delete saved view ${view.view_name}`}
                className="text-[var(--text-secondary)] hover:text-[var(--status-nogo)]"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </span>
          ))
        )}
      </div>

      <form onSubmit={handleSave} className="flex items-center gap-1.5">
        <input
          type="text"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          placeholder="Name current filter..."
          className="w-40 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs focus:outline-none"
        />
        <Button size="sm" type="submit" variant="secondary" disabled={saving || draftName.trim().length < 2}>
          <Plus className="h-3 w-3" />
          <span>Save View</span>
        </Button>
      </form>
    </div>
  );
}
