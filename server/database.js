import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export class GameDatabase {
  constructor(path = process.env.DB_PATH || "data/gomoku.sqlite") {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_code TEXT NOT NULL,
        black_player TEXT NOT NULL,
        white_player TEXT NOT NULL,
        winner TEXT NOT NULL CHECK (winner IN ('black', 'white', 'draw')),
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        moves_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_games_ended_at ON games(ended_at DESC);
    `);
    this.insertGame = this.db.prepare(`
      INSERT INTO games (room_code, black_player, white_player, winner, started_at, ended_at, moves_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
  }
  saveGame(game) {
    if (!["black", "white", "draw"].includes(game.winner)) throw new Error("无效的对局结果");
    const result = this.insertGame.run(
      game.roomCode, game.blackPlayer, game.whitePlayer, game.winner,
      game.startedAt, game.endedAt, JSON.stringify(game.moves)
    );
    return Number(result.lastInsertRowid);
  }
  listGames(limit = 30) {
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 30)));
    return this.db.prepare(`
      SELECT id, room_code AS roomCode, black_player AS blackPlayer,
        white_player AS whitePlayer, winner, started_at AS startedAt,
        ended_at AS endedAt, moves_json AS movesJson
      FROM games ORDER BY ended_at DESC LIMIT ?
    `).all(safeLimit).map(row => ({ ...row, moves: JSON.parse(row.movesJson) }));
  }
  getStats() {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS games,
        SUM(CASE WHEN winner = 'black' THEN 1 ELSE 0 END) AS blackWins,
        SUM(CASE WHEN winner = 'white' THEN 1 ELSE 0 END) AS whiteWins,
        SUM(CASE WHEN winner = 'draw' THEN 1 ELSE 0 END) AS draws
      FROM games
    `).get();
    return { games: row.games, blackWins: row.blackWins || 0, whiteWins: row.whiteWins || 0, draws: row.draws || 0 };
  }
  close() { this.db.close(); }
}
