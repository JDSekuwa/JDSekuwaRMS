import "dotenv/config";
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { prisma, superuserPrisma } from "../lib/prisma";
import {
  listCreditCustomers,
  sortCreditSummaries,
  getCustomerLedger,
  recordPayment,
  writeOff,
  getCustomerCreditLookup,
  recordCustomerAccountPayment,
  CreditCustomerSummary
} from "./credit.service";
import { Role, CreditStatus, CreditSource } from "../generated/prisma/client";
import { ForbiddenError } from "../lib/errors";

describe("Credit Ledger Service Integration Tests (Stage B-5)", () => {
  let workerId: string;
  let adminId: string;
  const testPhone = "9998887770";

  beforeAll(async () => {
    // Fetch test profiles
    const worker = await superuserPrisma.profile.findFirst({ where: { role: Role.WORKER } });
    const admin = await superuserPrisma.profile.findFirst({ where: { role: Role.SUPER_ADMIN } });
    if (!worker || !admin) {
      throw new Error("Seeded profiles not found. Run seed-profiles.ts first.");
    }
    workerId = worker.id;
    adminId = admin.id;
  });

  afterEach(async () => {
    // Clean up all test credit entries and payments
    const ledgers = await superuserPrisma.creditLedger.findMany({
      where: { phone: testPhone }
    });
    for (const ledger of ledgers) {
      await superuserPrisma.creditPayment.deleteMany({ where: { creditLedgerId: ledger.id } });
      await superuserPrisma.creditLedger.delete({ where: { id: ledger.id } });
    }
  });

  it("should flag a customer as overdue if any active ledger entry is past its due date", async () => {
    // Create an overdue ledger entry
    await superuserPrisma.creditLedger.create({
      data: {
        customerName: "Overdue Customer",
        phone: testPhone,
        source: CreditSource.QUICK_SELL,
        sourceId: "00000000-0000-0000-0000-000000000001",
        amount: 250.00,
        givenDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), // 5 days ago
        dueDate: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),   // 1 day ago
        status: CreditStatus.PENDING
      }
    });

    const customers = (await listCreditCustomers()) as CreditCustomerSummary[];
    const customerSummary = customers.find(c => c.phone === testPhone);

    expect(customerSummary).toBeDefined();
    expect(customerSummary!.isOverdue).toBe(true);
    expect(customerSummary!.totalOutstanding).toBe(250.00);
  });

  it("should handle partial and full payment status transitions", async () => {
    // Create a ledger entry for 1000
    const ledger = await superuserPrisma.creditLedger.create({
      data: {
        customerName: "Payment Customer",
        phone: testPhone,
        source: CreditSource.QUICK_SELL,
        sourceId: "00000000-0000-0000-0000-000000000002",
        amount: 1000.00,
        givenDate: new Date(),
        dueDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        status: CreditStatus.PENDING
      }
    });

    // Record partial payment of 400
    await recordPayment(ledger.id, 400.00, workerId);
    
    let updatedLedger = await superuserPrisma.creditLedger.findUnique({
      where: { id: ledger.id },
      include: { payments: true }
    });
    expect(updatedLedger!.status).toBe(CreditStatus.PARTIAL);
    expect(updatedLedger!.payments).toHaveLength(1);
    expect(Number(updatedLedger!.payments[0].amount)).toBe(400.00);

    // Record remainder payment of 600
    await recordPayment(ledger.id, 600.00, workerId);

    updatedLedger = await superuserPrisma.creditLedger.findUnique({
      where: { id: ledger.id },
      include: { payments: true }
    });
    expect(updatedLedger!.status).toBe(CreditStatus.PAID);
    expect(updatedLedger!.payments).toHaveLength(2);
  });

  it("should enforce write-off role gates, rejecting Workers and allowing Admins", async () => {
    // Create a ledger entry
    const ledger = await superuserPrisma.creditLedger.create({
      data: {
        customerName: "Writeoff Customer",
        phone: testPhone,
        source: CreditSource.QUICK_SELL,
        sourceId: "00000000-0000-0000-0000-000000000003",
        amount: 300.00,
        givenDate: new Date(),
        dueDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        status: CreditStatus.PENDING
      }
    });

    // Worker attempts write-off -> Forbidden
    await expect(writeOff(ledger.id, workerId)).rejects.toThrow(ForbiddenError);

    // Admin attempts write-off -> Succeeds
    await writeOff(ledger.id, adminId);

    const updatedLedger = await superuserPrisma.creditLedger.findUnique({
      where: { id: ledger.id }
    });
    expect(updatedLedger!.status).toBe(CreditStatus.WRITTEN_OFF);
  });

  it("should aggregate accumulated credit across POS, Table Sales, and Rooms for a customer phone", async () => {
    // 1. POS Credit
    await superuserPrisma.creditLedger.create({
      data: {
        customerName: "Rabin Sekuwa",
        phone: testPhone,
        source: CreditSource.QUICK_SELL,
        sourceId: "00000000-0000-0000-0000-000000000010",
        amount: 500.00,
        givenDate: new Date(),
        dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        status: CreditStatus.PENDING
      }
    });

    // 2. Table Sale Credit
    await superuserPrisma.creditLedger.create({
      data: {
        customerName: "Rabin Sekuwa",
        phone: testPhone,
        source: CreditSource.TABLE_SALE,
        sourceId: "00000000-0000-0000-0000-000000000011",
        amount: 1200.00,
        givenDate: new Date(),
        dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        status: CreditStatus.PENDING
      }
    });

    // 3. Room Stay Credit
    await superuserPrisma.creditLedger.create({
      data: {
        customerName: "Rabin Sekuwa",
        phone: testPhone,
        source: CreditSource.ROOM_STAY,
        sourceId: "00000000-0000-0000-0000-000000000012",
        amount: 3500.00,
        givenDate: new Date(),
        dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        status: CreditStatus.PENDING
      }
    });

    const lookup = await getCustomerCreditLookup(testPhone);

    expect(lookup.phone).toBe(testPhone);
    expect(lookup.customerName).toBe("Rabin Sekuwa");
    expect(lookup.totalOutstanding).toBe(5200.00); // 500 + 1200 + 3500
    expect(lookup.activeInvoicesCount).toBe(3);
    expect(lookup.sectionBreakdown.pos).toBe(500.00);
    expect(lookup.sectionBreakdown.tables).toBe(1200.00);
    expect(lookup.sectionBreakdown.rooms).toBe(3500.00);
  });

  it("should record lump-sum payment on customer account and cascade via FIFO waterfall across oldest credit invoices", async () => {
    // Invoice 1 (Oldest - 5 days ago): 1000
    const inv1 = await superuserPrisma.creditLedger.create({
      data: {
        customerName: "FIFO Customer",
        phone: testPhone,
        source: CreditSource.QUICK_SELL,
        sourceId: "00000000-0000-0000-0000-000000000021",
        amount: 1000.00,
        givenDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
        dueDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        status: CreditStatus.PENDING
      }
    });

    // Invoice 2 (Newer - 1 day ago): 2000
    const inv2 = await superuserPrisma.creditLedger.create({
      data: {
        customerName: "FIFO Customer",
        phone: testPhone,
        source: CreditSource.ROOM_STAY,
        sourceId: "00000000-0000-0000-0000-000000000022",
        amount: 2000.00,
        givenDate: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
        dueDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        status: CreditStatus.PENDING
      }
    });

    // Pay lump-sum of 1500 (should fully pay inv1 [1000] and partially pay inv2 [500])
    const res = await recordCustomerAccountPayment(testPhone, 1500.00, workerId);

    expect(res.totalApplied).toBe(1500.00);
    expect(res.affectedInvoicesCount).toBe(2);

    const updatedInv1 = await superuserPrisma.creditLedger.findUnique({ where: { id: inv1.id } });
    const updatedInv2 = await superuserPrisma.creditLedger.findUnique({ where: { id: inv2.id } });

    expect(updatedInv1!.status).toBe(CreditStatus.PAID);
    expect(updatedInv2!.status).toBe(CreditStatus.PARTIAL);

    const lookup = await getCustomerCreditLookup(testPhone);
    expect(lookup.totalOutstanding).toBe(1500.00); // 3000 total - 1500 paid
  });

  it("should sort customer summaries deterministically across date_desc, date_asc, default, equal dates, null dates, and empty arrays", () => {
    expect(sortCreditSummaries([], "date_desc")).toEqual([]);

    const sample: CreditCustomerSummary[] = [
      { customerName: "Zara", phone: "9800000001", totalOutstanding: 500, isOverdue: false, latestGivenDate: "2026-11-10T10:00:00.000Z" },
      { customerName: "Aarav", phone: "9800000002", totalOutstanding: 200, isOverdue: false, latestGivenDate: "2026-11-10T10:00:00.000Z" },
      { customerName: "Bikash", phone: "9800000003", totalOutstanding: 100, isOverdue: true, latestGivenDate: "2026-11-01T10:00:00.000Z" },
      { customerName: "NullDate", phone: "9800000004", totalOutstanding: 900, isOverdue: false, latestGivenDate: null }
    ];

    // Default: overdue first, then highest outstanding
    const defaultSorted = sortCreditSummaries(sample, "default");
    expect(defaultSorted.map((c) => c.customerName)).toEqual(["Bikash", "NullDate", "Zara", "Aarav"]);

    // Newest first: equal dates tie-break by customerName asc, nulls last
    const descSorted = sortCreditSummaries(sample, "date_desc");
    expect(descSorted.map((c) => c.customerName)).toEqual(["Aarav", "Zara", "Bikash", "NullDate"]);

    // Oldest first: equal dates tie-break by customerName asc, nulls last
    const ascSorted = sortCreditSummaries(sample, "date_asc");
    expect(ascSorted.map((c) => c.customerName)).toEqual(["Bikash", "Aarav", "Zara", "NullDate"]);
  });

  it("should support search + sortBy and global sorting before pagination in listCreditCustomers", async () => {
    const phones = ["9998887701", "9998887702", "9998887703"];
    try {
      await superuserPrisma.creditLedger.createMany({
        data: [
          {
            customerName: "SortTest Alpha",
            phone: phones[0],
            source: CreditSource.QUICK_SELL,
            sourceId: "00000000-0000-0000-0000-000000000031",
            amount: 100,
            givenDate: new Date("2026-11-01T10:00:00.000Z"),
            dueDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
            status: CreditStatus.PENDING
          },
          {
            customerName: "SortTest Beta",
            phone: phones[1],
            source: CreditSource.QUICK_SELL,
            sourceId: "00000000-0000-0000-0000-000000000032",
            amount: 300,
            givenDate: new Date("2026-11-15T10:00:00.000Z"),
            dueDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
            status: CreditStatus.PENDING
          },
          {
            customerName: "SortTest Gamma",
            phone: phones[2],
            source: CreditSource.QUICK_SELL,
            sourceId: "00000000-0000-0000-0000-000000000033",
            amount: 200,
            givenDate: new Date("2026-11-10T10:00:00.000Z"),
            dueDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
            status: CreditStatus.PENDING
          }
        ]
      });

      const page1 = await listCreditCustomers({
        search: "SortTest",
        sortBy: "date_desc",
        skip: 0,
        take: 2
      }) as { data: CreditCustomerSummary[]; total: number };
      const page2 = await listCreditCustomers({
        search: "SortTest",
        sortBy: "date_desc",
        skip: 2,
        take: 2
      }) as { data: CreditCustomerSummary[]; total: number };

      expect(page1.total).toBe(3);
      expect(page1.data.map((c) => c.customerName)).toEqual(["SortTest Beta", "SortTest Gamma"]);
      expect(page2.data.map((c) => c.customerName)).toEqual(["SortTest Alpha"]);

      // Date range filter: only 2026-11-05 to 2026-11-12 should match SortTest Gamma
      const dateFiltered = await listCreditCustomers({
        search: "SortTest",
        startDate: new Date("2026-11-05"),
        endDate: new Date("2026-11-12")
      }) as CreditCustomerSummary[];
      expect(dateFiltered.map((c) => c.customerName)).toEqual(["SortTest Gamma"]);
    } finally {
      await superuserPrisma.creditLedger.deleteMany({
        where: { phone: { in: phones } }
      });
    }
  });
});

