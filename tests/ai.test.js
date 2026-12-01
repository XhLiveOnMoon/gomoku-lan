import test from "node:test";
import assert from "node:assert/strict";
import { analyzePosition, chooseMove } from "../server/ai.js";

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
