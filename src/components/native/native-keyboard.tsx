"use client";

import { useEffect } from "react";
import { isNativeApp, onNative } from "@/lib/native/bridge";

const FLAG = "data-keyboard";

/** Курсор стоит в поле ввода — клавиатура, скорее всего, открыта. */
function typing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
}

/**
 * Метка `data-keyboard` на <html>, пока в приложении открыта клавиатура.
 *
 * Оболочка сжимает страницу под клавиатуру, и всё, что прибито к низу, встаёт НАД ней:
 * нижнее меню и кнопка чата съедали около 100 pt, форме оставалась полоска, а найденная
 * в поиске карточка пряталась за меню (прогон на iPhone, 11.11). По метке globals.css
 * убирает их на время набора. В браузере клавиатура страницу не сжимает — там метки нет.
 */
export function NativeKeyboard() {
  useEffect(() => {
    if (!isNativeApp()) return;
    const root = document.documentElement;
    const show = () => root.setAttribute(FLAG, "");
    const hide = () => root.removeAttribute(FLAG);
    let gone = false;
    const offs: (() => void)[] = [];
    for (const [event, fn] of [["keyboardWillShow", show], ["keyboardWillHide", hide], ["keyboardDidHide", hide]] as const) {
      void onNative("Keyboard", event, fn).then((off) => (gone ? off() : offs.push(off)));
    }
    // Страховка: «клавиатура скрылась» может не прийти (приложение ушло в фон посреди
    // набора) — меню не должно пропасть насовсем. Курсор ушёл из поля — метку снимаем.
    let timer = 0;
    const onFocusOut = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!typing()) hide();
      }, 400);
    };
    document.addEventListener("focusout", onFocusOut);
    return () => {
      gone = true;
      for (const off of offs) off();
      window.clearTimeout(timer);
      document.removeEventListener("focusout", onFocusOut);
      hide();
    };
  }, []);
  return null;
}
