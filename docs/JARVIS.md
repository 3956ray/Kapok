# Jarvis 工作区入口

## 功能和边界

在登录后的工作区点搜索，或用 Ctrl / ⌘ + K。默认在「问一问」输入日常说法。想和写、联网也保留独立入口。原有详情页和编辑器可单独使用。

| 输入或动作 | 结果 |
| --- | --- |
| 查询最近发的视频有哪些。 | 列出可见的最近 10 条视频，可继续查看更多。训练或比赛视频用首次对队可见的时间，学习库视频用当前发布版本的发布时间。不会直接打开第一条。 |
| 最近三条视频 → 把第二个视频加入收藏 | 按刚才确认的结果顺序收藏，指定类型不符时停止，能在成长记录查到。也可说「把第一个和第二个整理成合集」进入合集编辑器。 |
| 我们之前是怎么破联防的？ | 按当前权限提取可读片段，请 GPT 回答并按编号匹配原文引文。引用编号对应下方记录，无可靠摘要时显示原始出处。通用回答单独标明。 |
| 帮我找上次破联防的训练 | 先筛本机已加载的资料，再从队内查询标题、章节、讨论和时间点。可选智能提取关键词。 |
| 接着说 → 打开第二个 | 使用上一次结果的顺序。页面只记本次会话内的定位信息。 |
| 收藏这篇复盘、收藏当前视频 | 查询本人已有收藏，避免重复收藏把内容或私人备注删掉。取消收藏需确认。自己的复盘自动进入成长。 |
| 选入合集 | 传给已有合集编辑器，可继续调整，单独提交才会发布。 |
| 写复盘：防守转换时需要先沟通 | 进入想和写。整理或保留原文后可改字段，再继续编辑或明确发到队内动态。 |
| 直接发布到队内动态：今天练了三次换防。 | 回车和箭头只预览。明确指令可点「发布到队内动态」用原文发布，不必经过编辑器。识别到否定或改口时只进入草稿。 |
| 联网搜索飞盘训练方法 | 明确输入联网指令时显示将提交的词，点发送后直接查公开网络。改口取消时拦截。查完仍在「问一问」，不会把后续队内问题发到公网。 |

只有经过核对的章节和评论时刻能定位片段。不推断未标记战术、回合起止或比赛结果。外部播放器不能取得现场播放时刻时，片段指令要求改选证据。录音最长 60 秒，转写只填入输入框。已发布内容的编辑复用原编辑器及其分享规则。

## 请求路径

1. `app/workspace-ui/jarvis-model.js` 负责确定性解析、排序和目标消歧。`jarvis.jsx` 管理快照、复核、取消和阶段回执。个人草稿留在当前账号的本机存储。语音及检索 POST 不进入写操作重试队列。
2. `POST /api/v1/jarvis/search` 仅查询当前会话有权访问的 D1 来源。条件最多 6 组，每组最多 5 个同义词，三类结果各限 30 条。查询前后验证成员。资料量增长后对照 D1 读取行数与响应时间再决定是否建索引。没有向量库或跨用户对话存储。
3. `recent` 直接查询当前可见数据。训练清单单独按训练日期排序。视频列表不混入过期收藏或本地标题。
4. `interpret`、`answer`、`keywords`、`draft`、`transcribe`、`web` 经同源账号校验后调用私有服务绑定。`jarvis/tasks.mjs` 描述单次任务、输入输出和测试替身。模型只解释文字。共享、发布、编辑、收藏仍经已有业务服务。保存、授权和动态发布复用既有操作键。中断时核对最后确认的阶段，从原稿重试。
5. 回答队内问题时，服务端从 D1 选出最多六条摘录，只交给私有模型处理。返回前再次核对来源和成员，内容或权限变化即丢弃回答。联网服务不接收摘录。GPT 不得发起写请求或自行联网。
6. 独立服务仅绑定 Workers AI。没有登录凭证、D1、R2、业务写工具或可执行外部内容的接口。外部链接仅接受无凭据的 HTTPS URL。新增任务要在客户端入口、HTTP 校验、服务任务分发和拒绝用例中同时登记。不要增加任意工具名透传。

## 本地验证

先按 README 与 HANDOFF 安装主应用依赖并构建。独立服务另有锁文件。

```sh
npm --prefix jarvis ci
npm --prefix jarvis test
npm --prefix jarvis run build
node --test tests/integration/jarvis.test.mjs tests/integration/reflections.test.mjs
```

浏览器复验使用 HANDOFF 的本机 fixture 与 8790 构建服务。`tests/helpers/verify-jarvis.mjs` 在随机回环端口创建合成角色代理，要求新证据目录和未连接外部智能服务的环境。通过 `PLAYWRIGHT_PATH` 指定已安装的 Playwright 包，按需设置 `CHROME_PATH` 或 `JARVIS_BROWSER=webkit`。运行 `node tests/helpers/verify-jarvis.mjs <新目录绝对路径>`。核对证据目录下的 result.json、桌面及移动视口截图。此过程会在隔离的本地库留下合成复盘。

另外可用 `node tests/helpers/seed-jarvis-ask.mjs` 创建全新的本地合成账号、训练视频、学习资料和带时刻的留言。在隔离构建中只给 JARVIS 配置经过授权的远程服务绑定，保留本地 DB 和 BUCKET，在 8790 启动服务，指定 `--persist-to .sites-runtime/ask/state`。用相同浏览器环境变量执行 `node tests/helpers/verify-jarvis-ask.mjs <新目录> --synthetic`。脚本会提交合成问题给智能服务和公开搜索，回读收藏，验证三种发布路径及队友读回。本机无绑定时继续使用原来的 verify-jarvis 脚本测降级。

## 受控启用与回退

默认不提供 Worker 绑定。文字搜索、已有记录操作、保留原文和人工编辑保持可用。独立服务的 build 仅做 dry-run。发布须按项目部署流程另行授权。

- 测试环境先构建并核对独立 Worker，保持 `workers_dev` 与 `preview_urls` 关闭，无公开路由，使用同一 Cloudflare 账号的 AI 绑定。文字用 Workers AI 托管的 [OpenAI GPT-OSS 20B](https://developers.cloudflare.com/workers-ai/models/gpt-oss-20b/)，语音用 [Whisper Large V3 Turbo](https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/)。模型与语音仅发送单次输入。转写和生成可能出错，核对原意后再发布。
- 联网默认调用 [Parallel MCP](https://parallel.ai/mcp) 的只读 `web_search`，仅发送用户提交的公开检索词。免密钥模式有上限，超限回到站内搜索或稍后重试。可通过私有服务的 `PARALLEL_API_KEY` 提高额度，若配置了 `TAVILY_API_KEY` 则仅使用 Tavily。请求失败不切换提供商。密钥不要写进清单。日志不记录正文、音频或上游响应。
- 主站通过 [Cloudflare Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) 按账号对外部请求合并限流，每个边缘机房约每分钟 20 次。此限制不影响站内检索，不是全局费用上限。
- 主应用受限部署清单可设置 `jarvisWorker` 为已部署的独立 Worker 名称。重新构建后核实 `JARVIS` 服务绑定。分别实测模型结构化输出、语音、外搜、未授权、超时、撤权、同键重试，再按 Pstack KPK-V08 / J06 判定。合成用例不能代替真实模型、正式站与实机网络的验收。
- 解除 `jarvisWorker` 并重新构建主应用即可停用智能服务。回退整个入口使用上一个已验主应用版本。无新增迁移。已由成员明确发布的记录沿用现有撤回和分享规则。
