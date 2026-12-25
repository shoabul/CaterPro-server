import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import { collections } from "../config/db.js";
import { env } from "../config/env.js";
import {
  requireAuth,
  requireRole,
  type AuthenticatedRequest
} from "../middleware/auth.js";
import { asyncHandler, AppError } from "../middleware/error.js";
import { initiatePaymentSchema } from "../lib/validation.js";
import type { TransactionDoc } from "../types/domain.js";

export const paymentsRouter = Router();

function sslBaseUrl(): string {
  return env.SSLCOMMERZ_IS_LIVE
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
}

function generateTransactionId(): string {
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  const stamp = Date.now().toString().slice(-6);
  return `TXN-CP-${stamp}${rand}`;
}

async function validateWithSSLCommerz(valId: string): Promise<{
  valid: boolean;
  transientError?: boolean;
  data: Record<string, unknown>;
}> {
  const url = new URL(`${sslBaseUrl()}/validator/api/validationserverAPI.php`);
  url.searchParams.set("val_id", valId);
  url.searchParams.set("store_id", env.SSLCOMMERZ_STORE_ID);
  url.searchParams.set("store_passwd", env.SSLCOMMERZ_STORE_PASSWD);
  url.searchParams.set("format", "json");

  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const resp = await fetch(url.toString(), {
        method: "GET",
        signal: controller.signal
      }).finally(() => clearTimeout(timer));

      if (!resp.ok) {
        lastError = `HTTP ${resp.status}`;
        if (resp.status >= 500 && attempt < 2) continue;
        return { valid: false, transientError: resp.status >= 500, data: { error: lastError } };
      }

      const rawText = await resp.text();
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        lastError = "Non-JSON response from SSLCommerz validator";
        if (attempt < 2) continue;
        return {
          valid: false,
          transientError: true,
          data: { error: lastError, preview: rawText.slice(0, 200) }
        };
      }

      const status = String(data.status || "").toUpperCase();
      return {
        valid: status === "VALID" || status === "VALIDATED",
        data
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < 2) continue;
    }
  }

  return {
    valid: false,
    transientError: true,
    data: { error: String(lastError || "Validation request failed") }
  };
}

async function finalizeSuccessfulPayment(
  tranId: string,
  valId: string,
  gatewayData: Record<string, unknown>
): Promise<{ bookingId: string; status: "paid" | "failed" | "already_paid" }> {
  const tx = await collections.transactions().findOne({ transactionId: tranId });
  if (!tx) throw new AppError(404, "Transaction not found.");

  if (tx.status === "paid") {
    await collections.bookings().updateOne(
      { _id: new ObjectId(tx.bookingId), paymentStatus: { $ne: "paid" } },
      { $set: { paymentStatus: "paid", lastTransactionId: tx.transactionId, updatedAt: new Date() } }
    );
    return { bookingId: tx.bookingId, status: "already_paid" };
  }

  // Verify amount matches authoritative DB transaction amount
  const paidAmount = Number(gatewayData.amount ?? gatewayData.currency_amount ?? 0);
  if (Math.abs(paidAmount - tx.amount) > 0.5) {
    await collections.transactions().updateOne(
      { _id: tx._id, status: { $ne: "paid" } },
      {
        $set: {
          status: "failed",
          gatewayResponse: { ...gatewayData, reason: "Amount mismatch" },
          updatedAt: new Date()
        }
      }
    );
    return { bookingId: tx.bookingId, status: "failed" };
  }

  // Atomic guard: ensure booking has no other paid transaction
  const existingPaid = await collections
    .transactions()
    .findOne({ bookingId: tx.bookingId, status: "paid" });
  if (existingPaid) {
    await collections.bookings().updateOne(
      { _id: new ObjectId(tx.bookingId), paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: "paid",
          lastTransactionId: existingPaid.transactionId,
          updatedAt: new Date()
        }
      }
    );
    return { bookingId: tx.bookingId, status: "already_paid" };
  }

  const now = new Date();
  try {
    await collections.transactions().updateOne(
      { _id: tx._id, status: { $ne: "paid" } },
      {
        $set: {
          status: "paid",
          valId,
          bankTranId: String(gatewayData.bank_tran_id || ""),
          cardType: String(gatewayData.card_type || ""),
          paymentMethod: String(
            gatewayData.card_issuer || gatewayData.card_type || "SSLCommerz"
          ),
          gatewayResponse: gatewayData,
          verifiedAt: now,
          updatedAt: now
        }
      }
    );
  } catch (err) {
    // Handle concurrent IPN + browser callback hitting the unique partial index
    const maybeMongo = err as { code?: number };
    if (maybeMongo?.code === 11000) {
      return { bookingId: tx.bookingId, status: "already_paid" };
    }
    throw err;
  }

  await collections.bookings().updateOne(
    { _id: new ObjectId(tx.bookingId) },
    {
      $set: {
        paymentStatus: "paid",
        lastTransactionId: tx.transactionId,
        updatedAt: now
      }
    }
  );

  return { bookingId: tx.bookingId, status: "paid" };
}

// Customer: initiate SSLCommerz full payment ONLY after booking is COMPLETED
paymentsRouter.post(
  "/initiate",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { bookingId } = initiatePaymentSchema.parse(req.body);

    if (!ObjectId.isValid(bookingId)) {
      throw new AppError(400, "Invalid booking ID.");
    }

    const booking = await collections
      .bookings()
      .findOne({ _id: new ObjectId(bookingId) });
    if (!booking) throw new AppError(404, "Booking not found.");

    if (booking.customerId !== user.id) {
      throw new AppError(403, "You can only pay for your own bookings.");
    }

    // Pay After Service Completion rule
    if (booking.status !== "completed") {
      throw new AppError(
        400,
        "Payment is only available after the catering manager marks your event as Completed."
      );
    }

    // Duplicate payment guard
    if (booking.paymentStatus === "paid") {
      throw new AppError(409, "This booking has already been paid in full.");
    }

    const existingPaid = await collections
      .transactions()
      .findOne({ bookingId, status: "paid" });
    if (existingPaid) {
      throw new AppError(409, "A verified successful payment already exists for this booking.");
    }

    if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWD) {
      throw new AppError(
        503,
        "SSLCommerz payment gateway credentials are not configured on the server yet. Set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWD in CaterPro-server/.env."
      );
    }

    const transactionId = generateTransactionId();
    const now = new Date();

    const txDoc: TransactionDoc = {
      transactionId,
      bookingId,
      bookingCode: booking.bookingCode,
      packageName: booking.packageSnapshot.name,
      customerId: user.id,
      customerName: user.name,
      customerEmail: user.email,
      managerId: booking.managerId,
      businessName: booking.packageSnapshot.businessName,
      amount: booking.totalAmount, // Authoritative DB amount ONLY
      currency: "BDT",
      paymentMethod: "SSLCommerz",
      gateway: "sslcommerz",
      status: "pending",
      createdAt: now,
      updatedAt: now
    };

    await collections.transactions().insertOne(txDoc);

    const serverBase = env.SERVER_URL.replace(/\/$/, "");
    const formData = new URLSearchParams({
      store_id: env.SSLCOMMERZ_STORE_ID,
      store_passwd: env.SSLCOMMERZ_STORE_PASSWD,
      total_amount: booking.totalAmount.toFixed(2),
      currency: "BDT",
      tran_id: transactionId,
      success_url: `${serverBase}/api/payments/sslcommerz/success`,
      fail_url: `${serverBase}/api/payments/sslcommerz/fail`,
      cancel_url: `${serverBase}/api/payments/sslcommerz/cancel`,
      ipn_url: `${serverBase}/api/payments/sslcommerz/ipn`,
      shipping_method: "NO",
      product_name: `${booking.packageSnapshot.name} (${booking.guestCount} guests)`,
      product_category: "Catering Service",
      product_profile: "non-physical-goods",
      cus_name: user.name,
      cus_email: user.email,
      cus_add1: booking.eventLocation,
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: user.phone || "01700000000"
    });

    const gatewayResp = await fetch(`${sslBaseUrl()}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formData.toString()
    });

    const gatewayJson = (await gatewayResp.json()) as {
      status?: string;
      GatewayPageURL?: string;
      failedreason?: string;
    };

    if (gatewayJson.status !== "SUCCESS" || !gatewayJson.GatewayPageURL) {
      await collections.transactions().updateOne(
        { transactionId },
        {
          $set: {
            status: "failed",
            gatewayResponse: gatewayJson as Record<string, unknown>,
            updatedAt: new Date()
          }
        }
      );
      throw new AppError(
        502,
        gatewayJson.failedreason || "Could not initialize SSLCommerz payment session."
      );
    }

    await collections.bookings().updateOne(
      { _id: new ObjectId(bookingId) },
      {
        $set: {
          paymentStatus: "pending",
          lastTransactionId: transactionId,
          updatedAt: new Date()
        }
      }
    );

    res.json({
      gatewayUrl: gatewayJson.GatewayPageURL,
      transactionId,
      amount: booking.totalAmount
    });
  })
);

function getClientBaseUrl(): string {
  return env.CLIENT_URL.split(",")[0].trim().replace(/\/$/, "");
}

// SSLCommerz browser callback: success (validates with SSLCommerz validation API!)
paymentsRouter.post(
  "/sslcommerz/success",
  asyncHandler(async (req: Request, res: Response) => {
    const clientBase = getClientBaseUrl();
    const tranId = String(req.body?.tran_id || req.query?.tran_id || "");
    const valId = String(req.body?.val_id || req.query?.val_id || "");

    if (!tranId) {
      res.redirect(303, `${clientBase}/dashboard/customer/bookings?payment=failed`);
      return;
    }

    try {
      const tx = await collections.transactions().findOne({ transactionId: tranId });
      if (!tx) {
        res.redirect(303, `${clientBase}/dashboard/customer/bookings?payment=failed`);
        return;
      }

      // If IPN already verified and finalized this transaction, redirect immediately
      if (tx.status === "paid") {
        if (ObjectId.isValid(tx.bookingId)) {
          await collections.bookings().updateOne(
            { _id: new ObjectId(tx.bookingId), paymentStatus: { $ne: "paid" } },
            {
              $set: {
                paymentStatus: "paid",
                lastTransactionId: tx.transactionId,
                updatedAt: new Date()
              }
            }
          );
        }
        res.redirect(
          303,
          `${clientBase}/dashboard/customer/bookings/${tx.bookingId}?payment=success&txn=${encodeURIComponent(tranId)}`
        );
        return;
      }

      if (!valId) {
        res.redirect(
          303,
          `${clientBase}/dashboard/customer/bookings/${tx.bookingId}?payment=failed`
        );
        return;
      }

      const validation = await validateWithSSLCommerz(valId);
      if (!validation.valid) {
        // Re-check in case concurrent IPN just finalized the payment
        const latestTx = await collections
          .transactions()
          .findOne({ transactionId: tranId });
        if (latestTx?.status === "paid") {
          res.redirect(
            303,
            `${clientBase}/dashboard/customer/bookings/${latestTx.bookingId}?payment=success&txn=${encodeURIComponent(tranId)}`
          );
          return;
        }

        if (validation.transientError) {
          console.error("[SSLCommerz] Transient validation error on /success:", validation.data);
          res.redirect(
            303,
            `${clientBase}/dashboard/customer/bookings/${tx.bookingId}?payment=pending&txn=${encodeURIComponent(tranId)}`
          );
          return;
        }

        await collections.transactions().updateOne(
          { transactionId: tranId, status: { $ne: "paid" } },
          {
            $set: {
              status: "failed",
              gatewayResponse: validation.data,
              updatedAt: new Date()
            }
          }
        );
        await collections.bookings().updateOne(
          { _id: new ObjectId(tx.bookingId), paymentStatus: { $ne: "paid" } },
          { $set: { paymentStatus: "awaiting_payment", updatedAt: new Date() } }
        );
        res.redirect(
          303,
          `${clientBase}/dashboard/customer/bookings/${tx.bookingId}?payment=failed`
        );
        return;
      }

      const outcome = await finalizeSuccessfulPayment(tranId, valId, validation.data);
      res.redirect(
        303,
        `${clientBase}/dashboard/customer/bookings/${outcome.bookingId}?payment=${outcome.status === "failed" ? "failed" : "success"
        }&txn=${encodeURIComponent(tranId)}`
      );
    } catch (err) {
      console.error("[SSLCommerz] /success callback error:", err);
      res.redirect(303, `${clientBase}/dashboard/customer/bookings?payment=pending`);
    }
  })
);

paymentsRouter.get("/sslcommerz/success", (_req: Request, res: Response) => {
  res.redirect(303, `${getClientBaseUrl()}/dashboard/customer/bookings`);
});

paymentsRouter.post(
  "/sslcommerz/fail",
  asyncHandler(async (req: Request, res: Response) => {
    const clientBase = getClientBaseUrl();
    const tranId = String(req.body?.tran_id || "");
    const tx = tranId
      ? await collections.transactions().findOne({ transactionId: tranId })
      : null;

    if (tx && tx.status !== "paid") {
      await collections.transactions().updateOne(
        { _id: tx._id, status: { $ne: "paid" } },
        { $set: { status: "failed", updatedAt: new Date() } }
      );
      await collections.bookings().updateOne(
        { _id: new ObjectId(tx.bookingId), paymentStatus: { $ne: "paid" } },
        { $set: { paymentStatus: "awaiting_payment", updatedAt: new Date() } }
      );
    }

    const target = tx
      ? `/dashboard/customer/bookings/${tx.bookingId}?payment=failed`
      : `/dashboard/customer/bookings?payment=failed`;
    res.redirect(303, `${clientBase}${target}`);
  })
);

paymentsRouter.post(
  "/sslcommerz/cancel",
  asyncHandler(async (req: Request, res: Response) => {
    const clientBase = getClientBaseUrl();
    const tranId = String(req.body?.tran_id || "");
    const tx = tranId
      ? await collections.transactions().findOne({ transactionId: tranId })
      : null;

    if (tx && tx.status !== "paid") {
      await collections.transactions().updateOne(
        { _id: tx._id, status: { $ne: "paid" } },
        { $set: { status: "failed", updatedAt: new Date() } }
      );
      await collections.bookings().updateOne(
        { _id: new ObjectId(tx.bookingId), paymentStatus: { $ne: "paid" } },
        { $set: { paymentStatus: "awaiting_payment", updatedAt: new Date() } }
      );
    }

    const target = tx
      ? `/dashboard/customer/bookings/${tx.bookingId}?payment=cancelled`
      : `/dashboard/customer/bookings?payment=cancelled`;
    res.redirect(303, `${clientBase}${target}`);
  })
);

// IPN webhook: server-to-server idempotent verification
paymentsRouter.post(
  "/sslcommerz/ipn",
  asyncHandler(async (req: Request, res: Response) => {
    const tranId = String(req.body?.tran_id || "");
    const valId = String(req.body?.val_id || "");
    if (!tranId || !valId) {
      res.status(400).json({ error: "Missing tran_id or val_id" });
      return;
    }
    const validation = await validateWithSSLCommerz(valId);
    if (!validation.valid) {
      res.status(400).json({ error: "Invalid payment validation response" });
      return;
    }
    const outcome = await finalizeSuccessfulPayment(tranId, valId, validation.data);
    res.json({ ok: true, outcome });
  })
);

// Customer: own payment history
paymentsRouter.get(
  "/my",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await collections
      .transactions()
      .find({ customerId: req.authUser!.id })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ data: data.map((t) => ({ ...t, id: String(t._id) })) });
  })
);

// Manager: own payment records, received revenue, and completed bookings awaiting payment
paymentsRouter.get(
  "/manager/mine",
  requireAuth,
  requireRole("manager"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const managerId = req.authUser!.id;
    const [transactions, awaitingPayment, summaryAgg] = await Promise.all([
      collections
        .transactions()
        .find({ managerId })
        .sort({ createdAt: -1 })
        .toArray(),
      collections
        .bookings()
        .find({
          managerId,
          status: "completed",
          paymentStatus: { $in: ["awaiting_payment", "unpaid", "pending", "failed"] }
        })
        .sort({ updatedAt: -1 })
        .toArray(),
      collections
        .transactions()
        .aggregate([
          { $match: { managerId } },
          {
            $group: {
              _id: "$status",
              total: { $sum: "$amount" },
              count: { $sum: 1 }
            }
          }
        ])
        .toArray()
    ]);

    const paidStat = summaryAgg.find((s) => s._id === "paid");
    const pendingStat = summaryAgg.find((s) => s._id === "pending");
    const awaitingTotal = awaitingPayment.reduce((acc, b) => acc + b.totalAmount, 0);

    res.json({
      summary: {
        totalRevenueReceived: paidStat?.total || 0,
        successfulTransactions: paidStat?.count || 0,
        pendingAmount: (pendingStat?.total || 0) + awaitingTotal,
        awaitingPaymentCount: awaitingPayment.length
      },
      transactions: transactions.map((t) => ({ ...t, id: String(t._id) })),
      awaitingPayment: awaitingPayment.map((b) => ({ ...b, id: String(b._id) }))
    });
  })
);

// Admin: all transactions & platform revenue summary
paymentsRouter.get(
  "/admin/all",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const filter: Record<string, unknown> = {};
    if (status && status !== "all") filter.status = status;

    const [transactions, awaitingPayment, summaryAgg] = await Promise.all([
      collections
        .transactions()
        .find(filter)
        .sort({ createdAt: -1 })
        .toArray(),
      collections
        .bookings()
        .find({
          status: "completed",
          paymentStatus: { $ne: "paid" }
        })
        .sort({ updatedAt: -1 })
        .toArray(),
      collections
        .transactions()
        .aggregate([
          {
            $group: {
              _id: "$status",
              total: { $sum: "$amount" },
              count: { $sum: 1 }
            }
          }
        ])
        .toArray()
    ]);

    const byStatus: Record<string, { total: number; count: number }> = {};
    for (const row of summaryAgg) {
      byStatus[String(row._id)] = { total: row.total, count: row.count };
    }

    res.json({
      summary: {
        totalPlatformRevenue: byStatus.paid?.total || 0,
        paidCount: byStatus.paid?.count || 0,
        pendingCount: byStatus.pending?.count || 0,
        failedCount: byStatus.failed?.count || 0,
        refundedCount: byStatus.refunded?.count || 0,
        awaitingPaymentCount: awaitingPayment.length
      },
      transactions: transactions.map((t) => ({ ...t, id: String(t._id) })),
      awaitingPayment: awaitingPayment.map((b) => ({ ...b, id: String(b._id) }))
    });
  })
);
