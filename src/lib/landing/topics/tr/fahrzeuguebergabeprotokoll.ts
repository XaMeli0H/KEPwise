// Тема 6 на турецком. Якорь — немецкая страница `../de/fahrzeuguebergabeprotokoll.ts`:
// те же утверждения, ничего сверх неё; правила той страницы (кто оформляет передачу,
// каких полей в акте нет, ничего об ответственности за ущерб) действуют и здесь.
// «Übergabeprotokoll» не переводится; «tutanak», «araç devri» — как на турецком лендинге.

import type { TopicPage } from "../types";

export const fahrzeuguebergabeprotokollTr: TopicPage = {
  slug: "fahrzeuguebergabeprotokoll",
  locale: "tr",
  navLabel: "Fahrzeugübergabeprotokoll — araç teslim tutanağı",
  metaTitle: "Fahrzeugübergabeprotokoll: içinde neler olmalı — KEPwise",
  metaDescription:
    "Araç teslim tutanağında (Fahrzeugübergabeprotokoll) neler olmalı, kâğıt bir anlaşmazlıkta neden yetmez ve teslim telefondan fotoğraf ve imzalarla nasıl yapılır.",
  h1: "Fahrzeugübergabeprotokoll: araç teslim tutanağında neler olmalı — ve dijitalde nasıl yapılır",
  updated: "2026-11-25",
  intro: [
    "Fahrzeugübergabeprotokoll — araç teslim tutanağı — bir aracın bir sürücüden diğerine hangi durumda geçtiğini kayda geçirir: kilometre, hasarlar, donanım, tarih ve imzalar. Sonradan bir hasarın ne zaman oluştuğunu ve aracın o sırada kimde olduğunu gösterir.",
    "Bunun için ayrı bir yasal zorunluluk yoktur — ama leasing sözleşmesi, sigortacı ya da müşteri isteyebilir. Her gün değişen sürücülere araç veren biri de tutanak olmadan hiçbir hasarı bir zamana bağlayamaz. Bu sayfa tutanakta neler olması gerektiğini, kâğıt tutanakların nerede tıkandığını ve teslimin telefondan nasıl yapıldığını gösterir. Sonunda KEPwise'ın bunların hangisini üstlendiğini bulursunuz.",
  ],
  checklist: {
    title: "Araç teslim tutanağında neler olmalı",
    intro: "Kâğıtla da çalışsanız, dijitalde de:",
    items: [
      "tarih, saat ve işlemin türü — verme, geri alma ya da araç değişimi",
      "araç: plaka, marka ve model",
      "teslim anındaki kilometre",
      "yakıt ya da şarj seviyesi",
      "dış ve iç hasarlar — araçtaki yeri ve fotoğrafıyla, bilinenler dahil",
      "donanım: reflektör, ilk yardım çantası, yelek, yangın söndürücü, yük sabitleme",
      "teslim edilen anahtarlar, araç belgeleri ve yakıt kartı",
      "sürücünün ve aracı teslim eden ya da geri alan kişinin adı ve imzası",
    ],
    note: "Göze bir şey çarpmasa bile dört tarafı, yük bölümünü ve kilometre göstergesini fotoğraflayın. Belirleyici olan da karşılaştırmadır: geri alma tutanağı, ancak yanında verme tutanağı duruyorsa bir şey kanıtlar.",
  },
  problems: {
    title: "Kâğıt tutanaklar nerede tıkanıyor",
    items: [
      {
        title: "Hasar var, tutanak yok",
        text: "Verme sırasındaki kâğıt torpidoda, ofiste ya da artık hiç yok. O olmadan çiziğin yeni olup olmadığı söylenemez — kimsenin kayda geçirmediği çizik de Selbstbeteiligung dâhil işletmenin üzerinde kalır.",
      },
      {
        title: "Krokideki bir çarpı pek bir şey kanıtlamaz",
        text: "Fotoğrafsız ve tarihsiz bir „sağ arkada göçük“ hiçbir tartışmaya dayanmaz. Eksik olan, teslim gününe ait görüntüdür.",
      },
      {
        title: "Sabahın beşi form doldurma saati değil",
        text: "Tur bekliyorken tutanak atlanır ya da okunmadan imzalanır. Birkaç dakikadan uzun sürüyorsa kimse her gün yapmaz.",
      },
    ],
  },
  solutions: {
    title: "KEPwise'da teslim nasıl yapılır",
    items: [
      {
        title: "Ver, geri al, değiştir — her seferinde tutanakla",
        text: "Her araç devri imzalı bir Übergabeprotokoll'e dönüşür: kilometre, hasarlar, fotoğraflar, imzalar. Uygulama teslimde sizi telefonda adım adım yönlendirir.",
        shot: "handover.png",
        shotAlt: "KEPwise'da araç devri: geri alma telefonda adım adım",
      },
      {
        title: "Geri alırken verme tutanağı yanınızda",
        text: "Geri alırken verme tutanağı hemen yanınızda durur — hafızadan tartışma olmaz. Her hasar tutanakta kroki, fotoğraf ve imzayla yer alır.",
        shot: "handover-report.png",
        shotAlt: "KEPwise'dan imzalı araç teslim tutanağı: hasarlar ve imzalar",
      },
      {
        title: "Ekip hangi dilde çalışırsa çalışsın, her zaman Almanca",
        text: "Teslimi yapan kişi kendi dilinde çalışır — Rumence, Türkçe, Lehçe. Tutanak yine de her zaman Almanca düzenlenir. Böylece sonradan ihtiyaç duyan herkes okuyabilir.",
      },
      {
        title: "Gönderildi demek, değiştirilemez demek",
        text: "Gönderilmiş bir tutanak artık ne değiştirilebilir ne de silinebilir. 10 yıl dijital olarak saklanır ve her denetimde el altındadır.",
      },
    ],
    limit:
      "KEPwise'ın yerini tutmadığı şey: aracın etrafında dolaşmak. Fotoğrafları ve kilometreyi teslimi yapan kişi girer. Yakıt seviyesi, donanım ve anahtarlar için KEPwise tutanağında ayrı bir alan yoktur — bunlar için not alanı vardır.",
  },
  faq: [
    {
      q: "Fahrzeugübergabeprotokoll zorunlu mu?",
      a: "Ayrı bir yasal zorunluluk yoktur. Ama leasing sözleşmesi, sigortacı ya da müşteri isteyebilir — tutanak olmadan da bir anlaşmazlıkta hasarın ne zaman oluştuğu kanıtlanamaz. Bu sayfa hukuki danışmanlık değildir.",
    },
    {
      q: "Tutanağı kim imzalar?",
      a: "Kural olarak iki taraf da: sürücü ve aracı teslim eden ya da geri alan kişi. KEPwise'da doğrudan telefonda imzalanır.",
    },
    {
      q: "Ekipte Almanca bilmeyenler varsa ne olur?",
      a: "KEPwise altı dilde çalışır; teslimi yapan kişi kendi dilinde çalışır. Tutanak her zaman Almanca düzenlenir.",
    },
    {
      q: "Tutanak sonradan değiştirilebilir mi?",
      a: "Hayır. Gönderildikten sonra değiştirilemez ve 10 yıl dijital olarak saklanır.",
    },
    {
      q: "Hafta ortasında araç değişirse ne olur?",
      a: "O zaman ayrı tutanaklar düzenlenir: önceki aracın geri alınması ve yeni aracın verilmesi için.",
    },
    {
      q: "Teslim tutanakları ne kadar süre saklanmalı?",
      a: "Bu sözleşmeye ve sigortaya bağlıdır — en azından bir hasardan doğan talepler ileri sürülebildiği sürece. KEPwise gönderilmiş tutanakları 10 yıl saklar.",
    },
  ],
  cta: {
    title: "„Ben yapmadım“ tartışması biter",
    text: "Her gün kaç araç teslim ettiğinizi yazın — teslimi gerçek bir örnekle gösterelim.",
  },
  waPrefill: "Merhaba, ___ aracım var ve dijital teslim tutanağını görmek istiyorum.",
};
