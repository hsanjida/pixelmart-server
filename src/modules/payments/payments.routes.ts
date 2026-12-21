import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { env } from "../../config/env.js";
import { getCollections } from "../../config/db.js";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { validateCouponCode } from "../orders/orders.routes.js";

const router = Router();

function getStripeClient(): Stripe | null {
  if (!env.stripeSecretKey || env.stripeSecretKey.includes("your_stripe")) {
    return null;
  }
  return new Stripe(env.stripeSecretKey);
}

// Create Stripe Checkout Session & Pending Order
router.post("/create-checkout-session", verifyToken, async (req: Request, res: Response) => {
  try {
    const stripe = getStripeClient();
    if (!stripe) {
      return res.status(503).json({
        success: false,
        message:
          "Stripe is not configured on the server. Please add a valid STRIPE_SECRET_KEY in pixelmart-server/.env.",
      });
    }

    const { productIds, couponCode } = req.body as {
      productIds: string[];
      couponCode?: string;
    };
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return res.status(400).json({ success: false, message: "No products provided." });
    }

    const validIds = productIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const { products, orders } = getCollections();
    const foundProducts = await products
      .find({ _id: { $in: validIds }, status: "Approved" })
      .toArray();

    if (foundProducts.length === 0) {
      return res.status(404).json({ success: false, message: "No approved products found." });
    }

    // Prevent buying own products
    const ownProduct = foundProducts.find((p) => p.sellerId === req.user!.id);
    if (ownProduct) {
      return res.status(400).json({
        success: false,
        message: `You cannot purchase your own product (${ownProduct.name}).`,
      });
    }

    let subtotal = 0;
    let effectiveSubtotal = 0;
    const orderItems = foundProducts.map((p) => {
      const regular = Number(p.price);
      const effective = Number(p.discountPrice || p.price);
      subtotal += regular;
      effectiveSubtotal += effective;
      return {
        productId: p._id.toString(),
        name: p.name,
        thumbnail: p.thumbnail,
        sellerId: p.sellerId,
        sellerName: p.sellerName,
        price: effective,
        regularPrice: regular,
        quantity: 1,
        fileType: p.fileType,
        fileSize: p.fileSize,
      };
    });

    let couponDiscount = 0;
    let appliedCouponCode = "";
    if (couponCode) {
      const cRes = await validateCouponCode(couponCode, effectiveSubtotal, req.user!.id);
      if (!cRes.valid) {
        return res.status(400).json({ success: false, message: cRes.message });
      }
      couponDiscount = cRes.discount;
      appliedCouponCode = couponCode.trim().toUpperCase();
    }

    const finalAmount = Math.max(0.5, Math.round((effectiveSubtotal - couponDiscount) * 100) / 100);
    const orderNumber = `PM-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

    const orderDoc = {
      orderNumber,
      buyerId: req.user!.id,
      buyerName: req.user!.name,
      buyerEmail: req.user!.email,
      items: orderItems,
      subtotal: Math.round(subtotal * 100) / 100,
      discountAmount: Math.round((subtotal - finalAmount) * 100) / 100,
      couponCode: appliedCouponCode,
      totalAmount: finalAmount,
      paymentStatus: "Pending",
      orderStatus: "Pending",
      paymentGateway: "Stripe",
      stripeSessionId: "",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const orderResult = await orders.insertOne(orderDoc);
    const orderId = orderResult.insertedId.toString();

    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
      {
        price_data: {
          currency: "usd",
          product_data: {
            name:
              orderItems.length === 1
                ? orderItems[0].name
                : `PixelMart Order (${orderItems.length} digital assets)`,
            description: orderItems.map((i) => i.name).join(", "),
          },
          unit_amount: Math.round(finalAmount * 100),
        },
        quantity: 1,
      },
    ];

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: req.user!.email,
      line_items: lineItems,
      metadata: {
        orderId,
        buyerId: req.user!.id,
        couponCode: appliedCouponCode,
      },
      success_url: `${env.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}&order_id=${orderId}`,
      cancel_url: `${env.clientUrl}/payment/cancelled?order_id=${orderId}`,
    });

    await orders.updateOne(
      { _id: orderResult.insertedId },
      { $set: { stripeSessionId: session.id } }
    );

    return res.json({
      success: true,
      url: session.url,
      sessionId: session.id,
      orderId,
    });
  } catch (error) {
    console.error("Stripe checkout error:", error);
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

// Verify Stripe Session after redirect to /payment/success
router.post("/verify-session", verifyToken, async (req: Request, res: Response) => {
  try {
    const stripe = getStripeClient();
    if (!stripe) {
      return res.status(503).json({ success: false, message: "Stripe not configured." });
    }

    const { sessionId } = req.body;
    if (!sessionId) {
      return res.status(400).json({ success: false, message: "sessionId is required." });
    }

    const session = await stripe.checkout.sessions.retrieve(String(sessionId));
    const orderId = session.metadata?.orderId;

    if (!orderId || !ObjectId.isValid(orderId)) {
      return res.status(400).json({ success: false, message: "Invalid order metadata." });
    }

    const { orders, payments, products, users } = getCollections();
    const order = await orders.findOne({ _id: new ObjectId(orderId) });
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found." });
    }

    if (order.buyerId !== req.user!.id && req.user!.role !== "Admin") {
      return res.status(403).json({ success: false, message: "Forbidden." });
    }

    if (session.payment_status !== "paid") {
      await orders.updateOne(
        { _id: new ObjectId(orderId) },
        { $set: { paymentStatus: "Failed", orderStatus: "Failed", updatedAt: new Date() } }
      );
      return res.status(400).json({
        success: false,
        message: "Payment was not completed.",
      });
    }

    // Idempotent check: if already Paid, return order directly
    if (order.paymentStatus !== "Paid") {
      await orders.updateOne(
        { _id: new ObjectId(orderId) },
        {
          $set: {
            paymentStatus: "Paid",
            orderStatus: "Completed",
            updatedAt: new Date(),
          },
        }
      );

      const transactionId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.id;

      await payments.insertOne({
        transactionId,
        orderId,
        orderNumber: order.orderNumber,
        buyerId: order.buyerId,
        buyerName: order.buyerName,
        buyerEmail: order.buyerEmail,
        gateway: "Stripe",
        amount: order.totalAmount,
        currency: (session.currency || "usd").toUpperCase(),
        status: "Verified",
        validationDetails: {
          sessionId: session.id,
          paymentStatus: session.payment_status,
          customerEmail: session.customer_details?.email || order.buyerEmail,
        },
        validatedAt: new Date(),
        createdAt: new Date(),
      });

      // Increment totalSales for each purchased product
      for (const item of order.items || []) {
        if (ObjectId.isValid(String(item.productId))) {
          await products.updateOne(
            { _id: new ObjectId(String(item.productId)) },
            { $inc: { totalSales: 1 } }
          );
        }
      }

      // Mark coupon usage if applied
      if (order.couponCode) {
        await users.updateOne(
          { role: "Admin", "coupons.code": order.couponCode },
          {
            $inc: { "coupons.$.usedCount": 1 },
            $addToSet: { "coupons.$.usedBy": order.buyerId },
          }
        );
      }
    }

    const updatedOrder = await orders.findOne({ _id: new ObjectId(orderId) });
    return res.json({ success: true, data: updatedOrder });
  } catch (error) {
    console.error("Verify session error:", error);
    return res.status(500).json({ success: false, message: (error as Error).message });
  }
});

export default router;
