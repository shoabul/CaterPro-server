import crypto from "crypto";
import { Router } from "express";
import { ObjectId, type Filter } from "mongodb";
import { collections } from "../config/db.js";
import {
  requireAuth,
  requireRole,
  type AuthenticatedRequest
} from "../middleware/auth.js";
import { asyncHandler, AppError } from "../middleware/error.js";
import { createPackageSchema, updatePackageSchema } from "../lib/validation.js";
import type { PackageDoc } from "../types/domain.js";

export const packagesRouter = Router();

function formatPackage(doc: PackageDoc) {
  return {
    ...doc,
    id: doc._id ? String(doc._id) : undefined
  };
}

// Public — Challenge 1: Backend search, category filter, price range, sort, pagination
packagesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const category =
      typeof req.query.category === "string" ? req.query.category.trim() : "";
    const featured = req.query.featured === "true";
    const minPrice = req.query.minPrice !== undefined ? Number(req.query.minPrice) : NaN;
    const maxPrice = req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : NaN;
    const sort = typeof req.query.sort === "string" ? req.query.sort : "featured";
    const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(
      50,
      Math.max(1, Number.parseInt(String(req.query.limit || "12"), 10) || 12)
    );

    const match: Filter<PackageDoc> = {
      isArchived: false,
      isAvailable: true
    };

    if (search) {
      match.$or = [
        { name: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
        { categoryName: { $regex: search, $options: "i" } }
      ];
    }

    if (category && category !== "all") {
      match.categorySlug = category;
    }

    if (featured) {
      match.isFeatured = true;
    }

    if (!Number.isNaN(minPrice) || !Number.isNaN(maxPrice)) {
      const priceFilter: Record<string, number> = {};
      if (!Number.isNaN(minPrice) && minPrice >= 0) priceFilter.$gte = minPrice;
      if (!Number.isNaN(maxPrice) && maxPrice > 0) priceFilter.$lte = maxPrice;
      if (Object.keys(priceFilter).length > 0) {
        match.pricePerPerson = priceFilter;
      }
    }

    let sortStage: Record<string, 1 | -1> = { isFeatured: -1, createdAt: -1 };
    if (sort === "price_asc") sortStage = { pricePerPerson: 1, createdAt: -1 };
    if (sort === "price_desc") sortStage = { pricePerPerson: -1, createdAt: -1 };
    if (sort === "newest") sortStage = { createdAt: -1 };

    const [facetResult] = await collections
      .packages()
      .aggregate([
        { $match: match },
        { $sort: sortStage },
        {
          $facet: {
            data: [
              { $skip: (page - 1) * limit },
              { $limit: limit },
              { $addFields: { id: { $toString: "$_id" } } }
            ],
            totalCount: [{ $count: "count" }]
          }
        }
      ])
      .toArray();

    const data = facetResult?.data || [];
    const total = facetResult?.totalCount?.[0]?.count || 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    res.json({
      data,
      total,
      page,
      limit,
      totalPages
    });
  })
);

// Manager: list own packages (including unavailable/archived overview)
packagesRouter.get(
  "/manager/mine",
  requireAuth,
  requireRole("manager"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await collections
      .packages()
      .find({ managerId: req.authUser!.id, isArchived: false })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      data: data.map(formatPackage)
    });
  })
);

// Public: single package details with embedded menu items & reviews
packagesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid package ID.");

    const pkg = await collections.packages().findOne({ _id: new ObjectId(id) });
    if (!pkg || pkg.isArchived) {
      throw new AppError(404, "Catering package not found.");
    }

    const reviews = await collections
      .reviews()
      .find({ packageId: id })
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();

    res.json({
      data: formatPackage(pkg),
      reviews: reviews.map((r) => ({ ...r, id: String(r._id) }))
    });
  })
);

// Manager: create catering package WITH embedded menu items
packagesRouter.post(
  "/",
  requireAuth,
  requireRole("manager"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = createPackageSchema.parse(req.body);

    const category = await collections
      .categories()
      .findOne({ slug: body.categorySlug });
    if (!category) {
      throw new AppError(400, "Selected catering category does not exist.");
    }

    const now = new Date();
    const doc: PackageDoc = {
      name: body.name,
      description: body.description,
      categorySlug: category.slug,
      categoryName: category.name,
      image: body.image,
      gallery: body.gallery || [],
      pricePerPerson: body.pricePerPerson,
      minGuests: body.minGuests,
      location: body.location,
      additionalInfo: body.additionalInfo || "",
      menuItems: body.menuItems.map((item) => ({
        id: item.id || crypto.randomUUID(),
        name: item.name,
        description: item.description,
        foodCategory: item.foodCategory,
        ...(item.image ? { image: item.image } : {})
      })),
      managerId: user.id,
      managerName: user.name,
      businessName: user.businessName || user.name,
      businessEmail: user.email,
      businessPhone: user.businessPhone || user.phone || "",
      businessAddress: user.businessAddress || user.address || body.location,
      businessImage: user.businessImage || user.image || "",
      ratingAvg: 0,
      ratingCount: 0,
      isFeatured: body.isFeatured ?? false,
      isAvailable: body.isAvailable ?? true,
      isArchived: false,
      createdAt: now,
      updatedAt: now
    };

    const result = await collections.packages().insertOne(doc);
    res.status(201).json({
      data: formatPackage({ ...doc, _id: result.insertedId })
    });
  })
);

// Manager (owner) or Admin: update package & embedded menu items
packagesRouter.patch(
  "/:id",
  requireAuth,
  requireRole("manager", "admin"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid package ID.");

    const existing = await collections.packages().findOne({ _id: new ObjectId(id) });
    if (!existing) throw new AppError(404, "Package not found.");

    const user = req.authUser!;
    if (user.role === "manager" && existing.managerId !== user.id) {
      throw new AppError(403, "You can only edit your own catering packages.");
    }

    const body = updatePackageSchema.parse(req.body);
    const update: Record<string, unknown> = { updatedAt: new Date() };

    if (body.categorySlug) {
      const cat = await collections
        .categories()
        .findOne({ slug: body.categorySlug });
      if (!cat) throw new AppError(400, "Invalid category.");
      update.categorySlug = cat.slug;
      update.categoryName = cat.name;
    }

    if (body.name !== undefined) update.name = body.name;
    if (body.description !== undefined) update.description = body.description;
    if (body.image !== undefined) update.image = body.image;
    if (body.gallery !== undefined) update.gallery = body.gallery;
    if (body.pricePerPerson !== undefined) update.pricePerPerson = body.pricePerPerson;
    if (body.minGuests !== undefined) update.minGuests = body.minGuests;
    if (body.location !== undefined) update.location = body.location;
    if (body.additionalInfo !== undefined) update.additionalInfo = body.additionalInfo;
    if (body.isAvailable !== undefined) update.isAvailable = body.isAvailable;
    if (body.isFeatured !== undefined) update.isFeatured = body.isFeatured;
    if (body.menuItems !== undefined) {
      update.menuItems = body.menuItems.map((item) => ({
        id: item.id || crypto.randomUUID(),
        name: item.name,
        description: item.description,
        foodCategory: item.foodCategory,
        ...(item.image ? { image: item.image } : {})
      }));
    }

    const updated = await collections.packages().findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: update },
      { returnDocument: "after" }
    );

    res.json({ data: formatPackage(updated!) });
  })
);

// Manager (owner) or Admin: Safe deletion (soft-archive if bookings reference this package)
packagesRouter.delete(
  "/:id",
  requireAuth,
  requireRole("manager", "admin"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid package ID.");

    const existing = await collections.packages().findOne({ _id: new ObjectId(id) });
    if (!existing) throw new AppError(404, "Package not found.");

    const user = req.authUser!;
    if (user.role === "manager" && existing.managerId !== user.id) {
      throw new AppError(403, "You can only delete your own catering packages.");
    }

    const bookingCount = await collections
      .bookings()
      .countDocuments({ packageId: id });

    if (bookingCount > 0) {
      await collections.packages().updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            isArchived: true,
            isAvailable: false,
            updatedAt: new Date()
          }
        }
      );
      res.json({
        archived: true,
        message: `Package archived to preserve ${bookingCount} historical booking record(s).`
      });
      return;
    }

    await collections.packages().deleteOne({ _id: new ObjectId(id) });
    res.json({
      archived: false,
      message: "Package permanently deleted."
    });
  })
);
