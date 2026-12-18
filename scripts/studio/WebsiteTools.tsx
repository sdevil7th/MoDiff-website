// These components are compiled with the isolated website copy of the client.
// They never issue requests to the desktop server or maintain a second queue.
import { useState } from 'react';
import { ModiffButton } from '../ui';

export const desktop = false;

export function website(action: 'models' | 'library' | 'export' | 'run' | 'stop') {
  if (action === 'run' || action === 'stop') {
    // The palette must close before its dialog releases focus.
    requestAnimationFrame(() => window.dispatchEvent(new Event('modiff:studio-' + action)));
  } else if (window.parent !== window) {
    window.parent.postMessage({ type: 'modiff:' + action }, window.location.origin);
  }
}

// Imported thumbnails in the desktop Assets panel target a managed form.
// Here the same explicit image import opens the documented browser PNG guide.
export function BrowserAssets() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <section className="grid gap-3 p-4 text-sm text-modiff-text" data-testid="website-panel-assets">
      <h3 className="font-semibold">Browser images</h3>
      <ModiffButton tone="primary" onClick={() => website('library')}>Open Library</ModiffButton>
      <label className="grid min-w-0 gap-2">
        <span>Open a PNG in a new workflow</span>
        <input type="file" accept="image/png" className="w-full text-xs" disabled={busy} onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setBusy(true);
          setError('');
          try {
            if (!window.modiffAuthoring) throw Error('Studio is loading. Try again shortly.');
            await window.modiffAuthoring.addPng(file, { newWorkflow: true });
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not open this PNG.');
          } finally {
            setBusy(false);
          }
        }} />
      </label>
      {error && <p role="alert">{error}</p>}
      <p className="text-modiff-subtle-text">Up to 16 MiB. Source images last until you reload Studio. To replace an image in this draft, use its Media Input node.</p>
    </section>
  );
}

const panels = {
  queue: {
    title: 'One run at a time',
    detail: 'Use Run and Stop in the toolbar. Open Library for saved results. Background queues and retries require MoDiff desktop.',
    target: 'library',
  },
  models: {
    title: 'Browser models',
    detail: 'Choose a model in Model Setup. Models shows downloads for this site and browser profile. Desktop model files are separate.',
    target: 'models',
  },
  setup: {
    title: 'Browser setup',
    detail: 'Text to image uses WebGPU. Depth estimation and Image to text use the CPU. Check browser support and manage downloads in Models.',
    target: 'models',
  },
  compatibility: {
    title: 'Workflow resources',
    detail: 'Browser models use their own device settings. Auto and Custom are saved for desktop use. Open Models to check browser support and storage.',
    target: 'models',
  },
  app: {
    title: 'Run as app on desktop',
    detail: 'Export this draft and open it in MoDiff desktop to turn your graph into a standalone form.',
    target: 'export',
  },
  custom: {
    title: 'Custom nodes require MoDiff desktop',
    detail: 'Use desktop MoDiff to review, install and run custom Python code. You can still work with the built-in node library here.',
  },
} as const;

export function WebsitePanel({ name }: { name: keyof typeof panels }) {
  const panel = panels[name];
  const action = 'target' in panel ? panel.target : null;
  return (
    <section className="grid gap-3 p-4 text-sm text-modiff-text" data-testid={'website-panel-' + name}>
      <h3 className="font-semibold">{panel.title}</h3>
      <p className="leading-5 text-modiff-subtle-text">{panel.detail}</p>
      {action && (
        <ModiffButton tone="primary" onClick={() => website(action)}>
          {action === 'models' ? 'Open Models' : action === 'library' ? 'Open Library' : 'Export draft'}
        </ModiffButton>
      )}
    </section>
  );
}
