"""Local web server for the browser tests. Python's default socketserver reset connections on Windows when Chrome
loaded the game's ~40 scripts at once (a test then booted without three.js or a module: flaky failures).
HTTP/1.1 keep-alive and a deep accept queue fix that."""
import http.server

class Quiet(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass

class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 256
