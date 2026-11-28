"use client";

import React, { useMemo, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { getMenuItemImage } from "@/lib/menu-images";
import { cn } from "@/lib/utils";

export interface PickerCategory {
  id: string;
  name: string;
}

export interface PickerMenuItem {
  id: string;
  name: string;
  price: string | number;
  categoryId: string;
  imageUrl?: string | null;
}

export interface MenuItemPickerProps<T extends PickerMenuItem> {
  categories: PickerCategory[];
  menuItems: T[];
  onSelectItem: (item: T) => void;
  getCartQty?: (menuItemId: string) => number;
  /** When set, paginates the filtered items (e.g. 9 for POS). Omit to show all. */
  itemsPerPage?: number;
  allLabel?: string;
  searchPlaceholder?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Reusable menu item browser with category pills, name search, optional pagination,
 * and visual item cards. Shared between POS Checkout and Table Sales.
 */
export function MenuItemPicker<T extends PickerMenuItem>({
  categories,
  menuItems,
  onSelectItem,
  getCartQty,
  itemsPerPage,
  allLabel = "All",
  searchPlaceholder = "Search menu items...",
  compact = false,
  className,
}: MenuItemPickerProps<T>) {
  const [selectedCatId, setSelectedCatId] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const categoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) {
      map.set(cat.id, cat.name);
    }
    return map;
  }, [categories]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      const matchesCategory = selectedCatId === "ALL" || item.categoryId === selectedCatId;
      const matchesSearch = !q || item.name.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    });
  }, [menuItems, selectedCatId, searchQuery]);

  const totalPages = itemsPerPage ? Math.ceil(filteredItems.length / itemsPerPage) : 1;
  const startIndex = itemsPerPage ? (currentPage - 1) * itemsPerPage : 0;
  const visibleItems = itemsPerPage
    ? filteredItems.slice(startIndex, startIndex + itemsPerPage)
    : filteredItems;

  const handleCategoryChange = (catId: string) => {
    setSelectedCatId(catId);
    setCurrentPage(1);
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setCurrentPage(1);
  };

  return (
    <div className={cn("space-y-4", className)}>
      {/* Category tabs */}
      <div
        className={cn(
          "flex overflow-x-auto border-b border-border scrollbar-none select-none",
          compact ? "gap-1.5 pb-1.5" : "gap-2 pb-2"
        )}
      >
        <button
          type="button"
          onClick={() => handleCategoryChange("ALL")}
          className={cn(
            "whitespace-nowrap rounded-full transition-colors select-none",
            compact
              ? "px-3 py-1.5 text-[10px] font-extrabold tracking-wide uppercase"
              : "px-4 py-1.5 text-xs font-semibold",
            selectedCatId === "ALL"
              ? "bg-primary text-white"
              : "bg-surface-sunken text-ink-muted hover:bg-border"
          )}
        >
          {allLabel}
        </button>
        {categories.map((cat) => (
          <button
            type="button"
            key={cat.id}
            onClick={() => handleCategoryChange(cat.id)}
            className={cn(
              "whitespace-nowrap rounded-full transition-colors select-none",
              compact
                ? "px-3 py-1.5 text-[10px] font-extrabold tracking-wide uppercase"
                : "px-4 py-1.5 text-xs font-semibold",
              selectedCatId === cat.id
                ? "bg-primary text-white"
                : "bg-surface-sunken text-ink-muted hover:bg-border"
            )}
          >
            {cat.name}
          </button>
        ))}
      </div>

      {/* Search input */}
      <div className="relative">
        <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-muted/50 pointer-events-none" />
        <input
          type="text"
          placeholder={searchPlaceholder}
          value={searchQuery}
          onChange={(e) => handleSearchChange(e.target.value)}
          className="w-full rounded-control border border-border px-3.5 py-2 pl-9 pr-8 text-xs text-ink bg-white outline-none focus:border-primary placeholder:text-ink-muted/50"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => handleSearchChange("")}
            aria-label="Clear search"
            className="absolute right-2.5 top-2 p-0.5 rounded text-ink-muted hover:text-ink transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Menu items grid */}
      {visibleItems.length > 0 ? (
        <div
          className={cn(
            "grid grid-cols-2",
            compact ? "sm:grid-cols-3 gap-3" : "sm:grid-cols-3 gap-4"
          )}
        >
          {visibleItems.map((item) => {
            const qtyInCart = getCartQty ? getCartQty(item.id) : 0;
            const inCart = qtyInCart > 0;
            const categoryName = categoryNameMap.get(item.categoryId) ?? "";
            const imageUrl = item.imageUrl || getMenuItemImage(item.name, categoryName);

            return (
              <div
                key={item.id}
                onClick={() => onSelectItem(item)}
                className={cn(
                  "group rounded-card border overflow-hidden bg-card hover:shadow-lg cursor-pointer flex flex-col justify-between transition-all duration-300 relative select-none transform active:scale-[0.98]",
                  compact ? "h-[180px]" : "h-[190px]",
                  inCart
                    ? "border-primary ring-1 ring-primary/20 shadow-sm"
                    : "border-border hover:border-border-hover"
                )}
              >
                {/* Visual Card Image Header */}
                <div
                  className={cn(
                    "w-full relative overflow-hidden bg-surface-sunken",
                    compact ? "h-[95px]" : "h-[105px]"
                  )}
                >
                  <img
                    src={imageUrl}
                    alt={item.name}
                    className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                    loading="lazy"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
                  {categoryName && (
                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-xs text-[8px] font-black text-white uppercase tracking-wider select-none">
                      {categoryName}
                    </span>
                  )}
                  {inCart && (
                    <div className="absolute top-2.5 right-2.5 h-5 w-5 rounded-full bg-primary text-white flex items-center justify-center text-[10px] font-black shadow-sm animate-scale-up">
                      {qtyInCart}
                    </div>
                  )}
                </div>

                {/* Details Info Footer */}
                <div
                  className={cn(
                    "flex-1 flex flex-col justify-between",
                    compact ? "p-3" : "p-3.5"
                  )}
                >
                  <h4
                    className="font-extrabold text-ink text-xs line-clamp-1 leading-tight group-hover:text-primary transition-colors duration-200"
                    title={item.name}
                  >
                    {item.name}
                  </h4>
                  <div className="flex items-center justify-between mt-2 select-none">
                    <span
                      className={cn(
                        "font-black text-ink font-mono tabular-nums",
                        compact ? "text-[11px]" : "text-xs"
                      )}
                    >
                      Rs. {Number(item.price).toFixed(0)}
                    </span>

                    <span
                      className={cn(
                        "rounded-control flex items-center gap-1 font-black shrink-0 transition-colors duration-200",
                        compact ? "h-5 px-2 text-[9px]" : "h-6 px-2.5 text-[10px]",
                        inCart
                          ? "bg-primary text-white"
                          : "bg-primary/10 text-primary group-hover:bg-primary group-hover:text-white"
                      )}
                    >
                      <Plus className={cn("shrink-0", compact ? "h-2.5 w-2.5" : "h-3 w-3")} />
                      <span>Add</span>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-card border border-dashed border-border py-10 text-center text-xs text-ink-muted">
          No menu items match your search.
        </div>
      )}

      {/* Optional Pagination Controls */}
      {itemsPerPage && totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border pt-4 select-none">
          <span className="text-[10px] font-bold text-ink-muted">
            Showing {startIndex + 1}-{Math.min(startIndex + itemsPerPage, filteredItems.length)} of{" "}
            {filteredItems.length} items
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
              disabled={currentPage === 1}
              className="px-2.5 py-1 rounded-control bg-surface-sunken border border-border text-[10px] font-bold text-ink hover:bg-border disabled:opacity-50 transition-colors disabled:cursor-not-allowed"
            >
              Previous
            </button>
            {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
              <button
                type="button"
                key={p}
                onClick={() => setCurrentPage(p)}
                className={cn(
                  "h-6 w-6 rounded-control text-[10px] font-bold transition-colors",
                  currentPage === p
                    ? "bg-primary text-white font-black"
                    : "bg-surface-sunken border border-border text-ink hover:bg-border"
                )}
              >
                {p}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage === totalPages}
              className="px-2.5 py-1 rounded-control bg-surface-sunken border border-border text-[10px] font-bold text-ink hover:bg-border disabled:opacity-50 transition-colors disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
