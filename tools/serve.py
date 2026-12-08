# Tiny local web server for the game that tells the browser not to keep old
# copies of files, so a refresh always loads the newest code.
# Run from the project folder:  python3 tools/serve.py   (then open http://localhost:8771)
import http.server, socketserver, sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8771

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("", PORT), NoCache) as httpd:
    print(f"World Game running at http://localhost:{PORT}")
    httpd.serve_forever()
