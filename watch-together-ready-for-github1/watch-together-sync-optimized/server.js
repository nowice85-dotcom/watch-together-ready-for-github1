const express = require("express");
const http = require("http");
const { randomBytes } = require("crypto");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });
// Resolve public Internet Archive item metadata so the browser can play the
// actual media file instead of showing a grey embedded preview.
app.get("/api/archive/:identifier", async (req, res) => {
  const identifier = String(req.params.identifier || "");
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(identifier)) return res.status(400).json({ error: "معرّف Archive.org غير صالح" });
  try {
    const response = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`);
    if (!response.ok) return res.status(502).json({ error: "تعذر جلب بيانات الحلقة من Archive.org" });
    const metadata = await response.json();
    if (metadata.error || !Array.isArray(metadata.files)) return res.status(404).json({ error: "لم يتم العثور على ملفات فيديو في العنصر" });
    res.json({ files: metadata.files.map(file => ({ name: file.name, format: file.format, size: Number(file.size) || 0 })) });
  } catch (error) {
    res.status(502).json({ error: "تعذر الاتصال بـ Archive.org حالياً" });
  }
});
// ICE configuration for voice. Set TURN_URLS, TURN_USERNAME and TURN_CREDENTIAL
// in the hosting provider environment to enable relay fallback on restrictive networks.
app.get("/api/rtc-config", (req, res) => {
  const iceServers = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" }
  ];
  const turnUrls = String(process.env.TURN_URLS || "").split(",").map(v => v.trim()).filter(Boolean);
  const turnUsername = process.env.TURN_USERNAME || "";
  const turnCredential = process.env.TURN_CREDENTIAL || "";
  if (turnUrls.length && turnUsername && turnCredential) {
    iceServers.push({ urls: turnUrls, username: turnUsername, credential: turnCredential });
  }
  res.setHeader("Cache-Control", "no-store");
  res.json({ iceServers, turnConfigured: turnUrls.length > 0 && Boolean(turnUsername && turnCredential) });
});

app.use(express.static("public"));

const rooms = new Map();
const makeCode = () => randomBytes(4).toString("hex").toUpperCase();

function publicRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    title: room.title,
    playlist: room.playlist,
    currentIndex: room.currentIndex,
    currentTime: room.currentTime,
    playing: room.playing,
    updatedAt: room.updatedAt
  };
}
function usersIn(code) {
  const ids = io.sockets.adapter.rooms.get(code) || new Set();
  return [...ids].map(id => {
    const s = io.sockets.sockets.get(id);
    return s ? { id, name: s.data.name, isHost: id === rooms.get(code)?.hostId, isAdmin: Boolean(rooms.get(code)?.adminIds?.has(id)) } : null;
  }).filter(Boolean);
}
function broadcastRoom(code) {
  const room = rooms.get(code);
  if (!room) return;
  io.to(code).emit("room:users", usersIn(code));
  io.to(code).emit("room:state", publicRoom(room));
}
function isHost(socket, room) {
  return room && room.hostId === socket.id;
}
function canControl(socket, room) {
  return Boolean(room && (room.hostId === socket.id || room.adminIds?.has(socket.id)));
}

io.on("connection", socket => {
  socket.on("room:create", ({ name, title, hostToken }, done = () => {}) => {
    name = String(name || "").trim().slice(0, 28);
    if (!name) return done({ error: "اكتب اسمك أولاً" });
    const code = makeCode();
    const room = {
      code, hostId: socket.id, adminIds: new Set(), hostToken: String(hostToken || ""), hostDisconnectTimer: null, title: String(title || "جلسة مشاهدة").slice(0, 80),
      playlist: [], currentIndex: 0, currentTime: 0, playing: false,
      updatedAt: Date.now()
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.room = code;
    socket.data.name = name;
    done({ ok: true, code, invite: `${process.env.PUBLIC_URL || ""}/?room=${code}` });
    broadcastRoom(code);
  });

  socket.on("room:join", ({ code, name, hostToken }, done = () => {}) => {
    code = String(code || "").trim().toUpperCase();
    name = String(name || "").trim().slice(0, 28);
    const room = rooms.get(code);
    if (!name || !room) return done({ error: "الغرفة غير موجودة أو الاسم فارغ" });
    const reclaimingHost = Boolean(room.hostToken && hostToken && room.hostToken === hostToken);
    if (reclaimingHost) {
      if (room.hostDisconnectTimer) { clearTimeout(room.hostDisconnectTimer); room.hostDisconnectTimer = null; }
      room.hostId = socket.id;
    }
    socket.join(code);
    socket.data.room = code;
    socket.data.name = name;
    done({ ok: true, state: publicRoom(room), host: room.hostId === socket.id, admin: room.adminIds.has(socket.id) });
    socket.emit("room:state", publicRoom(room));
    broadcastRoom(code);
  });

  socket.on("room:leave", (done = () => {}) => {
    const code = socket.data.room;
    const room = rooms.get(code);
    if (!room) {
      socket.data.room = null;
      return done({ ok: true });
    }
    if (room.hostId === socket.id) {
      return done({ error: "مالك الغرفة لا يمكنه مغادرتها؛ استخدم إغلاق الغرفة للجميع." });
    }
    socket.leave(code);
    socket.data.room = null;
    broadcastRoom(code);
    done({ ok: true });
  });

  socket.on("host:playlist", payload => {
    const room = rooms.get(socket.data.room);
    if (!canControl(socket, room) || !Array.isArray(payload?.playlist)) return;
    const list = payload.playlist.slice(0, 100).map((e, i) => ({
      id: String(e.id || i).slice(0, 40),
      title: String(e.title || `الحلقة ${i + 1}`).slice(0, 100),
      url: String(e.url || "").slice(0, 2000),
      sourceId: String(e.sourceId || "").slice(0, 80)
    })).filter(e => /^https?:\/\//i.test(e.url) || /^localfile:\/\//i.test(e.url));
    room.playlist = list;
    room.currentIndex = Math.min(Math.max(0, Number(payload.currentIndex) || 0), Math.max(0, list.length - 1));
    room.currentTime = 0;
    room.playing = false;
    room.updatedAt = Date.now();
    broadcastRoom(room.code);
  });

  socket.on("host:control", action => {
    const room = rooms.get(socket.data.room);
    if (!canControl(socket, room) || !action) return;
    if (action.type === "select") {
      const index = Number(action.index);
      if (!Number.isInteger(index) || index < 0 || index >= room.playlist.length) return;
      room.currentIndex = index; room.currentTime = 0; room.playing = false;
    } else if (action.type === "play") {
      room.playing = true;
    } else if (action.type === "pause") {
      room.playing = false;
    } else if (action.type === "seek") {
      room.currentTime = Math.max(0, Math.min(24 * 60 * 60, Number(action.time) || 0));
    } else if (action.type === "time") {
      room.currentTime = Math.max(0, Number(action.time) || 0);
    } else if (action.type === "title") {
      room.title = String(action.title || "").slice(0, 80);
    } else return;
    room.updatedAt = Date.now();
    if (["play", "pause", "seek", "time"].includes(action.type)) {
      // Playback changes are sent as a small event to everyone except the
      // controller. Avoid rebroadcasting the entire room/playlist every time
      // the video clock changes; this prevents UI work and playback jitter.
      socket.to(room.code).emit("room:playback", {
        type: action.type,
        currentTime: room.currentTime,
        playing: room.playing,
        updatedAt: room.updatedAt
      });
    } else {
      broadcastRoom(room.code);
    }
  });

  socket.on("host:admin", ({ targetId, enabled } = {}) => {
    const room = rooms.get(socket.data.room);
    const target = io.sockets.sockets.get(String(targetId || ""));
    if (!isHost(socket, room) || !target || target.data.room !== room.code || target.id === socket.id) return;
    if (enabled) room.adminIds.add(target.id);
    else room.adminIds.delete(target.id);
    broadcastRoom(room.code);
  });

  socket.on("host:kick", targetId => {
    const room = rooms.get(socket.data.room);
    const target = io.sockets.sockets.get(String(targetId || ""));
    if (!isHost(socket, room) || !target || target.data.room !== room.code || target.id === socket.id) return;
    target.emit("room:kicked");
    target.leave(room.code);
    target.data.room = null;
    broadcastRoom(room.code);
  });

  socket.on("host:close", () => {
    const room = rooms.get(socket.data.room);
    if (!isHost(socket, room)) return;
    io.to(room.code).emit("room:closed");
    for (const id of (io.sockets.adapter.rooms.get(room.code) || [])) {
      const member = io.sockets.sockets.get(id);
      if (member) { member.leave(room.code); member.data.room = null; }
    }
    rooms.delete(room.code);
  });

  socket.on("chat:send", message => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const text = String(message || "").trim().slice(0, 500);
    if (!text) return;
    io.to(room.code).emit("chat:message", {
      name: socket.data.name, text, at: Date.now(), id: randomBytes(6).toString("hex")
    });
  });

  // WebRTC signaling: only relay within the sender's current room.
  socket.on("voice:offer", ({ to, offer }) => {
    const room = rooms.get(socket.data.room);
    if (room && io.sockets.sockets.get(to)?.data.room === room.code)
      io.to(to).emit("voice:offer", { from: socket.id, name: socket.data.name, offer });
  });
  socket.on("voice:answer", ({ to, answer }) => {
    const room = rooms.get(socket.data.room);
    if (room && io.sockets.sockets.get(to)?.data.room === room.code)
      io.to(to).emit("voice:answer", { from: socket.id, answer });
  });
  socket.on("voice:ice", ({ to, candidate }) => {
    const room = rooms.get(socket.data.room);
    if (room && io.sockets.sockets.get(to)?.data.room === room.code)
      io.to(to).emit("voice:ice", { from: socket.id, candidate });
  });

  // WebRTC video stream signaling (local files are streamed peer-to-peer).
  socket.on("media:offer", ({ to, offer }) => {
    const room = rooms.get(socket.data.room);
    if (room && io.sockets.sockets.get(to)?.data.room === room.code)
      io.to(to).emit("media:offer", { from: socket.id, offer });
  });
  socket.on("media:answer", ({ to, answer }) => {
    const room = rooms.get(socket.data.room);
    if (room && io.sockets.sockets.get(to)?.data.room === room.code)
      io.to(to).emit("media:answer", { from: socket.id, answer });
  });
  socket.on("media:ice", ({ to, candidate }) => {
    const room = rooms.get(socket.data.room);
    if (room && io.sockets.sockets.get(to)?.data.room === room.code)
      io.to(to).emit("media:ice", { from: socket.id, candidate });
  });

  socket.on("disconnect", () => {
    const code = socket.data.room;
    const room = rooms.get(code);
    if (!room) return;
    if (room.hostId === socket.id) {
      // A refresh briefly disconnects the host; keep the room alive for reconnection.
      room.hostDisconnectTimer = setTimeout(() => {
        if (rooms.get(code) !== room || io.sockets.sockets.has(room.hostId)) return;
        io.to(code).emit("room:closed");
        rooms.delete(code);
      }, 120000);
    } else {
      broadcastRoom(code);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => console.log(`Watch Together running on port ${PORT}`));
