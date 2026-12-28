#!/bin/bash
# 双击即可试玩：在空闲端口启动本地服务并打开浏览器。关闭此窗口即停止。
cd "$(dirname "$0")" || exit 1
PY=$(command -v python3 || echo /usr/bin/python3)
exec "$PY" -I - <<'PY'
import functools, http.server, os, webbrowser

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.woff2': 'font/woff2'}
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()
    def log_message(self, *args):
        pass

server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=os.getcwd()))
url = f'http://127.0.0.1:{server.server_port}/'
print(f'NEON BEAT SWEEPER｜霓虹节拍扫雷\n正在运行：{url}\n关闭此窗口即可退出。', flush=True)
if not os.environ.get('NBS_NO_OPEN'):
    webbrowser.open(url)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
PY
