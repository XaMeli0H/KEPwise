"use client";
// Плавающий ассистент: кнопка над таб-баром → компактная панель. Разговор живёт
// в sessionStorage вкладки. Ответы приходят из /api/assistant; запись в БД —
// только через карточку-подтверждение (ProposalCard).
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { useSpeech, speak } from "./use-speech";
import { ProposalCard, type ProposalOutcome } from "./proposal-card";
import type { AssistantProposal, ChatMessage } from "@/lib/assistant/chat-types";

type Entry =
  | { kind: "msg"; role: "user" | "assistant"; text: string }
  | { kind: "proposal"; proposal: AssistantProposal };

const STORE_KEY = "kepwise-assistant-v1";

export function AssistantWidget() {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // Ленивая загрузка из sessionStorage: содержимое рендерится только в открытой
  // панели (после гидрации), расхождения SSR/клиент не возникает.
  const [entries, setEntries] = useState<Entry[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = sessionStorage.getItem(STORE_KEY);
      return raw ? (JSON.parse(raw) as Entry[]) : [];
    } catch {
      return []; // приватный режим — начинаем с пустого
    }
  });
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const { supported, listening, toggle } = useSpeech(locale, setInput);
  useEffect(() => {
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify(entries));
    } catch {
      /* ignore */
    }
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [entries]);

  function historyFor(list: Entry[]): ChatMessage[] {
    return list
      .map((e): ChatMessage | null =>
        e.kind === "msg" ? { role: e.role, content: e.text } : null,
      )
      .filter((m): m is ChatMessage => m !== null);
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    const next: Entry[] = [...entries, { kind: "msg", role: "user", text: clean }];
    setEntries(next);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ history: historyFor(next), path: pathname }),
      });
      const data = await res.json().catch(() => ({ error: "failed" }));
      if (!res.ok || data.error) {
        const key = data.error === "ai_limit_reached" ? "assistLimit" : "assistError";
        setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text: t(key) }]);
        return;
      }
      setEntries((cur) => [
        ...cur,
        ...(data.reply
          ? [{ kind: "msg", role: "assistant", text: data.reply } as Entry]
          : []),
        ...(data.proposals as AssistantProposal[]).map(
          (p): Entry => ({ kind: "proposal", proposal: p }),
        ),
      ]);
    } catch {
      setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text: t("assistError") }]);
    } finally {
      setBusy(false);
    }
  }

  function onProposalDone(outcome: ProposalOutcome) {
    // Исход возвращаем в разговор — на следующем ходу ассистент его видит.
    const text =
      outcome === "saved"
        ? `✓ ${t("assistSaved")}`
        : outcome === "failed"
          ? t("error")
          : t("assistCancelled");
    setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text }]);
  }

  return (
    <>
      {/* Плавающая кнопка: в колонке приложения, над таб-баром */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-lg">
        <button
          type="button"
          aria-label={t("assistTitle")}
          onClick={() => setOpen((v) => !v)}
          className="pointer-events-auto absolute bottom-24 right-4 flex size-12 items-center justify-center rounded-full bg-accent text-xl text-accent-foreground shadow-lg transition-transform active:scale-90"
        >
          {open ? "✕" : "🎙"}
        </button>
      </div>

      {open && (
        <div className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-lg px-2 pb-40">
          <div className="flex max-h-[60dvh] min-h-64 flex-col rounded-2xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-4 py-2">
              <p className="text-sm font-semibold">🤖 {t("assistTitle")}</p>
              <button
                type="button"
                onClick={() => setEntries([])}
                className="text-xs text-muted-foreground hover:underline"
              >
                {t("assistNewChat")}
              </button>
            </div>
            <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto p-3">
              {entries.length === 0 && (
                <p className="text-xs text-muted-foreground">{t("assistHint")}</p>
              )}
              {entries.map((e, i) =>
                e.kind === "msg" ? (
                  <div
                    key={i}
                    className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${
                      e.role === "user" ? "ml-auto bg-accent/15" : "bg-muted"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{e.text}</p>
                    {e.role === "assistant" && e.text.length > 1 && (
                      <button
                        type="button"
                        aria-label={t("assistSpeak")}
                        onClick={() => speak(e.text, locale)}
                        className="mt-1 text-xs text-muted-foreground hover:text-foreground"
                      >
                        🔊
                      </button>
                    )}
                  </div>
                ) : (
                  <ProposalCard key={e.proposal.id} proposal={e.proposal} onDone={onProposalDone} />
                ),
              )}
              {busy && <p className="animate-pulse text-xs text-muted-foreground">…</p>}
            </div>
            <div className="flex items-center gap-2 border-t border-border p-2">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") send(input);
                }}
                placeholder={t("assistPlaceholder")}
                className="min-h-11 w-full min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm"
              />
              {supported && (
                <button
                  type="button"
                  onClick={toggle}
                  aria-label="🎤"
                  className={`flex size-11 shrink-0 items-center justify-center rounded-xl text-lg ${
                    listening ? "animate-pulse bg-danger/15" : "bg-muted"
                  }`}
                >
                  🎤
                </button>
              )}
              <button
                type="button"
                disabled={busy || !input.trim()}
                onClick={() => send(input)}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground disabled:opacity-50"
              >
                ➤
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
