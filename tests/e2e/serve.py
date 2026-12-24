"""Static server that applies the same security headers as Cloudflare Pages (_headers), so tests catch CSP breakage."""
import http.server, os, re, sys
ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
block = re.search(r'^/\*\n((?:  .+\n)+)', open(os.path.join(ROOT, '_headers')).read(), re.M).group(1)
H = [tuple(x.strip().split(': ', 1)) for x in block.strip().split('\n')]
if os.environ.get('HARNESS_CONNECT'):   # live-backend tests only: allow the local stand-in server and keep plain http
    H = [(k, v.replace("connect-src 'self'", "connect-src 'self' " + os.environ['HARNESS_CONNECT']).replace('; upgrade-insecure-requests', '')) if k == 'Content-Security-Policy' else (k, v) for k, v in H]
class S(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def end_headers(self):
        for k, v in H: self.send_header(k, v)
        super().end_headers()
    def log_message(self, *a): pass
if __name__ == '__main__': http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 8780), S).serve_forever()
