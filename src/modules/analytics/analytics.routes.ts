import { Router, Request, Response } from "express";
import { getCollections } from "../../config/db.js";
import { verifyToken, verifySeller, verifyAdmin } from "../../middleware/auth.middleware.js";

const router = Router();

// Buyer Dashboard Analytics (MongoDB Aggregation)
router.get("/buyer", verifyToken, async (req: Request, res: Response) => {
  try {
    const { orders, reviews } = getCollections();
    const buyerId = req.user!.id;

    const [orderStats, totalReviews, recentPurchases] = await Promise.all([
      orders
        .aggregate([
          { $match: { buyerId, paymentStatus: "Paid" } },
          {
            $group: {
              _id: null,
              totalPurchases: { $sum: 1 },
              totalSpent: { $sum: "$totalAmount" },
              downloadableCount: { $sum: { $size: "$items" } },
            },
          },
        ])
        .toArray(),
      reviews.countDocuments({ buyerId, isRemoved: { $ne: true } }),
      orders
        .find({ buyerId, paymentStatus: "Paid" })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray(),
    ]);

    const stats = orderStats[0] || {
      totalPurchases: 0,
      totalSpent: 0,
      downloadableCount: 0,
    };

    const recentDownloads = recentPurchases
      .filter((o) => o.lastDownloadedAt)
      .slice(0, 5)
      .flatMap((o) =>
        (o.items || []).map((item: Record<string, unknown>) => ({
          productId: item.productId,
          name: item.name,
          fileType: item.fileType,
          downloadedAt: o.lastDownloadedAt,
        }))
      );

    return res.json({
      success: true,
      data: {
        totalPurchases: stats.totalPurchases,
        totalSpent: Math.round((stats.totalSpent || 0) * 100) / 100,
        downloadableProducts: stats.downloadableCount,
        totalReviews,
        recentPurchases,
        recentDownloads,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller Dashboard Analytics (MongoDB Aggregation)
router.get("/seller", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const { products, orders } = getCollections();
    const sellerId = req.user!.id;

    const [productStats, bestSelling, monthlyStats] = await Promise.all([
      products
        .aggregate([
          { $match: { sellerId } },
          {
            $group: {
              _id: "$status",
              count: { $sum: 1 },
              avgRating: { $avg: "$averageRating" },
            },
          },
        ])
        .toArray(),
      products
        .find({ sellerId, status: "Approved" }, { projection: { storageKey: 0 } })
        .sort({ totalSales: -1 })
        .limit(5)
        .toArray(),
      orders
        .aggregate([
          { $match: { paymentStatus: "Paid", "items.sellerId": sellerId } },
          { $unwind: "$items" },
          { $match: { "items.sellerId": sellerId } },
          {
            $group: {
              _id: {
                year: { $year: "$createdAt" },
                month: { $month: "$createdAt" },
              },
              grossSales: { $sum: "$items.price" },
              salesCount: { $sum: 1 },
            },
          },
          { $sort: { "_id.year": 1, "_id.month": 1 } },
          { $limit: 12 },
        ])
        .toArray(),
    ]);

    const statusCounts: Record<string, number> = {
      Approved: 0,
      Pending: 0,
      Rejected: 0,
      Archived: 0,
    };
    let totalProducts = 0;
    let ratingSum = 0;
    let ratedGroups = 0;

    for (const row of productStats) {
      statusCounts[String(row._id)] = row.count;
      totalProducts += row.count;
      if (row.avgRating > 0) {
        ratingSum += row.avgRating;
        ratedGroups += 1;
      }
    }

    const totalGross = monthlyStats.reduce((acc, m) => acc + m.grossSales, 0);
    const totalSalesCount = monthlyStats.reduce((acc, m) => acc + m.salesCount, 0);
    const estimatedEarnings = Math.round(totalGross * 0.9 * 100) / 100;
    const averageRating = ratedGroups ? Math.round((ratingSum / ratedGroups) * 10) / 10 : 0;

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthlyChart = monthlyStats.map((m) => ({
      month: `${monthNames[(m._id.month - 1) % 12]} ${m._id.year}`,
      grossSales: Math.round(m.grossSales * 100) / 100,
      netEarnings: Math.round(m.grossSales * 0.9 * 100) / 100,
      orders: m.salesCount,
    }));

    return res.json({
      success: true,
      data: {
        totalProducts,
        approvedProducts: statusCounts.Approved,
        pendingProducts: statusCounts.Pending,
        rejectedProducts: statusCounts.Rejected,
        totalSales: totalSalesCount,
        estimatedEarnings,
        averageRating,
        bestSellingProducts: bestSelling,
        monthlyChart,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Admin Dashboard Analytics (MongoDB Aggregation)
router.get("/admin", verifyToken, verifyAdmin, async (_req: Request, res: Response) => {
  try {
    const { users, products, orders } = getCollections();

    const [
      userRoles,
      productStatuses,
      orderSummary,
      monthlyRevenue,
      categoryDistribution,
      userRegistrations,
    ] = await Promise.all([
      users.aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }]).toArray(),
      products.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
      orders
        .aggregate([
          {
            $group: {
              _id: "$paymentStatus",
              count: { $sum: 1 },
              revenue: { $sum: "$totalAmount" },
            },
          },
        ])
        .toArray(),
      orders
        .aggregate([
          { $match: { paymentStatus: "Paid" } },
          {
            $group: {
              _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } },
              revenue: { $sum: "$totalAmount" },
              orders: { $sum: 1 },
            },
          },
          { $sort: { "_id.year": 1, "_id.month": 1 } },
          { $limit: 12 },
        ])
        .toArray(),
      products
        .aggregate([
          { $group: { _id: "$categoryName", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ])
        .toArray(),
      users
        .aggregate([
          {
            $group: {
              _id: {
                year: { $year: { $ifNull: ["$createdAt", new Date()] } },
                month: { $month: { $ifNull: ["$createdAt", new Date()] } },
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { "_id.year": 1, "_id.month": 1 } },
          { $limit: 12 },
        ])
        .toArray(),
    ]);

    const roleMap = new Map(userRoles.map((r) => [r._id, r.count]));
    const totalUsers = userRoles.reduce((a, b) => a + b.count, 0);

    const prodMap = new Map(productStatuses.map((p) => [p._id, p.count]));
    const totalProducts = productStatuses.reduce((a, b) => a + b.count, 0);

    const paidOrders = orderSummary.find((o) => o._id === "Paid");
    const totalOrders = orderSummary.reduce((a, b) => a + b.count, 0);

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    return res.json({
      success: true,
      data: {
        totalUsers,
        totalSellers: roleMap.get("Seller") || 0,
        totalBuyers: roleMap.get("Buyer") || 0,
        totalProducts,
        pendingApprovals: prodMap.get("Pending") || 0,
        totalOrders,
        verifiedGrossRevenue: Math.round((paidOrders?.revenue || 0) * 100) / 100,
        monthlyRevenueChart: monthlyRevenue.map((m) => ({
          month: `${monthNames[(m._id.month - 1) % 12]} ${m._id.year}`,
          revenue: Math.round(m.revenue * 100) / 100,
          orders: m.orders,
        })),
        categoryDistribution: categoryDistribution.map((c) => ({
          name: c._id || "Uncategorized",
          value: c.count,
        })),
        userRegistrations: userRegistrations.map((u) => ({
          month: `${monthNames[(u._id.month - 1) % 12]} ${u._id.year}`,
          users: u.count,
        })),
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
