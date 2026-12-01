import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChatEventType,
  type ChatArtifact,
  type ChatEvent,
  type ChatQuestionAnswer,
  type ChatSession,
  type ChatTurnStreamEvent,
} from "#platform/api/types.ts";
import {
  getChatSession,
  listChatTimeline,
  stopChatTurn,
  streamChatEvents,
  streamChatTurn,
} from "#platform/api/chatbots.ts";
import { notifications } from "#components/product/notifications.ts";
import { ChatDeltaPresenter } from "./chat-delta-presenter.ts";
import { chatTurnReducer, initialChatTurnState, isChatTurnActive } from "./chat-turn-state.ts";

export interface ChatTimelinePage {
  events: ChatEvent[];
  hasMore: boolean;
  nextBeforeSequence?: number;
}

export interface ChatSessionDetail {
  session: ChatSession;
  artifacts: ChatArtifact[];
}

interface RetryTurn {
  clientTurnId: string;
  message?: string;
  answers?: ChatQuestionAnswer[];
}

export function useChatSessionController(input: {
  sessionId?: string;
  enabled: boolean;
  profileId: string;
  reducedMotion: boolean;
}) {
  const queryClient = useQueryClient();
  const [turnState, dispatch] = useReducer(chatTurnReducer, initialChatTurnState);
  const [retryTurn, setRetryTurn] = useState<RetryTurn>();
  const abortRef = useRef<AbortController | undefined>(undefined);
  const stoppingRef = useRef(false);
  const sessionId = input.sessionId;
  const detail = useQuery({
    queryKey: ["chat-session", sessionId],
    queryFn: () => getChatSession(sessionId!),
    enabled: Boolean(input.enabled && sessionId),
    refetchInterval: (query) => (query.state.data?.session.activeTurnId ? 1_000 : false),
    structuralSharing: (current, incoming) =>
      mergeChatSessionDetail(
        current as ChatSessionDetail | undefined,
        incoming as ChatSessionDetail,
      ),
  });
  const timeline = useQuery({
    queryKey: ["chat-timeline", sessionId],
    queryFn: () => listChatTimeline(sessionId!, { limit: 200 }),
    enabled: Boolean(input.enabled && sessionId),
  });
  const loadEarlier = useMutation({
    mutationFn: () =>
      listChatTimeline(sessionId!, {
        beforeSequence: timeline.data?.nextBeforeSequence,
        limit: 200,
      }),
    onSuccess: (page) => {
      queryClient.setQueryData<ChatTimelinePage>(["chat-timeline", sessionId], (current) => ({
        events: mergeEventPages(page.events, current?.events ?? []),
        hasMore: page.hasMore,
        nextBeforeSequence: page.nextBeforeSequence,
      }));
    },
    onError: (error) => notifications.error("加载更早消息失败", error),
  });

  const applyEvent = useCallback(
    async (event: ChatTurnStreamEvent) => {
      dispatch({ type: "event", event });
      if (event.type === "persistent.event") {
        queryClient.setQueryData<ChatTimelinePage>(["chat-timeline", sessionId], (current) => ({
          events: mergeEvents(current?.events ?? [], event.event),
          hasMore: current?.hasMore ?? false,
          nextBeforeSequence: current?.nextBeforeSequence,
        }));
        if (
          event.event.type === ChatEventType.ArtifactProposed ||
          event.event.type === ChatEventType.ArtifactSelected ||
          event.event.type === ChatEventType.ArtifactPreviewed ||
          event.event.type === ChatEventType.ArtifactConfirmed ||
          event.event.type === ChatEventType.TurnCompleted ||
          event.event.type === ChatEventType.TurnInterrupted ||
          event.event.type === ChatEventType.TurnFailed
        ) {
          await queryClient.invalidateQueries({ queryKey: ["chat-session", sessionId] });
        }
      } else if (event.type === "artifact.snapshot") {
        queryClient.setQueryData<ChatSessionDetail>(["chat-session", sessionId], (current) =>
          current
            ? { ...current, artifacts: mergeChatArtifacts(current.artifacts, event.artifact) }
            : current,
        );
      } else if (event.type === "turn.snapshot") {
        queryClient.setQueryData<ChatSessionDetail>(["chat-session", sessionId], (current) =>
          current ? { ...current, session: event.session } : current,
        );
      }
    },
    [queryClient, sessionId],
  );

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = undefined;
    stoppingRef.current = false;
    dispatch({ type: "reset" });
    setRetryTurn(undefined);
  }, [input.enabled, sessionId]);

  useEffect(() => {
    if (!input.enabled || !sessionId) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let lastSequence =
      queryClient.getQueryData<ChatTimelinePage>(["chat-timeline", sessionId])?.events.at(-1)
        ?.sequence ?? 0;
    const connect = async () => {
      try {
        await streamChatEvents(sessionId, {
          signal: controller.signal,
          afterSequence: lastSequence,
          lastEventId: lastSequence ? String(lastSequence) : undefined,
          onEvent: (event) => {
            lastSequence = Math.max(lastSequence, event.sequence);
            void applyEvent({ type: "persistent.event", event });
          },
        });
      } catch {
        if (controller.signal.aborted) return;
        attempt += 1;
        retry = setTimeout(() => void connect(), Math.min(1_000 * 2 ** attempt, 15_000));
      }
    };
    void connect();
    return () => {
      controller.abort();
      if (retry) clearTimeout(retry);
    };
  }, [applyEvent, input.enabled, queryClient, sessionId]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["chat-session", sessionId] }),
      queryClient.invalidateQueries({ queryKey: ["chat-timeline", sessionId] }),
      queryClient.invalidateQueries({ queryKey: ["chat-sessions", input.profileId] }),
    ]);
  };
  const send = async (
    value: { message?: string; answers?: ChatQuestionAnswer[] },
    clientTurnId: string = crypto.randomUUID(),
  ) => {
    if (!sessionId || isChatTurnActive(turnState.phase) || detail.data?.session.activeTurnId)
      return;
    const turn = { clientTurnId, ...value };
    const abort = new AbortController();
    abortRef.current = abort;
    stoppingRef.current = false;
    dispatch({ type: "submitting" });
    const presenter = new ChatDeltaPresenter(
      async (event) => await applyEvent(event),
      () => input.reducedMotion || (typeof document !== "undefined" && document.hidden),
    );
    try {
      await streamChatTurn(sessionId, turn, {
        signal: abort.signal,
        onEvent: async (event) => await presenter.present(event),
      });
      setRetryTurn(undefined);
      await refresh();
    } catch (error) {
      if (!abort.signal.aborted && !stoppingRef.current) {
        setRetryTurn(turn);
        notifications.error("ChatBot 回复失败", error);
        await refresh();
      }
    } finally {
      if (abortRef.current === abort) abortRef.current = undefined;
      stoppingRef.current = false;
    }
  };

  const session = detail.data?.session;
  const artifacts = detail.data?.artifacts ?? [];
  const cacheArtifact = useCallback(
    (artifact: ChatArtifact) => {
      queryClient.setQueryData<ChatSessionDetail>(["chat-session", sessionId], (current) =>
        current
          ? { ...current, artifacts: mergeChatArtifacts(current.artifacts, artifact) }
          : current,
      );
    },
    [queryClient, sessionId],
  );
  return {
    detail,
    timeline,
    loadEarlier,
    session,
    artifacts,
    currentArtifact:
      artifacts.find((artifact) => artifact.id === session?.currentArtifactId) ?? artifacts.at(-1),
    turnState,
    generating: isChatTurnActive(turnState.phase) || Boolean(session?.activeTurnId),
    retryable: Boolean(retryTurn),
    send,
    stop: async () => {
      const abort = abortRef.current;
      const turnId = turnState.turnId ?? session?.activeTurnId;
      stoppingRef.current = true;
      try {
        if (sessionId && turnId) await stopChatTurn(sessionId, turnId);
      } catch (error) {
        notifications.error("停止 ChatBot 回复失败", error);
      } finally {
        abort?.abort();
      }
    },
    retry: retryTurn
      ? () => {
          const { clientTurnId, ...value } = retryTurn;
          return send(value, clientTurnId);
        }
      : undefined,
    cacheArtifact,
    refresh,
  };
}

function mergeEvents(current: ChatEvent[], incoming: ChatEvent): ChatEvent[] {
  if (current.some((event) => event.id === incoming.id || event.sequence === incoming.sequence)) {
    return current;
  }
  return [...current, incoming].sort((left, right) => left.sequence - right.sequence);
}

function mergeEventPages(left: ChatEvent[], right: ChatEvent[]): ChatEvent[] {
  const events = new Map<string, ChatEvent>();
  for (const event of [...left, ...right]) events.set(event.id, event);
  return [...events.values()].sort((a, b) => a.sequence - b.sequence);
}

export function mergeChatArtifacts(
  current: ChatArtifact[],
  incoming: ChatArtifact,
): ChatArtifact[] {
  const existing = current.find((item) => item.id === incoming.id);
  if (existing && existing.updatedAt > incoming.updatedAt) return current;
  const previews = mergeArtifactPreviews(existing, incoming);
  const merged = previews.length
    ? { ...incoming, preview: incoming.preview ?? previews.at(-1), previews }
    : incoming;
  return [...current.filter((item) => item.id !== incoming.id), merged].sort(
    (left, right) => left.ordinal - right.ordinal,
  );
}

export function mergeChatSessionDetail(
  current: ChatSessionDetail | undefined,
  incoming: ChatSessionDetail,
): ChatSessionDetail {
  if (!current) return incoming;
  const artifacts = incoming.artifacts.reduce(
    (merged, artifact) => mergeChatArtifacts(merged, artifact),
    current.artifacts,
  );
  return {
    session:
      current.session.revision > incoming.session.revision ? current.session : incoming.session,
    artifacts,
  };
}

function mergeArtifactPreviews(
  existing: ChatArtifact | undefined,
  incoming: ChatArtifact,
): NonNullable<ChatArtifact["previews"]> {
  const previews = new Map<string, NonNullable<ChatArtifact["preview"]>>();
  for (const artifact of [existing, incoming]) {
    if (!artifact) continue;
    for (const preview of [
      ...(artifact.previews ?? []),
      ...(artifact.preview ? [artifact.preview] : []),
    ]) {
      previews.set(preview.id ?? preview.receipt, preview);
    }
  }
  return [...previews.values()];
}
