// What crosses the partner-picture channel (views/partnerrelay.mjs): the app window's view of a partner's picture
// (without the stream or the still's address) and its frames – checked on the window's side. Pure (test/playlayouts.test.mjs).

export const SLOTS = ['p1', 'p2', 'p3', 'p4'];
/** What of a view crosses over (the stream and the still's address stay here). */
export function viewMeta(v) {
  if (!v || typeof v !== 'object') return { known: false };
  return { known: v.known !== false, active: !!v.active, paused: !!v.paused, held: !!v.held, system: typeof v.system === 'string' ? v.system : null, mode: v.mode === 'stream' || v.mode === 'image' ? v.mode : null };
}

/** A message from the channel as the window takes it (anything else: null). */
export function cleanRelayMessage(m) {
  if (!m || typeof m !== 'object' || !SLOTS.includes(m.slot)) return null;
  if (m.type === 'view') return { type: 'view', slot: m.slot, view: viewMeta(m.view) };
  if (m.type === 'frame' && typeof Blob === 'function' && m.blob instanceof Blob && m.blob.size > 0 && m.blob.size < 8e6 && /^image\/(webp|jpeg|png)$/.test(m.blob.type)) {
    return { type: 'frame', slot: m.slot, blob: m.blob, at: Number.isFinite(m.at) ? m.at : Date.now() };
  }
  return null;
}

