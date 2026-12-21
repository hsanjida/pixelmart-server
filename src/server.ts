import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { initAuth } from "./config/auth.js";
import { createApp } from "./app.js";

async function bootstrap() {
  try {
    const db = await connectDB();
    initAuth(db);

    const app = createApp();
    app.listen(env.port, () => {
      console.log(`PixelMart server running on http://localhost:${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start PixelMart server:", error);
    process.exit(1);
  }
}

bootstrap();
