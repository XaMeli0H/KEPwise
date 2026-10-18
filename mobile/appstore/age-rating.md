# Возрастной рейтинг — ответы анкеты App Store Connect

Ожидаемый результат: **4+**. Анкета в App Store Connect → приложение →
**App Information → Age Rating → Edit**. Формулировки вопросов Apple меняет
(в 2025 добавили блоки про чат, UGC, рекламу и возрастную проверку) — ниже
ответы по смыслу; если вопроса в списке нет, отвечать «None / No».

| Вопрос Apple | Ответ | Почему |
|---|---|---|
| Cartoon or Fantasy Violence | None | Деловое приложение |
| Realistic Violence | None | Фото повреждений машин — не насилие |
| Prolonged Graphic or Sadistic Realistic Violence | None | |
| Profanity or Crude Humor | None | |
| Mature/Suggestive Themes | None | |
| Horror/Fear Themes | None | |
| Medical/Treatment Information | None | В «Сотрудниках» есть даты больничных (Krankmeldung), но это кадровый учёт, а не медицинская информация или рекомендации по лечению. Если ревьюер спросит — так и ответить |
| Alcohol, Tobacco, or Drug Use or References | None | |
| Simulated Gambling | None | |
| Sexual Content or Nudity | None | |
| Graphic Sexual Content and Nudity | None | |
| Contests | None | |
| Gambling (real money) | No | |
| Unrestricted Web Access | **No** | WKWebView открывает только `kepwise.de` (`allowNavigation`); чужие ссылки уходят в Safari, браузера внутри нет |
| Messaging and Chat | **Yes** | Чат фирмы — закрытый круг сотрудников одной организации, без публичных комнат и без общения с незнакомцами |
| User-Generated Content | **Yes** (closed group) | Сообщения, фото, файлы в чате; акты и фото повреждений. Модерация: удаление автором и админом фирмы, отзыв доступа работодателем; публичной выдачи нет |
| Advertising | No | Рекламы нет |
| Parental Controls | No | |
| Age Assurance / age verification | No | Пользователи — совершеннолетние сотрудники, аккаунт выдаёт работодатель |
| Loot Boxes / in-app purchases | No | Покупок в приложении нет |
| Made for Kids | No | |

Региональные надбавки (Корея, Австралия, Бразилия) не затрагиваются —
при указанных ответах во всех регионах минимальный рейтинг.

**Что может поднять рейтинг**, если ответить иначе: «Unrestricted Web Access =
Yes» даёт 17+. У нас навигация ограничена конфигом Capacitor, поэтому «No» —
честный ответ.
