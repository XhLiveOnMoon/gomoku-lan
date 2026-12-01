import test from "node:test";
import assert from "node:assert/strict";
import { RoomStore } from "../server/rooms.js";

test("room creates host, assigns black/white and spectators", () => {
  const store=new RoomStore({maxRooms:2,maxMembers:3});
  const room=store.create("a","Alice");
  assert.equal(room.players.get("a").color,"black");
  const second=store.join(room.code,"b","Bob");
  assert.equal(second.player.color,"white");
  assert.equal(store.join(room.code,"c","Carol").player.color,"spectator");
  assert.throws(()=>store.join(room.code,"d","Dave"),/人数已满/);
});
test("duplicate nickname is rejected and host is transferred", () => {
  const store=new RoomStore();
  const room=store.create("a","Alice");
  store.join(room.code,"b","Bob");
  assert.throws(()=>store.join(room.code,"c","alice"),/昵称已/);
  store.remove("a");
  assert.equal(room.hostId,"b");
  store.remove("b");
  assert.equal(store.rooms.size,0);
});
