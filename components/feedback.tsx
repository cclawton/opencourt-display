import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { submitFeedback } from '@/lib/control-api';
import type { RuntimeConfig } from '@/lib/runtime-config';

export function Feedback({ config, token }: { config: RuntimeConfig; token: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState('problem');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useRef<string | null>(null);

  async function send() {
    if (busy || !message.trim()) return;
    setBusy(true);
    setStatus('');
    try {
      id.current ??= crypto.randomUUID();
      await submitFeedback(config, token, { id: id.current, category, message });
      setMessage('');
      id.current = null;
      setStatus('Feedback received. Thank you.');
    } catch {
      setStatus('Could not confirm receipt. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" className="bg-transparent text-white" onClick={() => dialog.current?.showModal()}>
        Feedback
      </Button>
      <dialog ref={dialog} aria-labelledby="feedback-title" className="m-auto w-[90vw] max-w-md rounded-xl bg-white p-5 text-court-ink backdrop:bg-black/50">
        <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void send(); }}>
          <h2 id="feedback-title" className="text-xl font-bold">Send feedback</h2>
          <label>Type
            <select className="block w-full rounded border p-2" value={category} disabled={busy}
              onChange={event => { setCategory(event.target.value); id.current = null; setStatus(''); }}>
              <option value="problem">Report a problem</option>
              <option value="suggestion">Suggest a feature</option>
              <option value="other">Other feedback</option>
            </select>
          </label>
          <label>What would you like us to know?
            <textarea className="block w-full rounded border p-2" rows={5} maxLength={2000}
              required disabled={busy} value={message}
              onChange={event => { setMessage(event.target.value); id.current = null; setStatus(''); }} />
          </label>
          <p className="text-sm">The club operator receives your message and account name. Leave out passwords.</p>
          <output>{status}</output>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>Close</Button>
            <Button type="submit" disabled={busy || !message.trim()}>{busy ? 'Sending…' : 'Send feedback'}</Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
