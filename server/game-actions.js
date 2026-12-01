import { createGame, TURN_DURATION_MS } from "./game.js";

export function requestAction(room, playerId, action) {
  const player = room.players.get(playerId);
  if (!player || player.color === "spectator") throw new Error("只有对弈玩家可以发起操作");
  const opponent = [...room.players.values()].find(candidate => candidate.color !== "spectator" && candidate.id !== playerId);
  if (!opponent || opponent.connected === false) throw new Error("对方当前不在线，无法发起协商");
  if (room.proposal) throw new Error("已有待处理的协商请求");
  if (action === "undo" || action === "draw") {
    if (room.game.status !== "playing") throw new Error("当前没有进行中的对局");
    if (action === "undo" && room.game.moves.length === 0) throw new Error("当前没有可悔的棋");
  } else if (action === "rematch") {
    if (room.game.status !== "finished") throw new Error("本局尚未结束");
  } else {
    throw new Error("不支持的操作");
  }
  room.proposal = { action, from: playerId };
  return { action, from: playerId, nickname: player.nickname };
}

export function respondAction(room, playerId, accepted) {
  const proposal = room.proposal;
  if (!proposal) throw new Error("没有待处理的请求");
  if (proposal.from === playerId) throw new Error("不能确认自己发起的请求");
  const player = room.players.get(playerId);
  if (!player || player.color === "spectator") throw new Error("只有对弈玩家可以确认");
  room.proposal = null;
  if (!accepted) return { accepted: false, action: proposal.action };
  if (proposal.action === "undo") {
    const move = room.game.moves.pop();
    room.game.board[move.y][move.x] = null;
    room.game.turn = move.color;
    room.game.winner = null;
    room.game.status = "playing";
    room.game.deadlineAt = Date.now() + TURN_DURATION_MS;
  } else if (proposal.action === "draw") {
    room.game.winner = "draw";
    room.game.status = "finished";
    room.game.deadlineAt = null;
  } else if (proposal.action === "rematch") {
    room.game = createGame();
  }
  return { accepted: true, action: proposal.action };
}

export function resignGame(room, playerId) {
  const player = room.players.get(playerId);
  if (!player || player.color === "spectator") throw new Error("只有对弈玩家可以认输");
  if (room.game.status !== "playing") throw new Error("当前没有进行中的对局");
  room.game.status = "finished";
  room.game.deadlineAt = null;
  room.game.winner = player.color === "black" ? "white" : "black";
  room.proposal = null;
  return room.game;
}
