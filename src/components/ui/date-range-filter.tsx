"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface DateRangeFilterProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onClear?: () => void;
  label?: string;
  className?: string;
}

/**
 * Reusable From/To date range filter with optional Clear button and range validation.
 */
export function DateRangeFilter({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onClear,
  label = "Date:",
  className,
}: DateRangeFilterProps) {
  const isInvalidRange = Boolean(startDate && endDate && startDate > endDate);

  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-2 text-xs", className)}>
      <div className="flex flex-wrap items-center gap-2">
        {label && (
          <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
            {label}
          </span>
        )}
        <input
          type="date"
          aria-label="Filter from date"
          value={startDate}
          onChange={(e) => onStartDateChange(e.target.value)}
          className="rounded-control border border-border bg-card px-2.5 py-1 text-xs text-ink outline-none focus:border-primary"
        />
        <span className="text-ink-muted font-medium">to</span>
        <input
          type="date"
          aria-label="Filter to date"
          value={endDate}
          onChange={(e) => onEndDateChange(e.target.value)}
          className="rounded-control border border-border bg-card px-2.5 py-1 text-xs text-ink outline-none focus:border-primary"
        />
        {onClear && (startDate || endDate) && (
          <button
            type="button"
            onClick={onClear}
            className="px-2 py-1 rounded-control bg-surface-sunken hover:bg-border text-ink-muted hover:text-ink text-[11px] font-semibold transition-colors"
          >
            Clear
          </button>
        )}
      </div>
      {isInvalidRange && (
        <span className="text-[11px] font-semibold text-danger">
          Start date cannot be after end date.
        </span>
      )}
    </div>
  );
}
