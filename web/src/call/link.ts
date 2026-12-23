import { TRACK_SLOTS, type IceServer, type Signal, type TrackSlot } from '../../../shared/types.ts';
import type { SendPlan } from './bitrate.ts';

type Slots = Record<TrackSlot, RTCRtpTransceiver>;

interface Options {
  initiator: boolean;
  ice: IceServer[];
  /** Só pelo repetidor, sem tentar o caminho direto. */
  relayOnly: boolean;
  send: (signal: Signal) => void;
  /** Uma faixa da outra pessoa ficou disponível (ou mudou de conexão). */
  onTracks: (tracks: Record<TrackSlot, MediaStreamTrack>) => void;
  onState: () => void;
}

/**
 * A conexão com UMA pessoa. Segue o padrão "perfect negotiation" do W3C: se as duas pontas
 * negociam ao mesmo tempo, a educada desiste da própria oferta e aceita a da outra.
 *
 * As quatro faixas (microfone, câmera, tela, som da tela) nascem juntas, sempre na mesma ordem.
 * Ligar a câmera ou a tela só troca o que passa em cada uma, sem negociar de novo.
 */
export class PeerLink {
  readonly sid = crypto.randomUUID();
  remoteSid: string | null = null;
  readonly pc: RTCPeerConnection;
  readonly initiator: boolean;
  private slots: Slots | null = null;
  private makingOffer = false;
  private ignoreOffer = false;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private readonly tracks: Record<TrackSlot, MediaStreamTrack | null> = { mic: null, cam: null, screen: null, screenAudio: null };
  private plan: SendPlan | null = null;
  private readonly applied = new Map<TrackSlot, string>();
  private readonly tuning = new Map<TrackSlot, Promise<void>>();

  constructor(private readonly options: Options) {
    this.initiator = options.initiator;
    this.pc = new RTCPeerConnection(this.config(options.ice));
    this.pc.onnegotiationneeded = () => void this.offer();
    this.pc.onicecandidate = ({ candidate }) => this.send({ candidate: candidate?.toJSON() ?? null });
    this.pc.onconnectionstatechange = () => {
      options.onState();
      if (this.pc.connectionState === 'connected') this.retune();
    };
    this.pc.oniceconnectionstatechange = options.onState;
    if (this.initiator) {
      const kinds = { mic: 'audio', cam: 'video', screen: 'video', screenAudio: 'audio' } as const;
      const list = TRACK_SLOTS.map((slot) => [slot, this.pc.addTransceiver(kinds[slot], { direction: 'sendrecv' })] as const);
      this.useSlots(Object.fromEntries(list) as Slots);
    }
  }

  private config(ice: IceServer[]): RTCConfiguration {
    const hasRelay = ice.some((s) => s.urls.some((u) => u.startsWith('turn')));
    return { iceServers: ice, bundlePolicy: 'max-bundle', iceTransportPolicy: this.options.relayOnly && hasRelay ? 'relay' : 'all' };
  }

  private send(signal: Omit<Signal, 'sid' | 'rsid'>) {
    if (!this.closed) this.options.send({ sid: this.sid, rsid: this.remoteSid, ...signal });
  }

  private async offer() {
    try {
      this.makingOffer = true;
      await this.pc.setLocalDescription();
      this.sendDescription();
    } catch (error) {
      if (!this.closed) console.error('Não consegui abrir a negociação', error);
    } finally {
      this.makingOffer = false;
    }
  }

  private sendDescription() {
    const { localDescription } = this.pc;
    if (!localDescription) return;
    const slots: Record<string, TrackSlot> = {};
    if (this.slots) for (const slot of TRACK_SLOTS) if (this.slots[slot].mid !== null) slots[this.slots[slot].mid] = slot;
    this.send({ description: { type: localDescription.type, sdp: stereo(localDescription.sdp, slots) }, slots });
  }

  /** Processa os sinais um de cada vez, na ordem em que chegaram. */
  receive(signal: Signal) {
    this.queue = this.queue.then(() => this.handle(signal)).catch((error: unknown) => {
      if (!this.closed) console.error('Sinal que não consegui aplicar', error);
    });
  }

  private async handle({ description, candidate, slots }: Signal) {
    if (this.closed) return;
    if (description) {
      const collision = description.type === 'offer' && (this.makingOffer || this.pc.signalingState !== 'stable');
      this.ignoreOffer = this.initiator && collision;
      if (this.ignoreOffer) return;
      await this.pc.setRemoteDescription(description as RTCSessionDescriptionInit);
      if (description.type !== 'offer') return;
      if (!this.slots) this.adoptSlots(slots ?? {});
      await this.pc.setLocalDescription();
      this.sendDescription();
      return;
    }
    if (candidate === undefined) return;
    try {
      await this.pc.addIceCandidate(candidate ?? undefined);
    } catch (error) {
      if (!this.ignoreOffer) throw error;
    }
  }

  /** Quem responde usa as faixas que vieram na oferta, pelo nome de cada uma. */
  private adoptSlots(names: Record<string, TrackSlot>) {
    const found: Partial<Slots> = {};
    for (const transceiver of this.pc.getTransceivers()) {
      const slot = transceiver.mid === null ? undefined : names[transceiver.mid];
      if (!slot) continue;
      transceiver.direction = 'sendrecv';
      found[slot] = transceiver;
    }
    if (TRACK_SLOTS.some((slot) => !found[slot])) throw new Error('A oferta veio sem todas as faixas.');
    this.useSlots(found as Slots);
  }

  private useSlots(slots: Slots) {
    this.slots = slots;
    this.options.onTracks(Object.fromEntries(TRACK_SLOTS.map((s) => [s, slots[s].receiver.track])) as Record<TrackSlot, MediaStreamTrack>);
    for (const slot of TRACK_SLOTS) this.replace(slot);
  }

  setTrack(slot: TrackSlot, track: MediaStreamTrack | null) {
    if (this.tracks[slot] === track) return;
    this.tracks[slot] = track;
    this.replace(slot);
  }

  private replace(slot: TrackSlot) {
    const sender = this.slots?.[slot].sender;
    if (!sender || this.closed) return;
    sender.replaceTrack(this.tracks[slot]).then(() => this.tune(slot), (error: unknown) => {
      if (!this.closed) console.error(`Não consegui trocar a faixa ${slot}`, error);
    });
  }

  setPlan(plan: SendPlan) {
    this.plan = plan;
    for (const slot of TRACK_SLOTS) this.tune(slot);
  }

  private retune() {
    this.applied.clear();
    for (const slot of TRACK_SLOTS) this.tune(slot);
  }

  private tune(slot: TrackSlot) {
    const before = this.tuning.get(slot) ?? Promise.resolve();
    this.tuning.set(slot, before.then(() => this.applyPlan(slot)));
  }

  private async applyPlan(slot: TrackSlot) {
    const sender = this.slots?.[slot].sender;
    const track = this.tracks[slot];
    if (!sender || !track || !this.plan || this.closed) return;
    const wanted: RTCRtpEncodingParameters & { networkPriority?: RTCPriorityType } = { maxBitrate: this.plan[slot].maxBitrate };
    if (slot === 'cam' || slot === 'screen') wanted.maxFramerate = this.plan[slot].maxFramerate;
    if (slot === 'cam') wanted.scaleResolutionDownBy = Math.max(1, (track.getSettings().height ?? 720) / this.plan.cam.height);
    if (slot === 'mic') Object.assign(wanted, { priority: 'high', networkPriority: 'high' });
    if (slot === 'cam') wanted.priority = 'low';
    const key = JSON.stringify([track.id, wanted]);
    if (this.applied.get(slot) === key) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings?.length) return; // Ainda sem negociar: aplica de novo quando conectar.
      Object.assign(params.encodings[0]!, wanted);
      if (slot === 'screen') {
        (params as { degradationPreference?: string }).degradationPreference = track.contentHint === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
      }
      await sender.setParameters(params);
      this.applied.set(slot, key);
    } catch (error) {
      // Sem o ajuste a chamada continua, só que com a banda padrão do navegador.
      if (!this.closed) console.warn(`Ajuste de banda recusado em ${slot}`, error);
    }
  }

  setIce(ice: IceServer[]) {
    this.pc.setConfiguration(this.config(ice));
  }

  /** Como está o caminho até a outra pessoa. null = ainda não dá para saber. */
  async measure(): Promise<{ ms: number; relay: boolean; lost: number; got: number } | null> {
    const stats = await this.pc.getStats().catch(() => null);
    if (!stats) return null;
    let pair: RTCIceCandidatePairStats | undefined;
    let [lost, got] = [0, 0];
    const kinds = new Map<string, string>();
    stats.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId) as RTCIceCandidatePairStats;
      if (s.type === 'local-candidate' || s.type === 'remote-candidate') kinds.set(s.id, s.candidateType);
      if (s.type === 'inbound-rtp' && s.kind === 'audio') (lost += Math.max(0, s.packetsLost ?? 0), got += s.packetsReceived ?? 0);
    });
    // O Firefox não diz qual é o par pelo transporte, só marca o par escolhido.
    if (!pair) stats.forEach((s) => s.type === 'candidate-pair' && (s.selected || (s.nominated && s.state === 'succeeded')) && (pair = s));
    if (!pair) return null;
    const relay = kinds.get(pair.localCandidateId) === 'relay' || kinds.get(pair.remoteCandidateId) === 'relay';
    return { ms: Math.round((pair.currentRoundTripTime ?? 0) * 1000), relay, lost, got };
  }

  restartIce() {
    this.pc.restartIce();
  }

  /** Pede para a outra ponta refazer a conexão com esta (só quem não inicia precisa pedir). */
  hello() {
    this.send({ hello: true });
  }

  get connected() {
    return this.pc.connectionState === 'connected';
  }

  close() {
    this.closed = true;
    this.pc.onnegotiationneeded = this.pc.onicecandidate = this.pc.onconnectionstatechange = this.pc.oniceconnectionstatechange = null;
    this.pc.close();
  }
}

/** O Chrome manda o som da tela em mono, a não ser que quem recebe peça estéreo na descrição. */
export function stereo(sdp: string, slots: Record<string, TrackSlot>): string {
  const sections = sdp.split(/(?=^m=)/m);
  return sections.map((section) => {
    const mid = /^a=mid:(\S+)/m.exec(section)?.[1];
    const opus = /^a=rtpmap:(\d+) opus\/48000/im.exec(section)?.[1];
    if (mid === undefined || slots[mid] !== 'screenAudio' || !opus || section.includes('stereo=1')) return section;
    return section.replace(new RegExp(`^(a=fmtp:${opus} [^\\r\\n]*)`, 'm'), '$1;stereo=1;sprop-stereo=1');
  }).join('');
}
