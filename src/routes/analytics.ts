import { Router } from "express";
import { collections } from "../config/db.js";
import {
  requireAuth,
  requireRole,
  type AuthenticatedRequest
} from "../middleware/auth.js";
import { asyncHandler } from "../middleware/error.js";

export const analyticsRouter = Router();

function buildLastSixMonths(): Array<{ key: string; label: string }> {
  const result: Array<{ key: string; label: string }> = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const label = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
    result.push({ key, label });
  }
  return result;
}

// Customer overview analytics via MongoDB aggregation pipeline
analyticsRouter.get(
  "/customer",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const customerId = req.authUser!.id;

    const [facet] = await collections
      .bookings()
      .aggregate([
        { $match: { customerId } },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  totalBookings: { $sum: 1 },
                  pendingRequests: {
                    $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] }
                  },
                  confirmedBookings: {
                    $sum: {
                      $cond: [
                        { $in: ["$status", ["confirmed", "preparation", "in_progress"]] },
                        1,
                        0
                      ]
                    }
                  },
                  completedEvents: {
                    $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] }
                  },
                  awaitingPayment: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $eq: ["$status", "completed"] },
                            { $ne: ["$paymentStatus", "paid"] }
                          ]
                        },
                        1,
                        0
                      ]
                    }
                  },
                  totalAmountPaid: {
                    $sum: {
                      $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0]
                    }
                  }
                }
              }
            ],
            monthlyVolume: [
              {
                $group: {
                  _id: {
                    $dateToString: { format: "%Y-%m", date: "$createdAt" }
                  },
                  bookings: { $sum: 1 },
                  spend: {
                    $sum: {
                      $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0]
                    }
                  }
                }
              },
              { $sort: { _id: 1 } }
            ],
            recentBookings: [
              { $sort: { createdAt: -1 } },
              { $limit: 5 },
              { $addFields: { id: { $toString: "$_id" } } }
            ]
          }
        }
      ])
      .toArray();

    const totals = facet?.totals?.[0] || {
      totalBookings: 0,
      pendingRequests: 0,
      confirmedBookings: 0,
      completedEvents: 0,
      awaitingPayment: 0,
      totalAmountPaid: 0
    };

    const months = buildLastSixMonths();
    const monthMap = new Map(
      (facet?.monthlyVolume || []).map((m: { _id: string; bookings: number; spend: number }) => [
        m._id,
        m
      ])
    );

    res.json({
      stats: totals,
      monthlyVolume: months.map(({ key, label }) => {
        const hit = monthMap.get(key) as
          | { bookings: number; spend: number }
          | undefined;
        return { month: label, bookings: hit?.bookings || 0, revenue: hit?.spend || 0 };
      }),
      recentBookings: facet?.recentBookings || []
    });
  })
);

// Manager overview analytics (Challenge 3 — MongoDB aggregation pipelines)
analyticsRouter.get(
  "/manager",
  requireAuth,
  requireRole("manager"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const managerId = req.authUser!.id;

    const [totalPackages, bookingFacet, txSummary] = await Promise.all([
      collections.packages().countDocuments({ managerId, isArchived: false }),
      collections
        .bookings()
        .aggregate([
          { $match: { managerId } },
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalBookingRequests: { $sum: 1 },
                    pendingCount: {
                      $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] }
                    },
                    confirmedBookings: {
                      $sum: {
                        $cond: [
                          { $in: ["$status", ["confirmed", "preparation", "in_progress"]] },
                          1,
                          0
                        ]
                      }
                    },
                    completedEvents: {
                      $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] }
                    },
                    awaitingPaymentCount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] }
                            ]
                          },
                          1,
                          0
                        ]
                      }
                    },
                    awaitingPaymentAmount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] }
                            ]
                          },
                          "$totalAmount",
                          0
                        ]
                      }
                    }
                  }
                }
              ],
              statusDistribution: [
                { $group: { _id: "$status", count: { $sum: 1 } } },
                { $sort: { count: -1 } }
              ],
              monthlyVolume: [
                {
                  $group: {
                    _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
                    bookings: { $sum: 1 },
                    revenue: {
                      $sum: {
                        $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0]
                      }
                    }
                  }
                },
                { $sort: { _id: 1 } }
              ],
              popularPackages: [
                {
                  $group: {
                    _id: "$packageId",
                    name: { $first: "$packageSnapshot.name" },
                    bookings: { $sum: 1 },
                    totalGuests: { $sum: "$guestCount" }
                  }
                },
                { $sort: { bookings: -1 } },
                { $limit: 5 }
              ],
              recentBookings: [
                { $sort: { createdAt: -1 } },
                { $limit: 6 },
                { $addFields: { id: { $toString: "$_id" } } }
              ]
            }
          }
        ])
        .toArray(),
      collections
        .transactions()
        .aggregate([
          { $match: { managerId, status: "paid" } },
          {
            $group: {
              _id: null,
              totalRevenueReceived: { $sum: "$amount" },
              successfulTransactions: { $sum: 1 }
            }
          }
        ])
        .toArray()
    ]);

    const totals = bookingFacet[0]?.totals?.[0] || {
      totalBookingRequests: 0,
      pendingCount: 0,
      confirmedBookings: 0,
      completedEvents: 0,
      awaitingPaymentCount: 0,
      awaitingPaymentAmount: 0
    };
    const revenue = txSummary[0] || {
      totalRevenueReceived: 0,
      successfulTransactions: 0
    };

    const months = buildLastSixMonths();
    const monthMap = new Map(
      (bookingFacet[0]?.monthlyVolume || []).map(
        (m: { _id: string; bookings: number; revenue: number }) => [m._id, m]
      )
    );

    res.json({
      stats: {
        totalPackages,
        ...totals,
        totalRevenueReceived: revenue.totalRevenueReceived,
        successfulTransactions: revenue.successfulTransactions
      },
      monthlyVolume: months.map(({ key, label }) => {
        const hit = monthMap.get(key) as
          | { bookings: number; revenue: number }
          | undefined;
        return { month: label, bookings: hit?.bookings || 0, revenue: hit?.revenue || 0 };
      }),
      statusDistribution: bookingFacet[0]?.statusDistribution || [],
      popularPackages: bookingFacet[0]?.popularPackages || [],
      recentBookings: bookingFacet[0]?.recentBookings || []
    });
  })
);

// Admin platform-wide analytics (Challenge 3 — MongoDB aggregation pipelines)
analyticsRouter.get(
  "/admin",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (_req, res) => {
    const [
      userCounts,
      totalPackages,
      bookingFacet,
      txAgg
    ] = await Promise.all([
      collections
        .users()
        .aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }])
        .toArray(),
      collections.packages().countDocuments({ isArchived: false }),
      collections
        .bookings()
        .aggregate([
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalBookings: { $sum: 1 },
                    totalCompletedEvents: {
                      $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] }
                    },
                    awaitingPaymentCount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] }
                            ]
                          },
                          1,
                          0
                        ]
                      }
                    },
                    awaitingPaymentAmount: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $eq: ["$status", "completed"] },
                              { $ne: ["$paymentStatus", "paid"] }
                            ]
                          },
                          "$totalAmount",
                          0
                        ]
                      }
                    }
                  }
                }
              ],
              statusDistribution: [
                { $group: { _id: "$status", count: { $sum: 1 } } },
                { $sort: { count: -1 } }
              ],
              bookingsPerManager: [
                {
                  $group: {
                    _id: "$managerId",
                    businessName: { $first: "$packageSnapshot.businessName" },
                    totalBookings: { $sum: 1 },
                    completedEvents: {
                      $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] }
                    },
                    paidRevenue: {
                      $sum: {
                        $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0]
                      }
                    }
                  }
                },
                { $sort: { totalBookings: -1 } },
                { $limit: 10 }
              ],
              popularPackages: [
                {
                  $group: {
                    _id: "$packageId",
                    name: { $first: "$packageSnapshot.name" },
                    categoryName: { $first: "$packageSnapshot.categoryName" },
                    bookings: { $sum: 1 },
                    totalGuests: { $sum: "$guestCount" }
                  }
                },
                { $sort: { bookings: -1 } },
                { $limit: 6 }
              ],
              monthlyVolume: [
                {
                  $group: {
                    _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
                    bookings: { $sum: 1 },
                    revenue: {
                      $sum: {
                        $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0]
                      }
                    }
                  }
                },
                { $sort: { _id: 1 } }
              ],
              recentBookings: [
                { $sort: { createdAt: -1 } },
                { $limit: 6 },
                { $addFields: { id: { $toString: "$_id" } } }
              ]
            }
          }
        ])
        .toArray(),
      collections
        .transactions()
        .aggregate([
          { $match: { status: "paid" } },
          {
            $group: {
              _id: null,
              totalRevenueReceived: { $sum: "$amount" },
              successfulTransactions: { $sum: 1 }
            }
          }
        ])
        .toArray()
    ]);

    const roleCount = (role: string) =>
      userCounts.find((r) => r._id === role)?.count || 0;
    const totals = bookingFacet[0]?.totals?.[0] || {
      totalBookings: 0,
      totalCompletedEvents: 0,
      awaitingPaymentCount: 0,
      awaitingPaymentAmount: 0
    };
    const revenue = txAgg[0] || {
      totalRevenueReceived: 0,
      successfulTransactions: 0
    };

    const months = buildLastSixMonths();
    const monthMap = new Map(
      (bookingFacet[0]?.monthlyVolume || []).map(
        (m: { _id: string; bookings: number; revenue: number }) => [m._id, m]
      )
    );

    res.json({
      stats: {
        totalCustomers: roleCount("customer"),
        totalManagers: roleCount("manager"),
        totalPackages,
        totalBookings: totals.totalBookings,
        totalCompletedEvents: totals.totalCompletedEvents,
        awaitingPaymentCount: totals.awaitingPaymentCount,
        awaitingPaymentAmount: totals.awaitingPaymentAmount,
        totalRevenueReceived: revenue.totalRevenueReceived,
        successfulTransactions: revenue.successfulTransactions
      },
      monthlyVolume: months.map(({ key, label }) => {
        const hit = monthMap.get(key) as
          | { bookings: number; revenue: number }
          | undefined;
        return { month: label, bookings: hit?.bookings || 0, revenue: hit?.revenue || 0 };
      }),
      statusDistribution: bookingFacet[0]?.statusDistribution || [],
      bookingsPerManager: bookingFacet[0]?.bookingsPerManager || [],
      popularPackages: bookingFacet[0]?.popularPackages || [],
      recentBookings: bookingFacet[0]?.recentBookings || []
    });
  })
);
