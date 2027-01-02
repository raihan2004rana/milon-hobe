'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  ALLOWED_CHAT_REACTIONS,
  CHAT_LIMITS,
  CHAT_PRIVACY_NOTICE,
  CHAT_WS_EVENTS,
  SAFETY_REPORT_CATEGORIES,
  type AuthSummaryResponse,
  type ChatReactionEmoji,
  type ConversationSummaryDto,
  type MessageDto,
  type NotificationListResponse,
  type PaginatedMessagesResponse,
  type SafetyReportCategory,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { getPeerInitials } from '@/components/discover/matching-utils';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { getPublicEnv } from '@/lib/env';
import {
  describeChatError,
  formatChatDateSeparator,
  formatChatTime,
  formatDeliveryLabel,
  formatPresenceLabel,
  generateClientMessageId,
  getSocketBaseUrl,
  isMessageWithinEditWindow,
  reconcileMessageList,
  type UiMessage,
} from './chat-utils';

interface ChatWorkspaceProps {
  initialConnectionId?: string | null;
}

export function ChatWorkspace({ initialConnectionId }: ChatWorkspaceProps) {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authState, setAuthState] = useState<'loading' | 'unauth' | 'ready'>('loading');
  const [signingOut, setSigningOut] = useState(false);

  const [conversations, setConversations] = useState<ConversationSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<
    'disconnected' | 'connecting' | 'connected' | 'reconnecting'
  >('disconnected');

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [reactMenuId, setReactMenuId] = useState<string | null>(null);

  const [reportTarget, setReportTarget] = useState<{ messageId?: string } | null>(null);
  const [reportCategory, setReportCategory] = useState<SafetyReportCategory>('HARASSMENT');
  const [reportDesc, setReportDesc] = useState('');

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationListResponse>({
    items: [],
    unreadCount: 0,
  });

  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  const socketRef = useRef<Socket | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingEmitRef = useRef<number>(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  selectedIdRef.current = selectedId;

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.peer.displayName.toLowerCase().includes(q) || c.peer.handle.toLowerCase().includes(q),
    );
  }, [conversations, searchQuery]);

  const loadConversations = useCallback(async (archived: boolean) => {
    const data = await apiRequest<ConversationSummaryDto[]>(
      `/conversations?includeArchived=${archived ? 'true' : 'false'}`,
    );
    setConversations(data);
    return data;
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await apiRequest<NotificationListResponse>('/notifications');
      setNotifications(data);
    } catch {
      // Non-blocking notification refresh.
    }
  }, []);

  const loadMessages = useCallback(async (convId: string, cursor?: string) => {
    setLoadingMessages(true);
    try {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const page = await apiRequest<PaginatedMessagesResponse>(
        `/conversations/${encodeURIComponent(convId)}/messages${query}`,
      );
      if (cursor) {
        setMessages((prev) => [...page.items, ...prev]);
      } else {
        setMessages(page.items);
        const latest = page.items[page.items.length - 1];
        if (latest) {
          void apiRequest(`/conversations/${encodeURIComponent(convId)}/read`, {
            method: 'POST',
            body: JSON.stringify({ lastReadMessageId: latest.id }),
          }).catch(() => undefined);
          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)),
          );
        }
      }
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      setFeedback({ kind: 'error', message: describeChatError(err) });
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  const cleanupSocket = useCallback(() => {
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (socketRef.current) {
      socketRef.current.removeAllListeners();
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    setConnectionStatus('disconnected');
  }, []);

  const connectSocket = useCallback(() => {
    if (socketRef.current) return;
    setConnectionStatus('connecting');
    const { NEXT_PUBLIC_API_URL } = getPublicEnv();
    const socket = io(getSocketBaseUrl(NEXT_PUBLIC_API_URL), {
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 8,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnectionStatus('connected');
      const activeId = selectedIdRef.current;
      if (activeId) {
        socket.emit(CHAT_WS_EVENTS.join, { conversationId: activeId });
        void loadMessages(activeId);
      }
      void loadConversations(showArchived);
    });

    socket.on('disconnect', () => {
      setConnectionStatus('reconnecting');
    });

    socket.on(CHAT_WS_EVENTS.message, (msg: MessageDto) => {
      if (msg.conversationId === selectedIdRef.current) {
        setMessages((prev) => reconcileMessageList(prev, msg));
        if (msg.senderRole === 'PEER') {
          setPeerTyping(false);
          socket.emit(CHAT_WS_EVENTS.ackDelivered, {
            conversationId: msg.conversationId,
            messageId: msg.id,
          });
          void apiRequest(`/conversations/${encodeURIComponent(msg.conversationId)}/read`, {
            method: 'POST',
            body: JSON.stringify({ lastReadMessageId: msg.id }),
          }).catch(() => undefined);
        }
      }
      void loadConversations(showArchived);
      void loadNotifications();
    });

    socket.on(
      CHAT_WS_EVENTS.messageUpdated,
      (payload: {
        conversationId: string;
        messageId: string;
        content?: string;
        editedAt?: string;
        reactionRefresh?: boolean;
      }) => {
        if (payload.conversationId !== selectedIdRef.current) return;
        if (payload.reactionRefresh) {
          void loadMessages(payload.conversationId);
          return;
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId
              ? {
                  ...m,
                  content: payload.content ?? m.content,
                  editedAt: payload.editedAt ?? m.editedAt,
                }
              : m,
          ),
        );
      },
    );

    socket.on(
      CHAT_WS_EVENTS.messageDeleted,
      (payload: { conversationId: string; messageId: string; deletedAt: string }) => {
        if (payload.conversationId !== selectedIdRef.current) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId
              ? {
                  ...m,
                  isDeleted: true,
                  content: null,
                  reactions: [],
                  deletedAt: payload.deletedAt,
                }
              : m,
          ),
        );
      },
    );

    socket.on(CHAT_WS_EVENTS.typing, (payload: { conversationId: string; isTyping: boolean }) => {
      if (payload.conversationId !== selectedIdRef.current) return;
      setPeerTyping(payload.isTyping);
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (payload.isTyping) {
        typingTimerRef.current = setTimeout(() => setPeerTyping(false), 6000);
      }
    });

    socket.on(
      CHAT_WS_EVENTS.read,
      (payload: { conversationId: string; lastReadMessageId: string }) => {
        if (payload.conversationId !== selectedIdRef.current) return;
        setMessages((prev) => {
          const targetIndex = prev.findIndex((m) => m.id === payload.lastReadMessageId);
          if (targetIndex < 0) return prev;
          return prev.map((m, idx) =>
            m.senderRole === 'SELF' && idx <= targetIndex ? { ...m, deliveryState: 'READ' } : m,
          );
        });
      },
    );

    socket.on(
      CHAT_WS_EVENTS.delivered,
      (payload: { conversationId: string; messageId: string }) => {
        if (payload.conversationId !== selectedIdRef.current) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId && m.deliveryState === 'SENT'
              ? { ...m, deliveryState: 'DELIVERED' }
              : m,
          ),
        );
      },
    );

    socket.on(CHAT_WS_EVENTS.unavailable, (payload: { conversationId?: string }) => {
      if (payload.conversationId && payload.conversationId === selectedIdRef.current) {
        setPeerTyping(false);
        void loadConversations(showArchived);
      }
    });

    socket.on(CHAT_WS_EVENTS.presence, () => {
      void loadConversations(showArchived);
    });
  }, [loadConversations, loadMessages, loadNotifications, showArchived]);

  useEffect(() => {
    async function bootstrap() {
      try {
        const me = await apiRequest<AuthSummaryResponse>('/auth/me');
        setUser(me);
        let list = await loadConversations(false);
        await loadNotifications();
        if (initialConnectionId) {
          try {
            const conv = await apiRequest<ConversationSummaryDto>('/conversations', {
              method: 'POST',
              body: JSON.stringify({ exclusiveConnectionId: initialConnectionId }),
            });
            list = await loadConversations(false);
            setSelectedId(conv.id);
          } catch (err) {
            setFeedback({ kind: 'error', message: describeChatError(err) });
          }
        } else if (list.length > 0 && typeof window !== 'undefined' && window.innerWidth >= 768) {
          setSelectedId(list[0]!.id);
        }
        setAuthState('ready');
        connectSocket();
      } catch (err) {
        if (err instanceof ApiClientError && err.statusCode === 401) {
          setAuthState('unauth');
        } else {
          setFeedback({ kind: 'error', message: describeChatError(err) });
          setAuthState('ready');
        }
      }
    }
    void bootstrap();
    return () => {
      cleanupSocket();
    };
  }, [cleanupSocket, connectSocket, initialConnectionId, loadConversations, loadNotifications]);

  useEffect(() => {
    if (!selectedId) return;
    setPeerTyping(false);
    setEditingMessageId(null);
    setConfirmDeleteId(null);
    setReactMenuId(null);
    void loadMessages(selectedId);
    const socket = socketRef.current;
    if (socket?.connected) {
      socket.emit(CHAT_WS_EVENTS.join, { conversationId: selectedId });
    }
    return () => {
      if (socket?.connected) {
        socket.emit(CHAT_WS_EVENTS.leave, { conversationId: selectedId });
      }
    };
  }, [selectedId, loadMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, peerTyping]);

  // Periodic presence heartbeat while authenticated & connected.
  useEffect(() => {
    if (authState !== 'ready') return;
    const timer = setInterval(() => {
      if (socketRef.current?.connected) {
        socketRef.current.emit(CHAT_WS_EVENTS.presenceHeartbeat, {});
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [authState]);

  async function sendText(content: string, existingClientMessageId?: string) {
    if (!selectedId || !selectedConversation?.canSend) return;
    const trimmed = content.trim();
    if (!trimmed) return;
    if (trimmed.length > CHAT_LIMITS.maxMessageLength) {
      setFeedback({
        kind: 'error',
        message: `Message cannot exceed ${CHAT_LIMITS.maxMessageLength} characters.`,
      });
      return;
    }

    const clientMessageId = existingClientMessageId ?? generateClientMessageId();
    const optimistic: UiMessage = {
      id: clientMessageId,
      conversationId: selectedId,
      clientMessageId,
      senderRole: 'SELF',
      messageType: 'TEXT',
      content: trimmed,
      isDeleted: false,
      deliveryState: 'SENT',
      reactions: [],
      createdAt: new Date().toISOString(),
      editedAt: null,
      deletedAt: null,
      localStatus: 'sending',
    };

    if (!existingClientMessageId) {
      setMessages((prev) => [...prev, optimistic]);
      setDraft('');
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === clientMessageId
            ? { ...m, localStatus: 'sending', localError: undefined }
            : m,
        ),
      );
    }

    setSending(true);
    setFeedback(null);
    try {
      const saved = await apiRequest<MessageDto>(
        `/conversations/${encodeURIComponent(selectedId)}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({ clientMessageId, content: trimmed }),
        },
      );
      setMessages((prev) => reconcileMessageList(prev, saved));
      void loadConversations(showArchived);
    } catch (err) {
      const msg = describeChatError(err);
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === clientMessageId
            ? { ...m, localStatus: 'failed', localError: msg }
            : m,
        ),
      );
      setFeedback({ kind: 'error', message: msg });
    } finally {
      setSending(false);
    }
  }

  function handleComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sending && draft.trim().length > 0) {
        void sendText(draft);
      }
    }
  }

  function handleDraftChange(value: string) {
    setDraft(value);
    if (!selectedId || !selectedConversation?.canSend) return;
    const now = Date.now();
    if (
      socketRef.current?.connected &&
      value.trim().length > 0 &&
      now - typingEmitRef.current > 2000
    ) {
      typingEmitRef.current = now;
      socketRef.current.emit(CHAT_WS_EVENTS.typingStart, { conversationId: selectedId });
    } else if (socketRef.current?.connected && value.trim().length === 0) {
      socketRef.current.emit(CHAT_WS_EVENTS.typingStop, { conversationId: selectedId });
    }
  }

  async function saveEdit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedId || !editingMessageId || !editingText.trim()) return;
    try {
      const updated = await apiRequest<MessageDto>(
        `/conversations/${encodeURIComponent(selectedId)}/messages/${encodeURIComponent(editingMessageId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ content: editingText.trim() }),
        },
      );
      setMessages((prev) =>
        prev.map((m) =>
          m.id === updated.id
            ? { ...updated, deliveryState: m.deliveryState, reactions: m.reactions }
            : m,
        ),
      );
      setEditingMessageId(null);
      setEditingText('');
    } catch (err) {
      setFeedback({ kind: 'error', message: describeChatError(err) });
    }
  }

  async function confirmDelete(messageId: string) {
    if (!selectedId) return;
    try {
      const deleted = await apiRequest<MessageDto>(
        `/conversations/${encodeURIComponent(selectedId)}/messages/${encodeURIComponent(messageId)}`,
        { method: 'DELETE' },
      );
      setMessages((prev) => prev.map((m) => (m.id === deleted.id ? deleted : m)));
      setConfirmDeleteId(null);
    } catch (err) {
      setFeedback({ kind: 'error', message: describeChatError(err) });
    }
  }

  async function toggleReaction(msg: UiMessage, emoji: ChatReactionEmoji) {
    if (!selectedId || msg.isDeleted) return;
    const alreadyReacted = msg.reactions.some((r) => r.reaction === emoji && r.reactedByMe);
    try {
      const res = await apiRequest<{ reactions: MessageDto['reactions'] }>(
        alreadyReacted
          ? `/conversations/${encodeURIComponent(selectedId)}/messages/${encodeURIComponent(msg.id)}/reactions/${encodeURIComponent(emoji)}`
          : `/conversations/${encodeURIComponent(selectedId)}/messages/${encodeURIComponent(msg.id)}/reactions`,
        alreadyReacted
          ? { method: 'DELETE' }
          : { method: 'POST', body: JSON.stringify({ reaction: emoji }) },
      );
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, reactions: res.reactions } : m)),
      );
      setReactMenuId(null);
    } catch (err) {
      setFeedback({ kind: 'error', message: describeChatError(err) });
    }
  }

  async function updatePref(patch: { muted?: boolean; archived?: boolean }) {
    if (!selectedId) return;
    try {
      const updated = await apiRequest<ConversationSummaryDto>(
        `/conversations/${encodeURIComponent(selectedId)}/preferences`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setFeedback({
        kind: 'success',
        message:
          patch.muted !== undefined
            ? patch.muted
              ? 'Conversation muted.'
              : 'Conversation unmuted.'
            : patch.archived
              ? 'Conversation archived.'
              : 'Conversation unarchived.',
      });
      if (patch.archived && !showArchived) {
        setSelectedId(null);
        void loadConversations(false);
      }
    } catch (err) {
      setFeedback({ kind: 'error', message: describeChatError(err) });
    }
  }

  async function submitReport(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedId || !reportTarget) return;
    try {
      await apiRequest(`/conversations/${encodeURIComponent(selectedId)}/report`, {
        method: 'POST',
        body: JSON.stringify({
          category: reportCategory,
          ...(reportTarget.messageId ? { messageId: reportTarget.messageId } : {}),
          ...(reportDesc.trim() ? { description: reportDesc.trim() } : {}),
        }),
      });
      setReportTarget(null);
      setReportDesc('');
      setFeedback({
        kind: 'success',
        message: 'Report submitted for Trust & Safety review.',
      });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeChatError(err) });
    }
  }

  async function markAllNotificationsRead() {
    try {
      await apiRequest('/notifications/read-all', { method: 'POST', body: JSON.stringify({}) });
      await loadNotifications();
    } catch {
      // Ignore transient error.
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    cleanupSocket();
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Clear local UI state regardless.
    } finally {
      setUser(null);
      setConversations([]);
      setSelectedId(null);
      setMessages([]);
      setNotifications({ items: [], unreadCount: 0 });
      setFeedback(null);
      setDraft('');
      setAuthState('unauth');
      setSigningOut(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/messages"
      />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1
              className="text-2xl font-semibold tracking-tight text-text-primary"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Messages
            </h1>
            <p className="text-xs text-text-secondary">
              Private 1:1 conversations for active Exclusive Connections.
            </p>
          </div>
          {authState === 'ready' ? (
            <div className="flex items-center gap-2">
              {connectionStatus === 'reconnecting' ? (
                <span className="rounded-full border border-[#F2C8DC] bg-[#FDF4F8] px-3 py-1 text-xs font-medium text-[#8F3764]">
                  Reconnecting…
                </span>
              ) : connectionStatus === 'connected' ? (
                <span className="rounded-full border border-[#BCE2CE] bg-[#F1FAF5] px-3 py-1 text-xs font-medium text-[#1E6B47]">
                  Live
                </span>
              ) : null}
              <button
                type="button"
                aria-expanded={notificationsOpen}
                onClick={() => {
                  setNotificationsOpen((prev) => !prev);
                  if (!notificationsOpen) void loadNotifications();
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
              >
                <span>Notifications</span>
                {notifications.unreadCount > 0 ? (
                  <span className="rounded-full bg-accent-violet-dark px-2 py-0.5 text-[11px] font-semibold text-white">
                    {notifications.unreadCount}
                  </span>
                ) : null}
              </button>
            </div>
          ) : null}
        </div>

        {notificationsOpen ? (
          <section
            aria-label="In-app notifications"
            className="rounded-2xl border border-border-subtle bg-bg-primary p-4"
          >
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-text-primary">Notifications</h2>
              {notifications.unreadCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void markAllNotificationsRead()}
                  className="min-h-[36px] rounded-lg px-2 text-xs font-medium text-accent-violet hover:underline"
                >
                  Mark all read
                </button>
              ) : null}
            </div>
            {notifications.items.length === 0 ? (
              <p className="text-xs text-text-secondary">No notifications yet.</p>
            ) : (
              <ul className="flex flex-col gap-1.5 text-xs">
                {notifications.items.slice(0, 10).map((n) => (
                  <li
                    key={n.id}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 ${
                      n.isRead
                        ? 'bg-bg-secondary text-text-secondary'
                        : 'bg-[#F5F2FD] text-text-primary'
                    }`}
                  >
                    <span>{n.title}</span>
                    <span>{formatChatTime(n.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`rounded-xl border px-4 py-3 text-sm ${
              feedback.kind === 'error'
                ? 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]'
                : 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        {authState === 'loading' ? (
          <p className="text-sm text-text-secondary">Loading conversations…</p>
        ) : authState === 'unauth' ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h2 className="text-lg font-semibold text-text-primary">Sign in required</h2>
            <p className="mt-1 text-sm text-text-secondary">
              Sign in to access your private conversations.
            </p>
            <Link
              href="/login?next=/messages"
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white"
            >
              Sign in
            </Link>
          </section>
        ) : (
          <div className="grid min-h-[560px] flex-1 grid-cols-1 gap-4 md:grid-cols-[300px_1fr]">
            {/* Conversation List */}
            <aside
              aria-label="Conversation list"
              className={`flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-3 ${
                selectedId ? 'hidden md:flex' : 'flex'
              }`}
            >
              <div className="flex items-center gap-2">
                <input
                  id="chat-search-input"
                  name="conversationSearch"
                  type="search"
                  aria-label="Search conversations"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search connections…"
                  className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-bg-secondary px-3 text-sm"
                />
              </div>
              <label
                htmlFor="chat-show-archived"
                className="flex min-h-[36px] cursor-pointer items-center gap-2 px-1 text-xs text-text-secondary"
              >
                <input
                  id="chat-show-archived"
                  name="showArchived"
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setShowArchived(next);
                    void loadConversations(next);
                  }}
                  className="h-4 w-4 accent-[#8064D8]"
                />
                <span>Show archived</span>
              </label>

              {filteredConversations.length === 0 ? (
                <div className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-center text-xs text-text-secondary">
                  <p>No conversations yet.</p>
                  <Link
                    href="/connections"
                    className="mt-2 inline-block font-medium text-accent-violet underline"
                  >
                    View Connections
                  </Link>
                </div>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {filteredConversations.map((c) => {
                    const active = c.id === selectedId;
                    const presenceLabel = formatPresenceLabel(c.peer.presence);
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(c.id)}
                          className={`flex min-h-[60px] w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                            active
                              ? 'border-[#DCD4F4] bg-[#F5F2FD]'
                              : 'border-transparent bg-bg-primary hover:bg-bg-secondary'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F5F2FD] text-xs font-semibold text-accent-violet"
                          >
                            {getPeerInitials(c.peer.displayName)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-1">
                              <span className="truncate text-sm font-semibold text-text-primary">
                                {c.peer.displayName}
                              </span>
                              {c.unreadCount > 0 ? (
                                <span className="shrink-0 rounded-full bg-accent-violet-dark px-2 py-0.5 text-[10px] font-semibold text-white">
                                  {c.unreadCount}
                                </span>
                              ) : null}
                            </span>
                            <span className="flex items-center gap-1.5 text-[11px] text-text-secondary">
                              {c.muted ? <span aria-label="Muted">Muted ·</span> : null}
                              <span className="truncate">
                                {c.lastMessagePreview ?? presenceLabel ?? `@${c.peer.handle}`}
                              </span>
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>

            {/* Active Chat Pane */}
            <section
              aria-label="Active conversation"
              className={`flex min-h-[520px] flex-col rounded-2xl border border-border-subtle bg-bg-primary ${
                selectedId ? 'flex' : 'hidden md:flex'
              }`}
            >
              {!selectedConversation ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                  <p className="text-sm font-medium text-text-primary">Select a conversation</p>
                  <p className="max-w-xs text-xs text-text-secondary">{CHAT_PRIVACY_NOTICE}</p>
                </div>
              ) : (
                <>
                  {/* Chat Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        aria-label="Back to conversations"
                        onClick={() => setSelectedId(null)}
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-border-subtle text-text-primary md:hidden"
                      >
                        ←
                      </button>
                      <div>
                        <p className="text-sm font-semibold text-text-primary">
                          {selectedConversation.peer.displayName}
                        </p>
                        <p className="text-[11px] text-text-secondary">
                          @{selectedConversation.peer.handle}
                          {formatPresenceLabel(selectedConversation.peer.presence)
                            ? ` · ${formatPresenceLabel(selectedConversation.peer.presence)}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void updatePref({ muted: !selectedConversation.muted })}
                        className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-2.5 text-xs font-medium text-text-primary"
                      >
                        {selectedConversation.muted ? 'Unmute' : 'Mute'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void updatePref({ archived: !selectedConversation.archived })
                        }
                        className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-2.5 text-xs font-medium text-text-primary"
                      >
                        {selectedConversation.archived ? 'Unarchive' : 'Archive'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setReportTarget({})}
                        className="min-h-[44px] rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-2.5 text-xs font-medium text-[#8F3764]"
                      >
                        Report
                      </button>
                    </div>
                  </div>

                  {/* Privacy disclaimer */}
                  <div className="border-b border-border-subtle bg-[#F8F8FC] px-4 py-2 text-[11px] text-text-secondary">
                    {CHAT_PRIVACY_NOTICE}
                  </div>

                  {/* Message History */}
                  <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
                    {hasMore && nextCursor ? (
                      <button
                        type="button"
                        disabled={loadingMessages}
                        onClick={() => void loadMessages(selectedConversation.id, nextCursor)}
                        className="mx-auto min-h-[40px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-xs font-medium text-text-primary"
                      >
                        {loadingMessages ? 'Loading…' : 'Load earlier messages'}
                      </button>
                    ) : null}

                    {messages.map((msg, idx) => {
                      const prev = idx > 0 ? messages[idx - 1] : null;
                      const sep = formatChatDateSeparator(msg.createdAt);
                      const prevSep = prev ? formatChatDateSeparator(prev.createdAt) : null;
                      const isSelf = msg.senderRole === 'SELF';

                      return (
                        <div key={msg.id} className="flex flex-col gap-1.5">
                          {sep !== prevSep ? (
                            <div className="my-1 text-center text-[11px] text-text-secondary">
                              {sep}
                            </div>
                          ) : null}

                          <div className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}>
                            <div
                              className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed sm:max-w-[70%] ${
                                msg.isDeleted
                                  ? 'border border-border-subtle bg-bg-secondary italic text-text-secondary'
                                  : isSelf
                                    ? 'bg-[#F5F2FD] text-text-primary'
                                    : 'border border-border-subtle bg-bg-primary text-text-primary'
                              }`}
                            >
                              {editingMessageId === msg.id ? (
                                <form onSubmit={saveEdit} className="flex flex-col gap-2">
                                  <textarea
                                    id={`edit-msg-${msg.id}`}
                                    name="editMessage"
                                    rows={2}
                                    value={editingText}
                                    onChange={(e) => setEditingText(e.target.value)}
                                    className="rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1.5 text-sm"
                                  />
                                  <div className="flex gap-2">
                                    <button
                                      type="submit"
                                      className="min-h-[36px] rounded-lg bg-accent-violet-dark px-3 text-xs font-medium text-white"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingMessageId(null)}
                                      className="min-h-[36px] px-2 text-xs text-text-secondary"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </form>
                              ) : (
                                <p className="whitespace-pre-wrap break-words">
                                  {msg.isDeleted ? 'This message was deleted.' : msg.content}
                                </p>
                              )}
                            </div>

                            {/* Reactions */}
                            {msg.reactions.length > 0 ? (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {msg.reactions.map((r) => (
                                  <button
                                    key={r.reaction}
                                    type="button"
                                    onClick={() => void toggleReaction(msg, r.reaction)}
                                    className={`inline-flex min-h-[28px] items-center gap-1 rounded-full border px-2 text-xs ${
                                      r.reactedByMe
                                        ? 'border-[#8064D8] bg-[#F5F2FD]'
                                        : 'border-border-subtle bg-bg-primary'
                                    }`}
                                  >
                                    <span>{r.reaction}</span>
                                    <span>{r.count}</span>
                                  </button>
                                ))}
                              </div>
                            ) : null}

                            {/* Meta & Actions */}
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-text-secondary">
                              <span>{formatChatTime(msg.createdAt)}</span>
                              {msg.editedAt && !msg.isDeleted ? <span>Edited</span> : null}
                              {isSelf ? (
                                <span>
                                  {formatDeliveryLabel(msg.deliveryState, msg.localStatus)}
                                </span>
                              ) : null}
                              {msg.localStatus === 'failed' &&
                              msg.clientMessageId &&
                              msg.content ? (
                                <button
                                  type="button"
                                  onClick={() => void sendText(msg.content!, msg.clientMessageId!)}
                                  className="font-medium text-[#8F3764] underline"
                                >
                                  Retry
                                </button>
                              ) : null}
                              {!msg.isDeleted && msg.localStatus !== 'sending' ? (
                                <>
                                  {selectedConversation.canSend ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReactMenuId((prevId) =>
                                          prevId === msg.id ? null : msg.id,
                                        )
                                      }
                                      className="hover:underline"
                                    >
                                      React
                                    </button>
                                  ) : null}
                                  {isSelf &&
                                  isMessageWithinEditWindow(
                                    msg.createdAt,
                                    CHAT_LIMITS.editWindowSeconds,
                                  ) &&
                                  selectedConversation.canSend ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingMessageId(msg.id);
                                        setEditingText(msg.content ?? '');
                                      }}
                                      className="hover:underline"
                                    >
                                      Edit
                                    </button>
                                  ) : null}
                                  {isSelf ? (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(msg.id)}
                                      className="text-[#8F3764] hover:underline"
                                    >
                                      Delete
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setReportTarget({ messageId: msg.id })}
                                      className="text-[#8F3764] hover:underline"
                                    >
                                      Report
                                    </button>
                                  )}
                                </>
                              ) : null}
                            </div>

                            {reactMenuId === msg.id ? (
                              <div className="mt-1 flex gap-1 rounded-full border border-border-subtle bg-bg-primary p-1 shadow-sm">
                                {ALLOWED_CHAT_REACTIONS.map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    aria-label={`React with ${emoji}`}
                                    onClick={() => void toggleReaction(msg, emoji)}
                                    className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-bg-secondary"
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            ) : null}

                            {confirmDeleteId === msg.id ? (
                              <div
                                role="alertdialog"
                                aria-label="Confirm delete message"
                                className="mt-1 flex items-center gap-2 rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-3 py-1.5 text-xs text-[#8F3764]"
                              >
                                <span>Delete this message?</span>
                                <button
                                  type="button"
                                  onClick={() => void confirmDelete(msg.id)}
                                  className="min-h-[32px] rounded bg-[#A13B6C] px-2.5 text-white"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="min-h-[32px] px-2 text-text-secondary"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}

                    {peerTyping ? (
                      <p className="text-xs italic text-text-secondary" aria-live="polite">
                        {selectedConversation.peer.displayName} is typing…
                      </p>
                    ) : null}
                    <div ref={messagesEndRef} />
                  </div>

                  {/* Report Panel */}
                  {reportTarget ? (
                    <form
                      onSubmit={submitReport}
                      className="flex flex-col gap-2 border-t border-[#F2C8DC] bg-[#FDF4F8] px-4 py-3 text-xs"
                    >
                      <p className="font-semibold text-[#8F3764]">
                        {reportTarget.messageId ? 'Report message' : 'Report conversation'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <select
                          id="chat-report-category"
                          name="reportCategory"
                          aria-label="Report category"
                          value={reportCategory}
                          onChange={(e) =>
                            setReportCategory(e.target.value as SafetyReportCategory)
                          }
                          className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-2.5 text-xs"
                        >
                          {SAFETY_REPORT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat
                                .toLowerCase()
                                .replace(/_/g, ' ')
                                .replace(/\b\w/g, (ch) => ch.toUpperCase())}
                            </option>
                          ))}
                        </select>
                        <input
                          id="chat-report-desc"
                          name="reportDescription"
                          aria-label="Optional report details"
                          value={reportDesc}
                          onChange={(e) => setReportDesc(e.target.value)}
                          placeholder="Optional details…"
                          maxLength={1000}
                          className="min-h-[40px] flex-1 rounded-lg border border-border-subtle bg-bg-primary px-2.5 text-xs"
                        />
                        <button
                          type="submit"
                          className="min-h-[40px] rounded-lg bg-[#A13B6C] px-3 font-medium text-white"
                        >
                          Submit report
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportTarget(null)}
                          className="min-h-[40px] px-2 text-text-secondary"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : null}

                  {/* Composer */}
                  {selectedConversation.canSend ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void sendText(draft);
                      }}
                      className="flex flex-col gap-1.5 border-t border-border-subtle p-3"
                    >
                      <div className="flex items-end gap-2">
                        <textarea
                          id="chat-message-composer"
                          name="messageContent"
                          rows={2}
                          maxLength={CHAT_LIMITS.maxMessageLength}
                          value={draft}
                          onChange={(e) => handleDraftChange(e.target.value)}
                          onKeyDown={handleComposerKeyDown}
                          placeholder="Write a message… (Enter to send, Shift+Enter for new line)"
                          aria-label="Message composer"
                          className="min-h-[44px] flex-1 resize-none rounded-xl border border-border-subtle bg-bg-secondary px-3 py-2 text-sm text-text-primary focus:border-accent-violet focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={sending || draft.trim().length === 0}
                          className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-accent-violet-dark px-5 text-sm font-medium text-white disabled:opacity-50"
                        >
                          Send
                        </button>
                      </div>
                      <div className="flex justify-end text-[11px] text-text-secondary">
                        <span>
                          {draft.length}/{CHAT_LIMITS.maxMessageLength}
                        </span>
                      </div>
                    </form>
                  ) : (
                    <div className="border-t border-border-subtle bg-bg-secondary px-4 py-3 text-center text-xs text-text-secondary">
                      {selectedConversation.isBlocked
                        ? 'Messaging is unavailable because a block is active.'
                        : 'This conversation has ended and can no longer receive new messages.'}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
