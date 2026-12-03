const socket = io();
const $ = id => document.getElementById(id);
const inviteParams = new URLSearchParams(window.location.search);
let pendingInviteCode = (inviteParams.get("room") || "").trim().toUpperCase();
if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(pendingInviteCode)) pendingInviteCode = "";
let room = null, me = null, wasDisconnected = false;
let recorder = null, recordingStream = null, voiceChunks = [], pendingVoiceBlob = null, pendingVoiceMime = "", previewObjectUrl = null, maxRecordTimer = null, recordingUiTimer = null, recordPointerHeld = false;
const MAX_DANMAKU_ITEMS = 24;
const DANMAKU_LIFETIME_MS = 9000;
const MAX_VOICE_MESSAGES = 8;
const MAX_VOICE_BYTES = 8 * 1024 * 1024;
const MAX_VOICE_ITEM_BYTES = 2 * 1024 * 1024;
const voiceMessages = new Map();
let voiceBytes = 0, voiceSequence = 0, activeVoiceId = null, danmakuEnabled = true;
let replayGame = null, replayIndex = 0, replayTimer = null;
socket.on("connect", async () => {
  $("connection").textContent = "已连接";
  loadHistory();
  if (pendingInviteCode) {
    $("lobby").querySelector("h2").textContent = "加入房间";
    $("lobby").querySelector(".actions").hidden = true;
    $("lobby").querySelector(".ai-options").hidden = true;
    $("lobby").querySelector(".history").hidden = true;
    $("inviteJoinPanel").hidden = false;
    $("inviteRoomCode").textContent = pendingInviteCode;
    wasDisconnected = false;
    return;
  }
  const code = localStorage.getItem("gomokuRoomCode");
  const token = localStorage.getItem("gomokuReconnectToken");
  if (code && token) {
    if (wasDisconnected) clearChatMessages();
    let result;
    for (let attempt = 0; attempt < 6; attempt++) {
      result = await request("room:reconnect", { code, token });
      if (result?.ok || !String(result?.error || "").includes("仍在线")) break;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (result?.ok) {
      if (result.token) localStorage.setItem("gomokuReconnectToken", result.token);
      showRoom(result.room, result.player.id);
      $("proposal").textContent = wasDisconnected ? "已重新连接，棋局已恢复；历史聊天消息不予保留。" : "";
    } else {
      if (!String(result?.error || "").includes("仍在线")) {
        localStorage.removeItem("gomokuRoomCode");
        localStorage.removeItem("gomokuReconnectToken");
      }
      if (wasDisconnected) { $("game").hidden = true; $("lobby").hidden = false; room = null; me = null; }
      notice(String(result?.error || "").includes("仍在线") ? "该身份仍在其他连接中，请关闭旧页面后重试；重连凭证已保留。" : (result?.error || "重连失败，请重新加入房间"));
    }
  }
  wasDisconnected = false;
});
socket.on("room:closed", message => {
  localStorage.removeItem("gomokuRoomCode");
  localStorage.removeItem("gomokuReconnectToken");
  clearChatMessages();clearVoicePreview();room=null;me=null;
  $("game").hidden=true;$("lobby").hidden=false;$("proposalOverlay").hidden=true;
  notice(message?.reason || "房间已关闭");
});
socket.on("disconnect", () => {
  $("connection").textContent = "连接断开";
  wasDisconnected = true;
  clearChatMessages();
  clearVoicePreview();
  recordPointerHeld = false;
  if (recorder) recorder.discardOnStop = true;
  stopRecording();
  $("recordStatus").textContent = "连接已断开，未发送的录音已丢弃。";
  $("proposal").textContent = "连接已断开，待处理的协商请求已失效。";
  $("respondYes").hidden = $("respondNo").hidden = true;
  $("proposalOverlay").hidden = true;
});
function notice(text) { $("notice").textContent = text || ""; }
const proposalLabels = { undo: "悔棋", draw: "和棋", rematch: "再来一局" };
function renderProposal(proposal) {
  if (!proposal) {
    $("proposalOverlay").hidden = true;
    $("respondYes").hidden = $("respondNo").hidden = true;
    $("proposal").textContent = "";
    return;
  }
  const label = proposalLabels[proposal.action] || "操作";
  const incoming = Boolean(me && proposal.from !== me.id && me.color !== "spectator");
  $("proposal").textContent = incoming ? proposal.nickname + " 发起了" + label + "请求" : me?.color === "spectator" ? proposal.nickname + " 发起了" + label + "请求" : "已向对方发起" + label + "请求，等待回应…";
  $("proposalOverlay").hidden = !incoming;
  $("respondYes").hidden = $("respondNo").hidden = !incoming;
  $("proposalTitle").textContent = "对方请求" + label;
  $("proposalSender").textContent = proposal.nickname + " 希望你确认这项操作";
  $("proposalDescription").textContent = proposal.action === "undo"
    ? "同意后只撤销棋盘上最近落下的一枚棋子，不会连续撤销多步。"
    : proposal.action === "draw"
      ? "同意后本局立即以和棋结束。"
      : "同意后当前棋局将重置，双方重新开始。";
  $("respondYes").textContent = proposal.action === "undo" ? "同意悔棋" : proposal.action === "draw" ? "同意和棋" : "同意再来一局";
}
function request(event, payload) {
  return new Promise(resolve => {
    if (!socket.connected) { resolve({ ok: false, error: "连接已断开，操作未发送" }); return; }
    let settled = false;
    const finish = result => { if (settled) return; settled = true; clearTimeout(timer); resolve(result); };
    const timer = setTimeout(() => finish({ ok: false, error: "服务器响应超时" }), 8000);
    socket.emit(event, payload, finish);
  });
}
function releaseVoiceSource(item) {
  if (!item?.audio) return;
  item.audio.pause();
  item.audio.removeAttribute("src");
  item.audio.load();
  if (item.objectUrl) URL.revokeObjectURL(item.objectUrl);
  item.objectUrl = null;
  if (activeVoiceId === item.id) activeVoiceId = null;
  if (item.playButton) item.playButton.textContent = item.played ? "重播" : "播放";
}
function removeVoiceMessage(id) {
  const item = voiceMessages.get(id);
  if (!item) return;
  releaseVoiceSource(item);
  voiceBytes = Math.max(0, voiceBytes - item.size);
  item.element.remove();
  voiceMessages.delete(id);
}
function updateVoiceCount() {
  const unread = [...voiceMessages.values()].filter(item => !item.played).length;
  $("voiceCount").textContent = unread ? `${unread} 条未听` : `${voiceMessages.size} 条语音`;
  $("clearVoiceMessages").disabled = voiceMessages.size === 0;
  if (!voiceMessages.size) {
    const empty = document.createElement("p");
    empty.className = "empty-voice";
    empty.textContent = "收到的语音会保留在这里，点击播放。";
    $("voiceMessages").replaceChildren(empty);
  }
}
function clearVoiceMessages() {
  for (const id of [...voiceMessages.keys()]) removeVoiceMessage(id);
  voiceBytes = 0;
  updateVoiceCount();
}
function clearChatMessages() {
  $("danmakuStage").replaceChildren();
  clearVoiceMessages();
}
function showRoom(data, playerId) {
  room = data;
  const localId = playerId || socket.id;
  me = data.players.find(p => p.id === localId) || data.players.find(p => p.id === me?.id) || null;
  $("lobby").hidden = true; $("game").hidden = false; $("code").textContent = data.code;
  const isAiRoom = data.mode === "ai";
  $("roomCodeInfo").hidden = isAiRoom;
  $("copy").hidden = isAiRoom;
  const aiRoomInfo = $("aiRoomInfo");
  aiRoomInfo.hidden = data.mode !== "ai";
  if (data.mode === "ai") {
    const difficultyNames = {easy:"入门",normal:"普通",hard:"困难",expert:"大师"};
    aiRoomInfo.textContent = `人机对战 · ${difficultyNames[data.difficulty] || "普通"} · 你执${me?.color === "white" ? "白棋" : "黑棋"}`;
  }
  renderPlayers(data.players, data.game);
  $("analysisPanel").hidden = data.mode !== "ai";
  $("sidePanel").hidden = data.mode === "ai";

  renderGame(data.game);
  renderProposal(data.proposal);
  updateRoomControls();
}
function updateRoomControls() {
  const isHost = Boolean(room && me && room.hostId === me.id);
  const waiting = room?.game?.status === "waiting";
  const players = room?.players || [];
  const bothPlayersOnline = ["black", "white"].every(color => players.some(player => player.color === color && player.connected));
  $("start").hidden = !(isHost && waiting);
  $("start").disabled = !(isHost && waiting && bothPlayersOnline);
  const hasWhiteSeat = players.some(player => player.color === "white");
  const showQr = Boolean(isHost && waiting && room?.mode === "pvp" && !hasWhiteSeat);
  $("roomQrPanel").hidden = !showQr;
  const qr = $("roomQr");
  if (showQr && qr.dataset.roomCode !== room.code) {
    qr.dataset.roomCode = room.code;
    qr.src = `/api/room-qr/${encodeURIComponent(room.code)}`;
  } else if (!showQr) {
    qr.removeAttribute("src");
    qr.dataset.roomCode = "";
  }
}
function renderPlayers(players, game) {
  const colors = ["black", "white"];
  for (const color of colors) {
    const player = players.find(p => p.color === color);
    const card = $(color === "black" ? "blackPlayer" : "whitePlayer");
    card.replaceChildren();
    card.classList.toggle("is-turn", game.status === "playing" && game.turn === color);
    const avatar = document.createElement("span"); avatar.className = "player-avatar " + color;
    avatar.textContent = String(player?.nickname || (color === "black" ? "黑" : "白")).trim().slice(0,1) || "棋";
    const info = document.createElement("span"); info.className = "player-info";
    const name = document.createElement("strong"); name.textContent = player?.nickname || "等待玩家";
    const meta = document.createElement("small"); meta.textContent = (color === "black" ? "黑棋" : "白棋") + (player ? (player.connected === false ? " · 离线" : " · 在线") : " · 空位");
    info.append(name, meta); card.append(avatar, info);
  }
  $("players").replaceChildren(...players.filter(p => p.color === "spectator").map(p => { const li=document.createElement("li"); li.textContent=p.nickname+" · 观战"+(p.connected===false?" · 离线":" · 在线"); return li; }));
}
let celebrationKey = null;
function winningCells(game) {
  const last = game.moves?.[game.moves.length - 1];
  if (!last || !game.winner || game.winner === "draw") return [];
  const axes = [[1,0],[0,1],[1,1],[1,-1]];
  for (const [dx,dy] of axes) {
    const cells = [{x:last.x,y:last.y}];
    for (const sign of [-1,1]) {
      let x=last.x+dx*sign, y=last.y+dy*sign;
      while(x>=0&&y>=0&&x<15&&y<15&&game.board[y][x]===game.winner){cells.push({x,y});x+=dx*sign;y+=dy*sign;}
    }
    if(cells.length>=5) return cells;
  }
  return [];
}
function showCelebration(game, winning) {
  const key = game.status === "finished" ? `${game.winner}:${game.moves?.length||0}` : null;
  if (!key) { celebrationKey=null; $("winOverlay").hidden=true; $("winOverlay").classList.remove("is-transient"); $("confetti").replaceChildren(); return; }
  if (celebrationKey === key) return;
  celebrationKey = key;
  const draw = game.winner === "draw";
  const localNeutralEnd = !draw && game.winner !== me?.color;
  $("winTitle").textContent = localNeutralEnd ? "本局结束" : draw ? "平局" : "恭喜获胜！";
  $("winSubtitle").textContent = localNeutralEnd ? `${game.winner === "black" ? "黑棋" : "白棋"}获胜` : draw ? "双方和棋" : winning.length ? "五子连珠" : "对手认输或超时";
  $("winOverlay").hidden = false;
  $("winOverlay").classList.remove("is-transient");
  void $("winOverlay").offsetWidth;
  $("winOverlay").classList.add("is-transient");
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const confetti = $("confetti"); confetti.replaceChildren();
  if (!draw && !localNeutralEnd && !reduce) {
    for(let i=0;i<14;i++){const bit=document.createElement("i");bit.style.setProperty("--x",`${(i*37)%100}%`);bit.style.setProperty("--delay",`${(i%5)*70}ms`);bit.style.setProperty("--drift",`${((i*19)%80)-40}px`);confetti.append(bit);}
  }
  if (winning.length) $("winSubtitle").textContent = "五子连线 · "+(game.winner === "black" ? "黑棋" : "白棋")+"获胜";
}
function renderGame(game) {
  $("turn").textContent = room?.mode === "ai" && game.status === "playing" && game.turn === room.aiColor ? "AI 正在思考…" : game.status === "finished" ? (game.winner==="draw" ? "双方和棋" : (game.winner==="black"?"黑棋":"白棋")+"获胜") : game.status==="playing" ? (game.turn==="black"?"黑棋":"白棋")+"回合" : "等待房主开始";
  $("undo").hidden = $("draw").hidden = room?.mode === "ai" || game.status !== "playing" || !me || me.color === "spectator";
  $("resign").hidden = game.status !== "playing" || !me || me.color === "spectator";
  $("rematch").hidden = game.status !== "finished" || !me || me.color === "spectator";
  $("rematch").textContent = room?.mode === "ai" ? "再来一局" : "申请再来一局";
  const board = $("board"); board.replaceChildren();
  const lastMove = game.moves?.length ? game.moves[game.moves.length - 1] : null;
  const candidateWinning = winningCells(game);
  const localNeutralEnd = game.status === "finished" && game.winner !== "draw" && game.winner !== me?.color;
  const winning = localNeutralEnd ? [] : candidateWinning.slice(0, 5);
  const winningSet = new Set(winning.map(p=>`${p.x},${p.y}`));
  board.classList.toggle("game-won", game.status === "finished" && game.winner !== "draw" && winning.length > 0);
  $("resultBar").hidden = game.status !== "finished";
  if (game.status === "finished") {
    const resultText = game.winner === "draw" ? "本局和棋" : `${game.winner === "black" ? "黑棋" : "白棋"}获胜`;
    const reason = candidateWinning.length ? "五子连珠" : "对手认输或超时";
    $("resultText").textContent = `${resultText} · ${reason}`;
  }
  for(let y=0;y<15;y++) for(let x=0;x<15;x++) {
    const cell=document.createElement("button"); cell.className="cell"; cell.type="button"; cell.setAttribute("aria-label",`${x+1}列${y+1}行`);
    const color=game.board[y][x]; if(color){const stone=document.createElement("span");stone.className="stone "+color;if(lastMove?.x===x&&lastMove?.y===y)stone.classList.add("last-move");if(winningSet.has(`${x},${y}`)){stone.classList.add("winning-stone");cell.classList.add("winning-cell");}cell.append(stone);}
    cell.disabled=!me || me.color==="spectator" || game.status!=="playing" || color!==null || game.turn!==me.color;
    cell.addEventListener("click",async()=>{const r=await request("game:move",{x,y});if(!r?.ok) alert(r?.error||"落子失败");});
    board.append(cell);
  }
  showCelebration(game, winning);
  renderPlayers(room?.players || [], game);
  renderAnalysis(game);
  updateRoomControls();
}
socket.on("room:update", data => { if(room?.code===data.code) showRoom(data); });
socket.on("game:update", game => {
  if (!room) return;
  room.game = game;
  if (game.status === "finished") $("proposalOverlay").hidden = true;
  renderGame(game);
  updateRoomControls();
  if (game.status === "finished" && room.mode !== "ai") loadHistory();
});
socket.on("game:proposal", proposal => renderProposal(proposal));
socket.on("game:proposal-result", result => {
  $("proposalOverlay").hidden = true;
  $("proposal").textContent = result.cancelled ? "发起请求的玩家已离开，请求取消。" : result.accepted ? "对方已同意请求" : "请求已被拒绝";
  $("respondYes").hidden = $("respondNo").hidden = true;
});
socket.on("chat:message", m => addDanmaku(m.sender,m.text));
socket.on("chat:voice", m => addVoiceMessage(m.sender, new Blob([m.audio], {type:m.mime}), m.mime));
function addDanmaku(sender, text) {
  if (!danmakuEnabled) return;
  const stage = $("danmakuStage");
  while (stage.children.length >= MAX_DANMAKU_ITEMS) stage.firstElementChild.remove();
  const item = document.createElement("div");
  const lane = voiceSequence++ % 2;
  item.className = "danmaku-item lane-" + lane;
  const name = document.createElement("b");
  name.textContent = sender;
  const content = document.createElement("span");
  content.textContent = String(text).slice(0, 500);
  item.append(name, content);
  stage.append(item);
  const remove = () => item.remove();
  item.addEventListener("animationend", remove, {once:true});
  setTimeout(remove, DANMAKU_LIFETIME_MS + 500);
}
function setVoicePlayed(item) {
  if (!item.played) {
    item.played = true;
    item.element.classList.add("played");
    updateVoiceCount();
  }
}
async function playVoiceMessage(item) {
  if (!item || !voiceMessages.has(item.id)) return;
  if (activeVoiceId && activeVoiceId !== item.id) {
    const previous = voiceMessages.get(activeVoiceId);
    if (previous) releaseVoiceSource(previous);
  }
  if (item.audio && item.audio.src && !item.audio.paused) {
    item.audio.pause();
    return;
  }
  if (!item.objectUrl) {
    item.objectUrl = URL.createObjectURL(item.blob);
    item.audio.preload = "auto";
    item.audio.src = item.objectUrl;
  }
  activeVoiceId = item.id;
  try {
    // Call play() directly in the click handler; do not insert load()/await before it on iOS Safari.
    const playAttempt = item.audio.play();
    await playAttempt;
    item.status.textContent = "正在启动播放…";
  } catch (error) {
    // Keep the Blob and object URL so a second user tap can retry without losing the message.
    activeVoiceId = null;
    item.playButton.textContent = "重试";
    item.status.textContent = `播放未启动（${error?.name || "错误"}），点击重试`;
  }
}
function addVoiceMessage(sender, blob, mime) {
  if (!blob?.size || blob.size > MAX_VOICE_ITEM_BYTES) {
    $("recordStatus").textContent = "语音消息超过 2 MB 限制，未加入列表。";
    return;
  }
  let evicted = false;
  while (voiceMessages.size >= MAX_VOICE_MESSAGES || voiceBytes + blob.size > MAX_VOICE_BYTES) {
    const oldestId = voiceMessages.keys().next().value;
    if (oldestId === undefined) break;
    removeVoiceMessage(oldestId);
    evicted = true;
  }
  const id = ++voiceSequence;
  const card = document.createElement("article");
  card.className = "voice-card";
  const top = document.createElement("div");
  top.className = "voice-card-top";
  const name = document.createElement("strong");
  name.textContent = sender;
  const badge = document.createElement("span");
  badge.className = "voice-unplayed";
  badge.textContent = "未播放";
  top.append(name, badge);

  const controls = document.createElement("div");
  controls.className = "voice-card-controls";
  const play = document.createElement("button");
  play.type = "button";
  play.className = "voice-play";
  play.textContent = "播放";
  const waveform = document.createElement("div");
  waveform.className = "voice-waveform";
  waveform.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 22; i++) {
    const bar = document.createElement("i");
    bar.style.setProperty("--bar", String(7 + ((i * 13 + id * 7) % 19)));
    waveform.append(bar);
  }
  const duration = document.createElement("small");
  duration.textContent = "语音消息";
  controls.append(play, waveform, duration);
  const status = document.createElement("small");
  status.className = "voice-card-status";
  status.textContent = "点击播放；语音仅暂存在本设备内存";
  const audio = document.createElement("audio");
  audio.preload = "none";
  audio.hidden = true;
  const item = {id, sender, blob, mime, size:blob.size, played:false, element:card, audio, playButton:play, status, objectUrl:null};
  play.addEventListener("click", () => playVoiceMessage(item));
  audio.addEventListener("play", () => { play.textContent = "暂停"; status.textContent = "正在启动…"; });
  audio.addEventListener("playing", () => { play.textContent = "暂停"; status.textContent = "正在播放"; setVoicePlayed(item); });
  audio.addEventListener("waiting", () => { if (voiceMessages.has(id)) status.textContent = "音频缓冲中…"; });
  audio.addEventListener("pause", () => { if (voiceMessages.has(id) && !audio.ended) { play.textContent = "继续"; status.textContent = "已暂停"; } });
  audio.addEventListener("ended", () => {
    play.textContent = "重播";
    status.textContent = "播放完毕";
    releaseVoiceSource(item);
  });
  audio.addEventListener("error", () => {
    if (!voiceMessages.has(id)) return;
    activeVoiceId = null;
    play.textContent = "重试";
    status.textContent = `音频加载失败（代码 ${audio.error?.code || "未知"}），语音仍保留，可重试`;
  });
  audio.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(audio.duration)) duration.textContent = `${Math.ceil(audio.duration)} 秒`;
  }, {once:true});
  card.append(top, controls, status, audio);
  if (!voiceMessages.size) $("voiceMessages").replaceChildren();
  $("voiceMessages").append(card);
  voiceMessages.set(id, item);
  voiceBytes += blob.size;
  updateVoiceCount();
  if (evicted) $("recordStatus").textContent = "语音缓存达到容量上限，已自动移除最早的语音消息。";
}
function clearVoicePreview() {
  const previewAudio=$("voicePreviewAudio");previewAudio.pause();previewAudio.removeAttribute("src");previewAudio.load();
  if(previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl=null;pendingVoiceBlob=null;pendingVoiceMime="";
  $("voicePreview").hidden=true;
}
async function sendPendingVoice() {
  if(!pendingVoiceBlob)return;
  if(pendingVoiceBlob.size>2*1024*1024){$("recordStatus").textContent="发送失败：语音文件不能超过 2 MB";return;}
  const blob=pendingVoiceBlob,mime=pendingVoiceMime;
  const sendButton=$("sendVoice");
  sendButton.disabled=true;
  $("recordStatus").textContent="正在发送语音…";
  try {
    const result=await request("chat:voice",{mime,audio:await blob.arrayBuffer()});
    if(result?.ok){
      addVoiceMessage("我",blob,mime);
      clearVoicePreview();
      $("recordStatus").textContent="语音已发送";
    } else {
      $("recordStatus").textContent="发送失败（"+mime+"）："+(result?.error||"服务器未接受语音");
    }
  } catch(error) {
    $("recordStatus").textContent="发送失败："+(error?.message||"请检查网络连接后重试");
  } finally {
    sendButton.disabled=false;
  }
}
function prepareVoice(blob,mime) {
  clearVoicePreview();
  if(blob.size>2*1024*1024){$("recordStatus").textContent="录音过大：语音文件不能超过 2 MB";return;}
  const actualMime=String(mime||blob.type||"").trim();
  const baseMime=actualMime.split(";")[0].trim().toLowerCase();
  if(!["audio/webm","audio/ogg","audio/mp4"].includes(baseMime)){
    $("recordStatus").textContent="录音格式无法识别（"+(actualMime||"浏览器未提供 MIME")+"），请更新浏览器后重试。";
    return;
  }
  pendingVoiceBlob=blob;pendingVoiceMime=actualMime;
  previewObjectUrl=URL.createObjectURL(blob);$("voicePreviewAudio").src=previewObjectUrl;
  $("voicePreview").hidden=false;$("recordStatus").textContent="录音完成 · "+actualMime+"，可试听后发送或取消。";
}
async function beginRecording() {
  if(recorder?.state==="recording")return;
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){notice("当前浏览器不支持网页录音");return;}
  if(!window.isSecureContext&&location.hostname!=="localhost"&&location.hostname!=="127.0.0.1"){$("recordStatus").textContent="浏览器要求 HTTPS 才能使用麦克风，请配置局域网 HTTPS。";return;}
  let stream;
  try {
    stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(!recordPointerHeld||!socket.connected){stream.getTracks().forEach(track=>track.stop());return;}
    recordingStream=stream;
    const candidates=["audio/webm;codecs=opus","audio/ogg;codecs=opus","audio/mp4"];
    const mime=candidates.find(type=>typeof MediaRecorder.isTypeSupported==="function"&&MediaRecorder.isTypeSupported(type));
    const activeRecorder=mime?new MediaRecorder(stream,{mimeType:mime}):new MediaRecorder(stream);
    const chunks=[];
    activeRecorder.discardOnStop=false;
    recorder=activeRecorder;
    activeRecorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
    activeRecorder.onstop=()=>{
      const actualMime=activeRecorder.mimeType||chunks.find(chunk=>chunk.type)?.type||mime||"";
      const blob=new Blob(chunks,{type:actualMime});
      stream.getTracks().forEach(track=>track.stop());
      if(recordingStream===stream)recordingStream=null;
      if(recordingUiTimer){clearInterval(recordingUiTimer);recordingUiTimer=null;}
      if(blob.size&&!activeRecorder.discardOnStop)prepareVoice(blob,actualMime);
      if(recorder===activeRecorder)recorder=null;
      $("recordBtn").textContent="按住录音";
    };
    activeRecorder.start(250);$("recordBtn").textContent="正在录音…松开发送预览";
    const startedAt=Date.now();
    const updateRecordingTime=()=>{
      const seconds=Math.min(60,Math.floor((Date.now()-startedAt)/1000));
      $("recordStatus").textContent=`正在录音 ${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")} / 01:00`;
    };
    updateRecordingTime();
    recordingUiTimer=setInterval(updateRecordingTime,250);
    maxRecordTimer=setTimeout(stopRecording,60000);
    if(!recordPointerHeld) stopRecording();
  } catch(error) {
    stream?.getTracks().forEach(track=>track.stop());
    if(recordingStream===stream)recordingStream=null;
    $("recordStatus").textContent="无法访问麦克风："+(error.message||"请检查浏览器权限");
  }
}
function stopRecording() {
  if(maxRecordTimer){clearTimeout(maxRecordTimer);maxRecordTimer=null;}
  if(recordingUiTimer){clearInterval(recordingUiTimer);recordingUiTimer=null;}
  if(recorder?.state==="recording"){recorder.stop();$("recordStatus").textContent="正在生成试听…";}
}
$("create").onclick=async()=>{const r=await request("room:create",{nickname:$("nickname").value,mode:"pvp"});if(r?.ok){localStorage.setItem("gomokuRoomCode",r.room.code);localStorage.setItem("gomokuReconnectToken",r.token);showRoom(r.room,r.player.id);}else notice(r?.error);};
$("createAI").onclick=async()=>{const r=await request("room:create",{nickname:$("nickname").value,mode:"ai",difficulty:$("aiDifficulty").value,color:$("aiColor").value});if(r?.ok){localStorage.setItem("gomokuRoomCode",r.room.code);localStorage.setItem("gomokuReconnectToken",r.token);showRoom(r.room,r.player.id);}else notice(r?.error);};
$("join").onclick=async()=>{const r=await request("room:join",{code:$("roomCode").value,nickname:$("nickname").value});if(r?.ok){localStorage.setItem("gomokuRoomCode",r.room.code);localStorage.setItem("gomokuReconnectToken",r.token);showRoom(r.room,r.player.id);}else notice(r?.error);};
$("inviteJoin").onclick=async()=>{
  const nickname=$("nickname").value.trim();
  if(!nickname){notice("请先输入昵称");$("nickname").focus();return;}
  $("inviteJoin").disabled=true;
  const result=await request("room:join",{code:pendingInviteCode,nickname});
  if(result?.ok){
    const cleanUrl=new URL(window.location.href);
    cleanUrl.searchParams.delete("room");
    window.history.replaceState(null,"",cleanUrl.pathname+(cleanUrl.search?cleanUrl.search:"")+cleanUrl.hash);
    pendingInviteCode="";
    localStorage.setItem("gomokuRoomCode",result.room.code);
    localStorage.setItem("gomokuReconnectToken",result.token);
    notice("");
    showRoom(result.room,result.player.id);
  }else{
    notice(result?.error||"加入房间失败，请确认房间仍然开放");
    $("inviteJoin").disabled=false;
  }
};
$("start").onclick=async()=>{const r=await request("game:start",{});if(!r?.ok)notice(r?.error);};
$("copy").onclick=()=>navigator.clipboard?.writeText(room?.code||"");
$("leave").onclick=async()=>{
  if(!confirm("确定离开当前房间吗？对局进行中离开将判负。"))return;
  const result=await request("room:leave",{});
  if(!result?.ok){notice(result?.error||"离开房间失败");return;}
  localStorage.removeItem("gomokuRoomCode");
  localStorage.removeItem("gomokuReconnectToken");
  clearChatMessages();clearVoicePreview();room=null;me=null;
  $("game").hidden=true;$("lobby").hidden=false;notice("已离开房间");loadHistory();
};
$("chatForm").onsubmit=async e=>{e.preventDefault();const text=$("chatInput").value;if(!text.trim())return;const r=await request("chat:message",{text});if(r?.ok)$("chatInput").value="";else notice(r?.error);};
$("voiceInput").onchange=e=>{const file=e.target.files[0];if(file)prepareVoice(file,file.type);e.target.value="";};
const recordButton = $("recordBtn");
recordButton.addEventListener("contextmenu", event => event.preventDefault());
recordButton.addEventListener("selectstart", event => event.preventDefault());
recordButton.addEventListener("pointerdown", event => {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  recordPointerHeld = true;
  try { recordButton.setPointerCapture(event.pointerId); } catch {}
  beginRecording();
});
const finishRecordingPress = event => {
  if (!recordPointerHeld) return;
  recordPointerHeld = false;
  stopRecording();
  if (event && recordButton.hasPointerCapture?.(event.pointerId)) {
    try { recordButton.releasePointerCapture(event.pointerId); } catch {}
  }
};
recordButton.addEventListener("pointerup", finishRecordingPress);
recordButton.addEventListener("pointercancel", finishRecordingPress);
$("sendVoice").onclick=sendPendingVoice;
$("cancelVoice").onclick=()=>{clearVoicePreview();$("recordStatus").textContent="已取消语音。";};
$("danmakuToggle").onclick=()=>{
  danmakuEnabled=!danmakuEnabled;
  $("danmakuToggle").textContent=danmakuEnabled?"隐藏弹幕":"显示弹幕";
  $("danmakuStage").classList.toggle("danmaku-hidden",!danmakuEnabled);
  if(!danmakuEnabled)$("danmakuStage").replaceChildren();
};
$("clearVoiceMessages").onclick=()=>{
  clearVoiceMessages();
  $("recordStatus").textContent="语音列表已清空。";
};

async function askGameAction(action) { const r=await request("game:request",{action}); if(!r?.ok) notice(r?.error); }
$("undo").onclick=()=>askGameAction("undo");
$("draw").onclick=()=>askGameAction("draw");
$("rematch").onclick=()=>askGameAction("rematch");
$("resign").onclick=async()=>{if(confirm("确定认输吗？")){const r=await request("game:resign",{});if(!r?.ok)notice(r?.error);}};
$("respondYes").onclick=async()=>{const r=await request("game:respond",{accepted:true});if(!r?.ok)notice(r?.error);$("respondYes").hidden=$("respondNo").hidden=true;};
$("respondNo").onclick=async()=>{const r=await request("game:respond",{accepted:false});if(!r?.ok)notice(r?.error);$("respondYes").hidden=$("respondNo").hidden=true;};

setInterval(() => {
  const deadline = room?.game?.deadlineAt;
  if (!deadline) { $("countdown").textContent = ""; $("countdown").classList.remove("urgent"); return; }
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  $("countdown").textContent = "剩余 " + seconds + " 秒";
  $("countdown").classList.toggle("urgent", seconds <= 10);
}, 250);


function openReplay(game) {
  stopReplay();
  replayGame = game;
  replayIndex = 0;
  $("replayTitle").textContent = `棋谱回放：${game.blackPlayer} vs ${game.whitePlayer}`;
  $("replayOverlay").hidden = false;
  renderReplay();
}
function renderReplay() {
  if (!replayGame) return;
  const boardState = Array.from({length:15}, () => Array(15).fill(null));
  for (const move of replayGame.moves.slice(0, replayIndex)) {
    if (Number.isInteger(move.x) && Number.isInteger(move.y) && move.x >= 0 && move.y >= 0 && move.x < 15 && move.y < 15) boardState[move.y][move.x] = move.color;
  }
  const lastMove = replayIndex > 0 ? replayGame.moves[replayIndex - 1] : null;
  const board = $("replayBoard");
  board.replaceChildren();
  for (let y=0;y<15;y++) for (let x=0;x<15;x++) {
    const cell=document.createElement("button");
    cell.type="button";cell.className="cell";cell.disabled=true;
    const color=boardState[y][x];
    if(color){const stone=document.createElement("span");stone.className="stone "+color;if(lastMove?.x===x&&lastMove?.y===y)stone.classList.add("last-move");cell.append(stone);}
    board.append(cell);
  }
  $("replayStep").textContent = `${replayIndex} / ${replayGame.moves.length} 手`;
  $("prevMove").disabled = replayIndex === 0;
  $("nextMove").disabled = replayIndex >= replayGame.moves.length;
}
function stopReplay() {
  if (replayTimer) clearInterval(replayTimer);
  replayTimer = null;
  $("playReplay").textContent = "自动播放";
}
function closeReplay() {
  stopReplay();
  $("replayOverlay").hidden = true;
  replayGame = null;
}
$("prevMove").onclick=()=>{stopReplay();replayIndex=Math.max(0,replayIndex-1);renderReplay();};
$("nextMove").onclick=()=>{stopReplay();replayIndex=Math.min(replayGame?.moves.length||0,replayIndex+1);renderReplay();};
$("playReplay").onclick=()=>{
  if(replayTimer){stopReplay();return;}
  if(!replayGame)return;
  if(replayIndex>=replayGame.moves.length)replayIndex=0;
  $("playReplay").textContent="暂停";
  replayTimer=setInterval(()=>{
    if(!replayGame||replayIndex>=replayGame.moves.length){stopReplay();return;}
    replayIndex++;renderReplay();
    if(replayIndex>=replayGame.moves.length)stopReplay();
  },800);
};
$("closeReplay").onclick=closeReplay;
$("replayOverlay").addEventListener("click",event=>{if(event.target===$("replayOverlay"))closeReplay();});
document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!$("replayOverlay").hidden)closeReplay();});

function renderAnalysis(game) {
  if (!room || room.mode !== "ai") return;
  const analysis = game.analysis || {black:50,white:50,score:0};
  const playerColor = me?.color === "white" ? "white" : "black";
  const playerRate = playerColor === "black" ? analysis.black : analysis.white;
  const playerScore = playerColor === "black" ? analysis.score : -analysis.score;
  $("playerWinrate").textContent = `${playerRate}%`;
  $("analysisScore").textContent = `局面分 ${playerScore > 0 ? "+" : ""}${playerScore}`;
  $("analysisPanel").querySelector(".winrate-row span").innerHTML = `<i class="legend-dot ${playerColor}-dot"></i>玩家胜率（${playerColor === "black" ? "黑棋" : "白棋"}）`;
  const history = game.analysisHistory?.length ? game.analysisHistory : [{move:0,black:50,white:50}];
  const points = history.slice(-60), left=24, right=252, top=8, bottom=94;
  const xAt=i=>points.length===1?(left+right)/2:left+i/(points.length-1)*(right-left);
  const yAt=v=>bottom-(Math.max(0,Math.min(100,v))/100)*(bottom-top);
  const svg=$("winrateChart"); svg.replaceChildren();
  const ns="http://www.w3.org/2000/svg";
  for(const value of [0,50,100]){const y=yAt(value),line=document.createElementNS(ns,"line");line.setAttribute("x1",left);line.setAttribute("x2",right);line.setAttribute("y1",y);line.setAttribute("y2",y);line.setAttribute("class","chart-grid");svg.append(line);const label=document.createElementNS(ns,"text");label.setAttribute("x","1");label.setAttribute("y",String(y+3));label.setAttribute("class","chart-label");label.textContent=String(value);svg.append(label);}
  const poly=document.createElementNS(ns,"polyline");
  poly.setAttribute("points",points.map((p,i)=>`${xAt(i)},${yAt(playerColor === "black" ? p.black : p.white)}`).join(" "));
  poly.setAttribute("class","chart-black");
  svg.append(poly);
  const last=points[points.length-1];
  const currentRate = playerColor === "black" ? last.black : last.white;
  $("analysisFoot").textContent=`第 ${game.moves.length} 手 · ${currentRate > 55 ? "玩家占优" : currentRate < 45 ? "AI 占优" : "双方均势"}`;
}
async function loadHistory() {
  try {
    const [historyResponse, statsResponse] = await Promise.all([fetch("/api/history?limit=10"), fetch("/api/stats")]);
    if (!historyResponse.ok || !statsResponse.ok) return;
    const history = await historyResponse.json();
    const stats = await statsResponse.json();
    $("stats").textContent = `累计 ${stats.games} 局 · 黑胜 ${stats.blackWins} · 白胜 ${stats.whiteWins} · 和棋 ${stats.draws}`;
    $("historyList").replaceChildren(...history.games.map(game => {
      const li = document.createElement("li");
      const winner = game.winner === "draw" ? "和棋" : game.winner === "black" ? "黑棋胜" : "白棋胜";
      const summary = document.createElement("span");
      summary.textContent = `${game.blackPlayer} vs ${game.whitePlayer} · ${winner} · ${new Date(game.endedAt).toLocaleString()}`;
      li.append(summary);
      const details = document.createElement("details");
      const title = document.createElement("summary");
      title.textContent = `查看棋谱（${game.moves.length} 手）`;
      const moves = document.createElement("ol");
      for (const move of game.moves) {
        const item = document.createElement("li");
        item.textContent = `${move.color === "black" ? "黑" : "白"}棋：${String.fromCharCode(65 + move.x)}${move.y + 1}`;
        moves.append(item);
      }
      details.append(title, moves);
      li.append(details);
      const replayButton = document.createElement("button");
      replayButton.type = "button";
      replayButton.className = "secondary replay-button";
      replayButton.textContent = "棋盘回放";
      replayButton.addEventListener("click", () => openReplay(game));
      li.append(replayButton);
      return li;
    }));
  } catch { $("stats").textContent = "对局统计暂时不可用"; }
}
