(function () {
  var WS_BASE = "ws://localhost:8080/ws";
  var ROOM = "reearth";
  var TOKEN =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ0ZXN0IiwiaWF0IjoxNzk2NjM2MTM5LCJleHAiOjIxMTE5OTYxMzl9.iKWuLW1OYTgMTmfFUxqu-diGEC8c9XsYg8pshVYXu6g";

  var socket = null;
  var session = 0;
  var manualClose = false;
  var errored = false;
  var button = null;
  var nameInput = null;
  var statusEl = null;
  var logEl = null;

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
    ].join("");

    var wrap = document.createElement("div");
    wrap.className = "collab-wrap";
    wrap.innerHTML = [
      '<div class="collab-title">Collab Sync</div>',
      '<label class="collab-label" for="collab-name">Имя</label>',
      '<input id="collab-name" class="collab-input" type="text" placeholder="Ваше имя" value="Гость" />',
      '<button id="collab-connect" class="collab-btn">Подключиться к комнате</button>',
      '<div id="collab-status" class="collab-status disconnected">отключено</div>',
      '<div id="collab-log" class="collab-log"></div>',
    ].join("");

    document.body.appendChild(style);
    document.body.appendChild(wrap);

    button = document.getElementById("collab-connect");
    nameInput = document.getElementById("collab-name");
    statusEl = document.getElementById("collab-status");
    logEl = document.getElementById("collab-log");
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

  function buildUrl() {
    return (
      WS_BASE +
      "?room=" +
      encodeURIComponent(ROOM) +
      "&token=" +
      encodeURIComponent(TOKEN)
    );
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

    try {
      socket = new WebSocket(buildUrl());
    } catch (e) {
      setStatus("error");
      addLog("Не удалось создать WebSocket");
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
      if (!message || message.type !== "camera") {
        return;
      }
      if (typeof message.lat !== "number" || typeof message.lng !== "number") {
        return;
      }
      parent.postMessage(
        { type: "camera", lat: message.lat, lng: message.lng },
        "*"
      );
    };

    socket.onerror = function () {
      if (mySession !== session) {
        return;
      }
      errored = true;
      setStatus("error");
      addLog("Ошибка WebSocket");
    };

    socket.onclose = function () {
      if (mySession !== session) {
        return;
      }
      socket = null;
      if (!manualClose && !errored) {
        setStatus("disconnected");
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
