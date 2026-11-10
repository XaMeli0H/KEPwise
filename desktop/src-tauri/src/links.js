// KEPwise для Windows: ссылки «в новом окне» и window.open без новых окон.
//
// Зачем (10.11.2026, VM): в WebView2 запрос нового окна (target="_blank",
// window.open) до обработчика оболочки не доходил — ни «Открыть» у отчётов,
// ни печать Tourenplanung не открывали ничего, молча. Поэтому решаем на
// странице, как в приложении iPhone (NativeLinks):
// - PDF и файлы (/api/…, файлы Storage) — скачать и отдать системе: оболочка
//   кладёт их в «Загрузки» и открывает (как кнопка «PDF»);
// - страница KEPwise — открыть на месте (у отчётов есть «←»);
// - чужой сайт — переход, который правило навигации оболочки отдаёт браузеру;
// - пустое окно (печать) — null: страница сама переходит на PDF.
(function () {
  if (window.__kepwiseLinks) return;
  window.__kepwiseLinks = true;

  // Хост Storage подставляет оболочка (lib.rs SUPABASE_HOST). Файлы берём ТОЛЬКО
  // с kepwise.de и этого хоста: оболочка сама открывает скачанные PDF/docx, и
  // чужая ссылка не должна подсунуть свой документ.
  var STORAGE_HOST = "__SUPABASE_HOST__";

  function isOwnFileHost(url) {
    return url.protocol === "https:" && (url.origin === location.origin || url.hostname === STORAGE_HOST);
  }

  function isFile(url) {
    if (url.origin === location.origin) return url.pathname.indexOf("/api/") === 0;
    return url.hostname === STORAGE_HOST && /\/storage\/v1\/object\//.test(url.pathname);
  }

  function nameFromDisposition(header) {
    if (!header) return null;
    var star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
    if (star) {
      try {
        return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
      } catch (e) {
        /* ниже — простое имя */
      }
    }
    var plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
    return plain ? plain[1].trim() : null;
  }

  function nameFromUrl(url) {
    var last = url.pathname.split("/").filter(Boolean).pop() || "download";
    try {
      return decodeURIComponent(last);
    } catch (e) {
      return last;
    }
  }

  function save(blob, name) {
    var href = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = href;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(href);
    }, 60000);
  }

  function download(url) {
    var name = null;
    fetch(url.href, { cache: "no-store", credentials: "include" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        var type = res.headers.get("content-type") || "";
        if (type.indexOf("application/json") !== -1) {
          // Часть выгрузок отдаёт {url, fileName} — сам файл лежит по ссылке.
          return res.json().then(function (json) {
            if (!json || !json.url) throw new Error("no url");
            var next = new URL(json.url, location.href);
            if (!isOwnFileHost(next)) throw new Error("foreign file host");
            name = json.fileName || null;
            return fetch(next.href, { cache: "no-store" });
          });
        }
        name = nameFromDisposition(res.headers.get("content-disposition"));
        return res;
      })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.blob();
      })
      .then(function (blob) {
        save(blob, name || nameFromUrl(url));
      })
      .catch(function () {
        // Не вышло скачать — хотя бы показать файл на месте (назад — Alt+←).
        if (isOwnFileHost(url)) location.assign(url.href);
      });
  }

  function open(raw) {
    var url;
    try {
      url = new URL(raw, location.href);
    } catch (e) {
      return false;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (isFile(url)) download(url);
    else location.assign(url.href);
    return true;
  }

  document.addEventListener(
    "click",
    function (e) {
      if (e.defaultPrevented || e.button !== 0) return;
      var a = e.target && e.target.closest ? e.target.closest("a[target]") : null;
      if (!a || a.target !== "_blank" || !a.href || a.hasAttribute("download")) return;
      if (open(a.href)) e.preventDefault();
    },
    // Всплытие, не перехват: свои обработчики сайта (скачивание с плашкой)
    // срабатывают раньше и ставят defaultPrevented — тогда мы не вмешиваемся.
    false,
  );

  var nativeOpen = window.open;
  window.open = function (raw) {
    if (raw === undefined || raw === null || raw === "" || raw === "about:blank") return null;
    if (open(String(raw))) return null;
    return nativeOpen.apply(window, arguments);
  };
})();
