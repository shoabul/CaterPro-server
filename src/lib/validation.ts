import { z } from "zod";

export const foodCategories = [
  "Appetizer",
  "Main Course",
  "Side Dish",
  "Dessert",
  "Beverage"
] as const;

export const menuItemSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().trim().min(2, "Menu item name is required").max(120),
  description: z.string().trim().min(4, "Short description is required").max(300),
  foodCategory: z.enum(foodCategories),
  image: z.string().trim().url("Must be a valid URL").optional().or(z.literal(""))
});

export const createPackageSchema = z.object({
  name: z.string().trim().min(3, "Package name must be at least 3 characters").max(120),
  description: z.string().trim().min(15, "Description must be at least 15 characters").max(1200),
  categorySlug: z.string().trim().min(1, "Category is required"),
  image: z.string().trim().url("Valid image URL is required"),
  gallery: z.array(z.string().trim().url()).max(6).optional(),
  pricePerPerson: z.coerce
    .number()
    .finite()
    .positive("Price per person must be greater than 0")
    .max(50000),
  minGuests: z.coerce
    .number()
    .int()
    .min(10, "Minimum guests must be at least 10")
    .max(10000),
  location: z.string().trim().min(2, "Service location is required").max(120),
  additionalInfo: z.string().trim().max(800).optional().default(""),
  menuItems: z
    .array(menuItemSchema)
    .min(1, "Add at least one menu item inside this package")
    .max(40),
  isFeatured: z.boolean().optional().default(false),
  isAvailable: z.boolean().optional().default(true)
});

export const updatePackageSchema = createPackageSchema.partial();

export const createCategorySchema = z.object({
  name: z.string().trim().min(2, "Category name is required").max(80),
  description: z.string().trim().min(5, "Description is required").max(300),
  image: z.string().trim().url("Valid image URL is required"),
  isActive: z.boolean().optional().default(true)
});

export const updateCategorySchema = createCategorySchema.partial();

export const createBookingSchema = z.object({
  packageId: z.string().trim().min(1, "Package ID is required"),
  eventType: z.string().trim().min(2, "Event type is required").max(100),
  eventDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Event date must be YYYY-MM-DD")
    .refine((value) => {
      const target = new Date(`${value}T00:00:00Z`);
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      return !Number.isNaN(target.getTime()) && target > today;
    }, "Event date must be in the future"),
  eventLocation: z.string().trim().min(4, "Venue location is required").max(250),
  guestCount: z.coerce.number().int().min(1, "Guest count must be at least 1").max(10000),
  specialInstructions: z.string().trim().max(1000).optional().default("")
});

export const managerDecisionSchema = z.object({
  decision: z.enum(["accept", "reject"]),
  note: z.string().trim().max(300).optional()
});

export const managerEventStatusSchema = z.object({
  status: z.enum(["preparation", "in_progress", "completed"]),
  note: z.string().trim().max(300).optional()
});

export const createReviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(10, "Please share at least 10 characters").max(600),
  customerLocation: z.string().trim().max(80).optional()
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  image: z.string().trim().url().optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  address: z.string().trim().max(240).optional().or(z.literal("")),
  businessName: z.string().trim().max(120).optional().or(z.literal("")),
  businessDescription: z.string().trim().max(800).optional().or(z.literal("")),
  businessPhone: z.string().trim().max(30).optional().or(z.literal("")),
  businessAddress: z.string().trim().max(240).optional().or(z.literal("")),
  businessImage: z.string().trim().url().optional().or(z.literal(""))
});

export const adminCreateManagerSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(100),
  email: z.string().trim().email("Valid email is required"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128)
    .optional(),
  businessName: z.string().trim().min(2, "Business name is required").max(120),
  businessPhone: z.string().trim().max(30).optional().default(""),
  businessAddress: z.string().trim().max(240).optional().default(""),
  businessDescription: z.string().trim().max(600).optional().default("")
});

export const adminRoleUpdateSchema = z.object({
  role: z.enum(["customer", "manager", "admin"])
});

export const adminManagerStatusSchema = z.object({
  isActive: z.boolean()
});

export const adminFlagBookingSchema = z.object({
  isFlagged: z.boolean(),
  flagReason: z.string().trim().max(300).optional().default("")
});

export const initiatePaymentSchema = z.object({
  bookingId: z.string().trim().min(1, "Booking ID is required")
});

export const aiChatSchema = z.object({
  message: z.string().trim().min(2, "Message cannot be empty").max(800),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(1500)
      })
    )
    .max(10)
    .optional()
    .default([])
});

export const contactMessageSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(100),
  email: z.string().trim().email("Valid email is required"),
  subject: z.string().trim().min(3, "Subject is required").max(150),
  message: z.string().trim().min(10, "Message must be at least 10 characters").max(2000)
});

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
