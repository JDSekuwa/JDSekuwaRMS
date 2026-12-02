import { superuserPrisma } from "../lib/prisma";
import { assertAdminOrSuper, type DateRange } from "./reports.shared";

/**
 * Returns raw item purchase cost report.
 */
export async function getPurchaseCostReport(range: DateRange, userId: string) {
  await assertAdminOrSuper(userId);

  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const end = new Date(range.end);
  end.setHours(23, 59, 59, 999);

  const purchases = await superuserPrisma.purchase.findMany({
    where: { purchasedAt: { gte: start, lte: end } },
    include: { rawItem: true },
  });

  const summaryMap = new Map<string, { name: string; qty: number; totalCost: number }>();
  let grandTotal = 0;

  for (const p of purchases) {
    const existing = summaryMap.get(p.rawItemId);
    const pQty = Number(p.qty);
    const pCost = Number(p.totalCost);
    grandTotal += pCost;
    if (existing) {
      existing.qty += pQty;
      existing.totalCost += pCost;
    } else {
      summaryMap.set(p.rawItemId, {
        name: p.rawItem.name,
        qty: pQty,
        totalCost: pCost,
      });
    }
  }

  return {
    totalCost: grandTotal,
    items: Array.from(summaryMap.values()),
  };
}

/**
 * Returns outstanding, overdue, and written-off credit ledger totals.
 */
export async function getCreditOutstandingReport(userId: string) {
  await assertAdminOrSuper(userId);

  const ledgers = await superuserPrisma.creditLedger.findMany({
    include: { payments: true },
  });

  let totalOutstanding = 0;
  let totalOverdue = 0;
  let totalWrittenOff = 0;
  const activePhones = new Set<string>();
  const now = new Date();

  for (const ledger of ledgers) {
    if (ledger.status === "WRITTEN_OFF") {
      totalWrittenOff += Number(ledger.amount);
    } else if (ledger.status !== "PAID") {
      const paid = ledger.payments.reduce((sum, p) => sum + Number(p.amount), 0);
      const outstanding = Number(ledger.amount) - paid;
      if (outstanding > 0) {
        totalOutstanding += outstanding;
        activePhones.add(ledger.phone);
        if (new Date(ledger.dueDate) < now) {
          totalOverdue += outstanding;
        }
      }
    }
  }

  return {
    totalOutstanding,
    totalOverdue,
    totalWrittenOff,
    activeCustomersCount: activePhones.size,
  };
}

/**
 * Returns room occupancy rate calculations.
 */
export async function getRoomOccupancyReport(range: DateRange, userId: string) {
  await assertAdminOrSuper(userId);

  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const end = new Date(range.end);
  end.setHours(23, 59, 59, 999);

  const totalRooms = await superuserPrisma.room.count();
  const occupiedRoomsCount = await superuserPrisma.room.count({
    where: { status: "OCCUPIED" },
  });

  const stays = await superuserPrisma.roomStay.findMany({
    where: { checkIn: { gte: start, lte: end } },
    include: { room: true },
  });

  const totalNightsSold = stays.reduce((sum, s) => sum + s.numNights, 0);
  const totalRoomRevenue = stays.reduce((sum, s) => sum + s.numNights * Number(s.room.nightlyRate), 0);

  return {
    totalRooms,
    occupiedRoomsCount,
    totalNightsSold,
    totalRoomRevenue,
  };
}
