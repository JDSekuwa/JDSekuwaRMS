export interface InventoryItem {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  minThreshold: number;
  costPrice: number | null;
}

export interface InventoryMenuItem {
  id: string;
  name: string;
  price: number;
  category: {
    name: string;
  };
}

export interface RecipeLine {
  id: string;
  rawItemId: string;
  qtyPerUnit: number;
  rawItem: {
    id: string;
    name: string;
    unit: string;
    costPrice: number | null;
  };
}

export interface RecipeData {
  recipe: {
    id: string;
    menuItemId: string;
    lines: RecipeLine[];
  } | null;
  costPerUnit: number | null;
}

export interface LastPurchaseSnapshot {
  qty: number;
  unitCost: number;
  supplierName: string | null;
  purchasedAt: string;
  notFound?: boolean;
}

export interface InventoryPagination {
  totalItems: number;
  page: number;
  limit: number;
  totalPages: number;
}
