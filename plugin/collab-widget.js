const IFRAME_HTML = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body>
<script>
(function () {
  var SERVER_HOST = "localhost:8080";
  var ROOM = "reearth";
  var USERNAME = "test";
  var PASSWORD = "password";
  var FALLBACK_TOKEN =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ0ZXN0IiwiaWF0IjoxNzk2NjM2MTM5LCJleHAiOjIxMTE5OTYxMzl9.iKWuLW1OYTgMTmfFUxqu-diGEC8c9XsYg8pshVYXu6g";

  var socket = null;
  var session = 0;
  var manualClose = false;
  var errored = false;
  var button = null;
  var nameInput = null;
  var statusEl = null;
  var logEl = null;
  var chatList = null;
  var chatForm = null;
  var chatInput = null;
  var chatSend = null;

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
    logEl = document.getElementById("collab-log");
    chatList = document.getElementById("collab-chat");
    chatForm = document.getElementById("collab-chat-form");
    chatInput = document.getElementById("collab-chat-input");
    chatSend = document.getElementById("collab-chat-send");
  }

  function setStatus(state, text) {
    statusEl.className = "collab-status " + state;
    statusEl.textContent = text || labels[state] || state;
    var active = state === "connected" || state === "connecting";
    button.textContent = active ? "Отключиться" : "Подключиться к комнате";
    parent.postMessage({ type: "status", state: state }, "*");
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

  function appendChat(message) {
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
    chatList.textContent = "";

    if (!messages || messages.length === 0) {
      var empty = document.createElement("div");
      empty.className = "collab-chat-empty";
      empty.textContent = "Сообщений пока нет";
      chatList.appendChild(empty);
      return;
    }

    messages.forEach(appendChat);
    chatList.scrollTop = chatList.scrollHeight;
  }

  function sendChat(text) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      addLog("Чат недоступен: нет соединения");
      return false;
    }
    socket.send(JSON.stringify({ type: "chat", text: text }));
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

  function buildUrl(token) {
    return (
      "ws://" +
      SERVER_HOST +
      "/ws?room=" +
      encodeURIComponent(ROOM) +
      "&token=" +
      encodeURIComponent(token)
    );
  }

  // Requests a fresh JWT from the PoC backend. The iframe is sandboxed with a
  // null origin, so this only works because POST /login replies with
  // Access-Control-Allow-Origin: *.
  function fetchToken() {
    return fetch("http://" + SERVER_HOST + "/login", {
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

  function disconnect(silent) {
    session += 1;
    if (socket) {
      manualClose = true;
      try {
        socket.close();
      } catch (e) {
        console.error(e);
      }
      socket = null;
    }
    if (!silent) {
      setStatus("disconnected");
    }
  }

  function connect() {
    disconnect(true);
    var mySession = ++session;
    manualClose = false;
    errored = false;
    setStatus("connecting");
    addLog(
      "Подключение как " + nameInput.value + " к комнате " + ROOM + "..."
    );

    fetchToken()
      .then(function (token) {
        openSocket(mySession, token);
      })
      .catch(function (e) {
        addLog(
          "Не удалось получить токен через POST /login (" +
            e.message +
            "). Использую встроенный токен."
        );
        openSocket(mySession, FALLBACK_TOKEN);
      });
  }

  function openSocket(mySession, token) {
    if (mySession !== session || manualClose) {
      return;
    }

    try {
      socket = new WebSocket(buildUrl(token));
    } catch (e) {
      setStatus("error");
      addLog("Не удалось создать WebSocket: " + e.message);
      return;
    }

    socket.onopen = function () {
      if (mySession !== session || manualClose) {
        return;
      }
      setStatus("connected");
      addLog("Соединение установлено");
    };

    socket.onmessage = function (event) {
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
          { type: "camera", lat: message.lat, lng: message.lng },
          "*"
        );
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
    };

    socket.onerror = function () {
      if (mySession !== session) {
        return;
      }
      errored = true;
      setStatus("error");
      addLog(
        "Ошибка WebSocket. Проверьте, что на " +
          SERVER_HOST +
          " запущен PoC-сервер (GET /login -> 405, GET /api/ping -> pong) и страница не открыта по HTTPS."
      );
    };

    socket.onclose = function (event) {
      if (mySession !== session) {
        return;
      }
      socket = null;
      addLog(
        "Соединение закрыто: код " +
          event.code +
          (event.reason ? ", причина: " + event.reason : "")
      );
      if (!manualClose && !errored) {
        if (event.code === 1000 || event.code === 1001) {
          setStatus("disconnected");
        } else {
          setStatus("error");
        }
      }
      manualClose = false;
      errored = false;
    };
  }

  function init() {
    buildUi();

    button.addEventListener("click", function () {
      if (socket) {
        disconnect(false);
        addLog("Соединение закрыто пользователем");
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
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return;
      }
      socket.send(
        JSON.stringify({
          type: "camera",
          lat: message.lat,
          lng: message.lng,
        })
      );
    });

    window.addEventListener("unload", function () {
      disconnect(true);
    });

    setStatus("disconnected");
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
  suppressUntil = Date.now() + 1500;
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
