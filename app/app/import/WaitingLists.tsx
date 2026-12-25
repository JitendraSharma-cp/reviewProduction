"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { ActionState } from "@/components/ActionForm";
import { Icon } from "@/components/Icons";
import { LocalTime } from "@/components/LocalTime";
import { buttonClass, Card, dangerClass, inputClass, Notice } from "@/components/ui";
import { discardBatchAction, startBatchAction } from "../actions";

export interface WaitingList {
  batchId: string;
  label: string | null;
  ready: number;
  pending: number;
  createdAt: string;
}

/**
 * Imported lists that have not been sent. The messages about what happened are kept here, above the lists, because a list
 * that has been started or removed disappears from under them.
 */
export function WaitingLists({ lists, gaps, defaultGap, blocked }: { lists: WaitingList[]; gaps: Array<{ value: number; label: string }>; defaultGap: number; blocked: string | null }) {
  const [started, start, starting] = useActionState<ActionState, FormData>(startBatchAction, {});
  const [dropped, drop, dropping] = useActionState<ActionState, FormData>(discardBatchAction, {});
  return (
    <section aria-label="Waiting lists">
      {started.error ? <Notice tone="red">{started.error}</Notice> : started.message ? <Notice tone="green">{started.message}</Notice> : null}
      {dropped.error ? <Notice tone="red">{dropped.error}</Notice> : dropped.message ? <Notice tone="blue">{dropped.message}</Notice> : null}
      {lists.length ? <h2 className="mb-3 text-base font-semibold text-slate-900">Waiting lists</h2> : null}
      {lists.length && blocked ? <Notice tone="amber">{blocked}</Notice> : null}
      {lists.map((list) => (
        <Card key={list.batchId}>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-2 font-semibold text-slate-900">
                <Icon name="doc" className="h-5 w-5 shrink-0 text-slate-400" />
                <span className="truncate">{list.label ?? "Imported list"}</span>
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {list.ready} ready to send
                {list.pending ? (
                  <>
                    {" · "}
                    <Link href="/app/requests?status=pending" className="font-medium text-brand-700 hover:underline">
                      {list.pending} waiting for payment
                    </Link>
                  </>
                ) : null}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Added <LocalTime value={list.createdAt} />
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              {list.ready ? (
                <form action={start} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <input type="hidden" name="batchId" value={list.batchId} />
                  <label className="text-xs font-medium text-slate-600">
                    One message every
                    <select name="gap" defaultValue={defaultGap} className={`${inputClass} !mt-1 sm:!w-40`}>
                      {gaps.map((gap) => (
                        <option key={gap.value} value={gap.value}>
                          {gap.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" disabled={starting || Boolean(blocked)} className={buttonClass}>
                    <Icon name="send" className="h-4 w-4" />
                    {starting ? "Starting…" : "Start sending"}
                  </button>
                </form>
              ) : null}
              <form
                action={drop}
                onSubmit={(event) => {
                  if (!window.confirm("Remove the customers still waiting in this list? Messages already sent are not affected.")) event.preventDefault();
                }}
              >
                <input type="hidden" name="batchId" value={list.batchId} />
                <button type="submit" disabled={dropping} className={`${dangerClass} w-full sm:w-auto`}>
                  Remove
                </button>
              </form>
            </div>
          </div>
        </Card>
      ))}
    </section>
  );
}
