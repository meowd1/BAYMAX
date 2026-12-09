/**
 * Single-origin HTTP + WebSocket proxy on :3000 so `cloudflared tunnel --url http://localhost:3000`
 * carries both Next.js pages, /api/* REST, and /ws/* WebSockets over one HTTPS/WSS origin.
 */
import http from "node:http";
import net from "node:net";
import next from "next";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT || 3000);
const backendUrl = new URL(process.env.BACKEND_URL || "http://127.0.0.1:8000");
const backendHost = backendUrl.hostname;
const backendPort = Number(backendUrl.port || 8000);

const app = next({ dev, port });
const handle = app.getRequestHandler();

await app.prepare();

const server = http.createServer((req, res) => {
  handle(req, res);
});

server.on("upgrade", (req, socket, head) => {
  const url = req.url || "/";
  if (!url.startsWith("/ws/")) {
    return;
  }

  const upstream = net.connect(backendPort, backendHost, () => {
    const headers = Object.entries(req.headers)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
      .join("\r\n");
    upstream.write(`${req.method} ${url} HTTP/1.1\r\n${headers}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });

  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

server.listen(port, () => {
  console.log(
    `BAYMAX web+WS proxy ready on http://localhost:${port} -> backend ${backendHost}:${backendPort}`
  );
});
