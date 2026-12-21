import { MongoClient, Db, Collection, Document } from "mongodb";
import { env } from "./env.js";

let client: MongoClient | null = null;
let dbInstance: Db | null = null;

export async function connectDB(): Promise<Db> {
  if (dbInstance) return dbInstance;

  client = new MongoClient(env.mongodbUri);
  await client.connect();
  dbInstance = client.db(env.mongodbDbName);

  await ensureIndexes(dbInstance);
  console.log(`Connected to MongoDB database: ${env.mongodbDbName}`);
  return dbInstance;
}

export function getDB(): Db {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return dbInstance;
}

export function getCollections() {
  const db = getDB();
  return {
    users: db.collection<Document>("user"),
    categories: db.collection<Document>("categories"),
    products: db.collection<Document>("products"),
    orders: db.collection<Document>("orders"),
    payments: db.collection<Document>("payments"),
    reviews: db.collection<Document>("reviews"),
  };
}

async function ensureIndexes(db: Db) {
  try {
    // Products indexes for fast search, filtering, sorting, and seller queries
    const products = db.collection("products");
    await products.createIndex({
      name: "text",
      shortDescription: "text",
      fullDescription: "text",
      tags: "text",
    });
    await products.createIndex({ status: 1, categoryId: 1, price: 1 });
    await products.createIndex({ status: 1, totalSales: -1 });
    await products.createIndex({ status: 1, createdAt: -1 });
    await products.createIndex({ status: 1, averageRating: -1 });
    await products.createIndex({ sellerId: 1, status: 1 });
    await products.createIndex({ fileType: 1 });

    // Orders indexes for buyer & seller & admin queries
    const orders = db.collection("orders");
    await orders.createIndex({ buyerId: 1, createdAt: -1 });
    await orders.createIndex({ "items.sellerId": 1, paymentStatus: 1 });
    await orders.createIndex({ orderNumber: 1 }, { unique: true, sparse: true });
    await orders.createIndex({ paymentStatus: 1, createdAt: -1 });

    // Payments indexes
    const payments = db.collection("payments");
    await payments.createIndex({ transactionId: 1 });
    await payments.createIndex({ orderId: 1 });
    await payments.createIndex({ status: 1, createdAt: -1 });

    // Reviews indexes (one review per buyer per product)
    const reviews = db.collection("reviews");
    await reviews.createIndex({ productId: 1, buyerId: 1 }, { unique: true });
    await reviews.createIndex({ productId: 1, isRemoved: 1, createdAt: -1 });

    // Categories indexes
    const categories = db.collection("categories");
    await categories.createIndex({ slug: 1 }, { unique: true });
  } catch (err) {
    console.warn("Index creation warning:", (err as Error).message);
  }
}

export type CollectionMap = ReturnType<typeof getCollections>;
export type { Collection };
