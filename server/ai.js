import { placeStone } from "./game.js";
const SIZE = 15;
const DIRECTIONS = [[1,0],[0,1],[1,1],[1,-1]];
const WEIGHTS = { five: 1_000_000_000, openFour: 12_000_000, four: 1_500_000, openThree: 180_000, three: 22_000, openTwo: 3_000, two: 400, one: 30 };
function inside(x,y){return x>=0&&y>=0&&x<SIZE&&y<SIZE;}
function candidates(board){
  const found=[];
  for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
    if(board[y][x]!==null)continue;
    let near=false;
    for(let dy=-2;dy<=2&&!near;dy++)for(let dx=-2;dx<=2;dx++)if((dx||dy)&&inside(x+dx,y+dy)&&board[y+dy][x+dx]){near=true;break;}
    if(near)found.push({x,y});
  }
  return found.length?found:[{x:7,y:7}];
}
function lineScore(board,x,y,color,dx,dy){
  let count=1,open=0;
  for(const sign of [-1,1]){let nx=x+dx*sign,ny=y+dy*sign;while(inside(nx,ny)&&board[ny][nx]===color){count++;nx+=dx*sign;ny+=dy*sign;}if(inside(nx,ny)&&board[ny][nx]===null)open++;}
  if(count>=5)return WEIGHTS.five;
  if(count===4)return open===2?WEIGHTS.openFour:open===1?WEIGHTS.four:0;
  if(count===3)return open===2?WEIGHTS.openThree:open===1?WEIGHTS.three:0;
  if(count===2)return open===2?WEIGHTS.openTwo:open===1?WEIGHTS.two:0;
  return open?WEIGHTS.one:0;
}
function pointScore(board,x,y,color){board[y][x]=color;let score=0;for(const [dx,dy] of DIRECTIONS)score+=lineScore(board,x,y,color,dx,dy);board[y][x]=null;return score;}
function bestThreat(board,color){let best=0;for(const {x,y} of candidates(board))best=Math.max(best,pointScore(board,x,y,color));return best;}
function winningMoves(board,color){
  const wins=[];
  for(const move of candidates(board))if(pointScore(board,move.x,move.y,color)>=WEIGHTS.five)wins.push(move);
  return wins;
}
export function analyzePosition(board){
  const black=bestThreat(board,"black"),white=bestThreat(board,"white");
  // Keep heuristic estimates deliberately conservative: a four-in-a-row is a threat,
  // not a near-certain win until the opponent's reply is considered.
  const advantage=Math.max(-1.35,Math.min(1.35,(black-white)/14_000_000));
  const blackWin=100/(1+Math.exp(-advantage));
  return {black:Number(blackWin.toFixed(1)),white:Number((100-blackWin).toFixed(1)),score:Math.round(blackWin-(100-blackWin))};
}
export function smoothAnalysis(previous,next,alpha=0.35){
  if(!previous)return next;
  const black=Number((previous.black+(next.black-previous.black)*alpha).toFixed(1));
  const white=Number((100-black).toFixed(1));
  return {black,white,score:Math.round(black-white)};
}
export function chooseMove(board,color="white",difficulty="normal"){
  const opponent=color==="black"?"white":"black";
  const ownWins=winningMoves(board,color);
  if(ownWins.length)return ownWins[Math.floor(Math.random()*ownWins.length)];

  // Tactical safety is mandatory at every level: never ignore an immediate five-in-a-row threat.
  const enemyWins=winningMoves(board,opponent);
  if(enemyWins.length===1)return enemyWins[0];

  const levels={easy:3,normal:5,hard:8,expert:12};
  const lookahead=levels[difficulty]||5;
  const ranked=[];
  for(const {x,y} of candidates(board)){
    board[y][x]=color;
    const replies=winningMoves(board,opponent).length;
    const attack=bestThreat(board,color);
    const defense=bestThreat(board,opponent);
    board[y][x]=null;
    const centerBonus=(14-Math.abs(7-x)-Math.abs(7-y))*2;
    const score=attack-defense*1.08-replies*WEIGHTS.five+centerBonus;
    ranked.push({x,y,score});
  }
  ranked.sort((a,b)=>b.score-a.score);
  const shortlist=ranked.slice(0,lookahead);
  // A shallow reply check makes stronger levels less likely to walk into an obvious fork.
  if(difficulty==="hard"||difficulty==="expert"){
    for(const move of shortlist){
      board[move.y][move.x]=color;
      const opponentWins=winningMoves(board,opponent).length;
      const opponentThreat=bestThreat(board,opponent);
      board[move.y][move.x]=null;
      move.score-=opponentWins*WEIGHTS.five*2+opponentThreat*0.35;
    }
    shortlist.sort((a,b)=>b.score-a.score);
  }
  const best=shortlist[0]?.score??-Infinity;
  const choices=difficulty==="easy"?shortlist.filter(m=>m.score>=best-Math.max(100,best*0.12)):shortlist.slice(0,difficulty==="normal"?2:1);
  const selected=choices[Math.floor(Math.random()*choices.length)]||ranked[0]||{x:7,y:7};
  return {x:selected.x,y:selected.y};
}

export function playAiMove(game, color, difficulty) {
  const move = chooseMove(game.board, color, difficulty);
  return placeStone(game, move.x, move.y, color);
}
