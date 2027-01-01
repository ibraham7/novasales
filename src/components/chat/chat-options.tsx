import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ChatActionsSheet } from "@/components/chat/chat-actions-sheet";
import { ChatListsDialog } from "@/components/chat/chat-lists-dialog";
import { TrashChatsDialog } from "@/components/chat/trash-chats-dialog";
import { useCanDeleteTickets } from "@/components/chat/use-can-delete";
import { useChatFlags } from "@/hooks/use-chat-flags";
import { toast } from "@/lib/toast";
import { clearChatForMe, getMyChatMeta } from "@/modules/messaging/chat-lists.functions";

/** `chatId` is null for a ticket that has no chat yet: then only the archive option is offered. */
export type ChatOptionsTarget = {
  chatId: string | null;
  opportunityId: string | null;
  title: string;
  mode: "more" | "all";
};

/** The options menu of one chat with every dialog it opens. The chats list and the ticket page show the same one. */
export function ChatOptions({
  target,
  onClose,
  onTrashed,
}: {
  target: ChatOptionsTarget | null;
  onClose: () => void;
  onTrashed?: (opportunityId: string) => void;
}) {
  const qc = useQueryClient();
  const metaFn = useServerFn(getMyChatMeta);
  const clearFn = useServerFn(clearChatForMe);
  const canDelete = useCanDeleteTickets();
  const flagMut = useChatFlags();
  const metaQ = useQuery({
    queryKey: ["my-chat-meta"],
    queryFn: () => metaFn(),
    staleTime: 30_000,
    retry: false,
  });
  // The chat stays known after the menu closes, for the dialog opened from it.
  const [chat, setChat] = useState<ChatOptionsTarget | null>(target);
  const [step, setStep] = useState<"lists" | "clear" | "trash" | null>(null);
  useEffect(() => {
    if (target) setChat(target);
  }, [target]);
  const shown = target ?? chat;
  const chatId = shown?.chatId ?? null;
  const opportunityId = shown?.opportunityId ?? null;
  const meta = chatId ? metaQ.data?.chats?.[chatId] : undefined;

  const clearMut = useMutation({
    mutationFn: (sessionId: string) => clearFn({ data: { sessionId } }),
    onSuccess: (_r, sessionId) => {
      toast.success("تم مسح المحادثة من عندك فقط");
      setStep(null);
      void qc.invalidateQueries({ queryKey: ["chat", sessionId] });
      void qc.invalidateQueries({ queryKey: ["merged-chat"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <ChatActionsSheet
        open={!!target}
        onOpenChange={(o) => {
          if (!o) onClose();
        }}
        title={shown?.title ?? ""}
        chatId={chatId}
        opportunityId={opportunityId}
        flags={{ pinned: !!meta?.pinned, muted: !!meta?.muted, markedUnread: !!meta?.markedUnread }}
        mode={shown?.mode ?? "more"}
        canTrash={canDelete}
        onFlag={(patch) => {
          if (chatId) flagMut.mutate({ sessionId: chatId, ...patch });
        }}
        onAddToList={() => setStep("lists")}
        onClear={() => setStep("clear")}
        onTrash={() => setStep("trash")}
      />
      <ChatListsDialog
        open={step === "lists"}
        onOpenChange={(o) => {
          if (!o) setStep(null);
        }}
        sessionId={chatId}
        title={shown?.title ?? ""}
        labels={metaQ.data?.labels ?? []}
        selected={meta?.labelIds ?? []}
      />
      <TrashChatsDialog
        open={step === "trash"}
        onOpenChange={(o) => {
          if (!o) setStep(null);
        }}
        opportunityIds={opportunityId ? [opportunityId] : []}
        onDone={(ids) => {
          for (const id of ids) onTrashed?.(id);
        }}
      />
      <AlertDialog
        open={step === "clear"}
        onOpenChange={(o) => {
          if (!o) setStep(null);
        }}
      >
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>مسح المحادثة؟</AlertDialogTitle>
            <AlertDialogDescription>
              ستختفي رسائل هذه المحادثة من عندك فقط. زملاؤك والسجلات يحتفظون بها، ولا يُحذف شيء من
              واتساب. الرسائل الجديدة ستظهر عادي.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearMut.isPending}>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              disabled={clearMut.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (chatId) clearMut.mutate(chatId);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              مسح
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
