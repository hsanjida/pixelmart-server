import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { verifyToken, verifyAdmin, UserRole } from "../../middleware/auth.middleware.js";

const router = Router();

router.use(verifyToken, verifyAdmin);

// List all users
router.get("/users", async (_req: Request, res: Response) => {
  try {
    const { users } = getCollections();
    const list = await users
      .find({}, { projection: { password: 0 } })
      .sort({ createdAt: -1 })
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Change user role (prevent demoting the only active Admin)
router.patch("/users/:id/role", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { role } = req.body as { role: UserRole };
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid user ID." });
    }
    if (!["Admin", "Seller", "Buyer"].includes(role)) {
      return res.status(400).json({ success: false, message: "Invalid role." });
    }

    const { users } = getCollections();
    const target = await users.findOne({ _id: new ObjectId(id) });
    if (!target) {
      return res.status(404).json({ success: false, message: "User not found." });
    }

    if (target.role === "Admin" && role !== "Admin") {
      const activeAdmins = await users.countDocuments({
        role: "Admin",
        isBlocked: { $ne: true },
      });
      if (activeAdmins <= 1) {
        return res.status(400).json({
          success: false,
          message: "Cannot demote the only active Admin account.",
        });
      }
    }

    await users.updateOne(
      { _id: new ObjectId(id) },
      { $set: { role, updatedAt: new Date() } }
    );
    return res.json({ success: true, message: `User role updated to ${role}.` });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Block or Unblock user (prevent blocking the only active Admin)
router.patch("/users/:id/block", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { isBlocked } = req.body as { isBlocked: boolean };
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid user ID." });
    }

    const { users } = getCollections();
    const target = await users.findOne({ _id: new ObjectId(id) });
    if (!target) {
      return res.status(404).json({ success: false, message: "User not found." });
    }

    if (target.role === "Admin" && isBlocked) {
      const activeAdmins = await users.countDocuments({
        role: "Admin",
        isBlocked: { $ne: true },
      });
      if (activeAdmins <= 1) {
        return res.status(400).json({
          success: false,
          message: "Cannot block the only active Admin account.",
        });
      }
    }

    await users.updateOne(
      { _id: new ObjectId(id) },
      { $set: { isBlocked: Boolean(isBlocked), updatedAt: new Date() } }
    );
    return res.json({
      success: true,
      message: isBlocked ? "User has been blocked." : "User has been unblocked.",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller Applications
router.get("/seller-applications", async (_req: Request, res: Response) => {
  try {
    const { users } = getCollections();
    const list = await users
      .find(
        { sellerApplication: { $exists: true, $ne: null } },
        { projection: { name: 1, email: 1, image: 1, role: 1, sellerApplication: 1 } }
      )
      .sort({ "sellerApplication.submittedAt": -1 })
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.patch("/seller-applications/:userId", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.userId);
    const { decision, rejectionReason } = req.body as {
      decision: "Approved" | "Rejected";
      rejectionReason?: string;
    };
    if (!ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: "Invalid user ID." });
    }
    if (!["Approved", "Rejected"].includes(decision)) {
      return res.status(400).json({ success: false, message: "Invalid decision." });
    }

    const { users } = getCollections();
    const user = await users.findOne({ _id: new ObjectId(userId) });
    if (!user || !user.sellerApplication) {
      return res.status(404).json({ success: false, message: "Seller application not found." });
    }

    const update: Record<string, unknown> = {
      "sellerApplication.status": decision,
      "sellerApplication.rejectionReason": rejectionReason ? String(rejectionReason).trim() : "",
      "sellerApplication.reviewedAt": new Date(),
      updatedAt: new Date(),
    };

    if (decision === "Approved") {
      update.role = "Seller";
      update.storeName = user.sellerApplication.storeName;
      update.storeDescription = user.sellerApplication.storeDescription;
    }

    await users.updateOne({ _id: new ObjectId(userId) }, { $set: update });
    return res.json({
      success: true,
      message:
        decision === "Approved"
          ? "Seller application approved and user role updated to Seller."
          : "Seller application rejected.",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Optional 4: Seller Verification Requests
router.get("/seller-verifications", async (_req: Request, res: Response) => {
  try {
    const { users } = getCollections();
    const list = await users
      .find(
        { verificationRequest: { $exists: true, $ne: null } },
        { projection: { name: 1, email: 1, storeName: 1, sellerVerified: 1, verificationRequest: 1 } }
      )
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.patch("/seller-verifications/:userId", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.userId);
    const { decision } = req.body as { decision: "Approved" | "Rejected" };
    if (!ObjectId.isValid(userId) || !["Approved", "Rejected"].includes(decision)) {
      return res.status(400).json({ success: false, message: "Invalid request." });
    }
    const { users } = getCollections();
    await users.updateOne(
      { _id: new ObjectId(userId) },
      {
        $set: {
          "verificationRequest.status": decision,
          sellerVerified: decision === "Approved",
          updatedAt: new Date(),
        },
      }
    );
    return res.json({ success: true, message: `Seller verification ${decision.toLowerCase()}.` });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Product Management (all statuses)
router.get("/products", async (_req: Request, res: Response) => {
  try {
    const { products } = getCollections();
    const list = await products
      .find({}, { projection: { storageKey: 0 } })
      .sort({ createdAt: -1 })
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.patch("/products/:id/status", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { status, rejectionReason } = req.body as {
      status: "Approved" | "Rejected" | "Archived" | "Pending";
      rejectionReason?: string;
    };

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }
    if (!["Approved", "Rejected", "Archived", "Pending"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status." });
    }
    if (status === "Rejected" && (!rejectionReason || !String(rejectionReason).trim())) {
      return res.status(400).json({
        success: false,
        message: "A rejection reason is required when rejecting a product.",
      });
    }

    const { products } = getCollections();
    await products.updateOne(
      { _id: new ObjectId(id) },
      {
        $set: {
          status,
          rejectionReason: status === "Rejected" ? String(rejectionReason).trim() : "",
          updatedAt: new Date(),
        },
      }
    );

    return res.json({ success: true, message: `Product status updated to ${status}.` });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.delete("/products/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }
    const { products } = getCollections();
    await products.deleteOne({ _id: new ObjectId(id) });
    return res.json({ success: true, message: "Product deleted." });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Order Management (read-only monitoring; Admins cannot mark unverified orders as paid)
router.get("/orders", async (req: Request, res: Response) => {
  try {
    const { search = "", status = "" } = req.query as Record<string, string>;
    const filter: Record<string, unknown> = {};

    if (search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ orderNumber: regex }, { buyerEmail: regex }, { buyerName: regex }];
    }
    if (status && status !== "all") {
      filter.orderStatus = status;
    }

    const { orders } = getCollections();
    const list = await orders.find(filter).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Payment Management
router.get("/payments", async (req: Request, res: Response) => {
  try {
    const { search = "", status = "" } = req.query as Record<string, string>;
    const filter: Record<string, unknown> = {};

    if (search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ transactionId: regex }, { orderNumber: regex }, { buyerEmail: regex }];
    }
    if (status && status !== "all") {
      filter.status = status;
    }

    const { payments } = getCollections();
    const list = await payments.find(filter).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Review Management
router.get("/reviews", async (_req: Request, res: Response) => {
  try {
    const { reviews } = getCollections();
    const list = await reviews.find({}).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.patch("/reviews/:id/remove", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { moderationReason } = req.body as { moderationReason: string };
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid review ID." });
    }
    if (!moderationReason || !String(moderationReason).trim()) {
      return res.status(400).json({
        success: false,
        message: "A moderation reason is required when removing a review.",
      });
    }

    const { reviews, products } = getCollections();
    const existing = await reviews.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Review not found." });
    }

    await reviews.updateOne(
      { _id: new ObjectId(id) },
      {
        $set: {
          isRemoved: true,
          moderationReason: String(moderationReason).trim(),
          updatedAt: new Date(),
        },
      }
    );

    // Recalculate product rating
    const stats = await reviews
      .aggregate([
        { $match: { productId: existing.productId, isRemoved: { $ne: true } } },
        { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
      ])
      .toArray();

    if (ObjectId.isValid(existing.productId)) {
      await products.updateOne(
        { _id: new ObjectId(existing.productId) },
        {
          $set: {
            averageRating: stats[0] ? Math.round(stats[0].avg * 10) / 10 : 0,
            reviewCount: stats[0]?.count || 0,
          },
        }
      );
    }

    return res.json({ success: true, message: "Review removed with moderation reason." });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Optional 3: Coupon & Discount System (embedded in Admin user document)
router.get("/coupons", async (_req: Request, res: Response) => {
  try {
    const { users } = getCollections();
    const admins = await users.find({ role: "Admin", coupons: { $exists: true } }).toArray();
    const allCoupons = admins.flatMap((a) => a.coupons || []);
    return res.json({ success: true, data: allCoupons });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.post("/coupons", async (req: Request, res: Response) => {
  try {
    const { code, discountType, discountValue, usageLimit, minOrderAmount, expiresAt } = req.body;
    if (!code || !discountType || !discountValue) {
      return res.status(400).json({
        success: false,
        message: "Coupon code, discount type, and value are required.",
      });
    }

    const coupon = {
      code: String(code).trim().toUpperCase(),
      discountType: discountType === "fixed" ? "fixed" : "percentage",
      discountValue: Number(discountValue),
      usageLimit: usageLimit ? Number(usageLimit) : 100,
      usedCount: 0,
      usedBy: [],
      minOrderAmount: minOrderAmount ? Number(minOrderAmount) : 0,
      expiresAt: expiresAt ? new Date(expiresAt) : new Date(Date.now() + 30 * 86400000),
      isActive: true,
      createdAt: new Date(),
    };

    const { users } = getCollections();
    await users.updateOne(
      { _id: new ObjectId(req.user!.id) },
      { $push: { coupons: coupon } as never }
    );

    return res.status(201).json({ success: true, message: "Coupon created.", data: coupon });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.delete("/coupons/:code", async (req: Request, res: Response) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const { users } = getCollections();
    await users.updateMany(
      { role: "Admin" },
      { $pull: { coupons: { code } } as never }
    );
    return res.json({ success: true, message: "Coupon deleted." });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
