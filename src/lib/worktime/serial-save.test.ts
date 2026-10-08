import { describe, expect, it } from "vitest";
import { createSerialSave } from "./serial-save";

/** Запись, которую тест завершает руками. */
function controlled() {
  const calls: { value: string; resolve: (ok: boolean) => void }[] = [];
  const save = (value: string) => new Promise<boolean>((resolve) => calls.push({ value, resolve }));
  return { calls, save };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("createSerialSave", () => {
  it("вторая подача во время записи сохраняется после неё, а не теряется", async () => {
    const { calls, save } = controlled();
    const submit = createSerialSave(save);
    const first = submit("100");
    void submit("200");
    expect(calls.map((c) => c.value)).toEqual(["100"]);
    calls[0].resolve(true);
    await tick();
    expect(calls.map((c) => c.value)).toEqual(["100", "200"]);
    calls[1].resolve(true);
    await first;
  });

  it("из нескольких подач за время записи сохраняется последняя", async () => {
    const { calls, save } = controlled();
    const submit = createSerialSave(save);
    const first = submit("100");
    void submit("200");
    void submit("300");
    calls[0].resolve(true);
    await tick();
    expect(calls.map((c) => c.value)).toEqual(["100", "300"]);
    calls[1].resolve(true);
    await first;
  });

  it("неудачная запись сбрасывает очередь; следующая подача идёт сразу", async () => {
    const { calls, save } = controlled();
    const submit = createSerialSave(save);
    const first = submit("100");
    void submit("200");
    calls[0].resolve(false);
    await first;
    expect(calls.map((c) => c.value)).toEqual(["100"]);
    const again = submit("200");
    expect(calls.map((c) => c.value)).toEqual(["100", "200"]);
    calls[1].resolve(true);
    await again;
  });

  it("исключение в записи не блокирует следующие подачи", async () => {
    let n = 0;
    const submit = createSerialSave(async () => {
      n += 1;
      if (n === 1) throw new Error("network");
      return true;
    });
    await expect(submit("1")).rejects.toThrow("network");
    await submit("2");
    expect(n).toBe(2);
  });
});
