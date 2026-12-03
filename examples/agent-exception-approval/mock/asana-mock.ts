import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

// A local stand-in for Asana's PUT /tasks/{gid}. `hang`: never answers (a timeout). `drop`:
// reads the request, then cuts the connection (it may have happened). `status`: answers that
// HTTP error (it did not happen).
export async function startMockAsana(opts: { hang?: boolean; drop?: boolean; status?: number } = {}) {
  const calls: { gid: string; due_on: string }[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const gid = (req.url ?? "").match(/\/tasks\/(\d+)/)?.[1] ?? "";
      const due = (JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { data?: { due_on?: string } }).data?.due_on ?? "";
      calls.push({ gid, due_on: due });
      if (opts.hang) return; // never responds
      if (opts.drop) return void req.socket.destroy();
      if (opts.status) return void res.writeHead(opts.status, { "Content-Type": "application/json" }).end('{"errors":[{"message":"rejected"}]}');
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: { gid, due_on: due, modified_at: "2026-12-03T09:00:00.000Z", permalink_url: `https://app.asana.com/0/0/${gid}` } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
