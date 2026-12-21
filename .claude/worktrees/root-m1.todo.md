# Root milestone 1 todo（Feature playbook，步驟照抄）

> 這份文件保留第一階段的規劃與當時的派系名稱。目前進度與待辦請看 [Root 開發清單](../../ROOT_TODO.md)。

Goal: 侯爵夫人貓 vs 林地王朝 2 人局，秋季地圖，可玩可測。

- [x] 1. Trace the affected subsystem. (server.js KINDS/watch/actions、ninja.js 介面、index.html 的 GAMES/GAME_META、test.js:1464 鍵名守門測試)
- [x] 2. `architect` for the shape. → /tmp/root-design.md（pending 佇列；g.turn 為 index）
- [x] 3. Throughput checkpoint
  - Blocking first steps: 資料層 root-data.js（完成，分支 worktree-agent-a33251ba663b5cf6b，5010eb2）
  - Independent workstreams: 前端介面獨立，但依賴 view() 形狀，等核心穩定再做
  - Shared mutable state: root.js 單檔，單一擁有者，不拆
  - Smallest safe decomposition: 一個擁有者依序做 核心 → 侯爵夫人貓回合 → 林地王朝回合；每單元驗完再下一個
- [ ] 4. Delegate code-writing（每個單元一個 fresh 擁有者，各自 worktree）
  - [x] 4a 核心：棋盤/開局/統治/移動/戰鬥/製作/view/autoPlay（分支 root-core，c8f660c）。已自驗：三套測試全過、17 個自設變異體全被抓到。
  - [x] 4b 回合骨架 + 共用持續效果牌 + 侯爵夫人貓完整回合（分支 root-turns）。已自驗：測試全過、我另設 18 個變異體只剩 1 個等價變異體存活；已併入 root-ambush（f7e925c），合併後 4 個測試因「一律問」壞掉，已修（d9227eb，另外 6 個變異體全抓到）。
  - [x] 4c 林地王朝完整回合（分支 root-eyrie，6d70bf2）。已自驗：五套測試全過、我另設 14 個變異體全抓到、真引擎 autoPlay 打完兩場。
  - [ ] 4d 接 server.js / index.html。使用者選「伺服器接線＋最陽春的畫面，讓我能玩一局確認規則」。
    - [x] 4d-1 server.js：KINDS.root、faction 動作、快照帶派系、伏擊答覆統一延遲（540434b，分支 root-eyrie）。已實測：有牌/沒牌的回應時間分布 KS D=0.15（臨界 0.30，分不出差別）、攻擊方等待期間快照逐筆相同、亂填牌立即 400。test.js 的鍵名守門測試因前端還沒有 root 而失敗，等 4d-2。
    - [ ] 4d-2 index.html：GAMES / GAME_META 加 root、等待室選派系、root() 畫面（陽春 SVG/CSS：地圖、棋子、手牌、命令表、所有 pending 與動作）、規則文字。守門測試轉綠。
    - [x] 4d-2 index.html 陽春畫面（33f541f）。子 agent 在真 Edge 走完整局；我另修了 server 的兩個洞（亂填牌被收下、真人被默默放棄／房間卡死，0c91cc6）。
    - [ ] 4d-3 使用者親自試玩 http://localhost:3917（pid 35256，我啟動的）。等回饋。
- [ ] 里程碑 2 擴成 3 到 4 人（使用者要求「繼續完成擴成到4人遊戲」）。決定：資料由使用者拍圖；先改核心再逐一加派系；3 到 4 人加支配卡（2 人局維持 50 張）；電腦玩家最後做。
  - 分支 root-multi（worktree root-multi，從 0c91cc6 起，乾淨）。**root-eyrie worktree 有別人未提交的畫面素材改動（assets/root、root-ui.test.js、index.html 等），不碰。**
  - [ ] M1 核心多人化 + 支配卡（子 agent a1435ba4ba55091cf 進行中）
  - [ ] M2 林地聯盟：資料已由使用者給圖並放大讀過（等 M1 驗完再派）。
    - 同情軌道 10 格，由左到右：[0(第1格空)、+1、+1] 每個花 1 張；[+1、+2、+2] 每個花 2 張；[+3、+4、+4、+4] 每個花 3 張。Martial Law：目標空地有他人 ≥3 個戰士，多花 1 張。
    - 基地 3 個（狐、兔、鼠）；傍晚抽牌：1 張，加每個「顯示」的抽牌加成（派系板上抽牌圖示在基地位置，**圖上三個基地各有一個抽牌圖示，要實際對一次：圖中基地下方的彩色抽牌圖示是蓋住就失效，還是顯示才有效**，尚未確認）。
    - 官員區、支持者堆（無基地最多 5 張）、同情標記 10 個、戰士 10 個（規則書 8.3.1）。
    - 待向使用者確認：抽牌加成與基地的對應。
  - [ ] M3 流浪者：已有派系板；仍缺 3 張角色卡起始道具、15 張任務牌、4 個廢墟道具（R 標記是哪四種）。
    - 關係軌道（無關係→第1格→第2格→友好）：升級要援助 1、2、3 次，到格得 +1、+2、+2；友好後每次援助 +2；敵對：每移除敵對方一個棋子（回合中）+1。**待使用者用實體板確認的點：板上有 4 欄（Indifferent + 3），我讀成「起點 + 三次升級，第三次到 Allied」。**
    - 鳥歌：恢復 3 個道具（每個茶多恢復 2）；Slip 可免費移到空地或森林。傍晚：抽 1 + 每個錢幣欄 1；上限 5 張；道具上限 6，每個袋子 +2。
    - 道具欄：靴子 3、劍 3（見圖 "Satchel" 上方圖示 劍、靴、火把、鎚、十字弓），茶 3、錢幣 3、袋子 3（Birdsong/Evening 欄各 3 格）。
  - [ ] M4 server 房間改 2 到 4 人、派系選擇四選項、畫面支援；伏擊延遲在 3 到 4 人時要重新檢查（旁觀者變多）
  - 缺的資料（規則書沒有，只印在圖上）：聯盟同情軌道、流浪者關係軌道、3 個角色起始道具、15 張任務牌、流浪者道具欄／ruin 道具。
- [~] 4e 伏擊資訊洩漏（使用者要求一併解決）。核心半已完成並併入 root-turns；時間半待 4d。待使用者確認：Tax Collector 移除自己的戰士是否觸發野戰醫院（規則書 6.2.3 沒說誰移除，目前照字面算會觸發）。分支 root-ambush（從 c8f660c 起算，與 4b 平行，檔案不重疊：只動 root.js / root.test.js）。分兩半：
  - 核心半（4e）：伏擊、反制、野戰醫院一律問，沒牌也問；`empty` 只給本人看；匯出 `decoy(g)`、`DECOY_MS`；用「兩個公開狀態相同、只差防守方手牌內容的世界，攻擊方 view 必須逐步完全相同」的測試鎖死。
  - 時間半（併入 4d）：server 對 `decoy(g)` 的題目用 DECOY_MS 隨機延遲代答，否則「秒回 = 沒牌」。4d 驗收要實測兩種情況的回應時間分布重疊。
  - 合併順序：4b 與 4e 都驗完後，把 root-ambush 併進 root-turns，修 4b 因「一律問」而變動的測試（Tax Collector 野戰醫院那條最可能受影響）。
- 已知缺陷（4a 驗出，刻意延後，已由 4e 接手）：防守方有可打的伏擊牌時才會產生 `ambush` pending，攻擊方的 view 看得到 `pending:{kind:'ambush'}`，等於洩漏「他有伏擊牌」（實測坐實）。修法 = 每場戰鬥都問防守方，且回應時間要由 server 統一延遲，所以併入 4d 做，不在 4b/4c 修。野戰醫院同理。
  - skip: arena. reason: 形狀已在 architect 步驟定死（pending 佇列、board 為唯一棋子來源、view 契約），實作是照規則書逐條轉寫，沒有互相競爭的合理形狀；arena 會多花數倍 token 做 N 份 1000 行引擎。
- [ ] 5. Verify on the matching surface（單測 + 隨機模擬 + 真的開伺服器和瀏覽器玩一局；單測不算）
- [ ] 6. Rebase into small, ordered commits. Stack follow-ups.
- [ ] 7. If the design is contested, `interrogate` before shipping.
  - skip: 目前設計沒有爭議；里程碑 1 完成後再決定。
- [ ] 8. Run **Opening a PR**.
  - skip: 使用者沒有要求開 PR；里程碑 1 完成並驗證後再問。
