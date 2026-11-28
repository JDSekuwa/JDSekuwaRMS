import { requireRole } from "@/services/auth.service";
import { listCreditCustomers } from "@/services/credit.service";
import { getPaginationParams, paginateResults } from "@/lib/pagination";
import { parseOptionalDateRange } from "@/lib/date-range";
import { Role } from "@/generated/prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";

const sortBySchema = z.enum(["default", "date_desc", "date_asc"]);

export async function GET(request: Request) {
  try {
    await requireRole([Role.WORKER, Role.ADMIN, Role.SUPER_ADMIN]);

    const { skip, take, search, page, limit } = getPaginationParams(request);
    const { searchParams } = new URL(request.url);

    const parsedSort = sortBySchema.safeParse(searchParams.get("sortBy") || "default");
    if (!parsedSort.success) {
      return NextResponse.json(
        { error: "Invalid sortBy parameter. Expected default, date_desc, or date_asc." },
        { status: 400 }
      );
    }

    const dateRange = parseOptionalDateRange(searchParams);
    if (!dateRange.success) {
      return NextResponse.json({ error: dateRange.error }, { status: 400 });
    }

    const result = await listCreditCustomers({
      skip,
      take,
      search,
      sortBy: parsedSort.data,
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
    });

    if (result && typeof result === "object" && "data" in result) {
      return NextResponse.json(paginateResults(result.data, result.total, page, limit));
    }
    return NextResponse.json(result);
  } catch (error: unknown) {
    const err = error as { statusCode?: number; message?: string };
    const status = err.statusCode || 500;
    return NextResponse.json(
      { error: err.message || "Internal Server Error" },
      { status }
    );
  }
}
