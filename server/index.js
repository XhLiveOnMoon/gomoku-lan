import express from "express";
import QRCode from "qrcode";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { RoomStore } from "./rooms.js";
import { createGame, placeStone, startGame } from "./game.js";
import { requestAction, respondAction, resignGame } from "./game-actions.js";
import { GameDatabase } from "./database.js";
import { analyzePosition, playAiMove, smoothAnalysis } from "./ai.js";

const app = express();
app.disable("x-powered-by");
app.use(express.static(new URL("../public", import.meta.url).pathname));
const database = new GameDatabase();
app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.get("/api/history", (req, res) => res.json({ games: database.listGames(req.query.limit) }));
app.get("/api/stats", (_req, res) => res.json(database.getStats()));
const httpServer = createServer(app);
const io = new Server(httpServer, {
  maxHttpBufferSize: 3 * 1024 * 1024,
  cors: { origin: false },
  allowRequest: (req, callback) => {
    const origin = req.headers.origin;
    if (!origin) return callback(null, true);
    try {
      const parsed = new URL(origin);
      const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
      const expectedProtocol = forwardedProto || (req.socket.encrypted ? "https" : "http");
      callback(null, parsed.host.toLowerCase() === String(req.headers.host || "").toLowerCase() && parsed.protocol === expectedProtocol + ":");
    } catch {
      callback(null, false);
    }
  }
});
const rooms = new RoomStore({
  maxRooms: Number(process.env.MAX_ROOMS || 50),
  maxMembers: Number(process.env.MAX_ROOM_MEMBERS || 12),
  idleTimeoutMs: Number(process.env.ROOM_IDLE_TIMEOUT_MS || 30 * 60_000),
  onIdle: room => {
    io.to(room.code).emit("room:closed", { reason: "房间 30 分钟没有活动，已自动关闭。" });
    for (const [socketId] of room.players) {
      io.sockets.sockets.get(socketId)?.leave(room.code);
      socketsToRooms.delete(socketId);
      for (const key of rateLimits.keys()) if (key.startsWith(socketId + ":")) rateLimits.delete(key);
    }
    const timer = turnTimeouts.get(room.code);
    if (timer) clearTimeout(timer);
    turnTimeouts.delete(room.code);
  },
  onPlayerExpired: room => io.to(room.code).emit("room:update", rooms.snapshot(room))
});
app.get("/api/room-qr/:code", async (req, res) => {
  const code = String(req.params.code || "").toUpperCase();
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(code)) return res.status(400).type("text").send("Invalid room code");
  const room = rooms.rooms.get(code);
  const hasWhiteSeat = room && [...room.players.values()].some(player => player.color === "white");
  if (!room || room.mode !== "pvp" || room.game.status !== "waiting" || hasWhiteSeat) return res.status(404).type("text").send("Room is not accepting a player");
  try {
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    const protocol = forwardedProto === "https" ? "https" : "http";
    const host = req.get("host");
    if (!host || /[\r\n]/.test(host)) return res.sendStatus(400);
    const joinUrl = `${protocol}://${host}/?room=${code}`;
    const svg = await QRCode.toString(joinUrl, { type: "svg", errorCorrectionLevel: "M", margin: 2, width: 240 });
    res.set("Cache-Control", "no-store").type("image/svg+xml").send(svg);
  } catch (error) {
    console.error("Room QR generation failed:", error.message);
    res.sendStatus(500);
  }
});
const socketsToRooms = new Map();
const rateLimits = new Map();
const turnTimeouts = new Map();
function scheduleTurnTimeout(code, game) {
  const previous = turnTimeouts.get(code);
  if (previous) clearTimeout(previous);
  if (game.status !== "playing" || !game.deadlineAt) { turnTimeouts.delete(code); return; }
  const expectedDeadline = game.deadlineAt;
  const timer = setTimeout(() => {
    const room = rooms.rooms.get(code);
    if (!room || room.game !== game || room.game.status !== "playing" || room.game.deadlineAt !== expectedDeadline) { turnTimeouts.delete(code); return; }
    room.game.status = "finished";
    room.game.winner = room.game.turn === "black" ? "white" : "black";
    room.game.deadlineAt = null;
    room.proposal = null;
    if (room.mode === "ai") updatePositionAnalysis(room.game);
    persistCompletedGame(room);
    turnTimeouts.delete(code);
    io.to(code).emit("game:update", room.game);
  }, Math.max(0, expectedDeadline - Date.now()));
  timer.unref?.();
  turnTimeouts.set(code, timer);
}
function persistCompletedGame(room) {
  if (room.mode === "ai") return;
  const game = room.game;
  if (game.status !== "finished" || game.saved) return;
  const participants = room.matchPlayers;
  if (!participants?.black || !participants?.white) return;
  try {
    database.saveGame({
      roomCode: room.code,
      blackPlayer: participants.black,
      whitePlayer: participants.white,
      winner: game.winner,
      startedAt: game.startedAt || Date.now(),
      endedAt: Date.now(),
      moves: game.moves
    });
    game.saved = true;
  } catch (error) {
    console.error("Failed to persist match:", error.message);
  }
}
function expireTurnIfDue(code, room) {
  const game = room.game;
  if (game.status !== "playing" || !game.deadlineAt || Date.now() < game.deadlineAt) return false;
  game.status = "finished";
  game.winner = game.turn === "black" ? "white" : "black";
  game.deadlineAt = null;
  room.proposal = null;
  if (room.mode === "ai") updatePositionAnalysis(game);
  persistCompletedGame(room);
  scheduleTurnTimeout(code, game);
  io.to(code).emit("game:update", game);
  return true;
}
function updatePositionAnalysis(game) {
  let analysis = analyzePosition(game.board);
  if (game.status === "finished" && game.winner && game.winner !== "draw") {
    analysis = game.winner === "black" ? { black: 100, white: 0, score: 100 } : { black: 0, white: 100, score: -100 };
  } else {
    analysis = smoothAnalysis(game.analysis, analysis);
  }
  game.analysis = analysis;
  game.analysisHistory ||= [];
  game.analysisHistory.push({ move: game.moves.length, black: analysis.black, white: analysis.white });
  if (game.analysisHistory.length > 120) game.analysisHistory.splice(0, game.analysisHistory.length - 120);
}
function scheduleAiMove(room) {
  setTimeout(() => {
    const current = rooms.rooms.get(room.code);
    if (current !== room || room.mode !== "ai" || room.game.status !== "playing" || room.game.turn !== room.aiColor) return;
    try {
      const result = playAiMove(room.game, room.aiColor, room.difficulty);
      updatePositionAnalysis(room.game);
      scheduleTurnTimeout(room.code, room.game);
      io.to(room.code).emit("game:update", result.game);
      persistCompletedGame(room);
    } catch (error) { console.error("AI move failed:", error.message); }
  }, 180);
}
const nicknameOk = value => typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 20;
const replyError = (ack, error) => { if (typeof ack === "function") ack({ ok: false, error: error.message || "请求失败" }); };
function rateAllowed(socketId, action, limit, windowMs) {
  const key = socketId + ":" + action;
  const now = Date.now();
  let state = rateLimits.get(key);
  if (!state || now - state.startedAt >= windowMs) {
    state = { startedAt: now, count: 0 };
    rateLimits.set(key, state);
  }
  state.count++;
  return state.count <= limit;
}

io.on("connection", socket => {
  socket.on("room:create", (payload = {}, ack) => {
    try {
      if (!rateAllowed(socket.id, "room:create", 3, 60_000)) throw new Error("创建房间过于频繁，请稍后再试");
      if (socketsToRooms.has(socket.id)) throw new Error("当前连接已经加入房间");
      if (!nicknameOk(payload.nickname)) throw new Error("昵称长度需为 1 至 20 个字符");
      const { room, player } = rooms.create(socket.id, payload.nickname.trim(), { mode: payload.mode, difficulty: payload.difficulty, color: payload.color });
      if (room.mode === "ai") {
        startGame(room.game);
        room.matchPlayers = room.aiColor === "black" ? { black: "五子棋 AI", white: player.nickname } : { black: player.nickname, white: "五子棋 AI" };
        updatePositionAnalysis(room.game);
        scheduleTurnTimeout(room.code, room.game);
      }
      socket.join(room.code); socketsToRooms.set(socket.id, room.code);
      ack?.({ ok: true, player: { id: player.id, color: player.color }, token: player.token, room: rooms.snapshot(room) });
      io.to(room.code).emit("room:update", rooms.snapshot(room));
      if (room.mode === "ai" && room.aiColor === "black") scheduleAiMove(room);
    } catch (e) { replyError(ack, e); }
  });
  socket.on("room:join", (payload = {}, ack) => {
    try {
      if (!rateAllowed(socket.id, "room:join", 10, 60_000)) throw new Error("加入房间尝试过于频繁，请稍后再试");
      if (socketsToRooms.has(socket.id)) throw new Error("当前连接已经加入房间");
      if (!nicknameOk(payload.nickname)) throw new Error("昵称长度需为 1 至 20 个字符");
      const { room, player } = rooms.join(payload.code, socket.id, payload.nickname.trim());
      socket.join(room.code); socketsToRooms.set(socket.id, room.code);
      ack?.({ ok: true, player: { id: player.id, color: player.color }, token: player.token, room: rooms.snapshot(room) });
      io.to(room.code).emit("room:update", rooms.snapshot(room));
    } catch (e) { replyError(ack, e); }
  });
  socket.on("room:reconnect", (payload = {}, ack) => {
    try {
      if (socketsToRooms.has(socket.id)) throw new Error("当前连接已经加入房间");
      if (typeof payload.token !== "string" || payload.token.length !== 64) throw new Error("重连凭证无效");
      const { room, player } = rooms.reconnect(payload.code, payload.token, socket.id);
      socket.join(room.code); socketsToRooms.set(socket.id, room.code);
      ack?.({ ok: true, player: { id: player.id, color: player.color }, token: player.token, room: rooms.snapshot(room) });
      io.to(room.code).emit("room:update", rooms.snapshot(room));
    } catch (e) { replyError(ack, e); }
  });
  socket.on("game:start", (_payload, ack) => {
    try {
      const code = socketsToRooms.get(socket.id); if (!code) throw new Error("请先加入房间");
      const room = rooms.get(code);
      if (room.hostId !== socket.id) throw new Error("只有房主可以开始对局");
      if (![...room.players.values()].some(p => p.color === "black" && p.connected) || ![...room.players.values()].some(p => p.color === "white" && p.connected)) throw new Error("需要两名在线玩家才能开始");
      startGame(room.game);
      room.matchPlayers = {
        black: [...room.players.values()].find(player => player.color === "black")?.nickname,
        white: [...room.players.values()].find(player => player.color === "white")?.nickname
      };
      scheduleTurnTimeout(code, room.game);
      io.to(code).emit("game:update", room.game); ack?.({ ok: true });
    } catch (e) { replyError(ack, e); }
  });
  socket.on("game:move", (payload = {}, ack) => {
    try {
      const code = socketsToRooms.get(socket.id); if (!code) throw new Error("请先加入房间");
      const room = rooms.get(code); const player = room.players.get(socket.id);
      if (expireTurnIfDue(code, room)) throw new Error("当前回合已超时，对局结束");
      if (!player || player.color === "spectator") throw new Error("观战者不能落子");
      if (room.proposal) throw new Error("当前有待处理的协商请求，请先处理后再落子");
      const result = placeStone(room.game, payload.x, payload.y, player.color);
      if (room.mode === "ai") updatePositionAnalysis(room.game);
      scheduleTurnTimeout(code, room.game);
      persistCompletedGame(room);
      io.to(code).emit("game:update", result.game); ack?.({ ok: true, move: result.move });
      if (room.mode === "ai" && room.game.status === "playing" && room.game.turn === room.aiColor) scheduleAiMove(room);
    } catch (e) { replyError(ack, e); }
  });
  socket.on("game:request", (payload = {}, ack) => {
    try {
      const code = socketsToRooms.get(socket.id); if (!code) throw new Error("请先加入房间");
      const room = rooms.get(code);
      if (expireTurnIfDue(code, room)) throw new Error("当前回合已超时，对局结束");
      if (room.mode === "ai" && payload.action === "rematch") {
        if (room.game.status !== "finished") throw new Error("本局尚未结束");
        room.game = createGame(); startGame(room.game); updatePositionAnalysis(room.game); scheduleTurnTimeout(code, room.game);
        io.to(code).emit("game:update", room.game);
        if (room.aiColor === "black") scheduleAiMove(room);
        ack?.({ ok: true }); return;
      }
      if (room.mode === "ai" && ["undo","draw"].includes(payload.action)) throw new Error("人机对局暂不支持悔棋或和棋协商");
      const proposal = requestAction(room, socket.id, payload.action);
      io.to(code).emit("game:proposal", proposal);
      ack?.({ ok: true });
    } catch (e) { replyError(ack, e); }
  });
  socket.on("game:respond", (payload = {}, ack) => {
    try {
      const code = socketsToRooms.get(socket.id); if (!code) throw new Error("请先加入房间");
      const room = rooms.get(code);
      if (expireTurnIfDue(code, room)) throw new Error("当前回合已超时，对局结束");
      const result = respondAction(room, socket.id, payload.accepted === true);
      scheduleTurnTimeout(code, room.game);
      persistCompletedGame(room);
      io.to(code).emit("game:proposal-result", result);
      io.to(code).emit("game:update", room.game);
      ack?.({ ok: true, result });
    } catch (e) { replyError(ack, e); }
  });
  socket.on("game:resign", (_payload, ack) => {
    try {
      const code = socketsToRooms.get(socket.id); if (!code) throw new Error("请先加入房间");
      const room = rooms.get(code);
      if (expireTurnIfDue(code, room)) throw new Error("当前回合已超时，对局结束");
      const game = resignGame(room, socket.id);
      if (room.mode === "ai") updatePositionAnalysis(game);
      scheduleTurnTimeout(code, game);
      persistCompletedGame(room);
      io.to(code).emit("game:update", game);
      ack?.({ ok: true });
    } catch (e) { replyError(ack, e); }
  });
  socket.on("chat:message", (payload = {}, ack) => {
    const code = socketsToRooms.get(socket.id);
    if (!code || !rooms.rooms.has(code)) return replyError(ack, new Error("请先加入房间"));
    if (!rateAllowed(socket.id, "chat", 8, 5000)) return replyError(ack, new Error("发送过于频繁，请稍后再试"));
    if (typeof payload.text !== "string" || !payload.text.trim() || payload.text.length > 500) return replyError(ack, new Error("消息不能为空且不能超过 500 字"));
    const player = rooms.get(code).players.get(socket.id);
    io.to(code).emit("chat:message", { sender: player.nickname, text: payload.text.trim(), at: Date.now() });
    ack?.({ ok: true });
  });
  socket.on("chat:voice", (payload = {}, ack) => {
    const code = socketsToRooms.get(socket.id);
    if (!code || !rooms.rooms.has(code)) return replyError(ack, new Error("请先加入房间"));
    if (!rateAllowed(socket.id, "voice", 2, 10000)) return replyError(ack, new Error("语音发送过于频繁，请稍后再试"));
    const mime = typeof payload.mime === "string" ? payload.mime.split(";")[0].trim().toLowerCase() : "";
    if (!payload.audio || !["audio/webm", "audio/ogg", "audio/mp4"].includes(mime)) return replyError(ack, new Error("不支持的语音格式"));
    if (payload.mime.length > 100) return replyError(ack, new Error("语音格式参数无效"));
    let data;
    try { data = Buffer.isBuffer(payload.audio) ? payload.audio : Buffer.from(payload.audio); }
    catch { return replyError(ack, new Error("语音数据格式无效")); }
    if (data.length < 1 || data.length > 2 * 1024 * 1024) return replyError(ack, new Error("语音大小需小于 2 MB"));
    const player = rooms.get(code).players.get(socket.id);
    io.to(code).except(socket.id).emit("chat:voice", { sender: player.nickname, mime: payload.mime.trim(), audio: data, at: Date.now() });
    ack?.({ ok: true });
  });
  socket.on("room:leave", (_payload, ack) => {
    try {
      const code = socketsToRooms.get(socket.id);
      if (!code) throw new Error("当前未加入房间");
      const room = rooms.get(code);
      const player = room.players.get(socket.id);
      if (player && player.color !== "spectator" && room.game.status === "playing") {
        const game = resignGame(room, socket.id);
        scheduleTurnTimeout(code, game);
        persistCompletedGame(room);
        io.to(code).emit("game:update", game);
      }
      rooms.remove(socket.id);
      socket.leave(code);
      socketsToRooms.delete(socket.id);
      for (const key of rateLimits.keys()) if (key.startsWith(socket.id + ":")) rateLimits.delete(key);
      if (!rooms.rooms.has(code)) {
        const timer = turnTimeouts.get(code);
        if (timer) clearTimeout(timer);
        turnTimeouts.delete(code);
      } else {
        io.to(code).emit("room:update", rooms.snapshot(room));
      }
      ack?.({ ok: true });
    } catch (e) { replyError(ack, e); }
  });
  socket.on("disconnect", () => {
    const room = rooms.disconnect(socket.id);
    socketsToRooms.delete(socket.id);
    for (const key of rateLimits.keys()) if (key.startsWith(socket.id + ":")) rateLimits.delete(key);
    if (room) io.to(room.code).emit("room:update", rooms.snapshot(room));
  });
});

const port = Number(process.env.PORT || 38473);
const host = process.env.HOST || "0.0.0.0";
httpServer.listen(port, host, () => console.log(`gomoku-lan listening on ${host}:${port}`));

let shutdownStarted = false;
function shutdown() {
  if (shutdownStarted) return;
  shutdownStarted = true;
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref?.();
  io.close(() => {
    clearTimeout(forceExit);
    database.close();
    process.exit(0);
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
