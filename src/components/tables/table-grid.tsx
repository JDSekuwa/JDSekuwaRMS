"use client";

import React from "react";
import { Loader2, Utensils } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TableSummary } from "./table-types";

const AMBIENT_IMAGES = [
  "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=600&q=80",
  "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=600&q=80",
  "https://images.unsplash.com/photo-1424847651672-bf20a4b0982b?w=600&q=80",
  "https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=600&q=80",
  "https://images.unsplash.com/photo-1466978913421-dad2ebd01d17?w=600&q=80",
  "https://images.unsplash.com/photo-1550966871-3ed3cfd8a5d3?w=600&q=80",
  "https://images.unsplash.com/photo-1579871494447-9811cf80d66c?w=600&q=80",
  "https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=600&q=80",
];

interface TableGridProps {
  tables: TableSummary[];
  isLoading: boolean;
  onSelectTable: (table: TableSummary) => void;
}

export function TableGrid({ tables, isLoading, onSelectTable }: TableGridProps) {
  if (isLoading) {
    return (
      <div className="flex h-[40vh] w-full items-center justify-center text-primary">
        <Loader2 className="h-10 w-10 animate-spin" />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 animate-fade-in-up [animation-delay:150ms]">
      {tables.map((table, index) => {
        const isOccupied = table.status === "OCCUPIED";
        const isReserved = table.status === "RESERVED";
        const isVacant = table.status === "VACANT";
        const bgImage = table.imageUrl || AMBIENT_IMAGES[index % AMBIENT_IMAGES.length];

        return (
          <div
            key={table.id}
            onClick={() => onSelectTable(table)}
            className={cn(
              "group relative rounded-card overflow-hidden cursor-pointer select-none transition-all duration-300 hover:-translate-y-1.5 hover:shadow-xl",
              "h-[200px] sm:h-[220px]"
            )}
            style={{ animationDelay: `${index * 40}ms` }}
          >
            <div
              className="absolute inset-0 bg-cover bg-center transition-transform duration-700 ease-out group-hover:scale-105"
              style={{ backgroundImage: `url('${bgImage}')` }}
            />

            <div
              className={cn(
                "absolute inset-0 transition-opacity duration-300",
                isOccupied
                  ? "bg-gradient-to-t from-black/100 via-black/75 to-primary/20"
                  : isReserved
                  ? "bg-gradient-to-t from-black/100 via-black/75 to-warning/20"
                  : "bg-gradient-to-t from-black/95 via-black/60 to-black/20 group-hover:from-black/90"
              )}
            />

            <div
              className={cn(
                "absolute inset-0 rounded-card ring-inset transition-all duration-300",
                isOccupied && "ring-2 ring-primary/60",
                isReserved && "ring-2 ring-warning/60",
                isVacant && "ring-1 ring-white/10 group-hover:ring-success/40"
              )}
            />

            <div className="absolute top-3 left-3 right-3 flex items-start justify-between z-10">
              <div>
                <span className="inline-flex items-center gap-1 bg-black/50 backdrop-blur-sm text-white text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border border-white/10">
                  <Utensils className="h-2.5 w-2.5 opacity-70" />
                  {table.name}
                </span>
              </div>

              <div
                className={cn(
                  "flex items-center gap-1 px-2 py-0.5 rounded-full text-[8px] font-black uppercase tracking-widest border backdrop-blur-sm",
                  isOccupied && "bg-primary/20 border-primary/40 text-primary-foreground",
                  isReserved && "bg-warning/20 border-warning/40 text-warning",
                  isVacant && "bg-success/20 border-success/40 text-success"
                )}
              >
                <span className="relative flex h-1.5 w-1.5">
                  {isOccupied && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
                  )}
                  <span
                    className={cn(
                      "relative inline-flex rounded-full h-1.5 w-1.5",
                      isOccupied && "bg-primary",
                      isReserved && "bg-warning",
                      isVacant && "bg-success"
                    )}
                  />
                </span>
                <span>{isOccupied ? "Occupied" : isReserved ? "Reserved" : "Vacant"}</span>
              </div>
            </div>

            <div className="absolute top-1/2 -translate-y-1/2 left-2 flex flex-col gap-2 pointer-events-none z-10 opacity-60">
              <div className={cn("h-2 w-2 rounded-full border border-white/30", isOccupied ? "bg-primary/70" : isReserved ? "bg-warning/70" : "bg-white/20")} />
              <div className={cn("h-2 w-2 rounded-full border border-white/30", isOccupied ? "bg-primary/70" : isReserved ? "bg-warning/70" : "bg-white/20")} />
            </div>
            <div className="absolute top-1/2 -translate-y-1/2 right-2 flex flex-col gap-2 pointer-events-none z-10 opacity-60">
              <div className={cn("h-2 w-2 rounded-full border border-white/30", isOccupied ? "bg-primary/70" : isReserved ? "bg-warning/70" : "bg-white/20")} />
              <div className={cn("h-2 w-2 rounded-full border border-white/30", isOccupied ? "bg-primary/70" : isReserved ? "bg-warning/70" : "bg-white/20")} />
            </div>

            <div className="absolute bottom-0 left-0 right-0 p-3 z-10 space-y-1">
              {table.currentTag ? (
                <p className="text-[10px] text-white font-extrabold uppercase tracking-widest truncate text-shadow-readability" title={table.currentTag}>
                  {table.currentTag}
                </p>
              ) : (
                <p className="text-[9px] text-white/80 font-black italic text-shadow-readability">
                  {isVacant ? "Tap to open order" : "No active tag"}
                </p>
              )}

              <div className="flex items-center justify-between">
                {isOccupied && table.openOrderTotal > 0 ? (
                  <>
                    <span className="text-[9px] text-white/90 font-black uppercase text-shadow-readability">Running Bill</span>
                    <span className="text-base font-black text-white tabular-nums tracking-tight text-shadow-readability">
                      Rs. {Number(table.openOrderTotal).toLocaleString()}
                    </span>
                  </>
                ) : (
                  <span className="text-[9px] text-white/75 font-black text-shadow-readability">
                    {isVacant ? "No active bill" : isReserved ? "Held for reservation" : ""}
                  </span>
                )}
              </div>
            </div>

            <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300 z-10">
              <div className="bg-white/15 backdrop-blur-md border border-white/20 rounded-full px-4 py-1.5 text-white text-[10px] font-black uppercase tracking-wider shadow-lg">
                {isVacant ? "Open Table" : "View Order"}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
