export const BOARD_SIZE = 15;
const configuredTurnDuration = Number(process.env.TURN_DURATION_MS);
export const TURN_DURATION_MS = Number.isFinite(configuredTurnDuration) && configuredTurnDuration >= 100
  ? configuredTurnDuration
  : 60_000;

export function createGame() {
  return { board: Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null)), turn: "black", moves: [], winner: null, status: "waiting", deadlineAt: null, startedAt: null, saved: false };
}

export function startGame(game) {
  if (game.status !== "waiting") throw new Error("当前不能开始新对局");
  game.status = "playing";
  game.deadlineAt = Date.now() + TURN_DURATION_MS;
  game.startedAt = Date.now();
  game.saved = false;
  return game;
}

export function placeStone(game, x, y, color = game.turn) {
  if (game.status !== "playing") throw new Error("当前不在对局中");
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= BOARD_SIZE || y >= BOARD_SIZE) throw new Error("落子位置无效");
  if (color !== game.turn) throw new Error("尚未轮到该玩家");
  if (game.board[y][x] !== null) throw new Error("该位置已有棋子");
  game.board[y][x] = color;
  const move = { x, y, color, at: Date.now() };
  game.moves.push(move);
  if (hasFive(game.board, x, y, color)) {
    game.winner = color;
    game.status = "finished";
    game.deadlineAt = null;
  } else if (game.moves.length === BOARD_SIZE * BOARD_SIZE) {
    game.winner = "draw";
    game.status = "finished";
    game.deadlineAt = null;
  } else {
    game.turn = color === "black" ? "white" : "black";
    game.deadlineAt = Date.now() + TURN_DURATION_MS;
  }
  return { move, game };
}

export function hasFive(board, x, y, color) {
  const axes = [[1, 0], [0, 1], [1, 1], [1, -1]];
  return axes.some(([dx, dy]) => {
    let count = 1;
    for (const sign of [-1, 1]) {
      let nx = x + dx * sign, ny = y + dy * sign;
      while (nx >= 0 && ny >= 0 && nx < BOARD_SIZE && ny < BOARD_SIZE && board[ny][nx] === color) {
        count++; nx += dx * sign; ny += dy * sign;
      }
    }
    return count >= 5;
  });
}
