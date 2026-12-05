import crypto from "crypto";
import { Persister, loadSafely } from "./persist";

/** A file shared in a chat or post (the bytes live in the FileStore). */
export interface Attachment {
  kind: "image" | "audio" | "video" | "file";
  url: string;
  name: string;
  size: number;
  type: string;
}

export interface DmMessage {
  id: string;
  conversationId: string;
  /** The sender's user id. */
  from: string;
  text: string;
  attachment?: Attachment;
  timestamp: number;
}

export interface DirectChat {
  id: string;
  members: [string, string];
  messages: DmMessage[];
  createdAt: number;
  lastMessageAt: number;
  /** userId -> when they last read this chat */
  readAt: Record<string, number>;
}

export interface Post {
  id: string;
  userId: string;
  /** Optional headline, for article-style posts. */
  title?: string;
  /** Slug of the topic this post is filed under. */
  topic?: string;
  text: string;
  attachment?: Attachment;
  createdAt: number;
}

export interface Topic {
  slug: string;
  name: string;
  createdBy: string;
  createdAt: number;
}

interface SocialShape {
  chats: Record<string, DirectChat>;
  /** userId -> ids of the people they follow */
  following: Record<string, string[]>;
  posts: Post[];
  topics: Record<string, Topic>;
  /** userId -> slugs of the topics they follow */
  topicFollows: Record<string, string[]>;
}

/** Topics everyone starts with. People can add more. */
const STARTER_TOPICS = ["News", "Events", "Sport", "Music", "Tech", "Business", "Lifestyle", "Local"];

export const topicSlug = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

const MAX_MESSAGES_PER_CHAT = 500;
const MAX_POSTS = 3000;

export const chatIdFor = (a: string, b: string) => [a, b].sort().join("~");

/**
 * One-to-one chats between users, who follows whom, and status posts.
 * Kept in memory and saved shortly after each change (MongoDB or a JSON file).
 */
export class SocialStore {
  private data: SocialShape = { chats: {}, following: {}, posts: [], topics: {}, topicFollows: {} };
  private followers = new Map<string, Set<string>>();
  private timer: NodeJS.Timeout | null = null;
  private canSave = true;

  constructor(private persister: Persister<SocialShape>) {}

  async init() {
    const { data: raw, canSave } = await loadSafely(this.persister, "chats and posts");
    this.canSave = canSave;
    if (raw)
      this.data = {
        chats: raw.chats || {},
        following: raw.following || {},
        posts: raw.posts || [],
        topics: raw.topics || {},
        topicFollows: raw.topicFollows || {},
      };
    for (const name of STARTER_TOPICS) {
      const slug = topicSlug(name);
      if (!this.data.topics[slug]) this.data.topics[slug] = { slug, name, createdBy: "", createdAt: 0 };
    }
    for (const [who, list] of Object.entries(this.data.following)) {
      for (const target of list) this.followersOf(target).add(who);
    }
    return this;
  }

  private save() {
    if (!this.canSave || this.timer) return;
    this.timer = setTimeout(async () => {
      this.timer = null;
      try {
        await this.persister.save(this.data);
      } catch (err) {
        console.error("[social] Failed to save:", err);
      }
    }, 400);
  }

  // ---- Follows --------------------------------------------------------

  private followersOf(userId: string) {
    let set = this.followers.get(userId);
    if (!set) this.followers.set(userId, (set = new Set()));
    return set;
  }

  setFollow(who: string, target: string, follow: boolean) {
    const list = new Set(this.data.following[who] || []);
    if (follow) list.add(target);
    else list.delete(target);
    this.data.following[who] = [...list];
    if (follow) this.followersOf(target).add(who);
    else this.followersOf(target).delete(who);
    this.save();
  }

  isFollowing(who: string, target: string) {
    return (this.data.following[who] || []).includes(target);
  }

  followingOf(userId: string) {
    return this.data.following[userId] || [];
  }

  followerIds(userId: string) {
    return [...this.followersOf(userId)];
  }

  counts(userId: string) {
    return { followers: this.followersOf(userId).size, following: this.followingOf(userId).length };
  }

  // ---- Direct chats ---------------------------------------------------

  getChat(a: string, b: string) {
    return this.data.chats[chatIdFor(a, b)];
  }

  ensureChat(a: string, b: string) {
    const id = chatIdFor(a, b);
    let chat = this.data.chats[id];
    if (!chat) {
      const now = Date.now();
      chat = { id, members: [a, b], messages: [], createdAt: now, lastMessageAt: now, readAt: {} };
      this.data.chats[id] = chat;
      this.save();
    }
    return chat;
  }

  addMessage(from: string, to: string, body: { text: string; attachment?: Attachment }) {
    const chat = this.ensureChat(from, to);
    const msg: DmMessage = {
      id: crypto.randomUUID(),
      conversationId: chat.id,
      from,
      text: body.text,
      attachment: body.attachment,
      timestamp: Date.now(),
    };
    chat.messages.push(msg);
    if (chat.messages.length > MAX_MESSAGES_PER_CHAT) chat.messages.splice(0, chat.messages.length - MAX_MESSAGES_PER_CHAT);
    chat.lastMessageAt = msg.timestamp;
    chat.readAt[from] = msg.timestamp;
    this.save();
    return { chat, msg };
  }

  markRead(userId: string, otherId: string) {
    const chat = this.getChat(userId, otherId);
    if (!chat) return null;
    chat.readAt[userId] = Date.now();
    this.save();
    return chat;
  }

  chatsFor(userId: string) {
    return Object.values(this.data.chats)
      .filter((c) => c.members.includes(userId) && c.messages.length > 0)
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }

  // ---- Posts ----------------------------------------------------------

  // ---- Topics -----------------------------------------------------------

  getTopic(slug: string) {
    return this.data.topics[slug];
  }

  createTopic(name: string, userId: string) {
    const slug = topicSlug(name);
    if (!slug) return null;
    if (!this.data.topics[slug]) {
      this.data.topics[slug] = { slug, name, createdBy: userId, createdAt: Date.now() };
      this.save();
    }
    this.setTopicFollow(userId, slug, true);
    return this.data.topics[slug];
  }

  setTopicFollow(userId: string, slug: string, follow: boolean) {
    const set = new Set(this.data.topicFollows[userId] || []);
    if (follow) set.add(slug);
    else set.delete(slug);
    this.data.topicFollows[userId] = [...set];
    this.save();
  }

  topicsFollowedBy(userId: string) {
    return this.data.topicFollows[userId] || [];
  }

  /** All topics with counts, as one person sees them: followed first, then busiest. */
  topicsFor(userId: string) {
    const mine = new Set(this.topicsFollowedBy(userId));
    const posts = new Map<string, number>();
    for (const p of this.data.posts) if (p.topic) posts.set(p.topic, (posts.get(p.topic) || 0) + 1);
    const followers = new Map<string, number>();
    for (const list of Object.values(this.data.topicFollows)) for (const s of list) followers.set(s, (followers.get(s) || 0) + 1);
    return Object.values(this.data.topics)
      .map((t) => ({ slug: t.slug, name: t.name, posts: posts.get(t.slug) || 0, followers: followers.get(t.slug) || 0, isFollowing: mine.has(t.slug) }))
      .sort((a, b) => Number(b.isFollowing) - Number(a.isFollowing) || b.posts - a.posts || a.name.localeCompare(b.name));
  }

  // ---- Posts ------------------------------------------------------------

  addPost(userId: string, body: { title?: string; text: string; topic?: string; attachment?: Attachment }) {
    const post: Post = {
      id: crypto.randomUUID(),
      userId,
      title: body.title || undefined,
      topic: body.topic || undefined,
      text: body.text,
      attachment: body.attachment,
      createdAt: Date.now(),
    };
    this.data.posts.push(post);
    if (this.data.posts.length > MAX_POSTS) this.data.posts.splice(0, this.data.posts.length - MAX_POSTS);
    this.save();
    return post;
  }

  deletePost(userId: string, postId: string) {
    const before = this.data.posts.length;
    this.data.posts = this.data.posts.filter((p) => !(p.id === postId && p.userId === userId));
    if (this.data.posts.length !== before) this.save();
    return this.data.posts.length !== before;
  }

  getPost(id: string) {
    return this.data.posts.find((p) => p.id === id);
  }

  /**
   * Newest first.
   *  - following: my posts, posts by people I follow, and posts in topics I follow
   *  - all: everyone's posts
   *  - topic: posts filed under one topic
   */
  feedFor(userId: string, mode: "following" | "all" | "topic" = "following", topic?: string, limit = 100) {
    const people = new Set([userId, ...this.followingOf(userId)]);
    const topics = new Set(this.topicsFollowedBy(userId));
    const keep = (p: Post) =>
      mode === "all" ? true : mode === "topic" ? p.topic === topic : people.has(p.userId) || (!!p.topic && topics.has(p.topic));
    const out: Post[] = [];
    for (let i = this.data.posts.length - 1; i >= 0 && out.length < limit; i--) {
      if (keep(this.data.posts[i])) out.push(this.data.posts[i]);
    }
    return out;
  }

  postsBy(userId: string, limit = 50) {
    const out: Post[] = [];
    for (let i = this.data.posts.length - 1; i >= 0 && out.length < limit; i--) {
      if (this.data.posts[i].userId === userId) out.push(this.data.posts[i]);
    }
    return out;
  }
}
