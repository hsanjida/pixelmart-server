import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import path from "path";
import fs from "fs";
import { getCollections } from "../../config/db.js";
import { getPrivateUploadDir } from "../../config/storage.js";
import { verifyToken, verifySeller } from "../../middleware/auth.middleware.js";

const router = Router();

// Helper to validate coupon stored in Admin user's embedded coupons array (keeps 6-collection design)
export async function validateCouponCode(code: string, subtotal: number, userId: string) {
  if (!code || !code.trim()) return { valid: false, discount: 0, message: "" };
  const { users } = getCollections();
  const cleanCode = code.trim().toUpperCase();

  const adminWithCoupon = await users.findOne({
    role: "Admin",
    "coupons.code": cleanCode,
  });

  const coupon = adminWithCoupon?.coupons?.find(
    (c: Record<string, unknown>) => String(c.code).toUpperCase() === cleanCode
  );
  if (!coupon || !coupon.isActive) {
    return { valid: false, discount: 0, message: "Invalid or inactive coupon code." };
  }
  if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
    return { valid: false, discount: 0, message: "This coupon has expired." };
  }
  if (coupon.usageLimit && Number(coupon.usedCount || 0) >= Number(coupon.usageLimit)) {
    return { valid: false, discount: 0, message: "Coupon usage limit reached." };
  }
  if (Array.isArray(coupon.usedBy) && coupon.usedBy.includes(userId)) {
    return { valid: false, discount: 0, message: "You have already used this coupon." };
  }
  if (coupon.minOrderAmount && subtotal < Number(coupon.minOrderAmount)) {
    return {
      valid: false,
      discount: 0,
      message: `Minimum order of $${coupon.minOrderAmount} required for this coupon.`,
    };
  }

  let discount = 0;
  if (coupon.discountType === "percentage") {
    discount = Math.round(((subtotal * Number(coupon.discountValue)) / 100) * 100) / 100;
  } else {
    discount = Math.min(subtotal, Number(coupon.discountValue));
  }

  return { valid: true, discount, coupon, message: `Coupon ${cleanCode} applied!` };
}

// Buyer: Preview order summary (Subtotal, Product Discounts, Coupon Discount, Final Amount)
router.post("/preview", verifyToken, async (req: Request, res: Response) => {
  try {
    const { productIds, couponCode } = req.body as {
      productIds: string[];
      couponCode?: string;
    };
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return res.status(400).json({ success: false, message: "Cart is empty." });
    }

    const validIds = productIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));
    const { products } = getCollections();
    const found = await products
      .find({ _id: { $in: validIds }, status: "Approved" })
      .toArray();

    if (found.length === 0) {
      return res.status(404).json({ success: false, message: "No valid products found." });
    }

    let regularSubtotal = 0;
    let effectiveSubtotal = 0;
    for (const p of found) {
      regularSubtotal += Number(p.price);
      effectiveSubtotal += Number(p.discountPrice || p.price);
    }

    const productDiscount = Math.round((regularSubtotal - effectiveSubtotal) * 100) / 100;
    let couponDiscount = 0;
    let couponMessage = "";

    if (couponCode) {
      const cRes = await validateCouponCode(couponCode, effectiveSubtotal, req.user!.id);
      if (!cRes.valid) {
        return res.status(400).json({ success: false, message: cRes.message });
      }
      couponDiscount = cRes.discount;
      couponMessage = cRes.message;
    }

    const finalAmount = Math.max(
      0.5,
      Math.round((effectiveSubtotal - couponDiscount) * 100) / 100
    );

    return res.json({
      success: true,
      data: {
        items: found,
        subtotal: Math.round(regularSubtotal * 100) / 100,
        productDiscount,
        couponDiscount,
        totalDiscount: Math.round((productDiscount + couponDiscount) * 100) / 100,
        finalAmount,
        couponMessage,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Buyer: Get own orders with product update info (Optional 5)
router.get("/buyer/mine", verifyToken, async (req: Request, res: Response) => {
  try {
    const { orders, products } = getCollections();
    const list = await orders
      .find({ buyerId: req.user!.id })
      .sort({ createdAt: -1 })
      .toArray();

    // Enrich items with latest product version/update info
    const productIds = Array.from(
      new Set(
        list.flatMap((o) =>
          (o.items || [])
            .map((i: Record<string, unknown>) => String(i.productId))
            .filter((id: string) => ObjectId.isValid(id))
        )
      )
    ).map((id) => new ObjectId(id));

    const latestProducts = productIds.length
      ? await products
          .find(
            { _id: { $in: productIds } },
            { projection: { version: 1, updateNote: 1, lastUpdatedAt: 1, fileType: 1, fileSize: 1 } }
          )
          .toArray()
      : [];
    const prodMap = new Map(latestProducts.map((p) => [p._id.toString(), p]));

    const enriched = list.map((order) => ({
      ...order,
      items: (order.items || []).map((item: Record<string, unknown>) => {
        const latest = prodMap.get(String(item.productId));
        const hasUpdate =
          latest?.lastUpdatedAt &&
          order.createdAt &&
          new Date(latest.lastUpdatedAt) > new Date(order.createdAt);
        return {
          ...item,
          latestVersion: latest?.version || "1.0.0",
          updateNote: latest?.updateNote || "",
          hasUpdate: Boolean(hasUpdate),
        };
      }),
    }));

    return res.json({ success: true, data: enriched });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Buyer: Securely download purchased digital product
router.get("/download/:productId", verifyToken, async (req: Request, res: Response) => {
  try {
    const productId = String(req.params.productId);
    if (!ObjectId.isValid(productId)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    const { orders, products } = getCollections();
    const paidOrder = await orders.findOne({
      buyerId: req.user!.id,
      paymentStatus: "Paid",
      "items.productId": productId,
    });

    if (!paidOrder && req.user!.role !== "Admin") {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You must purchase this product before downloading.",
      });
    }

    const product = await products.findOne({ _id: new ObjectId(productId) });
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found." });
    }

    if (paidOrder) {
      await orders.updateOne(
        { _id: paidOrder._id },
        { $set: { lastDownloadedAt: new Date() } }
      );
    }

    const storageKey = String(product.storageKey || "");
    const filePath = path.join(getPrivateUploadDir(), path.basename(storageKey));

    if (storageKey && fs.existsSync(filePath)) {
      return res.download(filePath, `${product.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.${product.fileType.toLowerCase()}`);
    }

    // For seeded demo products without a physical binary file on disk, stream a clean license + asset manifest
    const manifestContent = [
      `PixelMart Digital Asset License & Package Manifest`,
      `==================================================`,
      `Product: ${product.name}`,
      `Category: ${product.categoryName}`,
      `Creator: ${product.sellerName}`,
      `Version: ${product.version || "1.0.0"}`,
      `File Type: ${product.fileType} (${product.fileSize})`,
      `Licensed To: ${req.user!.name} (${req.user!.email})`,
      `Order Number: ${paidOrder?.orderNumber || "ADMIN-PREVIEW"}`,
      `Downloaded At: ${new Date().toISOString()}`,
      ``,
      `Description:`,
      `${product.fullDescription}`,
      ``,
      `Thank you for supporting independent creators on PixelMart!`,
    ].join("\n");

    const safeFileName = `${product.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-PixelMart-License.txt`;
    res.setHeader("Content-Disposition", `attachment; filename="${safeFileName}"`);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.send(manifestContent);
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller: Sales list (only order items belonging to logged-in Seller from Paid orders)
router.get("/seller/sales", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const { orders } = getCollections();
    const sales = await orders
      .aggregate([
        { $match: { paymentStatus: "Paid", "items.sellerId": req.user!.id } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user!.id } },
        {
          $project: {
            orderId: "$_id",
            orderNumber: 1,
            purchaseDate: "$createdAt",
            buyerName: 1,
            productId: "$items.productId",
            productName: "$items.name",
            quantity: { $ifNull: ["$items.quantity", 1] },
            grossSale: "$items.price",
            commission: { $round: [{ $multiply: ["$items.price", 0.1] }, 2] },
            netEarnings: { $round: [{ $multiply: ["$items.price", 0.9] }, 2] },
          },
        },
        { $sort: { purchaseDate: -1 } },
      ])
      .toArray();

    return res.json({ success: true, data: sales });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller: Earnings summary & history (10% platform commission, 90% net earnings)
router.get("/seller/earnings", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const { orders } = getCollections();
    const summaryAgg = await orders
      .aggregate([
        { $match: { paymentStatus: "Paid", "items.sellerId": req.user!.id } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user!.id } },
        {
          $group: {
            _id: null,
            totalGrossSales: { $sum: "$items.price" },
            totalUnitsSold: { $sum: { $ifNull: ["$items.quantity", 1] } },
          },
        },
      ])
      .toArray();

    const totalGrossSales = Math.round((summaryAgg[0]?.totalGrossSales || 0) * 100) / 100;
    const platformCommission = Math.round(totalGrossSales * 0.1 * 100) / 100;
    const estimatedNetEarnings = Math.round(totalGrossSales * 0.9 * 100) / 100;

    return res.json({
      success: true,
      data: {
        totalGrossSales,
        platformCommission,
        estimatedNetEarnings,
        totalUnitsSold: summaryAgg[0]?.totalUnitsSold || 0,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Buyer or Admin: Single Order Details
router.get("/:id", verifyToken, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid order ID." });
    }
    const { orders, payments } = getCollections();
    const order = await orders.findOne({ _id: new ObjectId(id) });
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found." });
    }
    if (order.buyerId !== req.user!.id && req.user!.role !== "Admin") {
      return res.status(403).json({ success: false, message: "Forbidden: Not your order." });
    }
    const payment = await payments.findOne({ orderId: id });
    return res.json({ success: true, data: { order, payment } });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
