import { Router } from "express";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { collections } from "../config/db.js";
import { env } from "../config/env.js";
import { asyncHandler, AppError } from "../middleware/error.js";
import { aiChatSchema } from "../lib/validation.js";

export const aiRouter = Router();

aiRouter.post(
  "/chat",
  asyncHandler(async (req, res) => {
    const { message, history } = aiChatSchema.parse(req.body);

    // ALWAYS ground responses in real active packages & categories from MongoDB
    const [packages, categories] = await Promise.all([
      collections
        .packages()
        .find({ isArchived: false, isAvailable: true })
        .sort({ isFeatured: -1, pricePerPerson: 1 })
        .limit(30)
        .toArray(),
      collections.categories().find({ isActive: true }).sort({ name: 1 }).toArray()
    ]);

    const packageContext = packages.map((pkg) => ({
      id: String(pkg._id),
      name: pkg.name,
      category: pkg.categoryName,
      businessName: pkg.businessName,
      location: pkg.location,
      pricePerPersonBDT: pkg.pricePerPerson,
      minGuests: pkg.minGuests,
      minTotalBDT: pkg.pricePerPerson * pkg.minGuests,
      menuItems: pkg.menuItems.map((m) => `${m.name} (${m.foodCategory})`)
    }));

    const categoryNames = categories.map((c) => c.name);

    if (!env.GEMINI_API_KEY) {
      throw new AppError(
        503,
        "CaterPro Assistant is currently unavailable because GEMINI_API_KEY is not configured on the server."
      );
    }

    const systemPrompt = [
      "You are **CaterPro Assistant**, a friendly, concise culinary hospitality concierge for CaterPro.",
      "STRICT RULES:",
      "1. Only recommend packages that exist in the LIVE_PACKAGES JSON below. NEVER invent package names, prices, menu items, discounts, or availability.",
      "2. All pricing is FIXED per person in BDT (`pricePerPerson * guestCount`). There is NO negotiation, NO custom quotation, NO advance payment, and NO partial payment.",
      "3. Booking workflow: Customer submits request (0 BDT due now) -> Manager accepts (Confirmed) -> Preparation -> In Progress -> Completed -> Customer pays FULL amount online via SSLCommerz ONLY after event completion.",
      "4. When a user gives a guest count and budget in BDT, calculate the exact total cost (`pricePerPersonBDT * guestCount`), verify `guestCount >= minGuests`, and clearly state whether each matching package fits their budget.",
      "5. Keep replies concise, scannable, and helpful (bullet points welcome). Refer to packages by their exact names.",
      "",
      `AVAILABLE_CATEGORIES: ${JSON.stringify(categoryNames)}`,
      `LIVE_PACKAGES: ${JSON.stringify(packageContext)}`
    ].join("\n");

    const genAI = new GoogleGenerativeAI(env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({
      model: env.GEMINI_MODEL || "gemini-2.0-flash",
      systemInstruction: systemPrompt
    });

    let formattedHistory = history.slice(-8).map((entry) => ({
      role: entry.role === "assistant" ? "model" : "user",
      parts: [{ text: entry.content }]
    }));

    while (formattedHistory.length > 0 && formattedHistory[0].role !== "user") {
      formattedHistory.shift();
    }

    try {
      const chat = model.startChat({ history: formattedHistory });
      const result = await chat.sendMessage(message);
      const replyText = result.response.text();

      const referencedPackages = packageContext
        .filter((p) => replyText.toLowerCase().includes(p.name.toLowerCase()))
        .slice(0, 4)
        .map((p) => ({
          id: p.id,
          name: p.name,
          pricePerPerson: p.pricePerPersonBDT,
          minGuests: p.minGuests,
          category: p.category
        }));

      res.json({
        reply: replyText,
        referencedPackages
      });
    } catch (err) {
      console.error("[Gemini AI Error]", err);
      throw new AppError(
        502,
        "CaterPro Assistant could not generate a response right now. Please try again in a moment."
      );
    }
  })
);
