import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../../lib/room-socket";
import { EmptyState, IconButton, Seat } from "../ui/primitives";
import { SendIcon } from "../ui/icons";
import "./ChatPane.css";

/** Room chat. Consecutive messages from one person are grouped under a single
 *  header, which keeps a back-and-forth readable in a narrow column. */
export function ChatPane({
  messages,
  onSend,
  disabled,
}: {
  messages: ChatMessage[];
  onSend: (text: string) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  /* Only auto-scroll when already at the bottom, so reading back through the
     log is not yanked away by an incoming message. */
  useEffect(() => {
    if (pinnedRef.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  function onScroll() {
    const node = scrollRef.current;
    if (!node) return;
    pinnedRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
  }

  function submit() {
    const text = draft.trim();
    if (!text || disabled) return;
    onSend(text);
    setDraft("");
    pinnedRef.current = true;
  }

  return (
    <div className="chat">
      <div className="chat__log scroll-y" ref={scrollRef} onScroll={onScroll}>
        {messages.length === 0 ? (
          <EmptyState title="No messages" body="Talk through the approach without leaving the room." compact />
        ) : (
          <ul className="chat__list">
            {messages.map((message, index) => {
              const previous = messages[index - 1];
              const grouped = previous?.participantId === message.participantId && message.at - previous.at < 120_000;

              return (
                <li className="chat__item" key={message.id} data-mine={message.mine || undefined}>
                  {!grouped && (
                    <div className="chat__head">
                      <Seat name={message.displayName} participantId={message.participantId} self={message.mine} size="sm" />
                      <span className="chat__who">{message.mine ? "you" : message.displayName}</span>
                      <time className="chat__time tnum" dateTime={new Date(message.at).toISOString()}>
                        {new Date(message.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </time>
                    </div>
                  )}
                  <p className="chat__text" data-grouped={grouped || undefined}>
                    {message.text}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="chat__composer hair-t"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          className="chat__input"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={disabled ? "Reconnecting…" : "Message the room…"}
          maxLength={2000}
          disabled={disabled}
          aria-label="Message the room"
        />
        <IconButton label="Send" type="submit" disabled={disabled || !draft.trim()}>
          <SendIcon />
        </IconButton>
      </form>
    </div>
  );
}
