import test from "node:test";
import assert from "node:assert/strict";
import { createGame, startGame, placeStone } from "../server/game.js";
import { requestAction, respondAction, resignGame } from "../server/game-actions.js";

function room() {
  const players = new Map([["b",{id:"b",nickname:"Black",color:"black"}],["w",{id:"w",nickname:"White",color:"white"}]]);
  const game = startGame(createGame());
  return { players, game, proposal: null };
}
test("undo requires opponent approval and restores the turn", () => {
  const r=room(); placeStone(r.game,3,3,"black");
  requestAction(r,"b","undo");
  assert.throws(()=>respondAction(r,"b",true),/自己发起/);
  const result=respondAction(r,"w",true);
  assert.equal(result.accepted,true); assert.equal(r.game.board[3][3],null); assert.equal(r.game.turn,"black");
});
test("undo approval removes exactly the latest move, not multiple moves", () => {
  const r=room();
  placeStone(r.game,3,3,"black");
  placeStone(r.game,4,3,"white");
  requestAction(r,"b","undo");
  const result=respondAction(r,"w",true);
  assert.equal(result.accepted,true);
  assert.equal(r.game.moves.length,1);
  assert.equal(r.game.board[3][3],"black");
  assert.equal(r.game.board[3][4],null);
  assert.equal(r.game.turn,"white");
});

test("draw and rematch require agreement", () => {
  const r=room(); requestAction(r,"b","draw");
  respondAction(r,"w",true);
  assert.equal(r.game.status,"finished"); assert.equal(r.game.winner,"draw");
  requestAction(r,"w","rematch"); respondAction(r,"b",true);
  assert.equal(r.game.status,"waiting"); assert.equal(r.game.moves.length,0);
});
test("resignation awards win to opponent", () => {
  const r=room(); resignGame(r,"b");
  assert.equal(r.game.status,"finished"); assert.equal(r.game.winner,"white");
});

test("negotiation is rejected while the opponent is disconnected", () => {
  const r=room();
  r.players.get("w").connected=false;
  assert.throws(()=>requestAction(r,"b","draw"),/对方当前不在线/);
});
