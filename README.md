# NEON BEAT SWEEPER｜霓虹节拍扫雷

纯逻辑、不用猜的扫雷。每翻开一片，电子编曲就多叠一层。原生 JavaScript、Canvas 和 WebAudio，没有运行时依赖。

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

## 开发

```sh
node tests/engine.test.mjs                 # 规则、求解器、计分、双语文案
node tests/audio.test.mjs                  # 离线渲染三首曲子并测量电平、分层和拍点
node tests/e2e.test.mjs [目录] [--shots 目录]  # 无头 Chrome 全流程
python3 tools/cutout.py                    # assets/raw → assets/art（Pillow、numpy）
node tools/make_cover.mjs                  # itch-cover.png
python3 tools/build_zip.py                 # itch-io-upload.zip
```

测试需要 Node 22+ 和 Google Chrome。第三方来源见 `THIRD_PARTY_NOTICES.md`。
