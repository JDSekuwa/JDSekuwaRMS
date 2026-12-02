import { getErrorStatus, getErrorMessage } from "@/lib/errors";
import { requireRole } from "@/services/auth.service";
import { prisma } from "@/lib/prisma";
import { Role } from "@/generated/prisma/client";
import { NextResponse } from "next/server";
import { serverCache } from "@/lib/cache";

export async function GET() {
  try {
    // Authenticate user
    await requireRole([Role.WORKER, Role.ADMIN, Role.SUPER_ADMIN]);

    const cacheKey = "inventory:low-stock";
    const cachedData = serverCache.get<any[]>(cacheKey);
    if (cachedData) {
      return NextResponse.json(cachedData);
    }

    // Fetch all raw items
    const rawItems = await prisma.rawItem.findMany({
      orderBy: { name: "asc" }
    });

    // Filter down to low stock items in memory (safe and fast for standard inventory sizes)
    const lowStockItems = rawItems
      .filter((item) => Number(item.currentStock) < Number(item.minThreshold))
      .map((item) => ({
        id: item.id,
        name: item.name,
        currentStock: Number(item.currentStock),
        minThreshold: Number(item.minThreshold),
        unit: item.unit
      }));

    serverCache.set(cacheKey, lowStockItems, 5); // Cache for 5 seconds

    return NextResponse.json(lowStockItems);
  } catch (error: unknown) {
    const status = getErrorStatus(error) || 500;
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to fetch low stock alerts.") },
      { status }
    );
  }
}
