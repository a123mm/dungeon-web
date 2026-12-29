# CLAUDE.md — 地牢网页游戏

一个六年级学生做的文字冒险地牢游戏，只在手机上玩（Termux / ZeroTermux）。
GitHub 仓库 `a123mm/dungeon-web` → Cloudflare Pages `dungeon-web.pages.dev` + D1 数据库 `dungeon-saves`。
**本目录就是线上网页的源码。** 另外还有一份终端版 `~/dungeon.py`（本地存档，规则已和网页版分叉），两份存档不互通，别混。

## 文件结构

- `index.html` — 页面骨架，两屏：登录/注册屏 + 游戏屏。所有 CSS 也在这：颜色类（span.red/gold/purple…）、血条 `.bar`、边框 `.frame`、打击感特效层 `#fx` 和闪屏/飘字动画、装备发光 `.gear`。
- `game.js` — 游戏全部规则：职业、技能树、怪物池、装备/词缀/耐久、天赋三选一、战斗、商店、背包、云端存档调用。页面加载它。
- `functions/api/[[path]].js` — 后端 6 个接口 register / login / save / load / daily/score / daily/leaderboard，PBKDF2 存密码，令牌隔离（用户之间看不到别人的档）。daily_scores 表首次用到时自动 CREATE TABLE IF NOT EXISTS。
- `dungeon-cf/schema.sql` — 建表 SQL（users、saves）。
- `verify.mjs` / `verify-game.mjs` / `balance.mjs` — 本机测试脚本，写在 `.gitignore` 里、不上传。

## 硬规矩（一定照做）

- **绝对没有任何声音**：不许 Web Audio、不许音频文件、不许 `<audio>`。打击感只能用纯视觉（闪屏、飘字、变色）和 `navigator.vibrate`。这条是用户的死命令，不许破例。
- **手机浏览器优先**：小屏、手指点按钮。`█`/`═` 这些符号会掉进中文字体里宽度翻倍，所以边框和血条都用 CSS 画，别改回字符版。
- **纯视觉特效**：伤害飘字、暴击闪金边、挨打闪红边、升级/极品白光，都在 `game.js` 的 `floatDamage()` / `flash()` 里，配 `index.html` 的 `#fx` 层。
- **装备品质发光**：装备行由 `gearWrap()` 套上 `<span class="gear 品质名">`，CSS 负责发光——紫装常亮（静态 text-shadow）、金装流光（动画）。血条里的流光用 `.bar i::after` 的 transform 动画（不动宽度，手机上省电）。动画都只加在少数元素上，别做成满屏都在动。
- **别跑长测试**：用户只有一台手机、电量常紧张，长时间跑 node 会让手机发烫（他提过"降点温，65 度了"）。改完只跑该跑的短测试，`balance.mjs` 最多 20 局，别跑 40+，更别反复跑。
- 云端绑定：D1 数据库 `dungeon-saves`，绑定变量名必须叫 `DB`（大写）。

## 已经做好的功能

- **职业五选一**（开局）：战士（高血高防，开局带铁剑+皮甲）、刺客（高暴击高闪避，带精灵匕首）、法师（高攻低血，带橡木法杖）、游侠（远程连射·高机动，带橡木长弓）、死灵法师（召唤骷髅·吸血，带骨杖+骷髅仆从）。职业决定开局底子、每级涨什么（战士涨血防、法师涨攻击）、以及专属天赋池（每个职业 2 个，别人抽不到）。
  - 老存档没有 `cls` 字段 → 当成「冒险者」，底子成长和改版前一模一样，不会把老档弄坏。
- **技能树**（`SKILL_TIERS`）：七层（第 7 层是终极层：时之停滞/生命洪流/元素爆发），每层三个技能三选一（点亮一个，另外两个这一局放弃），必须逐层往下点。每升 1 级给 1 点技能点，所以大约 7 级走完。
  - 主动技能（强力打击/二连击/斩杀/碎甲重击/突刺/雷霆一击/狂风斩/灭杀）有冷却回合数，战斗时变成额外按钮（前缀 ★）；**冷却没好就不摆出来**——摆出来点了要白等一回合，也会让测试脚本卡住。
  - 被动技能（坚韧/吸血光环/战意/不屈意志/鹰眼/生命汲取/铁壁/狂暴/不朽/嗜血）点亮那一刻改属性，之后靠存档里的数值生效，不在读档时重算。
  - 和「升级天赋三选一」的分工：**天赋 = 随机抽、白送的被动；技能 = 自己挑、花点数的（含主动）**。两套并存，别合并。
- 怪物池 13 种，有特长：毒蜘蛛闪避、幽灵无视防御、苦力怕残血自爆、女巫回血、僵尸血厚、石像鬼石肤高防、深渊法师法术锁定（闪不掉）、骸骨骑士骨刺反伤。
  - 池子是**跟着深度滑动的窗口**（`spawn()` 里的 `center`）：深处不会冒出洞穴鼠这种小怪。老写法"越深越杂"会让厚甲职业挨打只掉 1 点、靠休息无限磨。
- 变异怪（名字带「狂暴的/变异的…」前缀，属性翻倍、掉好装备）。
- 装备品质 普通/稀有/史诗/传说，同品质属性浮动，接近满值标【★极品】（彩虹字）。
- 紫装以上随机词缀（攻击/防御/暴击率/吸血/闪避/破甲）。
- 深层祭坛（第 8 层起 16% 概率）：卖血换攻击 / 献金回血，纯自愿。
- 耐久度：武器和护甲每打一场各掉 1 点，0 就损毁。
- 首领第 5/10 层掉紫装、第 15 层起掉金装。
- 背包【丢弃】按钮、装备对比（+2攻击 / -1防御）。
- 天赋三选一（升级时弹出）。
- **2026-12-20 大更新（六块）**：
  - **4 只新怪**（怪物池扩到 17 只）：分裂史莱姆（打死裂成两只小的，只裂一次）、宝藏哥布林（每回合 35% 逃跑，金币×3 必掉蓝装）、镜像魔（每回合把攻击抬到跟你一样高）、诅咒术士（打中挂 3 回合持续掉血，战后消散）。窗口步长从 `/2` 调成 `/1.5`，新怪才不至于 30 层才露面。
  - **套装**：武器+护甲同系列激活（暗影/龙鳞/秘银三套），加成实时生效不写存档。`ITEM_SET`/`SETS`/`activeSet()`/`setBonus()`，状态栏 `setRow()` 显示。
  - **铁匠铺**（`blacksmith()`，advance 8% 概率）：强化身上武器/护甲（花金币 +1 基础值，最多 5 次，记 `item.enhance`）；合成（`forgeMerge()`/`mergeItems()` 背包两件同部位 → 基础值取高+2、品质取高、词条去重≤3、耐久回满）。
  - **精英房**（`spawnElite()`，非首领层 12%）：怪强化 1.6 倍血，必掉紫装 + 金币雨。
  - **神秘宝箱**（`mysteryBox()`，advance 7%）：花金币赌运气，30% 极品装备 / 25% 金币 / 23% 药水 / 22% 陷阱。
  - **成就**（`ACHIEVEMENTS`/`checkAchievements()`，主菜单「成就」按钮）：10 个称号，击杀/深度/金币/等级/套装/传说解锁，存 `achievements`+`best_depth`。
  - 战斗重构：`fight()` 外壳处理分裂+诅咒消散，`fightCore()` 是原回合循环；`tickCurse()` 每回合结算诅咒。
- **2026-12-20 Pro Max 更新（七系统 + PWA）**：
  - **元素克制**：开局 `chooseElement()` 选火/冰/雷（火克雷→雷克冰→冰克火），怪随机带元素，`elementMult()` 克制×1.5 被克×0.7，接进 `playerStrike`。
  - **宠物**：`PET_KINDS`（小狼/小精灵/幼龙），`rescuePet()` 10% 概率救援，`petAct()` 每回合帮砍/加血，存 `player.pet`。
  - **Boss 多阶段**：spawn 给 boss `phase`/`base_atk`，`monsterStrike` 血掉 2/3 进阶段2（攻×1.4）、1/3 进阶段3（攻×1.8+每回合自愈5%）。
  - **分支路线**：`chooseRoute()` 每层左路（险，多战斗/精英/宝箱）右路（稳，多泉水/商店）。
  - **连击大招**：`gainEnergy()` 命中攒能量（暴击+2），满 5 点 `useUltimate()` 3倍真伤无视护甲，战斗按钮「★大招」，`renderCombat` 显示能量条。
  - **图鉴**：`recordSeen()` 记怪/装备，`openCodex()` 界面，主菜单「图鉴」按钮，存 `seen_monsters`/`seen_items`。
  - **转生**：到第 20 层主菜单挂「✦转生」，`openPrestige()`/`doPrestige()` 重置但保留加成/图鉴/成就/宠物，`prestigeBonus(n)` 每转攻+3血+20金币+10%，victory 金币按转生加成。
  - **PWA 离线 APP 化**：`manifest.json`+`sw.js`+`icon-192/512.png`（PIL 本地生成），index.html 注册 sw。手机浏览器「添加到主屏幕」即成 APP，离线可玩；/api/ 不缓存。
  - SAVE_FIELDS 再加 pet/prestige/seen_monsters/seen_items/element；loadFromCloud 补默认。测试 74 条全过，balance 20 局平均第 9 层最深 34。备份 *.bak-promax-20261220。

- **2026-12-21 v4「全都要」更新**：
  - **新职业**：游侠（GREEN，橡木长弓，锐眼/疾风天赋）、死灵法师（PURPLE，骨杖，开局自带 `pet: skeleton` 骷髅仆从，亡者学识/灵魂链接天赋）。PLAYABLE 现在 5 个；`TALENTS` 里 cls 专属 10 个（每职业 2 个）。
  - **技能树第 7 层（终极层）**：时之停滞（timestop：1.5 倍+怪物下回合 stun）、生命洪流（lifespring：血+60 防+4）、元素爆发（elementburst：2.4 倍，`elemBoost` 再吃元素克制 ×1.5）。stun 在 `fightCore` 回合末判断 `monster.stunned` 跳过 monsterStrike。
  - **新怪 2 只（怪物池 19 只）**：幽灵王（reborn：第一次被打死 `tryReborn()` 满血复活一次，攻×1.1）、盗宝贼（thief：打中你偷金币记 `monster.stolen`，打死后 victory 里加倍吐回）。怪物池新增 `reborn`/`thief` 字段。
  - **附魔武器**：铁匠铺 [4] `enchantWeapon()`，花 `enchantPrice(w)` 金给武器设 `weapon.enchant`（fire/ice/lightning，存武器对象里随存档走）。`attackElement(player)` = 武器附魔优先，否则玩家元素；`playerStrike`/`useUltimate`/elementburst 都用它。itemRows 显示「附魔：X系」。
  - **每日挑战 + 全服排行榜**：`dailyKey()`（本地日期 YYYY-MM-DD）+ `seedFromKey()` + `mulberry32()` 可复现随机；play() 里选「每日挑战」后把 Math.random 临时换成种子随机、职业/元素也按种子定，finally 还原；每日模式禁存档/读档/转生（公平）；结束时 `submitDaily()` 传成绩、`openLeaderboard()` 看榜；主菜单「排行」按钮（key R）。后端 POST /api/daily/score（每人每天只留最高层数）与 GET /api/daily/leaderboard?day=。
  - **图鉴/成就扩展**：新成就 codex_half/codex_all（奖励攻+5）/gear_all（血上限+20）/reborn；`ACHIEVEMENTS` 条目可带 `reward(p)`+`rewardText`，`checkAchievements` 解锁时执行。
  - **二周目（转生后）**：`CURRENT_PRESTIGE` 全局（开局/读档/转生时更新）；spawn 里 prestige≥1 有 22% 抽 `PRESTIGE_MONSTERS`（深渊魔裔/混沌骑士）；第 10/20… 层首领换成「隐藏首领·深渊君主」（血×1.3 攻×1.2，必掉传说 `monster.hidden`）。
  - **存档槽增强 + 自动存档**：slotSummaries 显示职业名和「第N世」；play() 里 `lastSaveSlot` 记住手动存/读的槽，之后每下一层 `advance` 完自动 saveToCloud。
  - **手机端美化**：index.html 加 `body::before` 漂浮光尘动画 + `button:active` 按压缩放；flash() 里 `navigator.vibrate` 震动反馈（纯触觉，不发声）。
  - **种子系统（2026-12-21 追加）**：每局都由种子驱动——普通局 `randomSeed()` 随机 6 位种子（SEED_CHARS 去掉 I/O/0/1），每日挑战用日期当种子；play() 里用 `mulberry32(seedFromKey(seed))` 临时接管 Math.random（finally 还原），`player.seed` 显示在冒险/结局界面（不进存档）。开局选「种子模式」(key G) → `askSeedInput()`（浏览器 prompt；测试环境无 prompt 就随机）→ 回到职业选择，输入种子可重玩同一条走势。APK 的 MainActivity 加了 WebChromeClient.onJsPrompt（WebView 默认不弹 prompt，用 AlertDialog+EditText），否则 APP 里种子模式只能随机。
  - **2026-12-21 v2.1 内容包**：新事件「赌徒的骰子」`gambler()`（押 20+depth*5 金，五五开翻倍或归零；接入 advance 左/右路线，balance pick 有「不赌」分支）；宠物升级 `petGainKill()`（victory 里调用，每 5 杀升 1 级最高 5 级，伤害/回血按等级涨，companionRow 显示 Lv）；新怪「史莱姆王」（split+regen，怪物池 20 只）。
  - **版本号 v2.1**：`game.js` 的 `GAME_VERSION = "2.1"`（职业选择界面底部显示）、index.html 登录页标题「地牢 v2.0」、manifest.json `"version": "2.0"`、APK `--version-code 2 --version-name 2.0`（build.sh）。以后每次大更新记得前后三处一起升。
  - 测试：verify.mjs 39 条、verify-game.mjs 95 条全过；balance 12 局平均 12 层。备份 *.bak-v4-20261221、game.js.bak-seed-20261221、game.js.bak-v21-20261221。

- **2026-12-23 v2.2「老样子全都要」更新（五件套）**：
  - **第 6 职业·武僧**（monk，GOLD，修行念珠+武僧绑腿）：底子 55 血/7 攻/2 防/18% 暴/10% 闪，成长 13/2/1；特色**连击**——普攻命中后按 `comboOf(p)`（底子 25%，铁拳天赋 +10%，封顶 60%）追加一记 0.6 倍快拳（各自判暴，不叠连击）。专属天赋：铁拳（攻+4 连击+10%）/禅心（血+20 闪+8%）。PLAYABLE 6 个，cls 天赋 12 个。
  - **新词条 2 条 + 圣光套**：`critdmg` 暴伤（10~30%，暴击倍率 = 2 + 暴伤，`critMultOf()`）、`elemdmg` 元素伤害（5~15%，所有攻击额外乘区，`elemBonusOf()`）。新武器圣光战锤(16)/新护甲圣光铠甲(12)，凑齐激活**圣光套**（暴伤+30% 元素伤害+10%）。普攻/重击/二连击/连锁闪电/大招/元素爆发全接上。状态栏 companionRow 显示暴伤/元素伤害。
  - **新怪 2 只（怪物池 22 只）**：噬魔蝙蝠（manaLeech：打中你吸 2 点能量，大招攒不起来）、巢穴蛛后（summon：每 3 回合召小蜘蛛，最多 2 只，每只每回合咬 0.35×atk）。monsterTrait 加「噬能吸蓝/召唤蛛群」标签。
  - **新事件 2 个**：限时商人 `timedMerchant()`（左路 6%/右路 8%，只卖一件保底史诗/深层概率传说，七折；balance pick 有「太贵了，不要」分支）；祭坛升级 `altarSacrifice()`（deepAltar 第 4 选项：烧背包一件装备 → `elem_bonus` +8% 本局永久，可叠加）。
  - **技能树第 8 层（登峰层）**：灭世一击（worldend：3.5 倍无视护甲+吃元素克制，cd7）、永恒之躯（eternal：血+80 防+5 吸血+10%）、连锁闪电（chainlight：3×0.9 倍各自判暴，cd4）。SKILL_TIERS 8 层，约 8 级走完。
  - **存档**：SAVE_FIELDS + crit_dmg/elem_bonus/combo（小数），loadFromCloud 补 0 兜老档。
  - **版本号 v2.2**：GAME_VERSION/index.html/manifest.json/build.sh（--version-code 4 --version-name 2.2）四处已同步。
  - 测试：verify.mjs 39 条、verify-game.mjs 103 条全过；balance 15 局平均 10.67 层最深 23。备份 game.js.bak-v21-20261223。
  - **2026-12-29 v2.3「圣物·魔晶·生态区·战报」四合一大更新**：
    - **圣物系统**：`RELICS`（8 种：不死鸟羽毛/贪婪沙漏/元素棱镜/血族獠牙/永恒磨刀石/玄武盾核/幸运金币/狂战之心），击败首领后 `chooseRelic()` 三选一，不占格子不掉耐久本局永久有效；`hurtPlayer()` 统一接管玄武减伤 10% + 不死鸟挡死 1 次 + 生态区承伤倍率。
    - **分解修耐久与重铸**：背包加「分解」`disassembleFromBag()`（按品质得 1/3/6/12 魔晶 `shards`）、「修耐久（2魔晶）」`repairEquipped()`（回满身上装备耐久）；铁匠铺加 [5]「魔晶重铸」（花 5 魔晶重摇武器词条）。
    - **地牢生态区**：`BIOMES` / `biomeOf(depth)` 每 5 层换规则与边框色——潮湿石窟(1-5)、毒雾沼泽(6-10 回血-20% 吸血+5%)、熔岩地核(11-15 火系×1.3)、虚空深渊(16+ 暴击+10% 双方×1.15 金币+25%)。
    - **战绩分享卡**：`buildShareCard()` / `copyShareCard()`，结局 `ending`/`farewell` 加「复制战报」（含职业/层数/装备/圣物/种子/网址，点一次后隐藏避免随机脚本卡死）。
    - **存档与版本号**：SAVE_FIELDS + relics/shards/relic_flags，loadFromCloud 补默认；版本号四处同步 **2.3**（build.sh versionCode 5）。测试 verify-game 108 条、verify 39 条全过。

## 代码地图（想改哪里看哪）

- **颜色**：`END/RED/GOLD/…` 常量 + `CLASS_OF` 映射 + `toHtml()` 把颜色码转成 `<span>`。`rainbow()` 给单字上彩虹色。
- **画屏**：`show(rows, color)`；`rows` 里放 `SEP` 画一条横线。
- **等按钮**：`ask(choices)` 返回被点的 key。**所有"输入"都走它**，它是 Python `input()` 的替身（Promise 撑住同步写法）。注销靠 `QuitGame` 异常穿透。
- **主循环**：`play()`；开局先 `await chooseClass()`，然后内层 while 走 前进/背包/休息/商店/存档…。
- **战斗**：`fight()` 是回合循环；玩家出手 `playerStrike()`（含重击）和 `useSkill()`，怪物出手 `monsterStrike()`。数值统一走 `damageOf(attack, defense)`。
- **装备**：`randomItem()` 造、`itemRows()`/`gearWrap()` 显示、`compareTag()` 对比、`wearGear()` 每场磨耐久、`durabilityOf()` 给老档补耐久字段。
- **职业**：`CLASSES` / `PLAYABLE` / `classOf(p)` / `starterGear(cls)`。
- **技能**：`SKILL_TIERS`（六层三选一）/ `SKILL_BY_KEY` / `hasSkill()` / `openSkills()` / `skillChoices()` / `useSkill()`；点数存在 `player.points`。
- **存档**：`playerToSave()` 按 `SAVE_FIELDS` 挑字段 → `saveToCloud()` / `loadFromCloud()`（读档用 `Object.assign(newPlayer(), saved)` 兜老档）。

## 存档字段（加玩家属性必须同步这里）

`SAVE_FIELDS` = level, max_hp, hp, atk, defense, gold, xp, kills, depth, weapon, armor, bag, crit, lifesteal, dodge, talents, cls, skills, points, achievements, best_depth, pet, prestige, seen_monsters, seen_items, element, crit_dmg, elem_bonus, combo, relics, shards, relic_flags

- **漏加进去 → 这个属性存不上，一读档就丢。** 加了新字段记得也在这里添一笔。
- 后端存的是**一整段 JSON blob**（`JSON.stringify(body.data)`），不做字段白名单，所以加字段**不用改数据库表**。
- 装备上的字段（`durability`/`max_durability`/`perfect`/`affixes`）跟着 blob 一起走，老档缺了由 `durabilityOf()` 之类就地补默认，不会坏档。

## 改代码的坑

- `game.js` 里颜色码是**六个字符的转义文本**（`[91m` 这种），不是真 ESC 字节。用 Edit 工具改含这些的行会失败，得写一次性 Python 脚本、用 `chr(92)` 拼反斜杠做定点替换。
- 这台手机 `git push` 连不上 github.com（超时），但 api.github.com 通。**上线只用 `gh api` 的 Contents API 推**，推完用 `git hash-object <文件>` 比对返回的 `.content.sha` 确认没推错。本地 git 仓库是旧的，别指望它。
  - 别用 `git add .` 一把梭：本地一堆没同步的改动会被卷进去。
  - 改了几个文件就推几个（game.js、index.html 各推一次）。
- `verify-game.mjs` 会**随机点按钮**把游戏跑 1500 步。所以新增的屏幕必须保证"总能点得动、不会卡死"，否则测试会超时。它还会检查画面里不出现 `undefined`/`NaN`。
- `balance.mjs` 是「电脑自己玩 N 局」测难度的（`node balance.mjs 100`）。
  - 它那个 300 秒兜底定时器**必须 clearTimeout**，不然 node 看起来像卡死。
  - 第三个参数写职业名就只跑那个职业：`node balance.mjs 20 刺客`（不写就每局随机）。**20 局就够，40 局很可能 200 秒跑不完还会烫手。**
  - 它按按钮是"看标签认屏幕"的，**新增屏幕要在 `pick()` 里加一条分支**，否则会掉进最后那个 `pending[0]` 兜底、永远选第一个。
  - 结局那一行现在前面带职业名，所以判定要用 `includes("倒在 第 ")`，不能用 `startsWith`。
- grep 在这台手机上坏了（`-G` 报错），搜代码用 `python3 -c`。

## 常用命令

- `node verify-game.mjs` — 造假网页把游戏跑 1500 步 + 接真后端，40 条检查。
- `node verify.mjs` — 后端 4 接口 32 条检查。
- `node balance.mjs 20` — 测难度（20 局，别更多，别反复跑）。
- 上线单个文件：
  `gh api -X PUT /repos/a123mm/dungeon-web/contents/<文件> -f message="..." -f content="$(base64 -w0 <文件>)" -f sha=<旧sha>`
  （旧 sha 用 `gh api /repos/a123mm/dungeon-web/contents/<文件> --jq '.sha'` 取。）
