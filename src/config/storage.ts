import path from "path";
import fs from "fs";
import os from "os";

export function getPrivateUploadDir(): string {
  const dir = process.env.VERCEL
    ? path.join(os.tmpdir(), "pixelmart-uploads", "private")
    : path.resolve(process.cwd(), "uploads", "private");

  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    console.warn("Could not create upload dir:", (err as Error).message);
  }
  return dir;
}
