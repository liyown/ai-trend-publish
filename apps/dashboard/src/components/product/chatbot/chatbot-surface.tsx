import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bot,
  Brain,
  Check,
  ChevronDown,
  CircleAlert,
  Loader2,
  MessageSquareText,
  PanelsTopLeft,
  RotateCcw,
  Send,
  Square,
  UserRound,
  Wrench,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ChatEventType,
  ChatQuestionType,
  type ChatArtifact,
  type ChatEvent,
  type ChatQuestion,
  type ChatQuestionAnswer,
  type ChatSession,
} from "#platform/api/types.ts";
import { Button, IconButton } from "#components/ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { Textarea } from "#components/ui/textarea.tsx";
import { cn } from "#lib/utils.ts";
import {
  findPendingQuestions,
  splitAssistantContent,
  type ChatTurnViewState,
} from "./chat-turn-state.ts";

export function ChatbotSurface({
  session,
  events,
  artifacts,
  viewModel,
  canLoadEarlier,
  loadingEarlier,
  onLoadEarlier,
  onSend,
  onStop,
  onRetry,
  onSelectArtifact,
  artifactWorkspace,
  composerTools,
  className,
}: {
  session: ChatSession;
  events: ChatEvent[];
  artifacts: ChatArtifact[];
  viewModel: { turn: ChatTurnViewState; generating: boolean };
  canLoadEarlier?: boolean;
  loadingEarlier?: boolean;
  onLoadEarlier?(): void;
  onSend(input: { message?: string; answers?: ChatQuestionAnswer[] }): void;
  onStop?(): void;
  onRetry?(): void;
  onSelectArtifact(artifactId: string): void;
  artifactWorkspace?: ReactNode;
  composerTools?: ReactNode;
  className?: string;
}) {
  const { generating, turn } = viewModel;
  const liveText = turn.liveText;
  const liveToolCalls = turn.liveToolCalls;
  const reduceMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);
  const [draft, setDraft] = useState("");
  const [answers, setAnswers] = useState<ChatQuestionAnswer[]>([]);
  const [mobilePane, setMobilePane] = useState<"chat" | "artifact">("chat");
  const entries = useMemo(() => timelineEntries(events), [events]);
  const pendingQuestions = useMemo(() => findPendingQuestions(events), [events]);
  const showWorkspace = Boolean(artifactWorkspace);

  useEffect(() => {
    if (!pinnedToBottom.current) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [entries.length, liveText, pendingQuestions?.questions]);

  useEffect(() => setAnswers([]), [pendingQuestions?.eventId]);

  const submit = () => {
    const message = draft.trim();
    if (!message && !answers.length) return;
    onSend({ ...(message ? { message } : {}), ...(answers.length ? { answers } : {}) });
    setDraft("");
    setAnswers([]);
  };

  return (
    <div
      className={cn(
        "grid min-h-0 h-[min(680px,calc(100dvh-150px))] overflow-hidden",
        showWorkspace &&
          "grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[minmax(300px,1fr)_minmax(0,2fr)] lg:grid-rows-1",
        className,
      )}
    >
      {showWorkspace ? (
        <div className="flex border-b border-[var(--border)] bg-[var(--surface)] p-1 lg:hidden">
          {[
            { value: "chat" as const, label: "对话", icon: MessageSquareText },
            { value: "artifact" as const, label: "候选", icon: PanelsTopLeft },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.value}
                type="button"
                className={cn(
                  "flex min-h-9 flex-1 items-center justify-center gap-2 rounded-[var(--radius-sm)] text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]",
                  mobilePane === item.value
                    ? "bg-[var(--surface-2)] font-medium text-[var(--ink)]"
                    : "text-[var(--muted-strong)]",
                )}
                onClick={() => setMobilePane(item.value)}
              >
                <Icon className="size-4" />
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
      <section
        className={cn(
          "min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto] overflow-hidden bg-[var(--surface)]",
          showWorkspace && mobilePane === "artifact" ? "hidden lg:grid" : "grid",
        )}
      >
        <div
          ref={scrollRef}
          className="scrollbar-stable min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-5"
          onScroll={(event) => {
            const element = event.currentTarget;
            pinnedToBottom.current =
              element.scrollHeight - element.scrollTop - element.clientHeight < 72;
          }}
        >
          <div className="mx-auto grid min-w-0 w-full max-w-[760px] gap-5" aria-live="polite">
            {canLoadEarlier && onLoadEarlier ? (
              <Button
                variant="ghost"
                size="sm"
                className="justify-self-center"
                loading={loadingEarlier}
                onClick={onLoadEarlier}
              >
                加载更早消息
              </Button>
            ) : null}
            {entries.length === 0 && !liveText ? (
              <div className="py-12 text-center">
                <Bot className="mx-auto size-5 text-[var(--muted)]" />
                <p className="mt-3 text-sm font-medium text-[var(--ink)]">开始描述你想要的排版</p>
                <p className="mx-auto mt-1 max-w-[52ch] text-xs leading-5 text-[var(--muted-strong)]">
                  可以直接说明参考公众号、内容密度、标题风格或希望调整的具体细节。
                </p>
              </div>
            ) : null}
            {entries.map((entry) => (
              <TimelineEntry
                key={entry.key}
                entry={entry}
                artifacts={artifacts}
                currentArtifactId={session.currentArtifactId}
                onSelectArtifact={(artifactId) => {
                  onSelectArtifact(artifactId);
                  setMobilePane("artifact");
                }}
              />
            ))}
            {liveText || liveToolCalls.length || generating ? (
              <div className="flex min-w-0 w-full items-start gap-3">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--muted-strong)]">
                  {liveText ? (
                    <Bot className="size-3.5" />
                  ) : (
                    <Loader2 className="size-3.5 animate-spin" />
                  )}
                </span>
                <div className="min-w-0 max-w-full flex-1 overflow-hidden pt-1 text-sm leading-6 text-[var(--ink)] [overflow-wrap:anywhere]">
                  <LiveModelContent
                    content={liveText}
                    fallback={liveToolCalls.length ? "正在准备工具调用" : "正在整理回复"}
                  />
                  {liveToolCalls.map((call) => (
                    <div
                      key={call.key}
                      className="mt-3 min-w-0 max-w-full overflow-hidden border-l-2 border-[var(--border-strong)] pl-3 text-xs text-[var(--muted-strong)]"
                    >
                      <div className="flex items-center gap-2">
                        <Wrench className="size-3.5" />
                        <span className="min-w-0 truncate font-medium text-[var(--ink)]">
                          {call.name ?? "工具调用"}
                        </span>
                        <span className="ml-auto shrink-0 tabular-nums">
                          {call.argumentsText.length} 字符
                        </span>
                      </div>
                      {call.argumentsText ? (
                        <pre className="mt-1 min-w-0 max-w-full max-h-28 overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-5">
                          {call.argumentsText}
                        </pre>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <AnimatePresence initial={false}>
              {pendingQuestions ? (
                <motion.div
                  key={pendingQuestions.eventId}
                  initial={{ opacity: reduceMotion ? 1 : 0, y: reduceMotion ? 0 : 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.16, 1, 0.3, 1] }}
                >
                  <StructuredQuestionBlock
                    questions={pendingQuestions.questions}
                    value={answers}
                    disabled={generating}
                    onChange={setAnswers}
                  />
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </div>
        <ChatComposer
          value={draft}
          pendingAnswers={answers.length}
          generating={generating}
          onChange={setDraft}
          onSubmit={submit}
          onStop={onStop}
          onRetry={onRetry}
          tools={composerTools}
        />
      </section>
      <AnimatePresence initial={false}>
        {showWorkspace ? (
          <motion.aside
            initial={{ opacity: reduceMotion ? 1 : 0, x: reduceMotion ? 0 : 24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              "min-h-0 min-w-0 overflow-hidden bg-[var(--surface)] lg:border-l lg:border-[var(--border)]",
              mobilePane === "chat" && "hidden lg:block",
            )}
          >
            {artifactWorkspace}
          </motion.aside>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export function ChatTimeline({ children }: { children: ReactNode }) {
  return <div className="grid gap-5">{children}</div>;
}

export function ChatComposer({
  value,
  pendingAnswers,
  generating,
  onChange,
  onSubmit,
  onStop,
  onRetry,
  tools,
}: {
  value: string;
  pendingAnswers: number;
  generating: boolean;
  onChange(value: string): void;
  onSubmit(): void;
  onStop?(): void;
  onRetry?(): void;
  tools?: ReactNode;
}) {
  return (
    <div className="min-w-0 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3">
      <div className="mx-auto grid min-w-0 w-full max-w-[760px] gap-2">
        {tools || (onRetry && !generating) ? (
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="min-w-0">{tools}</div>
            {onRetry && !generating ? (
              <button
                type="button"
                className="flex shrink-0 items-center gap-1.5 text-xs text-[var(--muted-strong)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
                onClick={onRetry}
              >
                <RotateCcw className="size-3.5" />
                重试上次回复
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="flex items-end gap-2">
          <Textarea
            rows={2}
            value={value}
            disabled={generating}
            placeholder={pendingAnswers ? "可以补充说明后一起提交" : "输入消息"}
            className="max-h-32 min-h-11 resize-none"
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                onSubmit();
              }
            }}
          />
          {generating && onStop ? (
            <IconButton label="停止生成" onClick={onStop}>
              <Square className="size-4 fill-current" />
            </IconButton>
          ) : generating ? (
            <IconButton label="回复正在其他页面生成" disabled>
              <Loader2 className="size-4 animate-spin" />
            </IconButton>
          ) : (
            <IconButton label={pendingAnswers ? "提交回答" : "发送消息"} onClick={onSubmit}>
              <Send className="size-4" />
            </IconButton>
          )}
        </div>
      </div>
    </div>
  );
}

export function StructuredQuestionBlock({
  questions,
  value,
  disabled,
  onChange,
}: {
  questions: ChatQuestion[];
  value: ChatQuestionAnswer[];
  disabled?: boolean;
  onChange(value: ChatQuestionAnswer[]): void;
}) {
  const answerFor = (questionId: string) =>
    value.find((item) => item.questionId === questionId) ?? { questionId };
  const update = (answer: ChatQuestionAnswer) =>
    onChange([...value.filter((item) => item.questionId !== answer.questionId), answer]);
  return (
    <div className="grid gap-5 border-y border-[var(--border)] py-4">
      {questions.map((question) => {
        const answer = answerFor(question.id);
        return (
          <fieldset key={question.id} disabled={disabled} className="grid gap-2.5">
            <legend className="text-sm font-medium text-[var(--ink)]">{question.prompt}</legend>
            {question.description ? (
              <p className="text-xs leading-5 text-[var(--muted-strong)]">{question.description}</p>
            ) : null}
            {question.options?.length ? (
              <div className="flex flex-wrap gap-2">
                {question.options.map((option) => {
                  const selected = answer.selectedOptionIds?.includes(option.id) ?? false;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      title={option.description}
                      className={cn(
                        "inline-flex min-h-9 items-center gap-2 rounded-[var(--radius-sm)] border px-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]",
                        selected
                          ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                          : "border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]",
                      )}
                      onClick={() => {
                        const previous = answer.selectedOptionIds ?? [];
                        const next =
                          question.type === ChatQuestionType.MultiSelect
                            ? selected
                              ? previous.filter((id) => id !== option.id)
                              : [...previous, option.id]
                            : [option.id];
                        update({ ...answer, selectedOptionIds: next });
                      }}
                    >
                      {selected ? <Check className="size-3.5" /> : null}
                      {option.swatches?.length ? (
                        <span className="flex" aria-hidden="true">
                          {option.swatches.map((color) => (
                            <span
                              key={color}
                              className="size-3 border border-white/50 first:rounded-l-sm last:rounded-r-sm"
                              style={{ backgroundColor: color }}
                            />
                          ))}
                        </span>
                      ) : null}
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            {question.type === ChatQuestionType.Text ? (
              <Textarea
                rows={2}
                value={answer.text ?? ""}
                onChange={(event) => update({ ...answer, text: event.target.value })}
              />
            ) : null}
            {question.type === ChatQuestionType.UrlList ? (
              <Textarea
                rows={3}
                value={answer.urls?.join("\n") ?? ""}
                placeholder="每行一个 URL"
                onChange={(event) =>
                  update({
                    ...answer,
                    urls: event.target.value
                      .split("\n")
                      .map((item) => item.trim())
                      .filter(Boolean),
                  })
                }
              />
            ) : null}
            {question.type === ChatQuestionType.Confirm ? (
              <div className="flex gap-2">
                {[
                  { label: "确认", value: true },
                  { label: "暂不", value: false },
                ].map((option) => (
                  <Button
                    key={String(option.value)}
                    variant={answer.confirmed === option.value ? "primary" : "secondary"}
                    size="sm"
                    onClick={() => update({ ...answer, confirmed: option.value })}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </fieldset>
        );
      })}
    </div>
  );
}

export function ToolActivityBlock({ event }: { event: ChatEvent }) {
  const failed = event.type === ChatEventType.ToolFailed;
  const running = event.type === ChatEventType.ToolStarted;
  return (
    <details className="group min-w-0 max-w-full overflow-hidden text-xs text-[var(--muted-strong)]">
      <summary className="flex min-h-8 min-w-0 cursor-pointer list-none items-center gap-2 rounded-[var(--radius-sm)] px-2 hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]">
        {failed ? (
          <CircleAlert className="size-3.5 text-[var(--danger)]" />
        ) : running ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Wrench className="size-3.5" />
        )}
        <span className="min-w-0 truncate">
          {event.tool?.label ?? event.tool?.name ?? "工具调用"}
        </span>
        <span className="ml-auto shrink-0">{failed ? "失败" : running ? "执行中" : "完成"}</span>
        <ChevronDown className="size-3 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <pre className="mt-1 min-w-0 max-w-full max-h-40 overflow-x-hidden overflow-y-auto border-y border-[var(--border)] px-2 py-2 text-[11px] leading-5 whitespace-pre-wrap break-all">
        {JSON.stringify(
          event.tool?.error ?? event.tool?.observation ?? event.tool?.inputSummary ?? {},
          null,
          2,
        )}
      </pre>
    </details>
  );
}

export function ArtifactWorkspace({
  artifacts,
  currentArtifactId,
  onSelect,
  children,
}: {
  artifacts: ChatArtifact[];
  currentArtifactId?: string;
  onSelect(id: string): void;
  children: ReactNode;
}) {
  return (
    <div className="grid h-full min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] bg-[var(--surface)]">
      <div className="flex min-w-0 items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-2.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <h3 className="shrink-0 text-sm font-semibold text-[var(--ink)]">候选版本</h3>
          <p className="truncate text-xs text-[var(--muted-strong)]">
            {artifacts.length} 个不可变候选
          </p>
        </div>
        <Select value={currentArtifactId ?? artifacts.at(-1)?.id ?? ""} onValueChange={onSelect}>
          <SelectTrigger
            size="sm"
            aria-label="选择模板候选"
            className="w-[168px] max-w-[45vw] text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            {artifacts.map((artifact) => (
              <SelectItem key={artifact.id} value={artifact.id} className="text-xs">
                候选 {artifact.ordinal} ·{" "}
                {artifact.status === "confirmed"
                  ? "已保存"
                  : artifact.status === "previewed"
                    ? "已预览"
                    : "待预览"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="scrollbar-stable min-h-0 min-w-0 overflow-x-hidden overflow-y-auto">
        {children}
      </div>
    </div>
  );
}

type TimelineEntryValue =
  | { key: string; kind: "message"; event: ChatEvent }
  | { key: string; kind: "tool"; event: ChatEvent }
  | { key: string; kind: "artifact"; event: ChatEvent };

function TimelineEntry({
  entry,
  artifacts,
  currentArtifactId,
  onSelectArtifact,
}: {
  entry: TimelineEntryValue;
  artifacts: ChatArtifact[];
  currentArtifactId?: string;
  onSelectArtifact(id: string): void;
}) {
  if (entry.kind === "tool") return <ToolActivityBlock event={entry.event} />;
  if (entry.kind === "artifact") {
    const artifact = artifacts.find((item) => item.id === entry.event.artifactId);
    if (!artifact) return null;
    return (
      <button
        type="button"
        className={cn(
          "flex w-full items-center justify-between border-y border-[var(--border)] px-2 py-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]",
          artifact.id === currentArtifactId && "bg-[var(--surface-2)]",
        )}
        onClick={() => onSelectArtifact(artifact.id)}
      >
        <span className="font-medium text-[var(--ink)]">已生成模板候选 {artifact.ordinal}</span>
        <span className="text-xs text-[var(--muted-strong)]">查看</span>
      </button>
    );
  }
  const user =
    entry.event.type === ChatEventType.UserMessage || entry.event.type === ChatEventType.Answer;
  const content = entry.event.content ?? formatAnswers(entry.event.answers);
  const assistant = user ? undefined : splitAssistantContent(content);
  return (
    <div className={cn("flex min-w-0 w-full items-start gap-3", user && "flex-row-reverse")}>
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--muted-strong)]">
        {user ? <UserRound className="size-3.5" /> : <Bot className="size-3.5" />}
      </span>
      <div
        className={cn(
          "min-w-0 max-w-[82%] break-words text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]",
          user
            ? "rounded-[var(--radius-sm)] bg-[var(--ink)] px-3 py-2 text-white"
            : "min-w-0 flex-1 pt-1 text-[var(--ink)]",
        )}
      >
        {assistant?.thinking ? <ThinkingBlock content={assistant.thinking} /> : null}
        {assistant ? assistant.message : content}
      </div>
    </div>
  );
}

function LiveModelContent({ content, fallback }: { content: string; fallback: string }) {
  const parsed = splitAssistantContent(content);
  return (
    <div className="grid min-w-0 max-w-full gap-2.5 overflow-hidden [overflow-wrap:anywhere]">
      {parsed.thinking ? <ThinkingBlock content={parsed.thinking} live /> : null}
      <div className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
        {parsed.message || (!parsed.thinking ? fallback : null)}
      </div>
    </div>
  );
}

function ThinkingBlock({ content, live = false }: { content: string; live?: boolean }) {
  return (
    <div className="min-w-0 max-w-full overflow-hidden border-y border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs leading-5 text-[var(--muted-strong)]">
      <div className="mb-1 flex items-center gap-1.5 font-medium text-[var(--ink)]">
        {live ? <Loader2 className="size-3.5 animate-spin" /> : <Brain className="size-3.5" />}
        <span>思考</span>
      </div>
      <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{content}</div>
    </div>
  );
}

function timelineEntries(events: ChatEvent[]): TimelineEntryValue[] {
  const terminalTools = new Map<string, ChatEvent>();
  for (const event of events) {
    if (
      event.tool?.callId &&
      (event.type === ChatEventType.ToolCompleted || event.type === ChatEventType.ToolFailed)
    ) {
      terminalTools.set(event.tool.callId, event);
    }
  }
  return events.flatMap((event): TimelineEntryValue[] => {
    if (
      event.type === ChatEventType.UserMessage ||
      event.type === ChatEventType.AssistantMessage ||
      event.type === ChatEventType.Answer ||
      event.type === ChatEventType.TurnInterrupted
    ) {
      return [{ key: event.id, kind: "message", event }];
    }
    if (
      event.type === ChatEventType.ToolStarted ||
      event.type === ChatEventType.ToolCompleted ||
      event.type === ChatEventType.ToolFailed
    ) {
      if (event.type === ChatEventType.ToolStarted && terminalTools.has(event.tool?.callId ?? ""))
        return [];
      return [{ key: event.id, kind: "tool", event }];
    }
    if (event.type === ChatEventType.ArtifactProposed) {
      return [{ key: event.id, kind: "artifact", event }];
    }
    return [];
  });
}

function formatAnswers(answers: ChatQuestionAnswer[] | undefined): string {
  return (answers ?? [])
    .map((answer) => {
      if (answer.skipped) return "已跳过";
      return [
        answer.selectedOptionIds?.join("、"),
        answer.text,
        answer.urls?.join("、"),
        answer.confirmed === undefined ? undefined : answer.confirmed ? "确认" : "暂不",
      ]
        .filter(Boolean)
        .join(" · ");
    })
    .filter(Boolean)
    .join("\n");
}
