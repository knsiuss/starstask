"use client";

import { MessageCircleHeart, PencilLine } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { useVisibilityPoll } from "@/components/live/use-visibility-poll";
import { ConversationListPanel } from "@/components/messages/conversation-list-panel";
import { Button } from "@/components/ui/button";
import type { ConversationRow } from "@/lib/db/direct-messages";
import { cn } from "@/lib/utils/cn";

// ChatPane (crypto + realtime + composer) and DmUserSearch are only needed
// after the user picks a conversation / starts composing, so they load as
// separate chunks instead of bloating the initial /messages bundle.
const ChatPane = dynamic(
  () =>
    import("@/components/messages/chat-pane").then((module) => module.ChatPane),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center px-6 text-sm text-muted-foreground">
        Loading chat...
      </div>
    ),
  },
);

const DmUserSearch = dynamic(
  () =>
    import("@/components/messages/dm-user-search").then(
      (module) => module.DmUserSearch,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center px-6 text-sm text-muted-foreground">
        Loading...
      </div>
    ),
  },
);

type Props = {
  conversations: ConversationRow[];
  myUserId: string;
  className?: string;
};

export function MessagesShell({ conversations, myUserId, className }: Props) {
  const router = useRouter();
  const [selected, setSelected] = useState<ConversationRow | null>(null);
  const [composing, setComposing] = useState(false);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => new Set());

  // Sidebar preview/unread counts refresh from the server (source of truth)
  // so new messages appear without opening the chat. ChatPane's realtime
  // subscription already calls router.refresh() while a chat is open.
  //
  // Only while the tab is visible: a hidden tab used to re-render this whole
  // route (session + beta check + conversation query) every 30 seconds, and the
  // hook refreshes once on return so the list is never stale when it is seen.
  useVisibilityPoll({
    intervalMs: 30_000,
    tick: () => router.refresh(),
  });

  const handleSelect = useCallback((conversation: ConversationRow) => {
    setComposing(false);
    setSelected(conversation);
  }, []);

  const handleBack = useCallback(() => {
    setSelected(null);
  }, []);

  const handlePresence = useCallback((userId: string, online: boolean) => {
    setOnlineIds((current) => {
      const next = new Set(current);
      if (online) next.add(userId);
      else next.delete(userId);
      return next;
    });
  }, []);

  // Seamless two-pane workspace, no outer card, no boxed container.
  // Left pane is hidden on small screens once a chat opens; the chat's back
  // button restores it (mobile fullscreen-chat pattern).
  return (
    <div className={cn("bg-surface flex w-full overflow-hidden", className)}>
      <section
        aria-label="Conversation list"
        className={
          selected
            ? "hidden w-full sm:block sm:w-[340px] sm:shrink-0 sm:border-r sm:border-border/60 lg:w-[360px]"
            : "w-full sm:w-[340px] sm:shrink-0 sm:border-r sm:border-border/60 lg:w-[360px]"
        }
      >
        {composing ? (
          <DmUserSearch
            onClose={() => setComposing(false)}
            onSelect={handleSelect}
          />
        ) : (
          <ConversationListPanel
            conversations={conversations}
            selectedId={selected?.id ?? null}
            onlineIds={onlineIds}
            onSelect={handleSelect}
            onCompose={() => setComposing(true)}
          />
        )}
      </section>

      <section
        aria-label="Chat"
        className={
          selected ? "min-w-0 flex-1" : "hidden min-w-0 flex-1 sm:flex"
        }
      >
        {selected ? (
          <ChatPane
            key={selected.id}
            conversation={selected}
            myUserId={myUserId}
            onBack={handleBack}
            onPresence={handlePresence}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
            <div className="bg-muted flex h-12 w-12 items-center justify-center rounded-2xl">
              <MessageCircleHeart
                aria-hidden="true"
                className="text-muted-foreground h-6 w-6"
              />
            </div>
            <h2 className="mt-4 text-lg font-semibold tracking-tight">
              Your conversations start here.
            </h2>
            <p className="text-muted-foreground mt-1.5 max-w-xs text-sm leading-relaxed">
              Select a conversation to start chatting with your classmates.
            </p>
            <Button
              type="button"
              onClick={() => setComposing(true)}
              className="mt-5"
            >
              <PencilLine
                aria-hidden="true"
                className="h-4 w-4"
              />
              New Message
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
