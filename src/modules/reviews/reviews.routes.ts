import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { verifyToken, verifySeller } from "../../middleware/auth.middleware.js";

const router = Router();

async function recalculateProductRating(productId: string) {
  const { reviews, products } = getCollections();
  const stats = await reviews
    .aggregate([
      { $match: { productId, isRemoved: { $ne: true } } },
      {
        $group: {
          _id: "$productId",
          avgRating: { $avg: "$rating" },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const avg = stats[0] ? Math.round(stats[0].avgRating * 10) / 10 : 0;
  const count = stats[0] ? stats[0].count : 0;

  if (ObjectId.isValid(productId)) {
    await products.updateOne(
      { _id: new ObjectId(productId) },
      { $set: { averageRating: avg, reviewCount: count } }
    );
  }
}

// Public: Featured reviews for Home page (at least 4 dynamic reviews)
router.get("/featured", async (_req: Request, res: Response) => {
  try {
    const { reviews } = getCollections();
    const list = await reviews
      .find({ isRemoved: { $ne: true } })
      .sort({ rating: -1, createdAt: -1 })
      .limit(6)
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Public: Reviews for a specific product
router.get("/product/:productId", async (req: Request, res: Response) => {
  try {
    const productId = String(req.params.productId);
    const { reviews } = getCollections();
    const list = await reviews
      .find({ productId, isRemoved: { $ne: true } })
      .sort({ createdAt: -1 })
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Buyer: Own reviews
router.get("/buyer/mine", verifyToken, async (req: Request, res: Response) => {
  try {
    const { reviews } = getCollections();
    const list = await reviews
      .find({ buyerId: req.user!.id, isRemoved: { $ne: true } })
      .sort({ createdAt: -1 })
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller: Reviews for Seller's own products (filterable by productId & rating)
router.get("/seller/mine", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const { productId, rating } = req.query as Record<string, string>;
    const { reviews } = getCollections();

    const filter: Record<string, unknown> = {
      sellerId: req.user!.id,
      isRemoved: { $ne: true },
    };
    if (productId && productId !== "all") filter.productId = productId;
    if (rating && rating !== "all" && !Number.isNaN(Number(rating))) {
      filter.rating = Number(rating);
    }

    const list = await reviews.find(filter).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Buyer: Create review (only for verified purchased products, not own products, 1 per product)
router.post("/", verifyToken, async (req: Request, res: Response) => {
  try {
    const { productId, rating, comment } = req.body;
    if (!productId || !ObjectId.isValid(productId)) {
      return res.status(400).json({ success: false, message: "Valid productId is required." });
    }
    const numRating = Number(rating);
    if (Number.isNaN(numRating) || numRating < 1 || numRating > 5) {
      return res.status(400).json({ success: false, message: "Rating must be between 1 and 5." });
    }
    if (!comment || !String(comment).trim()) {
      return res.status(400).json({ success: false, message: "Review comment is required." });
    }

    const { products, orders, reviews } = getCollections();
    const product = await products.findOne({ _id: new ObjectId(productId) });
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found." });
    }

    if (product.sellerId === req.user!.id) {
      return res.status(403).json({
        success: false,
        message: "Sellers cannot review their own products.",
      });
    }

    const verifiedOrder = await orders.findOne({
      buyerId: req.user!.id,
      paymentStatus: "Paid",
      "items.productId": productId,
    });
    if (!verifiedOrder) {
      return res.status(403).json({
        success: false,
        message: "Only verified purchasers can review this product.",
      });
    }

    const existing = await reviews.findOne({ productId, buyerId: req.user!.id });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: "You have already reviewed this product. You can update your existing review.",
      });
    }

    const doc = {
      productId,
      productName: product.name,
      sellerId: product.sellerId,
      buyerId: req.user!.id,
      buyerName: req.user!.name,
      buyerImage: req.user!.image || "",
      rating: numRating,
      comment: String(comment).trim(),
      isVerifiedPurchase: true,
      isRemoved: false,
      moderationReason: "",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await reviews.insertOne(doc);
    await recalculateProductRating(productId);

    return res.status(201).json({
      success: true,
      message: "Review submitted.",
      data: { ...doc, _id: result.insertedId },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Buyer: Update own review
router.patch("/:id", verifyToken, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid review ID." });
    }
    const { reviews } = getCollections();
    const existing = await reviews.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Review not found." });
    }
    if (existing.buyerId !== req.user!.id) {
      return res.status(403).json({ success: false, message: "Forbidden: Not your review." });
    }

    const update: Record<string, unknown> = { updatedAt: new Date() };
    if (req.body.rating !== undefined) {
      const r = Number(req.body.rating);
      if (r >= 1 && r <= 5) update.rating = r;
    }
    if (typeof req.body.comment === "string" && req.body.comment.trim()) {
      update.comment = req.body.comment.trim();
    }

    await reviews.updateOne({ _id: new ObjectId(id) }, { $set: update });
    await recalculateProductRating(existing.productId);
    return res.json({ success: true, message: "Review updated." });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Buyer: Delete own review
router.delete("/:id", verifyToken, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid review ID." });
    }
    const { reviews } = getCollections();
    const existing = await reviews.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Review not found." });
    }
    if (existing.buyerId !== req.user!.id) {
      return res.status(403).json({ success: false, message: "Forbidden: Not your review." });
    }

    await reviews.deleteOne({ _id: new ObjectId(id) });
    await recalculateProductRating(existing.productId);
    return res.json({ success: true, message: "Review deleted." });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
