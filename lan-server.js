/* ==========================================================================
 * 单词记忆闯关 · 局域网联机服务器
 * --------------------------------------------------------------------------
 * 语言 : Node.js 12+，零第三方依赖（只用内置 http / fs / os / path / crypto）
 * 启动 : node lan-server.js [端口]      默认端口 8787
 * 功能 : 1) 托管 word-memory-app.html，手机/电脑浏览器直接打开就能玩
 *        2) REST + SSE 实时房间：建房、加入、抢答判分、实时排行榜、结算
 *        3) 房间数据只存在内存里，关闭服务器即清空，不写任何文件
 * 说明 : 监听 0.0.0.0，同一 WiFi 下的设备均可访问；带 CORS，
 *        所以直接用 file:// 打开页面、手填服务器地址也能联机。
 * ========================================================================== */
"use strict";

const http    = require("http");
const fs      = require("fs");
const os      = require("os");
const path    = require("path");
const crypto  = require("crypto");

const PORT       = Number(process.argv[2]) || 8787;
const HTML_FILE  = path.join(__dirname, "word-memory-app.html");
const MAX_ROOMS  = 20;      // 最多同时存在的房间数
const MAX_PLAYERS = 8;      // 每个房间最多人数
const MAX_BANK   = 5000;    // 房主上传词库上限
const REVEAL_MS  = 2800;    // 每题揭晓答案的停留时间
const GRACE_MS   = 30000;   // 掉线宽限时间，超时才移除玩家
const ROOM_TTL   = 30 * 60 * 1000;

/* 房主不上传词库时使用的备用词库（与 App 内置 20 词一致） */
const DEFAULT_BANK = [
  {en:"apple",zh:"苹果"},{en:"banana",zh:"香蕉"},{en:"book",zh:"书；书籍"},
  {en:"chair",zh:"椅子"},{en:"computer",zh:"电脑；计算机"},{en:"dream",zh:"梦想；梦"},
  {en:"friend",zh:"朋友"},{en:"garden",zh:"花园"},{en:"happy",zh:"快乐的；高兴的"},
  {en:"library",zh:"图书馆"},{en:"mountain",zh:"山；山脉"},{en:"notebook",zh:"笔记本"},
  {en:"orange",zh:"橙子；橙色"},{en:"pencil",zh:"铅笔"},{en:"river",zh:"河流"},
  {en:"school",zh:"学校"},{en:"teacher",zh:"老师"},{en:"umbrella",zh:"雨伞"},
  {en:"window",zh:"窗户"},{en:"yesterday",zh:"昨天"}
];

const rooms = new Map();    // 房间号 -> 房间对象
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store"
};

/* ---------------------------------------------------------------- 通用工具 */
const now  = () => Date.now();
const rand = n => crypto.randomBytes(n).toString("hex");
function makeCode(){
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 去掉易混淆的 I/O/0/1
  const b = crypto.randomBytes(4);
  let s = "";
  for(let i = 0; i < 4; i++) s += chars[b[i] % chars.length];
  return s;
}
function shuffle(arr){
  for(let i = arr.length - 1; i > 0; i--){
    const j = crypto.randomBytes(1)[0] % (i + 1);
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}
function sendJson(res, code, obj){
  if(res.headersSent) return;
  res.writeHead(code, Object.assign({}, CORS, {"Content-Type":"application/json; charset=utf-8"}));
  res.end(JSON.stringify(obj));
}
const fail = (res, code, error) => sendJson(res, code, {ok:false, error});
function readBody(req){
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", c => {
      size += c.length;
      if(size > 512 * 1024){ reject(new Error("body too large")); req.destroy(); }
      else chunks.push(c);
    });
    req.on("end", () => {
      try{ resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch(e){ reject(new Error("invalid json")); }
    });
    req.on("error", reject);
  });
}
function cleanText(v, max){
  return String(v == null ? "" : v)
    .replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}
function cleanNick(v){
  const s = cleanText(v, 16).replace(/\s+/g, " ");
  return s || "";
}
function sanitizeBank(bank){
  if(!Array.isArray(bank)) return DEFAULT_BANK.slice();
  const out = []; const seen = new Set();
  for(const w of bank){
    if(!w || typeof w !== "object") continue;
    const en = cleanText(w.en, 80), zh = cleanText(w.zh, 200);
    if(!en || !zh) continue;
    const key = en.toLowerCase();
    if(seen.has(key)) continue;
    seen.add(key); out.push({en, zh});
    if(out.length >= MAX_BANK) break;
  }
  return out.length ? out : DEFAULT_BANK.slice();
}
function sanitizeSettings(s){
  s = (s && typeof s === "object") ? s : {};
  const clamp = (v, lo, hi, d) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
  };
  return {
    count:   clamp(s.count, 1, 30, 10),
    seconds: clamp(s.seconds, 5, 60, 20),
    strict:  s.strict === undefined ? true : !!s.strict
  };
}

/* ---------------------------------------------------------------- 房间模型 */
function makePlayer(id, token, nick, req){
  return {
    id, token, nick, score:0, correct:0, wrong:0,
    connected:false, sse:null, disconnectedAt:0,
    ip:req.socket.remoteAddress, joinedAt:now()
  };
}
function addPlayer(room, id, token, nick, req){
  const used = new Set(Array.from(room.players.values()).map(p => p.nick));
  let name = cleanNick(nick) || ("玩家" + (room.players.size + 1));
  if(used.has(name)) name = name.slice(0, 12) + (room.players.size + 1);
  const p = makePlayer(id, token, name, req);
  room.players.set(id, p);
  return p;
}
function auth(room, pid, token){
  const p = room.players.get(String(pid || ""));
  return (p && p.token === String(token || "")) ? p : null;
}
function board(room){
  return Array.from(room.players.values()).map(p => ({
    id:p.id, nick:p.nick, score:p.score, correct:p.correct, wrong:p.wrong,
    connected:p.connected, isHost:p.id === room.hostId
  })).sort((a, b) => b.score - a.score || b.correct - a.correct ||
                      a.nick.localeCompare(b.nick, "zh"));
}
function roomState(room){
  const r = room.round;
  return {
    code:room.code, hostId:room.hostId, phase:room.phase,
    settings:room.settings, bankSize:(room.bank || DEFAULT_BANK).length,
    players:board(room), board:board(room),
    round:(room.phase === "playing" && r)
      ? {index:room.qIndex + 1, total:room.questions.length, zh:r.zh, endsAt:r.endsAt, serverNow:now()}
      : null
  };
}
function emit(res, event, data){
  if(!res || res.writableEnded) return;
  try{ res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n"); }
  catch(e){ /* 连接已断开，忽略 */ }
}
function broadcast(room, event, data){
  for(const p of room.players.values()) emit(p.sse, event, data);
}
function clearTimers(room){
  if(room.timer){ clearTimeout(room.timer); room.timer = null; }
}

/* ---------------------------------------------------------------- 对战流程 */
function questionPayload(room){
  const r = room.round;
  return {
    index:room.qIndex + 1, total:room.questions.length, zh:r.zh,
    endsAt:r.endsAt, serverNow:now(), seconds:room.settings.seconds,
    board:board(room)
  };
}
function startRound(room){
  clearTimers(room);
  const n = room.settings.count;
  const bank = (room.bank && room.bank.length) ? room.bank : DEFAULT_BANK;
  const picked = [];
  while(picked.length < n){
    const order = shuffle(bank.map((_, i) => i));
    for(const i of order){ if(picked.length < n) picked.push(i); }
  }
  room.questions = picked.map(i => bank[i]);
  room.qIndex = -1;
  room.lastReveal = null;
  room.lastFinish = null;
  for(const p of room.players.values()){ p.score = 0; p.correct = 0; p.wrong = 0; }
  broadcast(room, "room", roomState(room));
  nextQuestion(room);
}
function nextQuestion(room){
  room.qIndex++;
  if(room.qIndex >= room.questions.length){ finishRound(room); return; }
  const q = room.questions[room.qIndex];
  room.round = {
    zh:q.zh, answer:q.en, endsAt:now() + room.settings.seconds * 1000,
    answered:new Set(), winner:null, winnerNick:null, gain:0, reason:""
  };
  room.phase = "playing";
  broadcast(room, "question", questionPayload(room));
  room.timer = setTimeout(() => finishQuestion(room, "timeout"),
                          room.settings.seconds * 1000 + 150);
}
function finishQuestion(room, reason){
  if(room.phase !== "playing") return;
  clearTimers(room);
  room.phase = "reveal";
  const r = room.round;
  r.reason = reason;
  room.lastReveal = {
    answer:r.answer, winner:r.winnerNick, gain:r.gain, reason,
    index:room.qIndex + 1, total:room.questions.length, board:board(room)
  };
  broadcast(room, "reveal", room.lastReveal);
  room.timer = setTimeout(() => nextQuestion(room), REVEAL_MS);
}
function finishRound(room){
  clearTimers(room);
  room.phase = "finished";
  room.round = null;
  room.lastFinish = {board:board(room), total:room.questions.length};
  broadcast(room, "finish", room.lastFinish);
  broadcast(room, "room", roomState(room));
}
function submitAnswer(room, p, text){
  if(room.phase !== "playing" || !room.round) return {status:"inactive"};
  const r = room.round;
  if(now() > r.endsAt) return {status:"late"};
  if(r.answered.has(p.id)) return {status:"duplicate"};
  r.answered.add(p.id);
  const norm = s => room.settings.strict
    ? String(s).trim()
    : String(s).trim().toLowerCase();
  const ok = norm(text) === norm(r.answer);
  if(ok){
    const bonus = Math.max(0, Math.ceil((r.endsAt - now()) / 1000));
    const gain = 10 + bonus;
    p.score += gain; p.correct++;
    r.winner = p.id; r.winnerNick = p.nick; r.gain = gain;
    broadcast(room, "score", {board:board(room), text:p.nick + " 抢答成功 +" + gain});
    finishQuestion(room, "solved");
    return {status:"correct", gain};
  }
  p.wrong++;
  broadcast(room, "score", {board:board(room), text:p.nick + " 答错了"});
  // 只有「房间内所有玩家」都交过卷才提前揭晓；掉线或尚未连上 SSE 的人
  // 不会被忽略，避免题目在其他人还没来得及抢答时就被意外结束。
  const everyone = Array.from(room.players.values());
  if(everyone.length && everyone.every(x => r.answered.has(x.id))) finishQuestion(room, "allwrong");
  return {status:"wrong"};
}
function removePlayer(room, id){
  const p = room.players.get(id);
  if(!p) return;
  if(p.sse && !p.sse.writableEnded){ try{ p.sse.end(); }catch(e){} }
  room.players.delete(id);
  if(room.hostId === id){
    const next = room.players.values().next().value;
    room.hostId = next ? next.id : null;
  }
  if(room.players.size === 0){ clearTimers(room); rooms.delete(room.code); return; }
  broadcast(room, "room", roomState(room));
}

/* ---------------------------------------------------------------- HTTP 路由 */
function lanAddresses(){
  const out = [];
  const ifs = os.networkInterfaces();
  for(const name of Object.keys(ifs)){
    for(const a of ifs[name] || []){
      if(a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254"))
        out.push({name, address:a.address});
    }
  }
  return out;
}
function serveHtmlFile(res, file){
  fs.readFile(file, (err, buf) => {
    if(err){
      res.writeHead(404, Object.assign({}, CORS, {"Content-Type":"text/html; charset=utf-8"}));
      res.end("<!doctype html><meta charset='utf-8'><h2>页面不存在</h2>" +
              "<p>请把 HTML 文件与本脚本放在同一个文件夹。</p>");
      return;
    }
    res.writeHead(200, Object.assign({}, CORS, {"Content-Type":"text/html; charset=utf-8"}));
    res.end(buf);
  });
}
function attachStream(room, p, req, res){
  res.writeHead(200, Object.assign({}, CORS, {
    "Content-Type":"text/event-stream; charset=utf-8",
    "Connection":"keep-alive",
    "X-Accel-Buffering":"no"
  }));
  res.write("retry: 1500\n\n");
  if(p.sse && p.sse !== res && !p.sse.writableEnded){ try{ p.sse.end(); }catch(e){} }
  p.sse = res; p.connected = true; p.disconnectedAt = 0;
  emit(res, "hello", {pid:p.id, code:room.code, serverNow:now()});
  emit(res, "room", roomState(room));
  if(room.phase === "playing" && room.round) emit(res, "question", questionPayload(room));
  if(room.phase === "reveal" && room.lastReveal) emit(res, "reveal", room.lastReveal);
  if(room.phase === "finished" && room.lastFinish) emit(res, "finish", room.lastFinish);
  broadcast(room, "room", roomState(room));
  req.on("close", () => {
    if(p.sse === res){
      p.sse = null; p.connected = false; p.disconnectedAt = now();
      broadcast(room, "room", roomState(room));
    }
  });
}
async function handle(req, res){
  const u = new URL(req.url, "http://localhost");
  const p = u.pathname;

  if(req.method === "OPTIONS"){ res.writeHead(204, CORS); res.end(); return; }

  /* 静态页面：根目录返回游戏本体，也支持同目录其它 .html（文件名白名单） */
  if(req.method === "GET" && (p === "/" || /^\/[A-Za-z0-9_.-]+\.html$/.test(p))){
    const file = (p === "/" || p === "/index.html")
      ? HTML_FILE
      : path.join(__dirname, p.slice(1));
    serveHtmlFile(res, file);
    return;
  }
  /* 探测服务器 */
  if(req.method === "GET" && p === "/api/ping"){
    sendJson(res, 200, {
      ok:true, name:"word-memory-lan", version:1,
      rooms:rooms.size, players:Array.from(rooms.values())
        .reduce((n, r) => n + r.players.size, 0),
      port:PORT, serverNow:now()
    });
    return;
  }
  if(req.method === "GET" && p === "/api/rooms"){
    sendJson(res, 200, {ok:true, rooms:Array.from(rooms.values()).map(r => ({
      code:r.code, phase:r.phase, players:r.players.size, host:r.hostId
    }))});
    return;
  }

  /* 创建房间 */
  if(req.method === "POST" && p === "/api/room/create"){
    const b = await readBody(req);
    if(rooms.size >= MAX_ROOMS) return fail(res, 503, "房间数量已满，请稍后再试");
    let code;
    do{ code = makeCode(); }while(rooms.has(code));
    const hostId = rand(6), token = rand(12);
    const room = {
      code, hostId, createdAt:now(), touchedAt:now(), phase:"waiting",
      settings:sanitizeSettings(b.settings), bank:sanitizeBank(b.bank),
      players:new Map(), round:null, timer:null, questions:[], qIndex:0,
      lastReveal:null, lastFinish:null
    };
    addPlayer(room, hostId, token, b.nick, req);
    rooms.set(code, room);
    sendJson(res, 200, {ok:true, code, pid:hostId, token, state:roomState(room)});
    return;
  }
  /* 加入房间 */
  if(req.method === "POST" && p === "/api/room/join"){
    const b = await readBody(req);
    const room = rooms.get(cleanText(b.code, 8).toUpperCase());
    if(!room) return fail(res, 404, "房间不存在，请检查房间号");
    if(room.phase !== "waiting") return fail(res, 409, "对战已开始，请等下一局");
    if(room.players.size >= MAX_PLAYERS) return fail(res, 409, "房间已满（最多 " + MAX_PLAYERS + " 人）");
    const pid = rand(6), token = rand(12);
    addPlayer(room, pid, token, b.nick, req);
    broadcast(room, "room", roomState(room));
    sendJson(res, 200, {ok:true, code:room.code, pid, token, state:roomState(room)});
    return;
  }
  /* 房间快照（SSE 断线时兜底） */
  if(req.method === "GET" && p === "/api/room/state"){
    const room = rooms.get(String(u.searchParams.get("room") || "").toUpperCase());
    if(!room) return fail(res, 404, "房间不存在");
    if(!auth(room, u.searchParams.get("pid"), u.searchParams.get("token")))
      return fail(res, 403, "身份校验失败");
    sendJson(res, 200, {ok:true, state:roomState(room)});
    return;
  }
  /* SSE 实时事件流 */
  if(req.method === "GET" && p === "/api/room/stream"){
    const room = rooms.get(String(u.searchParams.get("room") || "").toUpperCase());
    if(!room) return fail(res, 404, "房间不存在");
    const pl = auth(room, u.searchParams.get("pid"), u.searchParams.get("token"));
    if(!pl) return fail(res, 403, "身份校验失败");
    attachStream(room, pl, req, res);
    return;
  }
  /* 房间操作 */
  if(req.method === "POST" && p === "/api/room/action"){
    const b = await readBody(req);
    const room = rooms.get(String(b.room || "").toUpperCase());
    if(!room) return fail(res, 404, "房间不存在或已解散");
    const pl = auth(room, b.pid, b.token);
    if(!pl) return fail(res, 403, "身份校验失败，请重新加入");
    room.touchedAt = now();
    const action = String(b.action || "");
    const payload = (b.payload && typeof b.payload === "object") ? b.payload : {};

    if(action === "leave"){
      removePlayer(room, pl.id);
      return sendJson(res, 200, {ok:true});
    }
    if(action === "start"){
      if(pl.id !== room.hostId) return fail(res, 403, "只有房主可以开始对战");
      if(room.phase === "playing" || room.phase === "reveal")
        return fail(res, 409, "对战正在进行中");
      room.settings = sanitizeSettings(payload.settings || room.settings);
      if(Array.isArray(payload.bank)) room.bank = sanitizeBank(payload.bank);
      startRound(room);
      return sendJson(res, 200, {ok:true, state:roomState(room)});
    }
    if(action === "answer"){
      const r = submitAnswer(room, pl, cleanText(payload.text, 80));
      return sendJson(res, 200, {ok:true, result:r});
    }
    if(action === "again"){
      if(pl.id !== room.hostId) return fail(res, 403, "只有房主可以开始新一局");
      if(room.phase === "playing" || room.phase === "reveal") return fail(res, 409, "对战进行中");
      clearTimers(room);
      room.phase = "waiting"; room.round = null; room.questions = []; room.qIndex = 0;
      room.lastReveal = null; room.lastFinish = null;
      broadcast(room, "room", roomState(room));
      return sendJson(res, 200, {ok:true, state:roomState(room)});
    }
    if(action === "ping") return sendJson(res, 200, {ok:true, serverNow:now()});
    return fail(res, 400, "未知操作");
  }

  fail(res, 404, "not found");
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(() => {
    if(!res.headersSent) fail(res, 400, "请求无效");
  });
});

/* 心跳 + 掉线清理 + 空闲房间回收 */
const housekeeping = setInterval(() => {
  const t = now();
  for(const [code, room] of rooms){
    for(const p of Array.from(room.players.values())){
      if(!p.connected && p.disconnectedAt && t - p.disconnectedAt > GRACE_MS){
        removePlayer(room, p.id);
      }
    }
    if(!rooms.has(code)) continue;
    if(!room.players.size || t - room.touchedAt > ROOM_TTL){
      clearTimers(room);
      for(const p of room.players.values()) if(p.sse && !p.sse.writableEnded){ try{ p.sse.end(); }catch(e){} }
      rooms.delete(code);
      continue;
    }
    for(const p of room.players.values()){
      if(p.sse && !p.sse.writableEnded){ try{ p.sse.write(": ping\n\n"); }catch(e){} }
    }
  }
}, 15000);

server.on("error", err => {
  console.error("启动失败：", err.message);
  if(err.code === "EADDRINUSE") console.error("端口 " + PORT + " 已被占用，可用：node lan-server.js 8788");
  clearInterval(housekeeping);
  process.exit(1);
});

server.listen(PORT, "0.0.0.0", () => {
  const lines = [];
  lines.push("");
  lines.push("========================================================");
  lines.push("  单词记忆闯关 · 局域网联机服务器已启动");
  lines.push("========================================================");
  lines.push("  本机打开：    http://127.0.0.1:" + PORT);
  const addrs = lanAddresses();
  if(addrs.length){
    addrs.forEach(a => lines.push("  局域网访问：  http://" + a.address + ":" + PORT + "   [" + a.name + "]"));
  }else{
    lines.push("  未检测到局域网 IP，请检查网络连接");
  }
  lines.push("--------------------------------------------------------");
  lines.push("  同一 WiFi 下的手机 / 电脑浏览器打开上面的局域网地址");
  lines.push("  也可以在 App 的「对战」页手填服务器地址联机");
  lines.push("  房间数据只存内存，关闭本窗口即全部清空");
  lines.push("  按 Ctrl+C 或关闭窗口结束服务器");
  lines.push("========================================================");
  lines.push("");
  console.log(lines.join("\n"));
});

process.on("SIGINT", () => {
  clearInterval(housekeeping);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 800);
});
