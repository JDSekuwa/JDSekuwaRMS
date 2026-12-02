"use client";

import { useQuery } from "@tanstack/react-query";
import type { Room, RoomMenuData } from "@/components/rooms/room-types";

export function useRoomData() {
  const roomsQuery = useQuery<Room[]>({
    queryKey: ["rooms"],
    queryFn: async () => {
      const res = await fetch("/api/rooms");
      if (!res.ok) throw new Error("Failed to load rooms list");
      return res.json();
    },
  });

  const menuQuery = useQuery<RoomMenuData>({
    queryKey: ["pos-menu"],
    queryFn: async () => {
      const res = await fetch("/api/pos/menu");
      if (!res.ok) throw new Error("Failed to load menu");
      return res.json();
    },
  });

  return {
    rooms: roomsQuery.data ?? [],
    isRoomsLoading: roomsQuery.isLoading,
    menuData: menuQuery.data,
  };
}
