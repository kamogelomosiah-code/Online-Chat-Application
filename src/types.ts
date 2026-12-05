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
  /** Name of the app shown on the sign-up screen (APP_NAME on the host). */
  appName?: string;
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
  visitorPhone?: string;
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

/** A signed-up user, as the server shares it with that user. */
export interface UserProfile {
  id: string;
  name: string;
  email?: string;
  phone?: string;
}
