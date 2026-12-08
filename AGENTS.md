# Real-time Collaboration PoC for Re:Earth Visualizer

## Overview
This repository is a proof-of-concept (PoC) prototype demonstrating a real-time collaboration architecture intended for later integration into Re:Earth Visualizer. It focuses on structural scaffolding, not business logic.

## Architecture

The system is split into `backend` and `frontend` components.

### Backend
- **WebSocket Hub**: Central connection manager responsible for accepting WebSocket connections, maintaining active client sessions, broadcasting messages, and routing events to the appropriate room/handler.
- **Rooms**: Logical collaboration spaces that isolate state and participants. Each room tracks connected clients, manages join/leave lifecycle, and scopes message delivery to room members.
- **Handlers**: Message/command entry points that parse incoming WebSocket events, validate payloads, and delegate work to services. Handlers keep transport concerns separate from domain logic.
- **Services**: Business/domain coordination layer (to be implemented). Services encapsulate collaboration rules, state synchronization, and orchestration between rooms and persistence/integration points.
- **Models**: Shared backend data structures and contracts (to be implemented), such as room, client/session, and message/event schemas.
- **Auth (JWT)**: Full JWT authorization is implemented. `POST /login` accepts `{"username":"test","password":"password"}` and returns a signed HS256 token (24h TTL, secret `my_secret_key`). The WebSocket endpoint requires a valid token via `?token=...` (or an `Authorization: Bearer <token>` header) and rejects invalid/missing tokens with `401 Unauthorized`.
- **Persistence (MongoDB)**: Chat history is stored persistently in MongoDB. The server connects to `mongodb://localhost:27017`, database `reearth_poc`, collection `messages`; each document contains room, author, text, and UTC time.
- **Redis Pub/Sub**: Multiple server instances synchronize room events through Redis (`localhost:6379`). Local clients are served immediately, while chat, movement, presence, and lock events are also published to `reearth_room_{roomID}`; a background subscriber forwards/applies events from other server instances for local room clients.

### Frontend
- **index.html**: Self-contained browser client (HTML + CSS + JS, no build step). Login screen posts to `/login` and keeps the JWT in memory; main screen opens the room WebSocket, shows connection status, and syncs a draggable square via `{"type":"move","x":...,"y":...}` messages. The backend port is selected via the URL query parameter `port` (e.g. `index.html?port=8081`); default is `8080`, and the same port is used for both `/login` and `/ws`.
- **src/**: Client-side application source (to be implemented). Expected to provide further connection/state management and room/session UI.

## Project Structure
```text
.
├── AGENTS.md
├── backend/
│   ├── auth.go
│   ├── db.go
│   ├── main.go
│   ├── redis.go
│   ├── handlers/
│   ├── models/
│   └── services/
└── frontend/
    ├── index.html
    └── src/
```

## Реализованные функции

Раздел фиксирует фактически реализованное поведение PoC и служит спецификацией для дальнейшей интеграции. Требования имеют идентификаторы для трассировки к тестам.

### FR-AUTH: JWT-авторизация

- **FR-AUTH-01**: Сервер ДОЛЖЕН предоставлять эндпоинт `POST /login`, принимающий JSON `{"username": string, "password": string}`.
- **FR-AUTH-02**: При корректных учетных данных (`test` / `password`) сервер ДОЛЖЕН вернуть `200 OK` и JSON `{"token": string}`; токен подписывается алгоритмом HS256, срок жизни — 24 часа.
- **FR-AUTH-03**: При неверных учетных данных сервер ДОЛЖЕН вернуть `401 Unauthorized` и не выдавать токен.
- **FR-AUTH-04**: Подпись токена ДОЛЖНА проверяться секретом `my_secret_key`; токены с неверной подписью, истекшим сроком или неподдерживаемым алгоритмом считаются недействительными.
- **FR-AUTH-05**: WebSocket-подключение ДОЛЖНО требовать валидный токен, переданный через query-параметр `token` или заголовок `Authorization: Bearer <token>`; при его отсутствии/недействительности сервер ДОЛЖЕН отклонить подключение с `401 Unauthorized` до апгрейда протокола.
- **FR-AUTH-06**: Эндпоинт `POST /login` ДОЛЖЕН возвращать CORS-заголовки и корректно обрабатывать preflight `OPTIONS`, чтобы клиент мог открываться по `file://`.

### FR-ROOM: WebSocket-комнаты

- **FR-ROOM-01**: Сервер ДОЛЖЕН принимать WebSocket-соединения по `ws://localhost:8080/ws?room=<room>&token=<jwt>`.
- **FR-ROOM-02**: Клиенты с одинаковым значением `room` ДОЛЖНЫ быть объединены в одну логическую комнату; при отсутствии параметра `room` используется комната `default`.
- **FR-ROOM-03**: Сообщение клиента ДОЛЖНО рассылаться всем остальным участникам его комнаты и НЕ ДОЛЖНО возвращаться отправителю.
- **FR-ROOM-04**: Комнаты ДОЛЖНЫ быть изолированы: сообщения из одной комнаты НЕ ДОЛЖНЫ доставляться клиентам другой комнаты.
- **FR-ROOM-05**: При отключении клиента сервер ДОЛЖЕН удалять его сессию из комнаты; пустые комнаты ДОЛЖНЫ освобождаться.

### FR-SYNC: Синхронизация курсора (перетаскиваемого маркера)

- **FR-SYNC-01**: Клиент ДОЛЖЕН отображать перетаскиваемый маркер (квадрат) в пределах рабочей области.
- **FR-SYNC-02**: При перемещении маркера клиент ДОЛЖЕН отправлять сообщение контракта `{"type":"move","x":number,"y":number}` для синхронизации в реальном времени; при отпускании маркера клиент ДОЛЖЕН отправлять `{"type":"move_end","x":number,"y":number}` (финальная позиция), где `x`/`y` — координаты верхнего левого угла маркера относительно рабочей области.
- **FR-SYNC-03**: При получении сообщения `type=move` клиент ДОЛЖЕН обновить позицию маркера; координаты ДОЛЖНЫ ограничиваться границами рабочей области.
- **FR-SYNC-04**: Клиент ДОЛЖЕН отображать статус соединения (`подключено` / `отключено` / `подключение...` / `ошибка соединения`).
- **FR-SYNC-05**: JWT-токен ДОЛЖЕН храниться только в памяти страницы и не персистироваться в `localStorage`/`sessionStorage`.

### FR-PRESENCE: Активные пользователи комнаты

- **FR-PRESENCE-01**: При подключении нового клиента сервер ДОЛЖЕН разослать всем участникам комнаты сообщение `{"type":"presence","users":[string,...]}` со списком ID всех активных клиентов этой комнаты.
- **FR-PRESENCE-02**: При отключении клиента сервер ДОЛЖЕН разослать обновлённый список активных клиентов всем оставшимся участникам комнаты; отключившийся клиент в список не входит.
- **FR-PRESENCE-03**: Список `users` ДОЛЖЕН быть детерминированным (отсортирован по ID) и включать самого получателя.
- **FR-PRESENCE-04**: Клиент ДОЛЖЕН отображать блок «Активные пользователи» по данным последнего сообщения `type=presence`; при отсутствии участников список пуст.
- **FR-PRESENCE-05**: Сервер ДОЛЖЕН публиковать в Redis событие `presence_update` с локальным списком клиентов комнаты при подключении/отключении; экземпляр, получивший событие, ДОЛЖЕН обновить общий список пользователей комнаты и разослать его локальным клиентам.

### FR-ACTIVITY: Индикация перемещения объекта

- **FR-ACTIVITY-01**: При начале перетаскивания маркера (`pointerdown`) клиент ДОЛЖЕН отправить сообщение `{"type":"moving"}`.
- **FR-ACTIVITY-02**: При завершении перетаскивания (`pointerup`/`pointercancel`) клиент ДОЛЖЕН отправить сообщение `{"type":"stopped"}`.
- **FR-ACTIVITY-03**: Сервер ДОЛЖЕН пересылать сообщения `type=moving` и `type=stopped` остальным участникам комнаты, не возвращая их отправителю.
- **FR-ACTIVITY-04**: При получении `type=moving` клиент ДОЛЖЕН показывать в статус-баре «Кто-то перемещает объект...»; при получении `type=stopped` — скрывать индикатор.

### FR-CHAT: Встроенный чат и история сообщений

- **FR-CHAT-01**: Сервер ДОЛЖЕН принимать сообщение `{"type":"chat","text":string}`, дополнять его автором (ID клиента) и временем (UTC) и рассылать всем участникам комнаты, включая отправителя.
- **FR-CHAT-02**: Сервер ДОЛЖЕН хранить историю чата в MongoDB (коллекция `messages`); при загрузке выбираются последние 20 сообщений комнаты, отсортированные по времени.
- **FR-CHAT-03**: При подключении нового клиента сервер ДОЛЖЕН загрузить историю его комнаты из MongoDB и отправить её в формате `{"type":"history","messages":[{"type":"chat","author":string,"text":string,"time":string},...]}`.
- **FR-CHAT-04**: История чата ДОЛЖНА быть изолирована по комнатам (поле `room` в документах MongoDB) и не смешиваться между ними.
- **FR-CHAT-05**: Клиент ДОЛЖЕН отображать блок «Чат» со списком сообщений и полем ввода; при отправке отправлять `type=chat`, а при получении `type=chat`/`type=history` отображать сообщения с указанием автора и времени.
- **FR-CHAT-06**: Сервер ДОЛЖЕН ограничивать частоту чата: не более 1 сообщения в 5 секунд от одного клиента; сообщения сверх лимита игнорируются.

### Блокировка объектов (Layer-level locking)

- **FR-LOCK-01**: Hub ДОЛЖЕН хранить владельца блокировки отдельно для каждой комнаты (room → client ID).
- **FR-LOCK-02**: При получении `{"type":"lock"}` сервер ДОЛЖЕН назначить отправителя владельцем, если объект свободен или уже принадлежит ему, и разослать всем участникам комнаты `{"type":"locked","owner":"<client-id>"}`.
- **FR-LOCK-03**: Если блокировка уже принадлежит другому клиенту, сервер НЕ ДОЛЖЕН передавать владение; вместо этого он подтверждает текущего владельца сообщением `locked` (оптимистичная блокировка без перехвата).
- **FR-LOCK-04**: При получении `{"type":"unlock"}` от текущего владельца сервер ДОЛЖЕН снять блокировку и разослать всем `{"type":"unlocked"}`; `unlock` от не-владельца игнорируется.
- **FR-LOCK-05**: Сервер ДОЛЖЕН игнорировать `{"type":"move",...}` от клиента, не являющегося текущим владельцем блокировки.
- **FR-LOCK-06**: При отключении клиента-владельца блокировка ДОЛЖНА автоматически сниматься, а остальным участникам комнаты — рассылаться `{"type":"unlocked"}`.
- **FR-LOCK-07**: При подключении клиент ДОЛЖЕН получать свой ID (`{"type":"identity","id":...}`) и текущее состояние блокировки (`locked`/`unlocked`), чтобы корректно отличать свою блокировку от чужой.
- **FR-LOCK-08**: Клиент ДОЛЖЕН отправлять `lock` при `pointerdown` и `unlock` при `pointerup`/`pointercancel`; при чужой блокировке маркер становится красным/полупрозрачным и недоступным для перетаскивания (`pointer-events: none`), при `unlocked` — восстанавливает синий цвет и интерактивность.
- **FR-LOCK-09**: Если владелец блокировки не двигал объект более 10 секунд (PoC-порог; в ТЗ — 5 минут), сервер ДОЛЖЕН автоматически снять блокировку и разослать `{"type":"unlocked"}`; любое принятое `move` владельца продлевает блокировку.
- **FR-LOCK-10**: События `lock`/`unlock` с идентификатором владельца ДОЛЖНЫ публиковаться в Redis-канал комнаты; экземпляр, получивший событие, ДОЛЖЕН обновить локальное состояние блокировки и разослать своим клиентам `locked`/`unlocked`.

### FR-UNDO: Undo/Redo (история действий)

- **FR-UNDO-01**: Сервер ДОЛЖЕН хранить для каждого клиента в комнате историю последних 10 действий (конечных позиций квадрата) в порядке выполнения; при переполнении самое старое действие удаляется.
- **FR-UNDO-02**: При получении `{"type":"undo"}` сервер ДОЛЖЕН откатить последнее действие этого клиента (если история позволяет), обновить текущую позицию и разослать `{"type":"move","x":...,"y":...}` всем участникам комнаты, включая отправителя. Повторные `undo` откатывают дальше по стеку истории (до 10 шагов).
- **FR-UNDO-03**: При получении `{"type":"redo"}` сервер ДОЛЖЕН вернуть отменённое действие и также разослать обновлённую позицию всем участникам комнаты. Повторные `redo` возвращают вперёд по стеку.
- **FR-UNDO-04**: `undo`/`redo` НЕ являются новыми действиями и НЕ записываются в основной стек истории — они только перемещают указатель между стеком Undo и стеком Redo. При новом действии `move_end` стек Redo полностью очищается (новая ветка истории). Ограничение в 10 шагов применяется к стеку Undo (реальным конечным позициям). В историю записывается только финальная позиция (`type=move_end`), а промежуточные `move` используются только для realtime-синхронизации.
- **FR-UNDO-05**: Клиент ДОЛЖЕН предоставлять кнопки «Undo» и «Redo», отправляющие `{"type":"undo"}` и `{"type":"redo"}` соответственно.

## Безопасность

- **SEC-01 — Лимит размера сообщений**: входящий WebSocket-пакет длиннее 1024 байт не обрабатывается; отправителю возвращается `{"type":"error","error":"message too large"}`. Соединение и обработка последующих сообщений сохраняются.
- **SEC-02 — Валидация JSON**: перед обработкой payload проверяется `json.Valid`; невалидный JSON не маршрутизируется и не сохраняется, отправителю возвращается `{"type":"error","error":"invalid JSON"}`. Ошибки декодирования в ожидаемую схему также игнорируются (`{"type":"error","error":"invalid message"}`) без падения сервера.

## Масштабируемость (Redis Pub/Sub)

- Каждый экземпляр сервера при старте подключается к Redis `localhost:6379` и получает уникальный `serverID`.
- Сервер поддерживает запуск на разных портах через аргумент `--port` (по умолчанию `8080`), что позволяет запускать несколько экземпляров на одной машине для тестирования горизонтального масштабирования.
- Фронтенд выбирает порт backend через URL-параметр `port` (например, `frontend/index.html?port=8081`) и использует его и для `/login`, и для `/ws`; без параметра используется `8080`.
- События комнаты публикуются в канал `reearth_room_{roomID}` в конверте `{"origin": string, "payload": <сообщение>}`.
- Локальная рассылка выполняется сразу; после неё в Redis публикуются `chat`, `move`, `moving`, `stopped`, события блокировки `lock`/`unlock`, события presence (`presence_update`), а также результаты `undo`/`redo`.
- Фоновая горутина подписана на шаблон `reearth_room_*`; при получении конверта с чужим `origin` сервер обрабатывает его и синхронизирует локальное состояние комнаты (в т.ч. lock/presence) с рассылкой локальным клиентам; остальные события комнаты ретранслируются локальным клиентам.
- Сообщения с собственным `origin` игнорируются, поэтому экземпляр не дублирует свои же события.
- История чата сохраняется в MongoDB один раз сервером-источником; при получении события из Redis повторная запись не выполняется.
- Блокировки синхронизируются между экземплярами через Redis: события `lock`/`unlock` содержат владельца, а получивший их экземпляр обновляет локальное состояние и рассылает своим клиентам `locked`/`unlocked`.
- Presence синхронизируется между экземплярами через Redis: при подключении/отключении клиентa сервер публикует `presence_update` со своим локальным списком клиентов комнаты; получившие экземпляры объединяют списки и рассылают актуальный `presence` локальным клиентам.
- При истечении таймаута блокировки и при отключении владельца событие `unlock` также публикуется в Redis.
- Текущее ограничение PoC: undo-история остаётся локальной для каждого экземпляра.

## Интеграция с Re:Earth Visualizer (выполнено)

Раздел фиксирует фактический результат интеграции PoC с локальным экземпляром Re:Earth Visualizer. Интеграция выполнена и проверена вручную.

### Архитектура

- **Re:Earth Visualizer** запускается локально в связке Docker Desktop + WSL2:
  - **Re:Earth API** — контейнер `reearth-visualizer-dev` (`air` собирает и запускает Go API), наружу публикуется как `8081:8080` (хост `8081` → контейнер `8080`).
  - **Фронтенд** — Vite (`yarn start`) в WSL; слушает `0.0.0.0:3000` и доступен с Windows по `http://localhost:3000`.
- **Go-сервер PoC** работает нативно на Windows на **8080** и не конфликтует с API Re:Earth (8081).
- **Плагин Re:Earth** (`plugin/collab-widget.js` + `plugin/reearth.yml`, тип `widget`) исполняется в Plugin Playground; внутри iframe открывает собственный WebSocket к PoC: `ws://localhost:8080/ws?room=<room>&token=<jwt>` (токен получает через `POST /login` из iframe).
- Поток данных: `Re:Earth UI (Vite :3000)` → `Re:Earth API (:8081)` → плагин → `WebSocket :8080` (PoC Hub/Rooms) ↔ `frontend/index.html`.

Порт `8081` выбран потому, что `8080` уже занят PoC-сервером на Windows (Docker не может опубликовать занятый порт); фронтенд обращается к Re:Earth API по `http://localhost:8081`, а плагин — к PoC на `8080`.

### Протоколы синхронизации

- **Движение камеры ↔ позиция квадрата (`camera`/`move`)**:
  - `index.html` при перетаскивании отправляет `move`/`move_end`, а также дублирует позицию как `camera`.
  - Плагин при движении карты отправляет `{"type":"camera","lat":..,"lng":..}` и при получении выполняет `reearth.camera.flyTo`.
  - `index.html` нормализует входящий `camera` (`lat`/`lng`) в пиксели рабочей области (масштабирование `lng→x`, `lat→y`) и обратно при отправке, поэтому квадрат не «улетает» в угол.
- **Чат (`chat`)**: обе стороны отправляют `{"type":"chat","text":..}`; сервер дополняет сообщение автором и временем (UTC), рассылает всем участникам, возвращает историю (`history`) при подключении и сохраняет в MongoDB (`reearth_poc.messages`).
- **Блокировка объекта (`lock`/`unlock` → `locked`/`unlocked`)**: `pointerdown` → `lock`, `pointerup`/`pointercancel` → `unlock`; сервер назначает владельца на комнату, рассылает `locked`/`unlocked`, игнорирует `move` от не-владельца и снимает блокировку при отключении владельца или по таймауту. Синхронизируется между Re:Earth и `index.html`.
- Также в комнате транслируются `moving`/`stopped`, `presence` и результаты `undo`/`redo`.

### Особенности запуска (порты 3000, 8080, 8081; netsh portproxy)

- Порты: **Vite — 3000**, **PoC Go-сервер — 8080**, **Re:Earth API — 8081**.
- Vite обязан слушать все интерфейсы: в `web/vite.config.ts` — `server: { host: true, port: 3000, strictPort: true }`.
- Windows 10 не поддерживает `networkingMode=mirrored` в WSL2 (фактический режим — `nat`), поэтому `localhost` из Windows в WSL не пробрасывается. Доступ к Vite (:3000) организуется через `netsh` portproxy:
  ```powershell
  $ip = (wsl hostname -I).Trim().Split(' ')[0]
  netsh interface portproxy add v4tov4 listenport=3000 listenaddress=127.0.0.1 connectport=3000 connectaddress=$ip
  ```
  IP WSL меняется после перезагрузки — команду нужно повторить. API Re:Earth (:8081) публикуется самим Docker и проброса не требует.
- Порядок запуска: `cd server && make d-run` (или `docker compose --profile accounts up -d reearth-visualizer-dev`), затем `cd web && yarn start`; PoC-сервер — `cd backend && go run .` (:8080).
- iframe плагина в Re:Earth работает в sandbox **без `allow-forms`**, поэтому нативная отправка формы блокируется (событие `submit` не возникает). В плагине это обойдено: кнопка «Отправить» имеет `type="button"`, а отправка вызывается по `click`/`Enter` (функция `submitChat`).

### Ограничения

- **Undo/Redo локальны** для каждого экземпляра сервера (не распределены между инстансами).
- Модель синхронизации — базовая трансляция событий **без OT/CRDT**; конфликты произвольного параллельного редактирования не разрешаются (используется layer-level lock).
- События `camera` между экземплярами сервера не публикуются в Redis (синхронизируются в пределах одного инстанса); `chat`/`move`/`lock` синхронизируются через Redis.
- Авторизация и защита — на уровне PoC (JWT с секретом `my_secret_key`, без TLS), не для промышленной эксплуатации.

## Run & Test Rules (PoC Stage)

### Current State
- Backend WebSocket hub, rooms, and broadcast are implemented.
- Full JWT authorization is implemented via `POST /login`; WebSocket connections are protected by token validation.
- Chat history is persisted in MongoDB (`reearth_poc.messages`); in-memory history storage has been removed.
- Redis Pub/Sub broadcasting across server instances is implemented; chat, movement, and lock events are synchronized between instances.
- The server port is configurable via `--port` (default `8080`) for running multiple instances.
- Frontend client `frontend/index.html` can log in, connect to a room, and sync a draggable square; the backend port is configurable via `?port=`.
- The Re:Earth plugin (`plugin/collab-widget.js` + `reearth.yml`) is integrated with a local Re:Earth Visualizer instance (camera/move, chat, lock/unlock); see «Интеграция с Re:Earth Visualizer (выполнено)».

### Run Flow
- **MongoDB**: `mongod` must be running on `localhost:27017`.
- **Redis**: `redis-server` must be running on `localhost:6379`.
- **Backend**: `cd backend && go run .` starts the server on `:8080`. Use `go run . --port 8081` to start another instance. Obtain a token with `POST /login`, then connect to `ws://localhost:<port>/ws?room=<room>&token=<jwt>`.
- **Frontend**: Open `frontend/index.html` directly in a browser (no build step), log in with `test` / `password`, then click "Подключиться к комнате". `/login` sends CORS headers so `file://` access works. Use `frontend/index.html?port=8081` to connect the client to a server on another port.

## Тестирование

Раздел описывает приёмочные проверки PoC. Каждый тест-кейс трассируется к требованиям из раздела «Реализованные функции».

### Предусловия

- Установлен Go (версия из `backend/go.mod`) и современный браузер.
- MongoDB запущена на `localhost:27017`.
- Redis запущен на `localhost:6379`.
- Свободен порт `8080` (или выбранный через `--port`).
- Зависимости загружены: `cd backend && go mod download`.

### Запуск стенда

1. Запустить сервер:
   ```bash
   cd backend
   go run .
   ```
   Ожидаемо: лог `WebSocket server listening on :8080`.
2. Открыть `frontend/index.html` напрямую в браузере (сборка не требуется).
3. Открыть второе окно/вкладку с тем же `frontend/index.html` — оно будет играть роль второго участника.

### TC-AUTH-01: Успешный вход
- **Трассировка**: FR-AUTH-01, FR-AUTH-02.
- **Шаги**: ввести `test` / `password`, нажать «Войти».
- **Ожидаемо**: ответ `POST /login` — `200 OK`; происходит переход на основной экран; токен хранится в памяти страницы.

### TC-AUTH-02: Отказ при неверных данных
- **Трассировка**: FR-AUTH-03.
- **Шаги**: ввести `test` / `wrong`, нажать «Войти».
- **Ожидаемо**: ответ `401 Unauthorized`; токен не выдаётся; отображается сообщение об ошибке.

### TC-WS-01: Подключение к комнате
- **Трассировка**: FR-ROOM-01, FR-ROOM-02, FR-SYNC-04.
- **Шаги**: после входа нажать «Подключиться к комнате» в обоих окнах.
- **Ожидаемо**: статус меняется на «подключение...», затем «подключено»; сервер логирует вход клиентов в комнату `test`.

### TC-SYNC-01: Синхронизация маркера между окнами
- **Трассировка**: FR-SYNC-01, FR-SYNC-02, FR-SYNC-03.
- **Шаги**: в окне A перетащить квадрат в новую позицию; наблюдать окно B.
- **Ожидаемо**: в окне B маркер перемещается в ту же позицию; отправитель (окно A) не получает эхо-сообщение; координаты не выходят за границы рабочей области.

### TC-ROOM-01: Изоляция комнат
- **Трассировка**: FR-ROOM-04.
- **Шаги**: в окне A использовать `room=test`, в окне B — `room=other` (изменить значение константы `ROOM` во втором экземпляре `frontend/index.html`). Переместить маркер в окне A.
- **Ожидаемо**: окно B не обновляется, так как находится в другой комнате.

### TC-AUTH-03: Защита WebSocket при невалидном токене
- **Трассировка**: FR-AUTH-05.
- **Шаги**: выполнить запрос без токена или с испорченным токеном:
  ```bash
  curl -i "http://localhost:8080/ws?room=test"
  curl -i "http://localhost:8080/ws?room=test&token=invalid"
  ```
- **Ожидаемо**: оба запроса возвращают `401 Unauthorized` без выполнения протокольного апгрейда.

### TC-LIFECYCLE-01: Отключение и очистка комнаты
- **Трассировка**: FR-ROOM-05.
- **Шаги**: закрыть окно/вкладку с активным соединением; при необходимости повторить для всех клиентов комнаты.
- **Ожидаемо**: сервер логирует выход клиента; после отключения последнего участника запись комнаты освобождается.

### Критерии приёмки

- Все тест-кейсы выше проходят на чистом запуске стенда.
- `cd backend && go build ./...` и `go vet ./...` завершаются без ошибок.
- Поведение подтверждено минимум на двух одновременно открытых клиентах.

### Автоматизированные проверки (план)

- **Unit-тесты**: валидация JWT (подпись, срок, алгоритм), логика комнат (join/leave, очистка пустых комнат).
- **Интеграционные тесты**: маршрутизация сообщений между несколькими WebSocket-клиентами, изоляция комнат, отказ при невалидном токене.
- Запуск: `cd backend && go test ./...` (после добавления тестовых файлов).

## Integration Intent
This PoC is designed with future integration into Re:Earth Visualizer in mind:
- Keep collaboration transport (hub/rooms/handlers) modular and separable from Visualizer-specific UI.
- Define clear message contracts/models to ease mapping to Visualizer scene/collaboration events.
- Favor boundaries that allow backend collaboration services to be embedded or connected as an external service in Re:Earth Visualizer.
