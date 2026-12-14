import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';

dns.setDefaultResultOrder('ipv6first');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_ENV_PATH = path.resolve(__dirname, '../.env');
try {
  const envContent = fsSync.readFileSync(ROOT_ENV_PATH, 'utf8');
  for (const rawLine of envContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!(k in process.env)) process.env[k] = v;
  }
} catch {
  // Optional root .env
}

const AUTH_DIR = path.join(__dirname, 'auth_info');
const PORT = Number(process.env.WHATSAPP_BRIDGE_PORT || 8010);
const HOST = '127.0.0.1';
const BRIDGE_SECRET = process.env.WHATSAPP_BRIDGE_SECRET || '';
const ADMIN_PHONE = (process.env.ADMIN_WHATSAPP_NUMBER || '+919385394338').replace(/\D/g, '');

const silentLogger = {
  level: 'silent',
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  fatal() {},
  child() {
    return this;
  },
};

const state = {
  status: 'connecting',
  qrDataUrl: null,
  connectedPhone: null,
  configuredAdminPhone: ADMIN_PHONE,
  lastError: null,
  lastSent: null,
};

let sock = null;
let startLock = false;
let reconnectTimer = null;

function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

function formatJidPhone(jid) {
  if (!jid) return null;
  return String(jid).split(':')[0].split('@')[0].replace(/\D/g, '') || null;
}

function cleanupSocket() {
  if (!sock) return;
  try {
    sock.ev.removeAllListeners();
    sock.end(undefined);
  } catch {
    // Ignore teardown errors
  }
  sock = null;
}

async function waitForQrOrOpen(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (state.status === 'qr' || state.status === 'connected') return state.status;
    await new Promise((r) => setTimeout(r, 200));
  }
  return state.status;
}

async function initSocket() {
  if (startLock) return;
  startLock = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  try {
    cleanupSocket();
    await fs.mkdir(AUTH_DIR, { recursive: true, mode: 0o700 });
    const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch {
      version = undefined;
    }

    state.status = 'connecting';
    state.lastError = null;

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: authState,
      logger: silentLogger,
      browser: Browsers.ubuntu('Chrome'),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        state.status = 'qr';
        state.connectedPhone = null;
        try {
          state.qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 1 });
        } catch {
          state.qrDataUrl = null;
        }
      }

      if (connection === 'open') {
        state.status = 'connected';
        state.qrDataUrl = null;
        state.lastError = null;
        state.connectedPhone = formatJidPhone(sock?.user?.id);
        console.log(`[whatsapp-bridge] Connected as +${state.connectedPhone || 'unknown'}`);
      } else if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        const restartRequired = statusCode === DisconnectReason.restartRequired;
        state.connectedPhone = null;
        console.log(`[whatsapp-bridge] Connection closed statusCode=${statusCode} loggedOut=${loggedOut} msg=${lastDisconnect?.error?.message || ''}`);

        if (loggedOut) {
          state.status = 'disconnected';
          state.qrDataUrl = null;
          state.lastError = 'WhatsApp device was unlinked. Scan the QR code or use a new pairing code.';
          cleanupSocket();
          await fs.rm(AUTH_DIR, { recursive: true, force: true });
          reconnectTimer = setTimeout(() => {
            initSocket().catch((err) => console.error('[whatsapp-bridge] Reinit error:', err.message));
          }, 1000);
        } else {
          state.status = 'connecting';
          state.lastError = restartRequired
            ? null
            : lastDisconnect?.error?.message || `Connection closed (${statusCode || 'unknown'})`;
          reconnectTimer = setTimeout(() => {
            initSocket().catch((err) => console.error('[whatsapp-bridge] Reconnect error:', err.message));
          }, restartRequired ? 300 : 2500);
        }
      }
    });
  } catch (err) {
    state.status = 'error';
    state.lastError = err?.message || 'Failed to start WhatsApp bridge';
    console.error('[whatsapp-bridge] Init error:', state.lastError);
    reconnectTimer = setTimeout(() => {
      initSocket().catch(() => {});
    }, 5000);
  } finally {
    startLock = false;
  }
}

function sendJson(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 64 * 1024) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function verifyBridgeSecret(provided) {
  if (!BRIDGE_SECRET || typeof provided !== 'string') return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(BRIDGE_SECRET, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const server = http.createServer(async (req, res) => {
  try {
    if (!verifyBridgeSecret(req.headers['x-bridge-secret'])) {
      return sendJson(res, 401, { detail: 'Unauthorized bridge request' });
    }

    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

    if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/status')) {
      return sendJson(res, 200, {
        status: state.status,
        connectedPhone: state.connectedPhone,
        configuredAdminPhone: state.configuredAdminPhone,
        qrDataUrl: state.qrDataUrl,
        lastError: state.lastError,
        lastSent: state.lastSent,
      });
    }

    if (req.method === 'POST' && url.pathname === '/pair-code') {
      const body = await readBody(req);
      const targetPhone = normalizePhone(body.phone || ADMIN_PHONE);
      if (!targetPhone || targetPhone.length < 10) {
        return sendJson(res, 400, { detail: 'Valid phone number is required for pairing.' });
      }
      if (state.status === 'connected') {
        return sendJson(res, 409, { detail: `Already connected as +${state.connectedPhone}.` });
      }
      if (!sock) {
        await initSocket();
      }
      const readyStatus = await waitForQrOrOpen(8000);
      if (readyStatus === 'connected') {
        return sendJson(res, 409, { detail: `Already connected as +${state.connectedPhone}.` });
      }
      if (readyStatus !== 'qr') {
        return sendJson(res, 503, { detail: state.lastError || 'WhatsApp socket is not ready yet. Try Refresh / Retry.' });
      }
      if (sock?.authState?.creds?.registered) {
        return sendJson(res, 409, { detail: 'Session already registered. Disconnect first to generate a new code.' });
      }
      try {
        const rawCode = await sock.requestPairingCode(targetPhone);
        const formatted = rawCode?.match(/.{1,4}/g)?.join('-') || rawCode;
        console.log(`[whatsapp-bridge] Issued pairing code for +${targetPhone}`);
        return sendJson(res, 200, { pairingCode: formatted, phone: targetPhone });
      } catch (pairErr) {
        const msg = pairErr?.message || 'Pairing request failed';
        console.error(`[whatsapp-bridge] Pairing code failed for +${targetPhone}:`, msg);
        return sendJson(res, 400, { detail: `WhatsApp rejected pairing code request (${msg}). Try scanning the QR code directly.` });
      }
    }

    if (req.method === 'POST' && url.pathname === '/send') {
      const body = await readBody(req);
      const to = normalizePhone(body.to);
      const message = String(body.message || '').trim();
      const reference = String(body.reference || '');

      if (!to || !message) {
        return sendJson(res, 400, { detail: 'Recipient phone and message are required.' });
      }
      if (!sock || state.status !== 'connected') {
        return sendJson(res, 409, {
          status: 'needs_linking',
          detail: 'Admin WhatsApp device is not linked yet.',
        });
      }

      let jid = `${to}@s.whatsapp.net`;
      try {
        const lookup = await sock.onWhatsApp(jid);
        if (Array.isArray(lookup) && lookup[0]?.exists && lookup[0]?.jid) {
          jid = lookup[0].jid;
        } else if (Array.isArray(lookup) && lookup.length > 0 && lookup[0]?.exists === false) {
          state.lastSent = { to, ref: reference, at: new Date().toISOString(), status: 'not_on_whatsapp' };
          return sendJson(res, 422, { status: 'invalid_whatsapp_number', detail: 'Recipient number is not registered on WhatsApp.' });
        }
      } catch {
        // Proceed with standard JID if onWhatsApp lookup is temporarily unavailable.
      }

      await sock.sendMessage(jid, { text: message });
      state.lastSent = {
        from: state.connectedPhone || state.configuredAdminPhone,
        to,
        ref: reference,
        at: new Date().toISOString(),
        status: 'sent',
      };
      console.log(`[whatsapp-bridge] Sent From=+${state.lastSent.from} To=+${to} Ref=${reference}`);
      return sendJson(res, 200, {
        status: 'sent',
        from: state.lastSent.from,
        to,
        reference,
      });
    }

    if (req.method === 'POST' && url.pathname === '/reconnect') {
      if (state.status !== 'connected') {
        await initSocket();
      }
      return sendJson(res, 200, { ok: true, status: state.status });
    }

    if (req.method === 'POST' && url.pathname === '/disconnect') {
      try {
        await sock?.logout();
      } catch {
        // Ignore socket close error during forced unlink
      }
      await fs.rm(AUTH_DIR, { recursive: true, force: true });
      state.status = 'disconnected';
      state.connectedPhone = null;
      state.qrDataUrl = null;
      await initSocket();
      return sendJson(res, 200, { ok: true, status: state.status });
    }

    return sendJson(res, 404, { detail: 'Not found' });
  } catch (err) {
    console.error('[whatsapp-bridge] Request error:', err?.message || err);
    return sendJson(res, 500, { detail: 'Bridge internal error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[whatsapp-bridge] Listening on http://${HOST}:${PORT}`);
  initSocket().catch((err) => console.error('[whatsapp-bridge] Startup error:', err.message));
});
