// Сторож разметки по находкам ночного аудита 27.09 (автопарк, ДТП, мастерская).
//
// Эти правила живут в серверных компонентах, которые тест не отрисует без базы и
// сессии, а ломаются они тихо: кнопка, обещающая то, чего права не дадут, не
// роняет ни сборку, ни типы. Поэтому сторожим сам текст файлов — узко, по одной
// находке на проверку, с причиной в сообщении.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const card = read("src/app/(app)/fleet/[id]/page.tsx");

describe("карточка машины", () => {
  it("M2 (Веркштат, 11.10): формы поломки в карточке нет; ремонт заводят из «⋯» по repairMenuRights", () => {
    // Раньше форма поломки требовала «Мастерская» И «Автопарк» (F-R1). Теперь ремонт ведёт Веркштат, а из
    // карточки его заводят шторкой: «Мастерская» по фирме ИЛИ «Автопарк»; статус в ремонте держит база.
    expect(card).not.toMatch(/RepairForm|breakdownReport|breakdown=1/);
    expect(card).toMatch(/repairMenuRights\(/);
    expect(card).toMatch(/workshopEdit: rights\.edit/);
    expect(card).toMatch(/fleetEdit: canEditFleetRight/);
    expect(card).toMatch(/canAddRepair=\{canAddRepair\}/);
  });

  it("M3 (Веркштат, 11.10): карточка не читает ремонты таблицей — только функции базы, вкладки ремонтов нет", () => {
    // Человек с одним «Автопарком» таблицу `repairs` не читает (RLS): блок и история идут через rpc,
    // которые без права отдают пусто, а не «ремонтов нет» по ошибке.
    expect(card).not.toMatch(/from\("repairs"\)/);
    // Адрес `?tab=repairs` остаётся только редиректом на карточку без параметра.
    expect(card).not.toMatch(/tab === "repairs" &&|getVehicleRepairs\(/);
    expect(card).toMatch(/sp\.tab === "repairs" \|\| sp\.breakdown !== undefined\) \{/);
    expect(card).toMatch(/redirect\(qs \? `\/fleet\/\$\{id\}\?\$\{qs\}` : `\/fleet\/\$\{id\}`\)/);
    expect(card).toMatch(/getVehicleOpenRepairs\(id\)/);
    expect(read("src/lib/fleet/history.ts")).not.toMatch(/from\("repairs"\)/);
  });

  it("M9: зависимое от машины грузится одной волной, без ступеней", () => {
    // Раньше: полисы, передачи, история и фото водителя ждали друг друга по очереди.
    expect(card).not.toMatch(/const handovers = await getHandoverHistory/);
    expect(card).not.toMatch(/const history = tab === "vehicle" \? await/);
    expect(card).not.toMatch(/const \{ data: policyRows \} = canSeeInsurance\s*\?\s*await/);
  });

  it("L2: архивная машина — с плашкой и без правок статуса, поломки и задач", () => {
    expect(card).toMatch(/const canEditFleet = canEditFleetRight && !v\.is_archived/);
    expect(card).toMatch(/archivedLabel/);
  });

  it("L3: пункты «Обход» и «История» — по своим правам", () => {
    expect(card).toMatch(/canSeeHistory=\{isAdmin\(session\) \|\| hasModuleAccess\(session, "fleet"\)\}/);
    const menu = read("src/components/fleet/vehicle-actions-menu.tsx");
    expect(menu).toMatch(/canSeeInspection && \(/);
    expect(menu).toMatch(/canSeeHistory && \(/);
  });
});

describe("архив автопарка (M4)", () => {
  it("«Вернуть в парк» — только с правом записи, отказ показывается", () => {
    const list = read("src/app/(app)/fleet/page.tsx");
    expect(list).toMatch(/canRestore=\{canEdit\}/);
    const actions = read("src/components/fleet/archived-vehicle-actions.tsx");
    expect(actions).toMatch(/canRestore && \(/);
    expect(actions).toMatch(/if \(!r\.ok\) setError\(tError\(r\.error\)\)/);
    expect(actions, "alert() ломал экран на телефоне и не переводился").not.toMatch(/alert\(/);
  });
});

describe("мастерская", () => {
  it("M5: «Ремонты» ведут на /workshop/repairs, который мастер без автопарка может открыть", () => {
    const hub = read("src/app/(app)/workshop/page.tsx");
    expect(hub).not.toMatch(/href="\/fleet"/);
    const board = read("src/components/workshop/service-plan-board.tsx");
    // В автопарк доска регламента ведёт только того, кого туда пустят (/qa 11.10: кнопка
    // «Автопарк» вела в список ремонтов — по кругу). Безусловной ссылки быть не должно.
    expect(board.match(/href="\/fleet"/g) ?? []).toHaveLength(1);
    expect(board).toMatch(/\{canOpenFleet && \(\s*<Link\s+href="\/fleet"/);
    expect(hub).toMatch(/href="\/workshop\/repairs"/);
    const repairs = read("src/app/(app)/workshop/repairs/page.tsx");
    expect(repairs).toMatch(/workshopPageRights\(/);
  });

  it("M4: карточка оборудования не пишет «пройден» по проверке с замечаниями", () => {
    const eq = read("src/components/workshop/equipment-section.tsx");
    expect(eq).toMatch(/eq\.uvv\.lastPassedOn/);
    expect(eq).not.toMatch(/wsUvvPassedOn", \{ date: formatDate\(eq\.lastCheck\.checked_on/);
    const rem = read("src/lib/reminders/query.ts");
    expect(rem).toMatch(/wsUvvState\(/);
  });

  it("M7: остатки и проверки — страницами", () => {
    const q = read("src/lib/workshop/query.ts");
    expect(q).toMatch(/readAll\(\(from, to\) =>\s*supabase\s*\.from\("workshop_movements"\)\s*\.select\("id, item_id, kind/);
    expect(q).toMatch(/readAll\(\(from, to\) =>\s*supabase\s*\.from\("workshop_equipment_checks"\)/);
  });
});

describe("ДТП и штрафы (M6)", () => {
  it("файлы штрафа и Unfallbericht подписываются служебным ключом после гарда", () => {
    expect(read("src/app/(app)/incidents/fines/[id]/page.tsx")).toMatch(/incidentsFileUrls\(\s*session,\s*"fines"/);
    const acc = read("src/app/(app)/incidents/accidents/[id]/page.tsx");
    expect(acc).toMatch(/incidentsFileUrls\(session, "accidents", acc\.id/);
    expect(acc).not.toMatch(/getSignedUrls\(STORAGE_BUCKETS\.documents, acc\.report_path/);
  });
});
