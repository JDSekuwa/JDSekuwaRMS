"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import type {
  InventoryItem,
  InventoryMenuItem,
  InventoryPagination,
  LastPurchaseSnapshot,
  RecipeData,
} from "@/components/inventory/inventory-types";

interface UseInventoryDataOptions {
  page: number;
  limit: number;
  searchQuery: string;
  isAdmin: boolean;
  recipeModalOpen: boolean;
  editModalOpen: boolean;
  reorderItemId?: string;
  reorderModalOpen: boolean;
  selectedMenuId: string;
}

export function useInventoryData({
  page,
  limit,
  searchQuery,
  isAdmin,
  recipeModalOpen,
  editModalOpen,
  reorderItemId,
  reorderModalOpen,
  selectedMenuId,
}: UseInventoryDataOptions) {
  const paginatedQuery = useQuery<{ data: InventoryItem[]; pagination: InventoryPagination }>({
    queryKey: ["inventory", page, limit, searchQuery],
    queryFn: async () => {
      const res = await fetch(
        `/api/inventory?page=${page}&limit=${limit}&search=${encodeURIComponent(searchQuery)}`
      );
      if (!res.ok) throw new Error("Failed to load inventory");
      return res.json();
    },
    placeholderData: keepPreviousData,
  });

  const allRawItemsQuery = useQuery<InventoryItem[]>({
    queryKey: ["all-raw-items"],
    queryFn: async () => {
      const res = await fetch("/api/inventory?page=1&limit=1000");
      if (!res.ok) throw new Error("Failed to load all inventory items");
      const result = await res.json();
      return result.data || [];
    },
    enabled: (recipeModalOpen || editModalOpen) && isAdmin,
  });

  const lastPurchaseQuery = useQuery<LastPurchaseSnapshot>({
    queryKey: ["last-purchase", reorderItemId],
    queryFn: async () => {
      const res = await fetch(`/api/inventory/${reorderItemId}/last-purchase`);
      if (!res.ok) throw new Error("Failed to load last purchase details");
      return res.json();
    },
    enabled: !!reorderItemId && reorderModalOpen && isAdmin,
  });

  const menuItemsQuery = useQuery<InventoryMenuItem[]>({
    queryKey: ["menu-items"],
    queryFn: async () => {
      const res = await fetch("/api/menu-items");
      if (!res.ok) throw new Error("Failed to load menu items");
      return res.json();
    },
    enabled: isAdmin,
  });

  const recipeQuery = useQuery<RecipeData>({
    queryKey: ["recipe", selectedMenuId],
    queryFn: async () => {
      const res = await fetch(`/api/menu-items/${selectedMenuId}/recipe`);
      if (!res.ok) throw new Error("Failed to load recipe details");
      return res.json();
    },
    enabled: !!selectedMenuId && isAdmin,
  });

  return {
    inventory: paginatedQuery.data?.data ?? [],
    pagination: paginatedQuery.data?.pagination,
    isInvLoading: paginatedQuery.isLoading,
    allRawItems: allRawItemsQuery.data ?? [],
    lastPurchaseData: lastPurchaseQuery.data,
    isLastPurchaseLoading: lastPurchaseQuery.isLoading,
    menuItems: menuItemsQuery.data ?? [],
    recipeData: recipeQuery.data,
    isRecipeLoading: recipeQuery.isLoading,
  };
}
