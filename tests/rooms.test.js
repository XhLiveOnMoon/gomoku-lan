import test from "node:test";
import assert from "node:assert/strict";
import { RoomStore } from "../server/rooms.js";

test("room creates host, assigns black/white and spectators", () => {
  const store = new RoomStore({ maxRooms: 2, maxMembers: 3 });
  const { room } = store.create("a", "Alice");
  assert.equal(room.players.get("a").color, "black");
  const second = store.join(room.code, "b", "Bob");
  assert.equal(second.player.color, "white");
  assert.equal(store.join(room.code, "c", "Carol").player.color, "spectator");
  assert.throws(() => store.join(room.code, "d", "Dave"), /人数已满/);
});

test("duplicate nickname is rejected and host is transferred", () => {
  const store = new RoomStore();
  const { room } = store.create("a", "Alice");
  store.join(room.code, "b", "Bob");
  assert.throws(() => store.join(room.code, "c", "alice"), /昵称已/);
  store.remove("a");
  assert.equal(room.hostId, "b");
  store.remove("b");
  assert.equal(store.rooms.size, 0);
});

test("reconnect preserves seat and game state within grace period", () => {
  const store = new RoomStore({ reconnectGraceMs: 60_000 });
  const { room, player } = store.create("a", "Alice");
  store.join(room.code, "b", "Bob");
  room.game.status = "playing";
  room.game.board[7][7] = "black";
  const originalToken = player.token;
  store.disconnect("a");
  assert.equal(room.players.get("a").connected, false);
  assert.equal(room.hostId, "a", "temporary disconnect must not transfer host ownership during reconnect grace");
  const restored = store.reconnect(room.code, originalToken, "a2");
  assert.equal(restored.player.color, "black");
  assert.notEqual(restored.player.token, originalToken, "reconnect credential rotates after use");
  assert.equal(restored.player.connected, true);
  assert.equal(restored.room.game.board[7][7], "black");
  assert.equal(restored.room.hostId, "a2", "reconnecting host regains the host role");
  store.disconnect("a2");
  const retryAfterLostAck = store.reconnect(room.code, originalToken, "a3");
  assert.equal(retryAfterLostAck.player.connected, true, "the previous token briefly remains valid if the new token acknowledgement was lost");
});

test("expired disconnected player is removed after grace period", async () => {
  const store = new RoomStore({ reconnectGraceMs: 10 });
  const { room } = store.create("a", "Alice");
  store.disconnect("a");
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(store.rooms.has(room.code), false);
});

test("idle room expires and notifies the configured callback", async () => {
  let expiredCode = null;
  const store = new RoomStore({ idleTimeoutMs: 15, onIdle: room => { expiredCode = room.code; } });
  const { room } = store.create("idle-player", "Idle");
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(store.rooms.has(room.code), false);
  assert.equal(expiredCode, room.code);
});

test("a new joiner fills the vacant black seat after the black player leaves", () => {
  const store = new RoomStore();
  const { room } = store.create("black", "Black");
  store.join(room.code, "white", "White");
  store.remove("black");
  const replacement = store.join(room.code, "new-black", "New Black");
  assert.equal(replacement.player.color, "black");
  assert.equal(room.players.get("white").color, "white");
});


test("AI room assigns the selected human color and opposite AI color", () => {
  const store = new RoomStore();
  const { room, player } = store.create("human-white", "Alice", { mode: "ai", color: "white", difficulty: "hard" });
  assert.equal(player.color, "white");
  assert.equal(room.aiColor, "black");
  assert.equal(room.difficulty, "hard");
  assert.equal([...room.players.values()].find(p => p.isAI).color, "black");
  assert.equal(store.snapshot(room).aiColor, "black");
});

test("host transfers only after reconnect grace expires", async () => {
  const store = new RoomStore({ reconnectGraceMs: 10 });
  const { room } = store.create("host", "Host");
  store.join(room.code, "guest", "Guest");
  store.disconnect("host");
  assert.equal(room.hostId, "host");
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(room.hostId, "guest");
});
