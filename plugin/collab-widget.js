const DEFAULT_SERVER_PORT = 8080;
const DEFAULT_ROOM = "test";

function toPort(value, fallback) {
  const port = Number(value);
  if (port > 0 && port < 65536 && Math.floor(port) === port) {
    return port;
  }
  return fallback;
}

function toRoom(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function toBool(value) {
  return value === true || value === "true" || value === 1 || value === "1";
}

// Reads the server list from the widget settings. Supports the new "servers"
// list (reearth.yml schema group "servers") and keeps backward compatibility
// with the legacy single "serverPort" setting (default 8080 / room "test").
function resolveServers() {
  let property = null;
  try {
    property =
      reearth.extension && reearth.extension.widget
        ? reearth.extension.widget.property
        : null;
  } catch (e) {
    console.error(e);
  }

  const defaultGroup = property && property.default ? property.default : {};
  const baseRoom = toRoom(
    defaultGroup.room !== undefined
      ? defaultGroup.room
      : property
        ? property.room
        : null,
    DEFAULT_ROOM
  );
  const legacyPort = toPort(
    defaultGroup.serverPort !== undefined
      ? defaultGroup.serverPort
      : property
        ? property.serverPort
        : null,
    DEFAULT_SERVER_PORT
  );

  const rawServers =
    property && Array.isArray(property.servers) ? property.servers : [];
  const servers = [];
  const seen = {};

  rawServers.forEach(function (entry) {
    if (!entry) {
      return;
    }
    const port = toPort(entry.port, null);
    if (!port || seen[port]) {
      return;
    }
    seen[port] = true;
    servers.push({
      port: port,
      room: toRoom(entry.room, baseRoom),
      relay: toBool(entry.relay),
    });
  });

  // Backward compatibility: no configured list => single legacy server.
  if (servers.length === 0) {
    servers.push({ port: legacyPort, room: baseRoom, relay: false });
  }

  return servers;
}

const SERVERS = resolveServers();
const SERVERS_JSON = JSON.stringify(SERVERS).replace(/</g, "\\u003c");

const IFRAME_HTML = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body>
<script>
(function () {
  var SERVERS = ${SERVERS_JSON};
  var USERNAME = "test";
  var PASSWORD = "password";
  var FALLBACK_TOKEN =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ0ZXN0IiwiaWF0IjoxNzk2NjM2MTM5LCJleHAiOjIxMTE5OTYxMzl9.iKWuLW1OYTgMTmfFUxqu-diGEC8c9XsYg8pshVYXu6g";

  var connections = SERVERS.map(function (server) {
    return {
      port: server.port,
      room: server.room,
      relay: !!server.relay,
      socket: null,
      state: "disconnected",
      manualClose: false,
      errored: false,
    };
  });

  var session = 0;
  var button = null;
  var nameInput = null;
  var statusEl = null;
  var serversEl = null;
  var logEl = null;
  var chatList = null;
  var chatForm = null;
  var chatInput = null;
  var chatSend = null;
  var chatKeys = {};

  var labels = {
    connected: "подключено",
    connecting: "подключение...",
    disconnected: "отключено",
    error: "ошибка соединения",
  };

  function buildUi() {
    var style = document.createElement("style");
    style.textContent = [
      ".collab-wrap{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:12px;color:#1f2933;box-sizing:border-box}",
      ".collab-title{font-size:15px;font-weight:600;margin-bottom:10px}",
      ".collab-label{display:block;font-size:12px;color:#52606d;margin-bottom:4px}",
      ".collab-input{width:100%;box-sizing:border-box;padding:6px 8px;margin-bottom:8px;border:1px solid #cbd2d9;border-radius:4px;font-size:13px}",
      ".collab-btn{width:100%;padding:8px 10px;border:none;border-radius:4px;background:#2563eb;color:#fff;font-size:13px;cursor:pointer}",
      ".collab-btn:hover{background:#1d4ed8}",
      ".collab-status{margin-top:10px;font-size:12px;padding:6px 8px;border-radius:4px;background:#f0f4f8;color:#52606d}",
      ".collab-status.connected{background:#def7ec;color:#03543f}",
      ".collab-status.connecting{background:#fef3c7;color:#92400e}",
      ".collab-status.error{background:#fde8e8;color:#9b1c1c}",
      ".collab-servers{margin-top:8px;display:flex;flex-direction:column;gap:2px}",
      ".collab-server-line{font-size:11px;color:#52606d;display:flex;justify-content:space-between;gap:8px;padding:1px 0}",
      ".collab-server-name{overflow-wrap:anywhere}",
      ".collab-server-state{font-weight:600;color:#52606d}",
      ".collab-server-state.connected{color:#03543f}",
      ".collab-server-state.connecting{color:#92400e}",
      ".collab-server-state.error{color:#9b1c1c}",
      ".collab-log{margin-top:8px;font-size:11px;color:#616e7c;max-height:96px;overflow-y:auto}",
      ".collab-log-line{padding:1px 0}",
      ".collab-subtitle{font-size:13px;font-weight:600;margin:12px 0 6px}",
      ".collab-chat{max-height:140px;overflow-y:auto;border:1px solid #cbd2d9;border-radius:4px;padding:6px 8px;font-size:12px;color:#1f2933;background:#f8fafc}",
      ".collab-chat-empty{color:#9aa5b1;font-style:italic}",
      ".collab-chat-line{padding:2px 0;overflow-wrap:anywhere;line-height:1.35}",
      ".collab-chat-author{font-weight:600;color:#2563eb;margin-right:4px}",
      ".collab-chat-time{font-size:10px;color:#9aa5b1;margin-right:4px}",
      ".collab-chat-form{display:flex;gap:6px;margin-top:8px}",
      ".collab-chat-form .collab-input{margin-bottom:0;flex:1}",
      ".collab-chat-send{width:auto;flex:0 0 auto;padding:6px 10px}",
    ].join("");

    var wrap = document.createElement("div");
    wrap.className = "collab-wrap";
    wrap.innerHTML = [
      '<div class="collab-title">Collab Sync</div>',
      '<label class="collab-label" for="collab-name">Имя</label>',
      '<input id="collab-name" class="collab-input" type="text" placeholder="Ваше имя" value="Гость" />',
      '<button id="collab-connect" class="collab-btn">Подключиться к комнате</button>',
      '<div id="collab-status" class="collab-status disconnected">отключено</div>',
      '<div id="collab-servers" class="collab-servers"></div>',
      '<div class="collab-subtitle">Чат</div>',
      '<div id="collab-chat" class="collab-chat">',
      '<div class="collab-chat-empty">Сообщений пока нет</div>',
      "</div>",
      '<form id="collab-chat-form" class="collab-chat-form">',
      '<input id="collab-chat-input" class="collab-input" type="text" maxlength="500" placeholder="Сообщение..." autocomplete="off" />',
      '<button id="collab-chat-send" type="button" class="collab-btn collab-chat-send">Отправить</button>',
      "</form>",
      '<div id="collab-log" class="collab-log"></div>',
    ].join("");

    document.body.appendChild(style);
    document.body.appendChild(wrap);

    button = document.getElementById("collab-connect");
    nameInput = document.getElementById("collab-name");
    statusEl = document.getElementById("collab-status");
    serversEl = document.getElementById("collab-servers");
    logEl = document.getElementById("collab-log");
    chatList = document.getElementById("collab-chat");
    chatForm = document.getElementById("collab-chat-form");
    chatInput = document.getElementById("collab-chat-input");
    chatSend = document.getElementById("collab-chat-send");
  }

  function renderServers() {
    serversEl.textContent = "";
    connections.forEach(function (conn) {
      var line = document.createElement("div");
      line.className = "collab-server-line";

      var name = document.createElement("span");
      name.className = "collab-server-name";
      name.textContent = "localhost:" + conn.port + " / " + conn.room;
      line.appendChild(name);

      var state = document.createElement("span");
      state.className = "collab-server-state " + conn.state;
      state.textContent = labels[conn.state] || conn.state;
      line.appendChild(state);

      serversEl.appendChild(line);
    });
  }

  // Recomputes the aggregate status from all connections (connected if at
  // least one server is up) and notifies the parent plugin.
  function refreshStatus() {
    var up = 0;
    var connecting = 0;
    var errors = 0;

    connections.forEach(function (conn) {
      if (conn.state === "connected") {
        up += 1;
      } else if (conn.state === "connecting") {
        connecting += 1;
      } else if (conn.state === "error") {
        errors += 1;
      }
    });

    var state;
    var text;
    if (up > 0) {
      state = "connected";
      text = "подключено " + up + "/" + connections.length;
    } else if (connecting > 0) {
      state = "connecting";
      text = labels.connecting;
    } else if (errors > 0) {
      state = "error";
      text = labels.error;
    } else {
      state = "disconnected";
      text = labels.disconnected;
    }

    statusEl.className = "collab-status " + state;
    statusEl.textContent = text;
    button.textContent =
      state === "connected" || state === "connecting"
        ? "Отключиться"
        : "Подключиться к комнате";

    parent.postMessage({ type: "status", state: state }, "*");
    renderServers();
  }

  function addLog(text) {
    var line = document.createElement("div");
    line.className = "collab-log-line";
    line.textContent = text;
    logEl.appendChild(line);
    while (logEl.childNodes.length > 8) {
      logEl.removeChild(logEl.firstChild);
    }
  }

  function formatTime(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function chatKey(message) {
    return (
      (message.author || "") +
      "|" +
      (message.time || "") +
      "|" +
      (message.text || "")
    );
  }

  // Appends a chat message, skipping duplicates that can arrive from several
  // servers (e.g. two instances sharing the same Redis/MongoDB).
  function appendChat(message) {
    var key = chatKey(message);
    if (chatKeys[key]) {
      return;
    }
    chatKeys[key] = true;

    var empty = chatList.querySelector(".collab-chat-empty");
    if (empty) chatList.removeChild(empty);

    var line = document.createElement("div");
    line.className = "collab-chat-line";

    var author = document.createElement("span");
    author.className = "collab-chat-author";
    author.textContent = message.author || "unknown";
    line.appendChild(author);

    var time = document.createElement("span");
    time.className = "collab-chat-time";
    time.textContent = formatTime(message.time);
    line.appendChild(time);

    var text = document.createElement("span");
    text.textContent = message.text || "";
    line.appendChild(text);

    chatList.appendChild(line);
    chatList.scrollTop = chatList.scrollHeight;
  }

  function renderHistory(messages) {
    if (!messages || messages.length === 0) {
      return;
    }
    messages.forEach(appendChat);
    chatList.scrollTop = chatList.scrollHeight;
  }

  function openConnections() {
    return connections.filter(function (conn) {
      return conn.socket && conn.socket.readyState === WebSocket.OPEN;
    });
  }

  // Chat is sent to the first available server only, so a shared MongoDB does
  // not store the same message twice (Redis relays it to the other instances).
  function sendChat(text) {
    var targets = openConnections();
    if (targets.length === 0) {
      addLog("Чат недоступен: нет соединения");
      return false;
    }
    targets[0].socket.send(JSON.stringify({ type: "chat", text: text }));
    return true;
  }

  // Единая точка отправки из поля ввода. Вызывается по клику кнопки и по Enter,
  // а не только по submit формы: iframe плагина Re:Earth работает в sandbox
  // без allow-forms, поэтому нативное событие submit не генерируется.
  function submitChat() {
    var text = chatInput.value.trim();
    if (!text) {
      return false;
    }
    if (sendChat(text)) {
      chatInput.value = "";
      chatInput.focus();
      return true;
    }
    return false;
  }

  function buildUrl(conn, token) {
    return (
      "ws://localhost:" +
      conn.port +
      "/ws?room=" +
      encodeURIComponent(conn.room) +
      "&token=" +
      encodeURIComponent(token)
    );
  }

  // Requests a fresh JWT from one PoC backend. The iframe is sandboxed with a
  // null origin, so this only works because POST /login replies with
  // Access-Control-Allow-Origin: *.
  function fetchToken(port) {
    return fetch("http://localhost:" + port + "/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
    })
      .then(function (res) {
        if (!res.ok) {
          throw new Error("HTTP " + res.status);
        }
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.token) {
          throw new Error("no token in response");
        }
        return data.token;
      });
  }

  function broadcastCamera(lat, lng) {
    var payload = JSON.stringify({ type: "camera", lat: lat, lng: lng });
    connections.forEach(function (conn) {
      if (conn.socket && conn.socket.readyState === WebSocket.OPEN) {
        conn.socket.send(payload);
      }
    });
  }

  // Optional server-to-server bridge: inbound camera from a connection with
  // relay=true is forwarded to the other open connections. Disabled by default
  // to avoid loops when instances already share Redis.
  function relayCamera(source, lat, lng) {
    if (!source.relay) {
      return;
    }
    var payload = JSON.stringify({ type: "camera", lat: lat, lng: lng });
    connections.forEach(function (conn) {
      if (conn === source) {
        return;
      }
      if (conn.socket && conn.socket.readyState === WebSocket.OPEN) {
        conn.socket.send(payload);
      }
    });
  }

  function handleMessage(mySession, conn, event) {
    if (mySession !== session) {
      return;
    }
    var message;
    try {
      message = JSON.parse(event.data);
    } catch (e) {
      return;
    }
    if (!message) {
      return;
    }

    if (message.type === "camera") {
      if (typeof message.lat !== "number" || typeof message.lng !== "number") {
        return;
      }
      parent.postMessage(
        {
          type: "camera",
          lat: message.lat,
          lng: message.lng,
          port: conn.port,
        },
        "*"
      );
      relayCamera(conn, message.lat, message.lng);
      return;
    }

    if (message.type === "history") {
      renderHistory(Array.isArray(message.messages) ? message.messages : []);
      return;
    }

    if (message.type === "chat") {
      appendChat(message);
      return;
    }
  }

  function openSocket(mySession, conn, token) {
    if (mySession !== session || conn.manualClose) {
      return;
    }

    var ws;
    try {
      ws = new WebSocket(buildUrl(conn, token));
    } catch (e) {
      conn.state = "error";
      addLog(":" + conn.port + " — не удалось создать WebSocket: " + e.message);
      refreshStatus();
      return;
    }
    conn.socket = ws;

    ws.onopen = function () {
      if (mySession !== session || conn.manualClose) {
        return;
      }
      conn.state = "connected";
      addLog(":" + conn.port + " — соединение установлено");
      refreshStatus();
    };

    ws.onmessage = function (event) {
      handleMessage(mySession, conn, event);
    };

    ws.onerror = function () {
      if (mySession !== session) {
        return;
      }
      conn.errored = true;
      conn.state = "error";
      addLog(
        ":" +
          conn.port +
          " — ошибка WebSocket. Проверьте, что на localhost:" +
          conn.port +
          " запущен PoC-сервер (GET /login -> 405, GET /api/ping -> pong) и страница не открыта по HTTPS."
      );
      refreshStatus();
    };

    ws.onclose = function (event) {
      if (mySession !== session) {
        return;
      }
      conn.socket = null;
      addLog(
        ":" +
          conn.port +
          " — соединение закрыто: код " +
          event.code +
          (event.reason ? ", причина: " + event.reason : "")
      );
      if (conn.manualClose) {
        conn.state = "disconnected";
      } else if (!conn.errored) {
        conn.state =
          event.code === 1000 || event.code === 1001
            ? "disconnected"
            : "error";
      }
      conn.manualClose = false;
      conn.errored = false;
      refreshStatus();
    };
  }

  function openConnection(mySession, conn) {
    if (mySession !== session || conn.manualClose) {
      return;
    }

    fetchToken(conn.port)
      .catch(function (e) {
        addLog(
          ":" +
            conn.port +
            " — не удалось получить токен через POST /login (" +
            e.message +
            "). Использую встроенный токен."
        );
        return FALLBACK_TOKEN;
      })
      .then(function (token) {
        if (mySession !== session || conn.manualClose) {
          return;
        }
        openSocket(mySession, conn, token);
      });
  }

  function describeServers() {
    return connections
      .map(function (conn) {
        return "localhost:" + conn.port + "/" + conn.room;
      })
      .join(", ");
  }

  function disconnect(silent) {
    session += 1;
    connections.forEach(function (conn) {
      if (conn.socket) {
        conn.manualClose = true;
        try {
          conn.socket.close();
        } catch (e) {
          console.error(e);
        }
        conn.socket = null;
      }
      conn.state = "disconnected";
    });
    if (!silent) {
      addLog("Соединение закрыто пользователем");
      refreshStatus();
    }
  }

  function connect() {
    disconnect(true);
    var mySession = ++session;

    connections.forEach(function (conn) {
      conn.socket = null;
      conn.manualClose = false;
      conn.errored = false;
      conn.state = "connecting";
    });
    refreshStatus();
    addLog(
      "Подключение как " +
        nameInput.value +
        " к " +
        describeServers() +
        "..."
    );

    connections.forEach(function (conn) {
      openConnection(mySession, conn);
    });
  }

  function init() {
    buildUi();

    button.addEventListener("click", function () {
      var active = connections.some(function (conn) {
        return conn.state === "connected" || conn.state === "connecting";
      });
      if (active) {
        disconnect(false);
      } else {
        connect();
      }
    });

    // Кнопка имеет type="button" и обрабатывается по клику — это работает и в
    // sandbox-iframe без allow-forms, где событие submit формы не возникает.
    chatSend.addEventListener("click", function (e) {
      e.preventDefault();
      submitChat();
    });

    chatInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        submitChat();
      }
    });

    // Резервный путь: если iframe всё же разрешает формы (allow-forms).
    chatForm.addEventListener("submit", function (e) {
      e.preventDefault();
      submitChat();
    });

    window.addEventListener("message", function (event) {
      var message = event.data || {};
      if (message.type !== "camera") {
        return;
      }
      if (typeof message.lat !== "number" || typeof message.lng !== "number") {
        return;
      }
      broadcastCamera(message.lat, message.lng);
    });

    window.addEventListener("unload", function () {
      disconnect(true);
    });

    refreshStatus();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
</script>
</body>
</html>
`;

let connected = false;
let suppressUntil = 0;
let lastSentAt = 0;
let lastSentLat = null;
let lastSentLng = null;
let lastHeight = 1000;
let lastAppliedAt = 0;
let lastAppliedLat = null;
let lastAppliedLng = null;

reearth.ui.show(IFRAME_HTML);

function currentHeight() {
  try {
    const position = reearth.camera.position;
    if (position && typeof position.height === "number") {
      return position.height;
    }
  } catch (e) {
    console.error(e);
  }
  return lastHeight;
}

function applyRemoteCamera(lat, lng) {
  const now = Date.now();

  // Skip duplicates: two servers can deliver the same camera event (e.g. when
  // they share Redis), so apply only one flyTo within a short window.
  if (
    lastAppliedLat !== null &&
    Math.abs(lat - lastAppliedLat) < 1e-9 &&
    Math.abs(lng - lastAppliedLng) < 1e-9 &&
    now - lastAppliedAt < 150
  ) {
    return;
  }

  lastAppliedLat = lat;
  lastAppliedLng = lng;
  lastAppliedAt = now;
  suppressUntil = now + 1500;

  try {
    reearth.camera.flyTo(
      {
        lat: lat,
        lng: lng,
        height: currentHeight(),
      },
      { duration: 1 }
    );
  } catch (e) {
    console.error(e);
  }
}

reearth.extension.on("message", function (message) {
  if (!message || typeof message !== "object") {
    return;
  }

  if (message.type === "status") {
    connected = message.state === "connected";
    return;
  }

  if (message.type === "camera") {
    if (typeof message.lat !== "number" || typeof message.lng !== "number") {
      return;
    }
    applyRemoteCamera(message.lat, message.lng);
  }
});

reearth.camera.on("move", function (position) {
  if (!connected) {
    return;
  }
  if (typeof position.lat !== "number" || typeof position.lng !== "number") {
    return;
  }
  if (typeof position.height === "number") {
    lastHeight = position.height;
  }

  const now = Date.now();
  if (now < suppressUntil) {
    return;
  }
  if (now - lastSentAt < 80) {
    return;
  }
  if (
    lastSentLat !== null &&
    Math.abs(position.lat - lastSentLat) < 1e-9 &&
    Math.abs(position.lng - lastSentLng) < 1e-9
  ) {
    return;
  }

  lastSentAt = now;
  lastSentLat = position.lat;
  lastSentLng = position.lng;

  reearth.ui.postMessage({
    type: "camera",
    lat: position.lat,
    lng: position.lng,
  });
});
