// ============================================================================
// 地牢 —— 网页版。是从 ~/dungeon.py 一行一行搬过来的，规则完全一样。
//
// 只改了三件事：
//   1. 终端里的颜色码（\033[91m 这种）浏览器不认 —— 最后统一转成 <span class="red">
//   2. Python 的 input() 等键盘 → 改成等按钮被点（用 Promise）
//   3. 存档从手机本地文件 → 改成存在云上（/api/save、/api/load）
//
// 所以下面的函数名和 Python 那份是一一对应的，想对照着改很容易。
// 只有"难度数字"后来单独调过一次（2026-09-20，玩家说太难），跟 Python 那份不再相同。
// 2026-09-23 又加了：怪物池扩充、变异怪、装备耐久度/极品/金装，Python 那份没有这些。
// ============================================================================


// ===== 一、颜色（和 Python 里那套 ANSI 码一模一样）=====
const END = "\u001b[0m", BOLD = "\u001b[1m", DIM = "\u001b[2m";
const RED = "\u001b[91m", GREEN = "\u001b[92m", GOLD = "\u001b[93m", BLUE = "\u001b[94m";
const PURPLE = "\u001b[95m", CYAN = "\u001b[96m", GREY = "\u001b[90m";
const WHITE = "\u001b[97m";   // 亮白，给「普通」品质的装备用

const GAME_VERSION = "2.3";   // 版本号（和 APK 的 versionName 一致）
const BAG_LIMIT = 12;      // 背包上限
const SAVE_SLOTS = 3;      // 存档槽位数
const SEP = {};            // 行列表里放一个 SEP，就画一条横线

let SPEED = 1;             // 节奏倍率，点「快进」会变成 0.15

const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000 * SPEED));
const pause = sleep;


// ===== 二、画图 =====
//
// Python 版是在终端里"数格子"对齐的（中文占 2 格、英文占 1 格，再补空格）。
// 浏览器里不能这么干：手机上 █ 和 ═ 这些符号会掉进中文字体里、宽度翻倍，框子立刻歪掉。
// 所以这里把边框交给 CSS 的 border、血条交给 CSS 的百分比宽度，什么字体都不会错位。

/**
 * 血量条。用 CSS 画的：外面一个浅色空槽，里面一条按百分比上色的实心条。
 * 宽度写 20ch —— ch 是"一个数字的宽度"，在等宽字体里就是 20 个字符宽，
 * 看起来和原来 [████████░░░░] 一样，但不怕字体问题。
 */
function bar(current, top, width = 20, color = RED) {
  const percent = top <= 0 ? 0 : Math.max(0, Math.min(100, Math.round(current / top * 100)));
  return '<span class="bar ' + classNameOf(color) + '" style="width:' + width + 'ch">' +
         '<i style="width:' + percent + '%"></i></span> ' +
         String(percent).padStart(3) + "%";
}

// 颜色码 → CSS 类名。null 表示"重置颜色"。
/** 拿到颜色码对应的类名；万一是空值就用默认的绿色。 */
function classNameOf(color) {
  return CLASS_OF[color] || "green";
}

const CLASS_OF = {
  "\u001b[0m": null, "\u001b[1m": "bold", "\u001b[2m": "dim",
  "\u001b[91m": "red", "\u001b[92m": "green", "\u001b[93m": "gold", "\u001b[94m": "blue",
  "\u001b[95m": "purple", "\u001b[96m": "cyan", "\u001b[90m": "grey", "\u001b[97m": "white",
};

/**
 * 把带颜色码的文本转成 HTML。
 * 用一个"栈"记住当前开着哪些标签，遇到重置码就把开着的全部关掉——
 * 这样 {BOLD}{RED}文字{END} 也能正确闭合。
 */
function toHtml(text) {
  let out = "";
  const open = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === "\u001b") {
      const stop = text.indexOf("m", i);
      const code = stop < 0 ? text.slice(i) : text.slice(i, stop + 1);
      i = stop < 0 ? text.length : stop + 1;
      const cls = CLASS_OF[code];
      if (!cls) {
        while (open.length) { out += "</span>"; open.pop(); }
      } else {
        out += '<span class="' + cls + '">';
        open.push(cls);
      }
      continue;
    }
    out += text[i];
    i += 1;
  }
  while (open.length) { out += "</span>"; open.pop(); }
  return out;
}


// ===== 三、数据 =====
const WEAPONS = [["铁剑", 3], ["精灵匕首", 5], ["秘银战斧", 8], ["暗影狼牙", 10], ["龙牙巨剑", 12], ["龙鳞战斧", 14], ["圣光战锤", 16]];
const ARMORS = [["皮甲", 2], ["锁子甲", 4], ["秘银胸甲", 7], ["暗影披风", 8], ["龙鳞胸甲", 10], ["圣光铠甲", 12]];
const POTIONS = [["回血药水", 25], ["大回血药水", 60]];
// 怪物池。名字, 生命, 攻击, 战利品基数；后面几个是"特长"（没写就是普通怪）：
//   dodge  闪避率，打它有这么多概率挥空
//   pierce 无视防御，你的护甲对它没用
//   boom   残血自爆，血掉到三成以下就抱着你一起炸
//   regen  每回合自己回血（比例是最大生命的几分之几）
//   armor  护甲倍率：石头做的家伙特别硬
//   thorns 反伤比例：打它会被骨刺扎回来
//   seeker 法术锁定：你的闪避对它无效
//   split  分裂：被打死时裂成两只更小的（只裂一次）
//   flee   会逃跑：每回合有概率溜走，但金币和掉落特别肥
//   mirror 镜像：每回合把攻击抬到跟你一样高，逼你速战速决
//   curse  诅咒：打中你时挂上持续掉血，战后才会好
//   manaLeech 噬能：打中你时吸走 2 点能量（大招攒不起来）
//   summon 召唤：每 3 回合叫一只小蜘蛛助阵（最多 2 只）
// 表里的顺序 = 解锁顺序：越靠后越强，只有下得更深才会碰见。
const MONSTERS = [
  { name: "洞穴鼠",   hp: 10, atk: 4,  reward: 6 },
  { name: "毒蜘蛛",   hp: 12, atk: 5,  reward: 8,  dodge: 0.35 },
  { name: "史莱姆",   hp: 16, atk: 5,  reward: 9 },
  { name: "骷髅兵",   hp: 22, atk: 7,  reward: 13 },
  { name: "幽灵",     hp: 18, atk: 8,  reward: 14, pierce: true },
  { name: "苦力怕",   hp: 26, atk: 8,  reward: 20, boom: true },
  { name: "女巫",     hp: 24, atk: 7,  reward: 20, regen: 0.12 },
  { name: "僵尸",     hp: 40, atk: 10, reward: 18 },
  { name: "石像鬼",   hp: 34, atk: 11, reward: 22, armor: 1.8 },
  { name: "暗影狼",   hp: 42, atk: 13, reward: 26 },
  { name: "地牢领主", hp: 62, atk: 17, reward: 40 },
  { name: "深渊法师", hp: 30, atk: 16, reward: 30, seeker: true },
  { name: "骸骨骑士", hp: 48, atk: 14, reward: 30, thorns: 0.25 },
  { name: "分裂史莱姆", hp: 44, atk: 9,  reward: 24, split: true },
  { name: "宝藏哥布林", hp: 30, atk: 6,  reward: 60, flee: 0.35, dodge: 0.2 },
  { name: "镜像魔",   hp: 55, atk: 12, reward: 34, mirror: true },
  { name: "诅咒术士", hp: 46, atk: 13, reward: 32, curse: true, seeker: true },
  { name: "幽灵王",   hp: 52, atk: 13, reward: 34, pierce: true, reborn: true },
  { name: "盗宝贼",   hp: 36, atk: 10, reward: 28, thief: true, dodge: 0.2 },
  { name: "史莱姆王", hp: 60, atk: 12, reward: 38, split: true, regen: 0.08 },
  { name: "噬魔蝙蝠", hp: 44, atk: 14, reward: 34, manaLeech: true, dodge: 0.15 },
  { name: "巢穴蛛后", hp: 66, atk: 13, reward: 42, summon: true },
];

// ===== 稀有度（装备的颜色）=====
// 普通=白、稀有=蓝、史诗=紫、传说=金。越稀有：基础数值越高、词条越多、也越耐用。
//   affixes    = 词条条数的范围 [最少, 最多]
//   durability = 这件装备能撑几场战斗
// 「传说」（金装）只有第 15 层往下的首领才掉，平时摇不出来。
const RARITIES = {
  common:    { name: "普通", color: "\u001b[97m",  mult: 1.0, affixes: [0, 0], durability: 8 },
  rare:      { name: "稀有", color: "\u001b[94m",   mult: 1.4, affixes: [1, 1], durability: 12 },
  epic:      { name: "史诗", color: "\u001b[95m", mult: 1.8, affixes: [1, 2], durability: 18 },
  legendary: { name: "传说", color: "\u001b[93m",   mult: 2.2, affixes: [2, 3], durability: 26 },
};

// 同一档品质里也分好坏：基础值在这个范围里摇。
// 摇到离上限只差一点点，就算「极品」，列表里会标个星。
const ROLL_MIN = 0.8, ROLL_MAX = 1.25, ROLL_PERFECT = 0.03;

// ===== 词条 =====
// 装备上除"基础值"以外的额外属性。roll() 是这条词条能摇出多少，unit 是显示时加不加 %。
const AFFIXES = {
  atk:   { name: "攻击",   unit: "",  roll: () => 1 + Math.floor(Math.random() * 3) },
  def:   { name: "防御",   unit: "",  roll: () => 1 + Math.floor(Math.random() * 2) },
  crit:  { name: "暴击率", unit: "%", roll: () => 5 + Math.floor(Math.random() * 11) },
  steal: { name: "吸血",   unit: "%", roll: () => 3 + Math.floor(Math.random() * 8) },
  dodge: { name: "闪避",   unit: "%", roll: () => 3 + Math.floor(Math.random() * 6) },
  // 破甲：打怪时按比例无视它的护甲，配合按比例减伤的新公式用
  pierce: { name: "破甲",  unit: "%", roll: () => 10 + Math.floor(Math.random() * 11) },
  // v2.2 新词条：暴伤把暴击从 2 倍往上抬；元素伤害给所有攻击附一层额外倍率
  critdmg: { name: "暴伤", unit: "%", roll: () => 10 + Math.floor(Math.random() * 21) },
  elemdmg: { name: "元素伤害", unit: "%", roll: () => 5 + Math.floor(Math.random() * 11) },
};
const AFFIX_KEYS = Object.keys(AFFIXES);

// ===== 套装（武器 + 护甲 同系列就触发额外加成）=====
// 按装备的"基础名"分系列：凑齐一套（武器和护甲各一件同系列）就点亮套装效果。
// 加成是"穿着时实时生效"的，不写进存档数值——换掉一件就立刻失效，老存档也不受影响。
const ITEM_SET = {
  "精灵匕首": "shadow", "暗影狼牙": "shadow", "暗影披风": "shadow",
  "龙牙巨剑": "dragon", "龙鳞战斧": "dragon", "龙鳞胸甲": "dragon",
  "秘银战斧": "mithril", "秘银胸甲": "mithril", "秘银护腕": "mithril",
  "圣光战锤": "holy", "圣光铠甲": "holy",
};
const SETS = {
  shadow:  { name: "暗影", color: PURPLE, bonus: { crit: 0.15, dodge: 0.10 }, text: "暴击 +15%  闪避 +10%" },
  dragon:  { name: "龙鳞", color: RED,    bonus: { atk: 6, def: 3 },          text: "攻击 +6  防御 +3" },
  mithril: { name: "秘银", color: CYAN,   bonus: { def: 4, steal: 0.10 },     text: "防御 +4  吸血 +10%" },
  holy:    { name: "圣光", color: GOLD,   bonus: { critdmg: 30, elemdmg: 10 }, text: "暴伤 +30%  元素伤害 +10%" },
};
const setOfItem = (item) => (item && ITEM_SET[item.name]) || null;

/** 当前穿着的武器+护甲凑齐了哪套？没凑齐返回 null。 */
function activeSet(player) {
  const w = setOfItem(player.weapon);
  const a = setOfItem(player.armor);
  return w && w === a ? SETS[w] : null;
}

/** 套装给某条属性加了多少（crit/dodge/steal 是小数，atk/def 是整数）。 */
function setBonus(player, key) {
  const set = activeSet(player);
  return set ? (set.bonus[key] || 0) : 0;
}

/** 一条词条写成文字，例：暴击率 +12% */
function affixText(affix) {
  const info = AFFIXES[affix.key];
  return info.name + " +" + affix.value + info.unit;
}

// ===== 天赋（升级时三选一）=====
// run 就是"选了以后马上生效"的那点改动；key 记进存档，好在状态栏里列出来。
const TALENTS = [
  { key: "hp",    name: "体魄", text: "生命上限 +15",        run: (p) => { p.max_hp += 15; p.hp = Math.min(p.max_hp, p.hp + 15); } },
  { key: "atk",   name: "力量", text: "攻击 +3",            run: (p) => { p.atk += 3; } },
  { key: "def",   name: "铁壁", text: "防御 +2",            run: (p) => { p.defense += 2; } },
  { key: "crit",  name: "致命", text: "暴击率 +15%",        run: (p) => { p.crit += 0.15; } },
  { key: "steal", name: "吸血", text: "攻击时吸回 10% 伤害", run: (p) => { p.lifesteal += 0.10; } },
  { key: "dodge", name: "身法", text: "闪避 +10%",          run: (p) => { p.dodge += 0.10; } },
  // 下面十个带 cls 的是职业专属：只有本职业升级抽天赋时才会看到（每个职业两个）
  { key: "guard",  name: "重甲",     cls: "warrior", text: "防御 +3",            run: (p) => { p.defense += 3; } },
  { key: "vigor",  name: "不屈",     cls: "warrior", text: "生命上限 +25",       run: (p) => { p.max_hp += 25; p.hp = Math.min(p.max_hp, p.hp + 25); } },
  { key: "shadow", name: "影袭",     cls: "rogue",   text: "闪避 +15%",          run: (p) => { p.dodge += 0.15; } },
  { key: "deadly", name: "致命一击", cls: "rogue",   text: "暴击率 +20%",        run: (p) => { p.crit += 0.20; } },
  { key: "arcane", name: "奥术",     cls: "mage",    text: "攻击 +5",            run: (p) => { p.atk += 5; } },
  { key: "drain",  name: "汲取",     cls: "mage",    text: "吸血 +15%",          run: (p) => { p.lifesteal += 0.15; } },
  { key: "sharp",  name: "锐眼",     cls: "ranger",  text: "暴击率 +15%",        run: (p) => { p.crit += 0.15; } },
  { key: "swift",  name: "疾风",     cls: "ranger",  text: "闪避 +12%",          run: (p) => { p.dodge += 0.12; } },
  { key: "necro",  name: "亡者学识", cls: "necromancer", text: "攻击 +4，吸血 +8%", run: (p) => { p.atk += 4; p.lifesteal += 0.08; } },
  { key: "soulbind", name: "灵魂链接", cls: "necromancer", text: "生命上限 +18，防御 +1", run: (p) => { p.max_hp += 18; p.hp = Math.min(p.max_hp, p.hp + 18); p.defense += 1; } },
  { key: "ironfist", name: "铁拳", cls: "monk", text: "攻击 +4，连击触发率 +10%", run: (p) => { p.atk += 4; p.combo = Math.min(0.60, (p.combo || 0) + 0.10); } },
  { key: "zenbody", name: "禅心", cls: "monk", text: "生命上限 +20，闪避 +8%", run: (p) => { p.max_hp += 20; p.hp = Math.min(p.max_hp, p.hp + 20); p.dodge += 0.08; } },
];
const TALENT_NAME = {};
for (const talent of TALENTS) TALENT_NAME[talent.key] = talent.name;


// ===== 职业（开局三选一）=====
// 一个职业决定四件事：
//   max_hp/atk/defense/crit/dodge  开局的底子
//   growth   每升一级各涨多少（战士越打越肉，法师越打越疼）
//   start    开局白送的装备
//   cls      专属天赋（写在 TALENTS 里，标了 cls 的那几个）
//
// 「冒险者」不是能选的职业，是给老存档用的：以前存的档没有 cls 这个字段，
// 读进来就当成冒险者，底子数值和成长速度跟改版前完全一样，不会把老档弄坏。
const CLASSES = {
  classic: {
    name: "冒险者", tag: "老存档", color: GREY,
    max_hp: 50, atk: 6, defense: 2, crit: 0.15, dodge: 0,
    growth: { hp: 14, atk: 2, def: 1 },
    start: {},
  },
  warrior: {
    name: "战士", tag: "高血高防", color: RED,
    max_hp: 68, atk: 6, defense: 3, crit: 0.08, dodge: 0,
    growth: { hp: 18, atk: 1, def: 2 },
    start: { weapon: ["铁剑", 3], armor: ["皮甲", 2] },
  },
  rogue: {
    name: "刺客", tag: "高暴击高闪避", color: PURPLE,
    max_hp: 42, atk: 6, defense: 2, crit: 0.40, dodge: 0.15,
    growth: { hp: 10, atk: 3, def: 1 },
    start: { weapon: ["精灵匕首", 5] },
  },
  mage: {
    name: "法师", tag: "高攻低血", color: BLUE,
    max_hp: 38, atk: 13, defense: 1, crit: 0.12, dodge: 0.05,
    growth: { hp: 8, atk: 3, def: 0 },
    start: { weapon: ["橡木法杖", 6] },
  },
  ranger: {
    name: "游侠", tag: "远程连射·高机动", color: GREEN,
    max_hp: 44, atk: 8, defense: 2, crit: 0.25, dodge: 0.12,
    growth: { hp: 10, atk: 3, def: 1 },
    start: { weapon: ["橡木长弓", 5] },
  },
  necromancer: {
    name: "死灵法师", tag: "召唤骷髅·吸血", color: PURPLE,
    max_hp: 40, atk: 9, defense: 1, crit: 0.10, dodge: 0.05,
    growth: { hp: 9, atk: 3, def: 1 },
    start: { weapon: ["骨杖", 5] },
    pet: "skeleton",              // 死灵法师开局带一只骷髅仆从
  },
  monk: {
    name: "武僧", tag: "拳风连击·越打越顺", color: GOLD,
    max_hp: 55, atk: 7, defense: 2, crit: 0.18, dodge: 0.10,
    growth: { hp: 13, atk: 2, def: 1 },
    start: { weapon: ["修行念珠", 4], armor: ["武僧绑腿", 2] },
    combo: 0.25,                  // 普攻命中后 25% 概率追加一记 0.6 倍的连击
  },
};
const PLAYABLE = ["warrior", "rogue", "mage", "ranger", "necromancer", "monk"];   // 开局能选的六个（冒险者不算）

/** 拿到玩家所属职业的那份资料；老存档没有 cls 就按冒险者算。 */
const classOf = (player) => CLASSES[player.cls] || CLASSES.classic;

// ===== 技能树（花技能点点亮的主动/被动技能）=====
// 跟「升级天赋三选一」的分工：
//   天赋 = 升级时随机抽三个，白送，纯被动加成
//   技能 = 自己挑，花技能点，有主动技能（战斗里多出按钮）
//
// 一共八层（第 7、8 层是终极层），每层三个技能三选一：点亮了其中一个，另外两个这一局就放弃了。
// 必须逐层往下点（点了第一层才能点第二层），所以一局最多学八个、花八点。
// 升级给 1 点，所以大约 8 级能把树走完。
const SKILL_TIERS = [
  [
    { key: "smash", name: "强力打击", kind: "active", cooldown: 2,
      text: "1.6 倍攻击，必中（高闪避的怪也躲不掉）" },
    { key: "tough", name: "坚韧", kind: "passive",
      text: "生命上限 +20，防御 +1",
      run: (p) => { p.max_hp += 20; p.hp = Math.min(p.max_hp, p.hp + 20); p.defense += 1; } },
    { key: "thrust", name: "突刺", kind: "active", cooldown: 2,
      text: "1.3 倍攻击，冷却短，适合稳扎稳打" },
  ],
  [
    { key: "double", name: "二连击", kind: "active", cooldown: 3,
      text: "连打两下，每下 0.7 倍攻击（各自判定暴击）" },
    { key: "aura", name: "吸血光环", kind: "passive",
      text: "每回合自动回 3% 生命上限" },
    { key: "eagle", name: "鹰眼", kind: "passive",
      text: "暴击率 +10%，闪避 +5%",
      run: (p) => { p.crit += 0.10; p.dodge += 0.05; } },
  ],
  [
    { key: "execute", name: "斩杀", kind: "active", cooldown: 4,
      text: "敌人血量低于 35% 时直接处决，否则只造成 1.2 倍伤害" },
    { key: "warspirit", name: "战意", kind: "passive",
      text: "攻击 +5，暴击率 +10%",
      run: (p) => { p.atk += 5; p.crit += 0.10; } },
    { key: "thunder", name: "雷霆一击", kind: "active", cooldown: 5,
      text: "2.2 倍攻击，冷却长，留给硬仗" },
  ],
  [
    { key: "shatter", name: "碎甲重击", kind: "active", cooldown: 4,
      text: "1.8 倍攻击，无视全部护甲（破甲流的终点）" },
    { key: "resolve", name: "不屈意志", kind: "passive",
      text: "生命上限 +25，防御 +2",
      run: (p) => { p.max_hp += 25; p.hp = Math.min(p.max_hp, p.hp + 25); p.defense += 2; } },
    { key: "leech", name: "生命汲取", kind: "passive",
      text: "吸血 +12%，生命上限 +10",
      run: (p) => { p.lifesteal += 0.12; p.max_hp += 10; p.hp = Math.min(p.max_hp, p.hp + 10); } },
  ],
  [
    { key: "gale", name: "狂风斩", kind: "active", cooldown: 3, mult: 1.5,
      text: "1.5 倍攻击，冷却 3 回合，稳定输出" },
    { key: "bulwark", name: "铁壁", kind: "passive",
      text: "防御 +4",
      run: (p) => { p.defense += 4; } },
    { key: "frenzy", name: "狂暴", kind: "passive",
      text: "攻击 +7，暴击率 +5%",
      run: (p) => { p.atk += 7; p.crit += 0.05; } },
  ],
  [
    { key: "annihilate", name: "灭杀", kind: "active", cooldown: 6, mult: 2.8, ignoreDef: true,
      text: "2.8 倍攻击，无视全部护甲，冷却 6 回合" },
    { key: "immortal", name: "不朽", kind: "passive",
      text: "生命上限 +40，防御 +3",
      run: (p) => { p.max_hp += 40; p.hp = Math.min(p.max_hp, p.hp + 40); p.defense += 3; } },
    { key: "bloodthirst", name: "嗜血", kind: "passive",
      text: "吸血 +15%",
      run: (p) => { p.lifesteal += 0.15; } },
  ],
  [
    // 第 7 层·终极层：技能树走到头的大招三选一
    { key: "timestop", name: "时之停滞", kind: "active", cooldown: 6,
      text: "1.5 倍攻击，并让怪物下回合无法行动" },
    { key: "lifespring", name: "生命洪流", kind: "passive",
      text: "生命上限 +60，防御 +4",
      run: (p) => { p.max_hp += 60; p.hp = Math.min(p.max_hp, p.hp + 60); p.defense += 4; } },
    { key: "elementburst", name: "元素爆发", kind: "active", cooldown: 5, mult: 2.4, elemBoost: true,
      text: "2.4 倍攻击，若克制怪物元素伤害再 ×1.5" },
  ],
  [
    // 第 8 层·登峰层（v2.2）：技能树再往下一层，真正的大招三选一
    { key: "worldend", name: "灭世一击", kind: "active", cooldown: 7, mult: 3.5, ignoreDef: true, elemBoost: true,
      text: "3.5 倍攻击，无视护甲，克制元素再乘克制倍率" },
    { key: "eternal", name: "永恒之躯", kind: "passive",
      text: "生命上限 +80，防御 +5，吸血 +10%",
      run: (p) => { p.max_hp += 80; p.hp = Math.min(p.max_hp, p.hp + 80); p.defense += 5; p.lifesteal += 0.10; } },
    { key: "chainlight", name: "连锁闪电", kind: "active", cooldown: 4,
      text: "连劈三下，每下 0.9 倍攻击（各自判定暴击）" },
  ],
];

/** 技能 key → 技能本身，战斗和技能树里都要按 key 找回来。 */
const SKILL_BY_KEY = {};
for (const tier of SKILL_TIERS) for (const skill of tier) SKILL_BY_KEY[skill.key] = skill;

/** 这个角色学过某个技能没有。（老存档没有 skills 字段，当空数组看） */
const hasSkill = (player, key) => (player.skills || []).includes(key);

const SAVE_FIELDS = ["level", "max_hp", "hp", "atk", "defense",
                     "gold", "xp", "kills", "depth", "weapon", "armor", "bag",
                     "crit", "lifesteal", "dodge", "talents", "cls",
                     "skills", "points", "achievements", "best_depth",
                     "pet", "prestige", "seen_monsters", "seen_items", "element",
                     "crit_dmg", "elem_bonus", "combo",
                     "relics", "shards", "relic_flags"];   // v2.3：圣物/魔晶/圣物触发标记

// ===== 元素克制（火/冰/雷）=====
// 玩家开局选一个元素亲和；怪物也有元素。打克制元素 ×1.5，被克 ×0.7，同系或无关 ×1。
// 火克雷、雷克冰、冰克火（循环克制）。
const ELEMENTS = {
  fire:     { name: "火", color: RED,    beats: "lightning" },
  ice:      { name: "冰", color: CYAN,   beats: "fire" },
  lightning:{ name: "雷", color: GOLD,   beats: "ice" },
};
const ELEMENT_KEYS = Object.keys(ELEMENTS);
/** 玩家元素打怪物元素的倍率。 */
function elementMult(playerElement, monsterElement, player) {
  if (!playerElement || !monsterElement) return 1;
  if (ELEMENTS[playerElement] && ELEMENTS[playerElement].beats === monsterElement) {
    return (player && hasRelic(player, "prism")) ? 2.1 : 1.5;
  }
  if (ELEMENTS[monsterElement] && ELEMENTS[monsterElement].beats === playerElement) return 0.7;
  return 1;
}
/** 攻击时用哪个元素：武器附魔优先，没附魔就用玩家自己的元素亲和。 */
const attackElement = (player) => (player.weapon && player.weapon.enchant) || player.element;

// ===== 宠物（地牢里救的小帮手，每回合帮砍一刀）=====
const PET_KINDS = {
  wolf:    { name: "小狼",   color: GREY,   text: "每回合帮砍一刀（你攻击的 35%）", mult: 0.35 },
  sprite:  { name: "小精灵", color: CYAN,   text: "每回合回你 3% 生命上限",          heal: 0.03 },
  drake:   { name: "幼龙",   color: RED,    text: "每回合喷火（你攻击的 50%）",      mult: 0.50 },
  skeleton:{ name: "骷髅仆从", color: GREY, text: "每回合帮砍一刀（你攻击的 30%），死灵法师专属", mult: 0.30 },
};

// ===== v2.3 圣物系统（打赢首领三选一，不占格子、不掉耐久、本局永久生效）=====
const RELICS = [
  { key: "phoenix",      name: "不死鸟羽毛", color: RED,    text: "挡住一次致命伤并回血 35%（本局限 1 次）" },
  { key: "hourglass",    name: "贪婪沙漏",   color: GOLD,   text: "金币获取 +40%，但怪物攻击 +15%" },
  { key: "prism",        name: "元素棱镜",   color: CYAN,   text: "元素克制倍率从 1.5 提升到 2.1" },
  { key: "vampire_fang", name: "血族獠牙",   color: PURPLE, text: "吸血 +8%，暴击时额外回 3 点生命" },
  { key: "whetstone",    name: "永恒磨刀石", color: GOLD,   text: "攻击 +4，耐久消耗有 50% 概率豁免" },
  { key: "shield_core",  name: "玄武盾核",   color: CYAN,   text: "受到伤害减少 10%（与防御叠加）" },
  { key: "lucky_coin",   name: "幸运金币",   color: GOLD,   text: "暴击率 +12%，闪避 +8%" },
  { key: "berserk_heart",name: "狂战之心",   color: RED,    text: "生命低于一半时，造成的伤害 +30%" },
];
const RELIC_BY_KEY = {};
for (const r of RELICS) RELIC_BY_KEY[r.key] = r;
const hasRelic = (p, key) => Array.isArray(p.relics) && p.relics.includes(key);

// ===== v2.3 地牢生态区（每 5 层换法则和边框色）=====
const BIOMES = [
  { min: 1,  max: 5,  key: "cave",  name: "潮湿石窟", color: CYAN,   desc: "普通的地下石窟" },
  { min: 6,  max: 10, key: "swamp", name: "毒雾沼泽", color: GREEN,  desc: "回血效果 -20%，吸血额外 +5%" },
  { min: 11, max: 15, key: "lava",  name: "熔岩地核", color: RED,    desc: "火系伤害 ×1.3" },
  { min: 16, max: 999,key: "void",  name: "虚空深渊", color: PURPLE, desc: "暴击 +10%，双方伤害 ×1.15，金币 +25%" },
];
function biomeOf(depth) {
  return BIOMES.find((b) => depth >= b.min && depth <= b.max) || BIOMES[0];
}


// ===== 转生（prestige）：到第 20 层可转生，重置但留永久加成 =====
const PRESTIGE_DEPTH = 20;
const prestigeBonus = (n) => ({ atk: n * 3, hp: n * 20, gold: n * 0.10 });  // 每转：攻+3 血+20 金币+10%

// ===== 成就（解锁称号，记进存档）=====
// check(p) 返回 true 就解锁；每个成就只解锁一次。best_depth 记这一局到过的最深层。
const ACHIEVEMENTS = [
  { key: "first_blood", name: "初出茅庐", text: "击败第一只怪物",     check: (p) => p.kills >= 1 },
  { key: "slayer",      name: "屠夫",     text: "累计击败 25 只怪物",  check: (p) => p.kills >= 25 },
  { key: "depth5",      name: "深入险境", text: "到达第 5 层",         check: (p) => (p.best_depth || p.depth) >= 5 },
  { key: "depth10",     name: "地牢行者", text: "到达第 10 层",        check: (p) => (p.best_depth || p.depth) >= 10 },
  { key: "depth15",     name: "深渊来客", text: "到达第 15 层",        check: (p) => (p.best_depth || p.depth) >= 15 },
  { key: "depth20",     name: "无底之人", text: "到达第 20 层",        check: (p) => (p.best_depth || p.depth) >= 20 },
  { key: "rich",        name: "腰缠万贯", text: "持有 1000 金币",      check: (p) => p.gold >= 1000 },
  { key: "level10",     name: "身经百战", text: "达到 10 级",          check: (p) => p.level >= 10 },
  { key: "set",         name: "套装大师", text: "激活任意一套套装",    check: (p) => !!activeSet(p) },
  { key: "legendary",   name: "传说收藏家", text: "拥有一件传说装备",  check: (p) => [p.weapon, p.armor, ...p.bag].some((i) => i && i.rarity === "legendary") },
  { key: "codex_half",  name: "图鉴达人", text: "怪物图鉴收集过半",   check: (p) => (p.seen_monsters || []).length >= Math.ceil(MONSTERS.length / 2) },
  { key: "codex_all",   name: "地牢百科全书", text: "集齐全部怪物图鉴", check: (p) => (p.seen_monsters || []).length >= MONSTERS.length,
    reward: (p) => { p.atk += 5; }, rewardText: "攻击永久 +5" },
  { key: "gear_all",    name: "装备收藏家", text: "见过全部装备",    check: (p) => (p.seen_items || []).length >= WEAPONS.length + ARMORS.length,
    reward: (p) => { p.max_hp += 20; p.hp += 20; }, rewardText: "生命上限永久 +20" },
  { key: "reborn",      name: "轮回者", text: "完成一次转生",        check: (p) => (p.prestige || 0) >= 1 },
];
const ACH_BY_KEY = {};
for (const a of ACHIEVEMENTS) ACH_BY_KEY[a.key] = a;

/** 检查有没有新成就解锁，解锁了就记下来并在日志里喊一声。 */
function checkAchievements(player, log) {
  if (!player.achievements) player.achievements = [];
  for (const a of ACHIEVEMENTS) {
    if (player.achievements.includes(a.key)) continue;
    if (a.check(player)) {
      player.achievements.push(a.key);
      add(log, GOLD + BOLD + "🏆 成就解锁「" + a.name + "」" + END + GREY + "——" + a.text + END);
      if (a.reward) {                    // 收集类成就带属性奖励
        a.reward(player);
        add(log, GOLD + "收集奖励：" + a.rewardText + "！" + END);
      }
      flash("white");
    }
  }
}

// ===== 图鉴：见过的怪 / 捡过的装备都点亮，集齐有奖励 =====
function recordSeen(player, monster, item) {
  if (!player.seen_monsters) player.seen_monsters = [];
  if (!player.seen_items) player.seen_items = [];
  if (monster) {
    const base = monster.name.replace(/^(狂暴的|变异的|发狂的|漆黑的|精英·|首领·)/, "");
    if (!player.seen_monsters.includes(base)) player.seen_monsters.push(base);
  }
  if (item && item.kind !== "potion" && !player.seen_items.includes(item.name)) {
    player.seen_items.push(item.name);
  }
}

// ===== 宠物：每回合帮玩家一下（攻击型砍一刀，回复型加血）=====
function petAct(player, monster, log) {
  const pet = player.pet;
  if (!pet) return;
  const kind = PET_KINDS[pet.kind];
  if (!kind) return;
  if (kind.heal) {
    const lvMul = 1 + 0.25 * ((pet.level || 1) - 1);        // 每升 1 级回血 +25%
    const gained = heal(player, Math.max(1, Math.floor(player.max_hp * kind.heal * lvMul)));
    if (gained > 0) add(log, CYAN + kind.name + " 绕着你飞了一圈，恢复 " + gained + " 点生命。" + END);
  } else if (kind.mult && monster && monster.hp > 0) {
    const damage = Math.max(1, Math.round(damageOf(attackOf(player) * kind.mult * (pet.level || 1) * 0.6, pierceDefense(player, monster))));
    monster.hp -= damage;
    floatDamage("-" + damage, false);
    add(log, kind.color + kind.name + " 扑上去咬了一口，造成 " + damage + " 点伤害。" + END);
  }
}

/** 宠物成长：每击败 5 只怪升 1 级（最高 5 级），伤害/回血跟着涨。 */
function petGainKill(player, log) {
  if (!player.pet) return;
  player.pet.kills = (player.pet.kills || 0) + 1;
  if (player.pet.kills % 5 === 0 && (player.pet.level || 1) < 5) {
    player.pet.level = (player.pet.level || 1) + 1;
    const k = PET_KINDS[player.pet.kind];
    add(log, CYAN + BOLD + "宠物升级！" + END + " " + (k ? k.name : "宠物") + " 升到 " + player.pet.level + " 级。" + END);
  }
}

// ===== 转生：到第 20 层后可重置，保留永久加成（攻/血/金币掉率）=====
function doPrestige(player, log) {
  player.prestige = (player.prestige || 0) + 1;
  const n = player.prestige;
  const bonus = prestigeBonus(n);
  // 重置成一个新的 1 级角色，但保留转生次数、图鉴、成就、宠物
  const fresh = newPlayer(player.cls);
  fresh.prestige = n;
  fresh.seen_monsters = player.seen_monsters || [];
  fresh.seen_items = player.seen_items || [];
  fresh.achievements = player.achievements || [];
  fresh.pet = player.pet;
  fresh.element = player.element;
  // 永久加成直接写进底子
  fresh.atk += bonus.atk;
  fresh.max_hp += bonus.hp;
  fresh.hp = fresh.max_hp;
  add(log, GOLD + BOLD + "✦ 转生成功！第 " + n + " 世 ✦" + END);
  add(log, GREEN + "永久加成：攻击 +" + bonus.atk + "  生命上限 +" + bonus.hp + "  金币获取 +" + Math.round(bonus.gold * 100) + "%" + END);
  flash("white");
  return fresh;
}

/** 造一件开局装备：数值写死、普通品质、没有词条、耐久按普通品质给。 */
function starterGear(kind, name, value) {
  const info = RARITIES.common;
  return { kind: kind, name: name, rarity: "common", value: value, perfect: false,
           affixes: [], durability: info.durability, max_durability: info.durability };
}

function newPlayer(cls = "classic") {
  const info = classOf({ cls: cls });
  // crit/lifesteal/dodge 都是百分比（0.15 就是 15%）；talents 记着这一局选过哪些天赋
  const player = { level: 1, max_hp: info.max_hp, hp: info.max_hp, atk: info.atk,
                   defense: info.defense, crit: info.crit, lifesteal: 0, dodge: info.dodge,
                   talents: [], skills: [], points: 0, cls: cls,
                   achievements: [], best_depth: 1,
                   pet: null, prestige: 0, seen_monsters: [], seen_items: [], element: null,
                   crit_dmg: 0, elem_bonus: 0, combo: info.combo || 0,
                   relics: [], shards: 0, relic_flags: {},
                   gold: 0, xp: 0, kills: 0, depth: 1, weapon: null, armor: null, bag: [] };
  // 白送的装备：战士两件，刺客和法师各一把武器
  if (info.start.weapon) player.weapon = starterGear("weapon", info.start.weapon[0], info.start.weapon[1]);
  if (info.start.armor) player.armor = starterGear("armor", info.start.armor[0], info.start.armor[1]);
  if (info.pet) player.pet = { kind: info.pet, level: 1 };   // 死灵法师自带骷髅仆从
  return player;
}

/** 武器和护甲上同一种词条加起来有多少。（老存档的装备没有 affixes，跳过就行） */
function gearBonus(player, key) {
  let total = 0;
  for (const item of [player.weapon, player.armor]) {
    if (!item || !item.affixes) continue;
    for (const affix of item.affixes) if (affix.key === key) total += affix.value;
  }
  return total;
}

const attackOf = (p) => p.atk + (p.weapon ? p.weapon.value : 0) + gearBonus(p, "atk") + setBonus(p, "atk") + (hasRelic(p, "whetstone") ? 4 : 0);
const guardOf = (p) => p.defense + (p.armor ? p.armor.value : 0) + gearBonus(p, "def") + setBonus(p, "def");
// 暴击、吸血、闪避：天赋加的 + 装备词条加的 + 套装加成 + 圣物/生态区加成
const critOf = (p) => p.crit + gearBonus(p, "crit") / 100 + setBonus(p, "crit") +
  (hasRelic(p, "lucky_coin") ? 0.12 : 0) + (biomeOf(p.depth || 1).key === "void" ? 0.10 : 0);
const stealOf = (p) => p.lifesteal + gearBonus(p, "steal") / 100 + setBonus(p, "steal") +
  (hasRelic(p, "vampire_fang") ? 0.08 : 0) + (biomeOf(p.depth || 1).key === "swamp" ? 0.05 : 0);
const dodgeOf = (p) => p.dodge + gearBonus(p, "dodge") / 100 + setBonus(p, "dodge") +
  (hasRelic(p, "lucky_coin") ? 0.08 : 0);
// 破甲最多削 60% 防御，免得把怪扒成裸体
const pierceOf = (p) => Math.min(60, gearBonus(p, "pierce")) / 100;
// v2.2：暴击倍率 = 2 + 暴伤（词条/套装存的是整数百分，天赋存小数）；元素伤害 = 额外乘区
const critMultOf = (p) => 2 + (p.crit_dmg || 0) + (gearBonus(p, "critdmg") + setBonus(p, "critdmg")) / 100;
const elemBonusOf = (p) => (p.elem_bonus || 0) + (gearBonus(p, "elemdmg") + setBonus(p, "elemdmg")) / 100;
/** 连击触发率（武僧底子 25%，铁拳天赋再 +10%，封顶 60%）。老存档没有就当 0。 */
const comboOf = (p) => Math.min(0.60, p.combo || 0);
/** 玩家打这只怪时，它实际还剩多少护甲（破甲词缀在这里生效）。 */
function pierceDefense(player, monster) {
  return Math.max(0, Math.floor((monster.defense || 0) * (1 - pierceOf(player))));
}
const xpNeeded = (level) => level * 20;
const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

function add(log, text) {
  log.push(text);
  if (log.length > 8) log.splice(0, log.length - 8);
}


// ===== 四、界面骨架 =====
const board = document.getElementById("board");
const buttonsEl = document.getElementById("buttons");

/**
 * 把一行行的内容画到屏幕上。
 * rows 里每一项是一行文字（可以带颜色码），放 SEP 就画一条横线。
 * 框子的颜色由 color 决定（传 RED / GREEN / GOLD / PURPLE / CYAN 这些）。
 */
function show(rows, color = CYAN) {
  let html = '<div class="frame ' + classNameOf(color) + '">';
  for (const row of rows) {
    if (row === SEP) html += '<div class="sep"></div>';
    else html += '<div class="row">' + toHtml(row) + "</div>";
  }
  board.innerHTML = html + "</div>";
}


// ===== 打击感特效：飘伤害数字、闪屏（纯视觉，没有任何声音）=====
const RAINBOW_COLORS = [RED, GOLD, GREEN, CYAN, BLUE, PURPLE];

/** 把一小段字涂成彩虹色，给「★极品」这类提示用。每个字单独上色，不一层套一层。 */
function rainbow(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    out += RAINBOW_COLORS[i % RAINBOW_COLORS.length] + text[i] + END;
  }
  return out;
}

/** 拿到特效层。真浏览器里有这个 <div>，模拟环境里没有，拿不到就什么都不做。 */
function fxLayer() {
  const el = document.getElementById("fx");
  return el && el.appendChild ? el : null;
}

/** 怪物头顶飘一个伤害数字；暴击的字更大更黄。位置按百分比，大致落在屏幕顶上的怪物区。 */
function floatDamage(text, crit) {
  const layer = fxLayer();
  if (!layer) return;
  const el = document.createElement("span");
  el.className = "float-dmg" + (crit ? " crit" : "");
  el.textContent = text;
  el.style.left = (25 + Math.random() * 45) + "%";
  el.style.top = (10 + Math.random() * 7) + "%";
  layer.appendChild(el);
  setTimeout(() => el.remove(), 950);   // 飘 0.95 秒后自己消失
}

/** 屏幕边缘闪一下：red=挨打、gold=暴击、white=升级/爆极品（白光是整屏盖过去）。 */
function flash(kind) {
  // 手机震动反馈（纯触觉，不发声）；模拟环境里没有 navigator 就跳过
  try {
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate(kind === "white" ? [15, 30, 15] : kind === "gold" ? [10, 20, 10] : 12);
    }
  } catch (error) { /* 忽略 */ }
  const layer = fxLayer();
  if (!layer) return;
  const el = document.createElement("div");
  el.className = "flash " + kind;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 450);
}


/**
 * 点「注销」时抛出的信号。它会一层层穿过所有 await，直接结束这一局。
 * 不这么做的话，游戏会永远卡在"等按钮"那一步；重新登录后会同时跑两份。
 */
class QuitGame extends Error {}

let pendingAsk = null;    // 当前正在等哪个按钮（没人等的时候是 null）
let quitRequested = false;   // 玩家点了注销（下次轮到等按钮时就自动退出）

/**
 * 等玩家点一个按钮。
 * choices 长这样：[{ key: "1", label: "前进" }, ...]，返回被点的那个 key。
 * 这就是 Python 里那个 input() 的替身。
 */
function ask(choices) {
  // 注销可能是趁动画播放时点的，那会儿并没有按钮在等，
  // 所以这里再检查一次，保证下一次轮到等按钮时一定能退出去。
  if (quitRequested) return Promise.reject(new QuitGame("注销"));

  return new Promise((resolve, reject) => {
    buttonsEl.innerHTML = "";
    pendingAsk = { resolve: resolve, reject: reject };
    for (const choice of choices) {
      const button = document.createElement("button");
      button.textContent = choice.label;
      button.onclick = () => {
        // 点完立刻清空按钮，防止手快连点两次
        const waiting = pendingAsk;
        pendingAsk = null;
        buttonsEl.innerHTML = "";
        waiting.resolve(choice.key);
      };
      buttonsEl.appendChild(button);
    }
  });
}

/** 注销时调用：把正在等的那个按钮打断，让整局游戏退出来。 */
function quitGame() {
  quitRequested = true;
  if (!pendingAsk) return;         // 没人在等按钮也没关系，ask() 会看到上面那个记号
  const waiting = pendingAsk;
  pendingAsk = null;
  buttonsEl.innerHTML = "";
  waiting.reject(new QuitGame("注销"));
}

const CHOICES_ADVENTURE = [
  { key: "1", label: "前进" }, { key: "2", label: "背包" },
  { key: "5", label: "技能" },
  { key: "3", label: "休息" }, { key: "4", label: "离开地牢" },
  { key: "S", label: "存档" }, { key: "L", label: "读档" },
  { key: "A", label: "成就" }, { key: "C", label: "图鉴" },
  { key: "R", label: "排行" },
];
const CHOICES_COMBAT = [
  { key: "1", label: "攻击" }, { key: "2", label: "重击" },
  { key: "3", label: "背包" }, { key: "4", label: "逃跑" },
];
const CHOICES_BOSS = [{ key: "1", label: "迎战" }, { key: "2", label: "撤退" }];
const CHOICES_AGAIN = [{ key: "1", label: "再来一局" }];


// ===== 五、怪物和物品 =====

/**
 * 造一只怪物。boss=true 表示这是第 5/10/15… 层那只守关首领。
 * （首领不是随机碰上的，是每 5 层固定站在楼梯口等你。）
 */
const MUTANT_TITLES = ["狂暴的", "变异的", "发狂的", "漆黑的"];

/** 变异概率：越深越多，最多两成出头。 */
const mutateChance = (depth) => Math.min(0.22, 0.08 + depth * 0.01);

// ===== 二周目专属（转生 ≥ 1 才会遇到的混沌魔物）=====
const PRESTIGE_MONSTERS = [
  { name: "深渊魔裔", hp: 58, atk: 18, reward: 46, curse: true },
  { name: "混沌骑士", hp: 70, atk: 20, reward: 55, thorns: 0.3 },
];
let CURRENT_PRESTIGE = 0;      // 当前这一局的转生次数（开局/读档/转生时更新）
let CURRENT_HOURGLASS = false; // 当前局是否带着贪婪沙漏圣物

function spawn(depth, boss) {
  // 池子是一个跟着深度往上挪的窗口：每往下 1.5 层，整窗口往前挪一格。
  // 所以深处碰到的都是跟那一层相称的怪——老写法是"越深越杂"，
  // 结果第 20 层还可能抽到 10 点血的洞穴鼠，厚甲职业靠挨打只掉 1 点就能无限磨。
  // （怪物池扩到 17 只后把步长从 /2 调成 /1.5，新怪才不至于要到 30 层才露面。）
  const center = Math.min(MONSTERS.length - 2, Math.floor(depth / 1.5));
  const pool = MONSTERS.slice(center, center + 3);
  let base = pickOne(pool);
  // 二周目（转生 ≥ 1）有概率撞见混沌魔物
  if (CURRENT_PRESTIGE >= 1 && Math.random() < 0.22) base = pickOne(PRESTIGE_MONSTERS);
  const grow = 1 + 0.18 * (depth - 1);
  const monster = {
    name: base.name,
    level: depth,
    max_hp: Math.floor(base.hp * grow),
    hp: Math.floor(base.hp * grow),
    atk: Math.floor(base.atk * (1 + 0.08 * (depth - 1)) * (CURRENT_HOURGLASS ? 1.15 : 1)),
    // 怪也有护甲，跟着深度涨：防止后期玩家一发暴击就把怪整个抹掉
    defense: Math.floor((depth - 1) * 1.2 * (base.armor || 1)),
    xp: Math.floor(base.reward * grow),
    gold: Math.floor(base.reward * grow),
    // 特长：没有就是 0 / false，后面判断起来不用再分情况
    dodge: base.dodge || 0,
    pierce: !!base.pierce,
    boom: !!base.boom,
    regen: base.regen || 0,
    armor: base.armor || 1,
    thorns: base.thorns || 0,
    seeker: !!base.seeker,
    split: !!base.split,
    flee: base.flee || 0,
    mirror: !!base.mirror,
    curse: !!base.curse,
    reborn: !!base.reborn,
    thief: !!base.thief,
    manaLeech: !!base.manaLeech,
    summon: !!base.summon,
    element: pickOne(ELEMENT_KEYS),     // 每只怪随机带一个元素，给元素克制用
  };
  // 宝藏哥布林：血薄但跑得飞快，金币翻好几倍，是"追着打就发财"的肥羊
  if (monster.flee) {
    monster.gold = Math.floor(monster.gold * 3);
    monster.xp = Math.floor(monster.xp * 1.5);
  }
  if (boss) {
    monster.name = "首领·" + base.name;
    monster.boss = true;
    const boost = 1.5 + 0.03 * depth;        // 血厚：第 5 层 ×1.65，第 15 层 ×1.95
    for (const key of ["max_hp", "hp", "xp", "gold"]) monster[key] = Math.floor(monster[key] * boost);
    monster.atk = Math.floor(monster.atk * (1.2 + 0.01 * depth));   // 攻击也凶，但没血涨得多
    monster.defense = Math.floor(monster.defense * 1.5);            // 守关的甲更硬
    monster.phase = 1;                     // 多阶段首领：血掉到 2/3、1/3 换阶段
    monster.base_atk = monster.atk;        // 记住基础攻击，阶段提升按它算
  } else if (Math.random() < mutateChance(depth)) {
    // 变异：血差不多翻倍、攻击更狠，但金币和经验翻好几倍，而且必掉装备
    monster.mutant = true;
    monster.name = pickOne(MUTANT_TITLES) + monster.name;
    monster.max_hp = Math.floor(monster.max_hp * 1.9);
    monster.hp = monster.max_hp;
    monster.atk = Math.floor(monster.atk * 1.4);
    monster.defense = Math.floor(monster.defense * 1.3);
    monster.xp = Math.floor(monster.xp * 2.5);
    monster.gold = Math.floor(monster.gold * 2.5);
  }
  return monster;
}

// ===== 精英怪：比普通怪强一档，必掉紫装 + 金币雨，名字带「精英·」 =====
const ELITE_ODDS = 0.12;   // 非首领层撞上精英房的概率

function spawnElite(depth) {
  const monster = spawn(depth, false);
  monster.elite = true;
  monster.mutant = false;                 // 精英就是精英，不叠变异
  monster.name = "精英·" + monster.name.replace(/^(狂暴的|变异的|发狂的|漆黑的)/, "");
  monster.max_hp = Math.floor(monster.max_hp * 1.6);
  monster.hp = monster.max_hp;
  monster.atk = Math.floor(monster.atk * 1.25);
  monster.defense = Math.floor(monster.defense * 1.3);
  monster.xp = Math.floor(monster.xp * 2);
  monster.gold = Math.floor(monster.gold * 2.5);
  return monster;
}

/** 摇一个品质。层数越深，越容易出蓝的和紫的。 */
function rollRarity(depth) {
  const roll = Math.random();
  const epic = Math.min(0.30, 0.03 + depth * 0.02);      // 第 15 层约三成
  const rare = Math.min(0.45, 0.15 + depth * 0.02);
  if (roll < epic) return "epic";
  if (roll < epic + rare) return "rare";
  return "common";
}

/** 按品质抽词条。条数在 [最少, 最多] 之间随机，同一种词条不会重复出现两次。 */
function rollAffixes(rarity) {
  const [least, most] = RARITIES[rarity].affixes;
  const count = least + Math.floor(Math.random() * (most - least + 1));
  const pool = AFFIX_KEYS.slice();
  const picked = [];
  for (let i = 0; i < count && pool.length; i++) {
    const key = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    picked.push({ key: key, value: AFFIXES[key].roll() });
  }
  return picked;
}

/**
 * 造一件东西。
 * gear=false 是药水（药水不分品质）；gear=true 是装备，会带品质和词条。
 * forcedRarity 传 "epic" 就是"这一件必定是史诗"（首领掉落用得上）。
 */
function randomItem(depth, gear, forcedRarity) {
  if (gear) {
    const isWeapon = Math.random() < 0.5;
    const table = isWeapon ? WEAPONS : ARMORS;
    const [name, base] = pickOne(table.slice(0, Math.min(table.length, 1 + Math.floor(depth / 3))));
    const rarity = forcedRarity || rollRarity(depth);
    const info = RARITIES[rarity];
    // 先按品质算基准值，再上下摇一摇——所以同样一件蓝剑，有的 +5 有的 +8
    const roll = ROLL_MIN + Math.random() * (ROLL_MAX - ROLL_MIN);
    return {
      kind: isWeapon ? "weapon" : "armor",
      name: name,
      rarity: rarity,
      value: Math.max(base, Math.round(base * info.mult * roll)),
      perfect: roll >= ROLL_MAX - ROLL_PERFECT,     // 差一点点就摇满 = 极品
      affixes: rollAffixes(rarity),
      durability: info.durability,                  // 还能打几场，打完就损毁
      max_durability: info.durability,
    };
  }
  const [name, value] = pickOne(POTIONS.slice(0, Math.min(POTIONS.length, 1 + Math.floor(depth / 4))));
  return { kind: "potion", name: name, value: value };
}

/** 首领必掉的品质：第 15 层起是金装，之前是紫装。 */
const bossLootRarity = (depth) => (depth >= 15 ? "legendary" : "epic");

/** 掉落那一行按品质上色：金装用金色喊出来，其余用紫色。 */
const lootColor = (item) => (item.rarity === "legendary" ? "\u001b[93m" + "\u001b[1m" : "\u001b[95m");


// ===== 六、画面 =====

/**
 * 天赋那一行：把选过的天赋列出来（选过两个就写"力量×2"），
 * 后面再跟上暴击/吸血/闪避的总数——这三个是看不见摸不着的，写出来才看得见成长。
 */
function talentRow(player) {
  const tally = {};
  for (const key of player.talents) tally[key] = (tally[key] || 0) + 1;
  // 暴击/吸血/闪避在下面单独按百分比写出来，这里就不再重复列名字了
  const asPercent = { crit: 1, steal: 1, dodge: 1 };
  const parts = Object.keys(tally)
    .filter((key) => !asPercent[key])
    .map((key) => (TALENT_NAME[key] || key) + (tally[key] > 1 ? "×" + tally[key] : ""));
  if (critOf(player) > 0.15) parts.push("暴击 " + Math.round(critOf(player) * 100) + "%");
  if (stealOf(player) > 0) parts.push("吸血 " + Math.round(stealOf(player) * 100) + "%");
  if (dodgeOf(player) > 0) parts.push("闪避 " + Math.round(dodgeOf(player) * 100) + "%");
  return "天赋 " + (parts.length ? GREEN + parts.join("  ") + END : GREY + "升级时三选一" + END);
}

function statusRows(player) {
  const weapon = player.weapon
    ? gearWrap(player.weapon, itemName(player.weapon) + GOLD + " +" + player.weapon.value + END) +
      durabilityText(player.weapon)
    : GREY + "空手" + END;
  const armor = player.armor
    ? gearWrap(player.armor, itemName(player.armor) + GOLD + " +" + player.armor.value + END) +
      durabilityText(player.armor)
    : GREY + "布衣" + END;
  return [
    "生命 " + bar(player.hp, player.max_hp, 20, RED) + "  金币 " + GOLD + player.gold + END +
      ((player.shards || 0) > 0 ? "  " + CYAN + "魔晶 " + player.shards + END : ""),
    "等级 " + BOLD + player.level + END + "   攻击 " + attackOf(player) + "   防御 " + guardOf(player),
    "经验 " + bar(player.xp, xpNeeded(player.level), 20, CYAN),
    "武器 " + weapon + "   护甲 " + armor,
    talentRow(player),
    setRow(player),
    companionRow(player),
  ];
}

/** 宠物 / 元素 / 转生那一行：有就显示，没有就提示。 */
function companionRow(player) {
  const parts = [];
  if (player.element && ELEMENTS[player.element]) {
    const e = ELEMENTS[player.element];
    parts.push(e.color + e.name + "系" + END);
  }
  if (player.pet && PET_KINDS[player.pet.kind]) {
    const k = PET_KINDS[player.pet.kind];
    parts.push(k.color + "宠物 " + k.name + " Lv." + (player.pet.level || 1) + END);
  }
  if (player.prestige > 0) parts.push(GOLD + "第 " + player.prestige + " 世" + END);
  // v2.2：暴伤/元素伤害堆起来了就亮出来，一眼知道这局走的是什么流派
  const cd = critMultOf(player) - 2, eb = elemBonusOf(player);
  if (cd > 0.001) parts.push(RED + "暴伤 +" + Math.round(cd * 100) + "%" + END);
  if (eb > 0.001) parts.push(CYAN + "元素伤害 +" + Math.round(eb * 100) + "%" + END);
  if (Array.isArray(player.relics) && player.relics.length) {
    const names = player.relics.map((k) => RELIC_BY_KEY[k] ? RELIC_BY_KEY[k].color + RELIC_BY_KEY[k].name + END : k);
    parts.push("圣物 " + names.join("·"));
  }
  return parts.length ? parts.join("   ") : GREY + "尚无宠物 / 元素" + END;
}

/** 套装那一行：凑齐了就亮出套装名和加成，没凑齐就提示还差哪件。 */
function setRow(player) {
  const set = activeSet(player);
  if (set) return "套装 " + set.color + BOLD + set.name + "套" + END + "  " + GREEN + set.text + END;
  // 只穿了一件套装件：提示再凑一件同系列就能激活
  const half = setOfItem(player.weapon) || setOfItem(player.armor);
  if (half) return "套装 " + GREY + SETS[half].name + "套（再穿一件同系列激活）" + END;
  return "套装 " + GREY + "武器+护甲同系列可激活" + END;
}

function renderAdventure(player, log) {
  const info = classOf(player);
  const biome = biomeOf(player.depth || 1);
  const rows = [BOLD + (player.daily ? "每日挑战" : "地牢冒险") + END + "   " + info.color + info.name + END + "   " +
                GREY + "第 " + player.depth + " 层" + END + "  " + biome.color + "【" + biome.name + "】" + END +
                (player.seed ? "   " + GREY + "种子 " + player.seed + END : ""), SEP];
  rows.push(...statusRows(player));
  rows.push(SEP);
  rows.push(...log.slice(-7).map((line) => GREY + "·" + END + " " + line));
  show(rows, biome.color);
}

/** 把怪物的特长写成一小句，跟在血条后面（普通怪就是空的）。 */
function monsterTrait(monster) {
  const tags = [];
  if (monster.elite) tags.push("精英");
  if (monster.mutant) tags.push("变异");
  if (monster.dodge) tags.push("闪避极高");
  if (monster.pierce) tags.push("无视防御");
  if (monster.boom) tags.push("残血自爆");
  if (monster.regen) tags.push("自我回血");
  if (monster.armor > 1) tags.push("石肤高防");
  if (monster.thorns) tags.push("骨刺反伤");
  if (monster.seeker) tags.push("法术锁定");
  if (monster.split) tags.push("死亡分裂");
  if (monster.flee) tags.push("携宝逃窜");
  if (monster.mirror) tags.push("镜像模仿");
  if (monster.curse) tags.push("诅咒缠身");
  if (monster.reborn) tags.push("浴火重生");
  if (monster.thief) tags.push("偷金窃贼");
  if (monster.manaLeech) tags.push("噬能吸蓝");
  if (monster.summon) tags.push("召唤蛛群");
  return tags.length ? "   " + GREY + "（" + tags.join("、") + "）" + END : "";
}

function renderCombat(player, monster, log) {
  // 变异/精英的怪名字是红的，普通怪是紫的，扫一眼就知道这只不一般
  const nameColor = (monster.mutant || monster.elite) ? RED + BOLD : PURPLE;
  const elemTag = monster.element && ELEMENTS[monster.element]
    ? "  " + ELEMENTS[monster.element].color + ELEMENTS[monster.element].name + "系" + END : "";
  const phaseTag = monster.boss && monster.phase ? "  " + RED + "阶段 " + monster.phase + END : "";
  const biome = biomeOf(player.depth || 1);
  const rows = [
    nameColor + monster.name + END + "   " + GREY + "Lv." + monster.level + END + elemTag + phaseTag +
      "  " + biome.color + biome.name + END,
    "敌血 " + bar(monster.hp, monster.max_hp, 18, PURPLE) + monsterTrait(monster),
    "能量 " + bar(player.energy || 0, ENERGY_MAX, 18, GOLD) + (player.energy >= ENERGY_MAX ? "  " + GOLD + BOLD + "大招就绪" + END : ""),
    SEP,
  ];
  rows.push(...statusRows(player));
  rows.push(SEP);
  rows.push(...log.slice(-6).map((line) => GREY + "·" + END + " " + line));
  show(rows, PURPLE);
}

/** 装备的名字，按品质上色：普通=白、稀有=蓝、史诗=紫、传说=金。例：史诗精灵匕首 */
function itemName(item) {
  const info = RARITIES[item.rarity] || RARITIES.common;
  return info.color + info.name + item.name + END;
}

/**
 * 把装备的名字套进一个带品质类名的 <span>，好让 CSS 按品质加发光
 * （紫装常亮、金装流光）。类名就是品质的英文名，见 index.html 里的 .gear.xxx。
 */
function gearWrap(item, html) {
  return '<span class="gear ' + item.rarity + '">' + html + "</span>";
}

/** 摇到接近满值的装备标一颗星，一眼能看出来这件比同类好。 */
function qualityTag(item) {
  return item.perfect ? "  " + rainbow("★极品") : "";
}

/** 跟身上同部位的装备比一比：好就写 +2攻击（绿），差就写 -1攻击（红），没穿就不写。 */
function compareTag(player, item) {
  const equipped = item.kind === "weapon" ? player.weapon : player.armor;
  if (!equipped || equipped === item) return "";
  const diff = item.value - equipped.value;
  const stat = item.kind === "weapon" ? "攻击" : "防御";
  if (diff > 0) return "  " + GREEN + "+" + diff + stat + END;
  if (diff < 0) return "  " + RED + diff + stat + END;
  return "  " + GREY + "持平" + END;
}

/**
 * 这件装备还剩几点耐久。
 * 老存档里的装备没有这个字段，第一次问到的时候按品质补满——所以老档读进来不会坏。
 */
function durabilityOf(item) {
  if (item.max_durability === undefined) {
    const info = RARITIES[item.rarity] || RARITIES.common;
    item.max_durability = info.durability;
    item.durability = info.durability;
  }
  return item.durability;
}

/** 耐久写成 "12/18"，快不行的时候变黄、只剩一两点时变红。 */
function durabilityText(item) {
  const left = durabilityOf(item);
  const color = left <= 2 ? RED : left * 3 <= item.max_durability ? GOLD : GREY;
  return "  " + color + left + "/" + item.max_durability + END;
}

/**
 * 背包和商店里，一件东西占的行。
 * 药水占一行；装备占两行（第一行名字+基础值，第二行是词条），这样手机上不会挤成一坨。
 */
function itemRows(player, item) {
  if (item.kind === "potion") {
    return [GREEN + item.name + END + "  " + GREY + "回复 " + item.value + " 点生命" + END];
  }
  const slot = item.kind === "weapon" ? "攻击" : "防御";
  const equipped = item.kind === "weapon" ? player.weapon === item : player.armor === item;
  const tag = equipped ? "  " + CYAN + "已装备" + END : "";
  const rows = [gearWrap(item, itemName(item) + "  " + GOLD + "+" + item.value + END + " " + slot) +
                qualityTag(item) + tag + compareTag(player, item) + durabilityText(item)];
  if (item.affixes && item.affixes.length) {
    rows.push("    " + CYAN + item.affixes.map(affixText).join("  ") + END);
  }
  if (item.enchant && ELEMENTS[item.enchant]) {
    rows.push("    " + ELEMENTS[item.enchant].color + "附魔：" + ELEMENTS[item.enchant].name + "系" + END);
  }
  return rows;
}

function repairCost() { return 2; }
function shardValue(item) {
  const map = { common: 1, rare: 3, epic: 6, legendary: 12 };
  return map[item.rarity] || 1;
}
function needsRepair(player) {
  return [player.weapon, player.armor].some((it) => it && durabilityOf(it) < it.max_durability);
}

async function renderBag(player, log) {
  const rows = [BOLD + "背包" + END + "   " + GREY + player.bag.length + "/" + BAG_LIMIT + END +
                "   " + CYAN + "魔晶 " + (player.shards || 0) + END, SEP];
  if (player.bag.length) {
    player.bag.forEach((item, i) => {
      const lines = itemRows(player, item);
      rows.push("[" + (i + 1) + "] " + lines[0]);
      for (const line of lines.slice(1)) rows.push(line);
    });
  } else {
    rows.push(GREY + "空空如也。" + END);
  }
  rows.push(SEP);
  show(rows, GREEN);
  // 按钮上带编号，跟上面列表对得上号（同名的两件也能分清是哪一个）
  const choices = player.bag.map((item, i) => ({ key: String(i + 1), label: (i + 1) + " " + item.name }));
  if (player.bag.some((it) => it.kind !== "potion")) choices.push({ key: "X", label: "分解" });
  if ((player.shards || 0) >= repairCost() && needsRepair(player)) choices.push({ key: "F", label: "修耐久（2魔晶）" });
  if (player.bag.length) choices.push({ key: "D", label: "丢弃" });
  choices.push({ key: "0", label: "返回" });
  return await ask(choices);
}


// ===== 七、规则 =====

function heal(player, amount) {
  const real = biomeOf(player.depth || 1).key === "swamp" && amount > 0
    ? Math.max(1, Math.floor(amount * 0.8)) : amount;
  const before = player.hp;
  player.hp = Math.min(player.max_hp, player.hp + real);
  return player.hp - before;
}

const SOFT_DEFENSE = 60;

/** 不摇随机数，算“平均一下大概掉多少血”，给首领预警用。 */
function estimateHit(attack, defense) {
  if (defense <= 0) return attack;
  return Math.max(1, Math.round(attack * SOFT_DEFENSE / (SOFT_DEFENSE + defense)));
}

function damageOf(attack, defense) {
  const raw = Math.max(1, attack + (Math.floor(Math.random() * 5) - 2));
  if (defense <= 0) return raw;
  // 按比例减伤：防御再高也挡不掉全部伤害，攻击再高也不会被防御一口气削成 1 点。
  // （老公式是纯减法，后期要么是 1，要么一下几十点，手感就是“互相秒”。）
  return Math.max(1, Math.round(raw * SOFT_DEFENSE / (SOFT_DEFENSE + defense)));
}

async function gainXp(player, amount, log) {
  player.xp += amount;
  add(log, CYAN + "经验 +" + amount + END);
  while (player.xp >= xpNeeded(player.level)) {
    player.xp -= xpNeeded(player.level);
    player.level += 1;
    // 每级涨多少由职业决定：战士涨血涨防，法师涨攻击
    const growth = classOf(player).growth;
    player.max_hp += growth.hp;
    player.hp = Math.min(player.max_hp, player.hp + growth.hp);
    player.atk += growth.atk;
    player.defense += growth.def;
    add(log, GOLD + BOLD + "升级！" + END + GOLD + " 你现在是 " + player.level +
             " 级（生命 +" + growth.hp + "，攻击 +" + growth.atk + "，防御 +" + growth.def + "）。" + END);
    player.points += 1;
    add(log, GOLD + "技能点 +1" + END + GREY + "（冒险界面点「技能」去点亮技能树）" + END);
    flash("white");                  // 升级全屏白光一闪
    pause(0.8);
    await chooseTalent(player, log);
  }
}

/**
 * 升级时弹出「三选一」：随机抽 3 个天赋摆在按钮上，必须点一个才能继续。
 * 选完立刻生效，并把 key 记进 player.talents（状态栏那一行就是它）。
 */
async function chooseTalent(player, log) {
  // 抽签池 = 通用天赋 + 本职业的专属天赋（别人的专属抽不到）
  const pool = TALENTS.filter((talent) => !talent.cls || talent.cls === player.cls);
  const picks = [];
  while (picks.length < 3 && pool.length) {
    picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  const rows = [
    BOLD + GOLD + "天赋觉醒！" + END + GREY + "  选一个，这一局永久生效" + END, SEP,
    "你现在是 " + BOLD + player.level + END + " 级，挑一样带走：",
    SEP,
  ];
  picks.forEach((talent, i) => rows.push("[" + (i + 1) + "] " + GOLD + BOLD + talent.name + END + "   " + talent.text));
  show(rows, GOLD);

  const choices = picks.map((talent, i) => ({ key: String(i + 1), label: talent.name + "：" + talent.text }));
  const choice = await ask(choices);
  const chosen = picks[Number(choice) - 1];
  chosen.run(player);
  player.talents.push(chosen.key);
  add(log, GOLD + "天赋「" + chosen.name + "」——" + chosen.text + END);
  pause(0.6);
}

/**
 * 技能树界面。三层技能全列出来（看得见整棵树），但只有「点得起、又还没选过」的
 * 才会长成按钮——所以屏幕上没有按钮就是这一层选过了、或者技能点不够。
 */
async function openSkills(player, log) {
  while (true) {
    const rows = [BOLD + "技能树" + END + "   " + GOLD + "技能点 " + player.points + END, SEP];
    const choices = [];
    SKILL_TIERS.forEach((tier, t) => {
      const opened = t === 0 || SKILL_TIERS[t - 1].some((skill) => hasSkill(player, skill.key));
      rows.push(GREY + "第 " + (t + 1) + " 层" + END);
      tier.forEach((skill, i) => {
        const learned = hasSkill(player, skill.key);
        // 同一层只会点亮一个，所以另一个就是这一局放弃掉的那个
        const given = tier.some((other) => other.key !== skill.key && hasSkill(player, other.key));
        const tag = skill.kind === "active" ? RED + "主动" + END : CYAN + "被动" + END;
        const mark = learned ? "   " + GREEN + "✔ 已点亮" + END
                   : given ? "   " + GREY + "✘ 已放弃" + END : "";
        rows.push("[" + (t + 1) + "·" + (i + 1) + "] " + BOLD + skill.name + END + "  " + tag + mark);
        rows.push("      " + GREY + skill.text +
                  (skill.cooldown ? "（冷却 " + skill.cooldown + " 回合）" : "") + END);
        if (!learned && !given && opened && player.points > 0) {
          choices.push({ key: skill.key, label: skill.name + "（1 点）" });
        }
      });
      if (t < SKILL_TIERS.length - 1) rows.push(SEP);
    });
    if (!choices.length) {
      rows.push(SEP, GREY + (player.points > 0 ? "这一层已经选过了，往下走要点亮上一层。" : "升级会给技能点，攒够再回来。") + END);
    }
    show(rows, PURPLE);

    choices.push({ key: "0", label: "返回" });
    const choice = await ask(choices);
    if (choice === "0") return;
    const skill = SKILL_BY_KEY[choice];
    player.points -= 1;
    player.skills.push(skill.key);
    if (skill.run) skill.run(player);        // 被动技能：点亮的那一刻就生效
    add(log, GOLD + "点亮技能「" + skill.name + "」——" + skill.text + END);
    pause(0.6);
  }
}

/** 成就界面：列出全部成就，解锁的亮金色，没解锁的灰着。 */
async function openAchievements(player, log) {
  const unlocked = player.achievements || [];
  const rows = [BOLD + GOLD + "成就" + END + "   " + GREY + unlocked.length + "/" + ACHIEVEMENTS.length + END, SEP];
  for (const a of ACHIEVEMENTS) {
    const got = unlocked.includes(a.key);
    rows.push((got ? GOLD + "🏆 " + BOLD + a.name + END : GREY + "🔒 " + a.name + END) +
              "   " + (got ? GREEN : GREY) + a.text + END);
  }
  rows.push(SEP, GREY + "最深纪录：第 " + (player.best_depth || player.depth) + " 层" + END);
  show(rows, GOLD);
  await ask([{ key: "0", label: "返回" }]);
}

/** 图鉴界面：怪物和装备各列一行，见过的点亮。 */
async function openCodex(player, log) {
  const seenM = player.seen_monsters || [];
  const seenI = player.seen_items || [];
  const rows = [BOLD + CYAN + "图鉴" + END + "   " + GREY + "怪 " + seenM.length + "/" + MONSTERS.length +
                "  装备 " + seenI.length + "/" + (WEAPONS.length + ARMORS.length) + END, SEP];
  rows.push(BOLD + "怪物" + END);
  for (const m of MONSTERS) {
    const got = seenM.includes(m.name);
    rows.push((got ? GREEN + "✔ " + m.name + END : GREY + "？ ？？？" + END));
  }
  rows.push(SEP, BOLD + "装备" + END);
  for (const [name] of [...WEAPONS, ...ARMORS]) {
    const got = seenI.includes(name);
    rows.push((got ? GREEN + "✔ " + name + END : GREY + "？ ？？？" + END));
  }
  show(rows, CYAN);
  await ask([{ key: "0", label: "返回" }]);
}

/** 转生界面：到第 20 层后可重置，保留永久加成。 */
async function openPrestige(player, log) {
  const n = player.prestige || 0;
  const next = prestigeBonus(n + 1);
  const can = (player.best_depth || player.depth) >= PRESTIGE_DEPTH;
  const rows = [
    BOLD + GOLD + "✦ 转生 ✦" + END + "   " + GREY + "当前第 " + n + " 世" + END, SEP,
    "转生会重置等级/装备/层数，但保留：转生加成、图鉴、成就、宠物。",
    GREEN + "下一世永久加成：攻击 +" + next.atk + "  生命 +" + next.hp + "  金币 +" + Math.round(next.gold * 100) + "%" + END,
    SEP,
    can ? GOLD + "你已到达第 " + PRESTIGE_DEPTH + " 层，可以转生。" + END
        : GREY + "需要到达第 " + PRESTIGE_DEPTH + " 层才能转生（当前最深 " + (player.best_depth || player.depth) + "）。" + END,
  ];
  show(rows, GOLD);
  const choices = can ? [{ key: "1", label: "转生（重置并变强）" }, { key: "0", label: "返回" }]
                      : [{ key: "0", label: "返回" }];
  const choice = await ask(choices);
  if (choice === "1") return doPrestige(player, log);
  return null;
}


/** v2.3 圣物殿堂：打赢首领后从没拿过的圣物里抽 3 个任选其一，永久生效。 */
async function chooseRelic(player, log) {
  if (!Array.isArray(player.relics)) player.relics = [];
  const pool = RELICS.filter((r) => !player.relics.includes(r.key));
  if (!pool.length) return;
  const picks = [];
  while (picks.length < 3 && pool.length) {
    picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  const rows = [BOLD + GOLD + "✦ 圣物殿堂 ✦" + END + "   " + GREY + "选一件，本局永久有效（不占格子）" + END, SEP];
  picks.forEach((r, i) => rows.push("[" + (i + 1) + "] " + r.color + BOLD + r.name + END + "   " + r.text));
  show(rows, GOLD);
  const choices = picks.map((r, i) => ({ key: String(i + 1), label: "拿走圣物：" + r.name }));
  const choice = await ask(choices);
  const got = picks[Number(choice) - 1];
  player.relics.push(got.key);
  if (got.key === "hourglass") CURRENT_HOURGLASS = true;
  add(log, got.color + BOLD + "获得圣物「" + got.name + "」" + END + GREY + "——" + got.text + END);
  flash("gold");
  pause(0.6);
}

async function victory(player, monster, log) {
  player.kills += 1;
  petGainKill(player, log);        // 宠物成长：每 5 杀升 1 级
  // 转生加成：金币获取按转生次数提升
  const goldMult = 1 + prestigeBonus(player.prestige || 0).gold +
    (hasRelic(player, "hourglass") ? 0.40 : 0) +
    (biomeOf(player.depth || 1).key === "void" ? 0.25 : 0);
  const goldGain = Math.floor(monster.gold * goldMult);
  player.gold += goldGain;
  add(log, GOLD + "你击败了 " + monster.name + "，拾到 " + goldGain + " 枚金币。" + END);
  pause(0.6);
  // 盗宝贼偷走的钱，打死它加倍夺回
  if (monster.stolen) {
    const back = monster.stolen * 2;
    player.gold += back;
    add(log, GOLD + "你从它身上搜出赃款，加倍夺回 " + back + " 枚金币！" + END);
  }

  if (monster.boss) {
    // 首领必定掉好东西：第 5、10 层给紫装，第 15 层往下直接给金装
    add(log, PURPLE + BOLD + "首领轰然倒地，整层地牢都在震——它的宝库归你了！" + END);
    pause(0.9);
    const loot = randomItem(player.depth, true, monster.hidden ? "legendary" : bossLootRarity(player.depth));
    if (player.bag.length >= BAG_LIMIT) makeRoom(player, log);   // 首领的东西不能因为背包满就丢了
    player.bag.push(loot);
    add(log, lootColor(loot) + "你夺走了 " + gearWrap(loot, itemName(loot)) + qualityTag(loot) + "！" + END);
    if (loot.perfect) flash("white");   // 爆出极品，全屏白光一闪
    pause(0.8);
    await chooseRelic(player, log);      // v2.3 打赢首领后，圣物殿堂三选一
  } else if (monster.elite) {
    // 精英房：必掉一件紫装，再撒一把金币雨
    const loot = randomItem(player.depth, true, "epic");
    if (player.bag.length >= BAG_LIMIT) makeRoom(player, log);
    player.bag.push(loot);
    const bonus = (15 + Math.floor(Math.random() * 16)) * player.depth;
    player.gold += bonus;
    add(log, PURPLE + BOLD + "精英轰然倒地！" + END + lootColor(loot) + "你夺走 " + gearWrap(loot, itemName(loot)) + qualityTag(loot) + END);
    add(log, GOLD + "金币雨哗啦啦落下，额外拾到 " + bonus + " 枚金币！" + END);
    if (loot.perfect) flash("white");
    flash("gold");
    pause(0.8);
  } else if (monster.mutant) {
    // 变异怪不掉药水，只掉装备，而且至少是蓝的
    const loot = randomItem(player.depth, true, Math.random() < 0.5 ? "epic" : "rare");
    if (player.bag.length < BAG_LIMIT) {
      player.bag.push(loot);
      add(log, GOLD + "变异怪爆了一地东西：" + itemName(loot) + qualityTag(loot) + "！" + END);
      if (loot.perfect) flash("white");
      pause(0.8);
    }
  } else if (monster.flee) {
    // 宝藏哥布林：追上了就发一笔——金币已经翻倍，再必掉一件至少蓝装
    const loot = randomItem(player.depth, true, Math.random() < 0.4 ? "epic" : "rare");
    if (player.bag.length >= BAG_LIMIT) makeRoom(player, log);
    player.bag.push(loot);
    add(log, GOLD + "你逮住了宝藏哥布林，钱袋和宝贝都归你：" + itemName(loot) + qualityTag(loot) + "！" + END);
    if (loot.perfect) flash("white");
    pause(0.8);
  } else if (Math.random() < 0.28) {
    const item = randomItem(player.depth, Math.random() < 0.45);
    if (player.bag.length < BAG_LIMIT) {
      player.bag.push(item);
      add(log, GREEN + "它还掉落了 " + itemName(item) + "！" + END);
      if (item.perfect) flash("white");
      pause(0.7);
    }
  }
  // 图鉴：把这一场捡进背包的装备记下来（背包最后几件就是刚掉的）
  for (const item of player.bag.slice(-3)) recordSeen(player, null, item);
  await gainXp(player, monster.xp, log);
  checkAchievements(player, log);
}

/** 背包满了：丢掉一件最不值钱的装备，腾个格子出来。 */
function makeRoom(player, log) {
  let worst = -1;
  player.bag.forEach((item, i) => {
    if (item.kind === "potion") return;      // 药水留着，先扔装备
    if (worst < 0 || item.value < player.bag[worst].value) worst = i;
  });
  if (worst < 0) return;
  const gone = player.bag.splice(worst, 1)[0];
  add(log, GREY + "背包满了，" + gone.name + " 被挤掉了。" + END);
}

function playerStrike(player, monster, log, heavy) {
  // 蜘蛛这类高闪避的怪会躲开你的攻击（重击本来就是三成挥空，就不叠第二次了）
  if (!heavy && Math.random() < monster.dodge) {
    add(log, GREY + monster.name + " 灵巧地闪开了，你扑了个空。" + END);
    pause(0.5);
    return false;
  }
  let damage;
  let crit = false;
  // 元素克制倍率（武器附魔优先）× 元素伤害词条的额外乘区（v2.2）
  const atkEl = attackElement(player);
  const bKey = biomeOf(player.depth || 1).key;
  const envAtk = (bKey === "lava" && atkEl === "fire" ? 1.30 : 1) *
                 (bKey === "void" ? 1.15 : 1) *
                 (hasRelic(player, "berserk_heart") && player.hp < player.max_hp * 0.5 ? 1.30 : 1);
  const elem = elementMult(atkEl, monster.element, player) * (1 + elemBonusOf(player)) * envAtk;
  const elemTag = elem > 1 ? GREEN + "克制！" + END + " " : elem < 1 ? GREY + "被抗… " + END : "";
  if (heavy) {
    if (Math.random() < 0.35) {
      add(log, GREY + "你蓄力劈下，却被闪开了。" + END);
      pause(0.5);
      return false;
    }
    damage = Math.max(1, Math.round(damageOf(attackOf(player) * 2, pierceDefense(player, monster)) * elem));
    add(log, elemTag + BOLD + "重击！" + END + " " + PURPLE + monster.name + END + " 受到 " +
             GOLD + damage + END + " 点伤害。");
  } else {
    // 普通攻击按"暴击率"决定暴击；暴击倍率 = 2 + 暴伤（v2.2 暴伤词条/圣光套能往上堆）
    crit = Math.random() < critOf(player);
    const mark = crit ? GOLD + "暴击！" + END + " " : "";
    damage = Math.max(1, Math.round(damageOf(attackOf(player) * (crit ? critMultOf(player) : 1), pierceDefense(player, monster)) * elem));
    add(log, elemTag + mark + "你击中 " + PURPLE + monster.name + END + "，造成 " + GOLD + damage + END + " 点伤害。");
  }
  dealDamage(player, monster, log, damage, crit);
  gainEnergy(player, log, crit ? 2 : 1);    // 命中攒能量，暴击攒更多
  // v2.2 武僧连击：普攻命中后按连击率追加一记 0.6 倍快拳（不叠连击、不吃重击挥空）
  if (!heavy && monster.hp > 0 && Math.random() < comboOf(player)) {
    const comboCrit = Math.random() < critOf(player);
    const comboDmg = Math.max(1, Math.round(damageOf(attackOf(player) * 0.6 * (comboCrit ? critMultOf(player) : 1), pierceDefense(player, monster)) * elem));
    add(log, GOLD + "连击！" + END + " 你顺势补上一拳，" + PURPLE + monster.name + END + " 再受 " + GOLD + comboDmg + END + " 点伤害。");
    dealDamage(player, monster, log, comboDmg, comboCrit);
  }
  pause(0.45);
  return monster.hp <= 0;
}

// ===== 连击能量条：命中攒能量，满了可放全屏大招（战斗临时字段，不存档）=====
const ENERGY_MAX = 5;
function gainEnergy(player, log, amount) {
  player.energy = Math.min(ENERGY_MAX, (player.energy || 0) + amount);
  if (player.energy >= ENERGY_MAX) add(log, GOLD + BOLD + "能量已满！" + END + GREY + "（点「大招」释放）" + END);
}
/** 大招：消耗全部能量，对怪造成 3 倍攻击的真实伤害（无视护甲），必中。 */
function useUltimate(player, monster, log) {
  player.energy = 0;
  const bKey = biomeOf(player.depth || 1).key;
  const damage = Math.max(1, Math.round(damageOf(attackOf(player) * 3, 0) * elementMult(attackElement(player), monster.element, player) * (1 + elemBonusOf(player)) * (bKey === "void" ? 1.15 : 1)));
  add(log, RED + BOLD + "★ 全屏大招！" + END + " 能量倾泻而出，" + PURPLE + monster.name + END +
           " 硬吃 " + GOLD + damage + END + " 点伤害！");
  flash("gold");
  dealDamage(player, monster, log, damage, true);
  pause(0.6);
  return monster.hp <= 0;
}

/**
 * 一次实际打出去的伤害要做的事：扣血、头顶飘字、暴击闪金边、按吸血比例回血。
 * 普通攻击、重击、主动技能都走这里，免得各写一遍、改一处漏三处。
 */
function dealDamage(player, monster, log, damage, crit) {
  monster.hp -= damage;
  floatDamage("-" + damage, crit);   // 怪物头顶飘出伤害数字
  if (crit) {
    flash("gold");           // 暴击时屏幕边缘闪一圈金边
    if (hasRelic(player, "vampire_fang")) {
      const f = heal(player, 3);
      if (f > 0) add(log, PURPLE + "血族獠牙吸取 " + f + " 点生命。" + END);
    }
  }
  const stole = Math.floor(damage * stealOf(player));
  if (stole > 0) {
    const gained = heal(player, stole);
    if (gained > 0) add(log, GREEN + "吸血：你夺回 " + gained + " 点生命。" + END);
  }
  // 骸骨骑士的骨刺：打它会被反伤；最后一下打死它就不反，免得同归于尽
  if (monster.thorns > 0 && damage > 0 && monster.hp > 0) {
    const hurt = Math.max(1, Math.floor(damage * monster.thorns));
    player.hp -= hurt;
    if (player.hp < 0) player.hp = 0;
    flash("red");
    add(log, RED + monster.name + " 的骨刺扎回来，你受到 " + hurt + " 点伤害。" + END);
  }
}

/**
 * 放一个主动技能。cooldowns 是这一场战斗的冷却表——每场战斗重新算，不用存进存档。
 * 返回 true 表示怪被打死了。
 */
function useSkill(player, monster, log, skill, cooldowns) {
  cooldowns[skill.key] = skill.cooldown;      // 这一场里它要歇这么多回合
  if (skill.key === "smash") {
    const damage = damageOf(attackOf(player) * 1.6, pierceDefense(player, monster));
    add(log, GOLD + BOLD + "强力打击！" + END + " " + PURPLE + monster.name + END +
             " 躲不掉，硬吃 " + GOLD + damage + END + " 点伤害。");
    dealDamage(player, monster, log, damage, false);
  } else if (skill.key === "double") {
    let total = 0;
    for (let i = 0; i < 2 && monster.hp > 0; i++) {
      const crit = Math.random() < critOf(player);
      const damage = damageOf(attackOf(player) * 0.7 * (crit ? critMultOf(player) : 1), pierceDefense(player, monster));
      total += damage;
      dealDamage(player, monster, log, damage, crit);
    }
    add(log, GOLD + BOLD + "二连击！" + END + " " + PURPLE + monster.name + END +
             " 一共挨了 " + GOLD + total + END + " 点伤害。");
  } else if (skill.key === "chainlight") {
    // 第 8 层·连锁闪电：连劈三下，每下各自判定暴击（暴伤词条在这里收益最大）
    let total = 0;
    for (let i = 0; i < 3 && monster.hp > 0; i++) {
      const crit = Math.random() < critOf(player);
      const damage = damageOf(attackOf(player) * 0.9 * (crit ? critMultOf(player) : 1), pierceDefense(player, monster));
      total += damage;
      dealDamage(player, monster, log, damage, crit);
    }
    add(log, GOLD + BOLD + "连锁闪电！" + END + " 三道雷光连环劈下，" + PURPLE + monster.name + END +
             " 一共挨了 " + GOLD + total + END + " 点伤害。");
  } else if (skill.key === "thrust") {
    const damage = damageOf(attackOf(player) * 1.3, pierceDefense(player, monster));
    add(log, GOLD + BOLD + "突刺！" + END + " " + PURPLE + monster.name + END +
             " 被刺穿，受到 " + GOLD + damage + END + " 点伤害。");
    dealDamage(player, monster, log, damage, false);
  } else if (skill.key === "thunder") {
    const damage = damageOf(attackOf(player) * 2.2, pierceDefense(player, monster));
    add(log, GOLD + BOLD + "雷霆一击！" + END + " " + PURPLE + monster.name + END +
             " 被劈中，受到 " + GOLD + damage + END + " 点伤害。");
    dealDamage(player, monster, log, damage, false);
  } else if (skill.key === "timestop") {
    // 第 7 层终极：1.5 倍攻击，并凝住时间让怪物下回合动不了
    const damage = damageOf(attackOf(player) * 1.5, pierceDefense(player, monster));
    add(log, GOLD + BOLD + "时之停滞！" + END + " " + PURPLE + monster.name + END +
             " 被凝在时间里，受到 " + GOLD + damage + END + " 点伤害。");
    dealDamage(player, monster, log, damage, false);
    if (monster.hp > 0) monster.stunned = true;
  } else if (skill.mult) {
    // 通用主动：伤害倍率写在技能表里，ignoreDef 的技能直接不吃护甲
    const defense = skill.ignoreDef ? 0 : pierceDefense(player, monster);
    const elem = (skill.elemBoost ? elementMult(attackElement(player), monster.element, player) : 1) * (1 + elemBonusOf(player));
    const damage = Math.max(1, Math.round(damageOf(attackOf(player) * skill.mult, defense) * elem));
    add(log, GOLD + BOLD + skill.name + "！" + END + " " + PURPLE + monster.name + END +
             (elem > 1 ? " " + GREEN + "元素克制！" + END : "") + " 受到 " + GOLD + damage + END + " 点伤害。");
    dealDamage(player, monster, log, damage, false);
  } else if (skill.key === "shatter") {
    // 碎甲重击：不吃护甲，专门收拾石像鬼、首领这种厚甲怪
    const damage = damageOf(attackOf(player) * 1.8, 0);
    add(log, GOLD + BOLD + "碎甲重击！" + END + " " + PURPLE + monster.name + END +
             " 的护甲被打穿，受到 " + GOLD + damage + END + " 点伤害。");
    dealDamage(player, monster, log, damage, false);
  } else if (monster.hp <= monster.max_hp * 0.35) {
    // 斩杀：血少了就一刀带走
    add(log, RED + BOLD + "斩杀！" + END + " " + PURPLE + monster.name + END + " 只剩 " +
             monster.hp + " 点血，被你一刀处决。" + END);
    dealDamage(player, monster, log, monster.hp, true);
  } else {
    const damage = damageOf(attackOf(player) * 1.2, pierceDefense(player, monster));
    add(log, GOLD + BOLD + "斩杀" + END + GREY + "（它血还太多，斩不动）" + END + " " +
             PURPLE + monster.name + END + " 受到 " + GOLD + damage + END + " 点伤害。");
    dealDamage(player, monster, log, damage, false);
  }
  pause(0.5);
  return monster.hp <= 0;
}

/**
 * 战斗里能放的主动技能，做成按钮。
 * 冷却还没好的干脆不摆出来——摆出来点了就得白等一回合，不如不点。
 */
function skillChoices(player, cooldowns) {
  return (player.skills || [])
    .map((key) => SKILL_BY_KEY[key])
    .filter((skill) => skill && skill.kind === "active" && !cooldowns[skill.key])
    .map((skill) => ({ key: skill.key, label: "★" + skill.name }));
}

/**
 * 怪物出手。round 是这一场打到了第几回合（首领每 3 回合放一次绝招）。
 * 出手前先按"闪避"判定，闪开了就一点伤害都不吃。
 */

/** v2.3 玩家扣血统一兜底：玄武盾核减伤 10%、不死鸟羽毛挡死一次。 */
function hurtPlayer(player, rawDmg, log, monsterElem) {
  const bKey = biomeOf(player.depth || 1).key;
  let dmg = rawDmg;
  if (bKey === "lava" && monsterElem === "fire") dmg = Math.round(dmg * 1.25);
  if (bKey === "void") dmg = Math.round(dmg * 1.15);
  if (hasRelic(player, "shield_core")) dmg = Math.max(1, Math.floor(dmg * 0.90));
  player.hp -= dmg;
  if (player.hp <= 0 && hasRelic(player, "phoenix") && !(player.relic_flags && player.relic_flags.phoenix)) {
    if (!player.relic_flags) player.relic_flags = {};
    player.relic_flags.phoenix = true;
    player.hp = Math.max(1, Math.floor(player.max_hp * 0.35));
    add(log, RED + BOLD + "不死鸟羽毛燃起金焰——替你挡下致命一击，恢复至 " + player.hp + " 生命！" + END);
    flash("gold");
  }
  return dmg;
}

function monsterStrike(player, monster, log, round) {
  // 多阶段首领：血掉到 2/3 进第 2 阶段（狂暴加攻），掉到 1/3 进第 3 阶段（更凶+每回合回血）
  if (monster.boss && monster.phase) {
    const ratio = monster.hp / monster.max_hp;
    if (monster.phase === 1 && ratio <= 0.66) {
      monster.phase = 2;
      monster.atk = Math.floor(monster.base_atk * 1.4);
      add(log, RED + BOLD + monster.name + " 进入第 2 阶段——双目赤红，攻势暴涨！" + END);
      flash("red");
    } else if (monster.phase === 2 && ratio <= 0.33) {
      monster.phase = 3;
      monster.atk = Math.floor(monster.base_atk * 1.8);
      add(log, RED + BOLD + monster.name + " 进入第 3 阶段——濒死狂化，伤口开始自愈！" + END);
      flash("red");
    }
    // 第 3 阶段每回合自愈 5%
    if (monster.phase === 3 && monster.hp > 0) {
      const healed = Math.min(monster.max_hp - monster.hp, Math.floor(monster.max_hp * 0.05));
      if (healed > 0) { monster.hp += healed; add(log, RED + monster.name + " 的血肉蠕动愈合，回复 " + healed + " 点。" + END); }
    }
  }
  // 镜像魔：每回合把自己的攻击抬到跟你当前攻击一样高（至少不低于原值），
  // 你越强它越凶，逼你速战速决、别靠堆攻击硬磨。
  if (monster.mirror) {
    const mimic = attackOf(player);
    if (mimic > monster.atk) {
      monster.atk = mimic;
      if (round === 1) add(log, PURPLE + monster.name + " 映出你的身影，攻击攀升到 " + mimic + "！" + END);
    }
  }
  // 第 12 回合起狂暴：拖得太久的仗必须分出胜负，
  // 不然“玩家打不动 + 女巫自己回血”会无限僵持下去。
  if (round >= 12) {
    if (round === 12) add(log, RED + BOLD + monster.name + " 狂暴了！它的攻击开始节节攀升。" + END);
    monster.atk = Math.ceil(monster.atk * 1.12);
  }
  // 残血自爆：血掉到三成以下它就抱着你一起炸，这一下躲不掉
  if (monster.boom && monster.hp <= monster.max_hp * 0.3) {
    const hurt = hurtPlayer(player, damageOf(monster.atk * 2.5, guardOf(player)), log, monster.element);
    flash("red");                    // 自爆把你炸伤了，屏幕边闪一下红
    monster.hp = 0;
    add(log, RED + BOLD + monster.name + " 全身发白，嘶嘶作响——轰！它炸成了碎片，你受到 " + hurt + " 点伤害。" + END);
    pause(0.8);
    return;
  }
  if (!monster.seeker && Math.random() < dodgeOf(player)) {
    add(log, CYAN + "你侧身一闪，" + monster.name + " 扑了个空。" + END);
    pause(0.4);
    return;
  }
  if (monster.boss && round % 3 === 0) {
    // 首领的绝招：一半概率是双倍重击，一半概率是吼一声回血
    if (Math.random() < 0.5) {
      const hurt = hurtPlayer(player, damageOf(monster.atk * 2, guardOf(player)), log, monster.element);
      flash("red");                  // 首领绝招砸中你，屏幕边闪一下红
      add(log, RED + BOLD + monster.name + " 高举双臂砸下——绝招！你受到 " + hurt + " 点伤害。" + END);
    } else {
      const healed = Math.min(monster.max_hp - monster.hp, Math.floor(monster.max_hp * 0.15));
      monster.hp += healed;
      add(log, RED + monster.name + " 仰头咆哮，伤口飞快愈合，回复 " + healed + " 点生命。" + END);
    }
    pause(0.6);
    return;
  }
  // 幽灵是虚体，你的防御对它没用
  const damage = hurtPlayer(player, damageOf(monster.atk, monster.pierce ? 0 : guardOf(player)), log, monster.element);
  flash("red");                      // 挨打了，屏幕边闪一下红
  if (monster.pierce) add(log, RED + monster.name + " 穿过你的护甲，你受到 " + damage + " 点伤害。" + END);
  else add(log, RED + monster.name + " 攻来，你受到 " + damage + " 点伤害。" + END);
  pause(0.45);
  // 盗宝贼：打中你就顺手摸走金币（打死它能把赃款加倍夺回）
  if (monster.thief && player.gold > 0) {
    const steal = Math.min(player.gold, 5 + monster.level * 2);
    if (steal > 0) {
      player.gold -= steal;
      monster.stolen = (monster.stolen || 0) + steal;
      add(log, GOLD + monster.name + " 顺手摸走了你 " + steal + " 枚金币！" + END);
    }
  }
  // 女巫一边打一边给自己念咒回血
  if (monster.regen > 0 && monster.hp > 0) {
    const healed = Math.min(monster.max_hp - monster.hp, Math.floor(monster.max_hp * monster.regen));
    if (healed > 0) {
      monster.hp += healed;
      add(log, GREEN + monster.name + " 咕哝着念了句咒语，恢复 " + healed + " 点生命。" + END);
      pause(0.35);
    }
  }
  // 诅咒术士：打中你就挂上持续掉血的诅咒（刷新成 3 回合）。战斗里每回合结算，战后自动消散。
  if (monster.curse && player.hp > 0) {
    player.curseTurns = 3;
    player.curseDmg = Math.max(2, Math.floor(monster.atk * 0.25));
    add(log, PURPLE + monster.name + " 在你身上刻下诅咒，接下来几回合会持续掉血！" + END);
  }
  // v2.2 噬魔蝙蝠：打中你时吸走 2 点能量——大招攒不起来，逼你靠普攻/技能速战
  if (monster.manaLeech && (player.energy || 0) > 0) {
    const drained = Math.min(2, player.energy);
    player.energy -= drained;
    add(log, PURPLE + monster.name + " 舔了舔你的伤口，吸走 " + drained + " 点能量！" + END);
  }
  // v2.2 巢穴蛛后：每 3 回合叫一只小蜘蛛助阵（最多 2 只），小蜘蛛每回合各咬你一口
  if (monster.summon && round % 3 === 0 && (monster.minions || 0) < 2) {
    monster.minions = (monster.minions || 0) + 1;
    add(log, PURPLE + monster.name + " 腹部鼓动，一只小蜘蛛从卵囊里钻了出来！（助阵 " + monster.minions + "/2）" + END);
  }
  if (monster.minions > 0 && player.hp > 0) {
    const bite = hurtPlayer(player, Math.max(1, damageOf(Math.floor(monster.atk * 0.35) * monster.minions, guardOf(player))), log, monster.element);
    flash("red");
    add(log, RED + monster.minions + " 只小蜘蛛扑上来撕咬，你受到 " + bite + " 点伤害。" + END);
  }
}

/**
 * 诅咒结算：每回合末扣一点血。curseTurns / curseDmg 是临时字段，
 * 不进存档（战斗结束就清零），所以老存档完全不受影响。
 */
function tickCurse(player, log) {
  if (!player.curseTurns || player.curseTurns <= 0) return;
  player.curseTurns -= 1;
  const hurt = player.curseDmg || 2;
  player.hp = Math.max(0, player.hp - hurt);
  flash("red");
  add(log, PURPLE + "诅咒灼烧着你，流失 " + hurt + " 点生命。" + END);
}

async function useItem(player, index, log) {
  const item = player.bag.splice(index, 1)[0];
  if (item.kind === "potion") {
    const gained = heal(player, item.value);
    add(log, GREEN + "你喝下 " + item.name + "，恢复 " + gained + " 点生命。" + END);
  } else if (item.kind === "weapon") {
    if (player.weapon) player.bag.push(player.weapon);
    player.weapon = item;
    add(log, GREEN + "你换上 " + item.name + "，攻击 +" + item.value + "。" + END);
  } else {
    if (player.armor) player.bag.push(player.armor);
    player.armor = item;
    add(log, GREEN + "你穿上 " + item.name + "，防御 +" + item.value + "。" + END);
  }
  pause(0.4);
}

async function openBag(player, log) {
  while (true) {
    const choice = await renderBag(player, log);
    if (choice === "0") return;
    if (choice === "X") {
      await disassembleFromBag(player, log);   // 分解模式：装备化作魔晶
      continue;
    }
    if (choice === "F") {
      await repairEquipped(player, log);       // 花 2 魔晶把身上武器/护甲全修满
      continue;
    }
    if (choice === "D") {
      await discardFromBag(player, log);   // 丢弃模式：再点一次编号就扔
      continue;
    }
    await useItem(player, Number(choice) - 1, log);
  }
}

/** v2.3 分解装备：把背包里不用的装备拆成魔晶（普通+1/稀有+3/史诗+6/传说+12）。 */
async function disassembleFromBag(player, log) {
  while (true) {
    const gear = player.bag.filter((it) => it.kind !== "potion");
    if (!gear.length) return;
    const rows = [BOLD + CYAN + "分解装备" + END + "   " + GREY + "现有魔晶 " + (player.shards || 0) + END, SEP];
    gear.forEach((item, i) => {
      const lines = itemRows(player, item);
      rows.push("[" + (i + 1) + "] " + lines[0] + "   " + CYAN + "+" + shardValue(item) + " 魔晶" + END);
      for (const line of lines.slice(1)) rows.push(line);
    });
    rows.push(SEP);
    show(rows, CYAN);
    const choices = gear.map((item, i) => ({ key: String(i + 1), label: (i + 1) + " " + item.name + "(+" + shardValue(item) + ")" }));
    choices.push({ key: "0", label: "返回" });
    const choice = await ask(choices);
    if (choice === "0") return;
    const target = gear[Number(choice) - 1];
    player.bag.splice(player.bag.indexOf(target), 1);
    const got = shardValue(target);
    player.shards = (player.shards || 0) + got;
    add(log, CYAN + "你把 " + target.name + " 分解，得到 " + got + " 颗魔晶。" + END);
    pause(0.3);
  }
}

/** v2.3 修复耐久：花 2 魔晶把身上受损的武器/护甲全修回满耐久。 */
async function repairEquipped(player, log) {
  if ((player.shards || 0) < repairCost() || !needsRepair(player)) return;
  player.shards -= repairCost();
  for (const slot of ["weapon", "armor"]) {
    if (player[slot]) player[slot].durability = player[slot].max_durability;
  }
  add(log, GREEN + BOLD + "消耗 2 魔晶，身上装备耐久全部回满！" + END);
  flash("white");
  pause(0.4);
}

/** 丢弃模式：列出编号，点哪个扔哪个，装备和药水都能扔。 */
async function discardFromBag(player, log) {
  if (!player.bag.length) return;
  const rows = [BOLD + RED + "丢弃哪件？" + END + "   " + GREY + "点编号就扔掉，点「返回」就留下" + END, SEP];
  player.bag.forEach((item, i) => {
    const lines = itemRows(player, item);
    rows.push("[" + (i + 1) + "] " + lines[0]);
    for (const line of lines.slice(1)) rows.push(line);
  });
  rows.push(SEP);
  show(rows, RED);
  const choices = player.bag.map((item, i) => ({ key: String(i + 1), label: (i + 1) + " " + item.name }));
  choices.push({ key: "0", label: "返回" });
  const choice = await ask(choices);
  if (choice === "0") return;
  const gone = player.bag.splice(Number(choice) - 1, 1)[0];
  add(log, GREY + "你把 " + gone.name + " 丢掉了。" + END);
  pause(0.3);
}

/**
 * 打完一场，身上两件装备各磨掉 1 点耐久，磨到 0 就当场损毁。
 * 这是逼你一直换装备的地方：捡到更好的就换上，老祖宗那把剑迟早会断。
 */
function wearGear(player, log) {
  for (const slot of ["weapon", "armor"]) {
    const item = player[slot];
    if (!item) continue;
    if (hasRelic(player, "whetstone") && Math.random() < 0.5) continue;
    item.durability = durabilityOf(item) - 1;
    if (item.durability > 0) continue;
    player[slot] = null;
    add(log, RED + BOLD + "你的 " + item.name + " 耐久耗尽，" +
             (slot === "weapon" ? "断成了两截" : "碎成了碎片") + "！" + END);
  }
}

/** 幽灵王：第一次被打死会满血复活（只复活一次），复活后攻击涨一成。返回 true 表示它活了。 */
function tryReborn(monster, log) {
  if (!monster.reborn || monster.rebornUsed || monster.hp > 0) return false;
  monster.rebornUsed = true;
  monster.hp = monster.max_hp;
  monster.atk = Math.ceil(monster.atk * 1.1);
  add(log, PURPLE + BOLD + monster.name + " 的怨气重新凝聚——它满血复活了！" + END);
  flash("white");
  pause(0.7);
  return true;
}

/** 分裂史莱姆死后裂出来的小只：血薄攻低，奖励也少，不会再裂。 */
function splitChild(parent) {
  const hp = Math.max(4, Math.floor(parent.max_hp * 0.4));
  return {
    name: "小史莱姆", level: parent.level,
    max_hp: hp, hp: hp,
    atk: Math.max(2, Math.floor(parent.atk * 0.6)),
    defense: Math.floor((parent.defense || 0) * 0.5),
    xp: Math.max(1, Math.floor(parent.xp * 0.3)),
    gold: Math.max(1, Math.floor(parent.gold * 0.3)),
    dodge: 0, pierce: false, boom: false, regen: 0, armor: 1,
    thorns: 0, seeker: false, split: false, flee: 0, mirror: false, curse: false,
  };
}

/**
 * 一场遭遇的外壳：先打本体，打完清掉诅咒；
 * 如果是分裂怪且被打死（不是逃跑），就裂成两只小的接着打（首领不裂，免得没完没了）。
 */
async function fight(player, monster, log) {
  await fightCore(player, monster, log);
  player.curseTurns = 0;       // 诅咒只在战斗里生效，战后消散
  player.curseDmg = 0;
  if (monster.hp <= 0 && monster.split && !monster.boss && !monster.splitDone) {
    monster.splitDone = true;
    add(log, GREEN + BOLD + monster.name + " 啪地裂成两只小史莱姆，扑了上来！" + END);
    pause(0.6);
    for (let i = 0; i < 2 && player.hp > 0; i++) {
      await fight(player, splitChild(monster), log);
    }
  }
}

async function fightCore(player, monster, log) {
  if (monster.boss && !(await bossWarning(player, monster))) {
    add(log, GREY + "你退回石阶，避开了 " + monster.name + "。" + END);
    pause(0.6);
    return;
  }
  add(log, PURPLE + monster.name + " 挡住了去路！" + END);
  pause(0.6);
  wearGear(player, log);         // 真打起来了，武器和护甲各磨掉一点
  recordSeen(player, monster);   // 图鉴：这只怪见过了
  player.energy = 0;             // 每场战斗能量从零攒
  const cooldowns = {};          // 主动技能的冷却，只在这一场里算
  let round = 0;                 // 打到第几回合（首领每 3 回合放绝招）
  // 怪血归零时：幽灵王会先原地复活一次；不然才结算胜利。
  // 返回 true 表示战斗已经结束（胜利已结算），false 表示还得接着打。
  const settle = async () => {
    if (monster.hp > 0) return false;
    if (tryReborn(monster, log)) return false;
    await victory(player, monster, log);
    return true;
  };
  while (player.hp > 0) {
    renderCombat(player, monster, log);
    // 能量满了才摆出「大招」按钮
    const ultChoice = (player.energy || 0) >= ENERGY_MAX ? [{ key: "U", label: "★大招" }] : [];
    const choice = await ask(CHOICES_COMBAT.concat(skillChoices(player, cooldowns)).concat(ultChoice));
    if (choice === "3") {
      await openBag(player, log);
      add(log, GREY + "你翻背包的工夫，怪物又逼近了一步。" + END);
    } else if (choice === "4") {
      if (Math.random() < 0.75) {
        add(log, GREY + "你转身就跑，逃掉了。" + END);
        pause(0.4);
        return;
      }
      add(log, RED + "逃跑失败！" + END);
    } else if (choice === "U") {
      if (useUltimate(player, monster, log) && await settle()) return;
    } else if (choice === "1") {
      if (playerStrike(player, monster, log, false) && await settle()) return;
    } else if (choice === "2") {
      if (playerStrike(player, monster, log, true) && await settle()) return;
    } else if (useSkill(player, monster, log, SKILL_BY_KEY[choice], cooldowns)) {
      if (await settle()) return;
    }
    if (player.hp > 0) {
      round += 1;
      // 宝藏哥布林：每回合有概率抱着钱袋溜走，你追不上就白忙一场（所以要先手秒它）
      if (monster.flee && Math.random() < monster.flee) {
        add(log, GOLD + monster.name + " 抱着钱袋一溜烟钻进了石缝，没影了！" + END);
        pause(0.6);
        return;
      }
      // 宠物先帮你一下（攻击型可能直接补刀打死怪）
      petAct(player, monster, log);
      if (monster.hp <= 0 && await settle()) return;
      if (monster.stunned) {
        // 时之停滞：这一回合怪物被凝在时间里，动不了
        monster.stunned = false;
        add(log, CYAN + monster.name + " 被时间凝住了，这一回合动弹不得！" + END);
      } else {
        monsterStrike(player, monster, log, round);
      }
      // 自爆的怪会把自己炸死，那也算你打赢了
      if (monster.hp <= 0 && await settle()) return;
      // 诅咒持续掉血（诅咒术士挂上的）
      tickCurse(player, log);
      if (player.hp <= 0) return;
      // 吸血光环是回合结束回血，挨完打才结算
      if (hasSkill(player, "aura")) {
        const gained = heal(player, Math.max(1, Math.floor(player.max_hp * 0.03)));
        if (gained > 0) add(log, GREEN + "吸血光环夺回 " + gained + " 点生命。" + END);
      }
      // 冷却往前走一格
      for (const key of Object.keys(cooldowns)) cooldowns[key] = Math.max(0, cooldowns[key] - 1);
    }
  }
}

async function bossWarning(player, monster) {
  const rows = [
    BOLD + RED + "首领挡路！" + END, SEP,
    PURPLE + monster.name + END + "   " + GREY + "Lv." + monster.level + END,
    "敌血 " + bar(monster.hp, monster.max_hp, 18, PURPLE) + monsterTrait(monster),
    "敌攻 " + monster.atk + "   预计每回合承受 " + estimateHit(monster.atk, guardOf(player)) + " 点",
    SEP,
    "你的 生命 " + player.hp + "/" + player.max_hp + "   攻击 " + attackOf(player) +
      "   防御 " + guardOf(player),
    SEP,
    RED + "它每 3 回合放一次绝招：双倍重击，或者自己回血。" + END,
    PURPLE + "打赢它，必定掉一件" + BOLD + (player.depth >= 15 ? "金色传说" : "紫色史诗") + END + PURPLE + "装备。" + END,
    GREY + "打不过可以先撤，补血换装备再下来。" + END,
  ];
  show(rows, RED);
  return (await ask(CHOICES_BOSS)) === "1";
}

async function chest(player, log) {
  add(log, GOLD + "地上有一只宝箱，你撬开了它……" + END);
  pause(0.8);
  const roll = Math.random();
  let item = null;
  if (roll < 0.45) {
    item = randomItem(player.depth, true);
    add(log, GREEN + "获得装备：" + itemName(item) + "（+" + item.value + "）" + qualityTag(item) + END);
    if (item.perfect) flash("white");
  } else if (roll < 0.75) {
    const coins = (10 + Math.floor(Math.random() * 11)) * player.depth;
    player.gold += coins;
    add(log, GOLD + "获得 " + coins + " 枚金币。" + END);
  } else {
    item = randomItem(player.depth, false);
    add(log, GREEN + "获得 " + item.name + "。" + END);
  }
  if (item) {
    if (player.bag.length < BAG_LIMIT) player.bag.push(item);
    else add(log, RED + "可惜背包满了，只能把它丢下。" + END);
  }
  pause(0.7);
}

// ===== 神秘宝箱：赌运气。花一笔金币开箱，可能爆极品，也可能开出陷阱 =====
async function mysteryBox(player, log) {
  const price = 25 + player.depth * 6;
  add(log, PURPLE + "一只缠着锁链的黑匣子嵌在墙里，匣面刻着：“命运，标价出售。”" + END);
  show([
    BOLD + PURPLE + "※ 神秘宝箱" + END, SEP,
    "不知道里面是宝是祸——开箱要付 " + GOLD + price + " 金币" + END,
    GREY + "可能：极品装备 / 一大笔金币 / 高级药水 / 也可能是陷阱" + END,
    "你的金币 " + GOLD + player.gold + END,
  ], PURPLE);
  const choice = await ask([
    { key: "1", label: "开箱（-" + price + "金币）" },
    { key: "2", label: "不碰它" },
  ]);
  if (choice === "2") { add(log, GREY + "你绕开了黑匣子，锁链在背后轻轻晃。" + END); pause(0.5); return; }
  if (player.gold < price) { add(log, GREY + "金币不够，匣子纹丝不动。" + END); pause(0.5); return; }
  player.gold -= price;
  pause(0.7);
  const roll = Math.random();
  if (roll < 0.30) {
    // 极品装备：强制史诗以上，且大概率摇满
    const loot = randomItem(player.depth, true, Math.random() < 0.35 ? "legendary" : "epic");
    loot.perfect = true;
    if (player.bag.length >= BAG_LIMIT) makeRoom(player, log);
    player.bag.push(loot);
    add(log, lootColor(loot) + BOLD + "匣子弹开，金光冲天——" + gearWrap(loot, itemName(loot)) + rainbow("★极品") + "！" + END);
    flash("white");
  } else if (roll < 0.55) {
    const coins = (30 + Math.floor(Math.random() * 31)) * player.depth;
    player.gold += coins;
    add(log, GOLD + "匣子里滚出 " + coins + " 枚金币，叮当作响！" + END);
    flash("gold");
  } else if (roll < 0.78) {
    const item = { kind: "potion", name: "大回血药水", value: 60 };
    if (player.bag.length < BAG_LIMIT) player.bag.push(item);
    add(log, GREEN + "匣中静静躺着一瓶 " + item.name + "。" + END);
  } else {
    const damage = damageOf(10 + player.depth * 3, guardOf(player));
    player.hp = Math.max(0, player.hp - damage);
    flash("red");
    add(log, RED + BOLD + "匣中喷出毒针！你受到 " + damage + " 点伤害。" + END);
  }
  pause(0.7);
}

// ===== 赌徒的骰子：押金币赌大小，五五开翻倍或归零 =====
async function gambler(player, log) {
  const stake = 20 + player.depth * 5;
  show([
    BOLD + GOLD + "※ 赌徒的骰子" + END, SEP,
    "一个蒙面赌徒摇着骰盅：“押大押小？赢了翻倍，输了归我。”",
    GREY + "押 " + stake + " 金 → 赢了拿回 " + (stake * 2) + " 金；输了本金归他" + END,
    "你有 " + GOLD + player.gold + END + " 金币",
  ], GOLD);
  const choice = await ask([
    { key: "1", label: "押 " + stake + " 金" },
    { key: "2", label: "不赌" },
  ]);
  if (choice === "2") { add(log, GREY + "你摆摆手走开了，赌徒耸耸肩。" + END); pause(0.5); return; }
  if (player.gold < stake) { add(log, GREY + "你掏不出赌注，赌徒嗤笑着走了。" + END); pause(0.5); return; }
  player.gold -= stake;
  pause(0.6);
  if (Math.random() < 0.5) {
    player.gold += stake * 2;
    add(log, GOLD + "骰子停下——你赢了！赌徒不情愿地丢给你 " + (stake * 2) + " 枚金币。" + END);
    flash("gold");
  } else {
    add(log, RED + "骰子停下——你输了。" + stake + " 枚金币进了赌徒的口袋。" + END);
  }
  pause(0.6);
}

async function fountain(player, log) {
  add(log, CYAN + "一眼泉水泛着微光……" + END);
  pause(0.6);
  const gained = heal(player, Math.floor(player.max_hp * 2 / 3));
  add(log, GREEN + "你喝了几口，恢复 " + gained + " 点生命。" + END);
  pause(0.5);
}

async function trap(player, log) {
  add(log, RED + "脚下石砖一沉——是陷阱！" + END);
  pause(0.7);
  const damage = damageOf(8 + player.depth * 2, guardOf(player));
  player.hp -= damage;
  add(log, RED + "尖刺从地缝弹出，你受到 " + damage + " 点伤害。" + END);
  pause(0.6);
  if (player.gold > 0 && Math.random() < 0.3) {
    const lost = Math.min(player.gold, (5 + Math.floor(Math.random() * 11)) * player.depth);
    player.gold -= lost;
    add(log, GOLD + "钱袋被划破了，掉了 " + lost + " 枚金币。" + END);
    pause(0.5);
  }
}

async function portal(player, log) {
  player.depth += pickOne([1, 2]);
  add(log, CYAN + "符文一闪，你被传送到第 " + player.depth + " 层。" + END);
  pause(0.8);
  const gained = heal(player, Math.max(1, Math.floor(player.max_hp / 5)));
  if (gained) {
    add(log, GREEN + "门的余辉让你恢复 " + gained + " 点生命。" + END);
    pause(0.4);
  }
}

async function rest(player, log) {
  if (Math.random() < 0.15) {
    add(log, RED + "你刚坐下，阴影里就扑出一只怪物！" + END);
    pause(0.5);
    await fight(player, spawn(player.depth), log);
    return;
  }
  const gained = heal(player, Math.max(12, Math.floor(player.max_hp / 2)));
  add(log, GREEN + "你靠着石壁歇了一会儿，恢复 " + gained + " 点生命。" + END);
  pause(0.5);
}

const priceOf = (item) => item.value * (item.kind === "potion" ? 3 : 18);
const healPrice = (player) => 20 + player.depth * 8;

async function shop(player, log) {
  const stock = [];
  for (let i = 0, n = 2 + Math.floor(Math.random() * 2); i < n; i++) {
    const item = randomItem(player.depth, Math.random() < 0.6);
    item.price = priceOf(item);
    stock.push(item);
  }
  add(log, GOLD + "一个背着口袋的流浪商人拦住你：“看看货？”" + END);
  pause(0.6);
  let notice = "";
  while (true) {
    const rows = [BOLD + "流浪商人" + END + "   " + GREY + "你有 " + player.gold + " 金币" + END, SEP];
    stock.forEach((item, i) => {
      const color = player.gold >= item.price ? GOLD : RED;
      const lines = itemRows(player, item);
      rows.push("[" + (i + 1) + "] " + lines[0] + "   " + color + item.price + " 金" + END);
      for (const line of lines.slice(1)) rows.push(line);
    });
    rows.push(SEP, "[H] 花 " + healPrice(player) + " 金把血回满");
    if (notice) rows.push(notice);
    show(rows, GOLD);

    const choices = stock.map((item, i) => ({ key: String(i + 1), label: item.name + " " + item.price + "金" }));
    choices.push({ key: "H", label: "回满血 " + healPrice(player) + "金" });
    choices.push({ key: "0", label: "离开" });
    const choice = await ask(choices);
    notice = "";

    if (choice === "0") {
      add(log, GREY + "商人挥手告别。" + END);
      pause(0.4);
      return;
    }
    if (choice === "H") {
      const price = healPrice(player);
      if (player.hp >= player.max_hp) notice = GREY + "你一点伤都没有，商人笑了笑。" + END;
      else if (player.gold < price) notice = RED + "钱不够。" + END;
      else {
        player.gold -= price;
        notice = GREEN + "敷上药，恢复 " + heal(player, player.max_hp) + " 点生命。" + END;
      }
      pause(0.7);
      continue;
    }
    const index = Number(choice) - 1;
    const item = stock[index];
    if (player.gold < item.price) {
      notice = RED + "钱不够。" + END;
    } else if (player.bag.length >= BAG_LIMIT) {
      notice = RED + "背包满了。" + END;
    } else {
      player.gold -= item.price;
      stock.splice(index, 1);
      delete item.price;
      player.bag.push(item);
      notice = GREEN + "买下 " + item.name + "，收进背包。" + END;
      if (!stock.length) {
        pause(0.7);
        add(log, GREY + "商人收摊走了。" + END);
        return;
      }
    }
    pause(0.7);
  }
}

// ===== v2.2 限时商人：只卖一件狠货（至少史诗），价格七折，买不买随你 =====
// 跟流浪商人的区别：货只有一件、品质保底史诗、深层有机会出传说，而且打折。
// 撞见概率写在 advance() 的路线表里（左路 6%、右路 8%）。
async function timedMerchant(player, log) {
  const rarity = Math.random() < Math.min(0.35, 0.10 + player.depth * 0.015) ? "legendary" : "epic";
  const item = randomItem(player.depth, true, rarity);
  const price = Math.floor(priceOf(item) * 0.7);   // 七折狠货
  add(log, GOLD + "一个戴斗篷的商人从阴影里闪出来：“就这一件，过时不候。”" + END);
  pause(0.6);
  const lines = itemRows(player, item);
  const rows = [
    BOLD + GOLD + "※ 限时商人" + END + "   " + GREY + "你有 " + player.gold + " 金币" + END, SEP,
    ...lines,
    SEP,
    "只要 " + GOLD + BOLD + price + " 金" + END + GREY + "（原价 " + priceOf(item) + "，七折）" + END,
    GREY + "他随时会走——错过就没了。" + END,
  ];
  show(rows, GOLD);
  const choice = await ask([
    { key: "1", label: "买下（" + price + "金）" },
    { key: "2", label: "太贵了，不要" },
  ]);
  if (choice === "1") {
    if (player.gold < price) {
      add(log, RED + "钱不够，商人啧了一声，消失在阴影里。" + END);
    } else if (player.bag.length >= BAG_LIMIT) {
      add(log, RED + "背包满了，商人摇摇头走了。" + END);
    } else {
      player.gold -= price;
      player.bag.push(item);
      add(log, GREEN + "你买下 " + itemName(item) + qualityTag(item) + "，商人一闪就不见了。" + END);
      if (item.perfect) flash("white");
      recordSeen(player, null, item);
    }
  } else {
    add(log, GREY + "斗篷一翻，商人没了影，只剩地上一枚脚印。" + END);
  }
  pause(0.6);
}

// ===== 铁匠铺：强化身上装备 / 合成背包里的两件同部位装备 =====
// 强化：花金币把武器或护甲的基础值 +1，最多强化 5 次（记在 item.enhance 上，跟着存档走）。
// 合成：选背包里两件同部位装备，熔成一件——基础值取两者较高者再 +2，品质取较高者，
//       词条合并去重（最多 3 条），耐久回满。两件材料消失，产物进背包。
const ENHANCE_MAX = 5;
const enhancePrice = (item) => 30 + (item.enhance || 0) * 25 + player_depth_price(item);
function player_depth_price(item) { return (item.value || 0) * 4; }

async function blacksmith(player, log) {
  add(log, GOLD + "火星四溅，一个赤膊的铁匠抡着锤子：“要打磨，还是熔了重铸？”" + END);
  pause(0.6);
  let notice = "";
  while (true) {
    const rows = [BOLD + "铁匠铺" + END + "   " + GREY + "你有 " + player.gold + " 金币" + END, SEP];
    const w = player.weapon, a = player.armor;
    rows.push("[1] 强化武器 " + (w ? itemName(w) + " +" + w.value + "（已强化 " + (w.enhance || 0) + "/" + ENHANCE_MAX + "）" : GREY + "空手" + END));
    if (w && (w.enhance || 0) < ENHANCE_MAX) rows.push("    " + GREY + "花 " + enhancePrice(w) + " 金，攻击 +1" + END);
    rows.push("[2] 强化护甲 " + (a ? itemName(a) + " +" + a.value + "（已强化 " + (a.enhance || 0) + "/" + ENHANCE_MAX + "）" : GREY + "布衣" + END));
    if (a && (a.enhance || 0) < ENHANCE_MAX) rows.push("    " + GREY + "花 " + enhancePrice(a) + " 金，防御 +1" + END);
    rows.push("[3] 合成装备 " + GREY + "（背包里两件同部位 → 一件更强）" + END);
    rows.push("[4] 附魔武器 " + (w
      ? (w.enchant ? ELEMENTS[w.enchant].color + "已附魔：" + ELEMENTS[w.enchant].name + "系" + END : GREY + "未附魔（花 " + enchantPrice(w) + " 金，给武器附上元素，普攻/大招按这个元素克制算）" + END)
      : GREY + "空手" + END));
    rows.push("[5] 魔晶重铸 " + GREY + "（花 5 魔晶重摇武器词条，现有魔晶 " + (player.shards || 0) + "）" + END);
    if (notice) rows.push(SEP, notice);
    show(rows, GOLD);

    const choice = await ask([
      { key: "1", label: "强化武器" },
      { key: "2", label: "强化护甲" },
      { key: "3", label: "合成装备" },
      { key: "4", label: "附魔武器" },
      { key: "5", label: "魔晶重铸（5魔晶）" },
      { key: "0", label: "离开" },
    ]);
    notice = "";
    if (choice === "0") { add(log, GREY + "铁匠又抡起了锤子。" + END); pause(0.4); return; }
    if (choice === "4") {
      notice = await enchantWeapon(player, log);
      pause(0.6);
      continue;
    }
    if (choice === "5") {
      if (!player.weapon) notice = RED + "空着手没法重铸。" + END;
      else if ((player.shards || 0) < 5) notice = RED + "魔晶不够（需要 5 颗，去背包分解装备吧）。" + END;
      else {
        player.shards -= 5;
        const r = player.weapon.rarity === "common" ? "rare" : player.weapon.rarity;
        player.weapon.affixes = rollAffixes(r);
        notice = CYAN + "魔晶熔入 " + player.weapon.name + "——词条重摇完毕！" + END;
        flash("white");
      }
      pause(0.6);
      continue;
    }
    if (choice === "1" || choice === "2") {
      const item = choice === "1" ? player.weapon : player.armor;
      if (!item) notice = RED + "这个部位空着，没东西可强化。" + END;
      else if ((item.enhance || 0) >= ENHANCE_MAX) notice = GREY + "已经强化到顶了。" + END;
      else if (player.gold < enhancePrice(item)) notice = RED + "钱不够。" + END;
      else {
        player.gold -= enhancePrice(item);
        item.value += 1;
        item.enhance = (item.enhance || 0) + 1;
        notice = GREEN + "叮叮当当——" + item.name + " 基础值 +1，现在 +" + item.value + "。" + END;
        flash("gold");
      }
      pause(0.6);
      continue;
    }
    // 合成
    notice = await forgeMerge(player, log);
    pause(0.6);
  }
}

// ===== 附魔：给武器刻上元素（火/冰/雷），普攻和大招改用武器的元素去算克制 =====
const enchantPrice = (item) => 60 + (item.value || 0) * 5;

async function enchantWeapon(player, log) {
  const w = player.weapon;
  if (!w) return RED + "空着手没法附魔。" + END;
  const price = enchantPrice(w);
  const rows = [BOLD + "附魔武器" + END + "   " + GREY + w.name + "（花 " + price + " 金）" + END, SEP,
    GREY + "附上元素后，普攻和大招都按武器元素算克制（火克雷→雷克冰→冰克火）" + END];
  ELEMENT_KEYS.forEach((key, i) => {
    const e = ELEMENTS[key];
    rows.push("[" + (i + 1) + "] " + e.color + BOLD + e.name + "系" + END + "  " + GREY + "克制" + ELEMENTS[e.beats].name + "系" + END);
  });
  rows.push(SEP, "你有 " + GOLD + player.gold + " 金币" + END);
  show(rows, GOLD);
  const choices = ELEMENT_KEYS.map((key, i) => ({ key: String(i + 1), label: ELEMENTS[key].name + "系附魔" }));
  choices.push({ key: "0", label: "返回" });
  const c = await ask(choices);
  if (c === "0") return "";
  if (player.gold < price) return RED + "钱不够。" + END;
  const key = ELEMENT_KEYS[Number(c) - 1];
  player.gold -= price;
  w.enchant = key;
  flash("gold");
  add(log, GOLD + "铁匠往 " + w.name + " 上刻下符文——附魔" + ELEMENTS[key].name + "系！" + END);
  return GREEN + w.name + " 已附魔：" + ELEMENTS[key].name + "系。" + END;
}

/** 合成子界面：列出背包里的装备，选两件同部位的熔成一件。返回一句提示。 */
async function forgeMerge(player, log) {
  const gear = player.bag.map((item, i) => ({ item, i })).filter((x) => x.item.kind !== "potion");
  if (gear.length < 2) return GREY + "背包里至少要有两件装备才能合成。" + END;
  const rows = [BOLD + "合成：先选第一件" + END + "   " + GREY + "点「返回」取消" + END, SEP];
  gear.forEach((x, n) => {
    const lines = itemRows(player, x.item);
    rows.push("[" + (n + 1) + "] " + lines[0]);
  });
  show(rows, GOLD);
  const choices = gear.map((x, n) => ({ key: String(n + 1), label: (n + 1) + " " + x.item.name }));
  choices.push({ key: "0", label: "返回" });
  const c1 = await ask(choices);
  if (c1 === "0") return "";
  const first = gear[Number(c1) - 1];

  // 第二件只能选同部位的
  const matches = gear.filter((x) => x.i !== first.i && x.item.kind === first.item.kind);
  if (!matches.length) return GREY + "没有另一件同部位的装备能跟它合成。" + END;
  const rows2 = [BOLD + "合成：再选一件同部位的" + END + "   " + GREY + "第一件：" + first.item.name + END, SEP];
  matches.forEach((x, n) => {
    const lines = itemRows(player, x.item);
    rows2.push("[" + (n + 1) + "] " + lines[0]);
  });
  show(rows2, GOLD);
  const choices2 = matches.map((x, n) => ({ key: String(n + 1), label: (n + 1) + " " + x.item.name }));
  choices2.push({ key: "0", label: "返回" });
  const c2 = await ask(choices2);
  if (c2 === "0") return "";
  const second = matches[Number(c2) - 1];

  const merged = mergeItems(first.item, second.item);
  // 从背包里删掉两件材料（按原下标从大到小删，免得错位），产物塞进去
  const idxs = [first.i, second.i].sort((a, b) => b - a);
  for (const i of idxs) player.bag.splice(i, 1);
  player.bag.push(merged);
  add(log, GOLD + BOLD + "炉火轰鸣，两件装备熔成了一件：" + itemName(merged) + " +" + merged.value + qualityTag(merged) + END);
  flash("white");
  return GREEN + "合成成功：" + merged.name + " +" + merged.value + "，收进背包。" + END;
}

/** 把两件同部位装备熔成一件：基础值取高者 +2，品质取高者，词条合并去重最多 3 条，耐久回满。 */
function mergeItems(a, b) {
  const rank = { common: 0, rare: 1, epic: 2, legendary: 3 };
  const rarity = rank[a.rarity] >= rank[b.rarity] ? a.rarity : b.rarity;
  const info = RARITIES[rarity];
  const value = Math.max(a.value, b.value) + 2;
  const seen = new Set();
  const affixes = [];
  for (const affix of [...(a.affixes || []), ...(b.affixes || [])]) {
    if (seen.has(affix.key)) continue;
    seen.add(affix.key);
    affixes.push({ key: affix.key, value: affix.value });
    if (affixes.length >= 3) break;
  }
  return {
    kind: a.kind, name: a.value >= b.value ? a.name : b.name,
    rarity, value, perfect: false, affixes,
    durability: info.durability, max_durability: info.durability,
  };
}

async function advance(player, log) {
  const prevBiome = biomeOf(player.depth || 1);
  player.depth += 1;
  player.best_depth = Math.max(player.best_depth || 1, player.depth);
  checkAchievements(player, log);
  const newBiome = biomeOf(player.depth);
  add(log, "你沿着石阶下到第 " + player.depth + " 层。");
  if (newBiome.key !== prevBiome.key) {
    add(log, newBiome.color + BOLD + "踏入新区域【" + newBiome.name + "】" + END + GREY + "——" + newBiome.desc + END);
    flash("white");
  }
  pause(0.4);
  // 第 5、10、15… 层是固定首领，不掷骰子，它就在楼梯口等着
  if (player.depth % 5 === 0) {
    if ((player.prestige || 0) >= 1 && player.depth % 10 === 0) {
      // 二周目隐藏首领：第 10、20… 层换成「深渊君主」，更凶，必掉传说
      const hidden = spawn(player.depth, true);
      hidden.name = "隐藏首领·深渊君主";
      hidden.hidden = true;
      hidden.max_hp = Math.floor(hidden.max_hp * 1.3);
      hidden.hp = hidden.max_hp;
      hidden.atk = Math.floor(hidden.atk * 1.2);
      await fight(player, hidden, log);
    } else {
      await fight(player, spawn(player.depth, true), log);
    }
    return;
  }
  // 第 8 层起，有一定概率撞上深渊祭坛（卖血换攻击 / 献金回血）
  if (player.depth >= 8 && Math.random() < ALTAR_ODDS) {
    await deepAltar(player, log);
    return;
  }
  // 没宠物时，小概率撞见受伤的小动物，可以收为宠物
  if (!player.pet && Math.random() < PET_ODDS) {
    await rescuePet(player, log);
    return;
  }
  // 分支路线：左路险中求富（多战斗/精英/宝箱），右路稳妥（多泉水/商店/空房）
  const route = await chooseRoute(player, log);
  const roll = Math.random();
  if (route === "left") {
    if (roll < 0.52) await fight(player, Math.random() < ELITE_ODDS + 0.08 ? spawnElite(player.depth) : spawn(player.depth), log);
    else if (roll < 0.66) await chest(player, log);
    else if (roll < 0.75) await mysteryBox(player, log);
    else if (roll < 0.82) await gambler(player, log);
    else if (roll < 0.88) await timedMerchant(player, log);   // v2.2 限时商人（左路 6%）
    else if (roll < 0.94) await trap(player, log);
    else await blacksmith(player, log);
  } else {
    if (roll < 0.28) await fight(player, spawn(player.depth), log);
    else if (roll < 0.43) await fountain(player, log);
    else if (roll < 0.58) await shop(player, log);
    else if (roll < 0.67) await blacksmith(player, log);
    else if (roll < 0.76) await chest(player, log);
    else if (roll < 0.84) await gambler(player, log);
    else if (roll < 0.92) await timedMerchant(player, log);   // v2.2 限时商人（右路 8%）
    else { add(log, GREY + "这一层空荡荡的，只有滴水声。" + END); pause(0.5); }
  }
}

// ===== 分支路线：每层岔路二选一 =====
async function chooseRoute(player, log) {
  show([
    BOLD + "岔路口" + END + "   " + GREY + "第 " + player.depth + " 层" + END, SEP,
    RED + "左路" + END + "  怪多宝多，险中求富",
    CYAN + "右路" + END + "  安全稳妥，泉水商店多",
  ], CYAN);
  return (await ask([{ key: "L", label: "走左路（险）" }, { key: "R", label: "走右路（稳）" }])) === "L" ? "left" : "right";
}

// ===== 宠物救援：撞见受伤的小动物，收为同伴 =====
const PET_ODDS = 0.10;
async function rescuePet(player, log) {
  const kindKey = pickOne(Object.keys(PET_KINDS));
  const kind = PET_KINDS[kindKey];
  add(log, GREEN + "石缝里传来微弱的呜咽——一只受伤的" + kind.name + "蜷在那儿。" + END);
  show([
    BOLD + GREEN + "※ 受伤的小动物" + END, SEP,
    kind.color + kind.name + END + "  " + GREY + kind.text + END,
    "救下它，它会跟着你一起冒险。",
  ], GREEN);
  const choice = await ask([
    { key: "1", label: "救下它（收为宠物）" },
    { key: "2", label: "悄悄离开" },
  ]);
  if (choice === "1") {
    player.pet = { kind: kindKey, level: 1 };
    add(log, GREEN + BOLD + kind.name + " 蹭了蹭你的手，成了你的同伴！" + END);
    flash("white");
  } else {
    add(log, GREY + "你放轻脚步走开了，呜咽声渐渐远了。" + END);
  }
  pause(0.6);
}


// ===== 八、云端存档 =====
// 存档的形状跟 Python 版一模一样：{ player: {...}, log: [...] }
// 所以两边存的东西是可以互相读的。

function playerToSave(player) {
  const saved = {};
  for (const key of SAVE_FIELDS) saved[key] = player[key];
  return saved;
}

async function saveToCloud(slot, player, log) {
  const data = { player: playerToSave(player), log: log.slice(-8) };
  await api("/api/save", { method: "POST", body: JSON.stringify({ slot: slot, data: data }) });
}

async function loadFromCloud(slot) {
  const res = await api("/api/load?slot=" + slot);
  if (!res.data || !res.data.player) return null;
  const player = Object.assign(newPlayer(), res.data.player);
  // 老存档没有这些新字段，就地补默认，不会坏档
  if (!Array.isArray(player.achievements)) player.achievements = [];
  if (typeof player.best_depth !== "number") player.best_depth = player.depth || 1;
  if (!Array.isArray(player.seen_monsters)) player.seen_monsters = [];
  if (!Array.isArray(player.seen_items)) player.seen_items = [];
  if (typeof player.prestige !== "number") player.prestige = 0;
  if (player.pet === undefined) player.pet = null;
  if (player.element === undefined) player.element = null;
  // v2.2 新字段：老存档没有就补 0，不会坏档
  if (typeof player.crit_dmg !== "number") player.crit_dmg = 0;
  if (typeof player.elem_bonus !== "number") player.elem_bonus = 0;
  if (typeof player.combo !== "number") player.combo = 0;
  if (!Array.isArray(player.relics)) player.relics = [];
  if (typeof player.shards !== "number") player.shards = 0;
  if (!player.relic_flags || typeof player.relic_flags !== "object") player.relic_flags = {};
  return [player, (res.data.log || []).map(String)];
}

/** 一次问三个槽，返回 ["第 7 层   等级 4   金币 500", null, null] 这样的数组。 */
async function slotSummaries() {
  const results = await Promise.all([1, 2, 3].map(async (slot) => {
    try {
      const res = await api("/api/load?slot=" + slot);
      const saved = res.data && res.data.player;
      if (!saved) return null;
      const info = CLASSES[saved.cls] || CLASSES.classic;
      return "第 " + (saved.depth ?? "?") + " 层   等级 " + (saved.level ?? "?") + "   金币 " + (saved.gold || 0) +
             "   " + info.name + ((saved.prestige || 0) > 0 ? "·第" + saved.prestige + "世" : "");
    } catch (error) {
      return null;
    }
  }));
  return results;
}

async function chooseSlot(action) {
  const summaries = await slotSummaries();
  const rows = [BOLD + (action === "save" ? "存档到槽位" : "从槽位读档") + END, SEP];
  for (let slot = 1; slot <= SAVE_SLOTS; slot++) {
    const summary = summaries[slot - 1];
    rows.push("[" + slot + "] " + (summary ? GREEN + summary + END : GREY + "空" + END));
  }
  show(rows, GREEN);

  const choices = summaries.map((summary, i) => ({
    key: String(i + 1),
    label: summary ? "槽 " + (i + 1) : "槽 " + (i + 1) + "（空）",
  }));
  choices.push({ key: "0", label: "返回" });
  const choice = await ask(choices);
  return choice === "0" ? null : Number(choice);
}


// ===== 九、结局画面 =====

/** v2.3 生成战绩分享卡（发到 B 站评论区/QQ群晒图、附种子）。 */
function buildShareCard(player) {
  const info = classOf(player);
  const w = player.weapon ? player.weapon.name + "+" + player.weapon.value : "空手";
  const a = player.armor ? player.armor.name + "+" + player.armor.value : "布衣";
  const rs = (player.relics || []).map((k) => RELIC_BY_KEY[k] ? RELIC_BY_KEY[k].name : k);
  return [
    "【地牢 v" + GAME_VERSION + " 战报】",
    "职业：" + info.name + "｜第 " + (player.best_depth || player.depth) + " 层｜Lv." + player.level + "｜击杀 " + player.kills,
    "装备：" + w + " / " + a,
    rs.length ? "圣物：" + rs.join("、") : null,
    player.seed ? "种子：" + player.seed + "（开局「种子模式」可重玩）" : null,
    "来挑战：https://dungeon-web.pages.dev",
  ].filter(Boolean).join("\n");
}
function copyShareCard(player) {
  const card = buildShareCard(player);
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(card).catch(() => {});
      return card;
    }
  } catch {}
  if (typeof prompt === "function") prompt("长按全选复制你的战报：", card);
  return card;
}

async function ending(player) {
  const info = classOf(player);
  let copied = false;
  while (true) {
    show([
      BOLD + RED + "你倒下了" + END, SEP,
      info.color + info.name + END + "  倒在 第 " + player.depth + " 层",
      "等级 " + player.level + "   击杀 " + player.kills + "   金币 " + GOLD + player.gold + END,
      (player.seed ? GREY + "种子 " + player.seed + "（开局选「种子模式」输入它可重玩）" + END : ""),
      copied ? GREEN + "✔ 战报已复制！快发去 B 站评论区或群里晒一晒～" + END : "",
      GREY + "还能再战一局。" + END,
    ], RED);
    const choices = copied ? CHOICES_AGAIN : [...CHOICES_AGAIN, { key: "S", label: "复制战报" }];
    if ((await ask(choices)) !== "S") return;
    copyShareCard(player);
    copied = true;
  }
}

async function farewell(player) {
  const info = classOf(player);
  let copied = false;
  while (true) {
    show([
      BOLD + "你离开了地牢" + END, SEP,
      info.color + info.name + END + "  最深到过 第 " + player.depth + " 层",
      "等级 " + player.level + "   击杀 " + player.kills + "   金币 " + GOLD + player.gold + END,
      (player.seed ? GREY + "种子 " + player.seed + "（开局选「种子模式」输入它可重玩）" + END : ""),
      copied ? GREEN + "✔ 战报已复制！快发去 B 站评论区或群里晒一晒～" + END : "",
      GREY + "存档还在云上，随时回来。" + END,
    ], GOLD);
    const choices = copied ? CHOICES_AGAIN : [...CHOICES_AGAIN, { key: "S", label: "复制战报" }];
    if ((await ask(choices)) !== "S") return;
    copyShareCard(player);
    copied = true;
  }
}


// ===== 十、主循环 =====

// ----- 每日挑战：每天一个固定种子，所有人同一张图 -----
// 用日期字符串做种子，把 Math.random 临时换成可复现的 mulberry32 随机数生成器，
// 这样同一天所有人摇出来的怪、掉落、事件全一样，比的就是谁爬得更深。
function dailyKey() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}
function seedFromKey(key) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ===== 种子系统 =====
// 每一局都有一个种子：普通局随机生成一个 6 位种子（或在「种子模式」里由玩家输入），
// 每日挑战则用日期当种子。种子通过 mulberry32 接管 Math.random，决定整局的"走势"
// （刷什么怪、掉什么装备、触发什么事件）。同一个种子 + 同样的选择 = 同一条路。
const SEED_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // 去掉 I/O/0/1 免得看错
let PENDING_SEED = null;   // 「种子模式」里玩家输入的种子，下一局开局时用

function randomSeed() {
  let s = "";
  for (let i = 0; i < 6; i++) s += SEED_CHARS[Math.floor(Math.random() * SEED_CHARS.length)];
  return s;
}

/** 让玩家输入种子；没有输入框的环境（本机测试）就直接随机给一个。 */
function askSeedInput() {
  if (typeof prompt !== "function") return randomSeed();
  const input = String(prompt("输入种子（字母数字，留空 = 随机生成）：") || "").trim().toUpperCase().slice(0, 12);
  return input || randomSeed();
}

/** 每日挑战结束后，把成绩传上云（服务器只留最高层数）。 */
async function submitDaily(day, player, log) {
  try {
    await api("/api/daily/score", { method: "POST", body: JSON.stringify({
      day: day, depth: player.depth, level: player.level, kills: player.kills, cls: player.cls }) });
    add(log, GOLD + "每日挑战成绩已上传：第 " + player.depth + " 层。" + END);
  } catch (error) {
    add(log, GREY + "成绩没传上去（" + error.message + "），下次再来。" + END);
  }
}

/** 看某天的每日挑战排行榜。 */
async function openLeaderboard(day) {
  const rows = [BOLD + GOLD + "每日挑战 · 排行榜" + END + "   " + GREY + day + END, SEP];
  try {
    const res = await api("/api/daily/leaderboard?day=" + encodeURIComponent(day));
    const list = (res && res.scores) || [];
    if (!list.length) rows.push(GREY + "今天还没有人上榜，快去抢第一！" + END);
    list.forEach((s, i) => {
      const info = CLASSES[s.cls] || CLASSES.classic;
      const medal = i === 0 ? GOLD + "第 1 名 " : i === 1 ? CYAN + "第 2 名 " : i === 2 ? RED + "第 3 名 " : GREY + "第 " + (i + 1) + " 名 ";
      rows.push(medal + BOLD + (s.username || "?") + END + "   " + info.color + info.name + END +
                "  第 " + s.best_depth + " 层" + GREY + "  Lv." + (s.level || "?") + END);
    });
    rows.push(SEP, GREY + "每人每天只留最高层数。想上榜？开局选「每日挑战」。" + END);
  } catch (error) {
    rows.push(RED + "排行榜连不上：" + error.message + END);
  }
  show(rows, GOLD);
  await ask([{ key: "0", label: "返回" }]);
}

/**
 * 开局先选职业。按钮对应 PLAYABLE 里的五个职业，外加一个「每日挑战」。
 * 每次「再来一局」都会重新问一次，所以换个职业就是一套新玩法。
 */
async function chooseClass() {
  const rows = [BOLD + "选择一个职业" + END + "   " + GREY + "这一局都用它" + END, SEP];
  PLAYABLE.forEach((key, i) => {
    const info = CLASSES[key];
    rows.push("[" + (i + 1) + "] " + info.color + BOLD + info.name + END + "  " + GREY + info.tag + END);
    const gear = [];
    if (info.start.weapon) gear.push(info.start.weapon[0] + " +" + info.start.weapon[1]);
    if (info.start.armor) gear.push(info.start.armor[0] + " +" + info.start.armor[1]);
    rows.push("    " + GREY + "生命 " + info.max_hp + "   攻击 " + info.atk + "   防御 " + info.defense +
              (gear.length ? "   开局带 " + gear.join("、") : "") + END);
  });
  rows.push(SEP, GREY + "每个职业升级涨的东西不一样，天赋池里还各有两个专属天赋。" + END);
  rows.push(GOLD + "[每日挑战]" + END + "  " + GREY + "每天固定种子，全服同一张图比谁爬得深（" + dailyKey() + "）" + END);
  rows.push(GOLD + "[种子模式]" + END + "  " + GREY + "输入一个种子重玩同一条走势（留空 = 随机生成）" + END);
  if (PENDING_SEED) rows.push(GREEN + "      已输入种子：" + BOLD + PENDING_SEED + END + GREEN + "，选个职业开始！" + END);
  rows.push(SEP, GREY + "地牢 v" + GAME_VERSION + END);
  show(rows, CYAN);

  while (true) {
    const choices = PLAYABLE.map((key, i) => ({ key: String(i + 1), label: (i + 1) + " " + CLASSES[key].name }));
    choices.push({ key: "D", label: "每日挑战" });
    choices.push({ key: "G", label: "种子模式" });
    const answer = await ask(choices);
    if (answer === "D") { PENDING_SEED = null; return "daily"; }
    if (answer === "G") {
      PENDING_SEED = askSeedInput();
      // 选完种子后重画职业界面（带着"已输入种子"提示）再让选职业
      show(rows.concat([GREEN + "      已输入种子：" + BOLD + PENDING_SEED + END + GREEN + "，选个职业开始！" + END]), CYAN);
      continue;
    }
    return PLAYABLE[Number(answer) - 1];
  }
}

/** 开局选元素亲和：火克雷、雷克冰、冰克火。打克制 ×1.5，被克 ×0.7。 */
async function chooseElement() {
  const rows = [BOLD + "选择元素亲和" + END + "   " + GREY + "克制怪物元素时伤害 ×1.5" + END, SEP];
  ELEMENT_KEYS.forEach((key, i) => {
    const e = ELEMENTS[key];
    rows.push("[" + (i + 1) + "] " + e.color + BOLD + e.name + END + "  " + GREY + "克制" + ELEMENTS[e.beats].name + END);
  });
  show(rows, CYAN);
  const choices = ELEMENT_KEYS.map((key, i) => ({ key: String(i + 1), label: (i + 1) + " " + ELEMENTS[key].name }));
  return ELEMENT_KEYS[Number(await ask(choices)) - 1];
}

function newGame(cls) {
  const player = newPlayer(cls);
  const log = [];
  add(log, CYAN + "你推开地牢的铁门，霉味扑面而来。" + END);
  const info = CLASSES[cls];
  add(log, CYAN + "你是一名" + info.name + "——" + info.tag + "。" + END);
  return [player, log];
}

// ===== 彩蛋：只在新开一局的第一层，撞大运才碰得到 =====
//
// 新开一局时掷一次骰子（EGG_ODDS），中了就在楼梯口放一段小插曲。
// 纯惊喜、稳赚不赔：两个选项都是好事，不会给刚下地牢的人下马威。
const EGG_ODDS = 0.3;

async function floorOneEgg(player, log) {
  add(log, GOLD + "楼梯口的阴影里，蹲着一只三花猫，脖子上挂着个小布袋。" + END);
  pause(0.6);
  show([
    BOLD + GOLD + "※ 彩蛋  一只三花猫" + END, SEP,
    "它歪着头看你，尾巴轻甩，布袋里叮当响。",
    GREY + "（运气不错——这一局才碰得到）" + END,
  ], GOLD);

  const choice = await ask([
    { key: "1", label: "摸摸它的头" },
    { key: "2", label: "解开布袋" },
  ]);

  if (choice === "1") {
    const gained = heal(player, Math.max(10, Math.floor(player.max_hp / 3)));
    add(log, GREEN + "猫打起呼噜，你莫名安心，恢复 " + gained + " 点生命。" + END);
  } else {
    const coins = 20 + Math.floor(Math.random() * 21);
    player.gold += coins;
    add(log, GOLD + "布袋里滚出 " + coins + " 枚金币，猫冲你眨眨眼，溜走了。" + END);
  }
  pause(0.6);
}

// ===== 深层事件：深渊祭坛（第 8 层起才有）=====
const ALTAR_ODDS = 0.16;

async function deepAltar(player, log) {
  const blood = Math.min(Math.floor(player.max_hp * 0.25), Math.max(0, player.hp - 1));
  const price = 40 + player.depth * 4;
  const healAmount = Math.max(10, Math.floor(player.max_hp * 0.4));
  add(log, PURPLE + "石壁上裂开一座黑色祭坛，凹槽里还留着干涸的血。" + END);
  show([
    BOLD + PURPLE + "※ 深渊祭坛" + END, SEP,
    "祭坛低声呢喃，像是在问你要拿什么来换。",
    GREY + "卖血换力量：-" + blood + " 生命，攻击 +4" + END,
    GREY + "献金回血：-" + price + " 金币，回 " + healAmount + " 生命" + END,
    GREY + "献祭装备：背包里一件装备 → 元素伤害永久 +8%（本局）" + END,
  ], PURPLE);

  // v2.2 祭坛升级：献上一件装备，换永久的元素伤害 +8%（本局有效，记进存档）
  const gearInBag = player.bag.filter((i) => i.kind !== "potion");
  const altarChoices = [
    { key: "1", label: blood > 0 ? "割血换力量（-" + blood + "生命，攻击+4）" : "割血换力量（生命不足）" },
    { key: "2", label: "献金回血（-" + price + "金币）" },
  ];
  if (gearInBag.length) altarChoices.push({ key: "4", label: "献祭装备（元素伤害+8%）" });
  altarChoices.push({ key: "3", label: "不碰它" });
  const choice = await ask(altarChoices);

  if (choice === "1") {
    if (blood <= 0) {
      add(log, GREY + "你太虚弱了，祭坛不肯收你的血。" + END);
    } else {
      player.hp -= blood;
      player.atk += 4;
      add(log, GOLD + "你把血抹在祭坛上，攻击 +4，失去 " + blood + " 点生命。" + END);
    }
  } else if (choice === "2") {
    if (player.gold >= price) {
      player.gold -= price;
      const gained = heal(player, healAmount);
      add(log, GREEN + "金币沉进祭坛，暖流涌上来，恢复 " + gained + " 点生命。" + END);
    } else {
      add(log, GREY + "你的金币不够，祭坛毫无反应。" + END);
    }
  } else if (choice === "4") {
    await altarSacrifice(player, log);
  } else {
    add(log, GREY + "你绕开了祭坛，它在你背后慢慢合拢。" + END);
  }
  pause(0.6);
}

/** v2.2 祭坛献祭：挑背包里一件装备烧掉，元素伤害永久 +8%（本局，可叠加）。 */
async function altarSacrifice(player, log) {
  const gear = player.bag.filter((i) => i.kind !== "potion");
  if (!gear.length) { add(log, GREY + "背包里没有装备可献祭。" + END); return; }
  const rows = [BOLD + PURPLE + "献祭哪件装备？" + END + "   " + GREY + "烧掉它，元素伤害永久 +8%（本局）" + END, SEP];
  gear.forEach((item, i) => {
    const lines = itemRows(player, item);
    rows.push("[" + (i + 1) + "] " + lines[0]);
    for (const line of lines.slice(1)) rows.push(line);
  });
  show(rows, PURPLE);
  const choices = gear.map((item, i) => ({ key: String(i + 1), label: (i + 1) + " " + item.name }));
  choices.push({ key: "0", label: "返回" });
  const choice = await ask(choices);
  if (choice === "0") return;
  const gone = gear[Number(choice) - 1];
  player.bag.splice(player.bag.indexOf(gone), 1);
  player.elem_bonus = (player.elem_bonus || 0) + 0.08;
  add(log, PURPLE + BOLD + gone.name + " 在祭坛上化成灰烬——元素伤害永久 +8%！" + END);
  flash("white");
}

async function play() {
  quitRequested = false;    // 新的一局开始，把上次注销的记号清掉
  let lastSaveSlot = null;  // 这一局手动存/读过的槽位（之后每下一层自动存档）

  while (true) {
    let cls = await chooseClass();
    const daily = cls === "daily";
    const origRandom = Math.random;
    const dayKey = dailyKey();
    // 种子系统：每一局都由一个种子驱动——每日挑战用日期，普通局用随机种子或玩家输入的种子
    let seed;
    if (daily) {
      seed = dayKey;                                 // 同一天所有人摇出同一串随机数（全服同一张图）
      Math.random = mulberry32(seedFromKey(seed));
      cls = PLAYABLE[Math.floor(Math.random() * PLAYABLE.length)];
    } else {
      seed = PENDING_SEED || randomSeed();
      PENDING_SEED = null;
      Math.random = mulberry32(seedFromKey(seed));
    }
    try {
      let [player, log] = newGame(cls);
      CURRENT_PRESTIGE = 0; CURRENT_HOURGLASS = false;
      player.seed = seed;                            // 屏幕显示用，不进存档
      if (daily) {
        player.daily = dayKey;                       // 只是屏幕标记，不进存档
        player.element = ELEMENT_KEYS[Math.floor(Math.random() * 3)];
      } else {
        player.element = await chooseElement();
      }
      if (Math.random() < EGG_ODDS) await floorOneEgg(player, log);
      while (player.hp > 0) {
        renderAdventure(player, log);
        // 「技能」按钮上带着没花掉的技能点，一眼就知道还有东西没点。
        // 树点满了就别再挂数字，否则按钮一直亮着、进去却没东西可点。
        const canLearn = player.points > 0 && player.skills.length < SKILL_TIERS.length;
        let choices = CHOICES_ADVENTURE.map((one) =>
          one.key === "5" && canLearn ? { key: "5", label: "技能 " + player.points } : one);
        // 每日挑战比的是公平：不准读档/存档，也不准转生带来旧加成
        if (daily) choices = choices.filter((one) => one.key !== "S" && one.key !== "L" && one.key !== "P");
        // 到第 20 层后挂出「转生」按钮
        if (!daily && (player.best_depth || player.depth) >= PRESTIGE_DEPTH) choices = choices.concat([{ key: "P", label: "✦转生" }]);
        const choice = await ask(choices);

        if (choice === "1") {
          await advance(player, log);
          // 自动存档：这一局手动存/读过哪个槽，以后每下一层就悄悄存一次
          if (lastSaveSlot !== null && player.hp > 0) {
            try { await saveToCloud(lastSaveSlot, player, log); } catch (error) { /* 自动存档失败不打扰 */ }
          }
        } else if (choice === "2") {
          await openBag(player, log);
        } else if (choice === "5") {
          await openSkills(player, log);
        } else if (choice === "A") {
          await openAchievements(player, log);
        } else if (choice === "C") {
          await openCodex(player, log);
        } else if (choice === "R") {
          await openLeaderboard(dailyKey());
        } else if (choice === "P") {
          const reborn = await openPrestige(player, log);
          if (reborn) {
            player = reborn;
            log = [];
            CURRENT_PRESTIGE = player.prestige || 0; CURRENT_HOURGLASS = hasRelic(player, "hourglass");
            add(log, GOLD + "你睁开眼，又是一世新的地牢。" + END);
          }
        } else if (choice === "3") {
          await rest(player, log);
        } else if (choice === "S") {
          const slot = await chooseSlot("save");
          if (slot !== null) {
            try {
              await saveToCloud(slot, player, log);
              lastSaveSlot = slot;
              add(log, GREEN + "已存到槽 " + slot + "：第 " + player.depth + " 层，等级 " + player.level + "。" + END);
            } catch (error) {
              add(log, RED + "存档失败：" + error.message + END);
            }
          }
        } else if (choice === "L") {
          const slot = await chooseSlot("load");
          if (slot !== null) {
            try {
              const loaded = await loadFromCloud(slot);
              if (!loaded) {
                add(log, RED + "槽 " + slot + " 还是空的。" + END);
              } else {
                player = loaded[0];
                log = loaded[1];
                lastSaveSlot = slot;
                CURRENT_PRESTIGE = player.prestige || 0;
                CURRENT_HOURGLASS = hasRelic(player, "hourglass");
                add(log, CYAN + "读档成功（槽 " + slot + "）：第 " + player.depth + " 层，等级 " +
                         player.level + "，生命 " + player.hp + "/" + player.max_hp + "。" + END);
              }
            } catch (error) {
              add(log, RED + "读档失败：" + error.message + END);
            }
          }
        } else {
          await farewell(player);
          if (daily) { await submitDaily(dayKey, player, log); await openLeaderboard(dayKey); }
          return;
        }
      }
      await ending(player);
      if (daily) { await submitDaily(dayKey, player, log); await openLeaderboard(dayKey); }
    } finally {
      Math.random = origRandom;   // 不管怎么退出，都把随机数还原
    }
  }
}
