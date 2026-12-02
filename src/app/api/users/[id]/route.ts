import { getErrorStatus, getErrorMessage } from "@/lib/errors";
import { requireRole } from "@/services/auth.service";
import { Role } from "@/generated/prisma/client";
import { deleteStaffUser, updateStaffUser } from "@/services/users.service";
import { NextResponse } from "next/server";
import { z } from "zod";

const updateStaffSchema = z.object({
  name: z.string().min(1, "Name is required"),
  imageUrl: z.string().nullable().optional()
});

/**
 * PUT /api/users/[id]: update staff user name/image.
 * Strictly gated to SUPER_ADMIN.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await requireRole([Role.SUPER_ADMIN]);
    const { id: targetUserId } = await params;
    const body = await request.json();

    const result = updateStaffSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.format() },
        { status: 400 }
      );
    }

    const { name, imageUrl } = result.data;
    const res = await updateStaffUser(caller.id, targetUserId, name, imageUrl || null);
    return NextResponse.json(res);
  } catch (error: unknown) {
    const status = getErrorStatus(error) || 500;
    return NextResponse.json(
      { error: getErrorMessage(error, "Internal Server Error") },
      { status }
    );
  }
}

/**
 * DELETE /api/users/[id]: delete a staff user.
 * Strictly gated to SUPER_ADMIN.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await requireRole([Role.SUPER_ADMIN]);
    const { id: targetUserId } = await params;

    const res = await deleteStaffUser(caller.id, targetUserId);
    return NextResponse.json(res);
  } catch (error: unknown) {
    const status = getErrorStatus(error) || 500;
    return NextResponse.json(
      { error: getErrorMessage(error, "Internal Server Error") },
      { status }
    );
  }
}
