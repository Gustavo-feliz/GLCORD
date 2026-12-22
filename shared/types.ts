export interface PublicUser {
  id: string;
  name: string;
  avatar: string | null;
}

export type Presence = 'offline' | 'online' | 'in-call';

export interface Friend extends PublicUser {
  presence: Presence;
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
  code: string;
  nickname: string | null;
  isOwner: boolean;
  members: PublicUser[];
}

export interface Invite {
  id: string;
  callId: string;
  code: string;
  label: string | null;
  from: PublicUser;
  createdAt: number;
}

export type ScreenMode = 'text' | 'motion';

export interface PeerState {
  mic: boolean;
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

export type FileKind = 'image' | 'video' | 'file';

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

export interface SyncState {
  me: PublicUser;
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
  'invite:declined': (by: PublicUser) => void;
  'call:roster': (data: { callId: string; peers: PeerInfo[] }) => void;
  'call:speaking': (data: { callId: string; peerId: string; speaking: boolean }) => void;
  'call:out': (data: { callId: string; reason: LeaveReason }) => void;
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
    ack: Ack<{ peers: PeerInfo[]; ice: IceServer[] }>,
  ) => void;
  'call:leave': () => void;
  'call:state': (state: Partial<PeerState>) => void;
  signal: (data: { to: string; signal: Signal }) => void;
}
