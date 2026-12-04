import { decodeQrFromDataUrl } from '../core/qr';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'OFFSCREEN_DECODE_QR' && typeof msg.dataUrl === 'string') {
    decodeQrFromDataUrl(msg.dataUrl)
      .then((texts) => sendResponse({ ok: true, texts }))
      .catch((err) =>
        sendResponse({
          ok: false,
          texts: [],
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }
  return false;
});
