import { randomBytes } from "node:crypto";
import { createGame } from "./game.js";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makeCode() {
  const bytes = randomBytes(6);
  return Array.from(bytes, b => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

export class RoomStore {
  constructor({ maxRooms = 50, maxMembers = 12 } = {}) {
    this.rooms = new Map();
    this.maxRooms = maxRooms;
    this.maxMembers = maxMembers;
  }
  create(socketId, nickname) {
    if (this.rooms.size >= this.maxRooms) throw new Error("房间数量已达上限");
    let code;
    do { code = makeCode(); } while (this.rooms.has(code));
    const room = { code, hostId: socketId, players: new Map(), game: createGame(), proposal: null, createdAt: Date.now() };
    room.players.set(socketId, { id: socketId, nickname, color: "black", connected: true });
    this.rooms.set(code, room);
    return room;
  }
  join(code, socketId, nickname) {
    const room = this.get(code);
    if (room.players.size >= this.maxMembers) throw new Error("房间人数已满");
    if ([...room.players.values()].some(p => p.nickname.toLowerCase() === nickname.toLowerCase())) throw new Error("该昵称已在房间内使用");
    const color = ![...room.players.values()].some(p => p.color === "white") ? "white" : "spectator";
    const player = { id: socketId, nickname, color, connected: true };
    room.players.set(socketId, player);
    return { room, player };
  }
  get(code) {
    const room = this.rooms.get(String(code || "").toUpperCase());
    if (!room) throw new Error("房间不存在或已关闭");
    return room;
  }
  remove(socketId) {
    for (const [code, room] of this.rooms) {
      if (!room.players.has(socketId)) continue;
      room.players.delete(socketId);
      room.proposal = null;
      if (room.hostId === socketId) room.hostId = room.players.keys().next().value || null;
      if (room.players.size === 0) this.rooms.delete(code);
      return room;
    }
    return null;
  }
  snapshot(room) {
    return { code: room.code, hostId: room.hostId, players: [...room.players.values()].map(p => ({ id: p.id, nickname: p.nickname, color: p.color, connected: p.connected })), game: room.game };
  }
}
