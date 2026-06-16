import { ImageResponse } from "next/og";
import { IconMark } from "@/lib/pwa/icon";

// Smaller glyph keeps the "K" inside the maskable safe zone (Android crops to a
// circle/rounded shape); the dark background fills the whole canvas.
export const revalidate = 86400;

export function GET() {
  return new ImageResponse(<IconMark size={512} glyphScale={0.38} />, {
    width: 512,
    height: 512,
  });
}
