import { prisma, superuserPrisma } from "../lib/prisma";
import { Prisma, Role, Unit } from "../generated/prisma/client";
import { setSessionContext, getCachedProfile } from "./auth.service";
import { logAction } from "./audit.service";
import { InsufficientStockError, ForbiddenError } from "../lib/errors";

/**
 * Normalizes a raw item or menu item name by stripping common packaging words,
 * unit suffixes, and non-alphanumeric characters so that names like
 * "Canned Coca-Cola" and "Coca-Cola Can" resolve to the same key.
 */
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(
      /\b(canned|can|bottle|bottled|glass|pack|packed|packet|packets|plate|plates|full|half|portion|pieces?|litres?|litres?|ml|milliliter|milliliters?|kg|kilogram|kilograms?)\b/gi,
      ""
    )
    .replace(/[^a-z0-9]/gi, "");
}

export interface InventoryItem {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  minThreshold: number;
  costPrice: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Returns list of inventory raw items.
 * If the role is WORKER, it queries raw_items_worker_view (which excludes cost_price).
 * If the role is ADMIN or SUPER_ADMIN, it queries the base table using superuserPrisma.
 */
interface WorkerRawItemRow {
  id: string;
  name: string;
  unit: string;
  current_stock: Prisma.Decimal | number | string;
  min_threshold: Prisma.Decimal | number | string;
  created_at: Date | string;
  updated_at: Date | string;
}

export async function getInventoryList(
  role: Role,
  options?: { skip?: number; take?: number; search?: string }
): Promise<{ items: InventoryItem[]; total: number }> {
  if (role === Role.WORKER) {
    const searchPattern = options?.search ? `%${options.search}%` : null;
    const whereSql = searchPattern
      ? Prisma.sql`WHERE name ILIKE ${searchPattern}`
      : Prisma.empty;
    const limitOffsetSql =
      options?.skip !== undefined && options?.take !== undefined
        ? Prisma.sql`LIMIT ${options.take} OFFSET ${options.skip}`
        : Prisma.empty;

    const items = await prisma.$queryRaw<WorkerRawItemRow[]>`
      SELECT id, name, unit, current_stock, min_threshold, created_at, updated_at
      FROM public.raw_items_worker_view
      ${whereSql}
      ORDER BY name ASC
      ${limitOffsetSql}
    `;
    const countRes = await prisma.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::integer AS count
      FROM public.raw_items_worker_view
      ${whereSql}
    `;
    const total = Number(countRes[0]?.count || 0);

    const data = items.map((item) => ({
      id: item.id,
      name: item.name,
      unit: item.unit,
      currentStock: Number(item.current_stock),
      minThreshold: Number(item.min_threshold),
      costPrice: null, // Omitted
      createdAt: new Date(item.created_at),
      updatedAt: new Date(item.updated_at),
    }));

    return { items: data, total };
  }

  // Admins/Super Admins read base table using the superuser connection (to read cost_price)
  const whereClause: Prisma.RawItemWhereInput = {};
  if (options?.search) {
    whereClause.name = {
      contains: options.search,
      mode: "insensitive"
    };
  }

  const total = await superuserPrisma.rawItem.count({ where: whereClause });
  const items = await superuserPrisma.rawItem.findMany({
    where: whereClause,
    orderBy: { name: "asc" },
    skip: options?.skip,
    take: options?.take
  });

  const data = items.map((item) => ({
    id: item.id,
    name: item.name,
    unit: item.unit,
    currentStock: Number(item.currentStock),
    minThreshold: Number(item.minThreshold),
    costPrice: Number(item.costPrice),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  }));

  return { items: data, total };
}

/**
 * Performs stock adjustments and optional cost price updates inside a transaction.
 */
export async function adjustStock(
  rawItemId: string,
  qtyDelta: number,
  reason: string,
  userId: string,
  newCostPrice?: number
): Promise<any> {
  const profile = await getCachedProfile(userId);

  if (!profile) {
    throw new Error("Profile not found.");
  }

  const isAdmin = profile.role === Role.ADMIN || profile.role === Role.SUPER_ADMIN;
  const prismaClient = isAdmin ? superuserPrisma : prisma;

  return await prismaClient.$transaction(async (tx) => {
    if (!isAdmin) {
      await setSessionContext(tx, profile.role, userId);
    }

    const updateData: Prisma.RawItemUpdateInput = {
      currentStock: {
        increment: qtyDelta,
      },
    };

    // If newCostPrice is provided and user is Admin/SuperAdmin, update costPrice too
    if (newCostPrice !== undefined && newCostPrice !== null && !isNaN(newCostPrice) && isAdmin) {
      updateData.costPrice = newCostPrice;
    }

    const selectFields: Prisma.RawItemSelect = {
      id: true,
      name: true,
      unit: true,
      currentStock: true,
      minThreshold: true,
    };

    if (isAdmin) {
      selectFields.costPrice = true;
    }

    const rawItem = await tx.rawItem.update({
      where: { id: rawItemId },
      data: updateData,
      select: selectFields,
    });

    const adjustment = await tx.stockAdjustment.create({
      data: {
        rawItemId,
        qtyDelta,
        reason,
        adjustedById: userId,
      },
    });

    await logAction(
      userId,
      "ADJUST_STOCK",
      "RawItem",
      rawItemId,
      { qtyDelta, reason, newCostPrice, adjustmentId: adjustment.id },
      tx
    );

    return { rawItem, adjustment };
  });
}

export interface UpdateRawItemInput {
  name?: string;
  unit?: Unit | string;
  minThreshold?: number;
  costPrice?: number;
}

/**
 * Updates a raw item details (name, unit, minThreshold, costPrice). Admin/Super Admin only.
 */
export async function updateRawItem(
  id: string,
  data: UpdateRawItemInput,
  userId: string
): Promise<any> {
  const profile = await getCachedProfile(userId);
  if (!profile) {
    throw new Error("User profile not found");
  }

  if (profile.role !== Role.ADMIN && profile.role !== Role.SUPER_ADMIN) {
    throw new ForbiddenError("Only Admins and Super Admins can update raw inventory items");
  }

  return await superuserPrisma.$transaction(async (tx) => {
    const existing = await tx.rawItem.findUnique({
      where: { id }
    });

    if (!existing) {
      throw new Error("Raw ingredient not found");
    }

    const updatePayload: any = {};
    if (data.name !== undefined) updatePayload.name = data.name.trim();
    if (data.unit !== undefined) updatePayload.unit = data.unit as Unit;
    if (data.minThreshold !== undefined) updatePayload.minThreshold = Number(data.minThreshold);
    if (data.costPrice !== undefined) updatePayload.costPrice = Number(data.costPrice);

    const updatedItem = await tx.rawItem.update({
      where: { id },
      data: updatePayload
    });

    await logAction(
      userId,
      "UPDATE_RAW_ITEM",
      "RawItem",
      id,
      { changes: updatePayload },
      tx
    );

    return updatedItem;
  });
}

/**
 * Deletes a raw inventory item. Admin/Super Admin only.
 * Fails gracefully if referenced by recipes or purchase history.
 */
export async function deleteRawItem(
  id: string,
  userId: string
): Promise<{ success: boolean }> {
  const profile = await getCachedProfile(userId);
  if (!profile) {
    throw new Error("User profile not found");
  }

  if (profile.role !== Role.ADMIN && profile.role !== Role.SUPER_ADMIN) {
    throw new ForbiddenError("Only Admins and Super Admins can delete raw inventory items");
  }

  return await superuserPrisma.$transaction(async (tx) => {
    const existing = await tx.rawItem.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            recipeLines: true,
            purchases: true,
            stockAdjustments: true,
          }
        }
      }
    });

    if (!existing) {
      throw new Error("Raw ingredient not found");
    }

    if (existing._count.recipeLines > 0) {
      throw new ForbiddenError(
        `Cannot delete '${existing.name}': It is configured in ${existing._count.recipeLines} recipe(s). Remove it from recipes first.`
      );
    }

    if (existing._count.purchases > 0) {
      throw new ForbiddenError(
        `Cannot delete '${existing.name}': It has ${existing._count.purchases} purchase history record(s).`
      );
    }

    await tx.rawItem.delete({
      where: { id }
    });

    await logAction(
      userId,
      "DELETE_RAW_ITEM",
      "RawItem",
      id,
      { name: existing.name },
      tx
    );

    return { success: true };
  });
}

/**
 * Fetches the most recent purchase record for a raw item to power Smart Reorder.
 */
export async function getLastPurchaseForItem(
  rawItemId: string,
  userId: string
): Promise<{ qty: number; unitCost: number; supplierName: string | null; purchasedAt: Date } | null> {
  const profile = await getCachedProfile(userId);
  if (!profile) {
    throw new Error("User profile not found");
  }

  if (profile.role !== Role.ADMIN && profile.role !== Role.SUPER_ADMIN) {
    throw new ForbiddenError("Only Admins and Super Admins can query purchase history");
  }

  const lastPurchase = await prisma.purchase.findFirst({
    where: { rawItemId },
    orderBy: { purchasedAt: "desc" },
    select: {
      qty: true,
      unitCost: true,
      supplierName: true,
      purchasedAt: true,
    }
  });

  if (!lastPurchase) return null;

  return {
    qty: Number(lastPurchase.qty),
    unitCost: Number(lastPurchase.unitCost),
    supplierName: lastPurchase.supplierName,
    purchasedAt: lastPurchase.purchasedAt,
  };
}


/**
 * Creates or updates recipe ingredient lines. Admin/Super Admin only.
 */
export async function upsertRecipe(
  menuItemId: string,
  lines: { rawItemId: string; qtyPerUnit: number }[]
): Promise<any> {
  // Recipes costing requires administrative superuser permissions
  return await superuserPrisma.$transaction(async (tx) => {
    // Find or create recipe for the MenuItem
    let recipe = await tx.recipe.findUnique({
      where: { menuItemId },
    });

    if (!recipe) {
      recipe = await tx.recipe.create({
        data: { menuItemId },
      });
    }

    // Delete existing lines to perform clean replacement
    await tx.recipeLine.deleteMany({
      where: { recipeId: recipe.id },
    });

    // Bulk insert new recipe lines
    await tx.recipeLine.createMany({
      data: lines.map((line) => ({
        recipeId: recipe.id,
        rawItemId: line.rawItemId,
        qtyPerUnit: line.qtyPerUnit,
      })),
    });

    // Retrieve full recipe with new lines
    return await tx.recipe.findUnique({
      where: { id: recipe.id },
      include: {
        lines: true,
      },
    });
  });
}

/**
 * Batch-calculates total ingredient cost for a list of menu items in O(1) queries.
 */
export async function computeCostPerUnitBatch(
  menuItemIds: string[]
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const uniqueIds = Array.from(new Set(menuItemIds));
  if (uniqueIds.length === 0) return result;

  const recipes = await superuserPrisma.recipe.findMany({
    where: { menuItemId: { in: uniqueIds } },
    include: {
      lines: {
        include: {
          rawItem: { select: { costPrice: true } },
        },
      },
    },
  });

  const recipeMap = new Map(recipes.map((r) => [r.menuItemId, r]));
  const missingMenuIds: string[] = [];

  for (const id of uniqueIds) {
    const recipe = recipeMap.get(id);
    if (!recipe) {
      missingMenuIds.push(id);
      continue;
    }
    let totalCost = 0;
    for (const line of recipe.lines) {
      totalCost += Number(line.rawItem.costPrice || 0) * Number(line.qtyPerUnit);
    }
    result.set(id, totalCost);
  }

  if (missingMenuIds.length > 0) {
    const [menuItems, allRawItems] = await Promise.all([
      superuserPrisma.menuItem.findMany({
        where: { id: { in: missingMenuIds } },
        select: { id: true, name: true },
      }),
      superuserPrisma.rawItem.findMany({
        select: { id: true, name: true, costPrice: true },
      }),
    ]);

    const rawByNormalized = new Map<string, number>();
    for (const r of allRawItems) {
      const norm = normalizeName(r.name);
      if (!rawByNormalized.has(norm)) {
        rawByNormalized.set(norm, Number(r.costPrice || 0));
      }
    }

    for (const m of menuItems) {
      result.set(m.id, rawByNormalized.get(normalizeName(m.name)) ?? 0);
    }
    for (const id of missingMenuIds) {
      if (!result.has(id)) result.set(id, 0);
    }
  }

  return result;
}

/**
 * Calculates total ingredient cost for a single menu item.
 */
export async function computeCostPerUnit(menuItemId: string): Promise<number> {
  const map = await computeCostPerUnitBatch([menuItemId]);
  return map.get(menuItemId) ?? 0;
}

/**
 * Deducts stock from RawItems when a MenuItem is sold.
 * Accepts an optional Prisma transaction client `tx` so sales flows can group it.
 */
export async function deductForSale(
  menuItemId: string,
  qty: number,
  overrideRawQty?: number,
  tx?: any
): Promise<Array<{ rawItemId: string; name: string; qtyDeducted: number }>> {
  const client = tx || prisma;

  // Retrieve recipe. We explicitly SELECT columns that WORKER role has access to,
  // preventing PostgreSQL from throwing column-level SELECT permission errors on cost_price.
  const recipe = await client.recipe.findUnique({
    where: { menuItemId },
    select: {
      id: true,
      menuItemId: true,
      lines: {
        select: {
          id: true,
          recipeId: true,
          rawItemId: true,
          qtyPerUnit: true,
          rawItem: {
            select: {
              id: true,
              name: true,
              unit: true,
              currentStock: true,
              minThreshold: true,
            },
          },
        },
      },
    },
  });

  if (!recipe) {
    // ── Fallback: name-matching for direct retail items (no explicit recipe) ──
    // Fetch the menu item name so we can normalize it for matching.
    const menuItem = await client.menuItem.findUnique({
      where: { id: menuItemId },
      select: { name: true },
    });

    if (!menuItem) return [];

    const normalizedMenuName = normalizeName(menuItem.name);

    // Fetch all raw items (excluding cost_price to respect RLS for WORKER role).
    const allRawItems = await client.rawItem.findMany({
      select: {
        id: true,
        name: true,
        currentStock: true,
      },
    });

    const matchedRaw = allRawItems.find(
      (r: { id: string; name: string; currentStock: any }) => normalizeName(r.name) === normalizedMenuName
    );

    if (!matchedRaw) return []; // No matching raw item found — nothing to deduct

    const deductQty =
      overrideRawQty !== undefined && overrideRawQty !== null
        ? overrideRawQty
        : 1 * qty; // For PIECE items the deduct ratio is 1:1 per unit sold

    const currentStock = Number(matchedRaw.currentStock);

    if (currentStock - deductQty < 0) {
      throw new InsufficientStockError(
        `Insufficient stock for ingredient '${matchedRaw.name}'. Required: ${deductQty}, Available: ${currentStock}`
      );
    }

    await client.rawItem.update({
      where: { id: matchedRaw.id },
      data: { currentStock: { decrement: deductQty } },
      select: { id: true, currentStock: true },
    });

    return [{
      rawItemId: matchedRaw.id,
      name: matchedRaw.name,
      qtyDeducted: deductQty,
    }];
  }

  const deductions: Array<{ rawItemId: string; name: string; qtyDeducted: number }> = [];

  for (const line of recipe.lines) {
    // Determine target quantity to deduct
    const deductQty = overrideRawQty !== undefined && overrideRawQty !== null
      ? overrideRawQty
      : Number(line.qtyPerUnit) * qty;

    const currentStock = Number(line.rawItem.currentStock);

    if (currentStock - deductQty < 0) {
      throw new InsufficientStockError(
        `Insufficient stock for ingredient '${line.rawItem.name}'. Required: ${deductQty}, Available: ${currentStock}`
      );
    }

    // Decrement stock using update with select to exclude cost_price from return selection
    await client.rawItem.update({
      where: { id: line.rawItemId },
      data: {
        currentStock: {
          decrement: deductQty,
        },
      },
      select: {
        id: true,
        currentStock: true,
      }
    });

    deductions.push({
      rawItemId: line.rawItemId,
      name: line.rawItem.name,
      qtyDeducted: deductQty,
    });
  }

  return deductions;
}

/**
 * Aggregates raw item deductions by rawItemId and restores stock in one update per raw item.
 */
export async function restoreStockBatch(
  deductions: Array<{ rawItemId: string; qtyDeducted: number }>,
  tx?: Prisma.TransactionClient
): Promise<void> {
  if (deductions.length === 0) return;
  const client = tx || prisma;

  const qtyByRawItem = new Map<string, number>();
  for (const d of deductions) {
    qtyByRawItem.set(d.rawItemId, (qtyByRawItem.get(d.rawItemId) ?? 0) + Number(d.qtyDeducted));
  }

  for (const [rawItemId, totalQty] of qtyByRawItem.entries()) {
    if (totalQty <= 0) continue;
    await client.rawItem.update({
      where: { id: rawItemId },
      data: {
        currentStock: {
          increment: totalQty,
        },
      },
      select: {
        id: true,
        currentStock: true,
      },
    });
  }
}

/**
 * Restores raw inventory stock when an order item is voided.
 */
export async function restoreForVoid(orderItemId: string, tx?: Prisma.TransactionClient): Promise<void> {
  const client = tx || prisma;

  // Fetch the order item including its raw deductions snapshot
  const orderItem = await client.orderItem.findUnique({
    where: { id: orderItemId },
  });

  if (!orderItem || !orderItem.rawDeductions) {
    return; // No order item or no saved stock deductions snapshot
  }

  const deductions = orderItem.rawDeductions as Array<{
    rawItemId: string;
    qtyDeducted: number;
  }>;

  await restoreStockBatch(deductions, tx);
}
