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
export function analyzePosition(board){
  const black=bestThreat(board,"black"),white=bestThreat(board,"white");
  if(black>=WEIGHTS.five)return {black:99.9,white:0.1,score:100};
  if(white>=WEIGHTS.five)return {black:0.1,white:99.9,score:-100};
  const advantage=Math.max(-8,Math.min(8,(black-white)/1_800_000));
  const blackWin=100/(1+Math.exp(-advantage));
  return {black:Number(blackWin.toFixed(1)),white:Number((100-blackWin).toFixed(1)),score:Math.round(blackWin-blackWin+blackWin-(100-blackWin))};
}
export function chooseMove(board,color="white",difficulty="normal"){
  const levels={easy:5,normal:3,hard:2,expert:1},limit=levels[difficulty]||3,options=[];
  for(const {x,y} of candidates(board)){const attack=pointScore(board,x,y,color),opponent=color==="black"?"white":"black",defense=pointScore(board,x,y,opponent);options.push({x,y,score:attack+defense*0.94+Math.random()*Math.max(1,attack*0.025)});}
  options.sort((a,b)=>b.score-a.score);const pool=options.slice(0,Math.min(limit,options.length));const selected=pool[Math.floor(Math.random()*pool.length)]||{x:7,y:7};return {x:selected.x,y:selected.y};
}
