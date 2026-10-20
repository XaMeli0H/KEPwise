"use client";

// Замок приложения (Face ID, iOS) — фоновая часть оболочки (app) без экрана.
// После входа по «запомнить на этом устройстве» (`pending`) включает замок и стирает
// отметку; «Выйти» на крышке замка завершает сессию. Вне приложения — ничего.
import { useEffect } from "react";
import { signOut } from "@/lib/actions/auth";
import { isNativeApp } from "@/lib/native/bridge";
import { clearPending, onLockSignOut, readPending, setLock } from "@/lib/native/biometric-client";

export function NativeLockBoot() {
  useEffect(() => {
    if (!isNativeApp()) return;
    let alive = true;
    let off: () => void = () => {};

    if (readPending()) {
      clearPending();
      void setLock(true);
    }
    void onLockSignOut(() => void signOut())
      .then((o) => {
        if (alive) off = o;
        else o();
      })
      .catch(() => undefined);

    return () => {
      alive = false;
      off();
    };
  }, []);

  return null;
}
