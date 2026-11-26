// Тема 5 на турецком. Якорь — немецкая страница `../de/eintragung-bundesnetzagentur.ts`:
// те же утверждения и те же источники, ничего сверх неё. Немецкие названия
// (Bundesnetzagentur, Anbieterverzeichnis, PostG, названия документов) не переводятся.
// Обращение — на «siz», термины — как на турецком лендинге (`copy.ts`, блок tr):
// taşeron, kayıt, başvuru, müşteri.

import type { TopicPage } from "../types";

export const eintragungBundesnetzagenturTr: TopicPage = {
  slug: "eintragung-bundesnetzagentur",
  locale: "tr",
  navLabel: "Bundesnetzagentur kaydı",
  metaTitle: "Taşeronlar için Bundesnetzagentur kaydı — KEPwise",
  metaDescription:
    "Postgesetz'e göre Anbieterverzeichnis: kimin kaydolması gerekir, başvuruya hangi belgeler girer, hangi süreler geçerlidir ve kayıtsız çalışmanın yaptırımı nedir.",
  h1: "Bundesnetzagentur kaydı: paket dağıtımındaki taşeronların neye ihtiyacı var",
  updated: "2026-11-25",
  intro: [
    "Paket dağıtan herkesin, yeni Postgesetz'ten itibaren Bundesnetzagentur'un sicili olan Anbieterverzeichnis'te kaydı olmalıdır. Bu, kargo şirketlerinin taşeronları için de geçerlidir. Kayıt ya da işleme alınmış bir başvuru olmadan çalışamazsınız; müşteriniz de size iş veremez.",
    "Bu sayfa yasanın ne istediğini, başvuruya hangi belgelerin girdiğini ve hangi sürelerin geçerli olduğunu özetler. Sonunda KEPwise'ın bu işi nasıl düzenli tuttuğunu bulursunuz.",
  ],
  law: {
    title: "Yasa ne istiyor",
    points: [
      "Posta hizmetlerini yalnızca Anbieterverzeichnis'e kayıtlı olanlar verebilir (§ 4 Abs. 1 PostG). Bu, zincirdeki herkes için geçerlidir: bir sağlayıcı başka birine ancak o kayıtlıysa iş verebilir.",
      "Kayıt olmadan posta hizmeti vermek ya da kayıtlı olmayan bir sağlayıcıya iş vermek kabahattir. Para cezası 500.000 €'ya kadardır (§ 111 Abs. 1 Nr. 1 und 2, Abs. 3 Nr. 2 PostG).",
      "Faaliyetini eski yasaya göre bildirmiş olan işletmeler 18.08.2026 tarihine kadar kayıt olmadan çalışabiliyordu (§ 112 Abs. 1 Satz 2 PostG). Bu geçiş dönemi sona erdi; o günden beri kayıt ya da işleme alınmış bir başvuru olmadan faaliyet yasaktır.",
      "Bundesnetzagentur'un bildirdiğine göre: eksiksiz başvurunuzu işleme aldıysa, nihai karara kadar çalışabilirsiniz — en geç 31.03.2027 tarihine kadar. Belirleyici olan başvurunun gönderilmesi değil, işleme alınmasıdır.",
      "Karara kadar size iş verilebilir, siz de başka sağlayıcılara iş verebilirsiniz. Bu durumda müşterinizin ya da iş verdiğiniz sağlayıcının adını ve adresini gecikmeden Bundesnetzagentur'a bildirirsiniz (§ 96 PostG uyarınca vorläufige Anordnung, Ziffer 2).",
      "Ad, adres, hukuki yapı, yönetim ya da müşteriler değişirse bunu Bundesnetzagentur'a bildirirsiniz (§ 6 Abs. 1 PostG).",
    ],
    note: "Bu sayfa hukuki danışmanlık değildir. Bağlayıcı olan yasa metni ve Bundesnetzagentur'un verdiği bilgidir.",
    sources: ["postg-4", "postg-6", "postg-96", "postg-111", "postg-112", "bnetza-anbieterverzeichnis"],
  },
  checklist: {
    title: "Başvuruya hangi belgeler girer",
    intro: "Başvuru çevrim içi yapılır. Neleri içerdiğini § 6 PostG sayar:",
    items: [
      "işletme ve sorumlu kişiler, faaliyetin türü ve bölgesi ile adına çalıştığınız kişi veya işletmeler hakkında bilgiler",
      "Empfangsbescheinigung der Gewerbeanmeldung — işyeri kaydının alındı belgesi",
      "güncel bir Auskunft aus dem Schuldnerverzeichnis — borçlular sicilinden bilgi",
      "Finanzamt'tan ve Gemeindesteueramt'tan Bescheinigung in Steuersachen",
      "Erklärung über anhängige Straf- und Ermittlungsverfahren — devam eden ceza ve soruşturma işlemlerine ilişkin beyan",
      "araçlar ve çalışanlar hakkında bilgiler",
      "yasal temsilciler için Führungszeugnis — Bundesnetzagentur'un bildirdiğine göre Bundesamt für Justiz üzerinden iletilir",
    ],
    note: "§ 3 GüKG uyarınca bir Erlaubnis'i ya da EU-Gemeinschaftslizenz'i olanlar, § 6 Abs. 2 und 3 PostG'deki belgelerden muaftır (§ 6 Abs. 4 PostG). Kapitalgesellschaften başvuruyu ELSTER-Unternehmenskonto ile, Einzelunternehmen ve Personengesellschaften ise BundID-Konto ile yapar.",
  },
  problems: {
    title: "Uygulamada iş nerede tıkanıyor",
    items: [
      {
        title: "Başvurunun nerede olduğunu kimse kesin bilmiyor",
        text: "Verildi, işleme alındı ya da kayıt yapıldı — çalışıp çalışamayacağınız bu farka bağlıdır. İşletmede cevap çoğu zaman tek bir kişinin bildiği bir e-postada durur.",
      },
      {
        title: "Belgeler, başvuru sonuçlanmadan eskiyor",
        text: "Schuldnerverzeichnis bilgisinin güncel olması gerekir. Onu çok erken alan ya da başvuruyu bekleten, belgeyi ikinci kez alır — ve diğer evrakı yeniden toplar.",
      },
      {
        title: "Aynı evrak üç ayrı yere",
        text: "Bundesnetzagentur, PQ-KEP ön yeterliliği ve müşteri kısmen aynı belgeleri ister — her birinin kendi listesi ve kendi süresi vardır.",
      },
    ],
  },
  solutions: {
    title: "KEPwise düzeni nasıl sağlıyor",
    items: [
      {
        title: "Başvurunun durumu tek bakışta",
        text: "Marktzugang bölümünde nerede olduğunuzu işaretlersiniz: verilmedi, verildi, işleme alındı, kayıtlı ya da kabul edilmedi. KEPwise bir sonraki adımı tek cümleyle gösterir; her durum değişikliği geçmiş kaydında saklanır. Başvuru işleme alındığında KEPwise, müşterinizi Bundesnetzagentur'a bildirmenizi hatırlatır ve bildirim tarihini saklar.",
        shot: "marktzugang.png",
        shotAlt: "KEPwise'da Marktzugang özeti: BNetzA, PQ-KEP ve müşteri listeleri",
      },
      {
        title: "Üç ayrı liste, her belge bir kez",
        text: "BNetzA, PQ-KEP ve müşterinin her birinin kendi listesi ve kendi ilerlemesi vardır. Bir belgeyi bir kez yüklersiniz; gereken her yerde sayılır.",
        shot: "marktzugang-documents.png",
        shotAlt: "KEPwise'da belge sicili: her belgenin geçerlilik süresi",
      },
      {
        title: "Süreler önceden haber verir",
        text: "Her süre, ait olduğu listeye göre hesaplanır. KEPwise bir belgenin süresi dolmadan hatırlatır. Bir madde yalnızca süre geçtiyse ya da başvurunun henüz verilmediğini siz işaretlediyseniz kırmızı olur — boş alan alarm değildir.",
      },
      {
        title: "Form için rakamlar hazır",
        text: "Çalışanlar ile 3,5 tona kadar ve 3,5 tonun üzerindeki araçlar, çevrim içi formun istediği biçimde hazır durur — elle sayımdan değil, kendi verilerinizden.",
      },
    ],
    limit:
      "KEPwise neyi yapmaz: Bundesnetzagentur'a başvuruyu siz yaparsınız. Bundesnetzagentur için istenen Führungszeugnis KEPwise'da saklanmaz — orada yalnızca ne zaman istendiği yazar.",
  },
  faq: [
    {
      q: "Yükümlülük taşeronlar için de geçerli mi?",
      a: "Evet. Posta hizmeti veren herkesin Anbieterverzeichnis'te kaydı olmalıdır — bir kargo şirketinin taşeronu olarak da (§ 4 Abs. 1 PostG).",
    },
    {
      q: "Başvuru sürerken çalışabilir miyim?",
      a: "Bundesnetzagentur'un bildirdiğine göre, yalnızca başvuruyu işleme aldıysa ve en geç 31.03.2027 tarihine kadar. Başvuruyu vermiş olmak tek başına yetmez.",
    },
    {
      q: "Kayıtsız çalışmanın yaptırımı ne?",
      a: "500.000 €'ya kadar para cezası (§ 111 PostG) — kayıt olmadan posta hizmeti veren işletme için de, kayıtlı olmayan bir sağlayıcıya iş veren müşteri için de.",
    },
    {
      q: "PQ-KEP ön yeterliliği kaydın yerini tutar mı?",
      a: "Hayır. Kayıt yasal bir yükümlülüktür; PQ-KEP ise bir müşterinin isteyebileceği ön yeterliliktir. Biri diğerinin yerini tutmaz.",
    },
    {
      q: "Başvuruyu nereden yaparım?",
      a: "Çevrim içi, Bundesnetzagentur'un dijital yöntemiyle: Kapitalgesellschaften ELSTER-Unternehmenskonto ile, Einzelunternehmen ve Personengesellschaften BundID-Konto ile.",
    },
    {
      q: "KEPwise başvuruyu benim yerime yapar mı?",
      a: "Hayır. KEPwise durumu, belgeleri ve süreleri bir arada tutar ve form için rakamları hazırlar. Başvuruyu siz yaparsınız.",
    },
  ],
  cta: {
    title: "Henüz Anbieterverzeichnis'te değil misiniz?",
    text: "Bize yazın — belgelerin üzerinden birlikte geçelim.",
  },
  waPrefill: "Merhaba, ___ aracım var ve Bundesnetzagentur kaydı hakkında bir sorum var.",
};
