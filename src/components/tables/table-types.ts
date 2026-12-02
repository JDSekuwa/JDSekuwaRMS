export interface TableSummary {
  id: string;
  name: string;
  status: "VACANT" | "OCCUPIED" | "RESERVED";
  currentTag: string | null;
  version: number;
  openOrderTotal: number;
  imageUrl?: string | null;
}

export interface MenuItem {
  id: string;
  name: string;
  price: string;
  categoryId: string;
  imageUrl?: string | null;
}

export interface Category {
  id: string;
  name: string;
  isKitchen: boolean;
}

export interface MenuData {
  categories: Category[];
  menuItems: MenuItem[];
}

export interface OrderItemPayload {
  id: string;
  qty: number;
  unitPrice: string;
  isVoid: boolean;
  menuItem: MenuItem;
}

export interface TableOrderPayload {
  id: string;
  status: "OPEN" | "CLOSED" | "VOIDED";
  version: number;
  openedAt: string;
  openedById: string;
  items: OrderItemPayload[];
}

export interface TableDetail {
  id: string;
  name: string;
  status: "VACANT" | "OCCUPIED" | "RESERVED";
  currentTag: string | null;
  version: number;
  orders: TableOrderPayload[];
}

export interface CartItem {
  menuItemId: string;
  name: string;
  price: number;
  qty: number;
}

export interface ReceiptItem {
  id: string;
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface ReceiptPayload {
  id: string;
  type: "TABLE_ORDER" | "QUICK_SALE";
  tableName: string | null;
  tag: string | null;
  cashierName: string;
  openedAt: string;
  closedAt: string | null;
  paymentType: string | null;
  subtotal: number;
  discount: number;
  total: number;
  items: ReceiptItem[];
}
