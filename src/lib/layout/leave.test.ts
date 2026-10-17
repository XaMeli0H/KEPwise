import { describe, expect, it } from "vitest";
import { canStepBack, closeMove } from "./leave";

const origin = "https://kepwise.de";

describe("canStepBack — есть ли куда вернуться, не уходя из приложения", () => {
  it("запись под текущей — наша страница: шаг назад", () => {
    expect(canStepBack({ length: 3, origin, previousUrl: `${origin}/workshop/repairs?stage=new` })).toBe(true);
  });

  it("под текущей — экран входа (пришли по ссылке из письма через /login): шага назад нет", () => {
    expect(canStepBack({ length: 3, origin, previousUrl: `${origin}/login?next=%2Fworkshop%2Frepairs%2F1` })).toBe(false);
    expect(canStepBack({ length: 3, origin, previousUrl: `${origin}/login/2fa` })).toBe(false);
  });

  it("под текущей — другой сайт или запись неизвестна (null): шага назад нет", () => {
    expect(canStepBack({ length: 3, origin, previousUrl: "https://mail.example.com/inbox" })).toBe(false);
    expect(canStepBack({ length: 3, origin, previousUrl: null, canGoBack: true })).toBe(false);
  });

  it("/logins-report — не экран входа", () => {
    expect(canStepBack({ length: 2, origin, previousUrl: `${origin}/logins-report` })).toBe(true);
  });

  it("без списка записей — по canGoBack, затем по длине истории", () => {
    expect(canStepBack({ length: 5, origin, canGoBack: false })).toBe(false);
    expect(canStepBack({ length: 1, origin, canGoBack: true })).toBe(true);
    expect(canStepBack({ length: 1, origin })).toBe(false);
    expect(canStepBack({ length: 2, origin })).toBe(true);
  });
});

describe("closeMove — закрыть экран шагом назад, а не новым адресом", () => {
  // replace на экран под формой оставлял в истории два одинаковых экрана подряд:
  // первое «назад» после закрытия формы «не работало» (ремонты, 16.10–17.10).
  it("история есть — шаг назад", () => expect(closeMove(true)).toBe("back"));
  it("истории нет (форма по ссылке из письма) — замена адреса", () => expect(closeMove(false)).toBe("replace"));
});
