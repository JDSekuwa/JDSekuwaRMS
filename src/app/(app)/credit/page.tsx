"use client";

import React, { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { Modal } from "@/components/ui/modal-sheet";
import { PaginationControls } from "@/components/ui/pagination-controls";
import { DateRangeFilter } from "@/components/ui/date-range-filter";
import { CustomerCreditSyncWidget } from "@/components/ui/customer-credit-sync";
import { CreditCard, History, Plus, Scale, Loader2, AlertCircle, Trash2, ShoppingCart, Utensils, Bed, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CreditCustomerSortBy } from "@/services/credit.service";

interface CustomerSummary {
  customerName: string;
  phone: string;
  totalOutstanding: number;
  isOverdue: boolean;
  latestGivenDate: string | null;
}

interface PaymentRecord {
  id: string;
  amount: number;
  paidAt: string;
}

interface CreditLedgerEntry {
  id: string;
  customerName: string;
  phone: string;
  source: "QUICK_SELL" | "TABLE_SALE" | "ROOM_STAY" | "OPENING_BALANCE";
  amount: number;
  status: "PENDING" | "PARTIAL" | "PAID" | "WRITTEN_OFF";
  dueDate: string;
  givenDate: string;
  payments: PaymentRecord[];
}

export default function CreditPage() {
  const { role } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = role === "ADMIN" || role === "SUPER_ADMIN";

  // Selected customer details
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);
  const [selectedCustomerName, setSelectedCustomerName] = useState<string>("");

  // Pagination, Search, Date Range & Sort state
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [searchQuery, setSearchQuery] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [sortBy, setSortBy] = useState<CreditCustomerSortBy>("default");
  const [passbookSortOrder, setPassbookSortOrder] = useState<"asc" | "desc">("asc");

  // Payment modal parameters
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedLedgerId, setSelectedLedgerId] = useState<string | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // Master Account Settle modal parameters
  const [masterSettleModalOpen, setMasterSettleModalOpen] = useState(false);
  const [masterSettleAmount, setMasterSettleAmount] = useState("");
  const [masterSettleError, setMasterSettleError] = useState<string | null>(null);

  // Opening Balance / Legacy Customer modal parameters
  const [openingModalOpen, setOpeningModalOpen] = useState(false);
  const [openingName, setOpeningName] = useState("");
  const [openingPhone, setOpeningPhone] = useState("");
  const [openingAmount, setOpeningAmount] = useState("");
  const [openingGivenDate, setOpeningGivenDate] = useState("");
  const [openingDueDate, setOpeningDueDate] = useState("");
  const [openingError, setOpeningError] = useState<string | null>(null);

  // 1. Fetch outstanding credit customer summaries list
  const hasInvalidDateRange = Boolean(startDate && endDate && startDate > endDate);
  const { data: paginatedData, isLoading: isCustLoading } = useQuery<{ data: CustomerSummary[]; pagination: any }>({
    queryKey: ["credit-customers", page, limit, searchQuery, sortBy, startDate, endDate],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        search: searchQuery,
        sortBy,
      });
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);

      const res = await fetch(`/api/credit/customers?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load credit customer summaries");
      return res.json();
    },
    enabled: !hasInvalidDateRange,
    placeholderData: keepPreviousData,
  });
  const customers = paginatedData?.data || [];
  const pagination = paginatedData?.pagination;

  // 2. Fetch passbook details for selected customer phone
  const { data: passbook = [], isLoading: isPassbookLoading, refetch: refetchPassbook } = useQuery<CreditLedgerEntry[]>({
    queryKey: ["credit-passbook", selectedPhone],
    queryFn: async () => {
      const res = await fetch(`/api/credit/customer/${selectedPhone}`);
      if (!res.ok) throw new Error("Failed to load customer passbook history");
      return res.json();
    },
    enabled: !!selectedPhone
  });

  // Non-mutating passbook sort (default: "asc" = Oldest First / FIFO)
  const sortedPassbook = useMemo(() => {
    const parseTs = (value: string | null | undefined): number | null => {
      if (!value) return null;
      const ts = Date.parse(value);
      return Number.isNaN(ts) ? null : ts;
    };

    return [...passbook].sort((a, b) => {
      const tsA = parseTs(a.givenDate);
      const tsB = parseTs(b.givenDate);
      if (tsA === null && tsB !== null) return 1;
      if (tsA !== null && tsB === null) return -1;
      if (tsA !== null && tsB !== null && tsA !== tsB) {
        return passbookSortOrder === "desc" ? tsB - tsA : tsA - tsB;
      }
      return a.id.localeCompare(b.id);
    });
  }, [passbook, passbookSortOrder]);

  // 3. Mutation: Record credit payment
  const paymentMutation = useMutation({
    mutationFn: async ({ ledgerId, amount }: { ledgerId: string; amount: number }) => {
      const res = await fetch(`/api/credit/${ledgerId}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount })
      });
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || "Payment recording failed");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credit-customers"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      refetchPassbook();
      setPaymentModalOpen(false);
      setSelectedLedgerId(null);
      setPaymentAmount("");
      setPaymentError(null);
    },
    onError: (err: any) => {
      setPaymentError(err.message || "Failed to record payment");
    }
  });

  // 4. Mutation: Write off credit entry (Admin only)
  const writeOffMutation = useMutation({
    mutationFn: async (ledgerId: string) => {
      const res = await fetch(`/api/credit/${ledgerId}/write-off`, {
        method: "POST"
      });
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || "Write off failed");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credit-customers"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      refetchPassbook();
    }
  });

  // 5. Mutation: Master Account Lump-Sum Settlement (FIFO Waterfall)
  const masterSettleMutation = useMutation({
    mutationFn: async ({ phone, amount }: { phone: string; amount: number }) => {
      const res = await fetch("/api/credit/pay-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, amount })
      });
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || "Master account settlement failed");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credit-customers"] });
      queryClient.invalidateQueries({ queryKey: ["credit-passbook", selectedPhone] });
      queryClient.invalidateQueries({ queryKey: ["customer-credit-lookup", selectedPhone] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setMasterSettleModalOpen(false);
      setMasterSettleAmount("");
      setMasterSettleError(null);
      refetchPassbook();
    },
    onError: (err: any) => {
      setMasterSettleError(err.message || "Failed to record account settlement");
    }
  });

  // 6. Mutation: Create Legacy Customer Opening Credit Balance
  const openingMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await fetch("/api/credit/opening-balance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || "Failed to record opening credit balance");
      }
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["credit-customers"] });
      queryClient.invalidateQueries({ queryKey: ["credit-passbook", variables.phone] });
      queryClient.invalidateQueries({ queryKey: ["customer-credit-lookup", variables.phone] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setSelectedPhone(variables.phone);
      setSelectedCustomerName(variables.customerName);
      setOpeningModalOpen(false);
      setOpeningName("");
      setOpeningPhone("");
      setOpeningAmount("");
      setOpeningGivenDate("");
      setOpeningDueDate("");
      setOpeningError(null);
      refetchPassbook();
    },
    onError: (err: any) => {
      setOpeningError(err.message || "Failed to record legacy customer past dues");
    }
  });

  const handleOpeningSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!openingName.trim() || !openingPhone.trim() || !openingAmount) {
      setOpeningError("Please fill out customer name, phone number, and opening debt amount.");
      return;
    }

    const amount = parseFloat(openingAmount);
    if (isNaN(amount) || amount <= 0) {
      setOpeningError("Opening debt amount must be a positive number.");
      return;
    }

    setOpeningError(null);
    openingMutation.mutate({
      customerName: openingName.trim(),
      phone: openingPhone.trim(),
      amount,
      givenDate: openingGivenDate ? new Date(openingGivenDate).toISOString() : undefined,
      dueDate: openingDueDate ? new Date(openingDueDate).toISOString() : undefined,
    });
  };

  const handleMasterSettleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPhone) return;

    const amount = parseFloat(masterSettleAmount);
    if (isNaN(amount) || amount <= 0) {
      setMasterSettleError("Please enter a valid positive payment amount.");
      return;
    }

    setMasterSettleError(null);
    masterSettleMutation.mutate({ phone: selectedPhone, amount });
  };

  const handlePaymentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLedgerId) return;

    const amount = parseFloat(paymentAmount);
    if (isNaN(amount) || amount <= 0) {
      setPaymentError("Please enter a valid positive payment amount.");
      return;
    }

    // Check outstanding amount to avoid overpayment
    const ledger = passbook.find((l) => l.id === selectedLedgerId);
    if (ledger) {
      const totalPaid = ledger.payments.reduce((sum, p) => sum + Number(p.amount), 0);
      const outstanding = Number(ledger.amount) - totalPaid;
      if (amount > outstanding) {
        setPaymentError(`Entered amount exceeds remaining outstanding balance of Rs. ${outstanding.toFixed(2)}.`);
        return;
      }
    }

    setPaymentError(null);
    paymentMutation.mutate({
      ledgerId: selectedLedgerId,
      amount
    });
  };

  const handleWriteOff = (ledgerId: string, amount: number) => {
    if (!isAdmin) return;
    if (confirm(`Are you sure you want to write off the credit outstanding of Rs. ${amount.toFixed(2)}? This action is irreversible.`)) {
      writeOffMutation.mutate(ledgerId);
    }
  };

  // Summaries Columns
  const summaryColumns = [
    { key: "customerName", label: "Customer Name", sortable: true },
    { key: "phone", label: "Phone Number" },
    {
      key: "latestGivenDate",
      label: "Last Credit",
      render: (val: string | null) => {
        if (!val) return "—";
        const d = new Date(val);
        return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString();
      }
    },
    {
      key: "totalOutstanding",
      label: "Outstanding Due",
      align: "right" as const,
      render: (val: number) => `Rs. ${Number(val).toFixed(2)}`
    },
    {
      key: "status",
      label: "Status",
      align: "center" as const,
      render: (_: any, row: CustomerSummary) => (
        <StatusBadge status={row.isOverdue ? "OVERDUE" : "PENDING"} />
      )
    }
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credit Accounts Ledger"
        description="Monitor outstanding customer invoices, track partial repayments, and audit credit summaries."
        actions={
          <button
            onClick={() => {
              setOpeningName("");
              setOpeningPhone("");
              setOpeningAmount("");
              setOpeningGivenDate(new Date().toISOString().split("T")[0]);
              setOpeningDueDate("");
              setOpeningError(null);
              setOpeningModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-white text-xs font-semibold rounded-control shadow-sm hover:bg-primary-hover active:scale-[0.99] transition-all"
          >
            <Plus className="h-4 w-4" />
            <span>Add Past Due / Legacy Customer</span>
          </button>
        }
      />

      <div className="flex flex-col gap-6 lg:flex-row">
        
        {/* LEFT COLUMN: Customer summaries list */}
        <div className="flex-1 space-y-4">
          <div className="border border-border rounded-card bg-card p-5 space-y-3">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-border pb-2.5 select-none">
              <h3 className="font-bold text-ink text-sm">
                Outstanding Accounts
              </h3>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <input
                  type="text"
                  placeholder="Search customer..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-control border border-border bg-surface-sunken/45 px-2.5 py-1 text-xs text-ink placeholder-ink-muted/60 outline-none focus:border-primary focus:bg-card transition-all w-full sm:w-40"
                />
                <select
                  aria-label="Sort credit customers"
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as CreditCustomerSortBy);
                    setPage(1);
                  }}
                  className="rounded-control border border-border bg-card text-ink font-semibold px-2 py-0.5 text-xs outline-none focus:border-primary cursor-pointer"
                >
                  <option value="default">Sort: Priority</option>
                  <option value="date_desc">Date: Newest</option>
                  <option value="date_asc">Date: Oldest</option>
                </select>
                <select
                  value={limit}
                  onChange={(e) => {
                    setLimit(parseInt(e.target.value, 10));
                    setPage(1);
                  }}
                  className="rounded-control border border-border bg-card text-ink font-semibold px-2 py-0.5 text-xs outline-none focus:border-primary cursor-pointer"
                >
                  <option value={10}>10</option>
                  <option value={15}>15</option>
                  <option value={25}>25</option>
                </select>
              </div>
            </div>

            {/* Date range filter bar */}
            <DateRangeFilter
              className="pb-1"
              label="Credit Date:"
              startDate={startDate}
              endDate={endDate}
              onStartDateChange={(val) => {
                setStartDate(val);
                setPage(1);
              }}
              onEndDateChange={(val) => {
                setEndDate(val);
                setPage(1);
              }}
              onClear={() => {
                setStartDate("");
                setEndDate("");
                setPage(1);
              }}
            />
            {isCustLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : (
              <div className="space-y-4">
                <DataTable
                  columns={summaryColumns}
                  data={customers}
                  onRowClick={(row: CustomerSummary) => {
                    setSelectedPhone(row.phone);
                    setSelectedCustomerName(row.customerName);
                  }}
                  emptyMessage="No customer outstanding credit ledgers found."
                  className={cn(selectedPhone && "border-primary/20")}
                />
                {pagination && (
                  <PaginationControls
                    currentPage={page}
                    totalPages={pagination.totalPages}
                    totalItems={pagination.totalItems}
                    limit={limit}
                    onPageChange={(p) => setPage(p)}
                  />
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Passbook-style ledger detail view */}
        <div className="w-full lg:w-[480px] space-y-4 shrink-0">
          <div className="border border-border rounded-card bg-card p-5 min-h-[400px] flex flex-col justify-between shadow-xs">
            {selectedPhone ? (
              <div className="space-y-5 flex-1 flex flex-col justify-between">
                
                {/* Upper details header */}
                <div className="space-y-4 flex-1">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <div>
                      <h3 className="font-bold text-ink text-sm">{selectedCustomerName}</h3>
                      <p className="text-xs text-ink-muted mt-0.5 font-mono">{selectedPhone}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPassbookSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))}
                        className="flex items-center gap-1 px-2.5 py-1 bg-surface-sunken hover:bg-surface-sunken/80 text-ink text-[11px] font-semibold rounded-control border border-border transition-colors"
                      >
                        <ArrowUpDown className="h-3 w-3" />
                        <span>{passbookSortOrder === "desc" ? "Newest First" : "Oldest First"}</span>
                      </button>
                      <button
                        onClick={() => {
                          setSelectedPhone(null);
                          setSelectedCustomerName("");
                        }}
                        className="text-xs text-primary font-bold hover:underline"
                      >
                        Deselect
                      </button>
                    </div>
                  </div>

                  {/* Customer Multi-Section Accumulated Credit Widget */}
                  {selectedPhone && (
                    <CustomerCreditSyncWidget phone={selectedPhone} />
                  )}

                  {/* Master Account Settlement Header Action Bar */}
                  {selectedPhone && passbook.length > 0 && (
                    (() => {
                      const totalCustomerOutstanding = passbook.reduce((sum, ledger) => {
                        if (ledger.status === "PAID" || ledger.status === "WRITTEN_OFF") return sum;
                        const totalPaid = ledger.payments.reduce((pSum, p) => pSum + Number(p.amount), 0);
                        return sum + Math.max(0, Number(ledger.amount) - totalPaid);
                      }, 0);

                      if (totalCustomerOutstanding <= 0) return null;

                      return (
                        <div className="flex items-center justify-between p-3 rounded-card bg-primary/10 border border-primary/25 shadow-2xs">
                          <div>
                            <span className="text-[10px] font-extrabold uppercase text-primary tracking-wider block">Single Account Settlement</span>
                            <span className="text-xs text-ink-muted">Settle lump-sum across all sales via FIFO</span>
                          </div>
                          <button
                            onClick={() => {
                              setMasterSettleAmount(totalCustomerOutstanding.toFixed(2));
                              setMasterSettleError(null);
                              setMasterSettleModalOpen(true);
                            }}
                            className="flex items-center gap-1.5 px-3.5 py-2 bg-primary text-white text-xs font-extrabold rounded-control shadow-sm hover:bg-primary-hover active:scale-[0.99] transition-all"
                          >
                            <CreditCard className="h-4 w-4" />
                            <span>Settle Account (Rs. {totalCustomerOutstanding.toFixed(2)})</span>
                          </button>
                        </div>
                      );
                    })()
                  )}


                  {isPassbookLoading ? (
                    <div className="flex justify-center py-12">
                      <Loader2 className="h-6 w-6 animate-spin text-primary" />
                    </div>
                  ) : (
                    <div className="space-y-4 overflow-y-auto max-h-[380px] pr-1 scrollbar-thin">
                      {sortedPassbook.map((ledger) => {
                        const totalPaid = ledger.payments.reduce((sum, p) => sum + Number(p.amount), 0);
                        const outstanding = Number(ledger.amount) - totalPaid;
                        const isUnsettled = ledger.status !== "PAID" && ledger.status !== "WRITTEN_OFF";

                        return (
                          <div
                            key={ledger.id}
                            className="rounded-card border border-border bg-surface-sunken p-4 space-y-3 relative overflow-hidden"
                          >
                            {/* Line head details */}
                            <div className="flex items-start justify-between">
                              <div>
                                <span className="text-[10px] uppercase font-bold text-primary tracking-wider">
                                  Origin: {ledger.source.replace("_", " ")}
                                </span>
                                <h4 className="font-bold text-ink text-xs mt-0.5">
                                  Rs. {Number(ledger.amount).toFixed(2)}
                                </h4>
                                <span className="text-[10px] text-ink-muted font-mono block mt-0.5">
                                  Given: {new Date(ledger.givenDate).toLocaleDateString()}
                                </span>
                              </div>
                              <StatusBadge status={ledger.status} className="text-[9px] px-2 py-0" />
                            </div>

                            {/* Repayments log */}
                            {ledger.payments.length > 0 && (
                              <div className="border-t border-border/40 pt-2 text-[10px] space-y-1 font-mono text-ink-muted">
                                <span className="font-bold uppercase text-[9px] text-ink block">Repayment Log:</span>
                                {ledger.payments.map((p) => (
                                  <div key={p.id} className="flex justify-between">
                                    <span>{new Date(p.paidAt).toLocaleDateString()}</span>
                                    <span className="text-success font-bold">+ Rs. {Number(p.amount).toFixed(2)}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Actions line */}
                            {isUnsettled && (
                              <div className="flex items-center gap-2 border-t border-border/40 pt-3">
                                <button
                                  onClick={() => {
                                    setSelectedLedgerId(ledger.id);
                                    setPaymentModalOpen(true);
                                  }}
                                  className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 bg-primary text-white text-[11px] font-bold rounded-control hover:bg-primary-hover active:scale-[0.99] transition-colors"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  <span>Record Payment</span>
                                </button>

                                {isAdmin && (
                                  <button
                                    onClick={() => handleWriteOff(ledger.id, outstanding)}
                                    className="px-2.5 py-1.5 border border-border hover:border-danger hover:text-danger rounded-control transition-colors"
                                    title="Write off bad debt"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="border-t border-border pt-4 text-xs space-y-2 select-none">
                  <div className="flex justify-between text-ink-muted">
                    <span>Outstanding Invoices:</span>
                    <span className="font-bold text-ink">
                      {passbook.filter((l) => l.status !== "PAID" && l.status !== "WRITTEN_OFF").length}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-ink border-t border-border/50 pt-2 select-none">
                    <span>Total Phone Balance:</span>
                    <span className="text-primary tabular-nums">
                      Rs. {passbook
                        .filter((l) => l.status !== "PAID" && l.status !== "WRITTEN_OFF")
                        .reduce((sum, l) => {
                          const paid = l.payments.reduce((s, p) => s + Number(p.amount), 0);
                          return sum + (Number(l.amount) - paid);
                        }, 0)
                        .toFixed(2)}
                    </span>
                  </div>
                </div>

              </div>
            ) : (
              <div className="flex flex-col items-center justify-center text-center py-20 text-ink-muted space-y-3 select-none flex-1">
                <History className="h-10 w-10 text-ink-muted/30" />
                <h4 className="font-bold text-sm text-ink">Passbook Viewer</h4>
                <p className="text-xs text-ink-muted max-w-[260px] leading-relaxed">
                  Select an outstanding customer ledger from the left to view active passbooks, payments, and settles.
                </p>
              </div>
            )}
          </div>
        </div>

      </div>

      {/* MODAL 4: RECORD PAYMENT */}
      <Modal
        isOpen={paymentModalOpen}
        onClose={() => {
          setPaymentModalOpen(false);
          setSelectedLedgerId(null);
          setPaymentAmount("");
          setPaymentError(null);
        }}
        title="Record Repayment Settle"
        footer={
          <>
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  if (selectedLedgerId) {
                    const ledger = passbook.find((l) => l.id === selectedLedgerId);
                    if (ledger) {
                      const totalPaid = ledger.payments.reduce((sum, p) => sum + Number(p.amount), 0);
                      const outstanding = Number(ledger.amount) - totalPaid;
                      handleWriteOff(selectedLedgerId, outstanding);
                      setPaymentModalOpen(false);
                    }
                  }
                }}
                disabled={writeOffMutation.isPending}
                className="px-4 py-2 border border-border hover:border-danger hover:text-danger text-xs font-semibold rounded-control transition-colors mr-auto"
              >
                Write Off Bad Debt
              </button>
            )}
            <button
              onClick={() => {
                setPaymentModalOpen(false);
                setSelectedLedgerId(null);
                setPaymentAmount("");
                setPaymentError(null);
              }}
              className="px-4 py-2 bg-transparent hover:bg-border text-ink-muted text-xs font-semibold rounded-control transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="payment-form"
              disabled={paymentMutation.isPending}
              className="flex items-center gap-1.5 px-4 py-2 bg-primary text-white text-xs font-semibold rounded-control shadow-sm hover:bg-primary-hover disabled:opacity-50 transition-colors"
            >
              {paymentMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Settle Payment</span>
            </button>
          </>
        }
      >
        <form id="payment-form" onSubmit={handlePaymentSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-ink-muted uppercase mb-1">
              Repayment Amount (NPR)
            </label>
            <input
              type="number"
              step="0.01"
              value={paymentAmount}
              onChange={(e) => setPaymentAmount(e.target.value)}
              placeholder="e.g. 500.00"
              required
              className="w-full rounded-control border border-border px-3 py-2 text-sm text-ink outline-none focus:border-primary"
            />
            <span className="text-[10px] text-ink-muted mt-1 block">
              Enter the payment amount collected from the guest.
            </span>
          </div>

          {paymentError && (
            <div className="rounded-control border border-danger/25 bg-danger/10 p-2.5 text-xs text-danger">
              {paymentError}
            </div>
          )}
        </form>
      </Modal>

      {/* MODAL 5: MASTER ACCOUNT SETTLEMENT */}
      <Modal
        isOpen={masterSettleModalOpen}
        onClose={() => {
          setMasterSettleModalOpen(false);
          setMasterSettleAmount("");
          setMasterSettleError(null);
        }}
        title={`Settle Customer Account — ${selectedCustomerName}`}
        footer={
          <>
            <button
              onClick={() => {
                setMasterSettleModalOpen(false);
                setMasterSettleAmount("");
                setMasterSettleError(null);
              }}
              className="px-4 py-2 bg-transparent hover:bg-border text-ink-muted text-xs font-semibold rounded-control transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="master-settle-form"
              disabled={masterSettleMutation.isPending}
              className="flex items-center gap-1.5 px-4 py-2 bg-primary text-white text-xs font-extrabold rounded-control shadow-sm hover:bg-primary-hover disabled:opacity-50 transition-colors"
            >
              {masterSettleMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Settle Lump-Sum Account</span>
            </button>
          </>
        }
      >
        <form id="master-settle-form" onSubmit={handleMasterSettleSubmit} className="space-y-4">
          <div className="rounded-card bg-surface-sunken p-3 border border-border space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-ink-muted">Customer Name:</span>
              <span className="font-bold text-ink">{selectedCustomerName}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-ink-muted">Phone Number:</span>
              <span className="font-mono text-ink">{selectedPhone}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-ink-muted uppercase mb-1">
              Payment Amount (NPR)
            </label>
            <input
              type="number"
              step="0.01"
              value={masterSettleAmount}
              onChange={(e) => setMasterSettleAmount(e.target.value)}
              placeholder="e.g. 5000.00"
              required
              className="w-full rounded-control border border-border px-3 py-2 text-sm text-ink outline-none focus:border-primary font-mono font-bold"
            />
            <span className="text-[10px] text-ink-muted mt-1 block">
              Funds will be automatically allocated across open invoices in First-In, First-Out (FIFO) chronological order.
            </span>
          </div>

          {masterSettleError && (
            <div className="rounded-control border border-danger/25 bg-danger/10 p-2.5 text-xs text-danger">
              {masterSettleError}
            </div>
          )}
        </form>
      </Modal>

      {/* MODAL 6: ADD LEGACY CUSTOMER OPENING BALANCE */}
      <Modal
        isOpen={openingModalOpen}
        onClose={() => {
          setOpeningModalOpen(false);
          setOpeningError(null);
        }}
        title="Record Legacy Customer Past Dues (Pre-System Opening Balance)"
        footer={
          <>
            <button
              type="button"
              onClick={() => setOpeningModalOpen(false)}
              className="px-4 py-2 bg-transparent hover:bg-border text-ink-muted text-xs font-semibold rounded-control transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="opening-balance-form"
              disabled={openingMutation.isPending}
              className="flex items-center gap-1.5 px-4 py-2 bg-primary text-white text-xs font-semibold rounded-control shadow-sm hover:bg-primary-hover disabled:opacity-50 transition-colors"
            >
              {openingMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Past Due Record</span>
            </button>
          </>
        }
      >
        <form id="opening-balance-form" onSubmit={handleOpeningSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-ink-muted uppercase mb-1">
              Customer Full Name *
            </label>
            <input
              type="text"
              value={openingName}
              onChange={(e) => setOpeningName(e.target.value)}
              placeholder="e.g. Ramesh Sharma"
              required
              className="w-full rounded-control border border-border px-3 py-2 text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-ink-muted uppercase mb-1">
              Mobile Phone Number *
            </label>
            <input
              type="text"
              value={openingPhone}
              onChange={(e) => setOpeningPhone(e.target.value)}
              placeholder="e.g. 9841000000"
              required
              className="w-full rounded-control border border-border px-3 py-2 text-sm text-ink outline-none focus:border-primary font-mono"
            />
            <span className="text-[10px] text-ink-muted mt-1 block">
              Enter customer mobile number. If customer already exists, this record will be appended to their unified credit passbook.
            </span>
          </div>

          {/* Live lookup hint if phone entered */}
          {openingPhone.trim().length >= 3 && (
            <CustomerCreditSyncWidget phone={openingPhone} />
          )}

          <div>
            <label className="block text-xs font-bold text-ink-muted uppercase mb-1">
              Opening Outstanding Due Amount (NPR) *
            </label>
            <input
              type="number"
              step="0.01"
              value={openingAmount}
              onChange={(e) => setOpeningAmount(e.target.value)}
              placeholder="e.g. 3500.00"
              required
              className="w-full rounded-control border border-border px-3 py-2 text-sm text-ink outline-none focus:border-primary font-mono font-bold"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-ink-muted uppercase mb-1">
                Debt Incurred Date
              </label>
              <input
                type="date"
                value={openingGivenDate}
                onChange={(e) => setOpeningGivenDate(e.target.value)}
                className="w-full rounded-control border border-border px-3 py-2 text-sm text-ink outline-none focus:border-primary"
              />
              <span className="text-[10px] text-ink-muted mt-1 block">
                Original date when credit was taken.
              </span>
            </div>

            <div>
              <label className="block text-xs font-bold text-ink-muted uppercase mb-1">
                Payment Due Date
              </label>
              <input
                type="date"
                value={openingDueDate}
                onChange={(e) => setOpeningDueDate(e.target.value)}
                className="w-full rounded-control border border-border px-3 py-2 text-sm text-ink outline-none focus:border-primary"
              />
              <span className="text-[10px] text-ink-muted mt-1 block">
                Defaults to 30 days if left blank.
              </span>
            </div>
          </div>

          {openingError && (
            <div className="rounded-control border border-danger/25 bg-danger/10 p-2.5 text-xs text-danger">
              {openingError}
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
