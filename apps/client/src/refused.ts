import { REFUSED_GPU_MAX, type RefusedCause, type RefusedReport } from '@oilrig/shared';

// The game's page turns away a visitor whose browser gives it no WebGPU. Nothing else records
// them, so the page tells the server, which writes one log line: which step failed, whether
// WebGL2 would have worked, and on which graphics card. Nothing is shown and nothing waits on it.

/** Set in the tab once it has reported, so that reloading the page does not count the visitor again. */
const REPORTED = 'oilrig.refused';

/** Reports a visitor turned away at `cause`, once for the tab. */
export function reportRefused(cause: RefusedCause) {
  try {
    if (sessionStorage.getItem(REPORTED)) return;
    sessionStorage.setItem(REPORTED, cause);
  } catch {
    // No storage (blocked, or a private window that refuses it): every load reports.
  }
  const report: RefusedReport = { cause, webgl2: false, gpu: null };
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      report.webgl2 = true;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      report.gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).slice(0, REFUSED_GPU_MAX);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    // No WebGL2 either: the report already says so.
  }
  fetch('/refused', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report), keepalive: true }).catch(() => {});
}

/**
 * Reports a visitor whose browser has `navigator.gpu` but gave three no WebGPU. three does not
 * say which step failed, so this asks for an adapter as three does (`WebGPUBackend.init`): none
 * means the adapter was refused, one means the device was.
 */
export async function reportNoWebGPU() {
  const options = { powerPreference: 'high-performance', featureLevel: 'compatibility' } as GPURequestAdapterOptions;
  const adapter = await navigator.gpu.requestAdapter(options).catch(() => null);
  reportRefused(adapter ? 'no-device' : 'no-adapter');
}
