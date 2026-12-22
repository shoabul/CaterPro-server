import { Router } from "express";
import { ObjectId } from "mongodb";
import { collections } from "../config/db.js";
import {
  requireAuth,
  requireRole,
  type AuthenticatedRequest
} from "../middleware/auth.js";
import { asyncHandler, AppError } from "../middleware/error.js";
import {
  createBookingSchema,
  createReviewSchema,
  managerDecisionSchema,
  managerEventStatusSchema
} from "../lib/validation.js";
import type { BookingDoc, BookingStatus } from "../types/domain.js";

export const bookingsRouter = Router();

function formatBooking(doc: BookingDoc) {
  return { ...doc, id: doc._id ? String(doc._id) : undefined };
}

function generateBookingCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  const tail = Date.now().toString().slice(-3);
  return `BK-${num}${tail}`;
}

// Public: dynamic testimonials / reviews for Home Page
bookingsRouter.get(
  "/reviews/public",
  asyncHandler(async (_req, res) => {
    const reviews = await collections
      .reviews()
      .find({})
      .sort({ rating: -1, createdAt: -1 })
      .limit(6)
      .toArray();
    res.json({
      data: reviews.map((r) => ({ ...r, id: String(r._id) }))
    });
  })
);

// Customer: submit a booking request (BACKEND computes totalAmount from DB pricePerPerson)
bookingsRouter.post(
  "/",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = createBookingSchema.parse(req.body);

    if (!ObjectId.isValid(body.packageId)) {
      throw new AppError(400, "Invalid package ID.");
    }

    const pkg = await collections
      .packages()
      .findOne({ _id: new ObjectId(body.packageId) });

    if (!pkg || pkg.isArchived || !pkg.isAvailable) {
      throw new AppError(404, "This catering package is currently unavailable.");
    }

    if (body.guestCount < pkg.minGuests) {
      throw new AppError(
        400,
        `Minimum guest count for "${pkg.name}" is ${pkg.minGuests}.`
      );
    }

    // Security invariant: NEVER trust client price or totalAmount
    const authoritativePrice = Number(pkg.pricePerPerson);
    const totalAmount = Math.round(authoritativePrice * body.guestCount);

    const now = new Date();
    const bookingDoc: BookingDoc = {
      bookingCode: generateBookingCode(),
      customerId: user.id,
      customerName: user.name,
      customerEmail: user.email,
      customerPhone: user.phone || "",
      managerId: pkg.managerId,
      packageId: String(pkg._id),
      packageSnapshot: {
        packageId: String(pkg._id),
        name: pkg.name,
        description: pkg.description,
        categorySlug: pkg.categorySlug,
        categoryName: pkg.categoryName,
        image: pkg.image,
        pricePerPerson: authoritativePrice,
        minGuests: pkg.minGuests,
        location: pkg.location,
        menuItems: pkg.menuItems,
        managerId: pkg.managerId,
        managerName: pkg.managerName,
        businessName: pkg.businessName,
        businessEmail: pkg.businessEmail,
        businessPhone: pkg.businessPhone || ""
      },
      eventType: body.eventType,
      eventDate: body.eventDate,
      eventLocation: body.eventLocation,
      guestCount: body.guestCount,
      specialInstructions: body.specialInstructions || "",
      pricePerPerson: authoritativePrice,
      totalAmount,
      status: "pending",
      paymentStatus: "unpaid",
      timeline: [
        {
          status: "pending",
          updatedAt: now,
          updatedBy: user.name,
          note: "Booking request submitted (0 BDT due now)."
        }
      ],
      isFlagged: false,
      reviewSubmitted: false,
      createdAt: now,
      updatedAt: now
    };

    const result = await collections.bookings().insertOne(bookingDoc);
    res.status(201).json({
      data: formatBooking({ ...bookingDoc, _id: result.insertedId }),
      message: "Booking request submitted! No payment is required until your event is completed."
    });
  })
);

// Customer: list own bookings
bookingsRouter.get(
  "/my",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const filter: Record<string, unknown> = { customerId: req.authUser!.id };
    if (status && status !== "all") filter.status = status;

    const data = await collections
      .bookings()
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.json({ data: data.map(formatBooking) });
  })
);

// Manager: list own booking requests & events
bookingsRouter.get(
  "/manager/mine",
  requireAuth,
  requireRole("manager"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const scope = typeof req.query.scope === "string" ? req.query.scope : "all";
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const filter: Record<string, unknown> = { managerId: req.authUser!.id };

    if (scope === "requests") {
      filter.status = { $in: ["pending", "rejected", "cancelled"] };
    } else if (scope === "events") {
      filter.status = { $in: ["confirmed", "preparation", "in_progress", "completed"] };
    }

    if (status && status !== "all") {
      filter.status = status;
    }

    const data = await collections
      .bookings()
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.json({ data: data.map(formatBooking) });
  })
);

// Shared: get booking details (STRICT ownership check)
bookingsRouter.get(
  "/:id",
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid booking ID.");

    const booking = await collections.bookings().findOne({ _id: new ObjectId(id) });
    if (!booking) throw new AppError(404, "Booking not found.");

    const user = req.authUser!;
    const isCustomerOwner = user.role === "customer" && booking.customerId === user.id;
    const isManagerOwner = user.role === "manager" && booking.managerId === user.id;
    const isAdmin = user.role === "admin";

    if (!isCustomerOwner && !isManagerOwner && !isAdmin) {
      throw new AppError(403, "You are not authorized to view this booking.");
    }

    const transactions = await collections
      .transactions()
      .find({ bookingId: id })
      .sort({ createdAt: -1 })
      .toArray();

    const review = await collections.reviews().findOne({ bookingId: id });

    res.json({
      data: formatBooking(booking),
      transactions: transactions.map((t) => ({ ...t, id: String(t._id) })),
      review: review ? { ...review, id: String(review._id) } : null
    });
  })
);

// Customer: cancel booking while pending
bookingsRouter.patch(
  "/:id/cancel",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid booking ID.");

    const booking = await collections.bookings().findOne({ _id: new ObjectId(id) });
    if (!booking) throw new AppError(404, "Booking not found.");
    if (booking.customerId !== req.authUser!.id) {
      throw new AppError(403, "You can only cancel your own bookings.");
    }
    if (booking.status !== "pending") {
      throw new AppError(
        400,
        "Only pending booking requests can be cancelled by the customer."
      );
    }

    const now = new Date();
    const updated = await collections.bookings().findOneAndUpdate(
      { _id: new ObjectId(id), status: "pending" },
      {
        $set: { status: "cancelled", updatedAt: now },
        $push: {
          timeline: {
            status: "cancelled",
            updatedAt: now,
            updatedBy: req.authUser!.name,
            note: "Cancelled by customer."
          }
        }
      },
      { returnDocument: "after" }
    );

    if (!updated) throw new AppError(409, "Booking status has already changed.");
    res.json({ data: formatBooking(updated), message: "Booking request cancelled." });
  })
);

// Manager: accept or reject pending booking (NEVER modifies price)
bookingsRouter.patch(
  "/:id/decision",
  requireAuth,
  requireRole("manager"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid booking ID.");

    const body = managerDecisionSchema.parse(req.body);
    const booking = await collections.bookings().findOne({ _id: new ObjectId(id) });
    if (!booking) throw new AppError(404, "Booking not found.");
    if (booking.managerId !== req.authUser!.id) {
      throw new AppError(403, "You can only manage bookings for your own packages.");
    }
    if (booking.status !== "pending") {
      throw new AppError(400, "Only pending booking requests can be accepted or rejected.");
    }

    const nextStatus: BookingStatus = body.decision === "accept" ? "confirmed" : "rejected";
    const now = new Date();
    const updated = await collections.bookings().findOneAndUpdate(
      { _id: new ObjectId(id), status: "pending" },
      {
        $set: { status: nextStatus, updatedAt: now },
        $push: {
          timeline: {
            status: nextStatus,
            updatedAt: now,
            updatedBy: req.authUser!.name,
            note:
              body.note ||
              (nextStatus === "confirmed"
                ? "Accepted by catering manager. No advance payment required."
                : "Declined by catering manager.")
          }
        }
      },
      { returnDocument: "after" }
    );

    if (!updated) throw new AppError(409, "Booking could not be updated.");
    res.json({
      data: formatBooking(updated),
      message:
        nextStatus === "confirmed"
          ? "Booking confirmed! You can now track preparation under Events."
          : "Booking request rejected."
    });
  })
);

// Manager: advance confirmed event status linearly -> completed
// STRICT RULE: Managers can NEVER set paymentStatus to 'paid'.
const ALLOWED_TRANSITIONS: Record<string, BookingStatus[]> = {
  confirmed: ["preparation"],
  preparation: ["in_progress"],
  in_progress: ["completed"]
};

bookingsRouter.patch(
  "/:id/status",
  requireAuth,
  requireRole("manager"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid booking ID.");

    // Explicitly block any attempt to sneak paymentStatus updates through this route
    if ("paymentStatus" in (req.body || {})) {
      throw new AppError(
        403,
        "Managers cannot manually update payment status. Payments are updated only via server-side gateway verification."
      );
    }

    const body = managerEventStatusSchema.parse(req.body);
    const booking = await collections.bookings().findOne({ _id: new ObjectId(id) });
    if (!booking) throw new AppError(404, "Booking not found.");
    if (booking.managerId !== req.authUser!.id) {
      throw new AppError(403, "You can only update your own catering events.");
    }

    const allowed = ALLOWED_TRANSITIONS[booking.status] || [];
    if (!allowed.includes(body.status)) {
      throw new AppError(
        400,
        `Cannot transition event from "${booking.status}" to "${body.status}". Follow the workflow: confirmed → preparation → in_progress → completed.`
      );
    }

    const now = new Date();
    const updateSet: Record<string, unknown> = {
      status: body.status,
      updatedAt: now
    };
    if (body.status === "completed" && booking.paymentStatus !== "paid") {
      updateSet.paymentStatus = "awaiting_payment";
    }

    const updated = await collections.bookings().findOneAndUpdate(
      { _id: new ObjectId(id), status: booking.status },
      {
        $set: updateSet,
        $push: {
          timeline: {
            status: body.status,
            updatedAt: now,
            updatedBy: req.authUser!.name,
            note:
              body.note ||
              (body.status === "completed"
                ? "Event completed! Full payment is now enabled for the customer."
                : `Status updated to ${body.status.replace("_", " ")}.`)
          }
        }
      },
      { returnDocument: "after" }
    );

    if (!updated) throw new AppError(409, "Event status already changed.");
    res.json({
      data: formatBooking(updated),
      message:
        body.status === "completed"
          ? "Event marked as Completed. Customer can now pay the full amount online."
          : `Event status updated to ${body.status.replace("_", " ")}.`
    });
  })
);

// Customer: submit review for completed booking
bookingsRouter.post(
  "/:id/review",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid booking ID.");

    const body = createReviewSchema.parse(req.body);
    const booking = await collections.bookings().findOne({ _id: new ObjectId(id) });
    if (!booking) throw new AppError(404, "Booking not found.");
    if (booking.customerId !== req.authUser!.id) {
      throw new AppError(403, "You can only review your own bookings.");
    }
    if (booking.status !== "completed") {
      throw new AppError(400, "Reviews can only be submitted after the event is completed.");
    }
    if (booking.reviewSubmitted) {
      throw new AppError(409, "You have already reviewed this booking.");
    }

    const now = new Date();
    const reviewDoc = {
      bookingId: id,
      packageId: booking.packageId,
      packageName: booking.packageSnapshot.name,
      managerId: booking.managerId,
      customerId: req.authUser!.id,
      customerName: req.authUser!.name,
      customerLocation: body.customerLocation || booking.eventLocation,
      rating: body.rating,
      comment: body.comment,
      createdAt: now
    };

    await collections.reviews().insertOne(reviewDoc);
    await collections.bookings().updateOne(
      { _id: new ObjectId(id) },
      { $set: { reviewSubmitted: true, updatedAt: now } }
    );

    // Recompute package average rating via MongoDB aggregation
    const [stats] = await collections
      .reviews()
      .aggregate([
        { $match: { packageId: booking.packageId } },
        {
          $group: {
            _id: "$packageId",
            avg: { $avg: "$rating" },
            count: { $sum: 1 }
          }
        }
      ])
      .toArray();

    if (stats && ObjectId.isValid(booking.packageId)) {
      await collections.packages().updateOne(
        { _id: new ObjectId(booking.packageId) },
        {
          $set: {
            ratingAvg: Math.round(stats.avg * 10) / 10,
            ratingCount: stats.count
          }
        }
      );
    }

    res.status(201).json({
      data: reviewDoc,
      message: "Thank you for reviewing this catering service!"
    });
  })
);
