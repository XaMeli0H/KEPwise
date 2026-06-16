import { ImageResponse } from "next/og";
import { IconMark } from "@/lib/pwa/icon";

export function GET() {
  return new ImageResponse(<IconMark size={192} />, { width: 192, height: 192 });
}
