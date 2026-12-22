import { Router } from "express";
import { ObjectId } from "mongodb";
import { collections } from "../config/db.js";
import { getAuth } from "../lib/auth.js";
import {
  requireAuth,
  requireRole,
  type AuthenticatedRequest
} from "../middleware/auth.js";
import { asyncHandler, AppError } from "../middleware/error.js";
import {
  adminCreateManagerSchema,
  adminFlagBookingSchema,
  adminManagerStatusSchema,
  adminRoleUpdateSchema
} from "../lib/validation.js";

export const adminRouter = Router();

// All admin routes require authentication + admin role
adminRouter.use(requireAuth, requireRole("admin"));

// List all managers with package & booking counts via aggregation
adminRouter.get(
  "/managers",
  asyncHandler(async (_req, res) => {
    const managers = await collections
      .users()
      .aggregate([
        { $match: { role: "manager" } },
        { $addFields: { idStr: { $toString: "$_id" } } },
        {
          $lookup: {
            from: "packages",
            let: { mid: "$idStr" },
            pipeline: [
              { $match: { $expr: { $and: [{ $eq: ["$managerId", "$$mid"] }, { $eq: ["$isArchived", false] }] } } },
              { $count: "count" }
            ],
            as: "pkgCounts"
          }
        },
        {
          $lookup: {
            from: "bookings",
            let: { mid: "$idStr" },
            pipeline: [
              { $match: { $expr: { $eq: ["$managerId", "$$mid"] } } },
              { $count: "count" }
            ],
            as: "bookingCounts"
          }
        },
        {
          $project: {
            id: "$idStr",
            name: 1,
            email: 1,
            image: 1,
            role: 1,
            isActive: { $ifNull: ["$isActive", true] },
            phone: 1,
            businessName: 1,
            businessDescription: 1,
            businessPhone: 1,
            businessAddress: 1,
            businessImage: 1,
            createdAt: 1,
            packageCount: { $ifNull: [{ $arrayElemAt: ["$pkgCounts.count", 0] }, 0] },
            bookingCount: { $ifNull: [{ $arrayElemAt: ["$bookingCounts.count", 0] }, 0] }
          }
        },
        { $sort: { createdAt: -1 } }
      ])
      .toArray();

    res.json({ data: managers });
  })
);

// Authorize/create a Catering Manager (either promote existing email or create new account)
adminRouter.post(
  "/managers",
  asyncHandler(async (req, res) => {
    const body = adminCreateManagerSchema.parse(req.body);
    const email = body.email.toLowerCase();
    const existing = await collections.users().findOne({ email });

    if (existing) {
      await collections.users().updateOne(
        { _id: existing._id },
        {
          $set: {
            role: "manager",
            isActive: true,
            businessName: body.businessName,
            businessPhone: body.businessPhone || existing.phone || "",
            businessAddress: body.businessAddress || existing.address || "",
            businessDescription: body.businessDescription || "",
            updatedAt: new Date()
          }
        }
      );
      res.json({
        promoted: true,
        message: `${email} has been promoted and authorized as a Catering Manager.`
      });
      return;
    }

    if (!body.password) {
      throw new AppError(
        400,
        "A password (min 8 characters) is required when creating a new manager account."
      );
    }

    const auth = getAuth();
    const created = await auth.api.signUpEmail({
      body: {
        name: body.name,
        email,
        password: body.password
      }
    });

    if (!created?.user?.id) {
      throw new AppError(500, "Failed to create manager account.");
    }

    const userFilter = ObjectId.isValid(created.user.id)
      ? { _id: new ObjectId(created.user.id) }
      : { email };

    await collections.users().updateOne(userFilter, {
      $set: {
        role: "manager",
        isActive: true,
        businessName: body.businessName,
        businessPhone: body.businessPhone || "",
        businessAddress: body.businessAddress || "",
        businessDescription: body.businessDescription || "",
        updatedAt: new Date()
      }
    });

    res.status(201).json({
      promoted: false,
      message: `Catering Manager account created for ${email}.`
    });
  })
);

// Activate or deactivate a catering manager
adminRouter.patch(
  "/managers/:id/status",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid user ID.");
    const { isActive } = adminManagerStatusSchema.parse(req.body);

    const updated = await collections.users().findOneAndUpdate(
      { _id: new ObjectId(id), role: "manager" },
      { $set: { isActive, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!updated) throw new AppError(404, "Manager not found.");

    // Also hide/show their packages when deactivated/reactivated
    await collections.packages().updateMany(
      { managerId: id, isArchived: false },
      { $set: { isAvailable: isActive, updatedAt: new Date() } }
    );

    res.json({
      message: `Manager account ${isActive ? "activated" : "deactivated"}.`,
      isActive
    });
  })
);

// List customers (with optional search by name or email)
adminRouter.get(
  "/customers",
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const roleFilter = typeof req.query.role === "string" ? req.query.role : "all";

    const match: Record<string, unknown> = {};
    if (roleFilter !== "all") {
      match.role = roleFilter;
    }
    if (search) {
      match.$or = [
        { name: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } }
      ];
    }

    const users = await collections
      .users()
      .aggregate([
        { $match: match },
        { $addFields: { idStr: { $toString: "$_id" } } },
        {
          $lookup: {
            from: "bookings",
            let: { cid: "$idStr" },
            pipeline: [
              { $match: { $expr: { $eq: ["$customerId", "$$cid"] } } },
              { $count: "count" }
            ],
            as: "bCounts"
          }
        },
        {
          $project: {
            id: "$idStr",
            name: 1,
            email: 1,
            image: 1,
            role: { $ifNull: ["$role", "customer"] },
            isActive: { $ifNull: ["$isActive", true] },
            phone: 1,
            businessName: 1,
            createdAt: 1,
            bookingCount: { $ifNull: [{ $arrayElemAt: ["$bCounts.count", 0] }, 0] }
          }
        },
        { $sort: { createdAt: -1 } }
      ])
      .toArray();

    res.json({ data: users });
  })
);

// Change any user's role (customer / manager / admin)
adminRouter.patch(
  "/users/:id/role",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid user ID.");
    const { role } = adminRoleUpdateSchema.parse(req.body);

    if (id === req.authUser!.id && role !== "admin") {
      throw new AppError(400, "You cannot remove your own admin role.");
    }

    const updated = await collections.users().findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: { role, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!updated) throw new AppError(404, "User not found.");

    res.json({
      message: `Updated ${updated.email} role to ${role}.`,
      role
    });
  })
);

// List all packages (including hidden/unavailable)
adminRouter.get(
  "/packages",
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const category = typeof req.query.category === "string" ? req.query.category : "all";
    const filter: Record<string, unknown> = { isArchived: false };

    if (category && category !== "all") filter.categorySlug = category;
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { businessName: { $regex: search, $options: "i" } }
      ];
    }

    const data = await collections
      .packages()
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.json({ data: data.map((p) => ({ ...p, id: String(p._id) })) });
  })
);

// Toggle package visibility
adminRouter.patch(
  "/packages/:id/visibility",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid package ID.");
    const isAvailable = Boolean(req.body?.isAvailable);

    const updated = await collections.packages().findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: { isAvailable, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!updated) throw new AppError(404, "Package not found.");

    res.json({
      message: `Package is now ${isAvailable ? "visible" : "hidden"}.`,
      data: { ...updated, id: String(updated._id) }
    });
  })
);

// View all bookings with search/filter controls
adminRouter.get(
  "/bookings",
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const managerId = typeof req.query.managerId === "string" ? req.query.managerId : "all";
    const status = typeof req.query.status === "string" ? req.query.status : "all";
    const paymentStatus =
      typeof req.query.paymentStatus === "string" ? req.query.paymentStatus : "all";
    const eventDate = typeof req.query.eventDate === "string" ? req.query.eventDate : "";

    const filter: Record<string, unknown> = {};
    if (search) {
      filter.$or = [
        { customerName: { $regex: search, $options: "i" } },
        { customerEmail: { $regex: search, $options: "i" } },
        { bookingCode: { $regex: search, $options: "i" } }
      ];
    }
    if (managerId && managerId !== "all") filter.managerId = managerId;
    if (status && status !== "all") filter.status = status;
    if (paymentStatus && paymentStatus !== "all") filter.paymentStatus = paymentStatus;
    if (eventDate) filter.eventDate = eventDate;

    const data = await collections
      .bookings()
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.json({ data: data.map((b) => ({ ...b, id: String(b._id) })) });
  })
);

// Flag/unflag reported or fraudulent booking
adminRouter.patch(
  "/bookings/:id/flag",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid booking ID.");
    const body = adminFlagBookingSchema.parse(req.body);

    const updated = await collections.bookings().findOneAndUpdate(
      { _id: new ObjectId(id) },
      {
        $set: {
          isFlagged: body.isFlagged,
          flagReason: body.isFlagged ? body.flagReason : "",
          updatedAt: new Date()
        }
      },
      { returnDocument: "after" }
    );
    if (!updated) throw new AppError(404, "Booking not found.");

    res.json({
      message: body.isFlagged ? "Booking flagged for review." : "Flag cleared.",
      data: { ...updated, id: String(updated._id) }
    });
  })
);
