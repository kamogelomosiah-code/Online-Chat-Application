export type Sender = 'visitor' | 'owner';

/** A file shared in a chat or a status post. */
export interface Attachment {
  kind: 'image' | 'audio' | 'video' | 'file';
  url: string;
  name: string;
  size: number;
  type: string;
}

export interface Message {
  id: string;
  conversationId: string;
  /** 'visitor' | 'owner' in the support chat, the sender's user id in direct chats. */
  from: Sender | string;
  attachment?: Attachment;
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
  photo?: string;
  hasPassword?: boolean;
  email?: string;
  phone?: string;
}

/** Another person on the platform, as I see them. */
export interface PublicProfile {
  id: string;
  name: string;
  about: string;
  /** File id of the profile photo. */
  photo?: string;
  location?: string;
  online: boolean;
  lastSeenAt: number;
  followers: number;
  following: number;
  isFollowing: boolean;
  followsYou: boolean;
  isMe: boolean;
}

export interface Me extends PublicProfile {
  email?: string;
  phone?: string;
}

export interface DirectChatSummary {
  id: string;
  user: PublicProfile;
  lastMessageAt: number;
  otherReadAt: number;
  unread: number;
  lastMessage: { from: string; text: string; timestamp: number } | null;
}

export interface Post {
  id: string;
  userId: string;
  authorName: string;
  authorPhoto?: string;
  title?: string;
  topic?: string;
  topicName?: string;
  text: string;
  attachment?: Attachment;
  createdAt: number;
}

export interface Topic {
  slug: string;
  name: string;
  posts: number;
  followers: number;
  isFollowing: boolean;
}

export type FeedMode = { mode: 'following' } | { mode: 'all' } | { mode: 'topic'; topic: string };
