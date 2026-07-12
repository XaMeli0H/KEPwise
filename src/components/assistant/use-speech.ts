"use client";
// Голосовой ввод через Web Speech API. Нет поддержки (Firefox) → supported=false,
// виджет прячет кнопку микрофона. Распознанный текст идёт в поле ввода —
// пользователь может поправить перед отправкой (важно на шумной улице).
import { useEffect, useRef, useState } from "react";

export const SPEECH_LANG: Record<string, string> = {
  de: "de-DE",
  ru: "ru-RU",
  ro: "ro-RO",
  en: "en-US",
  tr: "tr-TR",
  pl: "pl-PL",
};

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
};

function speechCtor(): (new () => SpeechRecognitionLike) | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
    | (new () => SpeechRecognitionLike)
    | undefined;
}

export function useSpeech(locale: string, onTranscript: (text: string) => void) {
  // supported виден только внутри открытой панели (после гидрации) — расхождения SSR нет.
  const [supported] = useState(() => Boolean(speechCtor()));
  const [listening, setListening] = useState(false);
  // Доступ к микрофону запрещён в браузере. На iOS повторный системный запрос
  // со страницы невозможен — показываем подсказку, как включить в настройках.
  const [denied, setDenied] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const cbRef = useRef(onTranscript);
  useEffect(() => {
    cbRef.current = onTranscript;
  });

  useEffect(() => {
    const Ctor = speechCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = SPEECH_LANG[locale] ?? "de-DE";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => {
      const text = Array.from(
        { length: e.results.length },
        (_, i) => e.results[i][0].transcript,
      ).join(" ");
      cbRef.current(text);
    };
    // Распознавание реально стартовало — значит, доступ к микрофону есть.
    rec.onstart = () => setDenied(false);
    rec.onend = () => setListening(false);
    rec.onerror = (e) => {
      if (e?.error === "not-allowed" || e?.error === "service-not-allowed") setDenied(true);
      setListening(false);
    };
    recRef.current = rec;
    return () => rec.abort();
  }, [locale]);

  function toggle() {
    const rec = recRef.current;
    if (!rec) return;
    if (listening) {
      rec.stop();
    } else {
      setListening(true);
      rec.start();
    }
  }

  /** Жёстко оборвать распознавание (при отправке): иначе поздние onresult
   *  заново заполняют поле уже после очистки. */
  function stop() {
    recRef.current?.abort();
    setListening(false);
  }

  return { supported, listening, denied, toggle, stop };
}

/** Озвучить текст браузерным TTS (бесплатно, без API). */
export function speak(text: string, locale: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = SPEECH_LANG[locale] ?? "de-DE";
  window.speechSynthesis.speak(u);
}
