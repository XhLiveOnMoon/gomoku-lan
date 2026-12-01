import { randomBytes } from "node:crypto";
import { createGame } from "./game.js";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makeCode() {
  const bytes = randomBytes(6);
  return Array.from(bytes, b => CODE_CHARS[b % CODE_CHARS.length]).join("");
}
function makeToken() { return randomBytes(32).toString("hex"); }

export class RoomStore {
  constructor({ maxRooms = 50, maxMembers = 12, reconnectGraceMs = 60_000, idleTimeoutMs = 30 * 60_000, onIdle = null, onPlayerExpired = null } = {}) {
    this.rooms = new Map();
    this.maxRooms = maxRooms;
    this.maxMembers = maxMembers;
    this.reconnectGraceMs = reconnectGraceMs;
    this.reconnectTimers = new Map();
    this.idleTimeoutMs = Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0 ? idleTimeoutMs : 30 * 60_000;
    this.onIdle = onIdle;
    this.onPlayerExpired = onPlayerExpired;
    this.idleTimers = new Map();
  }
  create(socketId, nickname, options = {}) {
    if (this.rooms.size >= this.maxRooms) throw new Error("房间数量已达上限");
    let code;
    do { code = makeCode(); } while (this.rooms.has(code));
    const mode = options.mode === "ai" ? "ai" : "pvp";
    const difficulty = ["easy","normal","hard","expert"].includes(options.difficulty) ? options.difficulty : "normal";
    const playerColor = mode === "ai" && options.color === "white" ? "white" : "black";
    const aiColor = mode === "ai" ? (playerColor === "black" ? "white" : "black") : null;
    const room = { code, hostId: socketId, mode, difficulty, aiColor, players: new Map(), game: createGame(), proposal: null, createdAt: Date.now() };
    const player = { id: socketId, token: makeToken(), nickname, color: playerColor, connected: true };
    room.players.set(socketId, player);
    if (mode === "ai") room.players.set("ai:" + code, { id: "ai:" + code, token: "", nickname: "五子棋 AI", color: aiColor, connected: true, isAI: true });
    this.rooms.set(code, room);
    this.touch(room);
    return { room, player };
  }
  join(code, socketId, nickname) {
    const room = this.get(code);
    if (room.players.size >= this.maxMembers) throw new Error("房间人数已满");
    if ([...room.players.values()].some(p => p.nickname.toLowerCase() === nickname.toLowerCase())) throw new Error("该昵称已在房间内使用");
    const occupiedColors = new Set([...room.players.values()].map(player => player.color));
    const color = !occupiedColors.has("black") ? "black" : !occupiedColors.has("white") ? "white" : "spectator";
    const player = { id: socketId, token: makeToken(), nickname, color, connected: true };
    room.players.set(socketId, player);
    return { room, player };
  }
  reconnect(code, token, socketId) {
    const room = this.get(code);
    const now = Date.now();
    const entry = [...room.players.entries()].find(([, player]) => player.token === token || (player.previousToken === token && player.previousTokenExpiresAt >= now));
    if (!entry) throw new Error("重连凭证无效或已过期");
    const [oldId, player] = entry;
    if (player.connected) throw new Error("该玩家当前仍在线");
    const activeToken = player.token;
    const timer = this.reconnectTimers.get(activeToken) || this.reconnectTimers.get(token);
    if (timer) clearTimeout(timer);
    this.reconnectTimers.delete(activeToken);
    this.reconnectTimers.delete(token);
    room.players.delete(oldId);
    player.id = socketId;
    player.previousToken = token;
    player.previousTokenExpiresAt = now + 10_000;
    player.token = makeToken();
    player.connected = true;
    room.players.set(socketId, player);
    if (room.hostId === oldId || !room.hostId) room.hostId = socketId;
    return { room, player };
  }
  get(code) {
    const room = this.rooms.get(String(code || "").toUpperCase());
    if (!room) throw new Error("房间不存在或已关闭");
    this.touch(room);
    return room;
  }
  touch(room) {
    room.lastActivityAt = Date.now();
    const previous = this.idleTimers.get(room.code);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      const current = this.rooms.get(room.code);
      if (!current) return;
      if (Date.now() - current.lastActivityAt < this.idleTimeoutMs) {
        this.touch(current);
        return;
      }
      try { this.onIdle?.(current); } finally {
        for (const player of current.players.values()) {
          const reconnectTimer = this.reconnectTimers.get(player.token);
          if (reconnectTimer) clearTimeout(reconnectTimer);
          this.reconnectTimers.delete(player.token);
        }
        this.rooms.delete(room.code);
        this.idleTimers.delete(room.code);
      }
    }, this.idleTimeoutMs);
    timer.unref?.();
    this.idleTimers.set(room.code, timer);
  }
  disconnect(socketId) {
    for (const [code, room] of this.rooms) {
      const player = room.players.get(socketId);
      if (!player) continue;
      player.connected = false;
      this.touch(room);
      room.proposal = null;
      const token = player.token;
      const timer = setTimeout(() => {
        const current = this.rooms.get(code);
        if (!current) return;
        const stillThere = [...current.players.entries()].find(([, p]) => p.token === token);
        if (!stillThere || stillThere[1].connected) return;
        current.players.delete(stillThere[0]);
        if (current.hostId === stillThere[0]) current.hostId = [...current.players.values()].find(p => p.connected && !p.isAI)?.id || null;
        if (current.mode === "ai") {
          const idleTimer=this.idleTimers.get(code); if(idleTimer)clearTimeout(idleTimer);
          this.idleTimers.delete(code); this.rooms.delete(code); this.reconnectTimers.delete(token); return;
        }
        if (current.players.size === 0) {
          const idleTimer = this.idleTimers.get(code);
          if (idleTimer) clearTimeout(idleTimer);
          this.idleTimers.delete(code);
          this.rooms.delete(code);
        } else { this.touch(current); this.onPlayerExpired?.(current); }
        this.reconnectTimers.delete(token);
      }, this.reconnectGraceMs);
      timer.unref?.();
      this.reconnectTimers.set(token, timer);
      return room;
    }
    return null;
  }
  remove(socketId) {
    for (const [code, room] of this.rooms) {
      const player = room.players.get(socketId);
      if (!player) continue;
      if (player.token && this.reconnectTimers.has(player.token)) {
        clearTimeout(this.reconnectTimers.get(player.token));
        this.reconnectTimers.delete(player.token);
      }
      room.players.delete(socketId);
      room.proposal = null;
      if (room.mode === "ai") { const idleTimer=this.idleTimers.get(code); if(idleTimer)clearTimeout(idleTimer); this.idleTimers.delete(code); this.rooms.delete(code); return room; }
      if (room.hostId === socketId) room.hostId = [...room.players.values()].find(p => p.connected)?.id || null;
      if (room.players.size === 0) { const idleTimer=this.idleTimers.get(code); if(idleTimer)clearTimeout(idleTimer); this.idleTimers.delete(code); this.rooms.delete(code); } else this.touch(room);
      return room;
    }
    return null;
  }
  snapshot(room) {
    return { code: room.code, hostId: room.hostId, mode: room.mode || "pvp", difficulty: room.difficulty || "normal", aiColor: room.aiColor || null, players: [...room.players.values()].map(p => ({ id: p.id, nickname: p.nickname, color: p.color, connected: p.connected })), game: room.game, proposal: room.proposal ? { ...room.proposal, nickname: room.players.get(room.proposal.from)?.nickname || "玩家" } : null };
  }
}
