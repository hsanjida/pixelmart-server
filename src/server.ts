import { env } from "./config/env.js";
import app, { ensureInitialized } from "./app.js";

if (!process.env.VERCEL) {
  ensureInitialized()
    .then(() => {
      app.listen(env.port, () => {
        console.log(`PixelMart server running on http://localhost:${env.port}`);
      });
    })
    .catch((error) => {
      console.error("Failed to start PixelMart server:", error);
      process.exit(1);
    });
}

export default app;
