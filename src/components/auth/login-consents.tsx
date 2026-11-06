"use client";

// Две галочки экрана входа (05.11): AVV и политика — обязательная, как была; согласие на ИИ —
// отдельная и необязательная (ст. 7(2) и 7(4) DSGVO: согласие нельзя прятать в общую галочку
// и делать условием входа; Apple 5.1.2(i) — провайдер назван, разрешение явное).
// Обе запоминаются ПО ПОЧТЕ (src/lib/auth/consent-memory.ts): та же почта — галочки стоят.
//
// Галочки НЕ управляются состоянием React: вход по Face ID (biometric-login-block) ставит
// `consent.checked = true` прямо в форме и ждёт Turnstile — перерисовка управляемой галочки
// сбросила бы её, и `required` не пустил бы форму. Память тоже ставит галочки в DOM.
import { useEffect, useRef, type ReactNode } from "react";
import { recallConsents, rememberConsents } from "@/lib/auth/consent-memory";

export function LoginConsents({ avvLabel, aiLabel }: { avvLabel: ReactNode; aiLabel: ReactNode }) {
  const avvRef = useRef<HTMLInputElement>(null);
  const aiRef = useRef<HTMLInputElement>(null);
  // "1" — галочку ИИ поставила память, а человек её в этот раз не трогал: сервер тогда не
  // возвращает согласие, отозванное в профиле.
  const aiAutoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = document.getElementById("email") as HTMLInputElement | null;
    const form = input?.form;
    const avv = avvRef.current;
    const ai = aiRef.current;
    const aiAuto = aiAutoRef.current;
    if (!input || !form || !avv || !ai || !aiAuto) return;
    const touched = { avv: false, ai: false };
    let seq = 0;
    const recall = async () => {
      const mine = ++seq;
      const r = await recallConsents(input.value);
      if (mine !== seq) return; // почту успели поменять — ответ устарел
      // Чего человек уже коснулся сам, память не перебивает.
      if (!touched.avv) avv.checked = Boolean(r?.avv);
      if (!touched.ai) {
        ai.checked = Boolean(r?.ai);
        aiAuto.value = r?.ai ? "1" : "0";
      }
    };
    const onAvv = () => { touched.avv = true; };
    const onAi = () => { touched.ai = true; aiAuto.value = "0"; };
    // Запоминаем на отправке: только то, с чем человек действительно вошёл.
    const save = () => void rememberConsents(input.value, { avv: avv.checked, ai: ai.checked });
    // Автозаполнение браузера и связки ключей у части браузеров не даёт события input —
    // слушаем и change, и смотрим сразу при открытии.
    void recall();
    input.addEventListener("input", recall);
    input.addEventListener("change", recall);
    avv.addEventListener("change", onAvv);
    ai.addEventListener("change", onAi);
    form.addEventListener("submit", save);
    return () => {
      input.removeEventListener("input", recall);
      input.removeEventListener("change", recall);
      avv.removeEventListener("change", onAvv);
      ai.removeEventListener("change", onAi);
      form.removeEventListener("submit", save);
    };
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input ref={avvRef} type="checkbox" name="consent" required className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{avvLabel}</span>
      </label>
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input ref={aiRef} type="checkbox" name="aiConsent" className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{aiLabel}</span>
      </label>
      <input ref={aiAutoRef} type="hidden" name="aiAuto" defaultValue="0" />
    </div>
  );
}
