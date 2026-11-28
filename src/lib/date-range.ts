import { z } from "zod";

const optionalDateRangeSchema = z
  .object({
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "startDate must be YYYY-MM-DD")
      .optional(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "endDate must be YYYY-MM-DD")
      .optional(),
  })
  .refine(
    (data) =>
      !data.startDate ||
      !data.endDate ||
      new Date(data.startDate) <= new Date(data.endDate),
    { message: "startDate cannot be after endDate", path: ["endDate"] }
  );

export type ParsedDateRangeResult =
  | { success: true; startDate?: Date; endDate?: Date }
  | { success: false; error: string };

/**
 * Parses and validates optional YYYY-MM-DD `startDate` and `endDate` query params.
 */
export function parseOptionalDateRange(searchParams: URLSearchParams): ParsedDateRangeResult {
  const parsed = optionalDateRangeSchema.safeParse({
    startDate: searchParams.get("startDate") || undefined,
    endDate: searchParams.get("endDate") || undefined,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Invalid date range parameters",
    };
  }

  const { startDate, endDate } = parsed.data;
  return {
    success: true,
    startDate: startDate ? new Date(`${startDate}T00:00:00.000`) : undefined,
    endDate: endDate ? new Date(`${endDate}T23:59:59.999`) : undefined,
  };
}
