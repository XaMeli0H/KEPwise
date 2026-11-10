// src/lib/demo/year/chat.ts — часть «год работы»: чат компании.
//
// Зачем: пустой чат с шестью объявлениями выглядит как «им не о чем говорить». Часть владеет
// ВСЕМ чатом фирмы: стирает его и пишет ~3 недели рабочих дней — пары коротких реплик между
// диспетчером, механиком, бухгалтером, водителями и владельцем (рампы, фургоны, сканеры, погода,
// обмен выходными, день рождения, «спасибо»). Сегодняшнее утро — ровно переписка CHAT_SCRIPT
// (она же снимается на скриншоты, текст с wrapper-слоя перенесён сюда без изменений).
//
// Что соблюдаем:
//  * авторы — только люди с входом (`ctx.userByName`); в сегодняшней переписке Stefan выдаёт
//    запасной сканер Elif, а Mihai сообщает о царапине на сдвижной двери — вчерашняя история
//    этому не противоречит (вчера: Rampe 3 закрывают, {shopPlate} едет на тормоза);
//  * сообщение сегодняшнего дня попадает в чат, только когда его время уже наступило;
//  * ничего из будущего; история лежит в окне хранения фирмы (`chat_retention_months`);
//  * вложения — как их кладёт приложение: бакет `chat`, `<компания>/<автор>/<имя>.jpg`,
//    строка в `company_chat_attachments` (+ `attachment_count`); нет файла (`scenes/…` пока null) —
//    сообщение остаётся текстом без обещания «Foto»;
//  * правка и удаление — как в `chat_edit_message` / `chat_delete_message`: `edited_at` +
//    событие `edit`; у удалённого `body=null`, `delete_kind='author'`, вложений и реакций нет;
//  * `company_chat_message_events` только пополняется (триггер) — при повторном запуске
//    события прежних сообщений остаются «сиротами» (message_id=null): в ленту они не попадают.
import { addDaysIso } from "@/lib/marktzugang/dates";
import { insertRows, must, type YearCtx, type YearPartSummary } from "./context";
import { chatWorkday, zonedInstant } from "./time";

type Who = "T" | "K" | "S" | "O" | "M" | "E" | "N";
const NAME: Record<Who, string> = {
  T: "Thomas Brandt",
  K: "Katharina Beck",
  S: "Stefan Richter",
  O: "Olena Kravets",
  M: "Mihai Ionescu",
  E: "Elif Şahin",
  N: "Minh Nguyen",
};

interface Msg {
  t: string; // ЧЧ:ММ по поясу фирмы
  by: Who;
  text: string;
  /** Реакции: «👍:E,M|🙌:T». */
  re?: string;
  /** Фото: ключ файла, имя в ленте и текст, если файла нет. */
  img?: { asset: string; name: string; noPhotoText: string };
  /** Показать как исправленное: сообщение хранится в итоговом виде, правка — событие `edit`. */
  edited?: boolean;
  /** Показать как удалённое автором. */
  deleted?: boolean;
}
const m = (t: string, by: Who, text: string, rest: Partial<Msg> = {}): Msg => ({ t, by, text, ...rest });

// ── Сегодняшнее утро (текст из scripts/showcase/layer.ts, CHAT_SCRIPT) ──
// {plate} — машина Mihai, {shopPlate} — машина в мастерской.
const TODAY_SCRIPT: Msg[] = [
  m("05:48", "K", "Guten Morgen zusammen! Rampe 3 ist heute gesperrt — bitte an Rampe 4 und 5 laden."),
  m("05:55", "M", "Morgen! Stehe an Rampe 4, {plate} ist beladen. Abfahrtkontrolle erledigt ✅"),
  m("06:02", "E", "Bei mir fehlt der Handscanner im Fahrzeug. Gibt es einen Ersatz?"),
  m("06:04", "S", "Ersatzscanner liegt in der Werkstatt, Fach 2. Ich trage ihn im Inventar auf dich ein."),
  m("06:20", "E", "Hab ihn, danke! 👍"),
  m("06:41", "T", "Heute ist starker Regen angesagt: Pakete bitte trocken zustellen, nichts draußen abstellen."),
  m("07:15", "N", "Baustelle auf der Heerstraße stadtauswärts — plant 15 Minuten mehr ein."),
  m("08:30", "S", "{shopPlate} ist fertig: Bremsen vorn neu, Probefahrt gemacht. Steht ab 12 Uhr wieder bereit."),
  m("09:12", "K", "Super, danke Stefan! Der Wagen ist ab morgen wieder im Wochenplan."),
  m("10:45", "M", "Kleiner Kratzer an der Schiebetür rechts — Foto und Meldung sind in KEPwise."),
  m("11:05", "K", "Gesehen, danke. Steht schon im Übergabeprotokoll, also nicht deiner."),
  m("13:20", "O", "Erinnerung: Wer nächste Woche Urlaub hat, gibt bitte vorher die Tankkarte bei mir ab."),
  m("14:32", "T", "Trotz Regen alles pünktlich raus. Starke Leistung, danke euch! 🙌"),
];

// ── Vorherige Arbeitstage, ältester zuerst (15 Tage) ──
const HISTORY: Msg[][] = [
  // 1
  [
    m("06:05", "K", "Guten Morgen! Heute Nebel bis gegen neun, bitte vorsichtig fahren und Licht an."),
    m("06:41", "N", "Morgen! Wer hat meine Rollwagen mitgenommen? 😄"),
    m("06:44", "M", "Nicht ich, bei mir stehen nur meine drei."),
    m("06:50", "E", "Die stehen hinten bei Rampe 5, hab sie versehentlich dorthin gezogen. Sorry Minh!"),
    m("06:51", "N", "Alles gut, danke 👍"),
    m("11:20", "S", "Reifendruck bitte bei allen Sprintern prüfen, seit dem Radwechsel zickt bei einem die Anzeige."),
    m("13:05", "O", "Tankkarten-Abrechnung für den letzten Monat ist durch. Wenn bei euch eine Buchung falsch aussieht, bitte bis Freitag melden."),
    m("16:30", "T", "Danke für den guten Tag. Morgen bitte pünktlich zur Beladung.", { re: "👍:K,S" }),
  ],
  // 2
  [
    m("05:50", "K", "Rampe 1 ist bis zehn Uhr wegen Reinigung gesperrt, bitte auf Rampe 2 und 3 ausweichen."),
    m("06:15", "M", "Verstanden 👍"),
    m("07:30", "N", "Die roten Spanngurte sind alle, hab neue aus dem Lager geholt. Fach 4 ist jetzt leer."),
    m("07:45", "S", "Nachschub kommt am Donnerstag, ich bestelle heute noch."),
    m("12:10", "E", "Kurze Pause an der Tankstelle Heerstraße. Kaffee geht auf mich, wenn jemand mitkommt ☕"),
    m("12:12", "M", "Bin in zehn Minuten da!"),
    m("15:40", "K", "Morgen Frühschicht für alle bitte: Die Lieferung vom Großkunden kommt schon um 5:30."),
    m("15:42", "N", "Alles klar.", { re: "👍:K" }),
  ],
  // 3
  [
    m("05:40", "T", "Guten Morgen zusammen. Die Abfahrtkontrolle gibt es jetzt auch als Erinnerung in KEPwise — bitte vor jeder Tour machen, dauert nur ein paar Minuten."),
    m("06:10", "E", "Mach ich! Geht mit dem Handy bei mir ziemlich zügig."),
    m("08:50", "N", "Für meine Tour sind heute zu viele Pakete Richtung Heerstraße. Katharina, kannst du schauen?"),
    m("09:05", "K", "Ich schau, Minh. Ich nehme zwei Stopps raus und gebe sie an Mihai."),
    m("09:07", "M", "Passt, kein Problem."),
    m("13:30", "S", "Der Ersatzscanner, den ich bestellt hatte, ist da. Liegt in der Werkstatt, Fach 2.", {
      img: { asset: "stock/inv-scanner.jpg", name: "ersatzscanner.jpg", noPhotoText: "" },
      re: "👍:K,E,N",
    }),
    m("13:31", "K", "Super, danke Stefan 🙏"),
  ],
  // 4
  [
    m("06:00", "K", "Baustelle am Rathaus Spandau: Spandauer Damm halb gesperrt, plant 10 Minuten mehr ein."),
    m("06:25", "N", "Danke für den Hinweis, ich fahre schon die Ausweichroute."),
    m("10:15", "E", "Hat jemand einen Ersatzschlüssel für die Paketbox in der Wilhelmstraße? Meiner klemmt."),
    m("10:20", "K", "Liegt im Schlüsselkasten im Büro, Fach „Boxen“. Olena hat den Schlüssel dafür."),
    m("10:24", "O", "Ich bring dir einen raus, bin gleich unten."),
    m("14:55", "T", "Zwei Fahrer mit Bestzeit heute, Glückwunsch. Mehr davon!", { re: "🙌:K,O,M|👍:S" }),
  ],
  // 5
  [
    m("05:55", "K", "Heute Glatteisgefahr in Staaken und Kladow. Bitte vor der Abfahrt Reifen checken, wer unsicher ist, kommt kurz zu Stefan."),
    m("06:20", "S", "Ich bin ab halb sechs in der Werkstatt, kommt einfach vorbei."),
    m("06:22", "N", "Danke Stefan, bei mir passt alles, habe nachgemessen."),
    m("09:30", "M", "Die Straße vor Rampe 4 ist spiegelglatt, ich habe Salz gestreut. Bitte aufpassen!"),
    m("09:35", "T", "Danke Mihai, gute Idee 👍"),
    m("13:00", "O", "Wer im nächsten Monat Urlaub möchte: bitte bis Freitag in KEPwise eintragen, dann kann Katharina den Plan machen."),
  ],
  // 6
  [
    m("06:00", "K", "Der Wochenplan hängt aus. Änderungswünsche bitte bis 12 Uhr melden."),
    m("06:30", "E", "Frage: Muss ich mein Fahrzeug zum Waschen bringen oder macht das die Anlage?"),
    m("06:35", "K", "Die Waschanlage ist heute ab 14 Uhr frei, bitte Fahrzeug vorher leer räumen."),
    m("08:10", "N", "Ich brauche am Samstag Ersatz, Arzttermin mit meiner Tochter. Tauscht jemand mit mir?"),
    m("08:25", "M", "Ich kann übernehmen, dafür nimmst du meinen Freitag?"),
    m("08:27", "N", "Deal, danke dir! 🙏", { re: "👍:M,K" }),
    m("08:40", "K", "Ich trage den Tausch ein."),
    m("15:15", "S", "Ersatzteile für den Transit sind da, Werkstatt macht morgen früh die Inspektion."),
  ],
  // 7
  [
    m("05:45", "K", "Guten Morgen. Heute viele Sendungen mit Hinweis „Zerbrechlich“ — bitte oben im Fahrzeug stapeln."),
    m("07:50", "E", "Das Paket war schon beim Laden so aufgerissen. Ich mache ein Foto für die Reklamation.", {
      img: { asset: "stock/parcel-torn.jpg", name: "paket-aufgerissen.jpg", noPhotoText: "Ein Paket war schon beim Laden aufgerissen. Ich melde es gleich in KEPwise." },
    }),
    m("08:00", "K", "Danke Elif, gut dokumentiert. Bitte als Reklamation anlegen, ich sehe es mir an."),
    m("12:20", "O", "Die Rechnung vom Tankstellenanbieter ist heute gekommen, ich gleiche sie am Nachmittag ab."),
    m("16:05", "T", "Wir haben ein gutes Kundenfeedback bekommen: pünktlich und freundlich. Das geht an euch alle!", { re: "🙌:K,S,O,M,E|❤️:N" }),
  ],
  // 8
  [
    m("06:05", "K", "Heute ist Olenas Geburtstag 🎂 Wer kann, kommt nachher kurz in die Teeküche, es gibt Kuchen."),
    m("06:12", "T", "Alles Gute, Olena! Danke für alles, was du für uns machst. 🎉", { re: "🎉:K,S,M,E,N|❤️:O" }),
    m("06:30", "O", "Danke euch, ihr seid lieb! Ich hab auch Kaffee gekocht ☕", { re: "👍:T,K" }),
    m("09:40", "M", "Gratuliere, Olena! Ich bin leider erst gegen drei zurück, hebt mir ein Stück auf 🙂"),
    m("09:42", "O", "Wird gemacht, Mihai!"),
    m("14:10", "S", "Danke an die Küche, der Kuchen war top."),
  ],
  // 9
  [
    m("05:50", "K", "Rampe 2 ist ab sofort nur noch für Rücklieferungen, bitte nicht dort laden."),
    m("07:20", "N", "Minh hier: Ich habe beim Rangieren die Fahrertür leicht gestreift. Foto liegt unten, Meldung gebe ich in KEPwise ein.", {
      img: { asset: "scenes/damage-scratch-door.jpg", name: "kratzer-tuer.jpg", noPhotoText: "Beim Rangieren habe ich die Fahrertür leicht gestreift. Ich gebe die Meldung gleich in KEPwise ein." },
    }),
    m("07:30", "S", "Danke fürs Melden. Ich schaue mir das morgen in der Werkstatt an."),
    m("07:32", "K", "Hast du Fotos von beiden Seiten?"),
    m("07:35", "N", "Ja, alles im Protokoll."),
    m("15:50", "T", "Bitte denkt daran: Schäden immer am selben Tag melden, dann gibt es später keine Diskussion.", { re: "👍:K,S,N,M" }),
  ],
  // 10
  [
    m("06:00", "K", "Guten Morgen, heute Dauerregen. Pakete bitte trocken zustellen."),
    m("06:20", "M", "Die Planen sind gestern bei mir ein bisschen verrutscht, ich habe sie neu gespannt."),
    m("06:22", "S", "Gut, bei Bedarf kommen neue Gurte aus der Werkstatt."),
    m("09:30", "E", "Auf der Heerstraße steht ein Pannenfahrzeug, Verkehr staut sich."),
    m("09:35", "N", "Danke, ich fahre außen rum."),
    m("14:15", "O", "Die Abrechnung der Tankkarten ist fertig. Danke fürs saubere Tanken, kaum Differenzen diesen Monat."),
    m("14:20", "T", "Sehr gut, genau so weiter 👍"),
  ],
  // 11
  [
    m("05:45", "K", "Morgen zusammen. Heute kommen viele Pakete für die Spandauer Altstadt, Parkplätze sind knapp — bitte Zeit einplanen."),
    m("06:30", "M", "Ich bin an Rampe 4 fertig, kann bei jemandem helfen beim Laden?"),
    m("06:32", "E", "Bei mir wäre das super, danke Mihai!"),
    m("11:50", "S", "Hat jemand den Schlüssel vom Hofcontainer gesehen? Der liegt nicht mehr am Brett."),
    m("11:55", "N", "Den hatte ich gestern, liegt noch in meiner Jacke. Bringe ich nachher zurück, sorry!"),
    m("12:00", "S", "Alles klar, danke.", { deleted: false }),
    m("16:20", "K", "Bitte vor Feierabend Rolltore schließen und die Fahrzeugschlüssel ins Büro."),
  ],
  // 12
  [
    m("06:00", "T", "Guten Morgen. Wir besprechen heute um 14 Uhr kurz die nächste Woche im Büro. Wer da ist, kommt bitte dazu."),
    m("07:10", "N", "Ich bin um 14 Uhr noch auf Tour, geht das auch später?"),
    m("07:15", "T", "Wir machen es um halb vier, dann sind alle zurück."),
    m("07:16", "N", "Perfekt, danke!"),
    m("10:30", "E", "Bei einer Sendung steht im System noch Hausnummer 14, richtig ist die 41. Bitte korrigieren.", { edited: true }),
    m("10:35", "K", "Habe es im System korrigiert, danke fürs Mitdenken."),
    m("15:30", "T", "Danke fürs Zusammenkommen. Kurz zusammengefasst: neue Rampenbelegung ab nächster Woche, Plan hängt aus.", { re: "👍:K,S,O,M,E,N" }),
  ],
  // 13
  [
    m("05:55", "K", "Neue Rampenbelegung gilt ab heute, bitte schaut auf den Plan am Schwarzen Brett."),
    m("06:10", "M", "Ich lade jetzt an Rampe 4, passt gut, weniger Gedränge."),
    m("06:12", "E", "Bei Rampe 5 ist es auch ruhiger."),
    m("08:20", "S", "Heute Mittag kommen die neuen Winterreifen für den Fuhrpark. Ich melde mich bei den Fahrern wegen der Termine."),
    m("11:30", "O", "Kleiner Hinweis: Tankbelege bitte nicht in der Jacke vergessen, ich brauche sie für die Abrechnung."),
    m("11:33", "N", "Habe sie heute abgegeben, liegen in deinem Fach.", { re: "👍:O" }),
    m("15:55", "T", "Danke, dass ihr so konzentriert arbeitet. Ruhiger Tag, so soll es sein.", { re: "🙌:K,M,E" }),
  ],
  // 14 (der Vortag von heute)
  [
    m("06:10", "K", "Guten Morgen! Rampe 3 wird morgen wegen Wartungsarbeiten gesperrt, dann bitte Rampe 4 und 5 nutzen."),
    m("07:40", "S", "{shopPlate} geht morgen zur Bremsenkontrolle in die Werkstatt. Der Fahrer gibt heute Abend den Schlüssel bei mir ab."),
    m("08:00", "K", "Notiert, ich plane die Tour für morgen um."),
    m("12:30", "T", "Für morgen ist Regen angesagt. Bitte Planen und Abdeckungen am Fahrzeug prüfen.", { re: "👍:K,S,M" }),
    m("16:45", "E", "Danke Katharina, dass du mir den freien Tag möglich gemacht hast 🙏", { re: "❤️:K" }),
  ],
];

// Ein Beispiel für eine gelöschte Nachricht (Schreibfehler, vom Autor zurückgezogen) — Tag 11.
HISTORY[10].splice(4, 0, m("11:52", "N", "Falscher Chat, sorry", { deleted: true }));
// Eine Korrektur (der Autor hat die Zahl innerhalb der Stunde berichtigt) steht oben in Tag 12 (`edited`).

export async function seedYearChat(ctx: YearCtx): Promise<YearPartSummary> {
  const { admin, companyId: org } = ctx;
  const tz = ctx.timezone;
  const uid = (who: Who) => {
    const id = ctx.userByName.get(NAME[who]);
    if (!id) throw new Error(`demo year chat: у «${NAME[who]}» нет входа`);
    return id;
  };
  const accounts = (Object.keys(NAME) as Who[]).map(uid);

  // ── 1. Стираем весь чат фирмы (вложения, реакции — каскадом) и файлы авторов ──
  await must(admin.from("company_chat_messages").delete().eq("organization_id", org).select("id"), "chat clear");
  await must(admin.from("company_chat_reads").delete().eq("organization_id", org).select("user_id"), "chat reads clear");
  for (const userId of accounts) {
    const { data: old } = await admin.storage.from("chat").list(`${org}/${userId}`, { limit: 1000 });
    if (old?.length) await admin.storage.from("chat").remove(old.map((o) => `${org}/${userId}/${o.name}`));
  }

  // ── 2. Рабочие дни: 15 до сегодняшнего (рабочего) дня + он сам ──
  const day0 = chatWorkday(ctx.now, tz);
  const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());
  const prevDays: string[] = [];
  for (let d = addDaysIso(day0, -1); prevDays.length < HISTORY.length; d = addDaysIso(d, -1)) if (!isWeekend(d)) prevDays.unshift(d);

  // Окно хранения фирмы (месяцы): старше — сервер всё равно вычистил бы ночным заданием.
  const { data: orgRow } = await admin.from("organizations").select("chat_retention_months").eq("id", org).maybeSingle();
  const retentionMonths = Number((orgRow as { chat_retention_months?: number } | null)?.chat_retention_months ?? 12);
  const oldestAllowed = zonedInstant(addDaysIso(ctx.today, -Math.floor(retentionMonths * 30.4)), "00:00", tz);

  const mihai = ctx.employee("Mihai Ionescu");
  const plate = ctx.fleet.find((v) => v.assigned_employee_id === mihai.id)?.plate_number ?? ctx.fleet[0]?.plate_number ?? "";
  const shopPlate = ctx.fleet.find((v) => v.status === "in_maintenance")?.plate_number ?? plate;
  const fill = (s: string) => s.replace("{plate}", plate).replace("{shopPlate}", shopPlate);

  const items: { day: string; msg: Msg; key: string }[] = [];
  HISTORY.forEach((msgs, i) => msgs.forEach((msg, j) => items.push({ day: prevDays[i], msg, key: `h${i}-${j}` })));
  TODAY_SCRIPT.forEach((msg, j) => items.push({ day: day0, msg, key: `t-${j}` }));

  const nowMs = ctx.now.getTime();
  const msgRows: Record<string, unknown>[] = [];
  const attachRows: Record<string, unknown>[] = [];
  const reactionRows: Record<string, unknown>[] = [];
  const eventRows: Record<string, unknown>[] = [];
  const meta: { id: string; createdAt: string; by: Who }[] = [];
  let edited = 0;
  let deleted = 0;

  for (const { day, msg, key } of items) {
    const createdAt = zonedInstant(day, msg.t, tz);
    // Сегодняшнее — только когда время наступило (минута запаса); окно хранения тоже.
    if (Date.parse(createdAt) > nowMs - 60_000 || createdAt < oldestAllowed) continue;
    const id = ctx.id(`chat:msg:${key}`);
    const author = uid(msg.by);
    let body: string | null = fill(msg.text);
    let attachmentCount = 0;

    if (msg.img && !msg.deleted) {
      const buf = await ctx.asset(msg.img.asset);
      if (buf) {
        const path = `${org}/${author}/demo-${key}-photo.jpg`;
        const { error } = await admin.storage.from("chat").upload(path, buf, { contentType: "image/jpeg", upsert: true });
        if (error) throw new Error(`demo year chat — upload ${path}: ${error.message}`);
        const { width, height } = jpegSize(buf);
        attachRows.push({
          id: ctx.id(`chat:att:${key}`),
          organization_id: org,
          message_id: id,
          kind: "image",
          storage_path: path,
          file_name: msg.img.name,
          size_bytes: buf.length,
          width,
          height,
          created_at: createdAt,
        });
        attachmentCount = 1;
      } else {
        // Файла ещё нет: пишем текст без «Foto unten» — лента не должна ссылаться на пустое место.
        body = msg.img.noPhotoText || null;
        if (!body) continue;
      }
    }

    const isDeleted = Boolean(msg.deleted);
    const editedAt = msg.edited ? new Date(Date.parse(createdAt) + 6 * 60_000).toISOString() : null;
    const deletedAt = isDeleted ? new Date(Date.parse(createdAt) + 2 * 60_000).toISOString() : null;
    msgRows.push({
      id,
      organization_id: org,
      posted_from_org_id: null,
      author_id: author,
      client_id: ctx.id(`chat:client:${key}`),
      body: isDeleted ? null : body,
      attachment_count: isDeleted ? 0 : attachmentCount,
      created_at: createdAt,
      edited_at: editedAt,
      deleted_at: deletedAt,
      deleted_by: isDeleted ? author : null,
      delete_kind: isDeleted ? "author" : null,
      updated_at: deletedAt ?? editedAt ?? createdAt,
    });
    meta.push({ id, createdAt, by: msg.by });
    if (editedAt) {
      edited += 1;
      eventRows.push({ id: ctx.id(`chat:ev:${key}:edit`), organization_id: org, message_id: id, actor_id: author, action: "edit", created_at: editedAt });
    }
    if (isDeleted) {
      deleted += 1;
      eventRows.push({ id: ctx.id(`chat:ev:${key}:del`), organization_id: org, message_id: id, actor_id: author, action: "delete_author", created_at: deletedAt });
    }

    if (msg.re && !isDeleted) {
      for (const [k, part] of msg.re.split("|").entries()) {
        const [emoji, who] = part.split(":");
        for (const [w, code] of who.split(",").entries()) {
          if (code === msg.by) continue; // на своё сообщение не реагируют
          const at = new Date(Math.min(nowMs - 30_000, Date.parse(createdAt) + (3 + k * 2 + w) * 60_000)).toISOString();
          reactionRows.push({ organization_id: org, message_id: id, user_id: uid(code as Who), emoji, created_at: at });
        }
      }
    }
  }

  // События — сначала пытаемся вставить; сиротские события прошлых запусков остаются (append-only).
  await insertRows(admin, "company_chat_messages", msgRows, "chat messages");
  if (attachRows.length) await insertRows(admin, "company_chat_attachments", attachRows, "chat attachments");
  if (reactionRows.length) await insertRows(admin, "company_chat_reactions", reactionRows, "chat reactions");
  if (eventRows.length) {
    const ids = eventRows.map((e) => e.id as string);
    const { data: have } = await admin.from("company_chat_message_events").select("id").in("id", ids).limit(ids.length); // выборка по собственным id: строк не больше, чем id
    const seen = new Set((have ?? []).map((r) => (r as { id: string }).id));
    const fresh = eventRows.filter((e) => !seen.has(e.id as string));
    if (fresh.length) await insertRows(admin, "company_chat_message_events", fresh, "chat events");
  }

  // ── 3. Прочитано всеми: у своих сообщений — «прочитано», у колокольчика нет хвоста ──
  const last = meta[meta.length - 1];
  if (last) {
    await insertRows(
      admin,
      "company_chat_reads",
      accounts.map((userId) => ({
        organization_id: org,
        user_id: userId,
        last_read_message_at: last.createdAt,
        last_read_message_id: last.id,
        muted: false,
        last_push_at: null,
        viewing_at: null,
      })),
      "chat reads",
    );
  }

  const perAuthor: Record<string, number> = {};
  for (const x of meta) perAuthor[NAME[x.by]] = (perAuthor[NAME[x.by]] ?? 0) + 1;
  return {
    rows: {
      company_chat_messages: msgRows.length,
      company_chat_attachments: attachRows.length,
      company_chat_reactions: reactionRows.length,
      company_chat_message_events: eventRows.length,
      company_chat_reads: last ? accounts.length : 0,
    },
    statuses: { ...perAuthor, edited, deleted },
    notes: ["scenes/damage-scratch-door.jpg пока null — сообщение Minh идёт текстом без фото"],
  };
}

/** Размер JPEG по маркеру SOF: строка вложения хранит ширину и высоту, лента резервирует место. */
function jpegSize(buf: Buffer): { width: number | null; height: number | null } {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return { width: null, height: null };
}

