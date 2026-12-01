import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { RoomStore } from "./rooms.js";
import { placeStone, startGame } from "./game.js";

const app = express();
app.disable("x-powered-by");
app.use(express.static(new URL("../public", import.meta.url).pathname));
app.get("/health", (_req, res) => res.json({ status: "ok" }));
const httpServer = createServer(app);
const io = new Server(httpServer, { maxHttpBufferSize: 2 * 1024 * 1024, cors: { origin: false } });
const rooms = new RoomStore({ maxRooms: Number(process.env.MAX_ROOMS || 50), maxMembers: Number(process.env.MAX_ROOM_MEMBERS || 12) });
const socketsToRooms = new Map();
const nicknameOk = value => typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 20;
const replyError = (ack, error) => { if (typeof ack === "function") ack({ ok: false, error: error.message || "请求失败" }); };

io.on("connection", socket => {
  socket.on("room:create", (payload = {}, ack) => {
    try {
      if (!nicknameOk(payload.nickname)) throw new Error("昵称长度需为 1 至 20 个字符");
      const room = rooms.create(socket.id, payload.nickname.trim());
      socket.join(room.code); socketsToRooms.set(socket.id, room.code);
      ack?.({ ok: true, room: rooms.snapshot(room) });
      io.to(room.code).emit("room:update", rooms.snapshot(room));
    } catch (e) { replyError(ack, e); }
  });
  socket.on("room:join", (payload = {}, ack) => {
    try {
      if (!nicknameOk(payload.nickname)) throw new Error("昵称长度需为 1 至 20 个字符");
      const { room, player } = rooms.join(payload.code, socket.id, payload.nickname.trim());
      socket.join(room.code); socketsToRooms.set(socket.id, room.code);
      ack?.({ ok: true, player, room: rooms.snapshot(room) });
      io.to(room.code).emit("room:update", rooms.snapshot(room));
    } catch (e) { replyError(ack, e); }
  });
  socket.on("game:start", (_payload, ack) => {
    try {
      const code = socketsToRooms.get(socket.id); if (!code) throw new Error("请先加入房间");
      const room = rooms.get(code);
      if (room.hostId !== socket.id) throw new Error("只有房主可以开始对局");
      if (![...room.players.values()].some(p => p.color === "white")) throw new Error("需要两名玩家才能开始");
      startGame(room.game);
      io.to(code).emit("game:update", room.game); ack?.({ ok: true });
    } catch (e) { replyError(ack, e); }
  });
  socket.on("game:move", (payload = {}, ack) => {
    try {
      const code = socketsToRooms.get(socket.id); if (!code) throw new Error("请先加入房间");
      const room = rooms.get(code); const player = room.players.get(socket.id);
      if (!player || player.color === "spectator") throw new Error("观战者不能落子");
      const result = placeStone(room.game, payload.x, payload.y, player.color);
      io.to(code).emit("game:update", result.game); ack?.({ ok: true, move: result.move });
    } catch (e) { replyError(ack, e); }
  });
  socket.on("chat:message", (payload = {}, ack) => {
    const code = socketsToRooms.get(socket.id);
    if (!code || !rooms.rooms.has(code)) return replyError(ack, new Error("请先加入房间"));
    if (typeof payload.text !== "string" || !payload.text.trim() || payload.text.length > 500) return replyError(ack, new Error("消息不能为空且不能超过 500 字"));
    const player = rooms.get(code).players.get(socket.id);
    io.to(code).emit("chat:message", { sender: player.nickname, text: payload.text.trim(), at: Date.now() });
    ack?.({ ok: true });
  });
  socket.on("chat:voice", (payload = {}, ack) => {
    const code = socketsToRooms.get(socket.id);
    if (!code || !rooms.rooms.has(code)) return replyError(ack, new Error("请先加入房间"));
    if (!payload.audio || !["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"].includes(payload.mime)) return replyError(ack, new Error("不支持的语音格式"));
    const data = Buffer.isBuffer(payload.audio) ? payload.audio : Buffer.from(payload.audio);
    if (data.length < 1 || data.length > 2 * 1024 * 1024) return replyError(ack, new Error("语音大小需小于 2 MB"));
    const player = rooms.get(code).players.get(socket.id);
    io.to(code).except(socket.id).emit("chat:voice", { sender: player.nickname, mime: payload.mime, audio: data, at: Date.now() });
    ack?.({ ok: true });
  });
  socket.on("disconnect", () => {
    const code = socketsToRooms.get(socket.id);
    socketsToRooms.delete(socket.id);
    const room = rooms.remove(socket.id);
    if (room) io.to(room.code).emit("room:update", rooms.snapshot(room));
    if (code) socket.leave(code);
  });
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
httpServer.listen(port, host, () => console.log(`gomoku-lan listening on ${host}:${port}`));
