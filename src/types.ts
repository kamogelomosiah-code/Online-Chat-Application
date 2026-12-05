export type Sender = 'visitor' | 'owner';

export interface Message {
  id: string;
  conversationId: string;
  from: Sender;
  text: string;
  image?: string;
  audio?: string;
  timestamp: number;
}

export interface Settings {
  ownerName: string;
  welcomeMessage: string;
  ownerOnline: boolean;
  ownerLastSeenAt: number;
  /** True until the owner has created a password on /admin. */
  needsSetup?: boolean;
  /** True when the password comes from OWNER_PASSWORD on the host. */
  passwordFromHost?: boolean;
}

export interface ConversationSummary {
  id: string;
  visitorName: string;
  visitorEmail?: string;
  createdAt: number;
  lastMessageAt: number;
  unreadForOwner: number;
  visitorLastReadAt: number;
  lastSeenAt: number;
  online: boolean;
  lastMessage: { from: Sender; text: string; timestamp: number } | null;
}

export interface Ack {
  ok: boolean;
  error?: string;
}
