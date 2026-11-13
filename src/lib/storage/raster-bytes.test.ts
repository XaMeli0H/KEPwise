// Перед sharp — только JPEG, PNG и WebP по сигнатуре (проверка безопасности 12.11).
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { assertRasterBytes, rasterKind } from "./raster-bytes";
import { downscalePhoto, signaturePng } from "@/lib/reports/image-prep";

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');

describe("rasterKind", () => {
  it("узнаёт JPEG, PNG и WebP по первым байтам", async () => {
    const base = sharp({ create: { width: 4, height: 4, channels: 3, background: "#888" } });
    expect(rasterKind(await base.clone().jpeg().toBuffer())).toBe("jpeg");
    expect(rasterKind(await base.clone().png().toBuffer())).toBe("png");
    expect(rasterKind(await base.clone().webp().toBuffer())).toBe("webp");
  });

  it("не принимает SVG, GIF, TIFF, PDF, пустое и обрезанное", async () => {
    const base = sharp({ create: { width: 4, height: 4, channels: 3, background: "#888" } });
    const others = [
      SVG,
      await base.clone().gif().toBuffer(),
      await base.clone().tiff().toBuffer(),
      Buffer.from("RIFF\0\0\0\0WAVEfmt "),
      Buffer.from("%PDF-1.7"),
      Buffer.alloc(0),
      Buffer.from([0xff, 0xd8]),
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    ];
    for (const bytes of others) {
      expect(rasterKind(bytes)).toBeNull();
      expect(() => assertRasterBytes(bytes)).toThrow("unsupported image bytes");
    }
  });
});

describe("файл от человека под видом фото до разборщика SVG не доходит", () => {
  it("фото досье и подпись отказываются от SVG", async () => {
    await expect(downscalePhoto(SVG)).rejects.toThrow("unsupported image bytes");
    await expect(signaturePng(SVG)).rejects.toThrow("unsupported image bytes");
  });

  it("настоящее фото и подпись обрабатываются как раньше", async () => {
    const photo = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#456" } }).jpeg().toBuffer();
    const small = await sharp(await downscalePhoto(photo)).metadata();
    expect(small.format).toBe("jpeg");
    expect(small.width).toBe(1200);
    const sig = await sharp({ create: { width: 40, height: 20, channels: 4, background: "#0000" } }).png().toBuffer();
    expect((await sharp(await signaturePng(sig)).metadata()).format).toBe("png");
  });
});
