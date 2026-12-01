import test from "node:test";
import assert from "node:assert/strict";
import { analyzePosition, chooseMove, playAiMove, smoothAnalysis } from "../server/ai.js";
import { createGame, placeStone, startGame } from "../server/game.js";

const empty = () => Array.from({length:15},()=>Array(15).fill(null));

test("AI always returns an empty in-bounds candidate",()=>{
  const board=empty();
  const move=chooseMove(board,"white","normal");
  assert.ok(move.x>=0&&move.x<15&&move.y>=0&&move.y<15);
  assert.equal(board[move.y][move.x],null);
});

test("every difficulty takes an immediate five-in-a-row win",()=>{
  for(const level of ["easy","normal","hard","expert"]){
    const board=empty();
    for(let x=3;x<7;x++)board[7][x]="white";
    const move=chooseMove(board,"white",level);
    assert.ok((move.x===2||move.x===7)&&move.y===7,level);
  }
});

test("every difficulty blocks a single-ended immediate five-in-a-row threat",()=>{
  for(const level of ["easy","normal","hard","expert"]){
    const board=empty();
    for(let x=0;x<4;x++)board[7][x]="black";
    const move=chooseMove(board,"white",level);
    assert.deepEqual(move,{x:4,y:7},level);
  }
});

test("AI blocks an opponent's immediate five-in-a-row threat when both ends are open",()=>{
  const board=empty();
  for(let x=3;x<7;x++)board[7][x]="black";
  const move=chooseMove(board,"white","expert");
  assert.ok((move.x===2||move.x===7)&&move.y===7);
});

test("position evaluation is complementary and bounded",()=>{
  const board=empty();
  board[7][7]="black";
  const result=analyzePosition(board);
  assert.ok(result.black>=0&&result.black<=100);
  assert.equal(Number((result.black+result.white).toFixed(1)),100);
  assert.equal(typeof result.score,"number");
});


test("win-rate calibration keeps a single four-in-a-row threat below 90 percent", () => {
  const board = Array.from({ length: 15 }, () => Array(15).fill(null));
  for (let x = 3; x < 7; x++) board[7][x] = "black";
  const result = analyzePosition(board);
  assert.ok(result.black < 90 && result.black > 50);
  assert.equal(result.black + result.white, 100);
});

test("win-rate smoothing dampens a sudden estimate change", () => {
  const result = smoothAnalysis({ black: 50, white: 50, score: 0 }, { black: 80, white: 20, score: 60 });
  assert.equal(result.black, 60.5);
  assert.equal(result.white, 39.5);
});

test("AI first move is committed with its configured color", () => {
  for (const color of ["black", "white"]) {
    const game = createGame();
    startGame(game);
    if (color === "white") placeStone(game, 7, 7, "black");
    const result = playAiMove(game, color, "normal");
    assert.equal(result.move.color, color);
    assert.equal(game.board[result.move.y][result.move.x], color);
    assert.equal(game.turn, color === "black" ? "white" : "black");
    assert.equal(game.moves.at(-1).color, color);
    assert.equal(game.moves.length, color === "black" ? 1 : 2);
  }
});
