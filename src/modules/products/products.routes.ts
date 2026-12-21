import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import multer from "multer";
import path from "path";
import fs from "fs";
import { getCollections } from "../../config/db.js";
import { optionalAuth, verifySeller, verifyToken } from "../../middleware/auth.middleware.js";

const router = Router();

// Ensure private storage directory exists
const privateUploadDir = path.resolve(process.cwd(), "uploads", "private");
fs.mkdirSync(privateUploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, privateUploadDir),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}-${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB max
});

// Seller: Upload digital product file privately and receive storageKey
router.post(
  "/upload-file",
  verifyToken,
  verifySeller,
  upload.single("file"),
  (req: Request, res: Response) => {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No file uploaded." });
    }
    const ext = path.extname(req.file.originalname).replace(".", "").toUpperCase() || "ZIP";
    const sizeMB = `${(req.file.size / (1024 * 1024)).toFixed(2)} MB`;
    return res.status(201).json({
      success: true,
      data: {
        storageKey: req.file.filename,
        originalName: req.file.originalname,
        fileType: ext,
        fileSize: req.file.size < 1024 * 1024
          ? `${Math.max(1, Math.round(req.file.size / 1024))} KB`
          : sizeMB,
      },
    });
  }
);

// Public: Featured Products (6 approved products using MongoDB limit)
router.get("/featured", async (_req: Request, res: Response) => {
  try {
    const { products } = getCollections();
    const featured = await products
      .find({ status: "Approved" }, { projection: { storageKey: 0 } })
      .sort({ isFeatured: -1, totalSales: -1, createdAt: -1 })
      .limit(6)
      .toArray();
    return res.json({ success: true, data: featured });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Public: Trending Products (sorted by totalSales)
router.get("/trending", async (_req: Request, res: Response) => {
  try {
    const { products } = getCollections();
    const trending = await products
      .find({ status: "Approved" }, { projection: { storageKey: 0 } })
      .sort({ totalSales: -1, averageRating: -1 })
      .limit(6)
      .toArray();
    return res.json({ success: true, data: trending });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Optional 2: Compare up to 3 approved products
router.get("/compare", async (req: Request, res: Response) => {
  try {
    const idsParam = String(req.query.ids || "");
    const ids = idsParam
      .split(",")
      .map((s) => s.trim())
      .filter((s) => ObjectId.isValid(s))
      .slice(0, 3)
      .map((s) => new ObjectId(s));

    if (ids.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const { products } = getCollections();
    const list = await products
      .find({ _id: { $in: ids }, status: "Approved" }, { projection: { storageKey: 0 } })
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller: Get logged-in Seller's own products
router.get("/seller/mine", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const { products } = getCollections();
    const list = await products
      .find({ sellerId: req.user!.id })
      .sort({ createdAt: -1 })
      .toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Public: Explore Products with server-side Search, Filtering, Sorting & Pagination
router.get("/", async (req: Request, res: Response) => {
  try {
    const {
      search = "",
      category = "",
      minPrice = "",
      maxPrice = "",
      rating = "",
      fileType = "",
      sort = "newest",
      page = "1",
      limit = "9",
    } = req.query as Record<string, string>;

    const filter: Record<string, unknown> = { status: "Approved" };

    if (search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [
        { name: regex },
        { shortDescription: regex },
        { fullDescription: regex },
        { tags: regex },
        { sellerName: regex },
        { categoryName: regex },
      ];
    }

    if (category.trim() && category !== "all") {
      filter.$and = [
        ...(Array.isArray(filter.$and) ? filter.$and : []),
        {
          $or: [
            { categoryId: category.trim() },
            { categoryName: new RegExp(`^${category.trim()}$`, "i") },
          ],
        },
      ];
    }

    if (minPrice !== "" || maxPrice !== "") {
      const priceCond: Record<string, number> = {};
      if (minPrice !== "" && !Number.isNaN(Number(minPrice))) {
        priceCond.$gte = Number(minPrice);
      }
      if (maxPrice !== "" && !Number.isNaN(Number(maxPrice))) {
        priceCond.$lte = Number(maxPrice);
      }
      if (Object.keys(priceCond).length > 0) {
        filter.effectivePrice = priceCond;
      }
    }

    if (rating !== "" && !Number.isNaN(Number(rating)) && Number(rating) > 0) {
      filter.averageRating = { $gte: Number(rating) };
    }

    if (fileType.trim() && fileType !== "all") {
      filter.fileType = new RegExp(`^${fileType.trim()}$`, "i");
    }

    const sortMap: Record<string, Record<string, 1 | -1>> = {
      price_asc: { effectivePrice: 1, createdAt: -1 },
      price_desc: { effectivePrice: -1, createdAt: -1 },
      newest: { createdAt: -1 },
      popular: { totalSales: -1, averageRating: -1 },
    };
    const sortQuery = sortMap[sort] || sortMap.newest;

    const currentPage = Math.max(1, parseInt(page, 10) || 1);
    const pageSize = Math.min(24, Math.max(1, parseInt(limit, 10) || 9));
    const skip = (currentPage - 1) * pageSize;

    const { products } = getCollections();
    const [totalCount, items] = await Promise.all([
      products.countDocuments(filter),
      products
        .find(filter, { projection: { storageKey: 0 } })
        .sort(sortQuery)
        .skip(skip)
        .limit(pageSize)
        .toArray(),
    ]);

    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

    return res.json({
      success: true,
      data: items,
      pagination: {
        totalCount,
        currentPage,
        totalPages,
        pageSize,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Public (or owner/admin): Product Details
router.get("/:id", optionalAuth, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    const { products, users } = getCollections();
    const product = await products.findOne(
      { _id: new ObjectId(id) },
      { projection: { storageKey: 0 } }
    );
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found." });
    }

    const isOwnerOrAdmin =
      req.user &&
      (req.user.role === "Admin" || req.user.id === String(product.sellerId));

    if (product.status !== "Approved" && !isOwnerOrAdmin) {
      return res.status(404).json({ success: false, message: "Product is not available." });
    }

    let sellerInfo = null;
    if (ObjectId.isValid(String(product.sellerId))) {
      sellerInfo = await users.findOne(
        { _id: new ObjectId(String(product.sellerId)) },
        { projection: { name: 1, image: 1, storeName: 1, sellerVerified: 1 } }
      );
    }

    return res.json({
      success: true,
      data: {
        ...product,
        sellerVerified: Boolean(sellerInfo?.sellerVerified),
        sellerImage: sellerInfo?.image || "",
        sellerStoreName: sellerInfo?.storeName || product.sellerName,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller: Create a new digital product (always saved with Pending status)
router.post("/", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const {
      name,
      categoryId,
      shortDescription,
      fullDescription,
      thumbnail,
      previewImages,
      storageKey,
      price,
      discountPrice,
      tags,
      fileType,
      fileSize,
    } = req.body;

    if (
      !name ||
      !categoryId ||
      !shortDescription ||
      !fullDescription ||
      !thumbnail ||
      price === undefined ||
      !fileType ||
      !fileSize
    ) {
      return res.status(400).json({
        success: false,
        message: "Please fill in all required product fields.",
      });
    }

    const regularPrice = Number(price);
    const discPrice =
      discountPrice !== undefined && discountPrice !== "" && discountPrice !== null
        ? Number(discountPrice)
        : null;

    if (Number.isNaN(regularPrice) || regularPrice <= 0) {
      return res.status(400).json({ success: false, message: "Regular price must be positive." });
    }
    if (discPrice !== null && (Number.isNaN(discPrice) || discPrice <= 0 || discPrice >= regularPrice)) {
      return res.status(400).json({
        success: false,
        message: "Discount price must be greater than 0 and less than regular price.",
      });
    }

    const { categories, products } = getCollections();
    const cat = ObjectId.isValid(categoryId)
      ? await categories.findOne({ _id: new ObjectId(categoryId), isActive: true })
      : await categories.findOne({ name: categoryId, isActive: true });

    if (!cat) {
      return res.status(400).json({ success: false, message: "Invalid or inactive category." });
    }

    const parsedTags = Array.isArray(tags)
      ? tags.map((t) => String(t).trim()).filter(Boolean)
      : String(tags || "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);

    const parsedPreviews = Array.isArray(previewImages)
      ? previewImages.filter(Boolean)
      : String(previewImages || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

    const doc = {
      name: String(name).trim(),
      categoryId: cat._id.toString(),
      categoryName: cat.name,
      shortDescription: String(shortDescription).trim(),
      fullDescription: String(fullDescription).trim(),
      thumbnail: String(thumbnail).trim(),
      previewImages: parsedPreviews.length ? parsedPreviews : [String(thumbnail).trim()],
      storageKey: storageKey ? String(storageKey).trim() : `demo-asset-${Date.now()}.zip`,
      price: regularPrice,
      discountPrice: discPrice,
      effectivePrice: discPrice ?? regularPrice,
      tags: parsedTags,
      fileType: String(fileType).trim().toUpperCase(),
      fileSize: String(fileSize).trim(),
      sellerId: req.user!.id,
      sellerName: req.user!.storeName || req.user!.name,
      status: "Pending", // Never auto-approved
      rejectionReason: "",
      totalSales: 0,
      averageRating: 0,
      reviewCount: 0,
      version: "1.0.0",
      updateNote: "",
      lastUpdatedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await products.insertOne(doc);
    return res.status(201).json({
      success: true,
      message: "Product submitted for Admin approval.",
      data: { ...doc, _id: result.insertedId },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller: Update own product (ownership check; important edits return status to Pending)
router.patch("/:id", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    const { products, categories } = getCollections();
    const existing = await products.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Product not found." });
    }
    if (existing.sellerId !== req.user!.id && req.user!.role !== "Admin") {
      return res.status(403).json({ success: false, message: "Forbidden: Not your product." });
    }

    const {
      name,
      categoryId,
      shortDescription,
      fullDescription,
      thumbnail,
      previewImages,
      storageKey,
      price,
      discountPrice,
      tags,
      fileType,
      fileSize,
      version,
      updateNote,
    } = req.body;

    const update: Record<string, unknown> = { updatedAt: new Date() };
    let needsReapproval = false;

    if (name !== undefined && name !== existing.name) {
      update.name = String(name).trim();
      needsReapproval = true;
    }
    if (categoryId !== undefined && categoryId !== existing.categoryId) {
      const cat = ObjectId.isValid(categoryId)
        ? await categories.findOne({ _id: new ObjectId(categoryId) })
        : null;
      if (cat) {
        update.categoryId = cat._id.toString();
        update.categoryName = cat.name;
        needsReapproval = true;
      }
    }
    if (shortDescription !== undefined) update.shortDescription = String(shortDescription).trim();
    if (fullDescription !== undefined) update.fullDescription = String(fullDescription).trim();
    if (thumbnail !== undefined) update.thumbnail = String(thumbnail).trim();
    if (previewImages !== undefined) {
      update.previewImages = Array.isArray(previewImages)
        ? previewImages
        : String(previewImages)
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
    }
    if (storageKey !== undefined && storageKey) {
      update.storageKey = String(storageKey).trim();
      needsReapproval = true;
    }
    if (price !== undefined) {
      const p = Number(price);
      if (p > 0) update.price = p;
    }
    if (discountPrice !== undefined) {
      update.discountPrice =
        discountPrice === "" || discountPrice === null ? null : Number(discountPrice);
    }
    const finalPrice = Number(update.price ?? existing.price);
    const finalDiscount =
      update.discountPrice !== undefined ? (update.discountPrice as number | null) : existing.discountPrice;
    update.effectivePrice = finalDiscount && finalDiscount < finalPrice ? finalDiscount : finalPrice;

    if (tags !== undefined) {
      update.tags = Array.isArray(tags)
        ? tags
        : String(tags)
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
    }
    if (fileType !== undefined) update.fileType = String(fileType).trim().toUpperCase();
    if (fileSize !== undefined) update.fileSize = String(fileSize).trim();

    // Optional 5: Product Update Notification metadata
    if (version !== undefined && version !== existing.version) {
      update.version = String(version).trim();
      update.lastUpdatedAt = new Date();
    }
    if (updateNote !== undefined && updateNote !== existing.updateNote) {
      update.updateNote = String(updateNote).trim();
      update.lastUpdatedAt = new Date();
    }

    if (needsReapproval && req.user!.role !== "Admin") {
      update.status = "Pending";
      update.rejectionReason = "";
    }

    await products.updateOne({ _id: new ObjectId(id) }, { $set: update });
    return res.json({
      success: true,
      message: needsReapproval
        ? "Product updated and resubmitted for Admin approval."
        : "Product updated.",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Seller: Archive or delete own product
router.delete("/:id", verifyToken, verifySeller, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    const { products } = getCollections();
    const existing = await products.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Product not found." });
    }
    if (existing.sellerId !== req.user!.id && req.user!.role !== "Admin") {
      return res.status(403).json({ success: false, message: "Forbidden: Not your product." });
    }

    // If product has sales, archive it; otherwise delete it
    if (existing.totalSales > 0) {
      await products.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status: "Archived", updatedAt: new Date() } }
      );
      return res.json({ success: true, message: "Product archived because it has existing sales." });
    }

    await products.deleteOne({ _id: new ObjectId(id) });
    return res.json({ success: true, message: "Product deleted." });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
