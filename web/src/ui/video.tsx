import { useEffect, useRef, useState } from 'react';

/** Vídeo ao vivo. Avisa quando a primeira imagem chega, para nunca sobrar um retângulo preto sem explicação. */
export function LiveVideo({ stream, mirrored = false, fit = 'cover', waiting, className = '' }: {
  stream: MediaStream | null; mirrored?: boolean; fit?: 'cover' | 'contain'; waiting?: string; className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const track = stream?.getVideoTracks()[0];
  useEffect(() => {
    const video = ref.current!;
    setReady(false);
    video.srcObject = track ? new MediaStream([track]) : null;
    if (!track) return;
    void video.play().catch(() => {}); // Sem som nunca é bloqueado; só falha se a faixa trocar no meio.
    let live = true;
    const first = () => live && setReady(true);
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(first);
    else (video as HTMLVideoElement).addEventListener('playing', first, { once: true });
    return () => {
      live = false;
      video.srcObject = null;
    };
  }, [track]);
  return (
    <div className={`relative size-full ${className}`}>
      <video
        ref={ref} autoPlay playsInline muted disablePictureInPicture
        className={`absolute inset-0 size-full ${fit === 'cover' ? 'object-cover' : 'object-contain'} ${mirrored ? '-scale-x-100' : ''} ${ready ? '' : 'opacity-0'}`}
      />
      {!ready && waiting && <p className="absolute inset-0 grid place-items-center p-4 text-center font-mono text-[13px] text-suave">{waiting}</p>}
    </div>
  );
}
