"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createBrowserClient } from "@supabase/ssr";
import type {
  TableSummary,
  TableDetail,
  MenuData,
  ReceiptPayload,
} from "@/components/tables/table-types";

interface UseTableDataOptions {
  selectedTableId: string | null;
  addItemsModalOpen: boolean;
  receiptOrderId: string | null;
}

export function useTableData({
  selectedTableId,
  addItemsModalOpen,
  receiptOrderId,
}: UseTableDataOptions) {
  const queryClient = useQueryClient();
  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const tablesQuery = useQuery<TableSummary[]>({
    queryKey: ["tables"],
    queryFn: async () => {
      const res = await fetch("/api/tables");
      if (!res.ok) throw new Error("Failed to load tables list");
      return res.json();
    },
  });

  const detailQuery = useQuery<TableDetail>({
    queryKey: ["table-detail", selectedTableId],
    queryFn: async () => {
      const res = await fetch(`/api/tables/${selectedTableId}`);
      if (!res.ok) throw new Error("Failed to retrieve table detail");
      return res.json();
    },
    enabled: !!selectedTableId,
  });

  const menuQuery = useQuery<MenuData>({
    queryKey: ["pos-menu"],
    queryFn: async () => {
      const res = await fetch("/api/pos/menu");
      if (!res.ok) throw new Error("Failed to retrieve menu items");
      return res.json();
    },
    enabled: addItemsModalOpen,
  });

  const receiptQuery = useQuery<ReceiptPayload>({
    queryKey: ["receipt", receiptOrderId],
    queryFn: async () => {
      const res = await fetch(`/api/pos/receipt/${receiptOrderId}`);
      if (!res.ok) throw new Error("Failed to fetch receipt payload");
      return res.json();
    },
    enabled: !!receiptOrderId,
  });

  useEffect(() => {
    const channel = supabase
      .channel("tables-page-updates")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "restaurant_tables" },
        () => {
          queryClient.invalidateQueries({ queryKey: ["tables"] });
          if (selectedTableId) {
            queryClient.invalidateQueries({ queryKey: ["table-detail", selectedTableId] });
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "table_orders" },
        () => {
          queryClient.invalidateQueries({ queryKey: ["tables"] });
          if (selectedTableId) {
            queryClient.invalidateQueries({ queryKey: ["table-detail", selectedTableId] });
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "order_items" },
        () => {
          queryClient.invalidateQueries({ queryKey: ["tables"] });
          if (selectedTableId) {
            queryClient.invalidateQueries({ queryKey: ["table-detail", selectedTableId] });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, queryClient, selectedTableId]);

  return {
    tables: tablesQuery.data ?? [],
    isTablesLoading: tablesQuery.isLoading,
    refetchTables: tablesQuery.refetch,
    tableDetail: detailQuery.data,
    isDetailLoading: detailQuery.isLoading,
    refetchDetail: detailQuery.refetch,
    menuData: menuQuery.data,
    receipt: receiptQuery.data,
    isReceiptLoading: receiptQuery.isLoading,
  };
}
