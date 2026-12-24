import { Router, Request, Response } from "express";
import { env } from "../../config/env.js";
import { getCollections } from "../../config/db.js";

const router = Router();

interface ProductCandidate {
  _id: { toString(): string };
  name: string;
  categoryName: string;
  shortDescription: string;
  effectivePrice: number;
  fileType: string;
  tags: string[];
  averageRating: number;
  totalSales: number;
  thumbnail: string;
  sellerName: string;
}

async function callGeminiAI(query: string, catalog: ProductCandidate[]) {
  const catalogSummary = catalog.map((p) => ({
    id: p._id.toString(),
    name: p.name,
    category: p.categoryName,
    price: p.effectivePrice,
    fileType: p.fileType,
    tags: p.tags,
    rating: p.averageRating,
    description: p.shortDescription,
  }));

  const prompt = `You are PixelMart's AI Digital Product Concierge.
A user is asking: "${query}"

Available marketplace products (JSON):
${JSON.stringify(catalogSummary)}

Select up to 4 most relevant products from the catalog above. Respond strictly in valid JSON with this exact shape (no markdown fences):
{
  "summary": "A concise 1-2 sentence helpful recommendation summary for the user.",
  "recommendations": [
    {
      "productId": "exact id from catalog",
      "reason": "1 sentence explaining why this fits the user's request"
    }
  ]
}`;

  const models = ["gemini-3.8-flash", "gemini-2.5-flash"];
  let response: globalThis.Response | null = null;
  let lastErr = "";

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.geminiApiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: "application/json",
        },
      }),
    });

    if (res.ok) {
      response = res;
      break;
    }
    lastErr = `Gemini API error (${res.status}): ${await res.text()}`;
    if (res.status !== 404) break;
  }

  if (!response) {
    throw new Error(lastErr || "Gemini API request failed.");
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
  const cleaned = rawText.replace(/```json|```/g, "").trim();
  return JSON.parse(cleaned) as {
    summary: string;
    recommendations: Array<{ productId: string; reason: string }>;
  };
}

// Mandatory AI-Powered Product Recommendation Endpoint
router.post("/recommend", async (req: Request, res: Response) => {
  try {
    const { query } = req.body as { query: string };
    if (!query || !String(query).trim()) {
      return res.status(400).json({
        success: false,
        message: "Please describe what kind of digital product you are looking for.",
      });
    }

    const { products } = getCollections();
    const catalog = (await products
      .find({ status: "Approved" }, { projection: { storageKey: 0 } })
      .sort({ totalSales: -1, averageRating: -1 })
      .limit(30)
      .toArray()) as unknown as ProductCandidate[];

    if (catalog.length === 0) {
      return res.json({
        success: true,
        source: "empty",
        summary: "No approved products are currently available in the marketplace.",
        recommendations: [],
      });
    }

    if (env.geminiApiKey && !env.geminiApiKey.includes("your_gemini")) {
      try {
        const aiResult = await callGeminiAI(query.trim(), catalog);
        const productMap = new Map(catalog.map((p) => [p._id.toString(), p]));
        const enriched = (aiResult.recommendations || [])
          .map((rec) => {
            const product = productMap.get(rec.productId);
            return product ? { product, reason: rec.reason } : null;
          })
          .filter(Boolean);

        return res.json({
          success: true,
          source: "gemini",
          summary: aiResult.summary,
          recommendations: enriched,
        });
      } catch (aiErr) {
        const errMsg = (aiErr as Error).message;
        console.error("AI API call failed, returning graceful error:", errMsg);
        return res.status(502).json({
          success: false,
          message: `AI recommendation service error: ${errMsg}`,
        });
      }
    }

    return res.status(503).json({
      success: false,
      message:
        "AI API key is not configured. Add GEMINI_API_KEY in pixelmart-server/.env to enable live AI recommendations.",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
