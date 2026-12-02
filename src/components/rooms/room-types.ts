export interface RoomOrderItem {
  id: string;
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface ActiveStay {
  id: string;
  guestName: string;
  phone: string;
  idProof: string;
  numGuests: number;
  checkIn: string;
  expectedCheckOut: string;
  numNights: number;
  orderItems: RoomOrderItem[];
  stayTotal: number | null;
}

export interface Room {
  id: string;
  name: string;
  status: "VACANT" | "OCCUPIED";
  nightlyRate: number | null;
  activeStay: ActiveStay | null;
  imageUrl?: string | null;
}

export interface RoomMenuItem {
  id: string;
  name: string;
  price: string;
  categoryId: string;
}

export interface RoomMenuCategory {
  id: string;
  name: string;
}

export interface RoomMenuData {
  categories: RoomMenuCategory[];
  menuItems: RoomMenuItem[];
}
