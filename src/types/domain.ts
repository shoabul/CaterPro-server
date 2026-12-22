import type { ObjectId } from "mongodb";

export type UserRole = "customer" | "manager" | "admin";

export type BookingStatus =
  | "pending"
  | "confirmed"
  | "preparation"
  | "in_progress"
  | "completed"
  | "rejected"
  | "cancelled";

export type PaymentStatus =
  | "unpaid"
  | "awaiting_payment"
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export type TransactionStatus = "pending" | "paid" | "failed" | "refunded";

export type FoodCategory =
  | "Appetizer"
  | "Main Course"
  | "Side Dish"
  | "Dessert"
  | "Beverage";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  role: UserRole;
  isActive: boolean;
  phone?: string | null;
  address?: string | null;
  businessName?: string | null;
  businessDescription?: string | null;
  businessPhone?: string | null;
  businessAddress?: string | null;
  businessImage?: string | null;
}

export interface CategoryDoc {
  _id?: ObjectId;
  name: string;
  slug: string;
  description: string;
  image: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  foodCategory: FoodCategory;
  image?: string;
}

export interface PackageDoc {
  _id?: ObjectId;
  name: string;
  description: string;
  categorySlug: string;
  categoryName: string;
  image: string;
  gallery?: string[];
  pricePerPerson: number;
  minGuests: number;
  location: string;
  additionalInfo?: string;
  menuItems: MenuItem[];
  managerId: string;
  managerName: string;
  businessName: string;
  businessEmail: string;
  businessPhone?: string;
  businessAddress?: string;
  businessImage?: string;
  ratingAvg: number;
  ratingCount: number;
  isFeatured: boolean;
  isAvailable: boolean;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface BookingPackageSnapshot {
  packageId: string;
  name: string;
  description: string;
  categorySlug: string;
  categoryName: string;
  image: string;
  pricePerPerson: number;
  minGuests: number;
  location: string;
  menuItems: MenuItem[];
  managerId: string;
  managerName: string;
  businessName: string;
  businessEmail: string;
  businessPhone?: string;
}

export interface StatusTimelineEntry {
  status: BookingStatus;
  updatedAt: Date;
  updatedBy: string;
  note?: string;
}

export interface BookingDoc {
  _id?: ObjectId;
  bookingCode: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  managerId: string;
  packageId: string;
  packageSnapshot: BookingPackageSnapshot;
  eventType: string;
  eventDate: string;
  eventLocation: string;
  guestCount: number;
  specialInstructions?: string;
  pricePerPerson: number;
  totalAmount: number;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  lastTransactionId?: string;
  timeline: StatusTimelineEntry[];
  isFlagged?: boolean;
  flagReason?: string;
  reviewSubmitted?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransactionDoc {
  _id?: ObjectId;
  transactionId: string;
  bookingId: string;
  bookingCode: string;
  packageName: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  managerId: string;
  businessName: string;
  amount: number;
  currency: "BDT";
  paymentMethod: string;
  gateway: "sslcommerz";
  valId?: string;
  bankTranId?: string;
  cardType?: string;
  status: TransactionStatus;
  gatewayResponse?: Record<string, unknown>;
  verifiedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReviewDoc {
  _id?: ObjectId;
  bookingId: string;
  packageId: string;
  packageName: string;
  managerId: string;
  customerId: string;
  customerName: string;
  customerLocation?: string;
  rating: number;
  comment: string;
  createdAt: Date;
}

export interface ContactMessageDoc {
  _id?: ObjectId;
  name: string;
  email: string;
  subject: string;
  message: string;
  createdAt: Date;
}
