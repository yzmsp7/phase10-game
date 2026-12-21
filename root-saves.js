'use strict';
// Server-owned snapshots. Each browser receives only its own seat's resume key.
// Credentials of the original running room never enter the save file.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {err} = require('./game');
const directory = process.env.ROOT_SAVE_DIR || path.join(__dirname,'.root-saves');
const file = id => path.join(directory,id+'.json');

function save(room, p) {
  if (room.kind!=='root'||room.host!==p.id||room.game?.status!=='play') err('只有房主可儲存進行中的林地對局');
  const previous = room.checkpoint;
  const id = previous?.id || randomUUID();
  const seats = room.players.map(({id,name,faction,bot})=>({id,name,faction,bot:!!bot}));
  const keys = Object.fromEntries(seats.filter(x=>!x.bot).map(x=>[x.id,previous?.keys[x.id]||randomUUID()]));
  const at = Date.now();
  const data = {schema:1,id,keys,at,seats,host:room.host,settings:room.settings,game:room.game};
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const temp = file(id)+'.'+randomUUID();
  fs.writeFileSync(temp,JSON.stringify(data),{mode:0o600,flag:'wx'});
  fs.renameSync(temp,file(id));
  room.checkpoint={id,keys,at};
}
function resume(request,rooms,newRoom) {
  const {id,key}=request;
  if (typeof id!=='string'||!/^[-0-9a-f]{36}$/.test(id)||typeof key!=='string') err('無效的讀檔資料');
  let data;
  try { data=JSON.parse(fs.readFileSync(file(id),'utf8')); }
  catch { err('找不到存檔，請確認連到原本的伺服器'); }
  const pid=Object.keys(data.keys).find(k=>data.keys[k]===key);
  if (data.schema!==1||!pid) err('無法讀取這個座位的存檔');
  // Everyone loading the same multiplayer snapshot rejoins the same table.
  let room=!data.settings.practice && [...rooms.values()].find(r=>r.restored===id && r.game?.status==='play');
  if(!room) {
    room=newRoom('root',data.settings.turn,data.settings,false);
    room.host=data.host;
    room.players=data.seats.map(p=>({...p,token:p.bot?null:randomUUID()}));
    room.game=data.game;
    room.game.manualDice=true; // Includes saves from before interactive battle rolls.
    room.restored=id;
    room.waitingForSeats=data.seats.filter(p=>!p.bot).length>1;
    room.checkpoint={id,keys:data.keys,at:data.at};
  }
  const p=room.players.find(x=>x.id===pid);
  if (!p) err('你已離開這場對局');
  return {code:room.code,token:p.token,kind:'root'};
}
function seat(room,pid) {
  const s=room.checkpoint;
  if (!s?.keys[pid]) return {};
  return {checkpoint:{id:s.id,key:s.keys[pid],at:s.at}};
}
module.exports={save,resume,seat};
