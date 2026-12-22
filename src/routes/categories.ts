import { Router } from "express";
import { ObjectId } from "mongodb";
import { collections } from "../config/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { asyncHandler, AppError } from "../middleware/error.js";
import {
  createCategorySchema,
  slugify,
  updateCategorySchema
} from "../lib/validation.js";

export const categoriesRouter = Router();

// Public: categories with live active package counts via MongoDB aggregation
categoriesRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const pipeline = [
      { $match: { isActive: true } },
      {
        $lookup: {
          from: "packages",
          let: { slug: "$slug" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$categorySlug", "$$slug"] },
                    { $eq: ["$isAvailable", true] },
                    { $eq: ["$isArchived", false] }
                  ]
                }
              }
            },
            { $count: "count" }
          ],
          as: "pkgStats"
        }
      },
      {
        $addFields: {
          id: { $toString: "$_id" },
          packageCount: {
            $ifNull: [{ $arrayElemAt: ["$pkgStats.count", 0] }, 0]
          }
        }
      },
      { $project: { pkgStats: 0 } },
      { $sort: { name: 1 } }
    ];

    const data = await collections.categories().aggregate(pipeline).toArray();
    res.json({ data });
  })
);

// Admin: list all categories including inactive
categoriesRouter.get(
  "/all",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (_req, res) => {
    const data = await collections
      .categories()
      .aggregate([
        {
          $lookup: {
            from: "packages",
            localField: "slug",
            foreignField: "categorySlug",
            as: "pkgs"
          }
        },
        {
          $addFields: {
            id: { $toString: "$_id" },
            packageCount: {
              $size: {
                $filter: {
                  input: "$pkgs",
                  as: "p",
                  cond: { $ne: ["$$p.isArchived", true] }
                }
              }
            }
          }
        },
        { $project: { pkgs: 0 } },
        { $sort: { createdAt: -1 } }
      ])
      .toArray();
    res.json({ data });
  })
);

// Admin: create category
categoriesRouter.post(
  "/",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const body = createCategorySchema.parse(req.body);
    const slug = slugify(body.name);
    if (!slug) throw new AppError(400, "Invalid category name.");

    const existing = await collections.categories().findOne({ slug });
    if (existing) {
      throw new AppError(409, "A category with this name already exists.");
    }

    const now = new Date();
    const doc = {
      name: body.name,
      slug,
      description: body.description,
      image: body.image,
      isActive: body.isActive ?? true,
      createdAt: now,
      updatedAt: now
    };
    const result = await collections.categories().insertOne(doc);
    res.status(201).json({
      data: { ...doc, _id: result.insertedId, id: String(result.insertedId), packageCount: 0 }
    });
  })
);

// Admin: update category
categoriesRouter.patch(
  "/:id",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid category ID.");
    const body = updateCategorySchema.parse(req.body);

    const update: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) {
      update.name = body.name;
      update.slug = slugify(body.name);
    }
    if (body.description !== undefined) update.description = body.description;
    if (body.image !== undefined) update.image = body.image;
    if (body.isActive !== undefined) update.isActive = body.isActive;

    const updated = await collections.categories().findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: update },
      { returnDocument: "after" }
    );
    if (!updated) throw new AppError(404, "Category not found.");

    if (body.name) {
      await collections.packages().updateMany(
        { categorySlug: updated.slug },
        { $set: { categoryName: updated.name } }
      );
    }

    res.json({ data: { ...updated, id: String(updated._id) } });
  })
);

// Admin: delete category
categoriesRouter.delete(
  "/:id",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) throw new AppError(400, "Invalid category ID.");

    const cat = await collections.categories().findOne({ _id: new ObjectId(id) });
    if (!cat) throw new AppError(404, "Category not found.");

    const inUse = await collections
      .packages()
      .countDocuments({ categorySlug: cat.slug, isArchived: false });
    if (inUse > 0) {
      throw new AppError(
        409,
        `Cannot delete category while ${inUse} active package(s) use it. Reassign or archive them first.`
      );
    }

    await collections.categories().deleteOne({ _id: new ObjectId(id) });
    res.json({ message: "Category deleted successfully." });
  })
);
