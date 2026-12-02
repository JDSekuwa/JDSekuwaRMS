import { getErrorStatus, getErrorMessage } from "@/lib/errors";
import { requireRole } from "@/services/auth.service";
import { Role } from "@/generated/prisma/client";
import { superuserPrisma } from "@/lib/prisma";
import { createRoom } from "@/services/rooms.service";
import { NextResponse } from "next/server";
import { z } from "zod";

const createRoomSchema = z.object({
  name: z.string().min(1, "Room name is required"),
  nightlyRate: z.number().positive("Nightly rate must be positive"),
  imageUrl: z.string().nullable().optional()
});

/**
 * GET /api/rooms: retrieves all rooms and includes active stays if occupied.
 * Accessible to WORKER, ADMIN, and SUPER_ADMIN.
 */
export async function GET() {
  try {
    const profile = await requireRole([Role.WORKER, Role.ADMIN, Role.SUPER_ADMIN]);

    // Gated nightly rate if caller is a WORKER
    const isWorker = profile.role === Role.WORKER;

    const rooms = await superuserPrisma.room.findMany({
      include: {
        stays: {
          where: { status: "ACTIVE" },
          include: {
            orderItems: {
              where: { isVoid: false },
              include: { menuItem: true }
            }
          }
        }
      },
      orderBy: { name: "asc" }
    });

    // Strip nightly rate and stay charges details if worker connection
    const mappedRooms = rooms.map((room) => {
      const activeStay = room.stays[0] || null;
      let stayTotal = null;
      let currentNights = 1;

      if (activeStay) {
        // Calculate nights dynamically to support dynamic checkout and open stays
        const checkInTime = new Date(activeStay.checkIn).getTime();
        const currentTime = new Date().getTime();
        const calculatedNights = Math.max(1, Math.ceil((currentTime - checkInTime) / (1000 * 60 * 60 * 24)));
        currentNights = Math.max(activeStay.numNights, calculatedNights);

        const roomCharge = isWorker ? 0 : Number(room.nightlyRate) * currentNights;
        const foodCharges = activeStay.orderItems.reduce(
          (sum, item) => sum + Number(item.unitPrice) * item.qty,
          0
        );
        stayTotal = isWorker ? foodCharges : roomCharge + foodCharges;
      }

      return {
        id: room.id,
        name: room.name,
        status: room.status,
        nightlyRate: isWorker ? null : Number(room.nightlyRate),
        imageUrl: room.imageUrl,
        activeStay: activeStay
          ? {
              id: activeStay.id,
              guestName: activeStay.guestName,
              phone: activeStay.phone,
              idProof: activeStay.idProof,
              numGuests: activeStay.numGuests,
              checkIn: activeStay.checkIn,
              expectedCheckOut: activeStay.expectedCheckOut,
              numNights: currentNights, // Return calculated nights
              orderItems: activeStay.orderItems.map((item) => ({
                id: item.id,
                name: item.menuItem.name,
                qty: item.qty,
                unitPrice: Number(item.unitPrice),
                total: Number(item.unitPrice) * item.qty
              })),
              stayTotal
            }
          : null
      };
    });

    return NextResponse.json(mappedRooms);
  } catch (error: unknown) {
    const status = getErrorStatus(error) || 500;
    return NextResponse.json(
      { error: getErrorMessage(error, "Internal Server Error") },
      { status }
    );
  }
}

/**
 * POST /api/rooms: create a new room.
 * Accessible to ADMIN and SUPER_ADMIN.
 */
export async function POST(request: Request) {
  try {
    const caller = await requireRole([Role.ADMIN, Role.SUPER_ADMIN]);
    const body = await request.json();

    const result = createRoomSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.format() },
        { status: 400 }
      );
    }

    const { name, nightlyRate, imageUrl } = result.data;
    const room = await createRoom(caller.id, name, nightlyRate, imageUrl);
    return NextResponse.json(room);
  } catch (error: unknown) {
    const status = getErrorStatus(error) || 500;
    return NextResponse.json(
      { error: getErrorMessage(error, "Internal Server Error") },
      { status }
    );
  }
}
