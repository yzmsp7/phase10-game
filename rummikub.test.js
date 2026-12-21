'use strict';
// node rummikub.test.js — 拉密（Rummikub）規則引擎單元測試 + 電腦對戰整局模擬 + 前後端一致性檢查
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const RK = require('./rummikub');

const throws = (fn, re) => assert.throws(fn, re);
const makeN = (c, n, id) => ({ id, t: 'n', c, n });
const makeJ = (c, id) => ({ id, t: 'j', c });

// 1. 牌組結構：106 張牌（4 色 × 1–13 各 2 張 + 2 張百搭）
{
  const d = RK.deck();
  assert.equal(d.length, 106);
  assert.equal(d.filter((x) => x.t === 'j').length, 2);
  assert.equal(d.filter((x) => x.t === 'n').length, 104);
  assert.equal(new Set(d.map((x) => x.id)).size, 106);
  for (const c of RK.COLORS) {
    for (let n = 1; n <= 13; n++) {
      assert.equal(d.filter((x) => x.t === 'n' && x.c === c && x.n === n).length, 2);
    }
  }
  assert.equal(RK.tilePenalty(makeN('R', 13, 1)), 13);
  assert.equal(RK.tilePenalty(makeJ('R', 104)), 30);
}

// 2. 牌組驗證（群組與順子）
{
  // 合法群組（3 張、4 張、含 1–2 張百搭）
  let v = RK.validateSet([makeN('K', 7, 1), makeN('R', 7, 2), makeN('B', 7, 3)]);
  assert.equal(v.ok, true);
  assert.equal(v.kind, 'group');
  assert.equal(v.points, 21);

  v = RK.validateSet([makeN('K', 10, 1), makeN('R', 10, 2), makeN('B', 10, 3), makeN('O', 10, 4)]);
  assert.equal(v.ok, true);
  assert.equal(v.points, 40);

  v = RK.validateSet([makeN('K', 10, 1), makeN('R', 10, 2), makeJ('R', 104)]);
  assert.equal(v.ok, true);
  assert.equal(v.kind, 'group');
  assert.equal(v.points, 30);

  // 非法群組（少於 3 張、重複色、超過 4 張、不同數字）
  assert.equal(RK.validateSet([makeN('K', 7, 1), makeN('R', 7, 2)]).ok, false);
  assert.equal(RK.validateSet([makeN('K', 7, 1), makeN('K', 7, 2), makeN('R', 7, 3)]).ok, false);
  assert.equal(RK.validateSet([makeN('K', 7, 1), makeN('R', 7, 2), makeN('B', 7, 3), makeN('O', 7, 4), makeJ('R', 104)]).ok, false);

  // 合法順子（連續、未排序自動整理、補洞、頭尾百搭精確計分）
  v = RK.validateSet([makeN('R', 5, 1), makeN('R', 3, 2), makeN('R', 4, 3)]);
  assert.equal(v.ok, true);
  assert.equal(v.kind, 'run');
  assert.deepEqual(v.slots, [3, 4, 5]);
  assert.equal(v.points, 12);

  // 精確百搭位置：[J, 10, 11] = 9+10+11 = 30 vs [10, 11, J] = 10+11+12 = 33
  const vLo = RK.validateSet([makeJ('R', 104), makeN('B', 10, 1), makeN('B', 11, 2)]);
  assert.equal(vLo.ok, true);
  assert.deepEqual(vLo.slots, [9, 10, 11]);
  assert.equal(vLo.points, 30);

  const vHi = RK.validateSet([makeN('B', 10, 1), makeN('B', 11, 2), makeJ('R', 104)]);
  assert.equal(vHi.ok, true);
  assert.deepEqual(vHi.slots, [10, 11, 12]);
  assert.equal(vHi.points, 33);

  // 邊界百搭自動校正：[12, 13, J] → [J(11), 12, 13]；[J, 1, 2] → [1, 2, J(3)]
  v = RK.validateSet([makeN('O', 12, 1), makeN('O', 13, 2), makeJ('K', 105)]);
  assert.equal(v.ok, true);
  assert.deepEqual(v.slots, [11, 12, 13]);
  assert.equal(v.points, 36);

  v = RK.validateSet([makeJ('K', 105), makeN('O', 1, 1), makeN('O', 2, 2)]);
  assert.equal(v.ok, true);
  assert.deepEqual(v.slots, [1, 2, 3]);
  assert.equal(v.points, 6);

  // 非法順子（13-1 循環、混色、重複數字、間隔過大）
  assert.equal(RK.validateSet([makeN('K', 12, 1), makeN('K', 13, 2), makeN('K', 1, 3)]).ok, false);
  assert.equal(RK.validateSet([makeN('K', 4, 1), makeN('R', 5, 2), makeN('K', 6, 3)]).ok, false);
  assert.equal(RK.validateSet([makeN('K', 4, 1), makeN('K', 4, 2), makeN('K', 5, 3)]).ok, false);
  assert.equal(RK.validateSet([makeN('K', 1, 1), makeN('K', 2, 2), makeN('K', 5, 3), makeJ('R', 104)]).ok, false);
}

// 3. 破冰規則、桌面重組、百搭替換與錯誤防呆
{
  const ps = [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }];
  const g = RK.create(ps, { meldMin: 30, rounds: 1 });
  g.turn = 0; // 固定由甲先手
  const pA = g.players[0], pB = g.players[1];

  // 自訂手牌測試精確場景
  pA.hand = [
    makeN('R', 10, 1), makeN('R', 11, 2), makeN('R', 12, 3), // 33 分
    makeN('K', 2, 4), makeN('B', 2, 5), makeN('O', 2, 6),    // 6 分
    makeN('B', 5, 7), makeN('B', 6, 8),
  ];
  pB.hand = [
    makeN('R', 9, 10), makeN('R', 13, 11),
    makeN('K', 10, 12), makeN('B', 10, 13), makeN('O', 10, 14), // 30 分
    makeJ('R', 104),
  ];
  g.table = [];

  // 非當前玩家不能動作
  throws(() => RK.act(g, 'b', { type: 'draw' }), /還沒輪到你/);

  // 破冰不足 30 分被拒
  throws(() => RK.act(g, 'a', { type: 'play', sets: [[4, 5, 6]] }), /破冰需要至少 30 分/);

  // 甲成功破冰（33 分）
  RK.act(g, 'a', { type: 'play', sets: [[1, 2, 3]] });
  assert.equal(pA.melded, true);
  assert.equal(pA.hand.length, 5);
  assert.equal(g.table.length, 1);
  assert.equal(g.turn, 1);

  // 乙尚未破冰，不能動用桌面現有牌組（即使總分夠也不行）
  throws(() => RK.act(g, 'b', { type: 'play', sets: [[10, 1, 2, 3, 11]] }), /尚未破冰前，不能更動桌面原本的牌組/);

  // 乙用自己手牌 [K10, B10, O10] = 30 分破冰（保留桌面原本的 [1,2,3]）
  RK.act(g, 'b', { type: 'play', sets: [[1, 2, 3], [12, 13, 14]] });
  assert.equal(pB.melded, true);
  assert.equal(g.table.length, 2);

  // 甲已破冰：只重組桌面沒出手牌 → 被拒
  throws(() => RK.act(g, 'a', { type: 'play', sets: [[1, 2, 3], [12, 13, 14]] }), /至少要從手牌打出 1 張/);

  // 甲已破冰：企圖把桌面牌收回手牌 → 被拒
  throws(() => RK.act(g, 'a', { type: 'play', sets: [[4, 5, 6], [12, 13, 14]] }), /不能收回手牌/);

  // 甲已破冰：從桌面 [12, 13, 14] 借牌？不，先用純手牌 [4,5,6] 打出
  RK.act(g, 'a', { type: 'play', sets: [[1, 2, 3], [12, 13, 14], [4, 5, 6]] });
  assert.equal(pA.hand.length, 2);

  // 乙已破冰：把 R9(10), R13(11) 接到桌面順子，並用百搭(104) 湊出 R10+R11+R12+R13 分拆！
  // [9, 10, 11] + [12, 13, J] → 兩組都合法且乙手牌清空獲勝！
  // 先驗證不清空時換百搭情境，再驗證清空獲勝：
  pB.hand.push(makeN('K', 8, 20)); // 多加一張避免先結束
  RK.act(g, 'b', { type: 'play', sets: [[10, 1, 2], [3, 11, 104], [12, 13, 14], [4, 5, 6]] });
  assert.equal(pB.hand.length, 1);

  // 甲用自己的牌切分／替換桌面上的百搭（[3(R12), 11(R13), 104(J=R11)]）
  pA.hand = [makeN('R', 11, 30), makeN('B', 5, 7), makeN('B', 6, 8)]; // 用 R11(30) 換出百搭(104)，再與 B5+B6 組 [B5, B6, J] 清空手牌！
  RK.act(g, 'a', { type: 'play', sets: [[10, 1, 2], [30, 3, 11], [12, 13, 14], [4, 5, 6], [7, 8, 104]] });
  assert.equal(g.status, 'over');
  assert.deepEqual(g.winners, ['a']);
  // 計分驗證：乙剩 K8 (8 分) → 乙 -8、甲 +8
  assert.equal(pA.score, 8);
  assert.equal(pB.score, -8);
}

// 4. 牌池抽乾僵局結算（含百搭 30 分扣分）與多局制
{
  const ps = [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }, { id: 'c', name: '丙' }];
  const g = RK.create(ps, { meldMin: 30, rounds: 2 });
  g.turn = 0;
  g.pool = [];
  g.players[0].hand = [makeN('K', 5, 1)];              // 5 分（最少，勝）
  g.players[1].hand = [makeN('R', 12, 2)];             // 12 分（差 7）
  g.players[2].hand = [makeJ('R', 104), makeN('B', 2, 3)]; // 32 分（差 27）

  RK.act(g, 'a', { type: 'draw' }); // pass 1
  RK.act(g, 'b', { type: 'draw' }); // pass 2
  assert.equal(g.status, 'play');
  RK.act(g, 'c', { type: 'draw' }); // pass 3 → 僵局結算！
  assert.equal(g.status, 'roundEnd');
  assert.deepEqual(g.summary.winners, ['a']);
  assert.equal(g.players[0].score, 34);  // +(7 + 27)
  assert.equal(g.players[1].score, -7);  // -(12 - 5)
  assert.equal(g.players[2].score, -27); // -(32 - 5)

  // 進入第 2 局
  RK.act(g, 'a', { type: 'next' });
  assert.equal(g.status, 'play');
  assert.equal(g.round, 2);
  assert.equal(g.players[0].hand.length, 14);
  assert.equal(g.pool.length, 106 - 14 * 3);
}

// 5. 免破冰模式（meldMin: 0）、中途離開（106 張守恆）、超時代打與 view 隱私
{
  const ps = [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }, { id: 'c', name: '丙' }];
  const g = RK.create(ps, { meldMin: 0, rounds: 1 });
  assert.ok(g.players.every((p) => p.melded), 'meldMin=0 應全體起始即破冰');

  const vA = RK.view(g, 'a');
  assert.equal(vA.hand.length, 14);
  assert.ok(vA.players.every((p) => !('hand' in p)), 'view 不得洩漏他人手牌');

  // 超時代打
  const curId = g.players[g.turn].id;
  const beforeN = g.players[g.turn].hand.length;
  RK.autoPlay(g, curId);
  assert.equal(g.players.find((p) => p.id === curId).hand.length, beforeN + 1);

  // 中途離開：手牌退回牌池、106 張守恆
  const leaving = g.players[g.turn].id;
  const remPlayers = RK.leave(g, leaving);
  assert.equal(remPlayers, 2);
  const total = g.pool.length + g.table.reduce((s, x) => s + x.tiles.length, 0) + g.players.reduce((s, p) => s + p.hand.length, 0);
  assert.equal(total, 106, '離開後總牌數仍為 106');
  assert.notEqual(g.players[g.turn].id, leaving, '輪次已交棒給其他人');
}

// 6. 2–4 人全電腦模擬整局對戰（含標準 30 分、20 分、0 分與 3 局制）
{
  for (const [cnt, opts, tag] of [
    [2, { meldMin: 30, rounds: 1 }, '2人標準'],
    [3, { meldMin: 30, rounds: 1 }, '3人標準'],
    [4, { meldMin: 30, rounds: 1 }, '4人標準'],
    [3, { meldMin: 20, rounds: 1 }, '3人輕鬆20分'],
    [2, { meldMin: 0, rounds: 1 }, '2人免破冰'],
    [3, { meldMin: 30, rounds: 3 }, '3人三局賽'],
  ]) {
    const ps = Array.from({ length: cnt }, (_, i) => ({ id: 'b' + i, name: 'Bot' + i }));
    const g = RK.create(ps, opts);
    let steps = 0;
    while (g.status !== 'over' && steps++ < 1200) {
      if (g.status === 'roundEnd') {
        RK.act(g, ps[0].id, { type: 'next' });
        continue;
      }
      RK.botPlay(g, g.players[g.turn].id);
      const total = g.pool.length + g.table.reduce((s, x) => s + x.tiles.length, 0) + g.players.reduce((s, p) => s + p.hand.length, 0);
      assert.equal(total, 106, `${tag} 第 ${steps} 步總牌數守恆`);
      for (const s of g.table) assert.equal(RK.validateSet(s.tiles).ok, true, `${tag} 桌面每組皆合法`);
    }
    assert.equal(g.status, 'over', `${tag} 應正常完賽（steps=${steps}）`);
    assert.equal(g.round, opts.rounds);
    assert.ok(g.winners.length >= 1);
  }
}

// 7. 跨檔一致性檢查（server.js / index.html）
{
  const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const wl = (f) => [...read(f).matchAll(/^(?:const KINDS = \{| *const GAMES = \{)(.*)$/gm)]
    .map((m) => [...m[1].matchAll(/\b(\w+): \{/g)].map((x) => x[1]).filter((k) => k !== 'eng').join());
  assert.equal(wl('server.js')[0], wl('index.html')[0], 'server.js KINDS 與 index.html GAMES 必須一致');
  assert.ok(wl('server.js')[0].split(',').includes('rummikub'), '應包含 rummikub');

  // 驗證 index.html 內嵌腳本語法無誤
  const scripts = [...read('index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1);
  for (const m of scripts) new Function(m[1]);
}

console.log('✅ 拉密（Rummikub）全部測試通過');
