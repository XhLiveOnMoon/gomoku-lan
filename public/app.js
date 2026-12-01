const socket = io();
const $ = id => document.getElementById(id);
let room = null, me = null, wasDisconnected = false;
socket.on("connect", async () => {
  $("connection").textContent = "已连接";
  const code = localStorage.getItem("gomokuRoomCode");
  const token = localStorage.getItem("gomokuReconnectToken");
  if (code && token) {
    if (wasDisconnected) $("messages").replaceChildren();
    const result = await request("room:reconnect", { code, token });
    if (result?.ok) {
      showRoom(result.room, result.player.id);
      $("proposal").textContent = wasDisconnected ? "已重新连接，棋局已恢复；历史聊天消息不予保留。" : "";
    } else {
      localStorage.removeItem("gomokuRoomCode");
      localStorage.removeItem("gomokuReconnectToken");
      if (wasDisconnected) notice(result?.error || "重连失败，请重新加入房间");
    }
  }
  wasDisconnected = false;
});
socket.on("disconnect", () => { $("connection").textContent = "连接断开"; wasDisconnected = true; });
function notice(text) { $("notice").textContent = text || ""; }
function request(event, payload) { return new Promise(resolve => socket.emit(event, payload, resolve)); }
function showRoom(data, playerId) {
  room = data; me = data.players.find(p => p.id === (playerId || socket.id)) || me;
  $("lobby").hidden = true; $("game").hidden = false; $("code").textContent = data.code;
  $("players").replaceChildren(...data.players.map(p => { const li=document.createElement("li"); li.textContent = p.nickname + " · " + ({black:"黑棋",white:"白棋",spectator:"观战"}[p.color] || "成员") + (p.id===data.hostId?" · 房主":""); return li; }));
  renderGame(data.game);
  $("start").hidden = me?.id !== data.hostId || data.game.status !== "waiting";
}
function renderGame(game) {
  $("turn").textContent = game.status === "finished" ? (game.winner==="draw" ? "双方和棋" : (game.winner==="black"?"黑棋":"白棋")+"获胜") : game.status==="playing" ? (game.turn==="black"?"黑棋":"白棋")+"回合" : "等待房主开始";
  $("undo").hidden = $("draw").hidden = $("resign").hidden = game.status !== "playing" || !me || me.color === "spectator";
  $("rematch").hidden = game.status !== "finished" || !me || me.color === "spectator";
  const board = $("board"); board.replaceChildren();
  for(let y=0;y<15;y++) for(let x=0;x<15;x++) {
    const cell=document.createElement("button"); cell.className="cell"; cell.type="button"; cell.setAttribute("aria-label",`${x+1}列${y+1}行`);
    const color=game.board[y][x]; if(color){const stone=document.createElement("span");stone.className="stone "+color;cell.append(stone);}
    cell.disabled=!me || me.color==="spectator" || game.status!=="playing" || color!==null || game.turn!==me.color;
    cell.addEventListener("click",async()=>{const r=await request("game:move",{x,y});if(!r?.ok) alert(r?.error||"落子失败");});
    board.append(cell);
  }
}
socket.on("room:update", data => { if(room?.code===data.code) showRoom(data); });
socket.on("game:update", game => { if(room){room.game=game;renderGame(game);$("start").hidden=!(game.status==="waiting" && me?.id===room.hostId);} });
socket.on("game:proposal", proposal => {
  $("proposal").textContent = proposal.nickname + " 发起了" + ({undo:"悔棋",draw:"和棋",rematch:"再来一局"}[proposal.action] || "操作") + "请求";
  const canRespond = proposal.from !== socket.id;
  $("respondYes").hidden = !canRespond; $("respondNo").hidden = !canRespond;
});
socket.on("game:proposal-result", result => {
  $("proposal").textContent = result.accepted ? "对方已同意请求" : "请求已被拒绝";
  $("respondYes").hidden = $("respondNo").hidden = true;
});
socket.on("chat:message", m => addMessage(m.sender,m.text));
socket.on("chat:voice", m => {const wrap=document.createElement("p");wrap.className="message";const b=document.createElement("b");b.textContent=m.sender+": ";const audio=document.createElement("audio");audio.controls=true;audio.src=URL.createObjectURL(new Blob([m.audio],{type:m.mime}));wrap.append(b,audio);$("messages").append(wrap);});
function addMessage(sender,text){const p=document.createElement("p");p.className="message";const b=document.createElement("b");b.textContent=sender+": ";p.append(b,document.createTextNode(text));$("messages").append(p);$("messages").scrollTop=$("messages").scrollHeight;}
$("create").onclick=async()=>{const r=await request("room:create",{nickname:$("nickname").value});if(r?.ok){localStorage.setItem("gomokuRoomCode",r.room.code);localStorage.setItem("gomokuReconnectToken",r.token);showRoom(r.room,r.player.id);}else notice(r?.error);};
$("join").onclick=async()=>{const r=await request("room:join",{code:$("roomCode").value,nickname:$("nickname").value});if(r?.ok){localStorage.setItem("gomokuRoomCode",r.room.code);localStorage.setItem("gomokuReconnectToken",r.token);showRoom(r.room,r.player.id);}else notice(r?.error);};
$("start").onclick=async()=>{const r=await request("game:start",{});if(!r?.ok)notice(r?.error);};
$("copy").onclick=()=>navigator.clipboard?.writeText(room?.code||"");
$("chatForm").onsubmit=async e=>{e.preventDefault();const text=$("chatInput").value;if(!text.trim())return;const r=await request("chat:message",{text});if(r?.ok)$("chatInput").value="";else notice(r?.error);};
$("voiceInput").onchange=async e=>{const file=e.target.files[0];if(!file)return;if(file.size>2*1024*1024){notice("语音文件不能超过 2 MB");e.target.value="";return;}const audio=await file.arrayBuffer();const r=await request("chat:voice",{mime:file.type,audio});if(!r?.ok)notice(r?.error);e.target.value="";};

async function askGameAction(action) { const r=await request("game:request",{action}); if(!r?.ok) notice(r?.error); }
$("undo").onclick=()=>askGameAction("undo");
$("draw").onclick=()=>askGameAction("draw");
$("rematch").onclick=()=>askGameAction("rematch");
$("resign").onclick=async()=>{if(confirm("确定认输吗？")){const r=await request("game:resign",{});if(!r?.ok)notice(r?.error);}};
$("respondYes").onclick=async()=>{const r=await request("game:respond",{accepted:true});if(!r?.ok)notice(r?.error);$("respondYes").hidden=$("respondNo").hidden=true;};
$("respondNo").onclick=async()=>{const r=await request("game:respond",{accepted:false});if(!r?.ok)notice(r?.error);$("respondYes").hidden=$("respondNo").hidden=true;};
