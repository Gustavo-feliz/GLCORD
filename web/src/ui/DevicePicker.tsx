import { devices, media } from '../call/media.ts';
import { useStore } from '../lib/store.ts';

export function DevicePicker() {
  const { devices: list, micId, camId, mic, cam } = useStore(media, (s) => s);
  return (
    <div className="grid gap-3">
      {([['mic', 'audioinput', 'Microfone', micId, mic], ['cam', 'videoinput', 'Câmera', camId, cam]] as const).map(([kind, type, label, chosen, track]) => {
        const options = list.filter((d) => d.kind === type);
        const current = track?.getSettings().deviceId ?? chosen;
        return (
          <label key={kind} className="grid gap-1.5 text-sm text-suave">
            {label}
            <select className="field text-base" value={options.some((d) => d.deviceId === current) ? current : ''} disabled={options.length === 0} onChange={(e) => devices.choose(kind, e.target.value)}>
              {!options.some((d) => d.deviceId === current) && <option value="">{options.length ? 'Padrão do navegador' : 'Libere o acesso para escolher'}</option>}
              {options.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
            </select>
          </label>
        );
      })}
    </div>
  );
}
