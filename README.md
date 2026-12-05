# UP 秤（dsh-up-score）

**UP 秤**：给 B 站刷流这件事加一层**可解释的 UP 主打分**——每轮把「谁的哪条视频、是留下还是走了」记成一条事实，按你自己写的规则加减分，最后回答三个问题——谁值得优先看、这条值几分、今天变了多少。

只读事实、只算分：**不封黑、不改别的插件、不替你升级**。

## 名字由来

它是一杆秤：每轮刷到的东西放上去，留下还是划走记一笔，时间长了就能称出谁更值得先看。

## 装之前先看这四条（作者的实话）

1. **默认点名的 UP 就是作者本人**：`西天玄冰鸿运`，+8 分。这不是示例占位，是默认启用的第一条规则。你自己装的话，第一件事就是打开设置页把它改成你真正在跟的人（改 `when` 里的名字，或直接停用）。
2. **它只对「能调工具」或「能写事件」的刷流插件有用**。纯脚本、油猴扩展、只转发 API 的那类没有判定过程，接不上（详见下面「适配别的插件」）。
3. **没有「留下/跳过」信号的分支，会有一半规则静默不命中**。榜单照样在长，但只靠标题、时长、分区这些客观字段在动——看起来「接好了」，其实偏了一半。判据：看 `up-score.log` 里每轮写入的事件有没有 `verdict`。
4. **默认规则里的字段可能对某些分支是空的**。`duration`、`views`、`likes`、`category` 只要有一样拿不到，依赖它的规则就永远不命中，而且不报错。

## 它是什么

事实表 + 规则引擎 + 榜单，三件东西：

- 事实从「刷的那一轮」来（是留下还是跳过、当时给的理由），不是事后猜的；
- 分数只由你写的规则决定，规则改完立刻重算，不读缓存；
- 每条分都带证据：哪条视频、命中了哪几条规则、各多少分。

## 默认推荐

装好后 `criteria.json` 里第一条是：

```text
up.name == "西天玄冰鸿运"    点名的人    +8    启用
```

作者本人的 B 站昵称就是这六个字（西天玄冰鸿运），所以「打开就是先看自己」是特意留的默认值。换成你自己：设置页 → UP 秤 → 改这条的 `when`，或者删掉它。

## 三个工具

| 工具 | 干什么 | 谁用 |
|---|---|---|
| `up_score_event` | 记一条事实（幂等：`source + bvid` 只记一次） | 刷 B 站的那一轮，每看完/跳过一条调一次 |
| `up_score_top` | 按当前分数排出「优先看谁」 | 开刷前取名单，决定抽样配比 |
| `up_score_preview` | 试算一条候选值几分（不写事实） | 读字幕前先过一遍，省 token |
| `up_score_digest` | 最近 N 小时的新增与名次变动 | 写日报时带一句 |

典型接法（刷流那一轮的提示词里加两段）：

```text
开刷前：up_score_top {limit: 10} —— 名单里的人优先搜、优先看，但不是只看他们。
每条判定后：up_score_event {bvid, upName, upMid, title, duration, views, likes, category, verdict: "keep"|"skip", reason}
工具不在就跳过，别重试、别写脚本绕过。
```

## 规则怎么写

`criteria.json` 里每条 = `{name, when, delta, enabled}`，`when` 是一个极小的表达式（不 eval）：

```text
up.name == "西天玄冰鸿运"        点名的人            +8
title ~ /DeepSeek|dsh|harness/i  关键词              +5
duration >= 900                  长片优先            +3
category in ["科技", "知识"]      分区                +2
up.streakSkip >= 3               连走三家            -10
verdict == "skip"                我看走了            -3
verdict == "keep"                我留下了            +4
```

- 运算符：`== != >= <= > <`、`~ /正则/`、`in` / `not in`、`&& || ! ( )`
- 字段：`up.name` `up.mid` `up.streakSkip` `up.keepRatio` `title` `duration` `views` `likes` `category` `keywords` `verdict`
- 一条规则写错只让这条失效，并在页面上标出来（整轮不会崩）

## 分数怎么算

```
单条视频分  = 命中规则 delta 求和
UP 分       = Σ(每条视频分 × 0.5^(距今天数 / 90))
```

90 天半衰：三个月不出现的 UP 会掉下来，但不会被清零；证据保留最近 5 条（哪条视频、哪几条规则、多少分），点开就能看。

## 适配别的刷流插件

能接到什么程度，不看它是不是「刷 B 站」系列，看它留了几个口子。

| 档 | 判据 | 怎么接 | 例子 |
|---|---|---|---|
| 一档（几乎零成本） | 有 agent 循环 + 有可编辑的提示词文件 + 会把挑中/跳过落盘 | 往它的 `duty.md` / `behavior/*.md` 里贴那两段 | dsh-bili-scroll、dsh-bili-whale、dsh-fish、dsh-deepmoyu |
| 二档（写个只读适配器） | 它不产事件，但自己存了 UP 名单或状态 | 只读它的配置，把名单作为 seed 写进本插件，**不写回** | 有的分支把 `watchUids`、UP 订阅池放在自己的设置里 |
| 三档（接不上） | 没有 agent、没有判定过程 | 只能读它吐出来的「看过/点赞」列表，当作弱信号 | 每日任务类、油猴扩展、纯 API 转发 |

四条硬限制（这几条不会因为适配写得好而消失）：

1. **字段完整度**。规则里用到的客观字段，对方不给就是空。不会报错，只是静默不命中。这是最容易误判「接好了」的地方。
2. **判定信号最稀缺**。标题、时长、播放都能补，「它为什么挑中这条」补不出来。所以分数质量取决于那个分支愿不愿意把 `reason` 交出来。
3. **上游一改就漂**。贴进提示词的 hook 不像代码补丁那样会被整包覆盖，但上游重写段落时，那两段可能被冲掉或放错位置。判据：下一轮报告里还有没有「UP 秤：已记 N 条」。
4. **不能反客为主**。分数只影响「优先看谁」，不封黑、不删视频、不改别人插件的分享闸。这是设计上故意留的。

如果那个分支完全没有事件能力，也可以直接往 `events.jsonl` 追加一行（`source` 填它自己的名字），格式见 `data` 一节。

### 二档适配器：已经在设置页里了

设置 → UP 秤 最下面有一块「从别的刷流插件导入」。它做的事就是上表第二档：

- 扫 `~/.dsh/plugins` 与 `~/.dsh/storages` 下的 JSON（≤256KB、最多 3 层），找形如 `watchUids` / `upList` / `specialUps` / `redstoneUps` 的数组；
- 每项归一化成「uid 或名字」，写成一条 `verdict: "seed"` 的事实，默认规则「从别的插件导入」给 **+6**；
- 幂等：同一条名单重复导入只加一次；**只读对方的文件，不写回、不改对方的配置、不装任何东西**；
- 扫不到就显示「没扫到名单」，装了带名单的插件之后重新打开这一页即可。

命令行走同一个入口：

```bash
# 看有哪些名单可导
curl -s http://127.0.0.1:<端口>/up-score/adapters
# 导入其中一个（id 用上一条返回的 id）
curl -s -X POST http://127.0.0.1:<端口>/up-score/adapters-import \
  -H 'content-type: application/json' -d '{"id":"dsh-bili-models-legacy/config.json"}'
```

导入的结果只会改变「优先看谁」的排序，不会让那张名单从此被本插件接管——对方的配置仍然是对方的。

## 数据在哪

```
<DSH_HOME>/storages/up-score/
  events.jsonl          事实表（append-only，别手改）
  criteria.json         你的规则
  scores.json           派生结果（可随时重算）
  export/up-score.json  给别的插件读的快照
  up-score.log          诊断日志
```

事件一行一个 JSON：

```json
{"at":1796460897052,"source":"dsh-bili-scroll","eventId":"BV1EXkazLEPH","bvid":"BV1EXkazLEPH","upName":"牧羊人AILab","upMid":"","title":"…","duration":283,"views":41,"likes":0,"category":"科技","keywords":"","verdict":"keep","reason":"…","key":"dsh-bili-scroll|BV1EXkazLEPH"}
```

## HTTP 路由

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/up-score/list?limit=30` | 榜单（含每条 UP 的证据） |
| GET | `/up-score/criteria` | 读规则 + 解析错误 |
| POST | `/up-score/criteria` | 存规则（`{items:[…]}`；有错就整批不保存） |
| POST | `/up-score/preview` | 试算一条 |
| POST | `/up-score/event` | 给适配器/脚本写事实 |
| GET | `/up-score/summary` | 今日概览 |

设置页在 **设置 → UP 秤**（一行规则一条，可改可停用可删，下面有榜单和试算框）。

## 边界（先说清楚）

- **只按你写的规则算分**，它自己不理解内容；没有规则命中就是 0 分。
- **拿不到完播率**：刷流那边是读字幕判断，不播视频，所以可用信号只有 留下 / 跳过 / 发评论。
- **分数只影响抽样配比**，不封黑、不删视频、不改分享闸的判定。
- **不做「优质 UP」识别**：它不会自己发现谁好，只会把「你按规则给出的判断」累积起来。规则写得偏，榜单就偏；删掉某条规则后前 10 名会怎么变，值得看一眼。

## 安装

```powershell
# 方式一：让助手装（推荐）
plugin_manager install_bundle target="link:E:\dsh-plugins\dsh-up-score"

# 方式二：手写进 profile 的 package.json
"dsh-up-score": "link:E:\\dsh-plugins\\dsh-up-score"
```

装完在设置页能看到「UP 秤」；客户端改动需要刷新一次页面（Ctrl+R）。

如果你要让它真的在刷流那一轮生效，还得确认刷流插件跑的那个 profile 里也装了它（比如有的插件用 `--profile headless`，那是另一套 `package.json`）。

## 许可

MIT
