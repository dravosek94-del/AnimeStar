# AnimeStar — Phase 2: аккаунты и ROOT ADMIN

Это серверный стартовый каркас, а не готовый опубликованный сервис. Он добавляет:
- регистрацию и вход по email;
- хеширование паролей bcrypt;
- серверные сессии в SQLite, HttpOnly cookies и базовые HTTP-заголовки;
- роль `root`, которую нельзя назначить через публичную регистрацию;
- ROOT API для поиска пользователей, выдачи/отзыва VIP, блокировки;
- журнал действий администратора;
- заглушки платёжных endpoint: реальные деньги не принимаются.

## Требования
Node.js 20 или новее.

## Установка на компьютере
1. Распакуйте архив.
2. В терминале в папке проекта выполните `npm install`.
3. Скопируйте `.env.example` в `.env`.
4. В `.env` задайте `SESSION_SECRET` (случайная строка не короче 32 символов), `ROOT_EMAIL`, `ROOT_PASSWORD` (не короче 16 символов), `DATABASE_FILE`.
5. Выполните `npm run bootstrap` — создастся ROOT-аккаунт.
6. Выполните `npm start`.
7. Откройте `http://localhost:3000`.

Не публикуйте `.env`, не отправляйте пароль ROOT в чат, не загружайте его в Git.

## Основные API
- `POST /api/register` `{ "email":"...", "password":"..." }`
- `POST /api/login` `{ "email":"...", "password":"..." }`
- `POST /api/logout`
- `GET /api/me`
- `GET /api/admin/users?q=email` — только ROOT
- `POST /api/admin/users/:id/vip` `{ "days":30 }` или `{ "permanent":true }` — только ROOT
- `DELETE /api/admin/users/:id/vip` — только ROOT
- `POST /api/admin/users/:id/block` `{ "blocked":true }` — только ROOT
- `GET /api/admin/stats` — только ROOT
- `GET /api/health`

Для продакшена перед открытием регистрации обязательно добавить email verification, восстановление пароля, CSRF-защиту/проверку Origin, строгие лимиты запросов, резервные копии, мониторинг, HTTPS и тестирование безопасности. Админ-панель UI и управление ролями не должны опираться на скрытие кнопок — все проверки уже делаются сервером, но интерфейс ROOT нужно доделать.

## Оплата
`/api/payments/checkout` и `/api/payments/webhook` намеренно возвращают 501. Не добавляйте секреты и не пытайтесь принимать реальные платежи до договора, официальной спецификации, тестовых merchant credentials и проверки callback/webhook-подписей.
Не хранить PAN/CVV на AnimeStar. Использовать hosted checkout / redirect / токенизацию провайдера.

Для Victoriabank уточнить:
- подключение e-commerce для юрлица-резидента;
- специальный текущий счёт/страховой депозит и перечень документов;
- поддерживаемые валюты списания и валюты зачисления;
- разрешена ли подписочная модель и merchant-initiated recurring charges;
- правила возвратов, chargeback, 3-D Secure, webhook signature, тестовая среда;
- допускается ли деятельность видеостриминга по вашей модели прав на контент.

Банк на своей публичной странице указывает подключение e-commerce для юридических лиц — резидентов Республики Молдова и запрашивает описание бизнеса и клиентского обслуживания. Точные требования и возможность recurring-платежей необходимо подтвердить у банка письменно.

## Не готово
- нет реального платежного шлюза;
- нет публичного хостинга/домена;
- нет подтверждения email и восстановления пароля;
- нет полноценного ROOT UI;
- нет DRM/защиты видеопотока;
- нет лицензий на контент.


## International language preferences (Phase 2 update)
- Account preferences for interface, audio and subtitles.
- 40 language options in the starter UI.
- `PATCH /api/preferences/languages` saves a user's selections.
- The selected language is a preference only: actual audio/subtitle availability depends on the licensed provider and title-specific rights.
- FREE is planned up to 480p; paid VIP up to 1080p where the licensed stream supports it.
- Global prices and currency conversion are intentionally not activated until a merchant provider approves the business, currencies, countries, taxes and subscription billing.


## Phase 3: восстановление пароля и каталог

Добавлено:
- восстановление пароля через одноразовый случайный токен (в БД хранится только SHA-256-хеш, срок действия 30 минут);
- SMTP-письмо через настроенный почтовый сервер; в development ссылка выводится в консоль, в production SMTP обязателен;
- публичный поиск метаданных аниме через AniList GraphQL (названия, описание, жанры, обложки); AniList не предоставляет видеоправа и видеопотоки;
- ROOT-реестр видеопотоков, который принимает только HTTPS-домены из `LICENSED_STREAM_HOSTS`, и только при явном подтверждении прав;
- ROOT UI для добавления и отключения лицензированных потоков;
- публичный каталог отдаёт только метаданные активных записей с `rights_confirmed=1`; секретный/прямой URL потока не раскрывается публичным API.

### Настройка email для сброса пароля
В `.env` укажи `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` и `APP_BASE_URL` (публичный HTTPS URL сайта). Для production не используй обычный пароль почтового ящика: создай отдельный SMTP/API credential. Ссылка сброса должна вести на твой настоящий домен.

### Настройка лицензированного видеопоставщика
В `LICENSED_STREAM_HOSTS` перечисли точные домены поставщика через запятую. Получи письменное разрешение, которое охватывает воспроизведение/стриминг, страны, срок, качество, embed/API, CDN, субтитры и локализацию. В ROOT → «Лицензированный каталог видео» добавляй только URL, выданные поставщиком. Система не скачивает серии с сайтов третьих лиц.

### Переводы и новые серии
Поиск AniList даёт метаданные, а не факт выхода/наличия лицензии и не видеоматериал. Автоматический pipeline для новых серий можно подключать только к официальному feed/API поставщика: проверка прав по территории, получение разрешённого master/stream, перевод субтитров, проверка человеком, при отдельном разрешении — синтез/запись дубляжа, публикация языковых дорожек. Автоматический машинный перевод нельзя выдавать за профессионально проверенную локализацию.

### Важные ограничения перед production
Этот архив — подготовленная версия приложения, но не завершённый production-запуск. До открытия регистрации добавь email verification, CSRF/Origin-защиту, CAPTCHA/anti-bot, мониторинг, резервное копирование, антивирусную проверку загрузок (если появятся), DRM/подписанные короткоживущие ссылки и проверку безопасности. Настрой HTTPS, `NODE_ENV=production`, постоянный диск/БД и SMTP. Геопроверка территориальных прав и защищённая выдача stream URL ещё не реализованы; не открывай публичный просмотр, пока они не будут добавлены и протестированы. Веб-прокси должен корректно передавать HTTPS. Проведи тесты восстановления пароля и попыток перебора.

Платёжные реквизиты не вводятся в публичную форму и не хранятся в базе приложения. После одобрения банка интегрируется hosted checkout и проверяемый webhook; не проси пользователя вводить номер карты/CVV в AnimeStar.


## Phase 4: VIP Early Access, player and advertising slots

- VIP is positioned around early access to premieres, ad-free viewing and up to 1080p where the licensed provider supports it.
- ROOT can mark a title as `VIP Early Access` and set the official public release date/time (UTC). The API blocks non-VIP playback until that date; after the date, FREE accounts can play it too. Only use this when the contract explicitly grants early-window rights.
- Added a playback authorization endpoint. It checks login, active catalog status, rights confirmation, licensed stream host and VIP early-access entitlement before returning the provider stream URL.
- Added an HTML5 player with HLS.js support, adaptive HLS playback and an automatic resolution cap based on the account tier when the provider publishes a multi-resolution HLS ladder. The provider/CDN must enforce signed, short-lived URLs and actual rendition entitlements for robust production security.
- FREE viewers see an advertising placement slot; VIP viewers do not. The slot is only a placement in the UI: no ad network, advertiser billing, ad tracking or ad-serving integration is active yet. Add a compliant ad provider only after signing its contract and configuring consent/privacy controls.

### Player and performance requirements before public launch
The player cannot guarantee zero buffering: playback quality depends on the source, the viewer's connection, CDN capacity and the provider's encoding. For a reliable launch, use a licensed streaming provider/CDN with HLS or DASH adaptive bitrate, multiple renditions (including 480p and 1080p), signed expiring URLs, CORS configured for the AnimeStar domain, and preferably DRM where required by the license. The current starter player is a frontend integration and is not a substitute for a production CDN/DRM setup.

### VIP early-access rules
The `public_release_at` value is the official public availability date/time. VIP may play before that timestamp only when `early_access=1`. ROOT must not set an earlier release date unless the distributor's contract explicitly authorizes it. Territorial availability is stored as metadata but geo-enforcement still needs a trusted provider/CDN or server-side IP geolocation integration before production.

### Advertising model
FREE ad placements are visible only to non-VIP accounts. VIP users receive an ad-free interface. This does not yet serve paid ads or process advertiser payments; those require a separate ad network/contract, privacy consent, frequency caps and reporting.


## Phase 5: quality-based advertising
- FREE viewers can select 480p with no advertising or up to 1080p with an advertising placement, when the licensed source supports the requested resolution.
- VIP viewers can watch up to 1080p without AnimeStar advertising.
- The playback API accepts `?resolution=480` or `?resolution=1080`, checks the account entitlement and the licensed item's maximum resolution, and returns the permitted resolution plus `adsAllowed`.
- The ad placement is still only a UI slot; an actual ad network, advertiser billing, consent management and reporting must be integrated separately.


## Phase 6 — зарегистрированные комментарии
- Любой посетитель может читать комментарии к опубликованным лицензированным позициям каталога.
- Публикация комментариев доступна только после регистрации и входа в аккаунт (проверка сессии на сервере).
- Ограничение длины — 1–1000 символов; добавлен rate limit для защиты от спама.
- ROOT может просматривать последние комментарии и удалять неподходящие через `/admin.html`.
- Комментарии привязаны к аккаунту и удаляются при удалении соответствующего аккаунта или позиции каталога.

## Публикация на Render
В корне репозитория есть Blueprint `render.yaml`: он публикует приложение с бесплатным web service по адресу `https://animestar.onrender.com` (если это имя свободно в Render). В Render выберите `New` → `Blueprint` и подключите этот GitHub-репозиторий.

При создании сервиса задайте `ROOT_EMAIL`, уникальный `ROOT_PASSWORD` длиной не менее 16 символов и `APP_BASE_URL` (публичный HTTPS URL Render). Секреты не отправляйте в чат и не сохраняйте в Git. Blueprint запускает `npm run bootstrap` при старте, чтобы создать ROOT-аккаунт, если его ещё нет.

**Ограничения бесплатного тарифа:** сервис может засыпать после простоя, поэтому первый запрос после паузы может загружаться дольше. Файловая система не постоянная: аккаунты, комментарии и каталог SQLite могут потеряться при перезапуске или новом deploy. Для постоянного хранения базы и сессий нужен тариф с persistent disk. Свой домен можно привязать отдельно в настройках Render и DNS.

После deploy проверьте `/api/health`, регистрацию и вход. Для восстановления пароля настройте SMTP-переменные в Render. Данные для ROOT храните только в защищённых переменных Render.

`/api/catalog/featured` показывает настоящие названия, постеры и описания из публичной AniList API. Это метаданные, не лицензия и не видео. Смотреть можно только элементы в ROOT → лицензированном каталоге после заключения договора и получения разрешённого потока. Платежи VIP пока выключены: VIP можно назначать вручную из ROOT до интеграции одобренного эквайринга.

Перед публичной регистрацией рекомендуется завершить email verification, CSRF/Origin защиту, CAPTCHA, аудит безопасности, резервное копирование и мониторинг. Этот starter deployment не является подтверждением прохождения независимого security audit.
