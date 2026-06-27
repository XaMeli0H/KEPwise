declare module "heic-convert" {
  interface HeicConvertOptions {
    buffer: Buffer | Uint8Array | ArrayBuffer;
    format: "JPEG" | "PNG";
    quality?: number; // 0..1
  }
  export default function heicConvert(options: HeicConvertOptions): Promise<ArrayBuffer>;
}
