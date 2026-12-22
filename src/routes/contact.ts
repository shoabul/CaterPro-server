import { Router } from "express";
import { collections } from "../config/db.js";
import { asyncHandler } from "../middleware/error.js";
import { contactMessageSchema } from "../lib/validation.js";

export const contactRouter = Router();

contactRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = contactMessageSchema.parse(req.body);
    const now = new Date();
    const result = await collections.contactMessages().insertOne({
      ...body,
      createdAt: now
    });
    res.status(201).json({
      id: String(result.insertedId),
      message: "Thank you for reaching out! Our team will respond shortly."
    });
  })
);
