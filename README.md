# NEON BEAT SWEEPER｜霓虹节拍扫雷

纯逻辑、不用猜的扫雷。每翻开一片，电子编曲就多叠一层，舞台也从第一幕一路推进到第四幕。原生 JavaScript、Canvas 和 WebAudio，没有运行时依赖。

- **试玩**：双击 `开始试玩.command`（需要 Python 3）。
- **发布到 itch.io**：新建 HTML 项目，上传 `itch-io-upload.zip`，勾选 “This file will be played in the browser”，视口建议 1280×800，并开启全屏按钮和 Mobile friendly。封面用 `itch-cover.png`。

## 操作

| 操作 | 鼠标 / 键盘 | 触屏 |
| --- | --- | --- |
| 翻开 | 左键 | 点按 |
| 锁定 | 右键 | 长按，或切到“锁定”模式 |
| 连开 | 点已满足的数字 | 点已满足的数字 |
| FEVER SCAN | `F` | 点按钮 |
| 重开 | `R` | 点按钮 |
| 选曲 | 点顶部曲目 | 点左上角曲目胶囊 |
| 放大棋盘 | 不需要 | 15×15 窄屏点“1× / 1.5×”，单指拖动 |

线上版：https://hyperlios.github.io/neon-beat-sweeper/（推送 `main` 后由 GitHub Pages 更新）

## 四幕舞台

清盘进度到 25%、55%、82% 时换幕，FEVER 期间会提前看到第四幕。三首曲子各有自己的世界，写在 `src/world.js`；换幕音效在 `src/audio.js`。

## 角色与跟宠

荧光史莱姆帽兜少女是一套 20 个部件的 2D 骨骼，不再使用整张动作图。

- `src/rig.js`：关节树、绘制顺序和矩阵，算法与美术源目录里的 `assemble.py` 一致；袖子、腿和耳朵可以弯曲。
- `src/dancer.js`：全部舞步。待机律动、思考、紧张、左右挥击、插旗、FEVER、失误、谢幕都写成关节角度，切换时保留原有的速度，不会跳帧。耳朵用弹簧跟随，眨眼和瞳孔追踪也在这里。
- `src/character_rig.js`：把她放进舞台，画影子、光圈、袖子拖影和星光弧线。

各关节的安全范围见 `src/rig.js` 的 `LIMITS`，测试会逐帧检查。音符史莱姆跟宠在 `src/pet.js`，弹簧在 `src/spring.js`。飞向格子的星光弧线和飞向 FEVER 条的星珠在 `src/stage.js`，按键的推挤和数字弹出在 `src/board.js`。

## 手机声音

浏览器只允许在触摸后出声，`src/audio.js` 在第一次触摸里同步解锁。iPhone 上还会把音频会话设为 playback，静音拨片拨着时也应有声；切后台回来后，下一次触摸会恢复声音。

- 换同一套骨骼的图：`python3 tools/prepare_rig.py <源图目录>`，会重新打包 `assets/art/rig` 里的图集和关节数据。部件名和关节点不变时，代码不用改。
- 换成另一个角色：写一个继承 `src/character_stage.js` 中 `CharacterStage` 的类，把 `src/main.js` 里 `as Character` 那一行 import 指过去。接口会收到九种状态，见 `STATES`。
- 封面 `tools/cover.html` 也用这套骨骼画角色，换图后重跑 `node tools/make_cover.mjs`。

## 开发

```sh
node tests/engine.test.mjs                 # 规则、求解器、计分、双语文案
node tests/audio.test.mjs                  # 离线渲染三首曲子并测量电平、分层和拍点
node tests/e2e.test.mjs [目录] [--shots 目录] [--only 场景名]  # 无头 Chrome 全流程；--only 只跑名字匹配的场景
python3 tools/preview_sheets.py 截图目录   # 用 --shots 的截图拼出预览图 08
node tools/rig_strip.mjs                   # 在真实页面里截 8 个动作，拼成预览图 07
python3 tools/prepare_rig.py <源图目录>       # 20 个部件 → assets/art/rig（Pillow）
python3 tools/prepare_sprites.py <源图目录>   # 跟宠 → assets/art/slime_b/pet.webp（Pillow）
node tools/make_cover.mjs                  # itch-cover.png
python3 tools/build_zip.py                 # itch-io-upload.zip
```

测试需要 Node 22+ 和 Google Chrome。第三方来源见 `THIRD_PARTY_NOTICES.md`。
