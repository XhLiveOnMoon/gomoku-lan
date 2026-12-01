import test from "node:test";
import assert from "node:assert/strict";
import { createGame, startGame, placeStone, hasFive } from "../server/game.js";

test("new game starts empty and waiting", () => {
  const game=createGame();
  assert.equal(game.board.length,15); assert.equal(game.status,"waiting");
  assert.equal(game.deadlineAt,null);
  assert.ok(game.board.every(row=>row.every(cell=>cell===null)));
});
test("turn order, occupied cell and invalid coordinates are enforced", () => {
  const game=startGame(createGame());
  assert.ok(game.deadlineAt>Date.now());
  placeStone(game,0,0,"black");
  assert.equal(game.turn,"white");
  assert.ok(game.deadlineAt>Date.now());
  assert.throws(()=>placeStone(game,0,0,"white"),/已有棋子/);
  assert.throws(()=>placeStone(game,1,0,"black"),/尚未轮到/);
  assert.throws(()=>placeStone(game,15,0,"white"),/位置无效/);
});
test("five in a row ends game", () => {
  const game=startGame(createGame());
  for(let x=0;x<4;x++){placeStone(game,x,0,"black");placeStone(game,x,1,"white");}
  placeStone(game,4,0,"black");
  assert.equal(game.status,"finished"); assert.equal(game.winner,"black");
  assert.throws(()=>placeStone(game,5,0,"white"),/不在对局/);
});
test("diagonal win is detected", () => {
  const board=Array.from({length:15},()=>Array(15).fill(null));
  for(let i=0;i<5;i++) board[i][i]="white";
  assert.equal(hasFive(board,4,4,"white"),true);
});
