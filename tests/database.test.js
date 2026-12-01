import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameDatabase } from "../server/database.js";

test("SQLite stores completed match records and aggregate statistics", () => {
  const dir = mkdtempSync(join(tmpdir(), "gomoku-db-"));
  const database = new GameDatabase(join(dir, "matches.sqlite"));
  try {
    const id = database.saveGame({
      roomCode: "ABCD23", blackPlayer: "Alice", whitePlayer: "Bob",
      winner: "black", startedAt: 100, endedAt: 200,
      moves: [{ x: 7, y: 7, color: "black" }]
    });
    assert.equal(id, 1);
    const history = database.listGames(10);
    assert.equal(history.length, 1);
    assert.equal(history[0].blackPlayer, "Alice");
    assert.deepEqual(history[0].moves, [{ x: 7, y: 7, color: "black" }]);
    assert.deepEqual(database.getStats(), { games: 1, blackWins: 1, whiteWins: 0, draws: 0 });
    assert.throws(() => database.saveGame({ winner: "invalid" }), /无效的对局结果/);
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
