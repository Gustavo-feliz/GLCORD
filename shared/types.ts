export interface PublicUser {
  id: string;
  name: string;
  avatar: string | null;
  color: string;
  statusText: string;
}

/** O que a pessoa escolhe. "invisible" aparece como offline para os outros. */
export type Status = 'online' | 'away' | 'dnd' | 'invisible';
export type Presence = 'offline' | 'online' | 'away' | 'dnd';

export interface Friend extends PublicUser {
  presence: Presence;
  inCall: boolean;
}

export interface Me extends PublicUser {
  status: Status;
  bio: string;
  banner: string | null;
  privacyRequests: 'all' | 'none';
  privacyDm: 'friends' | 'servers';
}

export interface Profile extends PublicUser {
  bio: string;
  banner: string | null;
  presence: Presence;
  createdAt: number;
  relation: 'me' | 'none' | 'friends' | 'incoming' | 'outgoing';
  blocked: boolean;
  servers: { id: string; name: string; color: string; icon: string | null }[];
}

export type RoomKind = 'call' | 'dm' | 'text' | 'voice';
export type NotifyLevel = 'all' | 'mentions' | 'none';

export interface Channel {
  id: string;
  kind: 'text' | 'voice';
  name: string;
  topic: string;
  section: string;
  /** Segundos entre uma mensagem e outra da mesma pessoa. 0 = sem limite. */
  slowmode: number;
  /** Quantas pessoas cabem no canal de voz. 0 = o máximo do site. */
  userLimit: number;
  /** Privado: só entra quem tem um dos cargos escolhidos. */
  locked: boolean;
  roleIds: string[];
}

export interface CustomEmoji {
  id: string;
  name: string;
  url: string;
}

export interface AuditEntry {
  id: number;
  user: PublicUser | null;
  text: string;
  createdAt: number;
}

export interface Role {
  id: string;
  name: string;
  color: string;
  perms: number;
}

export interface VoicePerson {
  user: PublicUser;
  mic: boolean;
  deaf: boolean;
  cam: boolean;
  screen: boolean;
}

export interface ServerInfo {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string | null;
  banner: string | null;
  code: string;
  ownerId: string;
  /** Soma das permissões que EU tenho aqui. */
  perms: number;
  notify: NotifyLevel;
  /** Canal que avisa quando alguém entra. */
  welcome: string | null;
  emojis: CustomEmoji[];
  channels: Channel[];
  roles: Role[];
  voice: Record<string, VoicePerson[]>;
}

export interface ServerMember {
  user: PublicUser;
  presence: Presence;
  inCall: boolean;
  roleIds: string[];
  nickname: string;
  /** De castigo até quando. 0 = livre. */
  timeoutUntil: number;
  joinedAt: number;
}

export interface ServerInvite {
  id: string;
  server: { id: string; name: string; color: string; icon: string | null; members: number };
  from: PublicUser;
}

export interface DirectRoom {
  id: string;
  user: Friend;
  lastAt: number;
}

export interface Unread {
  count: number;
  mentions: number;
}

export interface Activity {
  room: { id: string; kind: RoomKind; serverId: string | null; title: string; path: string };
  message: { id: number; author: PublicUser; excerpt: string };
  mention: boolean;
}

export interface SessionInfo {
  id: string;
  label: string;
  lastSeen: number;
  current: boolean;
}

export interface FriendsState {
  friends: Friend[];
  incoming: PublicUser[];
  outgoing: PublicUser[];
  blocked: PublicUser[];
}

export interface CallSummary {
  id: string;
  code: string;
  nickname: string | null;
  isOwner: boolean;
  lastUsedAt: number;
  online: number;
}

export interface CallDetails {
  id: string;
  kind: RoomKind;
  /** Nome do canal ou da outra pessoa. Vazio nas chamadas por código. */
  name: string;
  serverId: string | null;
  code: string;
  nickname: string | null;
  isOwner: boolean;
  members: PublicUser[];
}

export interface Invite {
  id: string;
  callId: string;
  kind: RoomKind;
  code: string;
  label: string | null;
  from: PublicUser;
  createdAt: number;
}

export type ScreenMode = 'text' | 'motion';

export interface PeerState {
  mic: boolean;
  deaf: boolean;
  cam: boolean;
  screen: ScreenMode | null;
  speaking: boolean;
  /** Quem esta pessoa está assistindo compartilhar a tela. */
  watching: string | null;
}

export interface PeerInfo extends PeerState {
  peerId: string;
  user: PublicUser;
  reconnecting: boolean;
}

export type FileKind = 'image' | 'video' | 'audio' | 'file';

export interface ChatFile {
  id: string;
  name: string;
  size: number;
  kind: FileKind;
}

export interface ChatMessage {
  id: number;
  callId: string;
  clientId: string | null;
  author: PublicUser;
  text: string;
  file: ChatFile | null;
  replyTo: { id: number; author: string; excerpt: string } | null;
  reactions: { emoji: string; users: string[] }[];
  createdAt: number;
  editedAt: number | null;
  pinned: boolean;
  /** "join" = aviso de que a pessoa entrou no servidor. */
  system: '' | 'join';
  deleted: boolean;
}

export interface UploadStatus {
  id: string;
  received: number;
  size: number;
  done: boolean;
}

export interface SiteConfig {
  signupCodeRequired: boolean;
  maxUploadMb: number;
  /** Dá para procurar música pelo nome? */
  musicSearch: boolean;
}

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/** Nome de cada faixa. A ordem é a ordem dos transceivers na conexão. */
export const TRACK_SLOTS = ['mic', 'cam', 'screen', 'screenAudio'] as const;
export type TrackSlot = (typeof TRACK_SLOTS)[number];

export interface Signal {
  /** Identifica a conexão de quem envia. Muda quando ela é refeita. */
  sid: string;
  /** Última conexão conhecida de quem recebe. */
  rsid: string | null;
  hello?: true;
  description?: { type: 'offer' | 'answer' | 'pranswer' | 'rollback'; sdp?: string };
  slots?: Record<string, TrackSlot>;
  candidate?: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null } | null;
}

export interface MusicFound {
  videoId: string | null;
  title: string;
  author: string;
  thumb: string | null;
}
export interface Track extends MusicFound {
  id: string;
  kind: 'youtube' | 'file';
  by: PublicUser;
}
/** O que o bot de música está tocando em uma chamada. A primeira da fila é a atual. */
export interface MusicState {
  callId: string;
  queue: Track[];
  playing: boolean;
  /** Segundo da faixa no momento em que o servidor mandou isto. */
  position: number;
  loop: 'off' | 'one' | 'all';
}
export type MusicAction =
  | { do: 'play' | 'pause' | 'next' | 'stop' | 'shuffle' }
  | { do: 'seek'; to: number }
  | { do: 'loop'; mode: MusicState['loop'] }
  | { do: 'remove' | 'jump' | 'ended' | 'failed'; id: string }
  | { do: 'stuck'; id: string; why: string };

export interface SyncState {
  /** Arquivo principal da interface que o servidor entrega agora. */
  version: string;
  me: Me;
  settings: Record<string, unknown>;
  servers: ServerInfo[];
  serverInvites: ServerInvite[];
  dms: DirectRoom[];
  unread: Record<string, Unread>;
  friends: FriendsState;
  invites: Invite[];
  recents: CallSummary[];
}

export type Ack<T> = (reply: ({ ok: true } & T) | { ok: false; error: string }) => void;
export type LeaveReason = 'removed' | 'deleted' | 'replaced';

export interface ServerEvents {
  sync: (state: SyncState) => void;
  friends: (state: FriendsState) => void;
  invites: (invites: Invite[]) => void;
  recents: (calls: CallSummary[]) => void;
  me: (me: Me) => void;
  servers: (servers: ServerInfo[]) => void;
  serverInvites: (invites: ServerInvite[]) => void;
  'server:voice': (data: { serverId: string; voice: ServerInfo['voice'] }) => void;
  'server:members': (data: { serverId: string; members: ServerMember[] }) => void;
  dms: (rooms: DirectRoom[]) => void;
  activity: (activity: Activity) => void;
  read: (data: { callId: string; unread: Unread | null }) => void;
  typing: (data: { callId: string; user: PublicUser }) => void;
  'invite:declined': (by: PublicUser) => void;
  'call:roster': (data: { callId: string; peers: PeerInfo[] }) => void;
  'call:speaking': (data: { callId: string; peerId: string; speaking: boolean }) => void;
  'call:out': (data: { callId: string; reason: LeaveReason }) => void;
  /** Quem cuida do servidor levou esta pessoa para outro canal de voz. */
  'call:move': (data: { callId: string }) => void;
  'call:fun': (data: { callId: string; peerId: string; kind: 'sound' | 'emoji'; value: string }) => void;
  music: (data: { callId: string; state: MusicState | null }) => void;
  'call:code': (data: { callId: string; code: string }) => void;
  'chat:new': (message: ChatMessage) => void;
  'chat:update': (message: ChatMessage) => void;
  signal: (data: { from: string; signal: Signal }) => void;
}

export interface ClientEvents {
  'call:subscribe': (data: { callId: string }, ack: Ack<{ peers: PeerInfo[] }>) => void;
  'call:unsubscribe': (data: { callId: string }) => void;
  'call:join': (
    data: { callId: string; peerId: string; state: PeerState },
    ack: Ack<{ peers: PeerInfo[]; ice: IceServer[]; music: MusicState | null }>,
  ) => void;
  'call:leave': () => void;
  'server:open': (data: { serverId: string }, ack: Ack<{ members: ServerMember[] }>) => void;
  read: (data: { callId: string; id: number }) => void;
  typing: (data: { callId: string }) => void;
  'call:fun': (data: { kind: 'sound' | 'emoji'; value: string }) => void;
  music: (action: MusicAction) => void;
  'call:state': (state: Partial<PeerState>) => void;
  signal: (data: { to: string; signal: Signal }) => void;
}
