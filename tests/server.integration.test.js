import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { io as createClient } from "socket.io-client";
import { createServer as createNetServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
    socket.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
  });
}
async function waitForServer(url, child) {
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error("游戏服务进程提前退出");
    try { const response = await fetch(url); if (response.ok) return; } catch {}
    await delay(100);
  }
  throw new Error("游戏服务启动超时");
}
async function getFreePort() {
  const server = createNetServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}
function connect(url, options = {}) {
  return new Promise((resolve, reject) => {
    const socket = createClient(url, { reconnection: false, timeout: 3000, ...options });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", error => { socket.close(); reject(error); });
  });
}

test("Socket.IO room, authoritative moves and reconnect integration", async () => {
  const port = await getFreePort();
  const url = `http://127.0.0.1:${port}`;
  const dataDir = mkdtempSync(join(tmpdir(), "gomoku-integration-"));
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: process.cwd(),
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), DB_PATH: join(dataDir, "test.sqlite"), TURN_DURATION_MS: "1200" },
    stdio: "ignore"
  });
  let black, white, spectator, reconnected, solo;
  try {
    await waitForServer(url + "/health", child);
    await assert.rejects(connect(url, { extraHeaders: { Origin: "https://evil.example" } }));
    solo = await connect(url);
    const soloRoom = await emitAck(solo, "room:create", { nickname: "单人语音测试" });
    assert.equal(soloRoom.ok, true);
    let soloReceivedEcho = false;
    solo.on("chat:voice", () => { soloReceivedEcho = true; });
    const soloVoice = await emitAck(solo, "chat:voice", { mime: "audio/mp4;codecs=mp4a.40.2", audio: Buffer.from([1, 2, 3, 4]) });
    assert.equal(soloVoice.ok, true, "codec-qualified iPhone audio/mp4 must be accepted in a one-person room");
    const rejectedVideo = await emitAck(solo, "chat:voice", { mime: "video/mp4", audio: Buffer.from([1, 2, 3, 4]) });
    assert.equal(rejectedVideo.ok, false, "video MIME types must not be accepted as voice messages");
    await delay(50);
    assert.equal(soloReceivedEcho, false, "the sender renders its own message locally; the server does not echo it");
    black = await connect(url);
    white = await connect(url);
    const created = await emitAck(black, "room:create", { nickname: "黑棋测试" });
    assert.equal(created.ok, true);
    const qrResponse = await fetch(`${url}/api/room-qr/${created.room.code}`);
    assert.equal(qrResponse.status, 200, "waiting PvP room exposes a QR code");
    assert.match(qrResponse.headers.get("content-type") || "", /image\/svg\+xml/);
    assert.match(await qrResponse.text(), /<svg/i, "QR endpoint returns an SVG image");
    const joined = await emitAck(white, "room:join", { code: created.room.code, nickname: "白棋测试" });
    assert.equal(joined.ok, true);
    assert.equal(joined.player.color, "white");
    const webmPayload = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
    const webmForwarded = new Promise(resolve => white.once("chat:voice", resolve));
    assert.equal((await emitAck(black, "chat:voice", { mime: "audio/webm;codecs=opus", audio: webmPayload })).ok, true);
    const webmMessage = await webmForwarded;
    assert.equal(webmMessage.mime, "audio/webm;codecs=opus");
    assert.deepEqual(Buffer.from(webmMessage.audio), webmPayload, "WebM voice bytes must be relayed unchanged");
    const oggPayload = Buffer.from([0x4f, 0x67, 0x67, 0x53]);
    const oggForwarded = new Promise(resolve => white.once("chat:voice", resolve));
    assert.equal((await emitAck(black, "chat:voice", { mime: "audio/ogg;codecs=opus", audio: oggPayload })).ok, true);
    const oggMessage = await oggForwarded;
    assert.equal(oggMessage.mime, "audio/ogg;codecs=opus");
    assert.deepEqual(Buffer.from(oggMessage.audio), oggPayload, "Ogg voice bytes must be relayed unchanged");
    spectator = await connect(url);
    const spectated = await emitAck(spectator, "room:join", { code: created.room.code, nickname: "观战测试" });
    assert.equal(spectated.ok, true);
    assert.equal(spectated.player.color, "spectator");
    const chatReceived = new Promise(resolve => white.once("chat:message", resolve));
    assert.equal((await emitAck(black, "chat:message", { text: "仅实时转发" })).ok, true);
    assert.equal((await chatReceived).text, "仅实时转发");
    assert.equal((await emitAck(white, "game:start")).ok, false, "only the room host may start the match");
    assert.equal((await emitAck(black, "game:start")).ok, true);
    assert.equal((await emitAck(spectator, "game:move", { x: 0, y: 0 })).ok, false, "spectators cannot place stones");
    assert.equal((await emitAck(black, "game:move", { x: 7, y: 7 })).ok, true);
    assert.equal((await emitAck(black, "game:move", { x: 8, y: 7 })).ok, false, "same player cannot move twice");
    assert.equal((await emitAck(white, "game:move", { x: 7, y: 7 })).ok, false, "occupied cell must be rejected");
    assert.equal((await emitAck(black, "game:request", { action: "undo" })).ok, true, "undo request should be accepted");
    assert.equal((await emitAck(white, "game:move", { x: 8, y: 7 })).ok, false, "moves are paused while an undo request is pending");
    assert.equal((await emitAck(white, "game:respond", { accepted: false })).ok, true, "opponent can reject the undo request");
    await delay(50);
    const disconnectedUpdate = new Promise(resolve => white.once("room:update", resolve));
    black.disconnect();
    const roomAfterDisconnect = await Promise.race([disconnectedUpdate, delay(2000).then(() => null)]);
    assert.ok(roomAfterDisconnect?.players.some(player => player.nickname === "黑棋测试" && player.connected === false));
    reconnected = await connect(url);
    const restored = await emitAck(reconnected, "room:reconnect", { code: created.room.code, token: created.token });
    assert.equal(restored.ok, true);
    assert.notEqual(restored.token, created.token, "server must rotate reconnect token");
    assert.equal(restored.room.game.board[7][7], "black");
    assert.equal(restored.player.color, "black");
    assert.equal(restored.room.hostId, reconnected.id, "host role follows the original host after reconnect");
    let replayedChat = false;
    reconnected.on("chat:message", () => { replayedChat = true; });
    await delay(150);
    assert.equal(replayedChat, false, "chat history must not replay after reconnect");
    await delay(1200);
    const timedOut = await (await fetch(url + "/api/history?limit=5")).json();
    assert.equal(timedOut.games.length, 1, "timed-out match should be persisted");
    assert.equal(timedOut.games[0].winner, "black", "the player whose turn did not expire wins");
    assert.equal(timedOut.games[0].blackPlayer, "黑棋测试");
    assert.equal(timedOut.games[0].whitePlayer, "白棋测试");
    assert.equal((await emitAck(white, "game:request", { action: "rematch" })).ok, true);
    assert.equal((await emitAck(reconnected, "game:respond", { accepted: true })).ok, true);
    assert.equal((await emitAck(white, "game:start")).ok, false, "the other player cannot take over while the host is connected again");
    assert.equal((await emitAck(reconnected, "game:start")).ok, true);
    const forfeitUpdate = new Promise(resolve => white.once("game:update", resolve));
    const roomUpdate = new Promise(resolve => white.once("room:update", resolve));
    assert.equal((await emitAck(reconnected, "room:leave")).ok, true);
    const [forfeitGame, afterLeave] = await Promise.all([forfeitUpdate, roomUpdate]);
    assert.equal(forfeitGame.winner, "white", "leaving during a match forfeits");
    assert.equal(afterLeave.hostId, white.id);
    assert.equal(afterLeave.players.some(player => player.nickname === "黑棋测试"), false);
    const allGames = await (await fetch(url + "/api/history?limit=5")).json();
    assert.equal(allGames.games.length, 2, "the forfeited match is also persisted");
    assert.equal(allGames.games[0].winner, "white");
  } finally {
    solo?.disconnect();
    black?.disconnect();
    white?.disconnect();
    spectator?.disconnect();
    reconnected?.disconnect();
    child.kill("SIGTERM");
    await Promise.race([new Promise(resolve => child.once("exit", resolve)), delay(2000)]);
    rmSync(dataDir, { recursive: true, force: true });
  }
});
