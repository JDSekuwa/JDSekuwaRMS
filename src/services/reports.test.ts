import { describe, it, expect, beforeAll, afterEach, afterAll } from "vitest";
import { superuserPrisma } from "../lib/prisma";
import { getDailySalesSummary, getProfitSummary, getSalesReport, toPaisa, fromPaisa } from "./reports.service";
import { Role, Prisma, CreditSource, CreditStatus } from "../generated/prisma/client";
import { ForbiddenError } from "../lib/errors";

describe("Reports Service Integration Tests (Stage B-7)", () => {
  let workerId: string;
  let adminId: string;
  let superadminId: string;
  let testQuickSaleId: string;
  let testPurchaseId: string;
  let rawPorkId: string;

  beforeAll(async () => {
    // 1. Fetch test profiles
    const worker = await superuserPrisma.profile.findFirst({ where: { role: Role.WORKER } });
    const admin = await superuserPrisma.profile.findFirst({ where: { role: Role.ADMIN } });
    const superadmin = await superuserPrisma.profile.findFirst({ where: { role: Role.SUPER_ADMIN } });
    
    if (!worker || !admin || !superadmin) {
      throw new Error("Seeded profiles not found. Run seed-profiles.ts first.");
    }
    workerId = worker.id;
    adminId = admin.id;
    superadminId = superadmin.id;

    // 2. Fetch test raw item for purchase link
    const raw = await superuserPrisma.rawItem.findFirst();
    if (!raw) {
      throw new Error("No raw items found. Seed the database first.");
    }
    rawPorkId = raw.id;

    // 3. Create test quick sale
    const sale = await superuserPrisma.quickSale.create({
      data: {
        paymentType: "CASH",
        subtotal: 500.00,
        discount: 0,
        total: 500.00,
        cashierId: superadminId
      }
    });
    testQuickSaleId = sale.id;

    // 4. Create test purchase
    const purchase = await superuserPrisma.purchase.create({
      data: {
        rawItemId: rawPorkId,
        qty: 1,
        unitCost: 150.00,
        totalCost: 150.00,
        recordedById: superadminId
      }
    });
    testPurchaseId = purchase.id;
  });

  afterEach(async () => {
    // No-op - we clean up database structures in afterAll or just keep them isolated.
  });

  afterAll(async () => {
    // Clean up created logs
    if (testPurchaseId) {
      await superuserPrisma.purchase.delete({ where: { id: testPurchaseId } }).catch(() => {});
    }
    if (testQuickSaleId) {
      await superuserPrisma.quickSale.delete({ where: { id: testQuickSaleId } }).catch(() => {});
    }
  });

  it("should calculate getDailySalesSummary correctly including the seeded QuickSale", async () => {
    const summary = await getDailySalesSummary(adminId);

    expect(summary).toBeDefined();
    expect(summary.date).toBe(new Date().toISOString().split("T")[0]);
    expect(summary.quickSales).toBeGreaterThanOrEqual(500.00);
    expect(summary.totalSales).toBe(summary.quickSales + summary.tableSales + summary.roomSales);
  });

  it("should calculate getProfitSummary correctly for SUPER_ADMIN using COGS-based gross profit", async () => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const profit = await getProfitSummary({ start: todayStart, end: todayEnd }, superadminId);

    expect(profit).toBeDefined();
    expect(profit.totalSales).toBeGreaterThanOrEqual(500.00);
    expect(profit.totalPurchaseCost).toBeGreaterThanOrEqual(150.00);
    expect(profit.grossProfit).toBe(profit.totalSales - profit.cogs);
    expect(profit.netProfit).toBe(profit.grossProfit - profit.writeOffs);
  });

  it("should reject non-Super-Admin callers from accessing getProfitSummary", async () => {
    const todayStart = new Date();
    const todayEnd = new Date();

    // 1. Worker fails
    await expect(
      getProfitSummary({ start: todayStart, end: todayEnd }, workerId)
    ).rejects.toThrow(ForbiddenError);

    // 2. Restaurant Admin fails
    await expect(
      getProfitSummary({ start: todayStart, end: todayEnd }, adminId)
    ).rejects.toThrow(ForbiddenError);
  });

  it("should calculate getSalesReport correctly for single day and multi-day date ranges without inventory costs", async () => {
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    // 1. Single day range
    const singleDayReport = await getSalesReport({ start: today, end: today }, superadminId);
    expect(singleDayReport).toBeDefined();
    expect(singleDayReport.summary.startDate).toBe(todayStr);
    expect(singleDayReport.summary.endDate).toBe(todayStr);
    expect(singleDayReport.summary.quickSales).toBeGreaterThanOrEqual(500.00);
    expect(singleDayReport.summary.totalSales).toBe(
      singleDayReport.summary.quickSales +
      singleDayReport.summary.tableSales +
      singleDayReport.summary.roomSales
    );
    expect(singleDayReport.dailyBreakdown.length).toBe(1);
    expect(singleDayReport.dailyBreakdown[0].date).toBe(todayStr);
    expect(singleDayReport.dailyBreakdown[0].quickSales).toBeGreaterThanOrEqual(500.00);

    // 2. Multi-day range (e.g. 7 days)
    const sevenDaysAgo = new Date(today);
    sevenDaysAgo.setDate(today.getDate() - 6);
    const multiDayReport = await getSalesReport({ start: sevenDaysAgo, end: today }, superadminId);
    expect(multiDayReport).toBeDefined();
    expect(multiDayReport.dailyBreakdown.length).toBe(7);
    expect(multiDayReport.summary.totalSales).toBeGreaterThanOrEqual(500.00);

    // Verify daily sums match summary
    const sumDailyTotal = multiDayReport.dailyBreakdown.reduce((sum, d) => sum + d.totalSales, 0);
    expect(Math.abs(sumDailyTotal - multiDayReport.summary.totalSales)).toBeLessThan(0.01);
  });

  it("should reject non-Super-Admin callers from accessing getSalesReport", async () => {
    const today = new Date();
    await expect(
      getSalesReport({ start: today, end: today }, workerId)
    ).rejects.toThrow(ForbiddenError);
    await expect(
      getSalesReport({ start: today, end: today }, adminId)
    ).rejects.toThrow(ForbiddenError);
  });

  it("should convert negative, zero, boundary, and large Decimal values cleanly via toPaisa/fromPaisa", () => {
    // Zero and nullish values
    expect(toPaisa(0)).toBe(0);
    expect(toPaisa("0")).toBe(0);
    expect(toPaisa("0.00")).toBe(0);
    expect(toPaisa("-0")).toBe(0);
    expect(toPaisa("-0.00")).toBe(0);
    expect(toPaisa(null)).toBe(0);
    expect(toPaisa(undefined)).toBe(0);
    expect(fromPaisa(0)).toBe(0);
    expect(fromPaisa(-0)).toBe(0);

    // Negative values
    expect(toPaisa("-125.50")).toBe(-12550);
    expect(toPaisa(-0.01)).toBe(-1);
    expect(fromPaisa(-12550)).toBe(-125.5);

    // Boundary values
    expect(toPaisa("0.01")).toBe(1);
    expect(toPaisa("0.99")).toBe(99);
    expect(toPaisa("10.5")).toBe(1050);
    expect(toPaisa(new Prisma.Decimal("99.99"))).toBe(9999);
    expect(fromPaisa(toPaisa("0.10") + toPaisa("0.20"))).toBe(0.3);

    // Large Prisma.Decimal values without floating-point drift
    const largeA = new Prisma.Decimal("99999999.99");
    const largeB = new Prisma.Decimal("1000000.01");
    expect(toPaisa(largeA)).toBe(9999999999);
    expect(fromPaisa(toPaisa(largeA) + toPaisa(largeB))).toBe(101000000);
  });

  it("should compute creditSales and creditStillDue accurately across channels, statuses, historical balances, and invalid ranges", async () => {
    const createdLedgerIds: string[] = [];
    const testPhone = "9800099911";

    // Isolated future window so seeded/existing test data does not overlap
    const rangeStart = new Date("2035-06-10T00:00:00.000");
    const rangeEnd = new Date("2035-06-12T23:59:59.999");
    const historicalDate = new Date("2035-05-01T12:00:00.000");

    try {
      const baseline = await getSalesReport({ start: rangeStart, end: rangeEnd }, superadminId);
      expect(baseline.summary.creditSales).toBe(0);
      expect(baseline.summary.totalSales).toBe(0);

      // 1. QUICK_SELL (PENDING, in range): 1000.00 -> creditSales +1000, creditStillDue +1000
      const l1 = await superuserPrisma.creditLedger.create({
        data: {
          customerName: "CreditReport Test",
          phone: testPhone,
          source: CreditSource.QUICK_SELL,
          sourceId: "00000000-0000-0000-0000-000000000901",
          amount: 1000.00,
          givenDate: new Date("2035-06-10T10:00:00.000"),
          dueDate: new Date("2035-07-10T10:00:00.000"),
          status: CreditStatus.PENDING,
        },
      });
      createdLedgerIds.push(l1.id);

      // 2. TABLE_SALE (PARTIAL, in range): 500.50 with 200.25 paid AFTER rangeEnd -> creditSales +500.50, creditStillDue +300.25
      const l2 = await superuserPrisma.creditLedger.create({
        data: {
          customerName: "CreditReport Test",
          phone: testPhone,
          source: CreditSource.TABLE_SALE,
          sourceId: "00000000-0000-0000-0000-000000000902",
          amount: 500.50,
          givenDate: new Date("2035-06-11T14:00:00.000"),
          dueDate: new Date("2035-07-11T14:00:00.000"),
          status: CreditStatus.PARTIAL,
        },
      });
      createdLedgerIds.push(l2.id);
      await superuserPrisma.creditPayment.create({
        data: {
          creditLedgerId: l2.id,
          amount: 200.25,
          paidAt: new Date("2035-06-25T10:00:00.000"), // after rangeEnd
          recordedById: adminId,
        },
      });

      // 3. ROOM_STAY (PAID, in range): 800.00 with 800.00 paid -> creditSales +800, creditStillDue +0
      const l3 = await superuserPrisma.creditLedger.create({
        data: {
          customerName: "CreditReport Test",
          phone: testPhone,
          source: CreditSource.ROOM_STAY,
          sourceId: "00000000-0000-0000-0000-000000000903",
          amount: 800.00,
          givenDate: new Date("2035-06-12T09:00:00.000"),
          dueDate: new Date("2035-07-12T09:00:00.000"),
          status: CreditStatus.PAID,
        },
      });
      createdLedgerIds.push(l3.id);

      // 4. WRITTEN_OFF (in range): 400.00 -> creditSales +400, creditStillDue +0
      const l4 = await superuserPrisma.creditLedger.create({
        data: {
          customerName: "CreditReport Test",
          phone: testPhone,
          source: CreditSource.QUICK_SELL,
          sourceId: "00000000-0000-0000-0000-000000000904",
          amount: 400.00,
          givenDate: new Date("2035-06-12T18:00:00.000"),
          dueDate: new Date("2035-07-12T18:00:00.000"),
          status: CreditStatus.WRITTEN_OFF,
        },
      });
      createdLedgerIds.push(l4.id);

      // 5. OPENING_BALANCE (in range): 600.00 -> excluded from both creditSales and creditStillDue
      const l5 = await superuserPrisma.creditLedger.create({
        data: {
          customerName: "CreditReport Test",
          phone: testPhone,
          source: CreditSource.OPENING_BALANCE,
          sourceId: "00000000-0000-0000-0000-000000000905",
          amount: 600.00,
          givenDate: new Date("2035-06-11T10:00:00.000"),
          dueDate: new Date("2035-07-11T10:00:00.000"),
          status: CreditStatus.PENDING,
        },
      });
      createdLedgerIds.push(l5.id);

      // 6. Historical PENDING (outside range): 250.00 -> excluded from both creditSales and creditStillDue
      const l6 = await superuserPrisma.creditLedger.create({
        data: {
          customerName: "CreditReport Test",
          phone: testPhone,
          source: CreditSource.QUICK_SELL,
          sourceId: "00000000-0000-0000-0000-000000000906",
          amount: 250.00,
          givenDate: historicalDate,
          dueDate: new Date("2035-06-01T10:00:00.000"),
          status: CreditStatus.PENDING,
        },
      });
      createdLedgerIds.push(l6.id);

      const report = await getSalesReport({ start: rangeStart, end: rangeEnd }, superadminId);

      // Period creditSales = 1000 + 500.50 + 800 + 400 = 2700.50
      expect(report.summary.creditSales).toBe(2700.5);
      // Period creditStillDue = 1000 + (500.50 - 200.25) = 1300.25 (excludes historical & OPENING_BALANCE)
      expect(report.summary.creditStillDue).toBe(1300.25);

      // Invalid date range guards
      await expect(
        getSalesReport({ start: rangeEnd, end: rangeStart }, superadminId)
      ).rejects.toThrow("startDate cannot be after endDate");
      await expect(
        getSalesReport({ start: new Date("invalid"), end: rangeEnd }, superadminId)
      ).rejects.toThrow("Invalid date range");
    } finally {
      if (createdLedgerIds.length > 0) {
        await superuserPrisma.creditPayment.deleteMany({
          where: { creditLedgerId: { in: createdLedgerIds } },
        });
        await superuserPrisma.creditLedger.deleteMany({
          where: { id: { in: createdLedgerIds } },
        });
      }
    }
  });

  it("should reduce Credit Still Due for payments both before and after period end without changing Sales on Credit", async () => {
    const start = new Date("2036-03-10T00:00:00.000");
    const end = new Date("2036-03-12T23:59:59.999");
    let ledgerId: string | null = null;

    try {
      const ledger = await superuserPrisma.creditLedger.create({
        data: {
          customerName: "Split Payment Test",
          phone: "9800099922",
          source: CreditSource.TABLE_SALE,
          sourceId: "00000000-0000-0000-0000-000000000999",
          amount: 5000.00,
          givenDate: new Date("2036-03-11T12:00:00.000"),
          dueDate: new Date("2036-04-10T12:00:00.000"),
          status: CreditStatus.PARTIAL,
        },
      });
      ledgerId = ledger.id;

      // Payment before period ends: Rs. 1,000
      await superuserPrisma.creditPayment.create({
        data: {
          creditLedgerId: ledger.id,
          amount: 1000.00,
          paidAt: new Date("2036-03-12T10:00:00.000"),
          recordedById: adminId,
        },
      });

      // Payment after period ends: Rs. 2,000
      await superuserPrisma.creditPayment.create({
        data: {
          creditLedgerId: ledger.id,
          amount: 2000.00,
          paidAt: new Date("2036-03-20T10:00:00.000"),
          recordedById: adminId,
        },
      });

      const report = await getSalesReport({ start, end }, superadminId);
      expect(report.summary.creditSales).toBe(5000);
      expect(report.summary.creditStillDue).toBe(2000);
    } finally {
      if (ledgerId) {
        await superuserPrisma.creditPayment.deleteMany({
          where: { creditLedgerId: ledgerId },
        });
        await superuserPrisma.creditLedger.delete({
          where: { id: ledgerId },
        });
      }
    }
  });

  it("should include operationalExpenses in totalExpenses and gate COGS/profit fields to SUPER_ADMIN", async () => {
    const start = new Date("2037-05-10T00:00:00.000");
    const end = new Date("2037-05-12T23:59:59.999");
    let categoryId: string | null = null;
    let expenseId: string | null = null;
    let quickSaleId: string | null = null;

    try {
      const category = await superuserPrisma.expenseCategory.create({
        data: { name: `Test Expense Cat ${Date.now()}` },
      });
      categoryId = category.id;

      const expense = await superuserPrisma.expense.create({
        data: {
          title: "LPG Cylinder Refill",
          categoryId: category.id,
          amount: 1500,
          date: new Date("2037-05-11T10:00:00.000"),
          recordedById: adminId,
        },
      });
      expenseId = expense.id;

      const qs = await superuserPrisma.quickSale.create({
        data: {
          subtotal: 4000,
          total: 4000,
          paymentType: "CASH",
          cashierId: adminId,
          createdAt: new Date("2037-05-11T15:00:00.000"),
        },
      });
      quickSaleId = qs.id;

      await expect(
        getSalesReport({ start, end }, adminId)
      ).rejects.toThrow(ForbiddenError);

      const superReport = await getSalesReport({ start, end }, superadminId);
      expect(superReport.summary.totalSales).toBe(4000);
      expect(superReport.summary.operationalExpenses).toBe(1500);
      expect(superReport.summary.totalExpenses).toBe(1500);
      expect(superReport.summary.netProfit).toBe(2500);
      expect(superReport.summary.cogs).toBe(0);
      expect(superReport.summary.grossProfit).toBe(4000);
      expect(superReport.summary.writeOffs).toBe(0);
      expect(superReport.summary.accountingNetProfit).toBe(2500);
      const superDay = superReport.dailyBreakdown.find((d) => d.date === "2037-05-11");
      expect(superDay?.cogs).toBe(0);
      expect(superDay?.grossProfit).toBe(4000);
      expect(superDay?.accountingNetProfit).toBe(2500);
    } finally {
      if (quickSaleId) {
        await superuserPrisma.quickSale.delete({ where: { id: quickSaleId } });
      }
      if (expenseId) {
        await superuserPrisma.expense.delete({ where: { id: expenseId } });
      }
      if (categoryId) {
        await superuserPrisma.expenseCategory.delete({ where: { id: categoryId } });
      }
    }
  });
});
