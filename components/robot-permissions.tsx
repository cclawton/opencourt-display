import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { saveRobotAccess, type Convenor, type RemoteContent, type RemoteDevice } from '@/lib/control-api';
import type { RuntimeConfig } from '@/lib/runtime-config';

type Props = {
  member: Convenor;
  config: RuntimeConfig;
  devices: RemoteDevice[];
  content: RemoteContent[];
  token: string;
  busy: boolean;
  run: (operation: () => Promise<void>, success: string) => Promise<void>;
};

export function RobotPermissions({ member, config, devices, content, token, busy, run }: Props) {
  const access = member.robot;
  const [selected, setSelected] = useState({
    deviceIds: access?.deviceIds ?? [],
    contentIds: access?.contentIds ?? [],
  });
  if (!access) return <p className="text-sm">Robot access requires a verified, individual email address.</p>;

  function choices(key: keyof typeof selected, label: string, items: { id: string; name: string }[]) {
    return (
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="font-semibold">{label}</legend>
        {items.map(({ id, name }) => (
          <label className="flex items-center gap-2 text-sm" key={id}>
            <input type="checkbox" checked={selected[key].includes(id)}
              onChange={event => {
                const checked = event.target.checked;
                setSelected(current => ({ ...current, [key]: checked
                  ? [...current[key], id] : current[key].filter(value => value !== id) }));
              }} />
            {name}
          </label>
        ))}
      </fieldset>
    );
  }

  function save(enabled: boolean) {
    void run(async () => {
      await saveRobotAccess(config, token, member.username, { ...selected, enabled, revision: access!.revision });
    }, enabled ? 'Robot access saved.' : 'Robot access revoked.');
  }

  return (
    <details className="w-full rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">Robot access · {access.enabled ? 'Enabled' : 'Off'}</summary>
      <p className="my-3 text-sm">Sign in by email code. The Robot can read only the selected displays and content. It cannot make changes.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {choices('deviceIds', 'Displays', devices.map(({ deviceId }) => ({
          id: deviceId, name: config.devices.find(item => item.deviceId === deviceId)?.name ?? deviceId,
        })))}
        {choices('contentIds', 'Content', content.filter(item => item.status === 'ready')
          .map(item => ({ id: item.contentId, name: item.title })))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => save(true)}>{access.enabled ? 'Save permissions' : 'Enable Robot access'}</Button>
        {access.enabled && <Button variant="outline" disabled={busy} onClick={() => save(false)}>Revoke Robot access</Button>}
      </div>
    </details>
  );
}
