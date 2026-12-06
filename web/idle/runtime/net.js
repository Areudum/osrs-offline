/**
 * The network as the server sees it, bridged to the page over postMessage.
 *
 * The page gives the game client a fake WebSocket and fetch for the virtual host; each socket
 * becomes a `ws` connection on the server's WebSocketServer, and each HTTP request (login
 * screen, interfaces, region packs) runs through the server's own http request handler.
 *
 * Page -> worker: {type:"ws-open",id,url} {type:"ws-data",id,data} {type:"ws-close",id,code,reason}
 *                 {type:"http",id,method,url,headers,body}
 * Worker -> page: {type:"ws-open",id} {type:"ws-data",id,data} {type:"ws-close",id,code,reason}
 *                 {type:"http-response",id,status,headers,body}
 */
const EventEmitter = require("events");
const { Buffer } = require("buffer");

const servers = []; // http servers that called listen()
const sockets = new Map(); // id -> ServerSocket
const post = (message, transfer) => self.postMessage(message, transfer ?? []);

// ---------------------------------------------------------------------------------- ws
const CONNECTING = 0, OPEN = 1, CLOSING = 2, CLOSED = 3;

class ServerSocket extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
    this.readyState = OPEN;
    this.bufferedAmount = 0;
    this.binaryType = "nodebuffer";
    this.protocol = "";
    this._socket = { remoteAddress: "127.0.0.1" };
  }
  send(data, options, callback) {
    if (typeof options === "function") callback = options;
    if (this.readyState !== OPEN) { callback?.(new Error("not open")); return; }
    let bytes;
    if (typeof data === "string") bytes = new TextEncoder().encode(data);
    else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data.slice(0));
    else bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
    post({ type: "ws-data", id: this.id, data: bytes.buffer, text: typeof data === "string" }, [bytes.buffer]);
    callback?.();
  }
  close(code = 1000, reason = "") {
    if (this.readyState >= CLOSING) return;
    this.readyState = CLOSED;
    sockets.delete(this.id);
    post({ type: "ws-close", id: this.id, code, reason: String(reason ?? "") });
    queueMicrotask(() => this.emit("close", code, Buffer.from(String(reason ?? ""))));
  }
  terminate() { this.close(1006, "terminated"); }
  ping() {}
  pong() {}
  _remoteClose(code, reason) {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    sockets.delete(this.id);
    this.emit("close", code ?? 1005, Buffer.from(String(reason ?? "")));
  }
}

class WebSocketServer extends EventEmitter {
  constructor(options = {}, callback) {
    super();
    this.options = options;
    this.clients = new Set();
    this.httpServer = options.server ?? null;
    if (this.httpServer) {
      this.httpServer._wss = this;
      this.httpServer.on("listening", () => this.emit("listening"));
    } else if (options.port != null) {
      const server = http.createServer();
      server._wss = this;
      server.on("listening", () => this.emit("listening"));
      server.listen(options.port, callback);
      this.httpServer = server;
    }
  }
  address() { return { port: this.httpServer?._port ?? 0, address: "127.0.0.1", family: "IPv4" }; }
  close(callback) { callback?.(); }
  handleUpgrade() {}
  _accept(socket, request) {
    this.clients.add(socket);
    socket.on("close", () => this.clients.delete(socket));
    this.emit("connection", socket, request);
  }
}

class WebSocketClient extends EventEmitter {
  constructor() {
    super();
    this.readyState = CLOSED;
    queueMicrotask(() => { this.emit("error", new Error("Outgoing websockets are not available in the idle world")); this.emit("close", 1006); });
  }
  send() {}
  close() {}
}
Object.assign(WebSocketClient, { CONNECTING, OPEN, CLOSING, CLOSED });
Object.assign(ServerSocket, { CONNECTING, OPEN, CLOSING, CLOSED });

const ws = { WebSocket: WebSocketClient, WebSocketServer, Server: WebSocketServer, CONNECTING, OPEN, CLOSING, CLOSED, createWebSocketStream: () => { throw new Error("unavailable"); } };
ws.default = ws;

// -------------------------------------------------------------------------------- http
class IncomingMessage extends EventEmitter {
  constructor({ method, url, headers, body }) {
    super();
    this.method = method ?? "GET";
    this.url = url ?? "/";
    this.headers = Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    this.socket = this.connection = { remoteAddress: "127.0.0.1", encrypted: false, setTimeout() {}, setNoDelay() {}, destroy() {} };
    this.httpVersion = "1.1";
    this._body = body ? Buffer.from(body) : null;
    queueMicrotask(() => {
      if (this._body?.length) this.emit("data", this._body);
      this.emit("end");
      this.complete = true;
    });
  }
  setEncoding() { return this; }
  setTimeout() { return this; }
  resume() { return this; }
  pause() { return this; }
  destroy() {}
  async *[Symbol.asyncIterator]() { if (this._body?.length) yield this._body; }
}

class ServerResponse extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
    this.statusCode = 200;
    this.statusMessage = "OK";
    this._headers = {};
    this._chunks = [];
    this.headersSent = false;
    this.finished = this.writableEnded = false;
  }
  setHeader(name, value) { this._headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value); return this; }
  getHeader(name) { return this._headers[name.toLowerCase()]; }
  getHeaders() { return { ...this._headers }; }
  hasHeader(name) { return name.toLowerCase() in this._headers; }
  removeHeader(name) { delete this._headers[name.toLowerCase()]; }
  writeHead(status, message, headers) {
    this.statusCode = status;
    if (typeof message === "object") headers = message;
    for (const [k, v] of Object.entries(headers ?? {})) this.setHeader(k, v);
    this.headersSent = true;
    return this;
  }
  flushHeaders() { this.headersSent = true; }
  write(chunk, encoding, callback) {
    if (chunk != null) this._chunks.push(typeof chunk === "string" ? Buffer.from(chunk, typeof encoding === "string" ? encoding : "utf8") : Buffer.from(chunk));
    [encoding, callback].find((x) => typeof x === "function")?.();
    return true;
  }
  end(chunk, encoding, callback) {
    if (this.writableEnded) return this;
    if (typeof chunk === "function") { callback = chunk; chunk = null; }
    if (chunk != null) this.write(chunk, encoding);
    this.writableEnded = this.finished = true;
    this.headersSent = true;
    const body = Buffer.concat(this._chunks);
    const bytes = new Uint8Array(body.length);
    bytes.set(body);
    post({ type: "http-response", id: this.id, status: this.statusCode, headers: this._headers, body: bytes.buffer }, [bytes.buffer]);
    [encoding, callback].find((x) => typeof x === "function")?.();
    queueMicrotask(() => { this.emit("finish"); this.emit("close"); });
    return this;
  }
  setTimeout() { return this; }
  destroy() { if (!this.writableEnded) { this.statusCode = 500; this.end(); } }
}

class HttpServer extends EventEmitter {
  constructor(options, handler) {
    super();
    if (typeof options === "function") handler = options;
    if (handler) this.on("request", handler);
    this.listening = false;
  }
  listen(...args) {
    const callback = args.find((a) => typeof a === "function");
    const port = typeof args[0] === "object" && args[0] ? args[0].port : args[0];
    this._port = Number(port) || 0;
    this.listening = true;
    servers.push(this);
    queueMicrotask(() => { this.emit("listening"); callback?.(); });
    return this;
  }
  address() { return { port: this._port, address: "127.0.0.1", family: "IPv4" }; }
  close(callback) { const i = servers.indexOf(this); if (i >= 0) servers.splice(i, 1); this.listening = false; queueMicrotask(() => { this.emit("close"); callback?.(); }); return this; }
  setTimeout() { return this; }
  unref() { return this; }
  ref() { return this; }
  closeAllConnections() {}
  closeIdleConnections() {}
}

function outgoing(callback) {
  const request = new EventEmitter();
  request.write = () => true;
  request.end = () => queueMicrotask(() => request.emit("error", Object.assign(new Error("No internet from the idle world"), { code: "ENETUNREACH" })));
  request.setTimeout = request.setHeader = () => request;
  request.destroy = request.abort = () => {};
  return request;
}

const http = {
  createServer: (options, handler) => new HttpServer(options, handler),
  Server: HttpServer,
  IncomingMessage,
  ServerResponse,
  request: (_url, _options, callback) => outgoing(callback),
  get: (_url, _options, callback) => { const r = outgoing(callback); r.end(); return r; },
  Agent: class { constructor() {} destroy() {} },
  globalAgent: {},
  STATUS_CODES: { 200: "OK", 204: "No Content", 304: "Not Modified", 400: "Bad Request", 404: "Not Found", 500: "Internal Server Error" },
  METHODS: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "HEAD", "PATCH"],
};

// --------------------------------------------------------------------------------- net
const isIPv4 = (s) => /^(\d{1,3})(\.\d{1,3}){3}$/.test(String(s)) && String(s).split(".").every((n) => Number(n) <= 255);
const isIPv6 = (s) => String(s).includes(":") && /^[0-9a-fA-F:.]+$/.test(String(s));
const netModule = {
  isIP: (s) => (isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0),
  isIPv4,
  isIPv6,
  Socket: class extends EventEmitter { setNoDelay() { return this; } setKeepAlive() { return this; } setTimeout() { return this; } connect() { queueMicrotask(() => this.emit("error", new Error("unavailable"))); return this; } write() { return false; } end() {} destroy() {} },
  createServer: (options, handler) => new HttpServer(options, typeof options === "function" ? undefined : handler),
  createConnection: () => { throw new Error("TCP connections are unavailable in the idle world"); },
  connect: () => { throw new Error("TCP connections are unavailable in the idle world"); },
  BlockList: class { addAddress() {} check() { return false; } },
};

// ------------------------------------------------------------------------ page messages
function gameServer(port) {
  return servers.find((s) => s._wss && (!port || s._port === port)) ?? servers.find((s) => s._wss) ?? servers[0];
}

function handleMessage(message) {
  switch (message?.type) {
    case "ws-open": {
      const server = gameServer(message.port);
      if (!server?._wss) { post({ type: "ws-close", id: message.id, code: 1006, reason: "server not ready" }); return true; }
      const socket = new ServerSocket(message.id);
      sockets.set(message.id, socket);
      const url = new URL(message.url ?? "ws://idle.world/");
      const request = new IncomingMessage({ method: "GET", url: url.pathname + url.search, headers: { host: url.host, upgrade: "websocket" } });
      post({ type: "ws-open", id: message.id });
      server._wss._accept(socket, request);
      return true;
    }
    case "ws-data": {
      const socket = sockets.get(message.id);
      if (socket) socket.emit("message", message.text ? Buffer.from(String(message.data)) : Buffer.from(message.data), !message.text);
      return true;
    }
    case "ws-close":
      sockets.get(message.id)?._remoteClose(message.code, message.reason);
      return true;
    case "http": {
      const server = gameServer(message.port);
      const response = new ServerResponse(message.id);
      if (!server) { response.statusCode = 503; response.end(); return true; }
      try {
        server.emit("request", new IncomingMessage(message), response);
      } catch (error) {
        console.error("[net] request failed", message.url, error);
        if (!response.writableEnded) { response.statusCode = 500; response.end(String(error?.message ?? error)); }
      }
      return true;
    }
    default:
      return false;
  }
}

module.exports = { ws, http, netModule, handleMessage, servers };
