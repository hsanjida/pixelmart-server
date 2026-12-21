import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { verifyToken, verifyAdmin } from "../../middleware/auth.middleware.js";

const router = Router();

// Public: List active categories
router.get("/", async (_req: Request, res: Response) => {
  try {
    const { categories } = getCollections();
    const list = await categories.find({ isActive: true }).sort({ name: 1 }).toArray();
    return res.json({ success: true, data: list });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Admin: Create category
router.post("/", verifyToken, verifyAdmin, async (req: Request, res: Response) => {
  try {
    const { name, description, icon } = req.body;
    if (!name) {
      return res.status(400).json({ success: false, message: "Category name is required." });
    }
    const slug = String(name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-");

    const { categories } = getCollections();
    const doc = {
      name: String(name).trim(),
      slug,
      description: description ? String(description).trim() : "",
      icon: icon ? String(icon).trim() : "Layers",
      isActive: true,
      createdAt: new Date(),
    };
    const result = await categories.insertOne(doc);
    return res.status(201).json({ success: true, data: { ...doc, _id: result.insertedId } });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Admin: Update category
router.patch("/:id", verifyToken, verifyAdmin, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid category ID." });
    }
    const { name, description, isActive } = req.body;
    const update: Record<string, unknown> = {};
    if (typeof name === "string" && name.trim()) update.name = name.trim();
    if (typeof description === "string") update.description = description.trim();
    if (typeof isActive === "boolean") update.isActive = isActive;

    const { categories } = getCollections();
    await categories.updateOne({ _id: new ObjectId(id) }, { $set: update });
    return res.json({ success: true, message: "Category updated." });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
