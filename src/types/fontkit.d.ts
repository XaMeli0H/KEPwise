// fontkit (движок шрифтов react-pdf) своих типов не несёт. Здесь — только то, чем
// пользуются глифы эскизов досье (src/lib/reports/render/text-paths.ts).
declare module "fontkit" {
  export interface FontkitPath {
    toSVG(): string;
  }
  export interface FontkitGlyph {
    path: FontkitPath;
  }
  export interface FontkitGlyphPosition {
    xAdvance: number;
    yAdvance: number;
    xOffset: number;
    yOffset: number;
  }
  export interface FontkitGlyphRun {
    glyphs: FontkitGlyph[];
    positions: FontkitGlyphPosition[];
  }
  export interface FontkitFont {
    unitsPerEm: number;
    capHeight: number;
    layout(text: string): FontkitGlyphRun;
  }
  export function create(buffer: Buffer): FontkitFont;
}
