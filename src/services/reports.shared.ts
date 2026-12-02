import { superuserPrisma } from "../lib/prisma";
import {
  Prisma,
  Role,
  TableOrderStatus,
  RoomStayStatus,
} from "../generated/prisma/client";
import { ForbiddenError } from "../lib/errors";
import { getCachedProfile } from "./auth.service";

/**
 * Converts a Prisma Decimal, number, or string into integer paisa (1/100th unit)
 * using string parsing to avoid floating-point multiplication drift.
 */
export function toPaisa(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const raw = typeof value === "string" ? value.trim() : value.toString();
  if (!raw || raw === "-" || raw === "+") return 0;

  const neg = raw.startsWith("-");
  const unsigned = neg || raw.startsWith("+") ? raw.slice(1) : raw;
  const [wholePart = "0", fracPart = ""] = unsigned.split(".");
  const whole = parseInt(wholePart || "0", 10);
  const frac = parseInt((fracPart + "00").slice(0, 2), 10);

  if (Number.isNaN(whole) || Number.isNaN(frac)) {
    throw new Error(`Invalid decimal value: ${raw}`);
  }

  const total = whole * 100 + frac;
  return neg ? (total === 0 ? 0 : -total) : total;
}

/**
 * Converts integer paisa back to a 2-decimal currency number.
 */
export function fromPaisa(paisa: number): number {
  const rounded = Math.round(paisa);
  return rounded === 0 ? 0 : rounded / 100;
}

export interface DateRange {
  start: Date;
  end: Date;
}

export interface DailySalesMetric {
  date: string;
  quickSales: number;
  tableSales: number;
  roomSales: number;
  totalSales: number;
  purchaseExpenses: number;
  operationalExpenses: number;
  totalExpenses: number;
  netProfit: number;
  cogs: number | null;
  grossProfit: number | null;
  accountingNetProfit: number | null;
}

export interface SalesReportSummary {
  quickSales: number;
  tableSales: number;
  roomSales: number;
  totalSales: number;
  creditSales: number;
  creditStillDue: number;
  purchaseExpenses: number;
  operationalExpenses: number;
  totalExpenses: number;
  netProfit: number;
  cogs: number | null;
  grossProfit: number | null;
  writeOffs: number | null;
  accountingNetProfit: number | null;
  startDate: string;
  endDate: string;
}

export interface SalesReportResponse {
  summary: SalesReportSummary;
  dailyBreakdown: DailySalesMetric[];
}

export interface PeriodOrderItem {
  menuItemId: string;
  qty: number;
  unitPrice: Prisma.Decimal;
  date: Date | null;
  menuItemName: string | null;
}

export async function assertAdminOrSuper(userId: string) {
  const profile = await getCachedProfile(userId);
  if (!profile) {
    throw new Error("Caller profile not found");
  }
  if (profile.role !== Role.ADMIN && profile.role !== Role.SUPER_ADMIN) {
    throw new ForbiddenError("Only Admins and Super Admins can access operational reports");
  }
  return profile;
}

export async function assertSuperAdmin(userId: string) {
  const profile = await getCachedProfile(userId);
  if (!profile) {
    throw new Error("Caller profile not found");
  }
  if (profile.role !== Role.SUPER_ADMIN) {
    throw new ForbiddenError("Only Super Admins can access profitability reports");
  }
  return profile;
}

/**
 * Fetches non-void order items across Quick Sales, Closed Table Orders, and Checked-out Room Stays.
 */
export async function fetchPeriodOrderItems(
  start: Date,
  end: Date,
  client: Prisma.TransactionClient | typeof superuserPrisma = superuserPrisma
): Promise<PeriodOrderItem[]> {
  const [quickItems, tableItems, roomItems] = await Promise.all([
    client.orderItem.findMany({
      where: { quickSale: { createdAt: { gte: start, lte: end } } },
      select: {
        menuItemId: true,
        qty: true,
        unitPrice: true,
        quickSale: { select: { createdAt: true } },
        menuItem: { select: { name: true } },
      },
    }),
    client.orderItem.findMany({
      where: {
        tableOrder: {
          status: TableOrderStatus.CLOSED,
          updatedAt: { gte: start, lte: end },
        },
      },
      select: {
        menuItemId: true,
        qty: true,
        unitPrice: true,
        tableOrder: { select: { updatedAt: true } },
        menuItem: { select: { name: true } },
      },
    }),
    client.orderItem.findMany({
      where: {
        isVoid: false,
        roomStay: {
          status: RoomStayStatus.CHECKED_OUT,
          actualCheckOut: { gte: start, lte: end },
        },
      },
      select: {
        menuItemId: true,
        qty: true,
        unitPrice: true,
        roomStay: { select: { actualCheckOut: true } },
        menuItem: { select: { name: true } },
      },
    }),
  ]);

  return [
    ...quickItems.map((i) => ({
      menuItemId: i.menuItemId,
      qty: i.qty,
      unitPrice: i.unitPrice,
      date: i.quickSale?.createdAt ?? null,
      menuItemName: i.menuItem?.name ?? null,
    })),
    ...tableItems.map((i) => ({
      menuItemId: i.menuItemId,
      qty: i.qty,
      unitPrice: i.unitPrice,
      date: i.tableOrder?.updatedAt ?? null,
      menuItemName: i.menuItem?.name ?? null,
    })),
    ...roomItems.map((i) => ({
      menuItemId: i.menuItemId,
      qty: i.qty,
      unitPrice: i.unitPrice,
      date: i.roomStay?.actualCheckOut ?? null,
      menuItemName: i.menuItem?.name ?? null,
    })),
  ];
}
