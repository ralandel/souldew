// The partners' pictures in a window of their own (web/overview.mjs – the companion window or "Partner screens" on
// their own): the app window keeps the one stream per partner it has (lib/sync.mjs) and passes its frames on over a
// BroadcastChannel – no window ever opens a second stream. A partner who sends stills: their still, as it is. A video
// stream: a frame every 1/FPS s (only new ones), encoded as WebP – or JPEG where WebP can't be written – on a small
// canvas, never on the game's frame. The window side (relayLink) looks like a SyncLink to views/partnerscreen.mjs, so
// the tiles there draw these frames like any still picture (the last good one stays while the next one comes).
import { html, useEffect, useRef, useCallback } from '/vendor/htm-preact.mjs';
import { Watch } from './partnerscreen.mjs';
import { viewMeta, cleanRelayMessage } from '../lib/relaymsg.mjs';

export { viewMeta, cleanRelayMessage };

export const FRAMES_CHANNEL = 'souldew-frames';
/** Frames a second per partner while a window shows them. */
export const RELAY_FPS = 15;

/** Encodes one picture source (VideoFrame, video element) on a canvas of its own size → Blob, or null. */
async function encode(src, w, h, canvasRef) {
  if (!(w > 0 && h > 0)) return null;
  let c = canvasRef.current;
  if (!c || c.width !== w || c.height !== h) {
    c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    canvasRef.current = c;
  }
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = false;
  x.drawImage(src, 0, 0, w, h);
  if (c.convertToBlob) {
    const b = await c.convertToBlob({ type: 'image/webp', quality: 0.92 }).catch(() => null);
    return b?.type === 'image/webp' ? b : c.convertToBlob({ type: 'image/jpeg', quality: 0.92 }).catch(() => null);
  }
  return new Promise((r) => c.toBlob((b) => r(b), 'image/webp', 0.92));
}

/**
 * Pumps a video stream's frames to `send(blob)`, RELAY_FPS a second, until the returned stop() – with the browser's
 * track processor where there is one (a copy of the track, so the tile's own picture is never touched), else from a
 * hidden video element.
 */
function pumpStream(stream, send) {
  let stop = false;
  let last = 0;
  let busy = false;
  const canvas = { current: null };
  const due = () => !busy && performance.now() - last >= 1000 / RELAY_FPS;
  const out = async (src, w, h) => {
    busy = true;
    last = performance.now();
    try {
      const b = await encode(src, w, h, canvas);
      if (b && !stop) send(b);
    } finally {
      busy = false;
    }
  };
  const track = stream?.getVideoTracks?.()[0];
  if (!track) return () => {};
  if (typeof window.MediaStreamTrackProcessor === 'function') {
    const copy = track.clone();
    const reader = new window.MediaStreamTrackProcessor({ track: copy }).readable.getReader();
    (async () => {
      while (!stop) {
        const { value: frame, done } = await reader.read().catch(() => ({ done: true }));
        if (done || !frame) break;
        if (due()) await out(frame, frame.displayWidth, frame.displayHeight).catch(() => {});
        frame.close();
      }
    })();
    return () => {
      stop = true;
      reader.cancel().catch(() => {});
      copy.stop();
    };
  }
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = stream;
  v.setAttribute('aria-hidden', 'true');
  v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(v);
  v.play?.().catch(() => {});
  let rv = 0;
  const tick = () => {
    if (stop) return;
    if (due() && v.videoWidth) out(v, v.videoWidth, v.videoHeight).catch(() => {});
    rv = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : setTimeout(tick, 1000 / RELAY_FPS);
  };
  tick();
  return () => {
    stop = true;
    if (v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(rv);
    clearTimeout(rv);
    v.srcObject = null;
    v.remove();
  };
}

/**
 * The app window's side: while a window shows the partners (mounted then), one watcher per partner and their frames
 * over the channel. Draws nothing.
 */
export function PartnerRelay({ link, slots }) {
  const chan = useRef(null);
  const last = useRef({}); // slot → { meta, blob, at } – a window that says hello gets them at once
  const pumps = useRef({}); // slot → { stream, stop }
  const urls = useRef({}); // slot → the still being fetched
  const post = (m) => {
    try {
      chan.current?.postMessage(m);
    } catch {
      // a frame the channel can't take: the next one comes
    }
  };
  useEffect(() => {
    if (typeof BroadcastChannel !== 'function') return undefined;
    const ch = new BroadcastChannel(FRAMES_CHANNEL);
    chan.current = ch;
    ch.onmessage = (e) => {
      if (e.data?.type !== 'hello') return;
      for (const [slot, l] of Object.entries(last.current)) {
        post({ type: 'view', slot, view: l.meta });
        if (l.blob) post({ type: 'frame', slot, blob: l.blob, at: l.at });
      }
    };
    return () => {
      for (const p of Object.values(pumps.current)) p.stop();
      pumps.current = {};
      ch.close();
      chan.current = null;
    };
  }, []);
  const frame = (slot, blob) => {
    const at = Date.now();
    last.current[slot] = { ...(last.current[slot] || {}), blob, at };
    post({ type: 'frame', slot, blob, at });
  };
  const onView = useCallback((slot, v) => {
    const meta = viewMeta(v);
    last.current[slot] = { ...(last.current[slot] || {}), meta };
    post({ type: 'view', slot, view: meta });
    const stream = v?.mode === 'stream' ? v.stream : null;
    const p = pumps.current[slot];
    if (p && p.stream !== stream) {
      p.stop();
      delete pumps.current[slot];
    }
    if (stream && !pumps.current[slot]) pumps.current[slot] = { stream, stop: pumpStream(stream, (b) => frame(slot, b)) };
    if (v?.mode === 'image' && v.url && urls.current[slot] !== v.url) {
      urls.current[slot] = v.url;
      fetch(v.url).then((r) => r.blob()).then((b) => b && urls.current[slot] === v.url && frame(slot, b)).catch(() => {});
    }
  }, []);
  // a partner who left the list: their pump stops
  useEffect(() => {
    for (const s of Object.keys(pumps.current)) {
      if (slots.includes(s)) continue;
      pumps.current[s].stop();
      delete pumps.current[s];
    }
  }, [slots.join(',')]);
  if (!link) return null;
  return html`${slots.map((slot) => html`<${Watch} key=${slot} link=${link} slot=${slot} onView=${onView} />`)}`;
}

/**
 * The window's side: something that looks like a SyncLink to views/partnerscreen.mjs (watchPartnerScreen) and gets
 * its pictures from the channel. close() when the window goes.
 */
export function relayLink() {
  const subs = new Map(); // slot → Set(cb)
  const state = {}; // slot → { meta, url, at }
  const urls = {}; // slot → [older URLs to let go]
  const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel(FRAMES_CHANNEL) : null;
  const viewOf = (slot) => {
    const s = state[slot];
    if (!s) return { known: false };
    return { ...s.meta, known: true, active: s.meta?.active !== false, mode: s.url ? 'image' : null, url: s.url || null, at: s.at || 0 };
  };
  const tell = (slot) => {
    for (const cb of subs.get(slot) || []) cb(viewOf(slot));
  };
  if (ch) {
    ch.onmessage = (e) => {
      const m = cleanRelayMessage(e.data);
      if (!m) return;
      const s = (state[m.slot] ||= { meta: { known: true }, url: null, at: 0 });
      if (m.type === 'view') s.meta = m.view;
      else {
        const url = URL.createObjectURL(m.blob);
        // (the picture before stays until the new one has drawn – the one before that can go)
        const old = (urls[m.slot] ||= []);
        old.push(url);
        while (old.length > 3) URL.revokeObjectURL(old.shift());
        s.url = url;
        s.at = m.at;
      }
      tell(m.slot);
    };
    ch.postMessage({ type: 'hello' });
  }
  return {
    watchPartnerScreen(cb, slot) {
      if (!subs.has(slot)) subs.set(slot, new Set());
      subs.get(slot).add(cb);
      cb(viewOf(slot));
      return () => subs.get(slot)?.delete(cb);
    },
    close() {
      ch?.close();
      for (const list of Object.values(urls)) for (const u of list) URL.revokeObjectURL(u);
    },
  };
}
