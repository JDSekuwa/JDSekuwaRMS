import { superuserPrisma } from "../lib/prisma";
import {
  Prisma,
  TableOrderStatus,
  RoomStayStatus,
  CreditSource,
  CreditStatus,
} from "../generated/prisma/client";
import { toLocalDateKey } from "../lib/utils";
import { computeCostPerUnitBatch } from "./inventory.service";
import {
  toPaisa,
  fromPaisa,
  assertAdminOrSuper,
  assertSuperAdmin,
  fetchPeriodOrderItems,
  type DateRange,
  type DailySalesMetric,
  type SalesReportResponse,
} from "./reports.shared";

/**
 * Returns today's sales summary.
 */
export async function getDailySalesSummary(userId: string) {
  await assertAdminOrSuper(userId);

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  // 1. Quick Sales
  const quick = await superuserPrisma.quickSale.findMany({
    where: { createdAt: { gte: todayStart, lte: todayEnd } }
  });
  const quickTotal = quick.reduce((sum, s) => sum + Number(s.total), 0);

  // 2. Table Orders
  const table = await superuserPrisma.tableOrder.findMany({
    where: {
      status: TableOrderStatus.CLOSED,
      updatedAt: { gte: todayStart, lte: todayEnd }
    }
  });
  const tableTotal = table.reduce((sum, o) => sum + Number(o.total || 0), 0);

  // 3. Room Stays
  const room = await superuserPrisma.roomStay.findMany({
    where: {
      status: RoomStayStatus.CHECKED_OUT,
      actualCheckOut: { gte: todayStart, lte: todayEnd }
    },
    include: {
      room: true,
      orderItems: true
    }
  });
  const roomTotal = room.reduce((sum, stay) => {
    const roomCharge = stay.numNights * Number(stay.room.nightlyRate);
    const foodCharges = stay.orderItems.reduce((fSum, item) => fSum + Number(item.qty) * Number(item.unitPrice), 0);
    return sum + roomCharge + foodCharges;
  }, 0);

  return {
    date: new Date().toISOString().split("T")[0],
    quickSales: quickTotal,
    tableSales: tableTotal,
    roomSales: roomTotal,
    totalSales: quickTotal + tableTotal + roomTotal
  };
}

/**
 * Returns a comprehensive sales and expense report across an arbitrary date range (Today, 7 days, 15 days, 30 days, custom).
 * Combines gross sales revenue and operational expenses (purchases) with net profit metrics.
 * Executes in O(1) constant-time batched queries (no N+1 queries).
 */
export async function getSalesReport(range: DateRange, userId: string): Promise<SalesReportResponse> {
  await assertSuperAdmin(userId);
  const isSuperAdmin = true;

  const start = new Date(range.start);
  const end = new Date(range.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error("Invalid date range");
  }
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  if (start > end) {
    throw new Error("startDate cannot be after endDate");
  }

  // 1. Sequential queries inside a RepeatableRead transaction for a consistent snapshot
  const {
    quickSales,
    tableOrders,
    roomStays,
    purchases,
    expenses,
    periodCreditLedgers,
    orderItems,
    writeOffsList,
  } = await superuserPrisma.$transaction(
    async (tx) => {
      const quickSales = await tx.quickSale.findMany({
        where: { createdAt: { gte: start, lte: end } },
        select: { createdAt: true, total: true }
      });
      const tableOrders = await tx.tableOrder.findMany({
        where: {
          status: TableOrderStatus.CLOSED,
          updatedAt: { gte: start, lte: end }
        },
        select: { updatedAt: true, total: true }
      });
      const roomStays = await tx.roomStay.findMany({
        where: {
          status: RoomStayStatus.CHECKED_OUT,
          actualCheckOut: { gte: start, lte: end }
        },
        include: {
          room: true,
          orderItems: {
            where: { isVoid: false }
          }
        }
      });
      const purchases = await tx.purchase.findMany({
        where: { purchasedAt: { gte: start, lte: end } },
        select: { purchasedAt: true, totalCost: true }
      });
      const expenses = await tx.expense.findMany({
        where: { date: { gte: start, lte: end } },
        select: { date: true, amount: true }
      });
      const periodCreditLedgers = await tx.creditLedger.findMany({
        where: {
          source: {
            in: [CreditSource.QUICK_SELL, CreditSource.TABLE_SALE, CreditSource.ROOM_STAY]
          },
          givenDate: { gte: start, lte: end }
        },
        select: {
          amount: true,
          status: true,
          payments: {
            select: { amount: true }
          }
        }
      });

      const orderItems = isSuperAdmin
        ? await fetchPeriodOrderItems(start, end, tx)
        : [];

      const writeOffsList = isSuperAdmin
        ? await tx.creditLedger.findMany({
            where: {
              status: CreditStatus.WRITTEN_OFF,
              updatedAt: { gte: start, lte: end }
            },
            select: { amount: true, updatedAt: true }
          })
        : [];

      return {
        quickSales,
        tableOrders,
        roomStays,
        purchases,
        expenses,
        periodCreditLedgers,
        orderItems,
        writeOffsList,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
  );

  // 2. Pre-populate daily buckets in integer paisa for every date in range
  const dailyPaisaMap = new Map<string, {
    quickSales: number;
    tableSales: number;
    roomSales: number;
    purchaseExpenses: number;
    operationalExpenses: number;
  }>();
  const iter = new Date(start);
  while (iter <= end) {
    dailyPaisaMap.set(toLocalDateKey(iter), {
      quickSales: 0,
      tableSales: 0,
      roomSales: 0,
      purchaseExpenses: 0,
      operationalExpenses: 0,
    });
    iter.setDate(iter.getDate() + 1);
  }

  // 3. Bucket Quick Sales (paisa)
  for (const s of quickSales) {
    const bucket = dailyPaisaMap.get(toLocalDateKey(s.createdAt));
    if (bucket) {
      bucket.quickSales += toPaisa(s.total);
    }
  }

  // 4. Bucket Closed Table Dine-in Orders (paisa)
  for (const o of tableOrders) {
    if (!o.updatedAt) continue;
    const bucket = dailyPaisaMap.get(toLocalDateKey(o.updatedAt));
    if (bucket) {
      bucket.tableSales += toPaisa(o.total);
    }
  }

  // 5. Bucket Checked-out Room Stays (Nightly Rate + Food Charges in paisa)
  for (const rs of roomStays) {
    if (!rs.actualCheckOut) continue;
    const bucket = dailyPaisaMap.get(toLocalDateKey(rs.actualCheckOut));
    if (bucket) {
      const roomChargePaisa = rs.numNights * toPaisa(rs.room.nightlyRate);
      const foodChargesPaisa = rs.orderItems.reduce(
        (sum: number, item) => sum + Math.round(Number(item.qty || 0) * toPaisa(item.unitPrice)),
        0
      );
      bucket.roomSales += roomChargePaisa + foodChargesPaisa;
    }
  }

  // 6. Bucket Inventory Purchases (paisa)
  for (const p of purchases) {
    if (!p.purchasedAt) continue;
    const bucket = dailyPaisaMap.get(toLocalDateKey(p.purchasedAt));
    if (bucket) {
      bucket.purchaseExpenses += toPaisa(p.totalCost);
    }
  }

  // 6b. Bucket Operational Expenses (paisa)
  for (const e of expenses) {
    if (!e.date) continue;
    const bucket = dailyPaisaMap.get(toLocalDateKey(e.date));
    if (bucket) {
      bucket.operationalExpenses += toPaisa(e.amount);
    }
  }

  // 6c. Bucket Daily COGS & Write-offs (Super Admin Only)
  const dailyCogsPaisaMap = new Map<string, number>();
  const dailyWriteOffsPaisaMap = new Map<string, number>();
  let totalCogsPaisa = 0;
  let totalWriteOffsPaisa = 0;

  if (isSuperAdmin) {
    const costCache = await computeCostPerUnitBatch(orderItems.map((i) => i.menuItemId));

    for (const item of orderItems) {
      const costPerUnit = costCache.get(item.menuItemId) ?? 0;
      const itemCogsPaisa = Math.round(Number(item.qty) * costPerUnit * 100);
      totalCogsPaisa += itemCogsPaisa;
      if (item.date) {
        const key = toLocalDateKey(item.date);
        dailyCogsPaisaMap.set(key, (dailyCogsPaisaMap.get(key) ?? 0) + itemCogsPaisa);
      }
    }

    for (const w of writeOffsList) {
      const wPaisa = toPaisa(w.amount);
      totalWriteOffsPaisa += wPaisa;
      if (w.updatedAt) {
        const key = toLocalDateKey(w.updatedAt);
        dailyWriteOffsPaisaMap.set(key, (dailyWriteOffsPaisaMap.get(key) ?? 0) + wPaisa);
      }
    }
  }

  // 7. Aggregate Totals in paisa, converting to floats only at return
  let totalQuickPaisa = 0;
  let totalTablePaisa = 0;
  let totalRoomPaisa = 0;
  let totalPurchasesPaisa = 0;
  let totalOperationalPaisa = 0;

  const dailyBreakdown: DailySalesMetric[] = Array.from(dailyPaisaMap.entries()).map(([date, d]) => {
    totalQuickPaisa += d.quickSales;
    totalTablePaisa += d.tableSales;
    totalRoomPaisa += d.roomSales;
    totalPurchasesPaisa += d.purchaseExpenses;
    totalOperationalPaisa += d.operationalExpenses;

    const daySalesPaisa = d.quickSales + d.tableSales + d.roomSales;
    const dayExpensesPaisa = d.purchaseExpenses + d.operationalExpenses;
    const dayNetPaisa = daySalesPaisa - dayExpensesPaisa;

    if (!isSuperAdmin) {
      return {
        date,
        quickSales: fromPaisa(d.quickSales),
        tableSales: fromPaisa(d.tableSales),
        roomSales: fromPaisa(d.roomSales),
        totalSales: fromPaisa(daySalesPaisa),
        purchaseExpenses: fromPaisa(d.purchaseExpenses),
        operationalExpenses: fromPaisa(d.operationalExpenses),
        totalExpenses: fromPaisa(dayExpensesPaisa),
        netProfit: fromPaisa(dayNetPaisa),
        cogs: null,
        grossProfit: null,
        accountingNetProfit: null,
      };
    }

    const dayCogsPaisa = dailyCogsPaisaMap.get(date) ?? 0;
    const dayWriteOffsPaisa = dailyWriteOffsPaisaMap.get(date) ?? 0;
    return {
      date,
      quickSales: fromPaisa(d.quickSales),
      tableSales: fromPaisa(d.tableSales),
      roomSales: fromPaisa(d.roomSales),
      totalSales: fromPaisa(daySalesPaisa),
      purchaseExpenses: fromPaisa(d.purchaseExpenses),
      operationalExpenses: fromPaisa(d.operationalExpenses),
      totalExpenses: fromPaisa(dayExpensesPaisa),
      netProfit: fromPaisa(dayNetPaisa),
      cogs: fromPaisa(dayCogsPaisa),
      grossProfit: fromPaisa(daySalesPaisa - dayCogsPaisa),
      accountingNetProfit: fromPaisa(daySalesPaisa - dayCogsPaisa - d.operationalExpenses - dayWriteOffsPaisa),
    };
  });

  const grandTotalPaisa = totalQuickPaisa + totalTablePaisa + totalRoomPaisa;
  const totalExpensesPaisa = totalPurchasesPaisa + totalOperationalPaisa;
  const netProfitPaisa = grandTotalPaisa - totalExpensesPaisa;

  const totalQuick = fromPaisa(totalQuickPaisa);
  const totalTable = fromPaisa(totalTablePaisa);
  const totalRoom = fromPaisa(totalRoomPaisa);
  const totalPurchases = fromPaisa(totalPurchasesPaisa);
  const totalOperational = fromPaisa(totalOperationalPaisa);
  const grandTotal = fromPaisa(grandTotalPaisa);
  const totalExpenses = fromPaisa(totalExpensesPaisa);
  const netProfit = fromPaisa(netProfitPaisa);

  let creditSalesPaisa = 0;
  let creditStillDuePaisa = 0;

  for (const ledger of periodCreditLedgers) {
    const amountPaisa = toPaisa(ledger.amount);
    creditSalesPaisa += amountPaisa;

    if (ledger.status === CreditStatus.PENDING || ledger.status === CreditStatus.PARTIAL) {
      const paidPaisa = ledger.payments.reduce((sum, p) => sum + toPaisa(p.amount), 0);
      creditStillDuePaisa += Math.max(0, amountPaisa - paidPaisa);
    }
  }

  const cogs = isSuperAdmin ? fromPaisa(totalCogsPaisa) : null;
  const writeOffs = isSuperAdmin ? fromPaisa(totalWriteOffsPaisa) : null;
  const grossProfit = isSuperAdmin ? fromPaisa(grandTotalPaisa - totalCogsPaisa) : null;
  const accountingNetProfit = isSuperAdmin
    ? fromPaisa(grandTotalPaisa - totalCogsPaisa - totalOperationalPaisa - totalWriteOffsPaisa)
    : null;

  return {
    summary: {
      quickSales: totalQuick,
      tableSales: totalTable,
      roomSales: totalRoom,
      totalSales: grandTotal,
      creditSales: fromPaisa(creditSalesPaisa),
      creditStillDue: fromPaisa(creditStillDuePaisa),
      purchaseExpenses: totalPurchases,
      operationalExpenses: totalOperational,
      totalExpenses,
      netProfit,
      cogs,
      grossProfit,
      writeOffs,
      accountingNetProfit,
      startDate: toLocalDateKey(start),
      endDate: toLocalDateKey(end)
    },
    dailyBreakdown
  };
}

/**
 * Returns a monthly sales trend array over a date range.
 */
export async function getSalesTrend(range: DateRange, userId: string) {
  await assertAdminOrSuper(userId);

  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const end = new Date(range.end);
  end.setHours(23, 59, 59, 999);

  // Build key-value map for monthly aggregates (YYYY-MM)
  const trendMap = new Map<string, { date: string; quickSales: number; tableSales: number; roomSales: number; totalSales: number }>();

  // Pre-populate all months in range
  const curMonth = new Date(start.getFullYear(), start.getMonth(), 1);
  const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
  while (curMonth <= endMonth) {
    const monthStr = `${curMonth.getFullYear()}-${String(curMonth.getMonth() + 1).padStart(2, "0")}`;
    trendMap.set(monthStr, {
      date: monthStr,
      quickSales: 0,
      tableSales: 0,
      roomSales: 0,
      totalSales: 0
    });
    curMonth.setMonth(curMonth.getMonth() + 1);
  }

  // Helper to extract YYYY-MM from a Date
  const toMonthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

  // Load datasets
  const quick = await superuserPrisma.quickSale.findMany({
    where: { createdAt: { gte: start, lte: end } }
  });
  const table = await superuserPrisma.tableOrder.findMany({
    where: {
      status: TableOrderStatus.CLOSED,
      updatedAt: { gte: start, lte: end }
    }
  });
  const room = await superuserPrisma.roomStay.findMany({
    where: {
      status: RoomStayStatus.CHECKED_OUT,
      actualCheckOut: { gte: start, lte: end }
    },
    include: {
      room: true,
      orderItems: true
    }
  });

  // Populate aggregates
  for (const s of quick) {
    const monthKey = toMonthKey(s.createdAt);
    const existing = trendMap.get(monthKey);
    if (existing) {
      existing.quickSales += Number(s.total);
    }
  }

  for (const o of table) {
    if (!o.updatedAt) continue;
    const monthKey = toMonthKey(o.updatedAt);
    const existing = trendMap.get(monthKey);
    if (existing) {
      existing.tableSales += Number(o.total || 0);
    }
  }

  for (const rs of room) {
    if (!rs.actualCheckOut) continue;
    const monthKey = toMonthKey(rs.actualCheckOut);
    const existing = trendMap.get(monthKey);
    if (existing) {
      const roomCharge = rs.numNights * Number(rs.room.nightlyRate);
      const foodCharges = rs.orderItems.reduce((sum, item) => sum + Number(item.qty) * Number(item.unitPrice), 0);
      existing.roomSales += roomCharge + foodCharges;
    }
  }

  // Sum totalSales for all entries
  const result = Array.from(trendMap.values());
  for (const entry of result) {
    entry.totalSales = entry.quickSales + entry.tableSales + entry.roomSales;
  }

  return result;
}

/**
 * Returns item-wise quantity and revenue summaries (best/slow sellers).
 */
export async function getItemWiseSales(range: DateRange, userId: string) {
  await assertAdminOrSuper(userId);

  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const end = new Date(range.end);
  end.setHours(23, 59, 59, 999);

  const allItems = await fetchPeriodOrderItems(start, end);

  const summaryMap = new Map<string, { name: string; qty: number; revenue: number }>();
  for (const item of allItems) {
    if (!item.menuItemName) continue;
    const existing = summaryMap.get(item.menuItemId);
    const itemQty = Number(item.qty);
    const itemRev = itemQty * Number(item.unitPrice);
    if (existing) {
      existing.qty += itemQty;
      existing.revenue += itemRev;
    } else {
      summaryMap.set(item.menuItemId, {
        name: item.menuItemName,
        qty: itemQty,
        revenue: itemRev
      });
    }
  }

  const sorted = Array.from(summaryMap.values()).sort((a, b) => b.qty - a.qty);
  const bestSellers = sorted.slice(0, 5);
  const slowSellers = [...sorted].reverse().slice(0, 5);

  return { bestSellers, slowSellers };
}

/**
 * Computes profitability statistics (Sales minus Purchases).
 * Gated to Super Admin only.
 */
export async function getProfitSummary(range: DateRange, userId: string) {
  await assertSuperAdmin(userId);

  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const end = new Date(range.end);
  end.setHours(23, 59, 59, 999);

  // 1. Sales Calculations
  const quick = await superuserPrisma.quickSale.findMany({
    where: { createdAt: { gte: start, lte: end } }
  });
  const quickTotal = quick.reduce((sum, s) => sum + Number(s.total), 0);

  const table = await superuserPrisma.tableOrder.findMany({
    where: {
      status: TableOrderStatus.CLOSED,
      updatedAt: { gte: start, lte: end }
    }
  });
  const tableTotal = table.reduce((sum, o) => sum + Number(o.total || 0), 0);

  const room = await superuserPrisma.roomStay.findMany({
    where: {
      status: RoomStayStatus.CHECKED_OUT,
      actualCheckOut: { gte: start, lte: end }
    },
    include: { room: true, orderItems: true }
  });
  const roomTotal = room.reduce((sum, s) => {
    const roomCharge = s.numNights * Number(s.room.nightlyRate);
    const foodCharges = s.orderItems.reduce((fSum, item) => fSum + Number(item.qty) * Number(item.unitPrice), 0);
    return sum + roomCharge + foodCharges;
  }, 0);

  const totalSales = quickTotal + tableTotal + roomTotal;

  // 2. COGS & Margin Calculations
  const allItems = await fetchPeriodOrderItems(start, end);
  const itemQtyMap = new Map<string, number>();
  for (const item of allItems) {
    const qty = Number(item.qty);
    itemQtyMap.set(item.menuItemId, (itemQtyMap.get(item.menuItemId) || 0) + qty);
  }

  const costMap = await computeCostPerUnitBatch(Array.from(itemQtyMap.keys()));
  let totalCogs = 0;
  for (const [menuItemId, qty] of itemQtyMap.entries()) {
    const costPerUnit = costMap.get(menuItemId) ?? 0;
    totalCogs += qty * costPerUnit;
  }

  // 3. Write-off Calculations (Operating Losses)
  const writeOffsList = await superuserPrisma.creditLedger.findMany({
    where: {
      status: "WRITTEN_OFF",
      updatedAt: { gte: start, lte: end }
    }
  });
  const totalWrittenOff = writeOffsList.reduce((sum, w) => sum + Number(w.amount), 0);

  // 4. Purchases Calculations (kept for stats)
  const purchases = await superuserPrisma.purchase.findMany({
    where: { purchasedAt: { gte: start, lte: end } }
  });
  const totalPurchaseCost = purchases.reduce((sum, p) => sum + Number(p.totalCost), 0);

  const grossProfit = totalSales - totalCogs;
  const netProfit = grossProfit - totalWrittenOff;

  return {
    totalSales,
    totalPurchaseCost,
    cogs: totalCogs,
    grossProfit,
    writeOffs: totalWrittenOff,
    netProfit
  };
}

/**
 * Returns a report of COGS per menu item sold in the date range.
 */
export async function getCogsReport(range: DateRange, userId: string) {
  await assertAdminOrSuper(userId);

  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const end = new Date(range.end);
  end.setHours(23, 59, 59, 999);

  const allItems = await fetchPeriodOrderItems(start, end);

  const summaryMap = new Map<string, { name: string; qty: number }>();
  for (const item of allItems) {
    if (!item.menuItemName) continue;
    const existing = summaryMap.get(item.menuItemId);
    const itemQty = Number(item.qty);
    if (existing) {
      existing.qty += itemQty;
    } else {
      summaryMap.set(item.menuItemId, {
        name: item.menuItemName,
        qty: itemQty
      });
    }
  }

  const costMap = await computeCostPerUnitBatch(Array.from(summaryMap.keys()));
  const items = [];
  let totalCogs = 0;

  for (const [menuItemId, data] of summaryMap.entries()) {
    const costPerUnit = costMap.get(menuItemId) ?? 0;
    const subtotalCogs = data.qty * costPerUnit;
    totalCogs += subtotalCogs;
    items.push({
      menuItemId,
      name: data.name,
      qty: data.qty,
      costPerUnit,
      subtotalCogs
    });
  }

  // Sort by subtotalCogs desc
  items.sort((a, b) => b.subtotalCogs - a.subtotalCogs);

  return {
    totalCogs,
    items
  };
}
