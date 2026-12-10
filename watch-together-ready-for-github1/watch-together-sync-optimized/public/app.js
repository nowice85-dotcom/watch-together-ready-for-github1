const socket = io();
// crypto.randomUUID is unavailable on some phones when the site is opened over local HTTP.
function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}
const $ = id => document.getElementById(id);
const video = $("video");
let ytPlayer = null;
let ytVideoId = "";
let ytApiPromise = null;
function youtubeId(url) {
  try {
    const u = new URL(url);
    if (u.hostname === "youtu.be") return u.pathname.split("/").filter(Boolean)[0] || "";
    if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"].includes(u.hostname)) {
      if (u.pathname === "/watch") return u.searchParams.get("v") || "";
      const parts = u.pathname.split("/").filter(Boolean);
      if (["embed", "shorts", "live", "v"].includes(parts[0])) return parts[1] || "";
    }
  } catch {}
  return "";
}
function archiveId(url) {
  try {
    const u = new URL(url);
    if (u.hostname !== "archive.org" && u.hostname !== "www.archive.org") return "";
    const parts = u.pathname.split("/").filter(Boolean);
    if (["details", "embed", "download", "metadata"].includes(parts[0])) return parts[1] || "";
  } catch {}
  return "";
}
async function loadArchiveVideo(identifier, episode, next) {
  const requestKey = `${episode.id}:${identifier}`;
  if (video.dataset.archiveKey === requestKey) {
    if (video.src) syncPlayback(next);
    return;
  }
  video.dataset.archiveKey = requestKey;
  video.dataset.driveId = "";
  video.pause();
  video.srcObject = null;
  video.removeAttribute("src");
  video.load();
  $("playerNote").textContent = "جارٍ تجهيز فيديو Archive.org...";
  try {
    const response = await fetch(`/api/archive/${encodeURIComponent(identifier)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "تعذر قراءة بيانات الحلقة");
    if (video.dataset.archiveKey !== requestKey) return;
    const playable = (data.files || []).filter(file => {
      const name = String(file.name || "").toLowerCase();
      const format = String(file.format || "").toLowerCase();
      return /\.(mp4|m4v|webm|ogv|mov)$/i.test(name) || /mpeg4|h\.264|webm|quicktime|ogg video/.test(format);
    }).sort((a, b) => {
      const aMp4 = /\.(mp4|m4v)$/i.test(a.name || "") ? 1 : 0;
      const bMp4 = /\.(mp4|m4v)$/i.test(b.name || "") ? 1 : 0;
      return bMp4 - aMp4 || (b.size || 0) - (a.size || 0);
    });
    if (!playable.length) throw new Error("لم أجد ملف فيديو مباشر MP4 أو WebM في هذه الصفحة");
    const file = playable[0];
    const directUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${file.name.split("/").map(encodeURIComponent).join("/")}`;
    video.controls = isController();
    $("playerNote").textContent = isController()
      ? "Archive.org: أنت تتحكم بالتشغيل والتقديم، وتتزامن المشاهدة مع الموجودين."
      : "المسؤول يتحكم بالتشغيل والتقديم للجميع.";
    video.src = directUrl;
    video.load();
    video.addEventListener("loadedmetadata", () => {
      if (video.dataset.archiveKey === requestKey) syncPlayback(next);
    }, { once: true });
  } catch (error) {
    if (video.dataset.archiveKey === requestKey) {
      $("playerNote").textContent = "تعذر تحميل فيديو Archive.org كملف مباشر.";
      toast(error.message || "تعذر تشغيل فيديو Archive.org");
    }
  }
}

function googleDriveId(url) {
  try {
    const u = new URL(url);
    if (!["drive.google.com", "www.drive.google.com", "docs.google.com"].includes(u.hostname)) return "";
    const match = u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    return (match && match[1]) || u.searchParams.get("id") || "";
  } catch { return ""; }
}
function googleDriveDirectUrl(id) {
  return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
}
function showDrivePreview(id) {
  // Use Google's embedded player as the primary Drive player (same full-size iframe layout as YouTube).
  const wrap = $("driveWrap");
  wrap.innerHTML = `<iframe title="Google Drive video player" src="https://drive.google.com/file/d/${encodeURIComponent(id)}/preview" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen webkitallowfullscreen mozallowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  wrap.classList.remove("hidden");
  $("ytWrap").classList.add("hidden");
  video.classList.add("hidden");
  $("playerNote").textContent = "Google Drive: شغّل الفيديو من المشغّل، ويمكن تكبيره بملء الشاشة. تأكد أن المشاركة مضبوطة على «أي شخص لديه الرابط».";
}
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise(resolve => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(); };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    document.head.append(script);
  });
  return ytApiPromise;
}
function ensureYouTube(id) {
  if (ytPlayer && ytVideoId === id) return;
  ytVideoId = id;
  if (ytPlayer) { try { ytPlayer.destroy(); } catch {} ytPlayer = null; }
  $("ytWrap").innerHTML = '<div id="youtubePlayer"></div>';
  loadYouTubeApi().then(() => {
    if (ytVideoId !== id) return;
    ytPlayer = new YT.Player("youtubePlayer", {
      videoId: id,
      playerVars: { playsinline: 1, controls: 1, rel: 0, origin: location.origin },
      events: {
        onReady: () => { if (state) syncPlayback(state); },
        onStateChange: event => {
          if (applyingRemote || !isController()) return;
          if (event.data === YT.PlayerState.PLAYING) sendControl("play");
          else if (event.data === YT.PlayerState.PAUSED || event.data === YT.PlayerState.ENDED) sendControl("pause");
        },
        onError: event => toast("تعذر تشغيل فيديو YouTube (قد يكون التضمين غير مسموح). رمز الخطأ: " + event.data)
      }
    });
  }).catch(() => toast("تعذر تحميل مشغل YouTube. تحقق من اتصال الإنترنت."));
}
let roomCode = "";
let hostToken = localStorage.getItem("wt_host_token") || makeId();
localStorage.setItem("wt_host_token", hostToken);
let restoringRoom = false;
let myRole = "guest";
const isController = () => myRole === "host" || myRole === "admin";

// Extra touch-friendly volume and fullscreen controls for phones. Volume is local per device.
function refreshPlayerControls() {
  // Everyone may adjust their own volume and fullscreen; only controllers get playback controls.
  video.controls = isController();
}
function setVideoVolume(value) {
  const volume = Math.max(0, Math.min(1, Number(value)));
  video.volume = volume;
  video.muted = volume === 0;
  if (ytPlayer?.setVolume && !$("ytWrap").classList.contains("hidden")) ytPlayer.setVolume(Math.round(volume * 100));
  $("volumeSlider").value = String(volume);
  $("volumeValue").textContent = `${Math.round(volume * 100)}%`;
}
$("volumeSlider").addEventListener("input", event => setVideoVolume(event.target.value));
$("volumeDownBtn").addEventListener("click", () => setVideoVolume(Number($("volumeSlider").value) - 0.1));
$("volumeUpBtn").addEventListener("click", () => setVideoVolume(Number($("volumeSlider").value) + 0.1));
$("fullscreenBtn").addEventListener("click", async () => {
  const target = !$("ytWrap").classList.contains("hidden") ? $("ytWrap")
    : (!$("driveWrap").classList.contains("hidden") ? $("driveWrap") : video);
  try {
    if (target === video && typeof video.webkitEnterFullscreen === "function" && /iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      video.webkitEnterFullscreen();
    } else if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (target.requestFullscreen) {
      await target.requestFullscreen();
    } else if (target.webkitRequestFullscreen) {
      target.webkitRequestFullscreen();
    } else {
      toast("ملء الشاشة غير مدعوم في هذا المتصفح.");
    }
  } catch { toast("تعذر فتح ملء الشاشة. جرّب تدوير الجوال أو استخدام Chrome."); }
});
let myName = "";
let inviteUrl = "";
let state = null;
let playlist = [];
let currentIndex = -1;
let applyingRemote = false;
let voiceStream = null;
let micMuted = false;
const peers = new Map();
const pendingCandidates = new Map();
let localVideoUrl = "";
let localVideoId = "";
const mediaPeers = new Map();
const mediaCandidates = new Map();
const incomingVideoStreams = new Map();
let localCaptureStream = null;
let roomUsers = [];
let rtcConfig = { iceServers: [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" }
] };
const rtcConfigReady = fetch("/api/rtc-config", { cache: "no-store" })
  .then(r => r.ok ? r.json() : null)
  .then(config => { if (config?.iceServers?.length) rtcConfig = { iceServers: config.iceServers }; })
  .catch(() => {});

function toast(message) {
  const el = $("toast"); el.textContent = message; el.classList.remove("hidden");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.add("hidden"), 2600);
}
function enter(data) {
  myName = $("nameInput").value.trim();
  if (!myName) return $("entryError").textContent = "اكتب اسمك أولاً";
  data.payload.name = myName;
  if (data.event === "room:create") data.payload.hostToken = hostToken;
  if (data.event === "room:join" && data.payload.code) data.payload.hostToken = hostToken;
  socket.emit(data.event, data.payload, result => {
    if (!result || result.error) return $("entryError").textContent = result?.error || "تعذر الدخول";
    roomCode = result.code || data.payload.code;
    myRole = data.event === "room:create" ? "host" : (result.host ? "host" : (result.admin ? "admin" : "guest"));
    inviteUrl = `${location.origin}/?room=${roomCode}`;
    $("entry").classList.add("hidden"); $("app").classList.remove("hidden");
    $("myName").textContent = myName;
    $("myRole").textContent = myRole === "host" ? "مالك الغرفة" : (myRole === "admin" ? "مسؤول" : "ضيف");
    $("hostPlaylist").classList.toggle("hidden", !isController());
    $("closeRoomBtn").classList.toggle("hidden", myRole !== "host");
    $("leaveRoomBtn").classList.toggle("hidden", myRole !== "guest");
    refreshPlayerControls();
    $("hostBadge").textContent = isController() ? "أنت المسؤول" : "المسؤول يتحكم";
    $("playerNote").textContent = isController() ? "استخدم أزرار الفيديو للتحكم بالمشاهدة للجميع." : "المسؤول يتحكم بالتشغيل والتقديم واختيار الحلقة.";
    if (result.state) applyState(result.state);
    if (myRole === "host") inviteUrl = result.invite || inviteUrl;
    localStorage.setItem("wt_room_session", JSON.stringify({ code: roomCode, name: myName, role: myRole }));
    history.replaceState({}, "", `/?room=${encodeURIComponent(roomCode)}`);
    restoringRoom = false;
    connectVoiceForExisting();
  });
}
$("createBtn").onclick = () => enter({
  event: "room:create",
  payload: { title: $("titleInput").value.trim() || "جلسة مشاهدة" }
});
$("joinBtn").onclick = () => enter({
  event: "room:join",
  payload: { code: $("codeInput").value.trim() }
});

// Guests can leave their current room without affecting anyone else.
$("leaveRoomBtn").onclick = () => {
  if (!roomCode || myRole !== "guest") return;
  if (!confirm("هل تريد مغادرة الغرفة؟")) return;
  $("leaveRoomBtn").disabled = true;
  socket.emit("room:leave", result => {
    $("leaveRoomBtn").disabled = false;
    if (!result || result.error) return toast(result?.error || "تعذرت مغادرة الغرفة");
    stopVoice();
    roomCode = "";
    inviteUrl = "";
    state = null;
    playlist = [];
    currentIndex = -1;
    roomUsers = [];
    localStorage.removeItem("wt_room_session");
    history.replaceState({}, "", "/");
    $("app").classList.add("hidden");
    $("entry").classList.remove("hidden");
    $("codeInput").value = "";
    $("entryError").textContent = "";
    $("participants").innerHTML = "";
    $("messages").innerHTML = '<div class="welcome-msg">أهلاً بك في الغرفة 👋<br>ابدأ المحادثة مع أصدقائك.</div>';
    toast("غادرت الغرفة");
  });
};
$("nameInput").addEventListener("keydown", e => { if (e.key === "Enter") $("createBtn").click(); });
const params = new URLSearchParams(location.search);
if (params.get("room")) $("codeInput").value = params.get("room");
// Rejoin the last room automatically after a refresh.
socket.on("connect", () => {
  if (restoringRoom || $("entry") && !$("entry").classList.contains("hidden")) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("wt_room_session") || "null"); } catch {}
    const requested = params.get("room") || $("codeInput").value.trim();
    if (saved?.code && saved?.name && (!requested || requested.toUpperCase() === saved.code.toUpperCase())) {
      restoringRoom = true;
      $("nameInput").value = saved.name;
      $("codeInput").value = saved.code;
      enter({ event: "room:join", payload: { code: saved.code } });
    }
  }
});

$("addEpisodeBtn").onclick = () => {
  if (!isController()) return;
  const title = $("episodeName").value.trim();
  const url = $("episodeUrl").value.trim();
  if (!title || !url) return toast("اكتب اسم الحلقة ورابط الفيديو");
  if (!/^https?:\/\//i.test(url)) return toast("الرابط يجب أن يبدأ بـ http:// أو https://");
  playlist.push({ id: makeId(), title, url });
  $("episodeName").value = ""; $("episodeUrl").value = "";
  socket.emit("host:playlist", { playlist, currentIndex: currentIndex < 0 ? 0 : currentIndex });
  if (currentIndex < 0) currentIndex = 0;
};

$("chooseLocalVideoBtn").onclick = () => {
  if (!isController()) return;
  $("localVideoInput").click();
};
$("localVideoInput").addEventListener("change", () => {
  if (!isController()) return;
  const file = $("localVideoInput").files?.[0];
  if (!file) return;
  if (!file.type.startsWith("video/") && !/\.(mp4|webm|ogg|mov|m4v)$/i.test(file.name)) {
    toast("اختر ملف فيديو صالحاً"); return;
  }
  if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
  localVideoUrl = URL.createObjectURL(file);
  localVideoId = makeId();
  playlist.push({ id: localVideoId, title: file.name, url: "localfile://" + localVideoId, sourceId: socket.id });
  currentIndex = playlist.length - 1;
  socket.emit("host:playlist", { playlist, currentIndex });
  $("localVideoInput").value = "";
  toast("تمت إضافة الفيديو المحلي. أبقِ جهازك مفتوحاً أثناء المشاهدة.");
});

function renderEpisodes() {
  const list = $("episodeList"); list.replaceChildren();
  if (!playlist.length) {
    const empty = document.createElement("div"); empty.className = "muted";
    empty.style.cssText = "font-size:12px;padding:8px 12px"; empty.textContent = "لا توجد حلقات بعد";
    list.append(empty); return;
  }
  playlist.forEach((ep, index) => {
    const b = document.createElement("button");
    b.className = "episode-item" + (index === currentIndex ? " active" : "");
    b.disabled = !isController();
    const icon = document.createElement("span"); icon.textContent = index === currentIndex ? "▶" : "▹";
    const label = document.createElement("span"); label.textContent = ep.title;
    b.append(icon, label);
    b.onclick = () => socket.emit("host:control", { type: "select", index });
    list.append(b);
  });
}
function applyState(next) {
  state = next;
  playlist = next.playlist || [];
  currentIndex = Number.isInteger(next.currentIndex) ? next.currentIndex : -1;
  $("sideRoomName").textContent = next.title || "جلسة مشاهدة";
  $("topRoomTitle").textContent = next.title || "جلسة مشاهدة";
  renderEpisodes();
  const ep = playlist[currentIndex];
  if (!ep) { $("nowTitle").textContent = "لم تتم إضافة حلقة بعد"; return; }
  $("nowTitle").textContent = ep.title;
  if (ep.url.startsWith("localfile://")) {
    $("ytWrap").classList.add("hidden");
    $("driveWrap").classList.add("hidden");
    $("driveWrap").replaceChildren();
    video.classList.remove("hidden");
    $("playerNote").textContent = ep.sourceId === socket.id
      ? "أنت تبث ملفاً من جهازك. اترك الصفحة مفتوحة حتى يشاهد أصدقاؤك."
      : "يتم استقبال الفيديو مباشرة من جهاز المسؤول. انتظر بدء البث.";
    if (ep.sourceId === socket.id) {
      if (!localVideoUrl || ep.id !== localVideoId) {
        video.pause(); video.removeAttribute("src"); video.srcObject = null;
        toast("ملف الفيديو غير متوفر على هذا الجهاز. اختره من جديد.");
        return;
      }
      if (video.src !== localVideoUrl) {
        video.srcObject = null;
        video.src = localVideoUrl;
        video.load();
        video.addEventListener("loadedmetadata", () => {
          syncPlayback(next);
          startLocalVideoBroadcast();
        }, { once: true });
      } else {
        syncPlayback(next);
        startLocalVideoBroadcast();
      }
    } else {
      video.removeAttribute("src");
      video.srcObject = incomingVideoStreams.get(ep.id) || null;
      if (!video.srcObject) toast("جاري الاتصال ببث المسؤول...");
      else syncPlayback(next);
    }
    return;
  }
  const iaId = archiveId(ep.url);
  if (iaId) {
    $("ytWrap").classList.add("hidden");
    $("driveWrap").classList.add("hidden");
    $("driveWrap").replaceChildren();
    video.classList.remove("hidden");
    loadArchiveVideo(iaId, ep, next);
    return;
  }
  const id = youtubeId(ep.url);
  if (id) {
    video.classList.add("hidden");
    $("ytWrap").classList.remove("hidden");
    ensureYouTube(id);
    if (ytPlayer?.getPlayerState && ytVideoId === id) syncPlayback(next);
    return;
  }
  $("ytWrap").classList.add("hidden");
  const driveId = googleDriveId(ep.url);
  if (driveId) {
    // Use the native HTML5 player so the room host can control playback and
    // broadcast play/pause/seek/time updates to guests, just like direct MP4 links.
    $("ytWrap").classList.add("hidden");
    $("driveWrap").classList.add("hidden");
    $("driveWrap").replaceChildren();
    video.classList.remove("hidden");
    video.controls = isController();
    video.dataset.driveId = driveId;
    $("playerNote").textContent = isController()
      ? "مشغل Google Drive: تحكم بالتشغيل والتقديم من الأزرار، وستتم مزامنتها مع الموجودين."
      : "المسؤول يتحكم بتشغيل فيديو Google Drive وتقديمه للجميع.";
    const desiredDriveUrl = googleDriveDirectUrl(driveId);
    if (video.src !== desiredDriveUrl) {
      video.pause();
      video.srcObject = null;
      video.src = desiredDriveUrl;
      video.load();
      video.addEventListener("loadedmetadata", () => syncPlayback(next), { once: true });
    } else {
      syncPlayback(next);
    }
    return;
  }
  video.dataset.driveId = "";
  video.dataset.archiveKey = "";
  $("driveWrap").classList.add("hidden");
  $("driveWrap").replaceChildren();
  $("playerNote").textContent = isController() ? "استخدم أزرار الفيديو للتحكم بالمشاهدة للجميع." : "المسؤول يتحكم بالتشغيل والتقديم واختيار الحلقة.";
  video.classList.remove("hidden");
  const desired = new URL(ep.url, location.href).href;
  if (video.src !== desired) {
    applyingRemote = true;
    video.src = ep.url; video.load();
    video.addEventListener("loadedmetadata", () => syncPlayback(next), { once: true });
  } else syncPlayback(next);
}
function syncPlayback(next, forceSeek = false) {
  if (!next) return;
  applyingRemote = true;
  const expected = Math.max(0, Number(next.currentTime) || 0);
  if (ytVideoId && !$("ytWrap").classList.contains("hidden") && ytPlayer?.getPlayerState) {
    try {
      if (ytPlayer.getPlayerState() !== -1 && (forceSeek || Math.abs((ytPlayer.getCurrentTime() || 0) - expected) > 1.8)) ytPlayer.seekTo(expected, true);
      if (next.playing) ytPlayer.playVideo(); else ytPlayer.pauseVideo();
    } catch {}
  } else {
    if (video.readyState >= 1 && (forceSeek || Math.abs(video.currentTime - expected) > 1.8)) {
      try { video.currentTime = expected; } catch {}
    }
    if (next.playing) {
      // Do not repeatedly call play() while already playing: some mobile browsers
      // treat repeated remote play requests as autoplay attempts and show the prompt again.
      if (video.paused) {
        video.play().then(() => {
          $("enablePlaybackBtn").classList.add("hidden");
        }).catch(() => {
          $("enablePlaybackBtn").classList.remove("hidden");
          $("playerNote").textContent = "المتصفح منع التشغيل التلقائي. اضغط الزر مرة واحدة لتفعيل الفيديو على هذا الجهاز.";
        });
      }
    } else {
      if (!video.paused) video.pause();
    }
  }
  setTimeout(() => applyingRemote = false, 700);
}
function closeMediaPeers() {
  for (const pc of mediaPeers.values()) pc.close();
  mediaPeers.clear(); mediaCandidates.clear();
  localCaptureStream = null;
}
function startLocalVideoBroadcast() {
  if (!isController() || !video.captureStream) {
    if (isController() && !video.captureStream) toast("متصفحك لا يدعم بث الفيديو المحلي؛ استخدم Chrome أو Edge.");
    return;
  }
  try {
    const previous = localCaptureStream;
    localCaptureStream = video.captureStream();
    if (previous !== localCaptureStream) {
      for (const pc of mediaPeers.values()) pc.close();
      mediaPeers.clear();
    }
    // Connect to members who were already in the room when the file was selected.
    connectLocalVideoPeers();
  } catch (e) { toast("تعذر بدء بث الفيديو: " + e.message); }
}
async function createMediaPeer(id, offerer) {
  if (mediaPeers.has(id)) return mediaPeers.get(id);
  const pc = new RTCPeerConnection(rtcConfig);
  mediaPeers.set(id, pc);
  if (isController() && localCaptureStream && state?.playlist?.[state?.currentIndex]?.sourceId === socket.id) {
    localCaptureStream.getTracks().forEach(track => pc.addTrack(track, localCaptureStream));
  }
  pc.onicecandidate = e => { if (e.candidate) socket.emit("media:ice", { to: id, candidate: e.candidate }); };
  pc.ontrack = e => {
    incomingVideoStreams.set(state?.playlist?.[state?.currentIndex]?.id, e.streams[0]);
    video.srcObject = e.streams[0];
    video.classList.remove("hidden");
    if (state) syncPlayback(state);
  };
  pc.onconnectionstatechange = () => {
    if (["failed", "closed"].includes(pc.connectionState)) { pc.close(); mediaPeers.delete(id); }
  };
  if (offerer) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit("media:offer", { to: id, offer: pc.localDescription });
  }
  return pc;
}
async function connectLocalVideoPeers(users = roomUsers) {
  if (!isController() || !localCaptureStream || state?.playlist?.[state?.currentIndex]?.sourceId !== socket.id) return;
  for (const user of (users || [])) {
    if (user.id !== socket.id && !mediaPeers.has(user.id)) await createMediaPeer(user.id, true);
  }
}
socket.on("media:offer", async ({ from, offer }) => {
  const pc = await createMediaPeer(from, false);
  await pc.setRemoteDescription(offer);
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit("media:answer", { to: from, answer: pc.localDescription });
  const queued = mediaCandidates.get(from) || [];
  for (const c of queued) await pc.addIceCandidate(c).catch(() => {});
  mediaCandidates.delete(from);
});
socket.on("media:answer", async ({ from, answer }) => {
  const pc = mediaPeers.get(from);
  if (pc) {
    await pc.setRemoteDescription(answer);
    const queued = mediaCandidates.get(from) || [];
    for (const c of queued) await pc.addIceCandidate(c).catch(() => {});
    mediaCandidates.delete(from);
  }
});
socket.on("media:ice", async ({ from, candidate }) => {
  const pc = mediaPeers.get(from);
  if (pc?.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {});
  else { const q = mediaCandidates.get(from) || []; q.push(candidate); mediaCandidates.set(from, q); }
});

socket.on("room:state", applyState);
socket.on("room:playback", playback => {
  if (!playback || !state) return;
  state.playing = Boolean(playback.playing);
  state.currentTime = Math.max(0, Number(playback.currentTime) || 0);
  // A pause is an exact freeze point: seek first so every guest stops at
  // the owner's timestamp, rather than keeping a slightly different frame.
  syncPlayback(state, playback.type === "pause");
});
socket.on("room:users", users => {
  roomUsers = users;
  const self = users.find(u => u.id === socket.id);
  if (self) {
    myRole = self.isHost ? "host" : (self.isAdmin ? "admin" : "guest");
    $("myRole").textContent = myRole === "host" ? "مالك الغرفة" : (myRole === "admin" ? "مسؤول" : "ضيف");
    $("hostPlaylist").classList.toggle("hidden", !isController());
    $("closeRoomBtn").classList.toggle("hidden", myRole !== "host");
    renderEpisodes();
    refreshPlayerControls();
    $("hostBadge").textContent = isController() ? "لديك صلاحية التحكم" : "المسؤول يتحكم";
  }
  $("memberCount").textContent = users.length;
  const area = $("participants"); area.replaceChildren();
  users.forEach(user => {
    const chip = document.createElement("div"); chip.className = "participant";
    const dot = document.createElement("i"); dot.className = "p-dot";
    const name = document.createElement("span");
    name.textContent = user.name + (user.isHost ? " · مالك" : (user.isAdmin ? " · مسؤول" : ""));
    chip.append(dot, name);
    if (myRole === "host" && !user.isHost) {
      const admin = document.createElement("button");
      admin.className = "kick-btn"; admin.type = "button"; admin.textContent = user.isAdmin ? "إلغاء المسؤول" : "جعله مسؤولاً";
      admin.onclick = () => socket.emit("host:admin", { targetId: user.id, enabled: !user.isAdmin });
      chip.append(admin);
    }
    if (myRole === "host" && !user.isHost) {
      const kick = document.createElement("button");
      kick.className = "kick-btn"; kick.type = "button"; kick.textContent = "طرد";
      kick.title = "إزالة العضو من الغرفة";
      kick.onclick = () => { if (confirm(`هل تريد طرد ${user.name} من الغرفة؟`)) socket.emit("host:kick", user.id); };
      chip.append(kick);
    }
    area.append(chip);
  });
  connectVoiceForExisting(users);
  if (isController() && localCaptureStream && state?.playlist?.[state?.currentIndex]?.sourceId === socket.id) connectLocalVideoPeers(users);
});
socket.on("room:closed", () => { localStorage.removeItem("wt_room_session"); alert("أغلق المسؤول الغرفة."); location.href = "/"; });
socket.on("room:kicked", () => { localStorage.removeItem("wt_room_session"); alert("تم إخراجك من الغرفة بواسطة المسؤول."); location.href = "/"; });
$("closeRoomBtn").onclick = () => {
  if (myRole === "host" && confirm("هل تريد إغلاق الغرفة وإخراج جميع الموجودين؟")) socket.emit("host:close");
};

function sendControl(type, extra = {}) {
  if (!isController() || applyingRemote) return;
  // Keep the controller's local clock current; the server broadcasts only a
  // compact playback event to the other room members (not a full room redraw).
  if (state) {
    if (type === "play") state.playing = true;
    else if (type === "pause") state.playing = false;
    if (Number.isFinite(Number(extra.time))) state.currentTime = Math.max(0, Number(extra.time));
  }
  socket.emit("host:control", { type, ...extra });
}
$("enablePlaybackBtn").addEventListener("click", () => {
  // A direct click is an explicit user gesture accepted by browser autoplay policies.
  video.play().then(() => {
    $("enablePlaybackBtn").classList.add("hidden");
    if (isController()) sendControl("play");
  }).catch(() => {
    toast("تعذر تشغيل الفيديو. تأكد أن الفيديو جاهز ثم حاول مرة أخرى.");
  });
});

video.addEventListener("play", () => sendControl("play"));
video.addEventListener("pause", () => sendControl("pause"));
video.addEventListener("seeked", () => sendControl("seek", { time: video.currentTime }));
video.addEventListener("error", () => {
  if (video.dataset.driveId) {
    toast("تعذر تشغيل ملف Drive كرابط فيديو مباشر. تأكد أن المشاركة «أي شخص لديه الرابط»، وأن الملف يسمح بالتنزيل والتشغيل المباشر.");
  } else if (video.dataset.archiveKey) {
    toast("تم العثور على الحلقة في Archive.org لكن تعذر تشغيل ملف الفيديو مباشرة. قد يكون الملف غير متوافق مع المتصفح.");
  }
});
// Periodic clock correction keeps guests aligned without flooding the server.
setInterval(() => {
  if (!isController() || !state?.playing) return;
  if (ytVideoId && !$("ytWrap").classList.contains("hidden") && ytPlayer?.getPlayerState?.() === 1) {
    socket.emit("host:control", { type: "time", time: ytPlayer.getCurrentTime() || 0 });
  } else if (!video.paused) {
    socket.emit("host:control", { type: "time", time: video.currentTime });
  }
}, 5000);

$("chatForm").addEventListener("submit", e => {
  e.preventDefault();
  const input = $("chatInput");
  const text = input.value.trim();
  if (!text) return;
  socket.emit("chat:send", text); input.value = "";
});
socket.on("chat:message", msg => {
  const wrap = document.createElement("div"); wrap.className = "message";
  const head = document.createElement("div"); head.className = "message-head";
  const name = document.createElement("strong"); name.textContent = msg.name;
  const time = document.createElement("time"); time.textContent = new Date(msg.at).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" });
  const body = document.createElement("p"); body.textContent = msg.text;
  head.append(name, time); wrap.append(head, body); $("messages").append(wrap);
  $("messages").scrollTop = $("messages").scrollHeight;
});
function copyInvite() {
  if (!roomCode) return;
  navigator.clipboard?.writeText(inviteUrl).then(() => toast("تم نسخ رابط الدعوة"))
    .catch(() => prompt("انسخ رابط الدعوة:", inviteUrl));
}
$("copyInviteBtn").onclick = copyInvite;
$("inviteBtn").onclick = copyInvite;

// WebRTC mesh voice. Best for small private groups (roughly 2-6 people).
async function startVoice() {
  if (!navigator.mediaDevices?.getUserMedia) return toast("الصوت يحتاج HTTPS أو localhost");
  try {
    voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    micMuted = false;
    voiceStream.getAudioTracks().forEach(track => { track.enabled = true; });
    updateMicControls();
    connectVoiceForExisting();
  } catch (err) { toast("لم نتمكن من تشغيل المايك: " + err.message); }
}
async function enableRoomSound() {
  // A user gesture unlocks remote audio without requesting microphone permission.
  await rtcConfigReady;
  connectVoiceForExisting();
  const players = [...document.querySelectorAll('audio[id^="audio-"]')];
  for (const player of players) {
    player.muted = false;
    player.volume = 1;
    await player.play().catch(() => {});
  }
  toast("تم تفعيل سماع أصوات الغرفة");
}
function updateMicControls() {
  if (!voiceStream) {
    $("voiceStatus").textContent = "الميكروفون مغلق";
    $("micBtn").textContent = "🎙 تشغيل المايك";
    $("micBtn").classList.remove("primary");
    return;
  }
  $("voiceStatus").textContent = micMuted
    ? "المايك مكتوم — تستمع للآخرين"
    : "الميكروفون يعمل";
  $("micBtn").textContent = micMuted ? "🎙 إلغاء كتم المايك" : "🔇 كتم المايك";
  $("micBtn").classList.toggle("primary", !micMuted);
}

// كتم المايك يعطل إرسال الصوت فقط، ولا يغلق اتصالات استقبال أصوات الآخرين.
function setMicMuted(muted) {
  if (!voiceStream) return;
  micMuted = Boolean(muted);
  voiceStream.getAudioTracks().forEach(track => { track.enabled = !micMuted; });
  updateMicControls();
}

// إيقاف الصوت بالكامل خيار منفصل عن كتم المايك.
function stopVoice() {
  if (voiceStream) voiceStream.getTracks().forEach(track => track.stop());
  voiceStream = null;
  micMuted = false;
  // Stop sending our microphone, but keep peer connections alive so we can
  // continue hearing everyone else in the room.
  for (const pc of peers.values()) {
    const audioTransceiver = pc.getTransceivers().find(t => t.receiver?.track?.kind === "audio");
    if (audioTransceiver) audioTransceiver.sender.replaceTrack(null).catch(() => {});
  }
  updateMicControls();
}
$("micBtn").onclick = () => {
  // This control is available to the host, admins and guests equally.
  if (voiceStream) setMicMuted(!micMuted);
  else startVoice();
};
$("enableSoundBtn").onclick = enableRoomSound;
$("leaveVoiceBtn").onclick = stopVoice;

async function createPeer(id, offerer) {
  await rtcConfigReady;
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection(rtcConfig);
  peers.set(id, pc);
  // Establish audio receive/send negotiation for every room member, even
  // when their microphone is off. A later mic start only attaches a track.
  if (offerer) {
    const transceiver = pc.addTransceiver("audio", { direction: "sendrecv" });
    const track = voiceStream?.getAudioTracks().find(t => t.readyState === "live");
    if (track) await transceiver.sender.replaceTrack(track);
  }
  pc.onicecandidate = e => {
    if (e.candidate) socket.emit("voice:ice", { to: id, candidate: e.candidate });
  };
  pc.ontrack = e => {
    let audio = document.getElementById("audio-" + id);
    if (!audio) { audio = document.createElement("audio"); audio.id = "audio-" + id; audio.autoplay = true; audio.playsInline = true; document.body.append(audio); }
    // addTransceiver() may deliver a streamless track (e.streams is empty).
    // Create a stream from the received track so voice works without video playback.
    audio.autoplay = true;
    audio.muted = false;
    audio.volume = 1;
    audio.srcObject = e.streams?.[0] || new MediaStream([e.track]);
    audio.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    if (["failed", "closed"].includes(pc.connectionState)) {
      pc.close(); peers.delete(id);
    }
  };
  if (offerer) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit("voice:offer", { to: id, offer: pc.localDescription });
  }
  return pc;
}
async function connectVoiceForExisting(users) {
  await rtcConfigReady;
  const list = users || roomUsers || [];
  for (const user of list) {
    if (user.id === socket.id) continue;
    if (!peers.has(user.id) && socket.id.localeCompare(user.id) < 0) {
      await createPeer(user.id, true);
    }
    // If this member enabled their mic after the connection was created,
    // attach the live track without rebuilding the connection.
    const pc = peers.get(user.id);
    const track = voiceStream?.getAudioTracks().find(t => t.readyState === "live");
    const transceiver = pc?.getTransceivers().find(t => t.receiver?.track?.kind === "audio");
    if (track && transceiver) await transceiver.sender.replaceTrack(track).catch(() => {});
  }
}
socket.on("voice:offer", async ({ from, offer }) => {
  const pc = await createPeer(from, false);
  await pc.setRemoteDescription(offer);
  const audioTransceiver = pc.getTransceivers().find(t => t.receiver?.track?.kind === "audio");
  if (audioTransceiver) {
    audioTransceiver.direction = "sendrecv";
    const track = voiceStream?.getAudioTracks().find(t => t.readyState === "live");
    if (track) await audioTransceiver.sender.replaceTrack(track);
  }
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit("voice:answer", { to: from, answer: pc.localDescription });
  const queued = pendingCandidates.get(from) || [];
  for (const c of queued) await pc.addIceCandidate(c).catch(() => {});
  pendingCandidates.delete(from);
});
socket.on("voice:answer", async ({ from, answer }) => {
  const pc = peers.get(from); if (pc) await pc.setRemoteDescription(answer);
});
socket.on("voice:ice", async ({ from, candidate }) => {
  const pc = peers.get(from);
  if (pc?.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {});
  else {
    const q = pendingCandidates.get(from) || []; q.push(candidate); pendingCandidates.set(from, q);
  }
});
socket.on("disconnect", () => {
  stopVoice();
  for (const pc of peers.values()) pc.close();
  peers.clear();
  pendingCandidates.clear();
  document.querySelectorAll('audio[id^="audio-"]').forEach(el => el.remove());
});
