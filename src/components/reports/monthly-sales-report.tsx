"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { StatCard } from "@/components/ui/stat-card";
import { PaginationControls } from "@/components/ui/pagination-controls";
import {
  DollarSign,
  Calendar,
  Loader2,
  ArrowUpDown,
  TrendingUp,
  Receipt,
  CreditCard
} from "lucide-react";
import { cn, formatRs as rs } from "@/lib/utils";
import type { SalesReportResponse } from "@/services/reports.service";

export type SalesFilterPreset = "today" | "7days" | "15days" | "30days" | "custom";

function computeFilterDates(preset: SalesFilterPreset): { startDate: string; endDate: string } {
  const end = new Date();
  const start = new Date();

  switch (preset) {
    case "today":
      // Today only
      break;
    case "7days":
      start.setDate(end.getDate() - 6);
      break;
    case "15days":
      start.setDate(end.getDate() - 14);
      break;
    case "30days":
    case "custom":
    default:
      start.setDate(end.getDate() - 29);
      break;
  }

  const toYMD = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  return {
    startDate: toYMD(start),
    endDate: toYMD(end),
  };
}

interface MonthlySalesReportProps {
  onDateRangeChange?: (startDate: string, endDate: string) => void;
}

const LEDGER_PAGE_SIZE = 10;

export function MonthlySalesReport({ onDateRangeChange }: MonthlySalesReportProps) {
  const [activeFilter, setActiveFilter] = useState<SalesFilterPreset>("30days");
  const [dateRange, setDateRange] = useState(() => computeFilterDates("30days"));
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [ledgerPage, setLedgerPage] = useState(1);

  const { startDate, endDate } = dateRange;

  const handleFilterSelect = (preset: SalesFilterPreset) => {
    setActiveFilter(preset);
    setLedgerPage(1);
    if (preset !== "custom") {
      const newRange = computeFilterDates(preset);
      setDateRange(newRange);
      onDateRangeChange?.(newRange.startDate, newRange.endDate);
    }
  };

  const handleCustomDateChange = (start: string, end: string) => {
    const updated = { startDate: start, endDate: end };
    setDateRange(updated);
    setLedgerPage(1);
    onDateRangeChange?.(updated.startDate, updated.endDate);
  };

  const { data, isLoading, error } = useQuery<SalesReportResponse>({
    queryKey: ["sales-report", startDate, endDate],
    queryFn: async () => {
      const res = await fetch(`/api/reports/sales?startDate=${startDate}&endDate=${endDate}`);
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Failed to load sales report");
      }
      return res.json();
    },
    staleTime: 60 * 1000,
  });

  const summary = data?.summary;
  const rawBreakdown = data?.dailyBreakdown || [];

  const sortedBreakdown = [...rawBreakdown].sort((a, b) => {
    return sortOrder === "desc"
      ? b.date.localeCompare(a.date)
      : a.date.localeCompare(b.date);
  });

  const totalLedgerPages = Math.ceil(sortedBreakdown.length / LEDGER_PAGE_SIZE);
  const safeLedgerPage = Math.min(ledgerPage, Math.max(1, totalLedgerPages));
  const paginatedBreakdown = sortedBreakdown.slice(
    (safeLedgerPage - 1) * LEDGER_PAGE_SIZE,
    safeLedgerPage * LEDGER_PAGE_SIZE
  );

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* ── Filter Bar ────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted mr-1">
            Filter Period:
          </span>
          {(
            [
              { key: "today", label: "Today" },
              { key: "7days", label: "Last 7 Days" },
              { key: "15days", label: "Last 15 Days" },
              { key: "30days", label: "Last 30 Days" },
              { key: "custom", label: "Custom Range" },
            ] as const
          ).map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => handleFilterSelect(preset.key)}
              className={cn(
                "px-3.5 py-1.5 rounded-control text-xs font-semibold transition-all select-none",
                activeFilter === preset.key
                  ? "bg-primary text-white shadow-sm"
                  : "bg-surface-sunken text-ink-muted hover:text-ink hover:bg-surface-sunken/80"
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Custom Range Picker */}
        {activeFilter === "custom" && (
          <div className="flex flex-wrap items-center gap-2 animate-fade-in">
            <input
              type="date"
              value={startDate}
              onChange={(e) => handleCustomDateChange(e.target.value, endDate)}
              className="rounded-control border border-border px-3 py-1.5 text-xs text-ink outline-none focus:border-primary"
            />
            <span className="text-xs text-ink-muted font-medium">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => handleCustomDateChange(startDate, e.target.value)}
              className="rounded-control border border-border px-3 py-1.5 text-xs text-ink outline-none focus:border-primary"
            />
          </div>
        )}
      </div>

      {/* ── Loading Spinner ───────────────────────────────────── */}
      {isLoading && (
        <div className="flex h-[30vh] w-full items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      )}

      {/* ── Error State ───────────────────────────────────────── */}
      {error && !isLoading && (
        <div className="rounded-card border border-danger/30 bg-danger/5 p-4 text-xs font-semibold text-danger">
          {(error as Error).message}
        </div>
      )}

      {/* ── Report Content ────────────────────────────────────── */}
      {summary && !isLoading && (
        <div className="space-y-6">
          {/* 1. Primary Executive Stat Cards */}
          {(() => {
            const isSuperAdminView = summary.cogs !== null && summary.accountingNetProfit !== null;
            const displayProfit = isSuperAdminView ? summary.accountingNetProfit! : summary.netProfit;
            const profitDescription = isSuperAdminView
              ? summary.writeOffs && summary.writeOffs > 0
                ? `After COGS, operational expenses & ${rs(summary.writeOffs)} write-offs`
                : "Total sales minus COGS & operational expenses"
              : "Total sales minus total expenses";

            return (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  title="Total Sales"
                  value={rs(summary.totalSales)}
                  icon={<DollarSign />}
                  description={`Gross sales (${summary.startDate} to ${summary.endDate})`}
                />
                <StatCard
                  title="Credit Sales"
                  value={rs(summary.creditSales)}
                  icon={<CreditCard />}
                  delta={{
                    value: summary.totalSales > 0
                      ? `${((summary.creditSales / summary.totalSales) * 100).toFixed(1)}%`
                      : "0.0%",
                    isPos: false,
                    label: "of sales",
                  }}
                  description={`Still Due: ${rs(summary.creditStillDue)}`}
                />
                <StatCard
                  title="Expenses"
                  value={rs(summary.totalExpenses)}
                  icon={<Receipt />}
                  description={`Purchases: ${rs(summary.purchaseExpenses)} · Operational: ${rs(summary.operationalExpenses)}`}
                  className="border-t-danger"
                />
                <StatCard
                  title="Net Profit"
                  value={rs(displayProfit)}
                  icon={<TrendingUp />}
                  delta={{
                    value: summary.totalSales > 0
                      ? `${((displayProfit / summary.totalSales) * 100).toFixed(1)}%`
                      : "0.0%",
                    isPos: displayProfit >= 0,
                    label: "Net margin",
                  }}
                  description={profitDescription}
                  className={displayProfit >= 0 ? "border-t-success" : "border-t-danger"}
                />
              </div>
            );
          })()}

          {/* 4. Day-by-Day Sales & Expense Ledger */}
          <div className="rounded-card border border-border bg-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
              <div>
                <h4 className="text-sm font-bold text-ink">
                  Day-by-Day Sales & Expense Ledger
                </h4>
                <p className="text-xs text-ink-muted mt-0.5">
                  Chronological breakdown across {sortedBreakdown.length} day{sortedBreakdown.length === 1 ? "" : "s"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSortOrder(prev => (prev === "desc" ? "asc" : "desc"));
                  setLedgerPage(1);
                }}
                className="flex items-center gap-1 px-3 py-1 bg-surface-sunken hover:bg-surface-sunken/80 text-ink text-xs font-semibold rounded-control transition-colors"
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
                <span>{sortOrder === "desc" ? "Newest First" : "Oldest First"}</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-ink">
                <thead>
                  <tr className="border-b border-border text-ink-muted/80 text-left font-bold bg-surface-sunken/40">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4 text-right">Quick Sales (NPR)</th>
                    <th className="py-2.5 px-4 text-right">Table Dine-in (NPR)</th>
                    <th className="py-2.5 px-4 text-right">Room Stays (NPR)</th>
                    <th className="py-2.5 px-4 text-right">Total Sales (NPR)</th>
                    <th className="py-2.5 px-4 text-right">Expenses (NPR)</th>
                    {summary.cogs !== null ? (
                      <>
                        <th className="py-2.5 px-4 text-right">COGS (NPR)</th>
                        <th className="py-2.5 px-4 text-right">Gross Profit (NPR)</th>
                        <th className="py-2.5 px-4 text-right">Net Profit (NPR)</th>
                      </>
                    ) : (
                      <th className="py-2.5 px-4 text-right">Net Balance (NPR)</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {paginatedBreakdown.map((row) => {
                    const dateObj = new Date(`${row.date}T00:00:00`);
                    const weekday = dateObj.toLocaleDateString("en-US", { weekday: "short" });
                    const hasActivity = row.totalSales > 0 || row.totalExpenses > 0;

                    return (
                      <tr
                        key={row.date}
                        className={cn(
                          "hover:bg-surface-sunken/30 transition-colors",
                          !hasActivity && "opacity-60"
                        )}
                      >
                        <td className="py-2.5 px-4 font-mono font-medium flex items-center gap-2">
                          <Calendar className="h-3.5 w-3.5 text-ink-muted" />
                          <span>{row.date}</span>
                          <span className="text-[10px] text-ink-muted uppercase">({weekday})</span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono">
                          {rs(row.quickSales)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono">
                          {rs(row.tableSales)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono">
                          {rs(row.roomSales)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-primary">
                          {rs(row.totalSales)}
                        </td>
                        <td className={cn(
                          "py-2.5 px-4 text-right font-mono",
                          row.totalExpenses > 0 ? "text-danger font-semibold" : "text-ink-muted"
                        )}>
                          {row.totalExpenses > 0 ? `- ${rs(row.totalExpenses)}` : rs(0)}
                        </td>
                        {summary.cogs !== null ? (
                          <>
                            <td className="py-2.5 px-4 text-right font-mono text-ink-muted">
                              {rs(row.cogs ?? 0)}
                            </td>
                            <td className={cn(
                              "py-2.5 px-4 text-right font-mono font-semibold",
                              (row.grossProfit ?? 0) > 0 ? "text-success" : (row.grossProfit ?? 0) < 0 ? "text-danger" : "text-ink"
                            )}>
                              {rs(row.grossProfit ?? 0)}
                            </td>
                            <td className={cn(
                              "py-2.5 px-4 text-right font-mono font-bold",
                              (row.accountingNetProfit ?? 0) > 0 ? "text-success" : (row.accountingNetProfit ?? 0) < 0 ? "text-danger" : "text-ink"
                            )}>
                              {rs(row.accountingNetProfit ?? 0)}
                            </td>
                          </>
                        ) : (
                          <td className={cn(
                            "py-2.5 px-4 text-right font-mono font-bold",
                            row.netProfit > 0 ? "text-success" : row.netProfit < 0 ? "text-danger" : "text-ink"
                          )}>
                            {rs(row.netProfit)}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {sortedBreakdown.length === 0 && (
                    <tr>
                      <td colSpan={summary.cogs !== null ? 9 : 7} className="py-8 text-center text-ink-muted italic">
                        No sales or expense records found in this date range.
                      </td>
                    </tr>
                  )}
                </tbody>
                {sortedBreakdown.length > 0 && (
                  <tfoot>
                    <tr className="bg-surface-sunken font-bold border-t border-border">
                      <td className="py-3 px-4">Period Total</td>
                      <td className="py-3 px-4 text-right font-mono text-success">
                        {rs(summary.quickSales)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-success">
                        {rs(summary.tableSales)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-success">
                        {rs(summary.roomSales)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-primary text-sm">
                        {rs(summary.totalSales)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-danger text-sm">
                        - {rs(summary.totalExpenses)}
                      </td>
                      {summary.cogs !== null ? (
                        <>
                          <td className="py-3 px-4 text-right font-mono text-ink text-sm">
                            {rs(summary.cogs)}
                          </td>
                          <td className={cn(
                            "py-3 px-4 text-right font-mono text-sm",
                            (summary.grossProfit ?? 0) >= 0 ? "text-success" : "text-danger"
                          )}>
                            {rs(summary.grossProfit ?? 0)}
                          </td>
                          <td className={cn(
                            "py-3 px-4 text-right font-mono text-sm",
                            (summary.accountingNetProfit ?? 0) >= 0 ? "text-success" : "text-danger"
                          )}>
                            {rs(summary.accountingNetProfit ?? 0)}
                          </td>
                        </>
                      ) : (
                        <td className={cn(
                          "py-3 px-4 text-right font-mono text-sm",
                          summary.netProfit >= 0 ? "text-success" : "text-danger"
                        )}>
                          {rs(summary.netProfit)}
                        </td>
                      )}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            <PaginationControls
              currentPage={safeLedgerPage}
              totalPages={totalLedgerPages}
              totalItems={sortedBreakdown.length}
              limit={LEDGER_PAGE_SIZE}
              onPageChange={setLedgerPage}
            />
          </div>
        </div>
      )}
    </div>
  );
}
