'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.HOST || '127.0.0.1';
const ORIGIN_ALLOWLIST = (process.env.ORIGIN_ALLOWLIST || '').split(',').map(s => s.trim()).filter(Boolean);
const MAX_MEMBERS = Number(process.env.MAX_MEMBERS || 30);
const MAX_STATE_BYTES = 32 * 1024 * 1024;
const ROOM_TTL = 2 * 60 * 60 * 1000;
const rooms = new Map();
const sessions = new Map();

const random = bytes => crypto.randomBytes(bytes).toString('base64url');
const roomCode = () => crypto.randomBytes(4).toString('hex').toUpperCase();
const json = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
  res.end(body);
};
const readBody = req => new Promise((resolve, reject) => {
  let body = '';
  req.on('data', chunk => {
    body += chunk;
    if (Buffer.byteLength(body) > 16 * 1024) {
      reject(new Error('请求内容过大'));
      req.destroy();
    }
  });
  req.on('end', () => {
    try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error('JSON 格式错误')); }
  });
  req.on('error', reject);
});
const publicMembers = room => [...room.members.values()].map(m => ({
  id: m.id, name: m.name, role: m.role, canAnnotate: m.canAnnotate, online: Boolean(m.socket && m.socket.readyState === WebSocket.OPEN)
}));
function broadcast(room, payload, except) {
  const message = JSON.stringify(payload);
  for (const member of room.members.values()) {
    if (member !== except && member.socket?.readyState === WebSocket.OPEN) member.socket.send(message);
  }
}
function sendMembers(room) { broadcast(room, { type: 'members', members: publicMembers(room) }); }
function makeSession(room, member) {
  const token = random(32);
  sessions.set(token, { room, member });
  return token;
}
function cleanupRoom(room) {
  if (room.members.size === 0) {
    room.emptyAt ||= Date.now();
    setTimeout(() => {
      if (room.members.size === 0 && Date.now() - room.emptyAt >= ROOM_TTL) rooms.delete(room.id);
    }, ROOM_TTL + 100);
  } else room.emptyAt = null;
}
function closeRoom(room, reason = '管理员已结束房间') {
  broadcast(room, { type: 'room-closed', reason });
  for (const member of room.members.values()) {
    if (member.socket) member.socket.close(4001, reason.slice(0, 100));
    for (const [token, session] of sessions) if (session.member === member) sessions.delete(token);
  }
  rooms.delete(room.id);
}
function validOrigin(req) {
  if (!ORIGIN_ALLOWLIST.length) return true;
  const origin = req.headers.origin;
  return Boolean(origin && ORIGIN_ALLOWLIST.includes(origin));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, service: 'whiteboard-collab' });
  if (req.method === 'POST' && url.pathname === '/api/rooms') {
    try {
      const body = await readBody(req);
      const name = String(body.name || '管理员').trim().slice(0, 32) || '管理员';
      let id;
      do { id = roomCode(); } while (rooms.has(id));
      const member = { id: random(12), name, role: 'admin', canAnnotate: true, socket: null };
      const room = { id, members: new Map([[member.id, member]]), state: null, revision: 0, createdAt: Date.now(), emptyAt: null };
      rooms.set(id, room);
      const token = makeSession(room, member);
      return json(res, 201, { roomId: id, token, memberId: member.id, role: member.role, wsPath: '/ws' });
    } catch (error) { return json(res, 400, { error: error.message }); }
  }
  if (req.method === 'POST' && url.pathname === '/api/rooms/join') {
    try {
      const body = await readBody(req);
      const id = String(body.roomId || '').trim().toUpperCase();
      const room = rooms.get(id);
      if (!room) return json(res, 404, { error: '房间不存在或已结束' });
      if (room.members.size >= MAX_MEMBERS) return json(res, 409, { error: '房间人数已满' });
      const name = String(body.name || '访客').trim().slice(0, 32) || '访客';
      const member = { id: random(12), name, role: 'viewer', canAnnotate: false, socket: null };
      room.members.set(member.id, member);
      const token = makeSession(room, member);
      sendMembers(room);
      return json(res, 200, { roomId: id, token, memberId: member.id, role: member.role, wsPath: '/ws' });
    } catch (error) { return json(res, 400, { error: error.message }); }
  }
  return json(res, 404, { error: 'Not found' });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_STATE_BYTES + 16 * 1024 });
server.on('upgrade', (req, socket, head) => {
  if (!validOrigin(req)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy(); }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws') { socket.write('HTTP/1.1 404 Not Found\r\n\r\n'); return socket.destroy(); }
  const token = url.searchParams.get('token');
  const session = sessions.get(token);
  if (!session || !session.room.members.has(session.member.id)) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req, session));
});

wss.on('connection', (ws, req, session) => {
  const { room, member } = session;
  if (member.socket && member.socket.readyState === WebSocket.OPEN) member.socket.close(4002, '账号已在其他连接登录');
  member.socket = ws;
  ws.send(JSON.stringify({ type: 'welcome', roomId: room.id, self: { id: member.id, name: member.name, role: member.role, canAnnotate: member.canAnnotate }, state: room.state, revision: room.revision, members: publicMembers(room) }));
  sendMembers(room);

  ws.on('message', raw => {
    let message;
    try { message = JSON.parse(raw.toString()); } catch { return ws.send(JSON.stringify({ type: 'error', error: '消息格式错误' })); }
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'ping') return ws.send(JSON.stringify({ type: 'pong', at: Date.now() }));

    if (message.type === 'leave') {
      if (member.role === 'admin') return ws.send(JSON.stringify({ type: 'error', error: '管理员请使用结束房间' }));
      room.members.delete(member.id);
      for (const [token, value] of sessions) if (value.member === member) sessions.delete(token);
      ws.send(JSON.stringify({ type: 'left' }));
      sendMembers(room);
      cleanupRoom(room);
      ws.close(1000, '成员主动离开');
      return;
    }

    if (message.type === 'live-stroke') {
      if (!member.canAnnotate) return;
      const phase = ['start', 'update', 'end'].includes(message.phase) ? message.phase : null;
      if (!phase || typeof message.id !== 'string' || message.id.length > 80) return;
      const points = Array.isArray(message.points) ? message.points.slice(0, 500) : [];
      const payload = { type: 'live-stroke', phase, id: message.id, color: String(message.color || '#202637').slice(0, 32), width: Math.max(1, Math.min(40, Number(message.width) || 4)), points, from: member.id };
      broadcast(room, payload, member);
      return;
    }

    if (message.type === 'live-pdf-stroke') {
      if (!member.canAnnotate) return;
      const pdfId = typeof message.pdfId === 'string' ? message.pdfId.slice(0, 100) : '';
      const id = typeof message.id === 'string' ? message.id.slice(0, 100) : '';
      const phase = ['start', 'update', 'end'].includes(message.phase) ? message.phase : null;
      if (!pdfId || !id || !phase) return;
      const points = Array.isArray(message.points) ? message.points.slice(0, 250) : [];
      const payload = { type: 'live-pdf-stroke', pdfId, id, phase, page: Math.max(1, Math.min(100000, Number(message.page) || 1)), color: String(message.color || '#202637').slice(0, 32), width: Math.max(1, Math.min(40, Number(message.width) || 4)), points };
      broadcast(room, payload, member);
      return;
    }

    if (message.type === 'live-laser') {
      if (!member.canAnnotate) return;
      if (message.visible === false) {
        broadcast(room, { type: 'live-laser', visible: false, from: member.id }, member);
        return;
      }
      const x = Number(message.x), y = Number(message.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 10000000 || Math.abs(y) > 10000000) return;
      broadcast(room, { type: 'live-laser', visible: true, x, y, name: member.name, from: member.id }, member);
      return;
    }

    if (message.type === 'live-viewport') {
      if (!member.canAnnotate) return;
      const v = message.viewportTransform;
      if (!Array.isArray(v) || v.length !== 6 || !v.every(n => typeof n === 'number' && Number.isFinite(n))) return;
      if (v[0] < 0.25 || v[0] > 3 || v.slice(1).some(n => Math.abs(n) > 10000000)) return;
      broadcast(room, { type: 'live-viewport', viewportTransform: v }, member);
      return;
    }

    if (message.type === 'live-pdf-view') {
      if (!member.canAnnotate) return;
      const pdfId = typeof message.pdfId === 'string' ? message.pdfId.slice(0, 100) : '';
      if (!pdfId) return;
      const payload = { type: 'live-pdf-view', pdfId };
      for (const key of ['left', 'top', 'width', 'height']) {
        if (typeof message[key] === 'string' && message[key].length <= 80) payload[key] = message[key];
      }
      broadcast(room, payload, member);
      return;
    }

    if (message.type === 'live-object') {
      if (!member.canAnnotate) return;
      const id = typeof message.id === 'string' ? message.id.slice(0, 100) : '';
      if (!id) return;
      const payload = { type: 'live-object', id };
      for (const key of ['left', 'top', 'scaleX', 'scaleY', 'angle', 'skewX', 'skewY']) {
        const value = Number(message[key]);
        if (Number.isFinite(value)) payload[key] = Math.max(-100000, Math.min(100000, value));
      }
      broadcast(room, payload, member);
      return;
    }

    if (message.type === 'state') {
      if (!member.canAnnotate) return ws.send(JSON.stringify({ type: 'error', error: '当前账号没有批注权限' }));
      const encoded = JSON.stringify(message.state);
      if (Buffer.byteLength(encoded) > MAX_STATE_BYTES) return ws.send(JSON.stringify({ type: 'error', error: '画布数据超过 32 MB 限制' }));
      room.state = message.state;
      room.revision += 1;
      broadcast(room, { type: 'state', state: room.state, revision: room.revision, from: member.id }, member);
      return;
    }

    if (message.type === 'permission' || message.type === 'remove-member' || message.type === 'close-room') {
      if (member.role !== 'admin') return ws.send(JSON.stringify({ type: 'error', error: '只有管理员可以执行此操作' }));
      if (message.type === 'close-room') return closeRoom(room);
      const target = room.members.get(String(message.memberId || ''));
      if (!target || target === member) return ws.send(JSON.stringify({ type: 'error', error: '成员不存在或不能对自己操作' }));
      if (message.type === 'permission') {
        target.canAnnotate = Boolean(message.canAnnotate);
        target.role = target.canAnnotate ? 'annotator' : 'viewer';
        target.socket?.send(JSON.stringify({ type: 'self-permission', canAnnotate: target.canAnnotate, role: target.role }));
        sendMembers(room);
      } else {
        room.members.delete(target.id);
        for (const [token, value] of sessions) if (value.member === target) sessions.delete(token);
        target.socket?.send(JSON.stringify({ type: 'removed', reason: '你已被管理员移出房间' }));
        target.socket?.close(4003, '已被移出房间');
        sendMembers(room);
        cleanupRoom(room);
      }
    }
  });

  ws.on('close', () => {
    if (member.socket === ws) member.socket = null;
    sendMembers(room);
    cleanupRoom(room);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Whiteboard collaboration server listening on ${HOST}:${PORT}`);
});
