import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { verifyToken, verifySeller } from "../../middleware/auth.middleware.js";

const router = Router();

// Get current authenticated user's full profile
router.get("/me", verifyToken, async (req: Request, res: Response) => {
  try {
    const { users } = getCollections();
    const user = await users.findOne(
      { _id: new ObjectId(req.user!.id) },
      { projection: { password: 0 } }
    );
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found." });
    }
    return res.json({ success: true, data: user });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Update permitted profile fields (NEVER role, isBlocked, or sellerVerified)
router.patch("/me", verifyToken, async (req: Request, res: Response) => {
  try {
    const { users } = getCollections();
    const { name, image, phone, bio, storeName, storeDescription } = req.body;

    const updateFields: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof name === "string" && name.trim()) updateFields.name = name.trim();
    if (typeof image === "string") updateFields.image = image.trim();
    if (typeof phone === "string") updateFields.phone = phone.trim();
    if (typeof bio === "string") updateFields.bio = bio.trim();

    if (req.user!.role === "Seller") {
      if (typeof storeName === "string" && storeName.trim()) {
        updateFields.storeName = storeName.trim();
      }
      if (typeof storeDescription === "string") {
        updateFields.storeDescription = storeDescription.trim();
      }
    }

    await users.updateOne(
      { _id: new ObjectId(req.user!.id) },
      { $set: updateFields }
    );

    const updated = await users.findOne({ _id: new ObjectId(req.user!.id) });
    return res.json({ success: true, message: "Profile updated.", data: updated });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Buyer: Submit Become a Seller application
router.post("/seller-application", verifyToken, async (req: Request, res: Response) => {
  try {
    if (req.user!.role === "Seller" || req.user!.role === "Admin") {
      return res.status(400).json({
        success: false,
        message: "You already have Seller or Admin privileges.",
      });
    }

    const { storeName, storeDescription, portfolioUrl, specialty } = req.body;
    if (!storeName || !storeDescription) {
      return res.status(400).json({
        success: false,
        message: "Store Name and Store Description are required.",
      });
    }

    const { users } = getCollections();
    const application = {
      storeName: String(storeName).trim(),
      storeDescription: String(storeDescription).trim(),
      portfolioUrl: portfolioUrl ? String(portfolioUrl).trim() : "",
      specialty: specialty ? String(specialty).trim() : "",
      status: "Pending",
      rejectionReason: "",
      submittedAt: new Date(),
      reviewedAt: null,
    };

    await users.updateOne(
      { _id: new ObjectId(req.user!.id) },
      { $set: { sellerApplication: application, updatedAt: new Date() } }
    );

    return res.status(201).json({
      success: true,
      message: "Seller application submitted and pending Admin review.",
      data: application,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.get("/seller-application", verifyToken, async (req: Request, res: Response) => {
  try {
    const { users } = getCollections();
    const user = await users.findOne(
      { _id: new ObjectId(req.user!.id) },
      { projection: { sellerApplication: 1, role: 1 } }
    );
    return res.json({
      success: true,
      data: user?.sellerApplication || null,
      role: user?.role || "Buyer",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Optional 4: Seller submits verification request
router.post("/seller-verification", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const { portfolioUrl, businessEmail, identityNote } = req.body;
    if (!portfolioUrl || !identityNote) {
      return res.status(400).json({
        success: false,
        message: "Portfolio URL and verification note are required.",
      });
    }

    const { users } = getCollections();
    const verificationRequest = {
      portfolioUrl: String(portfolioUrl).trim(),
      businessEmail: businessEmail ? String(businessEmail).trim() : req.user!.email,
      identityNote: String(identityNote).trim(),
      status: "Pending",
      submittedAt: new Date(),
    };

    await users.updateOne(
      { _id: new ObjectId(req.user!.id) },
      { $set: { verificationRequest, updatedAt: new Date() } }
    );

    return res.status(201).json({
      success: true,
      message: "Verification request submitted for Admin review.",
      data: verificationRequest,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Optional 1: Wishlist (embedded in user document)
router.get("/wishlist", verifyToken, async (req: Request, res: Response) => {
  try {
    const { users, products } = getCollections();
    const user = await users.findOne({ _id: new ObjectId(req.user!.id) });
    const wishlistIds: string[] = Array.isArray(user?.wishlist) ? user.wishlist : [];

    const validObjectIds = wishlistIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const items = validObjectIds.length
      ? await products
          .find({ _id: { $in: validObjectIds }, status: "Approved" })
          .toArray()
      : [];

    return res.json({ success: true, data: items, ids: wishlistIds });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

router.post("/wishlist/:productId", verifyToken, async (req: Request, res: Response) => {
  try {
    const productId = String(req.params.productId);
    if (!ObjectId.isValid(productId)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    const { users, products } = getCollections();
    const product = await products.findOne({
      _id: new ObjectId(productId),
      status: "Approved",
    });
    if (!product) {
      return res.status(404).json({ success: false, message: "Approved product not found." });
    }

    const user = await users.findOne({ _id: new ObjectId(req.user!.id) });
    const current: string[] = Array.isArray(user?.wishlist) ? user.wishlist : [];
    const exists = current.includes(productId);

    if (exists) {
      await users.updateOne(
        { _id: new ObjectId(req.user!.id) },
        { $pull: { wishlist: productId } as never }
      );
      return res.json({
        success: true,
        added: false,
        message: "Removed from wishlist.",
      });
    }

    await users.updateOne(
      { _id: new ObjectId(req.user!.id) },
      { $addToSet: { wishlist: productId } }
    );
    return res.json({
      success: true,
      added: true,
      message: "Added to wishlist.",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Public: Featured Creators
router.get("/creators", async (_req: Request, res: Response) => {
  try {
    const { users } = getCollections();
    const creators = await users
      .aggregate([
        { $match: { role: "Seller", isBlocked: { $ne: true } } },
        {
          $addFields: {
            sellerIdStr: { $toString: "$_id" },
          },
        },
        {
          $lookup: {
            from: "products",
            let: { sid: "$sellerIdStr" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ["$sellerId", "$$sid"] },
                      { $eq: ["$status", "Approved"] },
                    ],
                  },
                },
              },
            ],
            as: "approvedProducts",
          },
        },
        {
          $project: {
            name: 1,
            image: 1,
            bio: 1,
            storeName: 1,
            storeDescription: 1,
            sellerVerified: 1,
            publishedCount: { $size: "$approvedProducts" },
          },
        },
        { $sort: { publishedCount: -1 } },
        { $limit: 8 },
      ])
      .toArray();

    return res.json({ success: true, data: creators });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Public: Seller public profile & approved products
router.get("/creators/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid creator ID." });
    }
    const { users, products } = getCollections();
    const creator = await users.findOne(
      { _id: new ObjectId(id), role: "Seller", isBlocked: { $ne: true } },
      {
        projection: {
          name: 1,
          image: 1,
          bio: 1,
          storeName: 1,
          storeDescription: 1,
          sellerVerified: 1,
          createdAt: 1,
        },
      }
    );
    if (!creator) {
      return res.status(404).json({ success: false, message: "Creator not found." });
    }

    const creatorProducts = await products
      .find({ sellerId: id, status: "Approved" })
      .sort({ createdAt: -1 })
      .toArray();

    return res.json({
      success: true,
      data: { creator, products: creatorProducts },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
