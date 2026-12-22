import { Router } from "express";
import { ObjectId } from "mongodb";
import { collections } from "../config/db.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.js";
import { asyncHandler, AppError } from "../middleware/error.js";
import { updateProfileSchema } from "../lib/validation.js";

export const profileRouter = Router();

profileRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  })
);

profileRouter.patch(
  "/me",
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const parsed = updateProfileSchema.parse(req.body);

    const updateDoc: Record<string, unknown> = { updatedAt: new Date() };
    const allowedCommon: Array<keyof typeof parsed> = [
      "name",
      "image",
      "phone",
      "address"
    ];
    for (const key of allowedCommon) {
      if (parsed[key] !== undefined) {
        updateDoc[key] = parsed[key];
      }
    }

    if (user.role === "manager" || user.role === "admin") {
      const allowedBusiness: Array<keyof typeof parsed> = [
        "businessName",
        "businessDescription",
        "businessPhone",
        "businessAddress",
        "businessImage"
      ];
      for (const key of allowedBusiness) {
        if (parsed[key] !== undefined) {
          updateDoc[key] = parsed[key];
        }
      }
    }

    const filter = ObjectId.isValid(user.id)
      ? { _id: new ObjectId(user.id) }
      : { id: user.id };

    const result = await collections.users().findOneAndUpdate(
      filter,
      { $set: updateDoc },
      { returnDocument: "after" }
    );

    if (!result) {
      throw new AppError(404, "User profile not found.");
    }

    // Keep manager business metadata in sync on active packages
    if (user.role === "manager") {
      const pkgUpdate: Record<string, unknown> = {};
      if (typeof parsed.name === "string" && parsed.name) pkgUpdate.managerName = parsed.name;
      if (typeof parsed.businessName === "string" && parsed.businessName)
        pkgUpdate.businessName = parsed.businessName;
      if (typeof parsed.businessPhone === "string")
        pkgUpdate.businessPhone = parsed.businessPhone;
      if (typeof parsed.businessAddress === "string")
        pkgUpdate.businessAddress = parsed.businessAddress;
      if (typeof parsed.businessImage === "string")
        pkgUpdate.businessImage = parsed.businessImage;
      if (Object.keys(pkgUpdate).length > 0) {
        await collections.packages().updateMany(
          { managerId: user.id },
          { $set: pkgUpdate }
        );
      }
    }

    res.json({
      user: {
        id: String(result._id ?? result.id),
        email: result.email,
        name: result.name,
        image: result.image ?? null,
        role: result.role ?? "customer",
        isActive: result.isActive !== false,
        phone: result.phone ?? "",
        address: result.address ?? "",
        businessName: result.businessName ?? "",
        businessDescription: result.businessDescription ?? "",
        businessPhone: result.businessPhone ?? "",
        businessAddress: result.businessAddress ?? "",
        businessImage: result.businessImage ?? ""
      }
    });
  })
);
