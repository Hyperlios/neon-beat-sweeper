# NEON BEAT SWEEPER｜霓虹节拍扫雷 v5.0

[在线试玩](https://hyperlios.github.io/neon-beat-sweeper/) · [下载 itch.io 网页包](./itch-io-upload.zip) · [商店封面](./itch-cover.png)

三首原创电子乐，三张可以靠推理清空的棋盘。每次翻格都会改变画面和编曲。通关后可以把自己的落子路线保存成一张 1500 × 1500 的唱片封面。

![霓虹节拍扫雷的棋盘、黑胶与回声轮廓](itch-cover.png)

## 开始游戏

在 macOS 上双击 `开始试玩.command`，或在项目根目录用 Python 3 启动静态服务，再打开 [本地试玩页](http://127.0.0.1:8000/)。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

| 曲目 | 棋盘 | 雷数 | BPM | 舞台 |
| --- | --- | --- | --- | --- |
| CANDY POP | 9 × 9 | 10 | 124 | 糖果波点和破晓黑胶 |
| CYBER PULSE | 12 × 12 | 22 | 128 | 声呐、水母和电青海面 |
| STARLIGHT OVERDRIVE | 15 × 15 | 36 | 136 | 星座、椭圆轨道和超新星 |

任意一格都可以开局。首击会展开一片安全区，至少有两个能直接判断邻格地雷的数字。推理时可以停下来，音乐会稍稍收束，落子后在下一拍接回。踩拍翻格有 50 分奖励，错拍不会扣分。

| 操作 | 鼠标和默认键位 | 手机 |
| --- | --- | --- |
| 移动光标 | 方向键 | 直接点格子 |
| 翻开 | 左键、空格或 Enter | 点按 |
| 标雷 | 右键或 X | 长按，或切到锁定模式 |
| 连开 | 在已标够雷的数字上按任一鼠标键 | 点数字 |
| 使用 FEVER SCAN | F 或屏幕按钮 | 点按钮 |
| 重开 | R 或屏幕按钮 | 点按钮 |
| 改键位 | 顶栏键盘图标或规则面板 | 选曲菜单或规则面板 |
| 放大和拖动 | — | 密集棋盘点 1× / 1.5× 后单指拖动 |

左右键可以互换，九个键盘操作可以逐一改键。按键冲突时两项互换，也可一次恢复默认。浏览器会保存键位、音量、语言、动效、曲目和各曲最高成绩。禁用本地存储后仍可玩完整对局。

## 音画与结算

- 首击的展开量单独记账，此后按剩余安全格的 25%、50%、75% 进入下一幕。在小节起点依次叠加音轨，每幕通常至少三小节，大连开跨过多个门槛时至少两小节。
- 每小节第一拍，ECHO CUT 将已开区域的外轮廓印到舞台上。轮廓和波纹都在棋盘后方，已开格的墨底和数字保持静止。
- 外框从底部向两侧充能，顶端合拢后得分翻倍。双色演出持续八小节，随后回到当前幕。双倍奖励保留到使用 SCAN。SCAN 会锁定一颗雷，所有雷都已标记时改为打开安全格。全程不用 SCAN 即可获得 PURE 徽章。
- 清盘后有四小节谢幕。可以保存本局封面、查看棋盘、回到封面，也可以再玩一局或进入下一曲。
- 首次操作唤醒 Web Audio。支持播放音频会话、内联静音媒体、手势恢复与单帧预热，以及切回前台后的音频恢复。手机的静音开关、蓝牙路由和来电恢复仍需在对应真机上检查。

## 发布与验证

无需安装运行时依赖。构建需要 Python 3，测试和制图使用 Node.js 22 或更高版本及 Chrome。默认使用 macOS 的 Google Chrome，其他平台可将 `CHROME` 环境变量设为可执行文件路径。

```sh
node tests/engine.test.mjs
node tests/audio.test.mjs
node tests/e2e.test.mjs
node tools/make_cover.mjs
python3 tools/build_zip.py

dest=$(mktemp -d)
python3 -m zipfile -e itch-io-upload.zip "$dest"
node tests/audio.test.mjs "$dest"
node tests/e2e.test.mjs "$dest"
```

引擎测试覆盖无猜开局、可解性、计分、轮廓和弹簧。音频测试离线合成三曲，检查电平、拍点、分轨、静默与谢幕。浏览器测试通过鼠标、键盘和触摸操作棋盘，检查实际像素、控件、下载文件及后台恢复。性能测试逐曲独占浏览器，分别记录桌面和 4 倍 CPU 降速手机视口在第四幕及 FEVER 连开时的帧间隔。Chrome 视口模拟与真机测试分开看待。

更换文案后，可用 `uv run --with fonttools --with brotli python -I tools/subset_fonts.py <Kanit字体目录> <SmileySans字体目录>` 从两套原始字体重新生成字库。工具会检查生成的文件是否包含目标字形。

给 `node tests/e2e.test.mjs` 加上 `--only 'Frame rate'` 可单独跑性能项，`--shots 目录` 可保留测试截图。另有普通玩家入口的截图工具，直接读取棋盘像素推理，使用随机开局，无需调试参数。

```sh
node tools/capture.mjs "$dest/screens" https://hyperlios.github.io/neon-beat-sweeper/
python3 tools/verify_pages.py --report "$dest/pages.json"
```

GitHub Pages 从 `main` 根目录发布。线上校验将首页和每个公开文件的 HTTP 响应与当前提交逐字节比较。itch.io 选择 HTML 项目，上传根目录含 `index.html` 的 `itch-io-upload.zip`，启用浏览器内运行、全屏和手机支持。建议嵌入尺寸为 1280 × 800，商店封面使用 `itch-cover.png`。

上一版保存在 [archive/gpt-b-v4](https://github.com/Hyperlios/neon-beat-sweeper/tree/archive/gpt-b-v4)。字体授权和项目参考见 [第三方说明](THIRD_PARTY_NOTICES.md)。
