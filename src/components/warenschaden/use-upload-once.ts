"use client";

// Загрузка файлов в бакет один раз на выбор: action отказал, человек поправил поле
// (тип бумаги, причину) и жмёт снова — те же файлы второй раз не грузятся. Сравнение —
// по самим `File`, а не по массиву-обёртке: обёртка пересобирается при каждой правке.
import { useRef } from "react";
import { uploadWarenschadenFiles } from "@/lib/warenschaden/upload";
import { sameFiles } from "@/lib/warenschaden/form";

export function useUploadOnce(orgId: string) {
  const done = useRef<{ files: File[]; paths: string[] } | null>(null);
  return async (files: readonly File[]): Promise<string[]> => {
    if (!files.length) return [];
    if (done.current && sameFiles(done.current.files, files)) return done.current.paths;
    const paths = await uploadWarenschadenFiles(orgId, files);
    done.current = { files: [...files], paths };
    return paths;
  };
}
